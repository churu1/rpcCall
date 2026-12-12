import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

type Pane = "sidebar" | "request" | "history";
const defaults = { sidebar: 280, request: 50, history: 192 };

export function usePaneSize(name: Pane, min: number, max: number) {
  const storageKey = "rpccall:pane:" + name;
  const [preferred, setPreferred] = useState(() => {
    try {
      const value = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(value) && value > 0) return value;
    } catch { /* Storage may be unavailable. */ }
    return defaults[name];
  });
  const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)));
  const value = clamp(preferred);
  const update = (input: number, reset = false) => {
    const next = reset ? defaults[name] : clamp(input);
    setPreferred(next);
    try { localStorage.setItem(storageKey, String(next)); } catch { /* Session-only. */ }
  };
  return {name, value, min, max, update};
}

export function SplitHandle({pane}: {pane: ReturnType<typeof usePaneSize>}) {
  const {t} = useTranslation();
  const {name, value, min, max, update} = pane;
  const horizontal = name === "history";
  const step = name === "request" ? 2 : 12;
  const stop = useRef<() => void>();
  useLayoutEffect(() => () => stop.current?.(), []);

  const start = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    stop.current?.();
    const el = event.currentTarget;
    const parent = el.parentElement!.getBoundingClientRect();
    const {cursor, userSelect} = document.body.style;
    el.dataset.active = "true";
    document.body.style.cursor = horizontal ? "row-resize" : "col-resize";
    document.body.style.userSelect = "none";
    const move = (e: globalThis.MouseEvent) => {
      const x = e.clientX - parent.left;
      update(horizontal ? parent.bottom - e.clientY : name === "sidebar" ? x : 100 * x / parent.width);
    };
    const finish = () => {
      delete el.dataset.active;
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
      document.removeEventListener("mousemove",move);
      document.removeEventListener("mouseup",finish);
      window.removeEventListener("blur",finish);
      stop.current = undefined;
    };
    stop.current = finish;
    document.addEventListener("mousemove",move);
    document.addEventListener("mouseup",finish);
    window.addEventListener("blur",finish);
  };
  const label = t("workspace." + name);
  return <div data-split={name} role="separator" tabIndex={0} aria-label={label} title={label + " · " + t("workspace.resize")}
    aria-orientation={horizontal ? "horizontal" : "vertical"} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
    aria-valuetext={String(value) + (name === "request" ? "%" : " px")}
    className={cn("shrink-0 bg-transparent transition-colors hover:bg-[var(--state-info)]/45 focus-visible:bg-[var(--state-info)]/45 data-[active=true]:bg-[var(--state-info)]",
      horizontal ? "h-[5px] cursor-row-resize" : "w-[5px] cursor-col-resize")}
    onMouseDown={start} onDoubleClick={() => update(0, true)}
    onKeyDown={e => {
      if (e.key === (horizontal ? "ArrowUp" : "ArrowRight")) update(value + step);
      else if (e.key === (horizontal ? "ArrowDown" : "ArrowLeft")) update(value - step);
      else if (e.key === "Home") update(min);
      else if (e.key === "End") update(max);
      else if (e.key === "Enter") update(0,true);
      else return;
      e.preventDefault();
    }}
  />;
}
