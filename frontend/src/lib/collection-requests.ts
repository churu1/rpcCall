import type { Tab } from "@/store/app-store";

export function reorderIDs(rows: { id: number }[], source: number, target: number): number[] | null {
  const ids = rows.map(r => r.id);
  const from = ids.indexOf(source);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  ids.splice(from, 1);
  ids.splice(to, 0, source);
  return ids;
}

export function savedRequestFromTab(tab: Tab): SavedRequest {
  const saved = tab.savedRequest;
  return {
    id: saved?.id ?? 0,
    collectionId: saved?.collectionId ?? 0,
    name: saved?.name ?? (tab.method ? tab.method.serviceName + "/" + tab.method.methodName : ""),
    projectId: tab.projectId ?? "",
    address: tab.address,
    serviceName: tab.method?.serviceName ?? "",
    methodName: tab.method?.methodName ?? "",
    methodType: tab.method?.methodType ?? "unary",
    requestBody: tab.requestBody,
    metadata: JSON.stringify(tab.metadata),
    timeoutSec: tab.timeoutSec,
    useTls: tab.useTls,
    tlsAddress: tab.tlsAddress,
    certPath: tab.certPath,
    keyPath: tab.keyPath,
    caPath: tab.caPath,
    createdAt: saved?.createdAt ?? "",
    assertions: saved?.assertions ?? "[]",
  };
}

export function linkedTabUpdate(tab: Tab, saved: SavedRequest): Partial<Tab> {
  const oldTitle = tab.savedRequest?.name ?? saved.serviceName + "/" + saved.methodName;
  return {
    savedRequest: saved,
    title: tab.title === oldTitle ? saved.name : tab.title,
    assertionResults: tab.savedRequest?.assertions === saved.assertions ? tab.assertionResults : undefined,
  };
}
