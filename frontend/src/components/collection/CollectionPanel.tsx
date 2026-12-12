import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Ellipsis, FileText, FolderOpen, Pencil,
  ListChecks, Play, Plus, Search, Trash2, X,
} from "lucide-react";
import { useAppStore } from "@/store/app-store";
import { IconButton } from "@/components/ui/IconButton";
import { SidebarHeader, type SidebarSection } from "@/components/layout/SidebarHeader";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { openSavedRequest } from "@/lib/request-runner";
import { reorderIDs } from "@/lib/collection-requests";
import { cn } from "@/lib/utils";
import "@/i18n/collection";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { SaveRequestDialog, syncSavedRequest } from "./SaveRequestDialog";
import { RunCollectionDialog } from "./RunCollectionDialog";
import { ManageCollectionsDialog, deleteCollections } from "./ManageCollectionsDialog";
import { useCollectionSearch } from "./useCollectionSearch";

type Item = AppCollection | SavedRequest;
type Modal = { type: "name"; collection?: AppCollection }
  | { type: "manage" }
  | { type: "edit"; request: SavedRequest }
  | { type: "delete"; item: Item }
  | { type: "run"; collection: AppCollection };

const isRequest = (item: Item): item is SavedRequest => "collectionId" in item;
const itemKey = (item: Item) => (isRequest(item) ? "request-" : "collection-") + item.id;
const smallIcon = "h-6 w-6 border-transparent bg-transparent shrink-0";
const changed = () => document.dispatchEvent(new CustomEvent("rpccall:collections-changed"));

