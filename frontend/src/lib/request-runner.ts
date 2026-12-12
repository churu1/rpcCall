import { useAppStore, type MethodType, type ProtoFile, type ServiceMethod, type Tab } from "@/store/app-store";
import { useEnvStore } from "@/store/env-store";
import { effectiveAddress, findMethod, requestFromTab, savedFields } from "./request-data";

export async function openProtoMethod(projectId: string, method: ServiceMethod) {
  const { addTab, updateTab } = useAppStore.getState();
  const id = addTab(method);
  updateTab(id, { projectId });
  const draft = () => useAppStore.getState().tabs.find(tab => tab.id === id);
  const initial = draft()?.requestBody;
  try {
    const template = await window.go.main.App.GetMethodTemplate(projectId, method.serviceName, method.methodName);
    const current = draft();
    if (template && current?.projectId === projectId && current.method === method && current.requestBody === initial) {
      updateTab(id, { requestBody: template });
    }
  } catch {
    // The new tab remains editable without a generated template.
  }
}

export function replaceProjectFiles(projectId: string, files: ProtoFile[]) {
  const unique = new Map(files.map(f => [f.path, { ...f, services: (f.services ?? []).map(s => ({ ...s, methods: s.methods ?? [] })) }]));
  useAppStore.setState(state => {
    const protoFiles = [
      ...state.protoFiles.filter(f => f.projectId !== projectId || f.path.startsWith("reflection://")),
      ...unique.values(),
    ];
    return {
      protoFiles,
      tabs: state.tabs.map(tab => {
        if (tab.projectId !== projectId || !tab.method) return tab;
        const method = findMethod(protoFiles, projectId, tab.method);
        return method ? { ...tab, method } : tab;
      }),
    };
  });
}

const projectLoads = new Map<string, Promise<void>>();
export function loadProject(projectId: string, reload = false): Promise<void> {
  const current = projectLoads.get(projectId);
  if (current) return current;
  if (!reload && useAppStore.getState().protoFiles.some(f => f.projectId === projectId && !f.path.startsWith("reflection://"))) {
    return Promise.resolve();
  }
  const job = (async () => {
    const files: ProtoFile[] = (await window.go.main.App.LoadSavedProtos(projectId)) || [];
    replaceProjectFiles(projectId, files);
    await useAppStore.getState().refreshProtoSources(projectId);
  })().finally(() => projectLoads.delete(projectId));
  projectLoads.set(projectId, job);
  return job;
}

type Source = Pick<SavedRequest, "projectId" | "serviceName" | "methodName" | "methodType">;
export async function replayMethod(source: Source) {
  const projectId = source.projectId || useAppStore.getState().activeProjectId;
  if (projectId) await loadProject(projectId);
  const existing = projectId && findMethod(useAppStore.getState().protoFiles, projectId, source);
  const method: ServiceMethod = existing || {
    serviceName: source.serviceName, methodName: source.methodName,
    fullName: [source.serviceName, source.methodName].join("."),
    methodType: (source.methodType || "unary") as MethodType,
    inputTypeName: "", outputTypeName: "",
  };
  return { method, projectId };
}

export async function openSavedRequest(req: SavedRequest) {
  const fields = savedFields(req);
  const { method, projectId } = await replayMethod(req);
  const store = useAppStore.getState();
  const id = store.addTab(method);
  store.updateTab(id, { ...fields, projectId, title: req.name, savedRequest: req });
  store.setActiveProjectId(projectId);
  store.markCollectionLoaded(id, req.id);
}

export function newRequestId() {
  // Wails may run on a custom scheme without crypto.randomUUID.
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), x => x.toString(16).padStart(8, "0")).join("");
}

type RequestInput = Parameters<typeof requestFromTab>[0] & Pick<Partial<Tab>, "metadataJsonError">;
export async function prepareRequest(tab: RequestInput, expected = useEnvStore.getState().activeEnv) {
  if (tab.metadataJsonError) throw new Error(tab.metadataJsonError);
  const request = await window.go.main.App.PrepareRequest(requestFromTab(tab, newRequestId()));
  if (request.environmentId !== (expected?.id ?? 0) || request.address !== effectiveAddress(tab.address, expected)
    || !!request.isProduction !== !!expected?.isProduction) {
    throw new Error("环境已变更，请重试 / Environment changed. Retry the request.");
  }
  return { ...request, metadata: request.metadata ?? [] };
}

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
}

export async function executeRequest(request: GrpcRequest, review: CallReview, signal: AbortSignal, tabId?: string, onMessage?: (msg: string) => void) {
  checkCancelled(signal);
  const app = window.go.main.App;
  const errors = await app.ValidateRequestBody(request) ?? [];
  checkCancelled(signal);
  if (tabId) {
    window.dispatchEvent(new CustomEvent("rpccall:request-validation-error", {
      detail: { tabId, errors, message: errors[0]?.message ?? "" },
    }));
  }
  if (errors.length) throw new Error(errors.map(e => `Line ${e.line}: ${e.message}`).join("\n"));
  const cancel = () => { void app.CancelRequest(request.requestId).catch(console.error); };
  const streaming = request.methodType === "server_streaming" || request.methodType === "bidi_streaming";
  const off = streaming && onMessage ? window.runtime.EventsOn("stream:message:" + request.requestId, onMessage) : undefined;
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await app.InvokeRPC(request, review);
  } finally {
    off?.();
    signal.removeEventListener("abort", cancel);
    window.dispatchEvent(new CustomEvent("rpccall:history-refresh"));
  }
}

export async function runSavedRequest(req: SavedRequest, signal: AbortSignal, env: Environment | null, confirmed?: Environment) {
  checkCancelled(signal);
  const request = await prepareRequest({ ...savedFields(req), ...await replayMethod(req) }, env);
  if (env !== useEnvStore.getState().activeEnv || (env?.isProduction && confirmed !== env)) {
    throw new Error("环境已变更，请重试 / Environment changed. Retry the request.");
  }
  const {projectId,address,serviceName,methodName} = request;
  return executeRequest(request, { environmentId:env?.id ?? 0, confirmedProduction:!!confirmed?.isProduction,
    targets:[{projectId,address,serviceName,methodName}] }, signal);
}
