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
import { CollectionDialog } from "./CollectionDialog";

interface Props {
  collection: AppCollection;
  onClose: () => void;
}

export function RunCollectionDialog({ collection, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const activeEnv = useEnvStore(s => s.activeEnv);
  const [requests, setRequests] = useState<SavedRequest[]>();
  const [results, setResults] = useState<BatchResult[]>([]);
  const [phase, setPhase] = useState<"idle" | "running" | "stopping" | "stopped" | "done">("idle");
  const [confirmEnv, setConfirmEnv] = useState<Environment>();
  const [startedAt, setStartedAt] = useState("");
  const [runEnv, setRunEnv] = useState<Environment | null>(null);
  const [error, setError] = useState("");
  const [exportPath, setExportPath] = useState("");
  const controller = useRef<AbortController>();
  const busy = phase === "running" || phase === "stopping";
  const finished = phase === "done" || phase === "stopped";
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
    setConfirmEnv(undefined);
    if (controller.current) {
      controller.current.abort();
      setError(i18n.t("collection:envChanged"));
    }
  }, [activeEnv, i18n]);

  const start = async () => {
    if (!requests?.length || controller.current || activeEnv !== useEnvStore.getState().activeEnv) return;
    if (activeEnv?.isProduction && confirmEnv !== activeEnv) {
      setConfirmEnv(activeEnv);
      return;
    }
    const task = new AbortController();
    controller.current = task;
    setConfirmEnv(undefined);
    setStartedAt(new Date().toISOString());
    setRunEnv(activeEnv);
    setPhase("running");
    setResults([]);
    setExportPath("");
    setError("");
    try {
      await runCollection(requests, task.signal, (request, signal) => runSavedRequest(request, signal, activeEnv),
        result => setResults(rows => [...rows, result]), i18n.language);
    } finally {
      controller.current = undefined;
      setPhase(task.signal.aborted ? "stopped" : "done");
    }
  };

  const exportReport = async (format: "json" | "html") => {
    if (!requests || !finished) return;
    try {
      const content = formatCollectionReport({
        collection: collection.name, startedAt, total: requests.length, stopped: phase === "stopped", results,
      }, format, i18n.language);
      const path = await window.go.main.App.ExportCollectionReport(content, format);
      setExportPath(path);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <CollectionDialog title={t("collection:run") + " · " + collection.name} busy={busy} onClose={onClose} className="w-[680px]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--line-soft)] px-4 py-3">
        <span className={cn("truncate font-semibold", env?.isProduction && "text-[var(--state-error)]")}>
          {env?.isProduction && t("collection:prod") + " · "}{env?.name ?? t("environment.noEnv")}
        </span>
        <span className="shrink-0">
          {phase === "stopped" && t("collection:stopped") + " · "}
          {t("collection:summary", { total: requests?.length ?? collection.requestCount, passed, failed: results.length - passed })}
        </span>
      </div>
      <div className="min-h-0 overflow-y-auto divide-y divide-[var(--line-soft)]">
        {!error && !requests?.length && (
          <p className="p-4 text-[var(--text-muted)]">{t(requests ? "collections.noRequests" : "collections.loading")}</p>
        )}
        {requests?.map((request, i) => {
          const result = results[i];
          const current = busy && i === results.length;
          const address = effectiveAddress(request.address, env);
          return (
            <div key={request.id} className={cn("space-y-1 px-4 py-2", current && "bg-[var(--state-info)]/10")}>
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{i + 1}. {request.name}</span>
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
                    {t(current ? "collection:running" : phase === "stopped" ? "collection:stopped" : "collection:ready")}
                  </span>
                )}
              </div>
              <div className="break-all text-[11px] text-[var(--text-muted)]">{request.serviceName}/{request.methodName}</div>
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
        {confirmEnv && <p role="alert" className="font-medium text-[var(--state-error)]">
          {t("collection:prodConfirm", { env: confirmEnv.name, count: requests?.length })}
        </p>}
        {(error || changed) && <p role="alert" className="break-all text-[var(--state-error)]">{error || t("collection:envChanged")}</p>}
        {exportPath && <p className="break-all text-[var(--state-success)]">{exportPath}</p>}
        <div className="flex justify-end gap-2">
          {confirmEnv && (
            <Button key="confirm-production" className="mr-auto" variant="danger" onClick={start}>
              <Play size={12} />{t("collection:confirmRun")}
            </Button>
          )}
          {finished && !confirmEnv && (["json", "html"] as const).map(format => (
            <Button key={format} onClick={() => exportReport(format)}>
              <Download size={12} />{t("collection:format", { format: format.toUpperCase() })}
            </Button>
          ))}
          {confirmEnv ? (
            <Button onClick={() => setConfirmEnv(undefined)}>{t("common.cancel")}</Button>
          ) : busy ? (
            <Button variant="danger" onClick={() => { setPhase("stopping"); controller.current?.abort(); }} disabled={phase === "stopping"}>
              <Square size={12} />{t(phase === "stopping" ? "collection:stopping" : "collection:stop")}
            </Button>
          ) : (
            <Button key="start" disabled={!requests?.length || changed} variant={activeEnv?.isProduction ? "danger" : "primary"} onClick={start}>
              <Play size={12} />{t("collection:start")}
            </Button>
          )}
        </div>
      </div>
    </CollectionDialog>
  );
}
