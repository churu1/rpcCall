import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { ChevronRight, ChevronDown, ChevronLeft, Copy, Braces, Variable } from "lucide-react";
import { useEnvStore } from "@/store/env-store";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { fetchDecodedProtobufFields, renderDecodedProtobufJson } from "@/lib/decode-protobuf-fields";
import {
  childPath, copyResponseText, fieldText, matchingChild, treeSearchIndex, variableUpdate,
} from "@/lib/response-tools";

type SearchIndex = ReturnType<typeof treeSearchIndex>;
type Field = { name?: string; path: string; data: unknown };

interface JsonTreeViewerProps {
  json: string;
  parsed?: unknown;
  searchQuery?: string;
  currentOffset?: number;
  index?: SearchIndex;
}

interface TreeProps {
  query: string;
  current: number;
  index?: SearchIndex;
  onSelect: (field: Field) => void;
}

function Highlight({ text, start, tree }: { text: string; start: number; tree: TreeProps }) {
  const { query, current } = tree;
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const selected = current - start;
  const parts: React.ReactNode[] = [];
  let offset = 0;
  // Bound markup on long scalar values, keeping the selected result reachable.
  while (offset < text.length) {
    let at = lower.indexOf(needle, offset);
    if (at < 0) break;
    if (parts.length >= 200) {
      if (selected < offset || selected >= text.length) break;
      at = selected;
    } else if (at < selected && at + query.length > selected) {
      at = selected;
    }
    if (offset < at) parts.push(text.slice(offset, at));
    const active = at === selected;
    parts.push(
      <mark
        key={at}
        className={active ? "bg-[var(--state-warn)]/40 text-[var(--text-strong)]" : "bg-[var(--state-warn)]/20 text-[var(--text-normal)]"}
        data-current-tree-match={active || undefined}
      >{text.slice(at, at + query.length)}</mark>
    );
    offset = at + query.length;
  }
  return <>{parts}{text.slice(offset)}</>;
}

const pageSize = 80;

