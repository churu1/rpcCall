import { memo, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore, type MetadataEntry } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { Clock, AlertCircle, CheckCircle2, Sparkles, Loader2, ChevronDown, ChevronRight, ChevronLeft, Copy, Stethoscope, X, Binary } from "lucide-react";
import { SearchBar, type SearchMatch } from "@/components/search/SearchBar";
import { TimingBar } from "./TimingBar";
import { highlightJsonHtml } from "@/components/editor/JsonEditor";
import { JsonTreeViewer } from "./JsonTreeViewer";
import { DecodeResultPanel } from "@/components/decode/DecodeResultPanel";
import { MetadataProfileDialog } from "@/components/metadata/MetadataProfileDialog";
import { copyResponseText, indexResponseMatches, pageBounds, parseResponseTree, rawPageSize, treeSearchIndex } from "@/lib/response-tools";
import {
  automaticResponseLimit,
  fetchDecodedProtobufFields,
  renderDecodedProtobufJson,
} from "@/lib/decode-protobuf-fields";
import { PanelTabs } from "@/components/ui/PanelTabs";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { IconButton } from "@/components/ui/IconButton";

function ReadonlyMetadataTable({ entries, emptyText }: { entries: MetadataEntry[]; emptyText: string }) {
  if (entries.length === 0) {
    return (
      <div className="p-3 text-xs text-[var(--text-muted)]">{emptyText}</div>
    );
  }
  return (
    <div className="flex flex-col gap-0.5 p-2">
      {entries.map((entry, i) => (
        <div key={i} className="flex items-center gap-2 text-xs font-[var(--font-mono)]">
          <span className="text-[var(--state-info)] shrink-0">{entry.key}:</span>
          <span className="text-[var(--text-muted)] truncate">{entry.value}</span>
        </div>
      ))}
    </div>
  );
}

const searchMarkClass =
  "bg-[var(--state-warn)]/22 text-[var(--text-normal)] rounded-sm px-[1px]";
const currentSearchMarkClass =
  "bg-[var(--state-warn)]/40 text-[var(--text-strong)] rounded-sm px-[1px]";

function renderJsonHtmlWithSearch(text: string, matches: SearchMatch[], currentIndex: number) {
  if (matches.length === 0) return highlightJsonHtml(text);

  const highlighted = highlightJsonHtml(text);
  let plainPos = 0;
  let matchIdx = 0;
  let openMatchIdx = -1;
  let out = "";

  const matchAt = (pos: number) => {
    while (matchIdx < matches.length && pos >= matches[matchIdx].end) {
      matchIdx++;
    }
    const match = matches[matchIdx];
    return match && pos >= match.start && pos < match.end ? matchIdx : -1;
  };

  const openMark = (idx: number) =>
    `<mark class="${idx === currentIndex ? currentSearchMarkClass : searchMarkClass}"${idx === currentIndex ? ' data-current-match="true"' : ""}>`;

  const closeOpenMark = () => {
    if (openMatchIdx !== -1) {
      out += "</mark>";
      openMatchIdx = -1;
    }
  };

  const syncMark = () => {
    const nextMatchIdx = matchAt(plainPos);
    if (nextMatchIdx === openMatchIdx) return;
    closeOpenMark();
    if (nextMatchIdx !== -1) {
      out += openMark(nextMatchIdx);
      openMatchIdx = nextMatchIdx;
    }
  };

  for (let i = 0; i < highlighted.length; i++) {
    const ch = highlighted[i];
    if (ch === "<") {
      closeOpenMark();
      const end = highlighted.indexOf(">", i);
      if (end === -1) {
        syncMark();
        out += ch;
        plainPos++;
        continue;
      }
      out += highlighted.slice(i, end + 1);
      i = end;
      syncMark();
      continue;
    }
    if (ch === "&") {
      syncMark();
      const end = highlighted.indexOf(";", i);
      if (end !== -1) {
        out += highlighted.slice(i, end + 1);
        i = end;
      } else {
        out += ch;
      }
      plainPos++;
      continue;
    }
    syncMark();
    out += ch;
    plainPos++;
  }
  closeOpenMark();
  return out;
}

