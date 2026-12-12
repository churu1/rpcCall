import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/store/app-store";
import { Copy, Save, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { IconButton } from "@/components/ui/IconButton";
import { assertionKinds, parseAssertions, statusCodes, validAssertion, type Assertion } from "@/lib/collection-assertions";
import { savedRequestFromTab, linkedTabUpdate } from "@/lib/collection-requests";
import { CollectionDialog } from "./CollectionDialog";

// Updating the saved record must not replace edits in other tabs linked to it.
export function syncSavedRequest(saved: SavedRequest) {
  const { tabs, updateTab } = useAppStore.getState();
  for (const tab of tabs) {
    if (tab.collectionRequestId === saved.id) updateTab(tab.id, linkedTabUpdate(tab, saved));
  }
}

interface Props {
  onClose: () => void;
  request?: SavedRequest;
}

export function SaveRequestDialog({ onClose, request }: Props) {
  const { t } = useTranslation();
  const [tab] = useState(() => request ? undefined : useAppStore.getState().getActiveTab());
  const [original] = useState(() => request ?? (tab && savedRequestFromTab(tab)));
  const [collections, setCollections] = useState<AppCollection[]>([]);
  const [selectedId, setSelectedId] = useState(original?.collectionId ?? 0);
  const [newName, setNewName] = useState("");
  const [name, setName] = useState(original?.name ?? "");
  const [rules, setRules] = useState(() => parseAssertions(original?.assertions ?? ""));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    window.go.main.App.ListCollections().then(rows => {
      if (!active) return;
      const cols = rows ?? [];
      setCollections(cols);
      setSelectedId(current => current || cols[0]?.id || 0);
    }).catch(err => setError(String(err)));
    return () => { active = false; };
  }, []);

  const invalid = !rules || !rules.every(validAssertion);
  const changedCollection = original?.collectionId !== selectedId || !!newName.trim();
  const hasTarget = !!newName.trim() || collections.some(c => c.id === selectedId);
  const problem = tab?.metadataJsonError || (!original?.methodName ? t("collection:noMethod") : "");
  const disabled = saving || !name.trim() || !hasTarget || !!problem || invalid;

  const save = async (copy: boolean) => {
    if (!original || disabled) return;
    setSaving(true);
    setError("");
    try {
      let collectionId = selectedId;
      if (newName.trim()) {
        const col = await window.go.main.App.SaveCollection(newName.trim());
        if (!col) throw new Error(t("collection:saveFailed"));
        collectionId = col.id;
        setCollections(current => [...current, col]);
        setSelectedId(col.id);
        setNewName("");
        document.dispatchEvent(new CustomEvent("rpccall:collections-changed"));
      }
      const saved = await window.go.main.App.SaveRequestToCollection({
        ...original,
        id: copy ? 0 : original.id,
        name: name.trim(),
        collectionId,
        assertions: JSON.stringify(rules),
      });
      if (!saved?.id) throw new Error(t("collection:saveFailed"));
      syncSavedRequest(saved);
      if (tab) {
        const state = useAppStore.getState();
        state.updateTab(tab.id, linkedTabUpdate(tab, saved));
        state.markCollectionSaved(tab.id, saved.id);
      }
      document.dispatchEvent(new CustomEvent("rpccall:collections-changed"));
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <CollectionDialog title={t("saveRequest.title")} busy={saving} onClose={onClose} className="w-[540px]">
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
        <label className="space-y-1">
          <span>{t("saveRequest.requestName")}</span>
          <Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={t("saveRequest.placeholder")} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0 space-y-1">
            <span>{t("saveRequest.collection")}</span>
            {collections.length ? (
              <Select value={selectedId} className="w-full" onChange={e => {
                setSelectedId(Number(e.target.value));
                setNewName("");
              }}>
                {collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            ) : <div className="text-[var(--text-muted)]">{t("saveRequest.noCollections")}</div>}
          </label>
          <label className="space-y-1">
            <span>{t("saveRequest.orCreateNew")}</span>
            <Input value={newName} onChange={e => setNewName(e.target.value)} placeholder={t("saveRequest.newCollectionPlaceholder")} />
          </label>
        </div>
        <div className="border-t border-[var(--line-soft)] pt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span>{t("collection:rules")}</span>
            {rules ? (
              <Button size="sm" onClick={() => setRules([...rules, { kind: "status", value: "OK" }])}>
                <Plus size={12} />{t("collection:addRule")}
              </Button>
            ) : <Button size="sm" variant="danger" onClick={() => setRules([])}>{t("collection:reset")}</Button>}
          </div>
          {rules?.map((rule, index) => (
            <RuleEditor key={index} rule={rule}
              update={next => setRules(rules.map((rule, i) => i === index ? next : rule))}
              remove={() => setRules(rules.filter((_, i) => i !== index))}
            />
          ))}
          {rules?.some(r => r.kind !== "status" && r.kind !== "latency") && (
            <p className="text-[11px] text-[var(--text-muted)]">{t("collection:ruleHint")}</p>
          )}
          {invalid && <p className="text-[var(--state-error)]">{t("collection:invalid")}</p>}
        </div>
        {(problem || error) && <p role="alert" className="break-words text-[var(--state-error)]">{problem || error}</p>}
      </div>
      <div className="shrink-0 flex justify-end gap-2 border-t border-[var(--line-soft)] p-3">
        {!!original?.id && <Button onClick={() => save(true)} disabled={disabled}><Copy size={12} />{t("collection:saveAs")}</Button>}
        <Button onClick={() => save(false)} disabled={disabled} variant="primary">
          <Save size={12} />{saving ? t("saveRequest.saving") : original?.id
            ? t(changedCollection ? "collection:updateAndMove" : "collection:update") : t("saveRequest.save")}
        </Button>
      </div>
    </CollectionDialog>
  );
}

function RuleEditor({ rule, update, remove }: {
  rule: Assertion;
  update: (next: Assertion) => void;
  remove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <Select dense value={rule.kind} aria-label={t("collection:rules")} onChange={e => {
        const kind = e.target.value as Assertion["kind"];
        update({ kind, path: kind === "status" || kind === "latency" ? undefined : rule.path,
          value: kind === "status" ? "OK" : kind === "latency" ? "500" : "" });
      }}>
        {assertionKinds.map(kind => <option key={kind} value={kind}>{t("collection:" + kind)}</option>)}
      </Select>
      {rule.kind !== "status" && rule.kind !== "latency" && (
        <Input dense value={rule.path ?? ""} placeholder={t("collection:path")} onChange={e => update({ ...rule, path: e.target.value })} />
      )}
      {rule.kind === "status" ? (
        <Select dense className="min-w-0 flex-1" value={rule.value} aria-label={t("collection:value")} onChange={e => update({ ...rule, value: e.target.value })}>
          {statusCodes.map((code, i) => <option key={code} value={code}>{i} · {code}</option>)}
        </Select>
      ) : rule.kind !== "exists" && rule.kind !== "absent" && (
        <Input dense type={rule.kind === "latency" ? "number" : "text"} min={0} value={rule.value}
          placeholder={t("collection:value")} onChange={e => update({ ...rule, value: e.target.value })} />
      )}
      {rule.kind === "latency" && <span>ms</span>}
      <IconButton size="sm" tone="danger" className="shrink-0" aria-label={t("common.delete")} onClick={remove}><Trash2 size={12} /></IconButton>
    </div>
  );
}
