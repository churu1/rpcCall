import { detachedDraft, draftSession, parseDrafts } from "@/lib/request-data";
import { create } from "zustand";
import type { ProtoImportSource } from "@/lib/proto-import-groups";
import { fetchProtoSources, type ProtoSourcesLoadStatus } from "@/lib/proto-source-api";

export type MethodType = "unary" | "server_streaming" | "client_streaming" | "bidi_streaming";

export interface ServiceMethod {
  serviceName: string;
  methodName: string;
  fullName: string;
  methodType: MethodType;
  inputTypeName: string;
  outputTypeName: string;
}

export interface ServiceDefinition {
  name: string;
  fullName: string;
  methods: ServiceMethod[];
}

export interface ProtoFile {
  path: string;
  projectId: string;
  projectName?: string;
  services: ServiceDefinition[];
}

export interface ProtoProject {
  id: string;
  name: string;
  createdAt: string;
}

export interface MetadataEntry {
  key: string;
  value: string;
  enabled: boolean;
}

export interface ChainStepConfig {
  projectId?: string;
  address: string;
  serviceName: string;
  methodName: string;
  body: string;
  manualInput?: boolean;
}

export interface Tab {
  id: string;
  title: string;
  address: string;
  method: ServiceMethod | null;
  requestBody: string;
  responseBody: string;
  metadata: MetadataEntry[];
  metadataJsonError: string | null;
  responseMetadata: MetadataEntry[];
  responseTrailers: MetadataEntry[];
  isLoading: boolean;
  elapsedMs: number | null;
  statusCode: string | null;
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
  timeoutSec: number;
  timing: TimingDetail | null;
  chainSteps?: ChainStepConfig[];
  chainResults?: ChainStepResult[];
  projectId: string | null;
  collectionRequestId?: number;
  savedSnapshot?: string;
  savedRequest?: SavedRequest;
  responseSource?: MetadataSourceRequest;
  tlsAddress?: string;
  restored?: boolean;
  assertionResults?: {passed: boolean; message: string}[];
  isDirty?: boolean;
}

const DIRTY_TRACKED_KEYS = ["timeoutSec", "projectId", "method", "address", "requestBody", "metadata", "useTls", "certPath", "keyPath", "caPath"] as const;
const INITIAL_TAB_ADDRESS = "localhost:50051";

function buildSavedSnapshot(tab: Tab): string {
  const snapshot = {
    projectId: tab.projectId,
    method: tab.method?.fullName,
    timeoutSec: tab.timeoutSec,
    address: tab.address,
    requestBody: tab.requestBody,
    metadata: tab.metadata,
    useTls: tab.useTls,
    certPath: tab.certPath,
    keyPath: tab.keyPath,
    caPath: tab.caPath,
  };
  return JSON.stringify(snapshot);
}

interface AppState {
  protoFiles: ProtoFile[];
  protoProjects: ProtoProject[];
  protoSourcesByProject: Record<string, ProtoImportSource[]>;
  protoSourcesStatus: Record<string, ProtoSourcesLoadStatus>;
  activeProjectId: string | null;
  tabs: Tab[];
  closedTabs: {index: number; draft: ReturnType<typeof detachedDraft>}[];
  placeholderId?: string;
  duplicateTab: (id: string, title: string) => void;
  reopenTab: () => void;
  activeTabId: string | null;
  defaultAddress: string;

  addProtoFile: (file: ProtoFile) => void;
  removeProtoFile: (path: string, projectId?: string) => void;
  clearProtoFiles: () => void;
  setProtoProjects: (projects: ProtoProject[]) => void;
  renameProtoProject: (project: ProtoProject) => void;
  setActiveProjectId: (projectId: string | null) => void;
  refreshProtoSources: (projectId: string) => Promise<void>;
  ensureProtoSources: (projectIds: string[]) => Promise<void>;
  clearProtoSourcesForProject: (projectId: string) => void;

  addTab: (method?: ServiceMethod) => string;
  removeTab: (id: string) => void;
  removeTabsByIds: (ids: string[]) => void;
  setActiveTab: (id: string) => void;
  updateTab: (id: string, updates: Partial<Tab>) => void;
  getActiveTab: () => Tab | undefined;
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  markCollectionLoaded: (id: string, collectionRequestId: number) => void;
  markCollectionSaved: (id: string, collectionRequestId: number) => void;
  clearCollectionLink: (id: string) => void;
  loadDefaultAddress: () => Promise<void>;
  setDefaultAddress: (address: string) => Promise<void>;
  clearDefaultAddress: () => Promise<void>;
}

