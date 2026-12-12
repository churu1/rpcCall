import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Check } from "lucide-react";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { copyResponseText } from "@/lib/response-tools";
import { Button } from "@/components/ui/Button";

interface Props {
  command: { share:string; local:string };
  isStreaming: boolean;
  onClose: () => void;
}

export function GrpcurlDialog({ command, isStreaming, onClose }: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"share" | "local">("share");
  const [status, setStatus] = useState<"idle" | "copied" | "failed" | "copying">("idle");

  const handleCopy = async () => {
    setStatus("copying");
    try {
      await copyResponseText(command[mode]);
      setStatus("copied");
    } catch { setStatus("failed"); }
  };

  return (
    <ModalDialog title={t("grpcurl.title")} onClose={onClose} className="w-[680px]">
      <div className="flex shrink-0 gap-1 px-4 pt-3">
        {(["share","local"] as const).map(key =>
          <Button size="sm" key={key} aria-pressed={key === mode} disabled={status === "copying"}
            variant={mode === key ? "primary" : "secondary"} onClick={() => {setMode(key);setStatus("idle");}}>
            {t("exportMode." + key)}
          </Button>)}
      </div>
      <div className="min-h-0 overflow-auto px-4 py-3">
        <p className={mode === "share" ? "text-[var(--text-muted)]" : "text-[var(--state-error)]"}>
          {t("exportMode." + mode + "Note")}
        </p>
        <pre className="my-2 select-text whitespace-pre-wrap break-all rounded-md border border-[var(--line-soft)] bg-[var(--surface-2)] p-3 font-mono text-[11px]">
          {command[mode]}
        </pre>
        {isStreaming && <p className="text-[11px] text-[var(--state-info)]">{t("grpcurl.streamingNote")}</p>}
        {status === "failed" && <p role="alert" className="text-[var(--state-error)]">{t("exportMode.copyFail")}</p>}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--line-soft)] px-4 py-3">
        <Button onClick={onClose} variant="ghost">{t("common.close")}</Button>
        <Button onClick={handleCopy} disabled={status === "copying"} variant="primary">
          {status === "copied" ? <Check size={12} /> : <Copy size={12} />}
          {status === "copied" ? t("grpcurl.copied") : t(mode === "share" ? "exportMode.copyShare" : "exportMode.copyLocal")}
        </Button>
      </div>
    </ModalDialog>
  );
}
