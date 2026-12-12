import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useAppStore } from "@/store/app-store";
import { CollectionDialog } from "./CollectionDialog";

export async function deleteCollections(reviewed: AppCollection[]) {
  await window.go.main.App.DeleteCollections(reviewed);
  const deleted = new Set(reviewed.map(c => c.id));
  const { tabs, clearCollectionLink } = useAppStore.getState();
  for (const tab of tabs) {
    if (tab.savedRequest && deleted.has(tab.savedRequest.collectionId)) clearCollectionLink(tab.id);
  }
}

interface Props {
  collections: AppCollection[];
  refresh: () => void;
  onClose: () => void;
}

export function ManageCollectionsDialog({ collections, refresh, onClose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(new Set<number>());
  const [review, setReview] = useState<AppCollection[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = collections.filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const targets = review ?? matches.filter(c => selected.has(c.id));
  const count = targets.reduce((total, c) => total + c.requestCount, 0);

  async function submit() {
    if (!review || busy) return;
    setBusy(true);
    try {
      await deleteCollections(review);
      onClose();
    } catch (err) {
      setError(String(err).includes("collection changed") ? t("collection:stale") : String(err));
      setReview(undefined);
      setSelected(new Set());
    } finally {
      refresh();
      setBusy(false);
    }
  }

  return (
    <CollectionDialog title={t(review ? "collection:confirmDelete" : "collection:manage")} busy={busy}
      className="w-[520px]" onClose={onClose}>
      <div className="shrink-0 space-y-2 border-b border-[var(--line-soft)] p-3">
        {review ? <p className="text-[var(--state-error)]">{t("collection:deleteReview")}</p> : <>
          <Input dense autoFocus aria-label={t("collection:filterName")} placeholder={t("collection:filterName")}
            value={query} onChange={e => { setQuery(e.target.value); setSelected(new Set()); }} />
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" disabled={!matches.length} onClick={() => setSelected(new Set(matches.map(c => c.id)))}>
              {t("collection:selectVisible")}
            </Button>
            <Button size="sm" disabled={!matches.some(c => !c.requestCount)}
              onClick={() => setSelected(new Set(matches.filter(c => !c.requestCount).map(c => c.id)))}>
              {t("collection:selectEmpty")}
            </Button>
            <Button size="sm" variant="ghost" disabled={!selected.size} onClick={() => setSelected(new Set())}>
              {t("collection:deselect")}
            </Button>
          </div>
        </>}
        {error && <p role="alert" className="break-all text-[var(--state-error)]">{error}</p>}
      </div>
      <div key={review ? "review" : "choose"} className="min-h-0 overflow-y-auto p-2">
        {!matches.length && !review && <p className="p-3 text-[var(--text-muted)]">{t("collection:empty")}</p>}
        {(review ?? matches).map(c => (
          <label key={c.id} className="flex items-center gap-2 rounded px-2 py-2 hover:bg-[var(--surface-2)]">
            {!review && <input type="checkbox" aria-label={c.name} checked={selected.has(c.id)}
              autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
              onChange={() => {
                const next = new Set(selected);
                if (next.has(c.id)) next.delete(c.id);
                else next.add(c.id);
                setSelected(next);
              }} />}
            <span className="min-w-0 flex-1 break-all">{c.name}</span>
            <span className="text-[var(--text-muted)]">{c.requestCount}</span>
          </label>
        ))}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--line-soft)] p-3">
        <span className="mr-auto text-[11px]">{t("collection:selected", { count: targets.length, requests: count })}</span>
        <Button variant="ghost" disabled={busy} onClick={review ? () => setReview(undefined) : onClose}>
          {t(review ? "collection:back" : "common.cancel")}
        </Button>
        <Button key={review ? "delete" : "review"} disabled={busy || !targets.length} variant="danger"
          onClick={review ? submit : () => { setReview(targets); setError(""); }}>
          <Trash2 size={12} />{t(review ? "collection:confirmDelete" : "collection:deleteSelected")}
        </Button>
      </div>
    </CollectionDialog>
  );
}