let tabCounter = 0;

const protoSourcesInflight = new Map<string, Promise<void>>();

function createTab(method?: ServiceMethod): Tab {
  tabCounter++;
  return {
    id: `tab-${tabCounter}`,
    title: method?.serviceName && method?.methodName ? `${method.serviceName.split('.').pop()}/${method.methodName}` : "New Request",
    address: INITIAL_TAB_ADDRESS,
    method: method ?? null,
    requestBody: "{\n  \n}",
    responseBody: "",
    metadata: [],
    metadataJsonError: null,
    responseMetadata: [],
    responseTrailers: [],
    isLoading: false,
    elapsedMs: null,
    statusCode: null,
    useTls: false,
    certPath: "",
    keyPath: "",
    caPath: "",
    timeoutSec: 30,
    timing: null,
    projectId: null,
  };
}

function applyDefaultAddressToTab(tab: Tab, defaultAddress: string): string {
  const normalized = defaultAddress.trim();
  if (normalized) {
    tab.address = normalized;
  }
  return normalized;
}

function shouldHydrateInitialTabAddress(tab: Tab): boolean {
  return (
    !tab.restored && tab.address === INITIAL_TAB_ADDRESS &&
    tab.method === null &&
    !tab.collectionRequestId &&
    tab.responseBody === "" &&
    tab.statusCode === null
  );
}

function loadDefaultAddressTls(tabId: string, address: string, get: () => AppState) {
  if (address.includes("{{")) return;
  void window.go.main.App.GetAddressTLSSettings(address).then((settings) => {
    if (!settings) return;
    const current = get().tabs.find((t) => t.id === tabId);
    if (current?.address !== address || current.tlsAddress === address) return;
    get().updateTab(tabId, {
      tlsAddress: address,
      useTls: settings.useTls,
      certPath: settings.certPath,
      keyPath: settings.keyPath,
      caPath: settings.caPath,
    });
  }).catch(() => {
    // Keep the address even if TLS settings cannot be loaded.
  });
}

const sessionKey = "rpccall:request-drafts:v1";
function initialSession() {
  try {
    const draft = parseDrafts(localStorage.getItem(sessionKey));
    if (draft) {
      const tabs = draft.tabs.map(d => ({ ...createTab(), ...d, restored: true }));
      const active = tabs[draft.activeIndex];
      return { tabs, activeTabId: active.id, activeProjectId: active.projectId };
    }
  } catch { /* Storage can be disabled. */ }
  const first = createTab();
  return { tabs: [first], activeTabId: first.id, activeProjectId: null };
}

