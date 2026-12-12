import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Copy } from "lucide-react";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { copyResponseText } from "@/lib/response-tools";
import type { ServiceMethod } from "@/store/app-store";

interface Props {
  projectId: string;
  method: ServiceMethod;
  onClose: () => void;
}

export function MethodSchemaDialog({ projectId, method, onClose }: Props) {
  const { t } = useTranslation();
  const [schema, setSchema] = useState<MethodSchema>();
  const [error, setError] = useState("");
  const [side, setSide] = useState<"input" | "output">("input");
  const [path, setPath] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [copyState, setCopyState] = useState("");
  const rpc = "/" + method.serviceName + "/" + method.methodName;

  useEffect(() => {
    let active = true;
    window.go.main.App.GetMethodSchema(projectId, method.serviceName, method.methodName)
      .then(result => { if (active) setSchema(result); })
      .catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [projectId, method]);

  const root = schema?.[side] ?? "";
  const current = path[path.length - 1] || root;
  const fields = schema?.messages[current] ?? [];
  const query = filter.trim().toLowerCase();
  const matches = fields.filter(f => !query ||
    [f.name, f.jsonName, "#" + f.number, f.type, f.comment, f.rule, f.oneof, ...(f.values ?? [])]
      .join(" ").toLowerCase().includes(query));
  const goTo = (next: string[]) => {
    setFilter("");
    setPath(next);
  };
  const follow = (name: string) => {
    const previous = path.indexOf(name);
    // A reference to an ancestor goes back to it, keeping even mutual cycles bounded.
    goTo(name === root ? [] : previous < 0 ? [...path, name] : path.slice(0, previous + 1));
  };

  return (
    <ModalDialog title={t("protoNav.schema")} onClose={onClose} className="h-[600px] w-[700px]">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-2">
        <code className="min-w-0 flex-1 select-text truncate" title={rpc}>{rpc}</code>
        {copyState && <span role="status">{copyState}</span>}
        <IconButton size="sm" title={t("protoNav.copy")} onClick={() => copyResponseText(rpc)
          .then(() => setCopyState(t("protoNav.copied"))).catch(() => setCopyState(t("protoNav.copyFail")))}>
          <Copy size={13} />
        </IconButton>
      </div>
      {error ? <p className="overflow-auto break-all p-4 text-[var(--state-error)]">{error}</p> : !schema ?
        <p className="p-4">{t("protoNav.loading")}</p> : <>
          {schema.comment && <p className="mx-4 max-h-16 shrink-0 select-text overflow-auto whitespace-pre-wrap break-words text-[var(--text-muted)]">{schema.comment}</p>}
          <div className="flex shrink-0 items-center gap-2 px-4 py-2">
            {(["input", "output"] as const).map(key =>
              <Button key={key} size="sm" aria-pressed={side === key} variant={side === key ? "primary" : "secondary"}
                onClick={() => { setSide(key); goTo([]); }}>{t("protoNav." + key)}</Button>)}
            <Input dense value={filter} onChange={e => setFilter(e.target.value)} placeholder={t("protoNav.filter")} />
          </div>
          <div className="flex shrink-0 items-center gap-2 border-y border-[var(--line-soft)] bg-[var(--surface-1)] px-4 py-1.5">
            {!!path.length && <IconButton size="sm" title={t("protoNav.back")} onClick={() => goTo(path.slice(0,-1))}><ArrowLeft size={12} /></IconButton>}
            <code className="truncate select-text font-semibold" title={[root,...path].join(" → ")}>{current}</code>
            <span className="ml-auto text-[var(--text-muted)]">{matches.length}/{fields.length}</span>
          </div>
          <div key={side + current} className="min-h-0 flex-1 select-text overflow-auto">
            {!matches.length && <p className="p-5 text-center text-[var(--text-muted)]">{t(fields.length ? "protoNav.noFields" : "protoNav.empty")}</p>}
            {matches.map(f => (
              <div key={f.number} className="border-b border-[var(--line-soft)] px-4 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2 break-all font-mono">
                  <span className="text-[var(--text-muted)]">#{f.number}</span>
                  <strong>{f.name}</strong>
                  {f.jsonName !== f.name && <span className="text-[var(--text-muted)]">JSON · {f.jsonName}</span>}
                  {f.rule && <span>{f.rule}</span>}
                  {f.oneof && <span>oneof {f.oneof}</span>}
                  {f.message && f.message !== current ?
                    <button className="text-left text-[var(--state-info)] underline" onClick={() => follow(f.message)}>{f.type}</button> :
                    <span>{f.type}{f.message === current && " · " + t("protoNav.self")}</span>}
                </div>
                {!!f.values?.length && <p className="mt-1 break-words font-mono text-[11px]">{f.values.join(" · ")}</p>}
                {f.comment && <p className="mt-1 whitespace-pre-wrap break-words text-[var(--text-muted)]">{f.comment}</p>}
              </div>
            ))}
          </div>
        </>}
    </ModalDialog>
  );
}
