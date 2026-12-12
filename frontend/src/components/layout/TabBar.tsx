import { Input } from "@/components/ui/Input";
import { useState, useCallback, useRef, useEffect, useLayoutEffect } from "react";
import { useAppStore } from "@/store/app-store";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { X, Plus } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { useTabClose } from "@/hooks/useTabClose";

interface ContextMenuState {
  tabId: string;
  x: number;
  y: number;
}

export function TabBar() {
  const { t } = useTranslation();
  const { tabs, activeTabId, setActiveTab, addTab, reorderTabs, duplicateTab, reopenTab, closedTabs } = useAppStore();
  const { requestClose, requestCloseByIds, dialog } = useTabClose();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [justDroppedId, setJustDroppedId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const dragCounterRef = useRef(0);
  const current = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    current.current?.scrollIntoView({block:"nearest",inline:"nearest"});
  }, [activeTabId]);
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el || !contextMenu) return;
    el.style.left = Math.max(4, Math.min(contextMenu.x, window.innerWidth-el.offsetWidth-4)) + "px";
    el.style.top = Math.max(4, Math.min(contextMenu.y, window.innerHeight-el.offsetHeight-4)) + "px";
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ id: string }>).detail;
      if (detail?.id) requestClose(detail.id);
    };
    document.addEventListener("rpccall:request-close-tab", handler as EventListener);
    return () => document.removeEventListener("rpccall:request-close-tab", handler as EventListener);
  }, [requestClose]);

  const handleDragStart = useCallback((e: React.DragEvent, index: number) => {
    setDragIndex(index);
    setJustDroppedId(null);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
    const el = e.currentTarget as HTMLElement;
    el.style.opacity = "0.4";
  }, []);

  const handleDragEnd = useCallback((e: React.DragEvent) => {
    (e.currentTarget as HTMLElement).style.opacity = "1";
    setDragIndex(null);
    setDragOverIndex(null);
    dragCounterRef.current = 0;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const handleDragEnter = useCallback((index: number) => {
    dragCounterRef.current++;
    setDragOverIndex(index);
  }, []);

  const handleDragLeave = useCallback(() => {
    dragCounterRef.current--;
    if (dragCounterRef.current <= 0) {
      setDragOverIndex(null);
      dragCounterRef.current = 0;
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent, toIndex: number) => {
      e.preventDefault();
      const fromIndex = Number(e.dataTransfer.getData("text/plain"));
      if (!isNaN(fromIndex) && fromIndex !== toIndex) {
        const movedTab = tabs[fromIndex];
        reorderTabs(fromIndex, toIndex);
        if (movedTab) {
          setJustDroppedId(movedTab.id);
          setTimeout(() => setJustDroppedId(null), 500);
        }
      }
      setDragIndex(null);
      setDragOverIndex(null);
      dragCounterRef.current = 0;
    },
    [reorderTabs, tabs]
  );

  const handleContextMenu = (e: React.MouseEvent, tabId: string, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveTab(tabId);
    setContextMenu({ tabId, x: e.clientX, y: e.clientY });
  };

  const handleMouseDown = (e: React.MouseEvent, tabId: string) => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu(null);
    requestClose(tabId);
  };

  const closeTab = (id: string) => {
    setContextMenu(null);
    requestClose(id);
  };

  const closeOthers = (keepId: string) => {
    setContextMenu(null);
    requestCloseByIds(tabs.filter((t) => t.id !== keepId).map((t) => t.id));
  };

  const closeRight = (index: number) => {
    setContextMenu(null);
    requestCloseByIds(tabs.slice(index + 1).map((t) => t.id));
  };

  const closeAll = () => {
    setContextMenu(null);
    requestCloseByIds(tabs.map((t) => t.id));
  };

  return (
    <div className="flex items-center h-9 bg-[var(--surface-1)] border-b border-[var(--line-soft)] select-none">
      <div className="flex items-center overflow-x-auto flex-1 min-w-0">
        {tabs.map((tab, index) => (
          <div
            key={tab.id}
            ref={tab.id === activeTabId ? current : undefined}
            data-tab-id={tab.id}
            aria-current={tab.id === activeTabId ? "page" : undefined}
            draggable={renaming !== tab.id}
            onDragStart={(e) => handleDragStart(e, index)}
            onDragEnd={handleDragEnd}
            onDragOver={handleDragOver}
            onDragEnter={() => handleDragEnter(index)}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, index)}
            onContextMenu={(e) => handleContextMenu(e, tab.id, index)}
            onMouseDown={(e) => handleMouseDown(e, tab.id)}
            className={cn(
              "flex items-center gap-1.5 px-3 h-9 border-r border-[var(--line-soft)] cursor-pointer text-xs shrink-0 max-w-[220px] group transition-all duration-150 relative",
              tab.id === activeTabId
                ? "bg-[var(--surface-0)] text-[var(--text-strong)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-normal)] hover:bg-[var(--surface-2)]",
              dragIndex !== null && dragIndex !== index && "transition-transform",
              dragOverIndex === index && dragIndex !== index && "bg-[var(--state-info)]/10",
              justDroppedId === tab.id && "bg-[var(--state-info)]/15"
            )}
            onClick={() => setActiveTab(tab.id)}
            title={tab.method ? `${tab.method.serviceName}/${tab.method.methodName}` : tab.title}
          >
            {dragOverIndex === index && dragIndex !== null && dragIndex !== index && (
              <div className="absolute left-0 top-1 bottom-1 w-0.5 bg-[var(--state-info)] rounded-full" />
            )}
            {renaming === tab.id ? (
              <Input dense autoFocus defaultValue={tab.title} aria-label={t("rpc.rename")}
                className="w-[145px]" onFocus={e => e.target.select()}
                onBlur={e => {
                  const title = e.target.value.trim();
                  if (title) useAppStore.getState().updateTab(tab.id, { title });
                  setRenaming(null);
                }}
                onKeyDown={e => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                  if (e.key === "Escape") { e.currentTarget.value = tab.title; e.currentTarget.blur(); }
                }} />
            ) : (
              <span className="truncate" onDoubleClick={() => setRenaming(tab.id)}>{tab.title}</span>
            )}
            {tab.isDirty && tab.collectionRequestId !== undefined && (
              <span className="text-amber-500 text-[10px] leading-none shrink-0" title={t("tab.unsavedTitle")}>●</span>
            )}
            <button
              title={t("tab.close")}
              className="opacity-0 group-hover:opacity-100 hover:bg-[var(--surface-1)] rounded p-0.5 transition-opacity"
              onClick={(e) => {
                e.stopPropagation();
                requestClose(tab.id);
              }}
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      <IconButton
        className="w-9 h-9 rounded-none border-y-0 border-r-0 border-l border-[var(--line-soft)] bg-[var(--surface-1)]"
        onClick={() => addTab()}
      >
        <Plus size={14} />
      </IconButton>
      {contextMenu && (
        <div
          data-tab-menu ref={menu}
          className="fixed z-50 min-w-[160px] max-h-[90vh] overflow-auto py-1 bg-[var(--surface-0)] border border-[var(--line-soft)] rounded-md shadow-xl text-xs"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button className="w-full text-left px-3 py-1.5 hover:bg-[var(--surface-2)] text-[var(--text-normal)]"
            onClick={() => { setRenaming(contextMenu.tabId); setContextMenu(null); }}>
            {t("rpc.rename")}
          </button>
          <button className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-2)]" onClick={() => {
            const selected = tabs.find(tab => tab.id === contextMenu.tabId);
            if (selected) duplicateTab(selected.id, t("workspace.copyName", {title:selected.title}));
            setContextMenu(null);
          }}>{t("workspace.duplicate")}</button>
          <button className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-2)] disabled:opacity-50" disabled={!closedTabs.length}
            onClick={() => { reopenTab(); setContextMenu(null); }}>{t("workspace.reopen")}</button>
          <button
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--surface-2)] text-[var(--text-normal)]"
            onClick={() => closeTab(contextMenu.tabId)}
          >
            {t("tab.close")}
          </button>
          <button
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--surface-2)] text-[var(--text-normal)]"
            onClick={() => closeOthers(contextMenu.tabId)}
          >
            {t("tab.closeOthers")}
          </button>
          <button
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--surface-2)] text-[var(--text-normal)]"
            onClick={() => {
              const idx = tabs.findIndex((t) => t.id === contextMenu.tabId);
              if (idx >= 0) closeRight(idx);
            }}
          >
            {t("tab.closeRight")}
          </button>
          <button
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--surface-2)] text-[var(--text-normal)]"
            onClick={closeAll}
          >
            {t("tab.closeAll")}
          </button>
        </div>
      )}
      {dialog}
    </div>
  );
}