export const useAppStore = create<AppState>((set, get) => ({
  protoFiles: [],
  protoProjects: [],
  protoSourcesByProject: {},
  protoSourcesStatus: {},
  ...initialSession(),
  closedTabs: [],
  defaultAddress: "",

  addProtoFile: (file) => {
    const safeFile = { ...file, services: file.services ?? [] };
    safeFile.services = safeFile.services.map((s: any) => ({
      ...s,
      methods: s.methods ?? [],
    }));
    set((state) => ({
      protoFiles: [
        ...state.protoFiles.filter((f) => !(f.path === safeFile.path && f.projectId === safeFile.projectId)),
        safeFile,
      ],
    }));
  },

  removeProtoFile: (path, projectId) =>
    set((state) => ({
      protoFiles: state.protoFiles.filter((f) => !(f.path === path && (!projectId || f.projectId === projectId))),
    })),

  clearProtoFiles: () => set({ protoFiles: [] }),
  setProtoProjects: (projects) => set({ protoProjects: projects ?? [] }),
  renameProtoProject: (project) => set(state => ({
    protoProjects: state.protoProjects.map(p => p.id === project.id ? project : p),
    protoFiles: state.protoFiles.map(file => file.projectId === project.id ? { ...file, projectName: project.name } : file),
  })),
  setActiveProjectId: (projectId) => set({ activeProjectId: projectId }),

  refreshProtoSources: async (projectId) => {
    if (!projectId) return;
    const existing = protoSourcesInflight.get(projectId);
    if (existing) return existing;

    const task = (async () => {
      const hasCache = (get().protoSourcesByProject[projectId]?.length ?? 0) > 0;
      if (!hasCache) {
        set((state) => ({
          protoSourcesStatus: { ...state.protoSourcesStatus, [projectId]: "loading" },
        }));
      }
      try {
        const sources = await fetchProtoSources(projectId);
        set((state) => ({
          protoSourcesByProject: { ...state.protoSourcesByProject, [projectId]: sources },
          protoSourcesStatus: { ...state.protoSourcesStatus, [projectId]: "ready" },
        }));
      } catch {
        if (!hasCache) {
          set((state) => ({
            protoSourcesStatus: { ...state.protoSourcesStatus, [projectId]: "error" },
          }));
        }
      }
    })();

    protoSourcesInflight.set(projectId, task);
    try {
      await task;
    } finally {
      protoSourcesInflight.delete(projectId);
    }
  },

  ensureProtoSources: async (projectIds) => {
    const unique = [...new Set(projectIds.filter(Boolean))];
    const pending = unique.filter((id) => {
      const status = get().protoSourcesStatus[id];
      return status !== "ready" && status !== "loading";
    });
    await Promise.all(pending.map((id) => get().refreshProtoSources(id)));
  },

  clearProtoSourcesForProject: (projectId) =>
    set((state) => {
      const { [projectId]: _sources, ...protoSourcesByProject } = state.protoSourcesByProject;
      const { [projectId]: _status, ...protoSourcesStatus } = state.protoSourcesStatus;
      return { protoSourcesByProject, protoSourcesStatus };
    }),

  addTab: (method) => {
    const tab = createTab(method);
    const state = get();
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    tab.projectId = active?.projectId ?? state.activeProjectId ?? null;
    const defaultAddress = applyDefaultAddressToTab(tab, state.defaultAddress);
    if (!defaultAddress && active) {
      tab.address = active.address;
      tab.tlsAddress = active.tlsAddress;
      tab.useTls = active.useTls;
      tab.certPath = active.certPath;
      tab.keyPath = active.keyPath;
      tab.caPath = active.caPath;
    }
    set((state) => ({
      tabs: [...state.tabs, tab],
      placeholderId: undefined,
      activeTabId: tab.id,
    }));
    if (defaultAddress) {
      loadDefaultAddressTls(tab.id, defaultAddress, get);
    }
    return tab.id;
  },

  duplicateTab: (id, title) => set(state => {
    const index = state.tabs.findIndex(tab => tab.id === id);
    if (index < 0) return state;
    const copy = { ...createTab(), ...detachedDraft(state.tabs[index]), title, restored: true };
    const tabs = [...state.tabs];
    tabs.splice(index + 1, 0, copy);
    return { tabs, activeTabId:copy.id, placeholderId:undefined };
  }),

  reopenTab: () => set(state => {
    const [recent, ...closedTabs] = state.closedTabs;
    if (!recent) return state;
    const tab = { ...createTab(), ...recent.draft, restored: true };
    const tabs = state.tabs.filter(t => t.id !== state.placeholderId);
    tabs.splice(recent.index, 0, tab);
    return { tabs, activeTabId:tab.id, closedTabs, placeholderId:undefined };
  }),

  removeTab: id => get().removeTabsByIds([id]),

  setActiveTab: (id) => set({ activeTabId: id }),

  updateTab: (id, updates) =>
    set((state) => ({
      placeholderId: state.placeholderId === id && Object.keys(updates).some(key => key !== "projectId")
        ? undefined : state.placeholderId,
      tabs: state.tabs.map((t) => {
        if (t.id !== id) return t;
        const next = { ...t, ...updates };
        if (t.collectionRequestId !== undefined && t.savedSnapshot !== undefined) {
          const touched = DIRTY_TRACKED_KEYS.some((k) => k in updates);
          if (touched) {
            next.isDirty = buildSavedSnapshot(next) !== t.savedSnapshot;
          }
        }
        return next;
      }),
    })),

  getActiveTab: () => {
    const state = get();
    return state.tabs.find((t) => t.id === state.activeTabId);
  },

  markCollectionLoaded: (id, collectionRequestId) =>
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== id) return t;
        return { ...t, collectionRequestId, savedSnapshot: buildSavedSnapshot(t), isDirty: false };
      }),
    })),

  markCollectionSaved: (id, collectionRequestId) =>
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== id) return t;
        return { ...t, collectionRequestId, savedSnapshot: buildSavedSnapshot(t), isDirty: false };
      }),
    })),

  clearCollectionLink: (id) =>
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === id ? { ...t, collectionRequestId: undefined, savedRequest: undefined, savedSnapshot: undefined, isDirty: false } : t
      ),
    })),

  loadDefaultAddress: async () => {
    try {
      const address = await window.go.main.App.GetDefaultAddress();
      const defaultAddress = address ?? "";
      const hydratedTabIds: string[] = [];
      set((state) => ({
        defaultAddress,
        tabs: defaultAddress
          ? state.tabs.map((tab) => {
            if (!shouldHydrateInitialTabAddress(tab)) return tab;
            hydratedTabIds.push(tab.id);
            return { ...tab, address: defaultAddress };
          })
          : state.tabs,
      }));
      hydratedTabIds.forEach((tabId) => loadDefaultAddressTls(tabId, defaultAddress, get));
    } catch {
      set({ defaultAddress: "" });
    }
  },

  setDefaultAddress: async (address) => {
    const normalized = address.replace(/\s+/g, "");
    if (!normalized) return;
    await window.go.main.App.SetDefaultAddress(normalized);
    set({ defaultAddress: normalized });
  },

  clearDefaultAddress: async () => {
    await window.go.main.App.ClearDefaultAddress();
    set({ defaultAddress: "" });
  },

  removeTabsByIds: (ids) => {
    const fallbackTabs: Array<{ id: string; address: string }> = [];
    set((state) => {
      const idSet = new Set(ids);
      const removed = state.tabs.map((tab,index) => ({tab,index}))
        .filter(({tab}) => idSet.has(tab.id) && tab.id !== state.placeholderId);
      // In a bulk close, recover the active tab first, then the rightmost neighbors.
      removed.sort((a,b) => Number(b.tab.id === state.activeTabId) - Number(a.tab.id === state.activeTabId) || b.index - a.index);
      const closedTabs = [
        ...removed.slice(0,10).map(({tab,index}) => ({index,draft:detachedDraft(tab)})),
        ...state.closedTabs,
      ].slice(0,10);
      const newTabs = state.tabs.filter((t) => !idSet.has(t.id));
      if (newTabs.length === 0) {
        const tab = createTab();
        const defaultAddress = applyDefaultAddressToTab(tab, state.defaultAddress);
        if (defaultAddress) {
          fallbackTabs.push({ id: tab.id, address: defaultAddress });
        }
        return { tabs: [tab], activeTabId: tab.id, placeholderId:tab.id, closedTabs };
      }
      let newActiveId = state.activeTabId;
      if (idSet.has(state.activeTabId ?? "")) {
        const activeIdx = state.tabs.findIndex((t) => t.id === state.activeTabId);
        let survivorId: string | undefined;
        for (let i = activeIdx; i < state.tabs.length; i++) {
          if (!idSet.has(state.tabs[i].id)) {
            survivorId = state.tabs[i].id;
            break;
          }
        }
        newActiveId = survivorId ?? newTabs[newTabs.length - 1].id;
      }
      return { tabs: newTabs, activeTabId: newActiveId, closedTabs };
    });
    const fallbackTab = fallbackTabs[0];
    if (fallbackTab) {
      loadDefaultAddressTls(fallbackTab.id, fallbackTab.address, get);
    }
  },

  reorderTabs: (fromIndex, toIndex) =>
    set((state) => {
      const newTabs = [...state.tabs];
      const [moved] = newTabs.splice(fromIndex, 1);
      newTabs.splice(toIndex, 0, moved);
      return { tabs: newTabs };
    }),
}));

// The response, event subscriptions and loading state only live in memory.
let draftTimer: number | undefined;
function persistDrafts() {
  window.clearTimeout(draftTimer);
  const { tabs, activeTabId } = useAppStore.getState();
  try {
    localStorage.setItem(sessionKey, draftSession(tabs, tabs.findIndex(t => t.id === activeTabId)));
  } catch {
    window.dispatchEvent(new Event("rpccall:draft-storage-error"));
  }
}
useAppStore.subscribe((state, prev) => {
  if (state.tabs === prev.tabs && state.activeTabId === prev.activeTabId) return;
  window.clearTimeout(draftTimer);
  draftTimer = window.setTimeout(persistDrafts, 150);
});
window.addEventListener("pagehide", persistDrafts);
window.addEventListener("blur", persistDrafts);
