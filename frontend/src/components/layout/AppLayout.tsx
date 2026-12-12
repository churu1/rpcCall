import { SplitHandle, usePaneSize } from "./SplitHandle";
import { useState, useCallback, useEffect } from "react";
import { useAppStore } from "@/store/app-store";
import { useFontScaleStore } from "@/store/font-scale-store";
import { useThemeStore } from "@/store/theme-store";
import { useTranslation } from "react-i18next";
import { Sun, Moon, Keyboard, Languages, Sparkles, HelpCircle } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { Card } from "@/components/ui/Card";
import { TabBar } from "./TabBar";
import { useSidebarSection } from "./SidebarHeader";
import { ServiceTree } from "@/components/service-tree/ServiceTree";
import { AddressBar } from "@/components/connection/AddressBar";
import { RequestEditor } from "@/components/editor/RequestEditor";
import { ResponseViewer } from "@/components/response/ResponseViewer";
import { HistoryPanel } from "@/components/history/HistoryPanel";
import { CommandPalette } from "@/components/command-palette/CommandPalette";
import { EnvironmentSelector } from "@/components/environment/EnvironmentSelector";
import { EnvironmentEditor } from "@/components/environment/EnvironmentEditor";
import { CollectionPanel } from "@/components/collection/CollectionPanel";
import { SaveRequestDialog } from "@/components/collection/SaveRequestDialog";
import { ShortcutsPanel } from "@/components/shortcuts/ShortcutsPanel";
import { AISettingsPanel } from "@/components/ai/AISettingsPanel";
import { HelpPanel } from "@/components/help/HelpPanel";

