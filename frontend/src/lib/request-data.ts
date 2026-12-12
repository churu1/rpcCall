import type { MetadataEntry, ProtoFile, Tab, ServiceMethod } from "@/store/app-store";

export function resolveText(text: string, variables?: Record<string, string>) {
  return text.replace(/\{\{([^{}]+)\}\}/g, (raw, key) =>
    variables && Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : raw);
}

export function effectiveAddress(text: string, env: Environment | null) {
  return resolveText(text, env?.variables).replace(/\s+/g, "");
}

type Draft = Pick<Tab, "projectId" | "address" | "requestBody" | "metadata" | "timeoutSec" |
  "useTls" | "certPath" | "caPath" | "keyPath" | "tlsAddress">;

export function requestFromTab(tab: Draft & Pick<Tab, "method">, requestId: string): GrpcRequest {
  if (!tab.projectId || !tab.method) throw new Error("请选择项目和方法 / Select a project and method");
  return {
    requestId, projectId: tab.projectId, address: tab.address,
    methodType: tab.method.methodType, serviceName: tab.method.serviceName, methodName: tab.method.methodName,
    body: tab.requestBody,
    metadata: tab.metadata.filter(m => m.enabled && m.key.trim()).map(({key, value}) => ({key: key.trim(), value})),
    timeoutSec: tab.timeoutSec || 30, tlsAddress: tab.tlsAddress ?? "",
    useTls: tab.useTls, certPath: tab.certPath, keyPath: tab.keyPath, caPath: tab.caPath,
  };
}

export function savedFields(req: SavedRequest): Draft {
  const entries: MetadataEntry[] = JSON.parse(req.metadata || "[]") ?? [];
  if (!Array.isArray(entries)) throw new Error("Invalid saved metadata");
  return {
    projectId: req.projectId || null, address: req.address, requestBody: req.requestBody,
    timeoutSec: req.timeoutSec || 30, useTls: req.useTls,
    tlsAddress: req.tlsAddress || (req.address.includes("{{") ? "" : req.address.replace(/\s+/g, "")),
    certPath: req.certPath || "", keyPath: req.keyPath || "", caPath: req.caPath || "",
    metadata: entries.map(m => ({ ...m, enabled: m.enabled !== false })),
  };
}

export function findMethod(files: ProtoFile[], projectId: string, req: Pick<SavedRequest,"serviceName"|"methodName">): ServiceMethod | undefined {
  let candidate: ServiceMethod | undefined;
  let ambiguous = false;
  for (const file of files) {
    if (file.projectId !== projectId) continue;
    for (const service of file.services ?? []) {
      const method = service.methods?.find(m => m.methodName === req.methodName);
      if (!method) continue;
      const fullName = service.fullName || method.serviceName;
      if (fullName === req.serviceName) return method;
      if (fullName.split(".").pop() !== req.serviceName) continue;
      if (candidate && candidate.serviceName !== fullName) ambiguous = true;
      else candidate = method;
    }
  }
  return ambiguous ? undefined : candidate;
}

// A duplicate or recovered draft must not overwrite a saved collection request.
export function detachedDraft(tab: Tab) {
  const {title, method, projectId, address, requestBody, metadata, useTls, tlsAddress, certPath,
    keyPath, caPath, timeoutSec, chainSteps} = tab;
  return {title, method: method && {...method}, projectId, address, requestBody,
    metadata: metadata.map(entry => ({...entry})), useTls, tlsAddress, certPath, keyPath, caPath,
    timeoutSec, chainSteps: chainSteps?.map(step => ({...step}))};
}

function toDraft(tab: Tab) {
  const { title, method, projectId, address, requestBody, metadata, useTls, tlsAddress, certPath, keyPath, caPath,
    timeoutSec, chainSteps, collectionRequestId, savedRequest, savedSnapshot, isDirty } = tab;
  return { title, method, projectId, address, requestBody, metadata, useTls, tlsAddress, certPath, keyPath, caPath,
    timeoutSec, chainSteps, collectionRequestId, savedRequest, savedSnapshot, isDirty };
}

export function draftSession(tabs: Tab[], activeIndex: number) {
  return JSON.stringify({ version: 1, activeIndex, tabs: tabs.map(toDraft) });
}

export function parseDrafts(raw: string | null): { tabs: ReturnType<typeof toDraft>[]; activeIndex: number } | null {
  if (!raw) return null;
  try {
    const {version, tabs, activeIndex} = JSON.parse(raw);
    if (version !== 1 || !Array.isArray(tabs) || !tabs.length ||
        !Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= tabs.length) return null;
    for (const t of tabs) {
      if (typeof t.title !== "string" || typeof t.address !== "string" || typeof t.requestBody !== "string" ||
        !Number.isFinite(t.timeoutSec) || !Array.isArray(t.metadata) ||
        !t.metadata.every((m: MetadataEntry) => typeof m.key === "string" && typeof m.value === "string") ||
        (t.method && (typeof t.method.serviceName !== "string" || typeof t.method.methodName !== "string")) ||
        (t.chainSteps && !Array.isArray(t.chainSteps))) return null;
    }
    return {tabs: tabs.map(toDraft), activeIndex};
  } catch {
    return null;
  }
}

// Refresh must stay on the host that issued this response. Only replay explicit
// headers so a profile does not take a dependency on its own previous token.
export function metadataSource(req: GrpcRequest, manual: MetadataEntry[]): MetadataSourceRequest {
  const keys = new Set(manual.filter(m => m.enabled).map(m => m.key.trim().toLowerCase()));
  const { projectId, address, serviceName, methodName, methodType, body, useTls, certPath, keyPath, caPath, timeoutSec } = req;
  return {
    projectId, address, serviceName, methodName, methodType, body, useTls, certPath, keyPath, caPath, timeoutSec,
    metadata: req.metadata.filter(m => keys.has(m.key.toLowerCase())),
  };
}
