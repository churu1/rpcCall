export interface HistoryEntry {
  id: number;
  projectId: string;
  timestamp: string;
  address: string;
  serviceName: string;
  methodName: string;
  statusCode: string;
  elapsedMs: number;
  error?: string;
}

export interface HistoryFilters {
  project: string | null;
  status: string;
  minMs: string;
  currentMethod: boolean;
}

export const noFilters: HistoryFilters = { project: null, status: "", minMs: "", currentMethod: false };
export type CurrentMethod = Pick<HistoryEntry,"projectId" | "serviceName" | "methodName"> & { legacyName?: string };

export function matchesHistory(entry: HistoryEntry, filters: HistoryFilters, method: CurrentMethod | null) {
  if (filters.project !== null && (entry.projectId || "") !== filters.project) return false;
  if (filters.currentMethod && (!method || entry.projectId !== method.projectId ||
    entry.methodName !== method.methodName ||
    (entry.serviceName !== method.serviceName && entry.serviceName !== method.legacyName))) return false;
  if (filters.minMs && entry.elapsedMs < Number(filters.minMs)) return false;

  const ok = entry.statusCode === "OK" && !entry.error;
  if (filters.status === "ok") return ok;
  if (filters.status === "error") return !ok;
  return !filters.status || filters.status === "code:" + entry.statusCode;
}
