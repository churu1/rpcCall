import { useMemo, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { IconButton } from "@/components/ui/IconButton";
import type { ProtoFile, ServiceMethod } from "@/store/app-store";

interface Props {
  collapsed: boolean;
  files: ProtoFile[];
  onOpen: (method: ServiceMethod) => void;
  onInspect: (method: ServiceMethod) => void;
  onClose: () => void;
}

const normalize = (s: string) => s.toLowerCase().replace(/[\s._/\\-]+/g, "");

export function ProtoSearch({ collapsed, files, onOpen, onInspect, onClose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(80);
  const entries = useMemo(() => files.flatMap(file => {
    const source = normalize(file.path);
    return (file.services ?? []).flatMap(service => (service.methods ?? []).map(method => ({
      method, source, path: file.path, key: normalize(method.fullName),
    })));
  }), [files]);
  const results = useMemo(() => {
    const tokens = query.trim().split(/\s+/).map(normalize);
    return entries.filter(row => tokens.every(token => row.key.includes(token) || row.source.includes(token)));
  }, [entries, query]);

  return (
    <div className={collapsed ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
      <div className="flex shrink-0 items-center gap-1 p-1">
        <Input autoFocus dense data-proto-search value={query} placeholder={t("protoNav.hint")}
          onChange={e => { setQuery(e.target.value); setLimit(80); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") onClose();
            if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && results.length) onOpen(results[0].method);
            e.stopPropagation();
          }} />
        <IconButton title={t("common.close")} size="sm" onClick={onClose}><X size={12} /></IconButton>
      </div>
      <div data-proto-results key={query} className="min-h-0 flex-1 overflow-auto overscroll-contain text-xs">
        <div className="px-2 py-1 text-[11px] text-[var(--text-muted)]">
          {results.length ? t("protoNav.results", { count: results.length }) : t("protoNav.noMatch")}
        </div>
        {results.slice(0, limit).map(({method, path}) =>
          <div key={path + method.fullName} className="flex items-center gap-1 px-2 py-1 hover:bg-[var(--surface-2)]">
            <button className="min-w-0 flex-1 text-left" title={method.fullName + "\n" + path} onClick={() => onOpen(method)}>
              <div className="truncate font-medium">{method.methodName}</div>
              <div className="truncate text-[10px] text-[var(--text-muted)]">{method.serviceName}</div>
            </button>
            <IconButton title={t("protoNav.schema")} size="sm" onClick={() => onInspect(method)}><BookOpen size={12} /></IconButton>
          </div>)}
        {limit < results.length &&
          <button className="w-full py-2 text-[var(--state-info)]" onClick={() => setLimit(limit + 80)}>{t("protoNav.more")}</button>}
      </div>
    </div>
  );
}
