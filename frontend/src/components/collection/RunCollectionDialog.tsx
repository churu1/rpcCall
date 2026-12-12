import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useEnvStore } from "@/store/env-store";
import { runCollection, type BatchResult } from "@/lib/collection-assertions";
import { formatCollectionReport } from "@/lib/collection-report";
import { runSavedRequest } from "@/lib/request-runner";
import { effectiveAddress } from "@/lib/request-data";
import { cn } from "@/lib/utils";
import { ModalDialog } from "@/components/ui/ModalDialog";

interface Props {
  collection: AppCollection;
  onClose: () => void;
}

export function RunCollectionDialog({ collection, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const activeEnv = useEnvStore(s => s.activeEnv);
  const [requests, setRequests] = useState<SavedRequest[]>();
  const [results, setResults] = useState<BatchResult[]>([]);
  const [phase, setPhase] = useState<"idle" | "running" | "stopping" | "stopped" | "failedStop" | "done">("idle");
  const [excluded, setExcluded] = useState(new Set<number>());
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [attempt, setAttempt] = useState<SavedRequest[]>([]);
  const [pending, setPending] = useState<{ env: Environment; rows: SavedRequest[] }>();
  const [startedAt, setStartedAt] = useState("");
  const [runEnv, setRunEnv] = useState<Environment | null>(null);
  const [error, setError] = useState("");
  const [exportPath, setExportPath] = useState("");
  const controller = useRef<AbortController>();
  const busy = phase === "running" || phase === "stopping";
  const finished = !busy && phase !== "idle";
  const choosing = phase === "idle" && !pending;
  const selected = requests?.filter(row => !excluded.has(row.id)) ?? [];
  const rows = pending?.rows ?? (phase === "idle" ? requests : attempt);
  const failedIds = new Set(results.filter(r => !r.passed).map(r => r.requestId));
  const failed = attempt.filter(row => failedIds.has(row.id));
  const env = phase === "idle" ? activeEnv : runEnv;
  const changed = finished && env !== activeEnv;
  const passed = results.filter(r => r.passed).length;

  useEffect(() => {
    let active = true;
    window.go.main.App.ListCollectionRequests(collection.id).then(rows => {
      if (active) setRequests(rows ?? []);
    }).catch(err => { if (active) setError(String(err)); });
    return () => { active = false; controller.current?.abort(); };
  }, [collection.id]);

  useEffect(() => {
    setPending(undefined);
    if (controller.current) {
      controller.current.abort();
      setError(i18n.t("collection:envChanged"));
    }
  }, [activeEnv, i18n]);

  const start = async (batch: SavedRequest[], confirmed?: Environment) => {
    if (!batch.length || controller.current || activeEnv !== useEnvStore.getState().activeEnv) return;
    if (confirmed && confirmed !== activeEnv) return;
    if (activeEnv?.isProduction && !confirmed) {
      setPending({ env: activeEnv, rows: batch });
      return;
    }
    const task = new AbortController();
    controller.current = task;
    setPending(undefined);
    setStartedAt(new Date().toISOString());
    setRunEnv(activeEnv);
    setAttempt(batch);
    setPhase("running");
    setResults([]);
    setExportPath("");
    setError("");
    let completed = 0;
    try {
      await runCollection(batch, task.signal, (request, signal) => runSavedRequest(request, signal, activeEnv, confirmed),
        result => {
          completed++;
          setResults(rows => [...rows, result]);
        }, i18n.language, stopOnFailure);
    } finally {
      controller.current = undefined;
      setPhase(task.signal.aborted ? "stopped" : completed < batch.length ? "failedStop" : "done");
    }
  };

  const exportReport = async (format: "json" | "html") => {
    if (!requests || !finished) return;
    try {
      const content = formatCollectionReport({
        collection: collection.name, startedAt, total: attempt.length, stopped: phase !== "done", results,
      }, format, i18n.language);
      const path = await window.go.main.App.ExportCollectionReport(content, format);
      setExportPath(path);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <ModalDialog title={t("collection:run") + " · " + collection.name} busy={busy} onClose={onClose} className="w-[680px]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--line-soft)] px-4 py-2">
        <span className={cn("truncate font-semibold", env?.isProduction && "text-[var(--state-error)]")}>
          {env?.isProduction && t("collection:prod") + " · "}{env?.name ?? t("environment.noEnv")}
        </span>
        {choosing ? (
          <div className="flex flex-wrap items-center gap-2">
            <span>{t("collection:runSelected", { count: selected.length, total: requests?.length ?? 0 })}</span>
            <Button size="sm" variant="ghost" onClick={() => setExcluded(excluded.size ? new Set() : new Set(requests?.map(r => r.id)))}>
              {t(excluded.size ? "collection:selectAll" : "collection:deselect")}
            </Button>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-stop-on-failure checked={stopOnFailure} onChange={e => setStopOnFailure(e.target.checked)}
                autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              {t("collection:stopOnFailure")}
            </label>
          </div>
        ) : !pending && (
          <span className="text-[11px]">
            {phase === "stopped" && t("collection:stopped") + " · "}
            {phase === "failedStop" && t("collection:failedStop") + " · "}
            {t("collection:summary", { total: attempt.length, passed, failed: results.length - passed })}
            {attempt.length > results.length && " · " + t("collection:remaining", { count: attempt.length - results.length })}
          </span>
        )}
      </div>
      <div className="min-h-0 overflow-y-auto divide-y divide-[var(--line-soft)]">
        {!error && !requests?.length && (
          <p className="p-4 text-[var(--text-muted)]">{t(requests ? "collections.noRequests" : "collections.loading")}</p>
        )}
        {rows?.map((request, i) => {
          const result = pending ? undefined : results[i];
          const current = busy && i === results.length;
          const address = effectiveAddress(request.address, env);
          return (
            <div key={request.id} className={cn("space-y-1 px-4 py-2", current && "bg-[var(--state-info)]/10")}>
              <div className="flex items-center gap-2">
                {choosing && <input type="checkbox" data-run-id={request.id} aria-label={request.name}
                  autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                  checked={!excluded.has(request.id)} onChange={() => {
                    const next = new Set(excluded);
                    if (next.has(request.id)) next.delete(request.id);
                    else next.add(request.id);
                    setExcluded(next);
                  }} />}
                <span className="truncate font-medium" title={request.name}>{i + 1}. {request.name}</span>
                <span className="flex-1 truncate text-[11px] text-[var(--text-muted)]" title={address}>{address}</span>
                {result ? (
                  <>
                    <span className="shrink-0 font-mono">{result.statusCode} · {result.elapsedMs} ms</span>
                    <span className={result.passed ? "text-[var(--state-success)]" : "text-[var(--state-error)]"}>
                      {t(result.passed ? "collection:passed" : "collection:failed")}
                    </span>
                  </>
                ) : (
                  <span className="shrink-0 text-[var(--text-muted)]">
                    {t(current ? "collection:running" : finished && !pending ? "collection:stopped" : "collection:ready")}
                  </span>
                )}
              </div>
              <div className="break-all text-[11px] text-[var(--text-muted)]">{request.serviceName}/{request.methodName}</div>
              {pending && <p className="break-all font-mono">{address}</p>}
              {result?.checks.map((check, n) => (
                <p key={n} className={cn("break-all text-[11px]", check.passed ? "text-[var(--state-success)]" : "text-[var(--state-error)]")}>
                  {check.passed ? "✓" : "✗"} {check.message}
                </p>
              ))}
              {result?.error && <p className="break-all text-[11px] text-[var(--text-muted)]">{result.error}</p>}
            </div>
          );
        })}
      </div>
      <div className="shrink-0 space-y-2 border-t border-[var(--line-soft)] px-4 py-3">
        <p className="text-[11px] text-[var(--text-muted)]">{t(finished ? "collection:redacted" : "collection:defaultRule")}</p>
        {pending && <p role="alert" className="font-medium text-[var(--state-error)]">
          {t("collection:prodConfirm", { env: pending.env.name, count: pending.rows.length })}
        </p>}
        {(error || changed) && <p role="alert" className="break-all text-[var(--state-error)]">{error || t("collection:envChanged")}</p>}
        {exportPath && <p className="break-all text-[var(--state-success)]">{exportPath}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {pending ? (
            <>
              <Button onClick={() => setPending(undefined)}>{t("common.cancel")}</Button>
              <Button key="confirm-production" variant="danger" disabled={changed}
                onClick={() => start(pending.rows, pending.env)}>
                <Play size={12} />{t("collection:confirmRun")}
              </Button>
            </>
          ) : busy ? (
            <Button variant="danger" onClick={() => { setPhase("stopping"); controller.current?.abort(); }} disabled={phase === "stopping"}>
              <Square size={12} />{t(phase === "stopping" ? "collection:stopping" : "collection:stop")}
            </Button>
          ) : (
            <>
              {finished && <>
                <Button variant="ghost" className="mr-auto" onClick={() => {
                  setResults([]); setPhase("idle"); setError(""); setExportPath("");
                }}>{t("collection:choose")}</Button>
                {(["json", "html"] as const).map(format => (
                  <Button key={format} onClick={() => exportReport(format)}>
                    <Download size={12} />{t("collection:format", { format: format.toUpperCase() })}
                  </Button>
                ))}
                {failed.length > 0 && <Button disabled={changed} onClick={() => start(failed)}>
                  {t("collection:retry")}
                </Button>}
              </>}
              <Button key="start" disabled={!selected.length || changed} variant={activeEnv?.isProduction ? "danger" : "primary"}
                onClick={() => start(finished ? attempt : selected)}>
                <Play size={12} />{t(finished ? "collection:again" : "collection:start")}
              </Button>
            </>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
