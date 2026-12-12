import { useState } from "react";
import { useTranslation } from "react-i18next";
import * as Popover from "@radix-ui/react-popover";
import { ListFilter } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { type HistoryFilters, type HistoryEntry, noFilters } from "@/lib/history-filter";

interface Props {
  entries: HistoryEntry[];
  projects: Map<string, string>;
  filters: HistoryFilters;
  methodAvailable: boolean;
  onChange: (filters: HistoryFilters) => void;
}

export function HistoryFilterMenu({ entries, projects, filters, methodAvailable, onChange }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const projectIds = new Set(entries.map(e => e.projectId || ""));
  const codes = new Set(entries.map(e => e.statusCode).filter(code => code && code !== "OK"));
  if (filters.project !== null) projectIds.add(filters.project);
  if (filters.status.startsWith("code:")) codes.add(filters.status.slice(5));
  const count = [filters.project !== null, filters.status, filters.minMs, filters.currentMethod].filter(Boolean).length;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button title={t("historyFilter.filter")} className="flex shrink-0 items-center gap-1 rounded px-1 text-[11px] hover:bg-[var(--surface-2)]">
          <ListFilter size={13} />{t("historyFilter.filter")}{!!count && <span className="text-[var(--state-info)]">({count})</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content data-history-filter side="top" align="end" sideOffset={6} collisionPadding={8}
          className="z-40 flex max-h-[88vh] w-64 max-w-[90vw] flex-col gap-2 overflow-auto rounded-lg border border-[var(--line-soft)] bg-[var(--surface-0)] p-3 text-xs shadow-xl">
          <label>{t("historyFilter.project")}
            <select className="ui-input mt-1 w-full" value={filters.project === null ? "" : "id:" + filters.project}
              onChange={e => onChange({...filters, project: e.target.value ? e.target.value.slice(3) : null, currentMethod: false})}>
              <option value="">{t("historyFilter.allProjects")}</option>
              {[...projectIds].map(id => <option key={id} value={"id:" + id}>{projects.get(id) || id || t("historyFilter.unknown")}</option>)}
            </select>
          </label>
          <label>{t("historyFilter.status")}
            <select className="ui-input mt-1 w-full" value={filters.status} onChange={e => onChange({...filters, status:e.target.value})}>
              <option value="">{t("historyFilter.allStatuses")}</option>
              <option value="ok">{t("historyFilter.ok")}</option>
              <option value="error">{t("historyFilter.failed")}</option>
              {[...codes].sort().map(code => <option key={code} value={"code:" + code}>{code}</option>)}
            </select>
          </label>
          <label>{t("historyFilter.minMs")}
            <Input className="mt-1" dense inputMode="numeric" value={filters.minMs} placeholder="0"
              onChange={e => { if (/^\d{0,12}$/.test(e.target.value)) onChange({...filters, minMs:e.target.value}); }} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={filters.currentMethod} disabled={!methodAvailable && !filters.currentMethod}
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              onChange={e => onChange({...filters, currentMethod:e.target.checked, project:null})} />
            {t("historyFilter.current")}
          </label>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => onChange(noFilters)}>{t("historyFilter.reset")}</Button>
            <Button size="sm" variant="primary" onClick={() => setOpen(false)}>{t("historyFilter.done")}</Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