const RawResponse = memo(function RawResponse({ text, live, matches, currentIndex }: {
  text: string; live: boolean; matches: SearchMatch[]; currentIndex: number;
}) {
  const { t } = useTranslation();
  const preRef = useRef<HTMLPreElement>(null);
  const current = matches[currentIndex];
  const lightweight = live || text.length > automaticResponseLimit || matches.length > 1000;
  const pages = lightweight ? Math.max(1, Math.ceil(text.length / rawPageSize)) : 1;
  const [manual, setManual] = useState<{ page: number; match?: SearchMatch }>();
  const requested = manual && manual.match === current ? manual.page
    : current ? Math.floor(current.start / rawPageSize) : live ? pages - 1 : 0;
  const page = Math.max(0, Math.min(requested, pages - 1));
  const { start, end } = pageBounds(text, page, current);
  const highlight = current && current.start >= start && current.start < end;
  const html = useMemo(() => lightweight ? "" : renderJsonHtmlWithSearch(text, matches, currentIndex),
    [text, lightweight, matches, currentIndex]);

  useEffect(() => {
    const pre = preRef.current;
    if (!pre) return;
    if (current) pre.querySelector("[data-current-match]")?.scrollIntoView({ block: "center" });
    else if (pre.parentElement && !live) pre.parentElement.scrollTop = 0;
  }, [current, page, live]);

  return (
    <>
      {pages > 1 && (
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-[var(--surface-1)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
          <span className="truncate" title={t("responseTools.large")}>{t("responseTools.large")}</span>
          <span className="flex shrink-0 items-center gap-1 tabular-nums">
            <IconButton size="sm" title={t("responseTools.previous")} disabled={page === 0}
              onClick={() => setManual({ page: page - 1, match: current })}><ChevronLeft size={14} /></IconButton>
            {page + 1} / {pages}
            <IconButton size="sm" title={t("responseTools.next")} disabled={page + 1 === pages}
              onClick={() => setManual({ page: page + 1, match: current })}><ChevronRight size={14} /></IconButton>
          </span>
        </div>
      )}
      <pre ref={preRef} className="text-[var(--rpccall-json-font-size)] p-3 font-[var(--font-mono)] leading-relaxed whitespace-pre-wrap break-all">
        {lightweight ? (
          highlight ? <>
            {text.slice(start, current.start)}
            <mark className={currentSearchMarkClass} data-current-match>{text.slice(current.start, current.end)}</mark>
            {text.slice(current.end, end)}
          </> : text.slice(start, end)
        ) : <code dangerouslySetInnerHTML={{ __html: html }} />}
      </pre>
    </>
  );
});

const noMatches: SearchMatch[] = [];

export function ResponseViewer() {
  const { t } = useTranslation();
  const tab = useAppStore(state => state.tabs.find(t => t.id === state.activeTabId));
  const [activePanel, setActivePanel] = useState<"body" | "headers" | "trailers" | "chain" | "decode">("body");
  const [decodeActive, setDecodeActive] = useState(false);
  const [treeSelection, setTreeSelection] = useState<symbol>();
  const [original, setOriginal] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showMetadataProfileDialog, setShowMetadataProfileDialog] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [searchCurrentIndex, setSearchCurrentIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const [decoded, setDecoded] = useState<{ key: symbol; body: string }>();

  const [aiResult, setAiResult] = useState<string | null>(null);
  const [aiType, setAiType] = useState<"analyze" | "diagnose" | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleAIAnalyze = async () => {
    if (!tab?.method || !tab.responseBody || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    setAiType("analyze");
    try {
      const result = await window.go.main.App.AIAnalyzeResponse(
        tab.method.serviceName,
        tab.method.methodName,
        tab.responseBody,
        tab.statusCode || "UNKNOWN"
      );
      setAiResult(result);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setAiError(msg);
      setAiResult(null);
    }
    setAiLoading(false);
  };

  const handleAIDiagnose = async () => {
    if (!tab?.method || !tab.statusCode || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    setAiType("diagnose");
    try {
      const trailers = tab.responseTrailers.map((t) => ({ key: t.key, value: t.value }));
      const result = await window.go.main.App.AIDiagnoseError(
        tab.method.serviceName,
        tab.method.methodName,
        tab.statusCode,
        tab.responseBody || "",
        trailers
      );
      setAiResult(result);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setAiError(msg);
      setAiResult(null);
    }
    setAiLoading(false);
  };

  const closeAIPanel = () => {
    setAiResult(null);
    setAiType(null);
    setAiError(null);
  };

  const handleDecodePayload = () => {
    if (!tab?.responseBody) return;
    document.dispatchEvent(new CustomEvent("rpccall:decode-payload", {
      detail: {
        payload: tab.responseBody,
        messageType: tab.method?.outputTypeName || "",
      },
    }));
  };

  const handleHighlight = useCallback((matches: SearchMatch[], currentIndex: number) => {
    setSearchMatches(matches);
    setSearchCurrentIndex(currentIndex);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        e.stopPropagation();
        setShowSearch((prev) => !prev);
      }
    };
    el.addEventListener("keydown", handleKeyDown);
    return () => el.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    const handler = () => setActivePanel("chain");
    document.addEventListener("rpccall:show-chain-results", handler);
    return () => document.removeEventListener("rpccall:show-chain-results", handler);
  }, []);

  useEffect(() => {
    const onDecodeActive = (e: Event) => {
      const custom = e as CustomEvent<{ active?: boolean }>;
      const active = !!custom.detail?.active;
      setDecodeActive(active);
      if (active) {
        setActivePanel("decode");
      } else {
        setActivePanel((prev) => (prev === "decode" ? "body" : prev));
      }
    };
    window.addEventListener("rpccall:decode-active", onDecodeActive as EventListener);
    return () => window.removeEventListener("rpccall:decode-active", onDecodeActive as EventListener);
  }, []);

  const chainResults = tab?.chainResults;
  useEffect(() => {
    if (activePanel === "chain" && (!chainResults || chainResults.length === 0)) {
      setActivePanel("body");
    }
  }, [activePanel, chainResults]);

  const body = tab?.responseBody ?? "";
  const loading = !!tab?.isLoading;
  // Each new response starts in text mode. A previous tab's tree selection must
  // never trigger eager parsing or expansion of a newly arrived large reply.
  const identity = useMemo(() => Symbol(), [tab?.id, body, loading]);
  const viewMode = identity === treeSelection ? "tree" : "raw";

  useEffect(() => {
    setDecoded(undefined);
    if (loading || !body || body.length > automaticResponseLimit || body.includes("\n---\n")) return;
    let cancelled = false;
    fetchDecodedProtobufFields(body).then(fields => {
      if (cancelled) return;
      const text = renderDecodedProtobufJson(body, fields);
      if (text !== body) setDecoded({ key: identity, body: text });
    }).catch(() => {
      // Decoding is optional. The original response is always available.
    });
    return () => { cancelled = true; };
  }, [body, identity, loading]);

  const hasDecoded = decoded?.key === identity;
  const displayBody = hasDecoded && !original ? decoded.body : body;
  const tree = useMemo(() => viewMode === "tree" ? parseResponseTree(displayBody) : undefined,
    [viewMode, displayBody]);
  const searchIndex = useMemo(() => {
    if (!showSearch || tree === undefined) return;
    try { return treeSearchIndex(tree); } catch { return undefined; }
  }, [showSearch, tree]);
  const canSaveDefaultMetadata = useMemo(() => {
    if (loading || tab?.statusCode !== "OK" || !body || body.includes("\n---\n")) return false;
    return body.length > automaticResponseLimit ? /^\s*[\[{]/.test(body) : !!parseResponseTree(body);
  }, [loading, tab?.statusCode, body]);

  useEffect(() => {
    if (!copyNotice) return;
    const timer = setTimeout(() => setCopyNotice(""), 2200);
    return () => clearTimeout(timer);
  }, [copyNotice]);

  async function copyOriginal() {
    try {
      await copyResponseText(body);
      setCopyNotice(t("responseTools.copied"));
    } catch {
      setCopyNotice(t("responseTools.copyFailed"));
    }
  }

  if (!tab) return null;

  const responseTabs: { key: "body" | "headers" | "trailers" | "decode" | "chain"; label: string }[] = [
    { key: "body", label: t("panels.response") },
    { key: "headers", label: `${t("panels.headers")} (${tab.responseMetadata.length})` },
    { key: "trailers", label: `${t("panels.trailers")} (${tab.responseTrailers.length})` },
  ];
  if (decodeActive) responseTabs.push({ key: "decode", label: t("decode.result") });
  if (tab.chainResults && tab.chainResults.length > 0) {
    responseTabs.push({ key: "chain", label: `${t("chain.results")} (${tab.chainResults.length})` });
  }

  const statusColor = tab.statusCode
    ? tab.statusCode === "OK"
      ? "text-[var(--state-success)]"
      : "text-[var(--state-error)]"
    : "";
  const checks = tab.assertionResults ?? [];
  const passed = checks.filter(c => c.passed).length;

  return (
    <div className="flex flex-col h-full bg-[var(--surface-1)]" ref={containerRef} tabIndex={-1}>
      <div className="flex flex-wrap items-center shrink-0 border-b border-[var(--line-soft)]">
        <div className="min-w-0 flex-[1_1_150px] flex items-center overflow-x-auto scrollbar-none">
          <PanelTabs
            active={activePanel}
            onChange={(k) => setActivePanel(k)}
            tabs={responseTabs}
          />
        </div>
        <div className="flex items-center gap-1 px-2 text-xs max-w-full overflow-x-auto whitespace-nowrap [&>*]:shrink-0 empty:hidden">
          {tab.statusCode && tab.statusCode !== "OK" && tab.method && (
            <IconButton
              onClick={handleAIDiagnose}
              disabled={aiLoading}
              size="sm"
              tone="danger"
              className="h-7 w-7 border-transparent bg-transparent"
              title={t("ai.diagnose")}
              aria-label={t("ai.diagnose")}
            >
              {aiLoading && aiType === "diagnose" ? <Loader2 size={12} className="animate-spin" /> : <Stethoscope size={12} />}
            </IconButton>
          )}
          {tab.responseBody && tab.method && (
            <IconButton
              onClick={handleAIAnalyze}
              disabled={aiLoading}
              size="sm"
              tone="primary"
              className="h-7 w-7 border-transparent bg-transparent"
              title={t("ai.analyze")}
              aria-label={t("ai.analyze")}
            >
              {aiLoading && aiType === "analyze" ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            </IconButton>
          )}
          {tab.responseBody && (
            <IconButton
              onClick={handleDecodePayload}
              size="sm"
              tone="primary"
              className="h-7 w-7 border-transparent bg-transparent"
              title={t("decode.decodeThisPayload")}
              aria-label={t("decode.decodeThisPayload")}
            >
              <Binary size={12} />
            </IconButton>
          )}
          {canSaveDefaultMetadata && (
            <Button
              onClick={() => setShowMetadataProfileDialog(true)}
              size="sm"
              variant="ghost"
              className="h-7"
              title={t("metadataProfile.saveDefault")}
            >
              {t("metadataProfile.saveDefault")}
            </Button>
          )}
          {tab.statusCode && (
            <span className={cn("order-first flex items-center gap-1 font-medium", statusColor)}>
              {tab.statusCode === "OK" ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
              <Badge tone={tab.statusCode === "OK" ? "success" : "danger"}>{tab.statusCode}</Badge>
            </span>
          )}
          {tab.elapsedMs !== null && (
            <span className="order-first flex items-center gap-1 text-[var(--text-muted)]">
              <Clock size={12} />
              {tab.elapsedMs}ms
            </span>
          )}
        </div>
      </div>
      {activePanel === "body" && tab.timing && (
        <TimingBar timing={tab.timing} />
      )}
      {activePanel === "body" && checks.length > 0 && (
        <details className="max-h-[130px] shrink-0 overflow-auto border-b px-3 py-1.5 text-xs">
          <summary className={cn("cursor-pointer font-medium", passed === checks.length ? "text-[var(--state-success)]" : "text-[var(--state-error)]")}>
            {t("responseTools.assertions", { passed, total: checks.length })}
          </summary>
          {checks.map((check, i) => (
            <div key={i} className="mt-1.5 flex items-start gap-2 break-all">
              <Badge tone={check.passed ? "success" : "danger"} className="shrink-0">{t(check.passed ? "responseTools.passed" : "responseTools.failed")}</Badge>
              <span>{check.message}</span>
            </div>
          ))}
        </details>
      )}
      {activePanel === "body" && (
        <SearchBar
          visible={showSearch}
          onClose={() => setShowSearch(false)}
          text={showSearch ? searchIndex?.text ?? displayBody : ""}
          indexMatches={displayBody.length > automaticResponseLimit ? indexResponseMatches : undefined}
          onHighlight={handleHighlight}
          onQueryChange={setSearchQuery}
        />
      )}
      {activePanel === "body" && !!body && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-1">
          {!loading && <PanelTabs<"raw" | "tree">
            active={viewMode}
            onChange={key => setTreeSelection(key === "tree" ? identity : undefined)}
            tabs={[
              { key: "raw", label: t("responseTools.text") },
              { key: "tree", label: t("response.tree") },
            ]}
            className="px-0 py-0"
          />}
          {hasDecoded && (
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setOriginal(!original)}>
              {t(original ? "responseTools.decoded" : "responseTools.original")}
            </Button>
          )}
          {viewMode === "tree" && (
            <span className="truncate text-[10px] text-[var(--text-muted)]" title={t("responseTools.fieldHint")}>{t("responseTools.fieldHint")}</span>
          )}
          {copyNotice && <span role="status" className="shrink-0 text-[11px]">{copyNotice}</span>}
          <IconButton size="sm" className="ml-auto shrink-0" title={t("responseTools.copyOriginal")}
            aria-label={t("responseTools.copyOriginal")} onClick={copyOriginal}><Copy size={13} /></IconButton>
        </div>
      )}
      {(aiResult || aiError) && (
        <div className="border-b border-[var(--line-soft)]">
          <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--surface-1)]">
            <span className="text-[11px] font-medium text-[var(--text-strong)] flex items-center gap-1.5">
              {aiType === "diagnose" ? <Stethoscope size={12} /> : <Sparkles size={12} />}
              {aiType === "diagnose" ? t("ai.diagnosisTitle") : t("ai.analysisTitle")}
            </span>
            <IconButton onClick={closeAIPanel} size="sm" title={t("common.close")} aria-label={t("common.close")}>
              <X size={14} />
            </IconButton>
          </div>
          <div className="max-h-[200px] overflow-auto px-3 py-2">
            {aiError ? (
              <div className="text-[11px] text-[var(--state-error)]">{aiError}</div>
            ) : (
              <pre className="text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-normal)] font-[var(--font-mono)]">
                {aiResult}
              </pre>
            )}
          </div>
        </div>
      )}
      <div className="flex-1 overflow-auto selectable">
        {activePanel === "decode" ? (
          <DecodeResultPanel />
        ) : activePanel === "chain" && tab.chainResults ? (
          <ChainResultsView results={tab.chainResults} />
        ) : activePanel === "body" ? (
          body ? (
            tree !== undefined && (!showSearch || searchIndex) ? (
              <JsonTreeViewer
                key={tab.id}
                json={displayBody}
                parsed={tree}
                searchQuery={showSearch ? searchQuery : ""}
                currentOffset={showSearch ? searchMatches[searchCurrentIndex]?.start : undefined}
                index={searchIndex}
              />
            ) : (
              <RawResponse
                key={tab.id}
                text={displayBody}
                live={loading}
                matches={showSearch ? searchMatches : noMatches}
                currentIndex={showSearch ? searchCurrentIndex : -1}
              />
            )
          ) : (
            <div className="flex items-center justify-center h-full text-[var(--text-muted)] text-xs">
              {t("response.noResponse")}
            </div>
          )
        ) : activePanel === "headers" ? (
          <ReadonlyMetadataTable entries={tab.responseMetadata} emptyText={t("response.noEntries")} />
        ) : activePanel === "trailers" ? (
          <ReadonlyMetadataTable entries={tab.responseTrailers} emptyText={t("response.noEntries")} />
        ) : null}
      </div>
      {showMetadataProfileDialog && (
        <MetadataProfileDialog
          tab={tab}
          onClose={() => setShowMetadataProfileDialog(false)}
        />
      )}
    </div>
  );
}

function initialChainExpansion(results: ChainStepResult[]) {
  return new Set(results.filter(r => (r.body?.length ?? 0) <= automaticResponseLimit).map(r => r.index));
}

function ChainResultsView({ results }: { results: ChainStepResult[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<Set<number>>(() => initialChainExpansion(results));

  useEffect(() => {
    setExpanded(initialChainExpansion(results));
  }, [results]);

  const toggle = (i: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-1 p-2">
      {results.map((r) => (
        <div key={r.index} className="border border-[var(--line-soft)] rounded-lg overflow-hidden bg-[var(--surface-0)]">
          <div
            className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-[var(--surface-1)] transition-colors"
            onClick={() => toggle(r.index)}
          >
            {expanded.has(r.index) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span className="text-xs font-medium">{t("chain.stepN", { n: r.index + 1 })}</span>
            <span className={cn(
              "text-[10px] font-mono px-1.5 py-0.5 rounded",
              r.statusCode === "OK"
                ? "text-[var(--state-success)] bg-[var(--state-success)]/12"
                : "text-[var(--state-error)] bg-[var(--state-error)]/12"
            )}>
              {r.statusCode}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] ml-auto flex items-center gap-1">
              <Clock size={10} />
              {r.elapsedMs}ms
            </span>
          </div>
          {expanded.has(r.index) && (
            <div className="bg-[var(--surface-1)] border-t border-[var(--line-soft)] overflow-auto max-h-[300px]">
              {r.error ? (
                <pre className="px-3 py-2 text-xs whitespace-pre-wrap text-[var(--state-error)]">{r.error}</pre>
              ) : r.body ? (
                <RawResponse text={r.body} live={false} matches={noMatches} currentIndex={-1} />
              ) : (
                <div className="px-3 py-2 text-xs text-[var(--text-muted)]">{t("chain.empty")}</div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
