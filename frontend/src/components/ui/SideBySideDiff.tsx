import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { diffText } from "@/lib/text-diff";
import { cn } from "@/lib/utils";
import { Button } from "./Button";
import { IconButton } from "./IconButton";

interface Props {
  leftTitle: string;
  rightTitle: string;
  leftText: string;
  rightText: string;
}

export function SideBySideDiff({ leftTitle, rightTitle, leftText, rightText }: Props) {
  const { t } = useTranslation();
  const [changesOnly, setChangesOnly] = useState(false);
  const [page, setPage] = useState(0);
  const diff = useMemo(() => diffText(leftText, rightText), [leftText, rightText]);
  const rows = useMemo(() => changesOnly ? diff.rows.filter(row => row.changed) : diff.rows, [diff,changesOnly]);
  const size = diff.chunks ? 8 : 120;
  const pages = Math.ceil(rows.length / size);
  const current = Math.min(page, Math.max(0,pages-1));
  const visible = rows.slice(current*size, (current+1)*size);
  const same = !diff.added && !diff.removed;

  return <>
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--line-soft)] px-3 py-1 text-[11px]">
      <Button variant={changesOnly ? "primary" : "secondary"} size="sm" aria-pressed={changesOnly}
        onClick={() => { setChangesOnly(!changesOnly); setPage(0); }}>{t("compare.only")}</Button>
      {same ? <span>{t("compare.identical")}</span> : <>
        <span className="font-mono text-[var(--state-error)]">−{diff.removed}</span>
        <span className="font-mono text-[var(--color-method-unary)]">+{diff.added}</span>
      </>}
      {diff.chunks && <span className="text-[var(--text-muted)]">{t("compare.chunks")}</span>}
      {diff.approximate && <span className="text-[var(--state-warn)]">{t("compare.approx")}</span>}
      {pages > 1 && <div className="ml-auto flex items-center gap-1">
        <IconButton size="sm" disabled={!current} title={t("compare.previous")} onClick={() => setPage(current-1)}><ChevronLeft size={12} /></IconButton>
        <span>{current+1} / {pages}</span>
        <IconButton size="sm" disabled={current+1 === pages} title={t("compare.next")} onClick={() => setPage(current+1)}><ChevronRight size={12} /></IconButton>
      </div>}
    </div>
    <div className="grid shrink-0 grid-cols-2 border-b border-[var(--line-soft)] text-[11px] text-[var(--text-muted)]">
      <div title={leftTitle} className="truncate border-r border-[var(--line-soft)] px-3 py-2">A · {leftTitle}</div>
      <div title={rightTitle} className="truncate px-3 py-2">B · {rightTitle}</div>
    </div>
    <div key={changesOnly + ":" + current} data-diff className="min-h-0 flex-1 select-text overflow-auto font-mono text-[11px] leading-5">
      {visible.map(row => (
        <div key={row.left + ":" + row.right} data-changed={row.changed} className="grid grid-cols-2">
          {(["left","right"] as const).map(side => {
            const line = row[side];
            const minus = side === "left";
            return <div key={side} className={cn("flex min-w-0 items-start gap-2 pr-2", minus && "border-r border-[var(--line-soft)]",
              line < 0 ? "bg-[var(--surface-2)]" : row.changed && (minus ?
                "bg-[var(--state-error)]/10 text-[var(--state-error)]" :
                "bg-[var(--color-method-unary)]/10 text-[var(--color-method-unary)]"))}>
              <span className="min-w-[4.5em] shrink-0 select-none text-right text-[var(--text-muted)]">
                {line >= 0 && (line+1) + (row.changed ? minus ? " −" : " +" : "  ")}
              </span>
              <span className="min-h-5 min-w-0 whitespace-pre-wrap break-all">{diff[side][line]}</span>
            </div>;
          })}
        </div>
      ))}
      {!visible.length && <p className="p-6 text-center text-[var(--text-muted)]">{t("compare.identical")}</p>}
    </div>
  </>;
}