export function CollectionPanel({ collapsed, setCollapsed, fill }: SidebarSection & { fill: boolean }) {
  const { t } = useTranslation();
  const [collections, setCollections] = useState<AppCollection[]>([]);
  const [expanded, setExpanded] = useState(new Set<number>());
  const [searchOpen, setSearchOpen] = useState(false);
  const [text, setText] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<Modal>();
  const [dropTarget, setDropTarget] = useState("");
  const dragged = useRef<Item>();
  const query = searchOpen ? text.trim() : "";
  const search = useCollectionSearch(query, revision);
  const matches = useMemo(() => {
    const grouped = new Map<number, SavedRequest[]>();
    for (const req of search?.rows ?? []) {
      if (!grouped.has(req.collectionId)) grouped.set(req.collectionId, []);
      grouped.get(req.collectionId)!.push(req);
    }
    return grouped;
  }, [search]);

  useEffect(() => {
    const refresh = () => setRevision(n => n + 1);
    document.addEventListener("rpccall:collections-changed", refresh);
    return () => document.removeEventListener("rpccall:collections-changed", refresh);
  }, []);

  useEffect(() => {
    let active = true;
    window.go.main.App.ListCollections().then(rows => {
      if (active) setCollections(rows ?? []);
    }).catch(err => {
      if (active) setError(String(err));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  function toggle(id: number) {
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function reorder(item: Item, target: Item, siblings: Item[]) {
    if (query) return;
    try {
      if (isRequest(item) && item.collectionId !== (isRequest(target) ? target.collectionId : target.id)) {
        const collectionId = isRequest(target) ? target.collectionId : target.id;
        const moved = await window.go.main.App.SaveRequestToCollection({ ...item, collectionId });
        if (!moved) throw new Error(t("collection:saveFailed"));
        syncSavedRequest(moved);
      } else {
        if (isRequest(item) !== isRequest(target)) return;
        const ids = reorderIDs(siblings, item.id, target.id);
        if (!ids) return;
        if (isRequest(item)) await window.go.main.App.ReorderRequests(item.collectionId, ids);
        else await window.go.main.App.ReorderCollections(ids);
      }
      changed();
    } catch (err) {
      setError(String(err));
    }
  }

  function rowProps(item: Item, siblings: Item[]) {
    const validDrop = (source: Item) => isRequest(source)
      ? (isRequest(item) ? item.id !== source.id : item.id !== source.collectionId)
      : !isRequest(item) && source.id !== item.id;
    const end = () => { dragged.current = undefined; setDropTarget(""); };
    return {
      draggable: !query,
      className: cn("flex shrink-0 items-center gap-1 pr-2 hover:bg-[var(--surface-1)]",
        isRequest(item) ? "pl-7 text-[11px]" : "pl-2 text-xs",
        itemKey(item) === dropTarget && "bg-[var(--state-info)]/15 ring-1 ring-inset ring-[var(--state-info)]"),
      onDragStart: (event: DragEvent) => {
        dragged.current = item;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-rpccall-favorite", itemKey(item));
      },
      onDragOver: (event: DragEvent) => {
        if (query || !dragged.current || !validDrop(dragged.current)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(itemKey(item));
      },
      onDragLeave: () => setDropTarget(current => current === itemKey(item) ? "" : current),
      onDragEnd: end,
      onDrop: (event: DragEvent) => {
        const source = dragged.current;
        end();
        if (source && validDrop(source)) {
          event.preventDefault();
          void reorder(source, item, siblings);
        }
      },
    };
  }

  function actions(item: Item, siblings: Item[], index: number) {
    return (
      <ActionMenu
        item={item}
        edit={() => setModal(isRequest(item) ? { type: "edit", request: item } : { type: "name", collection: item })}
        remove={() => setModal({ type: "delete", item })}
        moveUp={!query && index > 0 ? () => reorder(item, siblings[index - 1], siblings) : undefined}
        moveDown={!query && index + 1 < siblings.length ? () => reorder(item, siblings[index + 1], siblings) : undefined}
      />
    );
  }

  function requests(rows: SavedRequest[]) {
    return rows.map((request, index) => (
      <div key={request.id} data-request-id={request.id} {...rowProps(request, rows)}>
        <button
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
          title={request.name + "\n" + request.serviceName + "/" + request.methodName}
          onClick={() => openSavedRequest(request).catch(err => setError(String(err)))}
        >
          <FileText size={11} className="shrink-0 text-[var(--text-muted)]" />
          <span className="truncate">{request.name}</span>
        </button>
        {actions(request, rows, index)}
      </div>
    ));
  }

  const filtered = query
    ? collections.filter(c => matches.has(c.id) || c.name.toLowerCase().includes(query.toLowerCase()))
    : collections;
  const pending = loading || (!!query && !search);

  return (
    <div data-collection-panel className={cn("flex flex-col min-h-0 overflow-hidden border-t border-[var(--line-soft)]",
      collapsed ? "shrink-0" : fill ? "flex-1" : "shrink-0 max-h-[40%]")}>
      <SidebarHeader collapsed={collapsed} setCollapsed={setCollapsed} controls="collection-list"
        label={`${t("collections.title")} (${collections.length})`} title={t("collection:help")}>
        {collections.length > 0 && (
          <IconButton size="sm" title={t("collection:manage")} aria-label={t("collection:manage")}
            className={smallIcon} onClick={() => setModal({ type: "manage" })}>
            <ListChecks size={14} />
          </IconButton>
        )}
        <IconButton size="sm" title={t("collection:search")} aria-label={t("collection:search")}
          className={smallIcon} tone={searchOpen ? "primary" : "neutral"} onClick={() => {
            setSearchOpen(collapsed || !searchOpen);
            if (!collapsed && searchOpen) setText("");
            setCollapsed(false);
          }}>
          {searchOpen && !collapsed ? <X size={13} /> : <Search size={13} />}
        </IconButton>
        <IconButton size="sm" title={t("collections.newCollection")} aria-label={t("collections.newCollection")}
          className={smallIcon} onClick={() => setModal({ type: "name" })}>
          <Plus size={14} />
        </IconButton>
      </SidebarHeader>
      {!collapsed && searchOpen && (
        <div className="shrink-0 p-1">
          <Input dense autoFocus value={text} onChange={e => setText(e.target.value)} placeholder={t("collection:search")}
            onKeyDown={e => { if (e.key === "Escape") { setText(""); setSearchOpen(false); } }} />
        </div>
      )}
      <div data-collection-list id="collection-list" className={cn("min-h-0 flex-col overflow-y-auto overscroll-contain",
        collapsed ? "hidden" : "flex pb-1", fill && "flex-1")}>
        {(error || search?.error) && (
          <button className="shrink-0 break-all p-2 text-left text-[11px] text-[var(--state-error)]"
            onClick={() => { setError(""); changed(); }}>
            {error || search?.error}
          </button>
        )}
        {(pending || !filtered.length) && (
          <div className="shrink-0 px-3 py-2 text-[11px] text-[var(--text-muted)]">
            {pending ? t("collections.loading") : query ? t("collection:empty") : t("collections.noCollections")}
          </div>
        )}
        {filtered.map((col, index) => {
          const open = !!query || expanded.has(col.id);
          return (
            <div key={col.id} className="shrink-0">
              <div data-collection-id={col.id} {...rowProps(col, filtered)}>
                <button className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left" aria-expanded={open}
                  onClick={() => toggle(col.id)} disabled={!!query} title={col.name}>
                  {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <FolderOpen size={12} className="shrink-0 text-[var(--text-muted)]" />
                  <span className="flex-1 truncate">{col.name}</span>
                  <span className="text-[10px] text-[var(--text-muted)]">{query ? (matches.get(col.id)?.length ?? 0) + "/" : ""}{col.requestCount}</span>
                </button>
                {!!col.requestCount && !query && (
                  <IconButton size="sm" className={smallIcon} title={t("collection:run")} aria-label={t("collection:run")}
                    onClick={() => setModal({ type: "run", collection: col })}>
                    <Play size={12} />
                  </IconButton>
                )}
                {actions(col, filtered, index)}
              </div>
              {query ? requests(matches.get(col.id) ?? []) : open && (
                <ExpandedRequests collectionId={col.id} revision={revision}>{requests}</ExpandedRequests>
              )}
            </div>
          );
        })}
      </div>
      {modal?.type === "manage" && <ManageCollectionsDialog collections={collections} refresh={changed} onClose={() => setModal(undefined)} />}
      {modal?.type === "edit" && <SaveRequestDialog request={modal.request} onClose={() => setModal(undefined)} />}
      {modal?.type === "run" && <RunCollectionDialog collection={modal.collection} onClose={() => setModal(undefined)} />}
      {modal && (modal.type === "name" || modal.type === "delete") && (
        <ManageDialog modal={modal} close={() => setModal(undefined)} onCreated={() => {
          setCollapsed(false);
          setText("");
        }} />
      )}
    </div>
  );
}

function ExpandedRequests({ collectionId, revision, children }: {
  collectionId: number; revision: number; children: (rows: SavedRequest[]) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<SavedRequest[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    window.go.main.App.ListCollectionRequests(collectionId).then(data => {
      if (active) { setRows(data ?? []); setError(""); }
    }).catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [collectionId, revision]);
  if (!error && rows?.length) return <>{children(rows)}</>;
  return <div className="pl-7 py-1.5 text-[11px] text-[var(--text-muted)]">{error || t(rows ? "collections.noRequests" : "collections.loading")}</div>;
}

interface ActionProps {
  item: Item;
  edit: () => void;
  remove: () => void;
  moveUp?: () => void;
  moveDown?: () => void;
}

function ActionMenu({ item, edit, remove, moveUp, moveDown }: ActionProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const action = (label: string, Icon: typeof Trash2, run: () => void, danger = false) => (
    <button className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[var(--surface-2)]",
      danger && "text-[var(--state-error)]")}
      onClick={() => { setOpen(false); run(); }}>
      <Icon size={12} />{label}
    </button>
  );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton size="sm" className={smallIcon} title={t("collection:actions")} aria-label={item.name + " · " + t("collection:actions")}>
          <Ellipsis size={14} />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={2} collisionPadding={6}
          className="z-40 min-w-32 rounded-md border border-[var(--line-soft)] bg-[var(--surface-0)] p-1 shadow-lg">
          {action(t(isRequest(item) ? "collection:edit" : "collection:rename"), Pencil, edit)}
          {moveUp && action(t("collection:moveUp"), ArrowUp, moveUp)}
          {moveDown && action(t("collection:moveDown"), ArrowDown, moveDown)}
          {action(t("common.delete"), Trash2, remove, true)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ManageDialog({ modal, close, onCreated }: {
  modal: Extract<Modal, { type: "name" | "delete" }>; close: () => void; onCreated: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(modal.type === "name" ? modal.collection?.name ?? "" : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const deleting = modal.type === "delete";
  const title = deleting ? t("common.delete") : t(modal.collection ? "collection:rename" : "collections.newCollection");

  async function submit() {
    if (busy || (!deleting && !name.trim())) return;
    setBusy(true);
    try {
      const app = window.go.main.App;
      if (modal.type === "name") {
        if (modal.collection) await app.UpdateCollection(modal.collection.id, name.trim());
        else { await app.SaveCollection(name.trim()); onCreated(); }
      } else {
        const item = modal.item;
        if (isRequest(item)) {
          await app.DeleteSavedRequest(item.id);
          const { tabs, clearCollectionLink } = useAppStore.getState();
          for (const tab of tabs) {
            if (tab.collectionRequestId === item.id) clearCollectionLink(tab.id);
          }
        } else {
          await deleteCollections([item]);
        }
      }
      changed();
      close();
    } catch (err) { setError(String(err)); } finally { setBusy(false); }
  }

  return (
    <ModalDialog title={title} onClose={close} busy={busy}>
      <div className="space-y-3 p-4">
        {deleting ? (
          <p className="break-words">{isRequest(modal.item)
            ? t("collection:deleteRequest", { name: modal.item.name })
            : t("collection:deleteCollection", { name: modal.item.name, count: modal.item.requestCount })}</p>
        ) : (
          <Input autoFocus value={name} placeholder={t("collections.collectionName")}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit(); }} />
        )}
        {error && <p role="alert" className="text-[var(--state-error)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close} disabled={busy}>{t("common.cancel")}</Button>
          <Button variant={deleting ? "danger" : "primary"} onClick={submit} disabled={busy || (!deleting && !name.trim())}>
            {t(deleting ? "common.delete" : "common.save")}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
