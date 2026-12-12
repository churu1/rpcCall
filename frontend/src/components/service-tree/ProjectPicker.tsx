import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Loader2, Pencil, Plus, X } from "lucide-react";
import { useAppStore } from "@/store/app-store";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";

const buttonClass = "h-8 w-7 max-w-[30px] shrink-0";

export function ProjectPicker() {
  const { t } = useTranslation();
  const {
    protoProjects, activeProjectId, activeTabId, setActiveProjectId,
    updateTab, renameProtoProject, setProtoProjects,
  } = useAppStore();
  const current = protoProjects.find(p => p.id === activeProjectId);
  const [mode, setMode] = useState<"create" | "rename">();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const duplicate = protoProjects.some(p => p.name === trimmed && (mode === "create" || p.id !== current?.id));
  const message = duplicate ? t("services.duplicateName")
    : !trimmed && (mode === "rename" || name) ? t("services.emptyName") : error;

  function start(action: "create" | "rename") {
    setName(action === "rename" ? current?.name ?? "" : "");
    setError("");
    setMode(action);
  }

  async function save() {
    if (busy || !trimmed || duplicate) return;
    try {
      setBusy(true);
      const app = window.go.main.App;
      if (mode === "rename" && current) {
        if (current.name !== trimmed) renameProtoProject(await app.RenameProtoProject(current.id, trimmed));
      } else if (mode === "create") {
        const created = await app.CreateProtoProject(trimmed);
        if (!created) throw new Error(t("services.saveFailed"));
        setProtoProjects([...protoProjects, created]);
        setActiveProjectId(created.id);
      }
      setMode(undefined);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-project-picker className="shrink-0 border-b border-[var(--line-soft)] px-2 py-2">
      {mode ? (
        <>
          <div className="flex items-center gap-1">
            <Input
              autoFocus
              aria-label={t(mode === "rename" ? "services.renameProject" : "decode.newProject")}
              aria-invalid={!!message}
              onFocus={e => e.currentTarget.select()}
              placeholder={t("decode.newProjectName")}
              value={name}
              disabled={busy}
              onChange={e => { setName(e.target.value); setError(""); }}
              onKeyDown={e => {
                if (e.key !== "Enter" && e.key !== "Escape") return;
                e.stopPropagation();
                // WebKit can end composition just before the Enter keydown.
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || busy) return;
                e.preventDefault();
                if (e.key === "Escape") setMode(undefined);
                else void save();
              }}
            />
            <IconButton className={buttonClass} title={t("common.save")} aria-label={t("common.save")}
              tone="primary" onClick={save} disabled={!trimmed || duplicate || busy}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
            </IconButton>
            <IconButton className={buttonClass} title={t("common.cancel")} aria-label={t("common.cancel")}
              disabled={busy} onClick={() => setMode(undefined)}>
              <X size={13} />
            </IconButton>
          </div>
          {message && <p role="alert" className="mt-1 max-h-16 overflow-auto break-all text-[11px] text-[var(--state-error)]">{message}</p>}
        </>
      ) : (
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <select
              aria-label={t("services.title")}
              title={current?.name}
              value={activeProjectId ?? protoProjects[0]?.id ?? ""}
              onChange={e => {
                const id = e.target.value;
                setActiveProjectId(id);
                if (activeTabId) updateTab(activeTabId, { projectId: id });
              }}
              className="ui-input w-full min-w-0 truncate appearance-none !pr-[26px]"
              disabled={!protoProjects.length}
            >
              {protoProjects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <ChevronDown size={12} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          </div>
          <IconButton className={buttonClass} title={t("services.renameProject")} aria-label={t("services.renameProject")}
            disabled={!current} onClick={() => start("rename")}>
            <Pencil size={13} />
          </IconButton>
          <IconButton className={buttonClass} title={t("decode.newProject")} aria-label={t("decode.newProject")}
            onClick={() => start("create")}>
            <Plus size={14} />
          </IconButton>
        </div>
      )}
    </div>
  );
}
