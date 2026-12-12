import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export interface SidebarSection {
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
}

export function useSidebarSection(name: "proto" | "collections" | "history"): SidebarSection {
  const key = `rpccall:${name}-collapsed`;
  const [collapsed, setState] = useState(() => {
    try { return localStorage.getItem(key) === "true"; }
    catch { return false; }
  });
  return {
    collapsed,
    setCollapsed(value) {
      setState(value);
      try { localStorage.setItem(key, String(value)); }
      catch { /* Keep the current session usable when storage is unavailable. */ }
    },
  };
}

interface HeaderProps extends SidebarSection {
  controls: string;
  label: string;
  title?: string;
  children: ReactNode;
}

export function SidebarHeader({ collapsed, setCollapsed, controls, label, title, children }: HeaderProps) {
  return (
    <div className="sidebar-header flex h-8 shrink-0 items-center gap-1 border-b border-[var(--line-soft)] bg-[var(--color-sidebar)] px-2">
      <button
        className="flex min-w-0 flex-1 items-center gap-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)] hover:text-[var(--text-normal)]"
        onClick={() => setCollapsed(!collapsed)}
        aria-label={label}
        aria-controls={controls}
        aria-expanded={!collapsed}
        title={title ?? label}
      >
        {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        <span className="truncate">{label}</span>
      </button>
      {children}
    </div>
  );
}