function JsonNode({ field, depth, tree, start = 0 }: {
  field: Field; depth: number; tree: TreeProps; start?: number;
}) {
  const { t } = useTranslation();
  const { name, data, path } = field;
  const [expanded, setExpanded] = useState(depth === 0 && typeof data === "object");
  const [manual, setManual] = useState({ page: 0, current: -1 });
  const isArray = Array.isArray(data);
  const container = typeof data === "object" && data !== null;
  const starts = container ? tree.index?.children.get(data) : undefined;
  const selected = matchingChild(starts, tree.current);
  const open = expanded || selected >= 0;
  const keys = useMemo(() => container && !isArray && open ? Object.keys(data) : null, [data, container, isArray, open]);
  const length = isArray ? data.length : keys?.length ?? 0;
  const pages = Math.ceil(length / pageSize);
  const page = manual.current === tree.current ? Math.min(manual.page, Math.max(0, pages - 1)) : Math.max(0, Math.floor(selected / pageSize));
  const navigate = (page: number) => setManual({ page, current: tree.current });
  const label = name !== undefined && (
    <span className="text-[var(--text-muted)] break-all"><Highlight text={name} start={start} tree={tree} />:</span>
  );
  const row = {
    "data-response-field": true,
    onContextMenu: () => tree.onSelect(field),
    style: { paddingLeft: depth * 16 },
  };

  if (!container) {
    const string = typeof data === "string";
    const text = String(data);
    const valueStart = start + (name === undefined ? 0 : name.length + 1);
    const long = text.length > 4096;
    const active = tree.current >= valueStart && tree.current < valueStart + text.length;
    // A single base64 field can be larger than the rest of the tree. Keep a
    // search hit in context without laying out the entire scalar automatically.
    const shortened = long && !expanded;
    const from = shortened && active ? Math.max(0, tree.current - valueStart - 120) : 0;
    const to = shortened ? from + 240 + (active ? tree.query.length : 0) : text.length;
    const color = string ? "text-[var(--color-syntax-string)]" : data === null ? "text-[var(--state-warn)] italic" :
      typeof data === "boolean" ? "text-[var(--color-syntax-boolean)]" : "text-[var(--color-syntax-number)]";
    return (
      <div {...row} className="flex items-start gap-1 py-0.5 hover:bg-[var(--surface-1)] rounded">
        {label}
        <span className={"whitespace-pre-wrap break-all " + color}>
          {string && '"'}{from > 0 && "…"}
          <Highlight text={text.slice(from, to)} start={valueStart + from} tree={tree} />
          {to < text.length && "…"}{string && '"'}
          {long && (
            <button className="ml-2 text-xs text-[var(--state-info)]" onClick={() => setExpanded(!expanded)}>
              {t(shortened ? "responseTools.expand" : "responseTools.collapse")}
            </button>
          )}
        </span>
      </div>
    );
  }

  return (
    <div>
      <div {...row} className="flex items-center gap-1 py-0.5 rounded hover:bg-[var(--surface-1)]">
        <button className="flex min-w-0 items-center gap-1 text-left" aria-expanded={open} onClick={() => setExpanded(!expanded)}>
          {open ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
          {label}
          <span className="text-[var(--text-muted)]">
            {isArray ? (open ? "[" : "[" + data.length + "]") : (open ? "{" : "{…}")}
          </span>
        </button>
        {open && pages > 1 && (
          <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <IconButton size="sm" disabled={!page} onClick={() => navigate(page - 1)} title={t("responseTools.previous")}><ChevronLeft size={12} /></IconButton>
            {page + 1}/{pages}
            <IconButton size="sm" disabled={page + 1 >= pages} onClick={() => navigate(page + 1)} title={t("responseTools.next")}><ChevronRight size={12} /></IconButton>
          </span>
        )}
      </div>
      {open && (
        <>
          {Array.from({ length: Math.min(pageSize, length - page * pageSize) }, (_, i) => {
            const pos = page * pageSize + i;
            const key = keys ? keys[pos] : pos;
            const child = { name: String(key), data: (data as Record<string, unknown>)[key], path: childPath(path, key) };
            return <JsonNode key={key} field={child} depth={depth + 1} tree={tree} start={starts?.[pos]} />;
          })}
          <div style={{ paddingLeft: depth * 16 }} className="text-[var(--text-muted)]">{isArray ? "]" : "}"}</div>
        </>
      )}
    </div>
  );
}

function VariableDialog({ field, env, onClose }: { field: Field; env: Environment; onClose: (saved: boolean) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(field.name ?? "value");
  const [confirm, setConfirm] = useState<Extract<ReturnType<typeof variableUpdate>, { state: "overwrite" }>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    const { activeEnv, updateEnvironment } = useEnvStore.getState();
    setError("");
    try {
      const next = variableUpdate(activeEnv, env.id, name, fieldText(field.data), confirm);
      if (next.state === "overwrite") return setConfirm(next);
      if (next.state !== "ready") return setError(t("responseTools." + next.state));
      if (!activeEnv) return;
      setBusy(true);
      await updateEnvironment(activeEnv.id, activeEnv.name, next.variables, activeEnv.color, activeEnv.isProduction);
      onClose(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(false); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[360px] max-w-[90vw] -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-[var(--surface-0)] p-4 shadow-xl text-xs">
          <Dialog.Title className="font-medium text-sm">{t("responseTools.toVariable")}</Dialog.Title>
          <Dialog.Description className="my-2 truncate text-[var(--text-muted)]">{t("responseTools.target", { name: env.name })} · {field.path}</Dialog.Description>
          <form onSubmit={e => { e.preventDefault(); void save(); }}>
            <Input autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              aria-label={t("responseTools.variable")} placeholder={t("responseTools.variable")} disabled={busy}
              value={name} onChange={e => { setName(e.target.value); setConfirm(undefined); setError(""); }} />
            {confirm && <div className="mt-2 break-all text-[var(--state-warn)]">{t("responseTools.overwrite", { key: confirm.key })}</div>}
            {error && <div role="alert" className="mt-2 text-[var(--state-error)]">{error}</div>}
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => onClose(false)}>{t("common.cancel")}</Button>
              <Button type="submit" variant={confirm ? "danger" : "primary"} disabled={busy || !name.trim()}>
                {t(confirm ? "responseTools.confirm" : "common.save")}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const menuItem = "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-[var(--surface-2)]";

export const JsonTreeViewer = memo(function JsonTreeViewer({
  json, parsed, searchQuery = "", currentOffset = -1, index,
}: JsonTreeViewerProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [decoded, setDecoded] = useState<{ source: string; text: string }>();
  const [field, setField] = useState<Field>();
  const [target, setTarget] = useState<Environment>();
  const [notice, setNotice] = useState("");
  const onSelect = useCallback((item: Field) => setField(item), []);

  // Standalone decode panels do not supply a parsed model. The response panel
  // owns its original/decoded switch and shares one model with its search index.
  useEffect(() => {
    if (parsed !== undefined) return;
    let cancelled = false;
    fetchDecodedProtobufFields(json).then(fields => {
      if (!cancelled) setDecoded({ source: json, text: renderDecodedProtobufJson(json, fields) });
    }).catch(() => { });
    return () => { cancelled = true; };
  }, [json, parsed]);

  const data = useMemo(() => {
    if (parsed !== undefined) return parsed;
    try { return JSON.parse(decoded?.source === json ? decoded.text : json); } catch { return undefined; }
  }, [json, parsed, decoded]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!searchQuery || currentOffset < 0) return;
    const frame = requestAnimationFrame(() => {
      containerRef.current?.querySelector("[data-current-tree-match]")?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentOffset, searchQuery, data]);

  async function copy(selected: Field, path: boolean) {
    try {
      await copyResponseText(path ? selected.path : fieldText(selected.data));
      setNotice(t("responseTools.copied"));
    } catch {
      setNotice(t("responseTools.copyFailed"));
    }
  }

  function saveVariable() {
    const env = useEnvStore.getState().activeEnv;
    if (!env) return setNotice(t("responseTools.noEnvironment"));
    setTarget(env);
  }

  if (data === undefined) {
    return <pre className="p-3 whitespace-pre-wrap text-[var(--rpccall-json-font-size)]">{json}</pre>;
  }
  return (
    <>
      {notice && <div role="status" className="sticky top-0 z-10 bg-[var(--surface-1)] px-3 py-1 text-xs">{notice}</div>}
      <ContextMenu.Root modal={false}>
        <ContextMenu.Trigger asChild>
          <div ref={containerRef} onContextMenu={event => {
            if (!(event.target as Element).closest("[data-response-field]")) event.preventDefault();
          }} className="text-[var(--rpccall-json-font-size)] text-[var(--text-normal)] font-mono p-2 select-text">
            <JsonNode field={{ data, path: "$" }} depth={0} tree={{ query: searchQuery, current: currentOffset, index, onSelect }} />
          </div>
        </ContextMenu.Trigger>
        {field && <ContextMenu.Portal>
          <ContextMenu.Content className="z-50 min-w-[174px] rounded-lg border bg-[var(--surface-0)] p-1 text-xs shadow-xl">
            <ContextMenu.Label className="max-w-[260px] truncate px-2 py-1 text-[11px] text-[var(--text-muted)]">{field.path}</ContextMenu.Label>
            <ContextMenu.Item className={menuItem} onSelect={() => void copy(field, true)}><Braces size={13} />{t("responseTools.path")}</ContextMenu.Item>
            <ContextMenu.Item className={menuItem} onSelect={() => void copy(field, false)}><Copy size={13} />{t("responseTools.value")}</ContextMenu.Item>
            <ContextMenu.Item className={menuItem} onSelect={saveVariable}><Variable size={13} />{t("responseTools.toVariable")}</ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>}
      </ContextMenu.Root>
      {target && field && <VariableDialog field={field} env={target} onClose={saved => {
        setTarget(undefined);
        if (saved) setNotice(t("responseTools.saved"));
      }} />}
    </>
  );
});
