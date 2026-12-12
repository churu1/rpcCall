import { useSidebarSection } from "@/components/layout/SidebarHeader";
import { SplitHandle, usePaneSize } from "@/components/layout/SplitHandle";
import { replayMethod } from "@/lib/request-runner";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { scoreFuzzyText } from "@/lib/fuzzy-search";
import { Clock, Trash2, RefreshCw, CheckCircle2, AlertCircle, ChevronUp, ChevronDown, GitCompareArrows, Search } from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { HISTORY_LIST_LIMIT } from "@/lib/history-limits";

import { matchesHistory, noFilters, type HistoryEntry } from "@/lib/history-filter";
import { findMethod } from "@/lib/request-data";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { HistoryFilterMenu } from "./HistoryFilterMenu";

const INITIAL_VISIBLE_COUNT = 100;
const VISIBLE_STEP = 100;

export interface HistoryDetail extends HistoryEntry {
  methodType: string;
  timeoutSec: number;
  requestBody: string;
  requestMetadata: { key: string; value: string }[];
  responseBody: string;
  responseHeaders: { key: string; value: string }[];
  responseTrailers: { key: string; value: string }[];
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
}

export function HistoryPanel({ viewportHeight }: { viewportHeight: number }) {
  const { t } = useTranslation();
  const { addTab, updateTab, setActiveProjectId } = useAppStore.getState();
  const projects = useAppStore(s => s.protoProjects);
  const projectNames = useMemo(() => new Map(projects.map(p => [p.id,p.name])), [projects]);
  const projectId = useAppStore(s => s.getActiveTab()?.projectId);
  const method = useAppStore(s => s.getActiveTab()?.method);
  const files = useAppStore(s => s.protoFiles);
  const current = useMemo(() => {
    if (!method || !projectId) return null;
    const short = method.serviceName.split(".").pop()!;
    const resolved = findMethod(files, projectId, { serviceName:short, methodName:method.methodName });
    const legacyName = resolved?.serviceName === method.serviceName ? short : undefined;
    return { ...method, projectId, legacyName };
  }, [files, projectId, method]);
  const [filters, setFilters] = useState(noFilters);
  const [removal, setRemoval] = useState<{ entries: HistoryEntry[]; title: string; filtered?: boolean }>();
  const loadId = useRef(0);
  const [loadError, setLoadError] = useState("");
  const [replayError, setReplayError] = useState("");
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const {collapsed, setCollapsed} = useSidebarSection("history");
  const pane = usePaneSize("history", 140, Math.max(140,Math.min(580, Math.floor(viewportHeight*0.44))));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [compareIds, setCompareIds] = useState<Set<number>>(new Set());
  const [diffData, setDiffData] = useState<{ left: HistoryDetail; right: HistoryDetail } | null>(null);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);

  const loadHistory = useCallback(async () => {
    const id = ++loadId.current;
    try {
      const data: HistoryEntry[] = (await window.go.main.App.GetHistory(HISTORY_LIST_LIMIT)) ?? [];
      if (loadId.current !== id) return;
      setEntries(data);
      setLoadError("");
      setCompareIds(ids => new Set([...ids].filter(id => data.some(entry => entry.id === id))));
    } catch (error) {
      if (loadId.current === id) setLoadError(String(error));
    }
  }, []);

  useEffect(() => {
    loadHistory();
    const onRefresh = () => loadHistory();
    window.addEventListener("rpccall:history-refresh", onRefresh);
    const interval = setInterval(loadHistory, 30000);
    return () => {
      window.removeEventListener("rpccall:history-refresh", onRefresh);
      clearInterval(interval);
      loadId.current++;
    };
  }, [loadHistory]);

  const handleReplay = async (entry: HistoryEntry) => {
    setSelectedId(entry.id);
    try {
      const detail: HistoryDetail = await window.go.main.App.GetHistoryDetail(entry.id);
      if (!detail) throw new Error(t("historyFilter.missing"));

      setReplayError("");
      const { projectId, method } = await replayMethod(detail);
      const tabId = addTab(method);
      setActiveProjectId(projectId);
      updateTab(tabId, {
        projectId,
        timeoutSec: detail.timeoutSec || 30,
        tlsAddress: detail.address,
        responseSource: {
          projectId: projectId ?? "", address: detail.address, serviceName: detail.serviceName, methodName: detail.methodName,
          methodType: method.methodType, body: detail.requestBody, metadata: detail.requestMetadata ?? [],
          useTls: detail.useTls, certPath: detail.certPath, keyPath: detail.keyPath, caPath: detail.caPath,
          timeoutSec: detail.timeoutSec || 30,
        },
        address: detail.address,
        requestBody: detail.requestBody,
        metadata: detail.requestMetadata?.map((m) => ({ ...m, enabled: true })) ?? [],
        responseBody: detail.responseBody || detail.error || "",
        responseMetadata: detail.responseHeaders?.map((m) => ({ ...m, enabled: true })) ?? [],
        responseTrailers: detail.responseTrailers?.map((m) => ({ ...m, enabled: true })) ?? [],
        statusCode: detail.statusCode || null,
        elapsedMs: detail.elapsedMs ?? null,
        useTls: detail.useTls ?? false,
        certPath: detail.certPath ?? "",
        keyPath: detail.keyPath ?? "",
        caPath: detail.caPath ?? "",
      });
    } catch (error) {
      setReplayError(String(error));
    }
  };

  const confirmRemoval = async () => {
    if (!removal) return;
    setRemoval(undefined);
    try {
      await window.go.main.App.DeleteHistoryEntries(removal.entries.map(e => e.id));
      setReplayError("");
      setCompareIds(new Set());
      await loadHistory();
    } catch (error) { setReplayError(String(error)); }
  };

  const handleClick = (entry: HistoryEntry, e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey) {
      setCompareIds((prev) => {
        const next = new Set(prev);
        if (next.has(entry.id)) {
          next.delete(entry.id);
        } else if (next.size < 2) {
          next.add(entry.id);
        } else {
          const arr = Array.from(next);
          next.delete(arr[0]);
          next.add(entry.id);
        }
        return next;
      });
    } else {
      setCompareIds(new Set());
      handleReplay(entry);
    }
  };

  const handleCompare = async () => {
    const ids = Array.from(compareIds);
    if (ids.length !== 2) return;
    try {
      const [left, right] = await Promise.all([
        window.go.main.App.GetHistoryDetail(ids[0]),
        window.go.main.App.GetHistoryDetail(ids[1]),
      ]);
      if (!left || !right) throw new Error(t("historyFilter.missing"));
      setDiffData({ left, right });
    } catch (error) { setReplayError(String(error)); }
  };

  const filteredEntries = useMemo(() => {
    const q = query.trim();
    return entries.filter((entry) => {
      if (!matchesHistory(entry, filters, current)) return false;
      if (!q) return true;
      const text = [
        entry.serviceName,
        entry.methodName,
        entry.address,
        entry.statusCode,
        entry.error || "",
        projectNames.get(entry.projectId) || "",
      ].join(" ");
      return text.toLowerCase().includes(q.toLowerCase()) || scoreFuzzyText(text, q) >= 0;
    });
  }, [entries, query, current, filters, projectNames]);

  const filtering = Boolean(query.trim() || filters.project !== null || filters.status || filters.minMs || filters.currentMethod);
  const clearTitle = t(filtering ? "historyFilter.clearResults" : "history.clear");
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
    setCompareIds(new Set());
  }, [query, filters, filters.currentMethod ? current : null]);

  const visibleEntries = filteredEntries.slice(0, visibleCount);
  const hasMore = visibleEntries.length < filteredEntries.length;

  const reset = () => {
    setQuery("");
    setFilters(noFilters);
  };

  return (
    <>
    {!collapsed && <SplitHandle pane={pane} />}
    <div data-history-panel className="flex max-h-[52%] shrink-0 flex-col overflow-hidden border-t border-[var(--line-soft)] bg-[var(--surface-1)]"
      style={{height:collapsed ? "2rem" : pane.value}}>
      <div className="flex shrink-0 items-center justify-between px-3 h-8 border-b border-[var(--line-soft)]">
        <button
          className="flex items-center gap-1 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-normal)]"
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          {t("history.title")} ({filtering ? filteredEntries.length + "/" : ""}{entries.length})
        </button>
        <div className="flex items-center gap-1">
          {compareIds.size === 2 && (
            <Button
              onClick={handleCompare}
              size="sm"
              variant="primary"
              className="h-6 px-2 text-[10px]"
              title={t("history.compare")}
            >
              <GitCompareArrows size={11} />
              {t("history.compare")}
            </Button>
          )}
          {compareIds.size === 1 && (
            <span className="flex items-center gap-1 text-[10px] text-[var(--state-info)]">
              <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[var(--state-info)] text-white text-[8px] font-bold">A</span>
              {t("history.selectToCompare")}
            </span>
          )}
          <IconButton
            size="sm"
            className="h-6 w-6 border-0 bg-transparent"
            onClick={loadHistory}
            title={t("services.reload")}
          >
            <RefreshCw size={12} />
          </IconButton>
          {entries.length > 0 && (
            <IconButton
              size="sm"
              tone="danger"
              className="h-6 w-6 border-0 bg-transparent"
              disabled={!filteredEntries.length}
              onClick={() => setRemoval({ entries: filteredEntries, title: clearTitle, filtered: filtering })}
              title={clearTitle}
            >
              <Trash2 size={12} />
            </IconButton>
          )}
        </div>
      </div>
      {(loadError || replayError) && <div role="alert" className="max-h-12 overflow-auto break-all px-3 text-xs text-[var(--state-error)]">{loadError || replayError}</div>}
      {!collapsed && (
        <div className="flex min-h-0 flex-1 flex-col">
          {(entries.length > 0 || filtering) && (
            <div className="flex items-center gap-1 px-2 py-1 border-b border-[var(--line-soft)] shrink-0">
              <Search size={11} className="text-[var(--text-muted)] shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("history.searchPlaceholder")}
                className="flex-1 min-w-0 bg-transparent text-[11px] outline-none placeholder:text-[var(--text-muted)]"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-form-type="other"
                data-lpignore="true"
              />
              <HistoryFilterMenu entries={entries} projects={projectNames} filters={filters} methodAvailable={!!current} onChange={setFilters} />
              {filtering && (
                <button
                  onClick={reset}
                  className="text-[var(--text-muted)] hover:text-[var(--text-normal)] text-[10px] px-1"
                  title={t("historyFilter.reset")}
                >
                  ✕
                </button>
              )}
            </div>
          )}
          <div className="overflow-y-auto flex-1">
            {entries.length === 0 ? (
              <div className="flex items-center justify-center h-full text-[var(--text-muted)] text-xs">
                {t("history.noHistory")}
              </div>
            ) : filteredEntries.length === 0 ? (
              <div className="flex items-center justify-center h-full text-[var(--text-muted)] text-xs">
                {t("history.noFilteredHistory")}
              </div>
            ) : (
              <>
                {visibleEntries.map((entry) => {
                  const compareArr = Array.from(compareIds);
                  const compareIndex = compareArr.indexOf(entry.id);
                  const isCompare = compareIndex !== -1;
                  return (
                  <div
                    key={entry.id}
                    data-history-id={entry.id}
                    title={[new Date(entry.timestamp).toLocaleString(), projectNames.get(entry.projectId) || entry.projectId, entry.serviceName + "/" + entry.methodName, entry.address, entry.statusCode, entry.error].filter(Boolean).join("\n")}
                    className={cn(
                      "flex items-center gap-2 px-3 py-1.5 cursor-pointer text-xs border-b border-[var(--line-soft)] group transition-colors duration-150",
                      selectedId === entry.id && !isCompare
                        ? "bg-[var(--state-info)]/12 border-l-2 border-l-[var(--state-info)] pl-2.5"
                        : isCompare
                          ? "bg-[var(--state-info)]/8 border-l-2 border-l-[var(--state-info)] pl-2.5"
                          : "hover:bg-[var(--surface-2)]"
                    )}
                    onClick={(e) => handleClick(entry, e)}
                  >
                    {isCompare ? (
                      <span className="flex items-center justify-center w-4 h-4 rounded-full bg-[var(--state-info)] text-white text-[9px] font-bold shrink-0">
                        {compareIndex === 0 ? "A" : "B"}
                      </span>
                    ) : entry.statusCode === "OK" && !entry.error ? (
                      <CheckCircle2 size={12} className="text-[var(--color-method-unary)] shrink-0" />
                    ) : (
                      <AlertCircle size={12} className="text-[var(--state-error)] shrink-0" />
                    )}
                    <span className="text-[var(--text-muted)] font-mono text-[10px] shrink-0">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    {entry.projectId && <span className="max-w-[15%] shrink-0 truncate text-[10px] text-[var(--text-muted)]">{projectNames.get(entry.projectId) || entry.projectId}</span>}
                    <span className="min-w-0 truncate font-medium">
                      {entry.serviceName}/{entry.methodName}
                    </span>
                    {entry.statusCode && entry.statusCode !== "OK" && <span className="max-w-[20%] shrink-0 truncate text-[10px] text-[var(--state-error)]">{entry.statusCode}</span>}
                    <span className="min-w-0 truncate text-[var(--text-muted)]">
                      {entry.address}
                    </span>
                    <span className="flex items-center gap-0.5 text-[var(--text-muted)] shrink-0 ml-auto">
                      <Clock size={10} />
                      {entry.elapsedMs}ms
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setRemoval({entries:[entry],title:t("historyFilter.remove")});
                      }}
                      title={t("historyFilter.remove")}
                      className="opacity-0 focus:opacity-100 group-hover:opacity-100 p-0.5 hover:bg-[var(--surface-1)] rounded text-[var(--text-muted)] hover:text-[var(--state-error)]"
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                  );
                })}
                {hasMore && (
                  <button
                    onClick={() => setVisibleCount((c) => c + VISIBLE_STEP)}
                    className="w-full py-1.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-normal)] hover:bg-[var(--surface-2)] transition-colors"
                  >
                    {t("history.loadMore", { shown: visibleEntries.length, total: filteredEntries.length })}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {removal && <ConfirmDialog title={removal.title}
        message={<>
          <p>{t(removal.filtered ? "historyFilter.reviewFiltered" : "historyFilter.review", {count:removal.entries.length})}</p>
          {removal.entries.length === 1 && <code className="mt-2 block break-all">{removal.entries[0].serviceName}/{removal.entries[0].methodName} · {removal.entries[0].address}</code>}
        </>} onCancel={() => setRemoval(undefined)} onConfirm={confirmRemoval} />}
      {diffData && (
        <DiffViewer
          left={diffData.left}
          right={diffData.right}
          onClose={() => setDiffData(null)}
        />
      )}
    </div>
    </>
  );
}