export function AppLayout() {
  const loadDefaultAddress = useAppStore(s => s.loadDefaultAddress);
  const [storageIssue, setStorageIssue] = useState("");
  const [viewport, setViewport] = useState(() => ({width:window.innerWidth, height:window.innerHeight}));
  useEffect(() => {
    const resize = () => setViewport({width:window.innerWidth,height:window.innerHeight});
    window.addEventListener("resize",resize);
    return () => window.removeEventListener("resize",resize);
  }, []);
  const scale = useFontScaleStore(s => s.scale) / 100;
  const sidebar = usePaneSize("sidebar", 180, Math.max(180,Math.min(500,viewport.width-470)));
  const minimum = Math.min(50,Math.max(20,Math.ceil(21000 / Math.max(1,viewport.width-sidebar.value-10))));
  const request = usePaneSize("request", minimum, 100-minimum);
  const proto = useSidebarSection("proto");
  const collections = useSidebarSection("collections");
  const { t, i18n } = useTranslation();

  const { theme, toggleTheme } = useThemeStore();
  const [showEnvEditor, setShowEnvEditor] = useState(false);
  const [showSaveRequest, setShowSaveRequest] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAISettings, setShowAISettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const toggleLang = useCallback(() => {
    const next = i18n.language === "zh" ? "en" : "zh";
    i18n.changeLanguage(next);
    localStorage.setItem("rpccall-lang", next);
  }, [i18n]);

  useEffect(() => {
    const onManageEnvs = () => setShowEnvEditor(true);
    const onSaveRequest = () => setShowSaveRequest(true);
    const onShowShortcuts = () => setShowShortcuts(true);
    const onAISettings = () => setShowAISettings(true);
    document.addEventListener("rpccall:manage-envs", onManageEnvs);
    document.addEventListener("rpccall:save-request", onSaveRequest);
    document.addEventListener("rpccall:show-shortcuts", onShowShortcuts);
    document.addEventListener("rpccall:ai-settings", onAISettings);
    return () => {
      document.removeEventListener("rpccall:manage-envs", onManageEnvs);
      document.removeEventListener("rpccall:save-request", onSaveRequest);
      document.removeEventListener("rpccall:show-shortcuts", onShowShortcuts);
      document.removeEventListener("rpccall:ai-settings", onAISettings);
    };
  }, []);

  useEffect(() => {
    void loadDefaultAddress();
    void window.go.main.App.StorageError().then(err => { if (err) setStorageIssue(err); });
    const failed = () => setStorageIssue("draft");
    window.addEventListener("rpccall:draft-storage-error", failed);
    return () => window.removeEventListener("rpccall:draft-storage-error", failed);
  }, [loadDefaultAddress]);

  return (
    <div className="flex flex-col h-screen bg-[var(--surface-0)]">
      <CommandPalette />
      {showEnvEditor && <EnvironmentEditor onClose={() => setShowEnvEditor(false)} />}
      {showSaveRequest && <SaveRequestDialog onClose={() => setShowSaveRequest(false)} />}
      {showShortcuts && <ShortcutsPanel onClose={() => setShowShortcuts(false)} />}
      {showAISettings && <AISettingsPanel onClose={() => setShowAISettings(false)} />}
      {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}
      {/* Drag region for macOS title bar */}
      <div
        className="h-8 bg-[var(--surface-1)] border-b border-[var(--line-soft)] flex items-center justify-center text-[11px] text-[var(--text-muted)] select-none relative"
        style={{ "--wails-draggable": "drag" } as React.CSSProperties}
        onDoubleClick={(event) => {
          if (event.button !== 0 || (event.target as HTMLElement).closest("[data-titlebar-controls]")) return;
          window.runtime?.WindowToggleMaximise?.();
        }}
      >
        {t("app.title")}
        <div
          data-titlebar-controls
          className="absolute right-2 top-1 flex items-center gap-1"
          style={{ "--wails-draggable": "no-drag" } as React.CSSProperties}
        >
          <EnvironmentSelector onManage={() => setShowEnvEditor(true)} />
          <IconButton
            size="sm"
            tone="primary"
            onClick={() => setShowAISettings(true)}
            title={t("ai.settingsTitle")}
          >
            <Sparkles size={14} />
          </IconButton>
          <IconButton
            size="sm"
            onClick={() => setShowHelp(true)}
            title={t("help.title")}
          >
            <HelpCircle size={14} />
          </IconButton>
          <IconButton
            size="sm"
            onClick={() => setShowShortcuts(true)}
            title={t("shortcuts.title")}
          >
            <Keyboard size={14} />
          </IconButton>
          <IconButton
            size="sm"
            onClick={toggleLang}
            title={t("lang.switch")}
          >
            <Languages size={14} />
          </IconButton>
          <IconButton
            size="sm"
            onClick={toggleTheme}
            title={theme === "dark" ? t("titlebar.lightMode") : t("titlebar.darkMode")}
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </IconButton>
        </div>
      </div>

      {storageIssue && (
        <div role="alert" className="text-[var(--state-error)] px-3 py-1 text-xs">
          {storageIssue === "draft" ? t("rpc.draftError") : t("rpc.storageError", { error: storageIssue })}
        </div>
      )}
      <TabBar />

      <div className="flex flex-1 min-h-0">
        {/* Sidebar */}
        <div
          className="bg-[var(--color-sidebar)] border-r border-[var(--line-soft)] shrink-0 flex flex-col overflow-hidden"
          style={{ width: sidebar.value }}
          data-compact-sidebar={sidebar.value / scale < 240 ? "" : undefined}
        >
          <ServiceTree width={sidebar.value} {...proto} />
          <CollectionPanel {...collections} fill={proto.collapsed} />
        </div>

        <SplitHandle pane={sidebar} />

        {/* Main content */}
        <div className="flex flex-col flex-1 min-w-0">
          <AddressBar compact={(viewport.width - sidebar.value - 5) / scale < 560} />
          <div className="flex flex-1 min-h-0">
            {/* Request panel */}
            <div data-request-panel className="min-w-0 shrink-0 overflow-hidden p-1.5 pr-0"
              style={{ width: "calc(" + request.value + "% - 2.5px)" }}>
              <Card className="h-full overflow-hidden">
                <RequestEditor />
              </Card>
            </div>
            <SplitHandle pane={request} />
            <div data-response-panel className="min-w-0 flex-1 overflow-hidden p-1.5 pl-0">
              <Card className="h-full overflow-hidden">
                <ResponseViewer />
              </Card>
            </div>
          </div>
          <HistoryPanel viewportHeight={viewport.height} />
        </div>
      </div>
    </div>
  );
}
