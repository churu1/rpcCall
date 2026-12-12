import { useCallReview } from "@/hooks/useCallReview";
import { useEnvStore } from "@/store/env-store";
import { effectiveAddress, findMethod } from "@/lib/request-data";
import { loadProject, replaceProjectFiles } from "@/lib/request-runner";
import { useState, useLayoutEffect, useEffect, useRef, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore, type ProtoFile, type ServiceDefinition, type ServiceMethod } from "@/store/app-store";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
  FolderOpen,
  Package,
  X,
  RefreshCw,
} from "lucide-react";
import { SidebarHeader, type SidebarSection } from "@/components/layout/SidebarHeader";
import { ProjectPicker } from "./ProjectPicker";
import { ProtoActions } from "./ProtoActions";

import { ProtoSearch } from "./ProtoSearch";
import { MethodSchemaDialog } from "./MethodSchemaDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { fetchProtoSources } from "@/lib/proto-source-api";
import { findImportSourceForProto, type ProtoImportSource } from "@/lib/proto-import-groups";

interface Navigation {
  current?: ServiceMethod;
  target?: { method: ServiceMethod; onLocated: () => void };
  inspect: (method: ServiceMethod) => void;
  onMethodClick: (method: ServiceMethod) => void;
}

function MethodTypeTag({ type }: { type: string }) {
  const colors: Record<string, string> = {
    unary: "text-[var(--color-method-unary)]",
    server_streaming: "text-[var(--color-method-server-stream)]",
    client_streaming: "text-[var(--color-method-client-stream)]",
    bidi_streaming: "text-[var(--color-method-bidi-stream)]",
  };
  const labels: Record<string, string> = {
    unary: "U",
    server_streaming: "SS",
    client_streaming: "CS",
    bidi_streaming: "BD",
  };
  return (
    <span className={cn("text-[10px] font-mono font-bold w-5 shrink-0", colors[type])}>
      {labels[type] ?? "?"}
    </span>
  );
}

function ServiceNode({
  service,
  current, target, inspect, onMethodClick,
  defaultExpanded = false,
}: Navigation & {
  service: ServiceDefinition;
  defaultExpanded?: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const selected = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (target) setExpanded(true);
  }, [target]);
  useLayoutEffect(() => {
    if (target && expanded && selected.current) {
      selected.current.scrollIntoView({ block: "nearest" });
      target.onLocated();
    }
  }, [target, expanded]);

  return (
    <div>
      <div
        className="flex items-center gap-1 px-2 py-1 hover:bg-[var(--surface-1)] cursor-pointer text-xs ml-3"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <FolderOpen size={12} className="text-[var(--state-info)]" />
        <span className="truncate font-medium" title={service.fullName}>{service.name}</span>
        <span className="text-[10px] text-[var(--text-muted)] ml-auto">
          {service.methods.length}
        </span>
      </div>
      {expanded && (
        <div className="ml-7">
          {service.methods.map((method) => (
            <div
              key={method.fullName}
              ref={target?.method === method ? selected : undefined}
              aria-current={current === method || undefined}
              className={cn("group/method flex items-center gap-1 px-2 text-xs hover:bg-[var(--surface-2)]",
                current === method && "bg-[var(--surface-2)] text-[var(--state-info)]")}
            >
              <button className="flex min-w-0 flex-1 items-center gap-1 py-1 text-left" title={method.fullName}
                onClick={() => onMethodClick(method)}>
                <MethodTypeTag type={method.methodType} />
                <span className="truncate">{method.methodName}</span>
              </button>
              <button className="shrink-0 rounded p-1 text-[var(--text-muted)] opacity-0 hover:text-[var(--state-info)] focus:opacity-100 group-hover/method:opacity-100"
                title={t("protoNav.schema")} onClick={() => inspect(method)}>
                <BookOpen size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface ProtoGroup {
  groupKey: string;
  displayName: string;
  fullPath: string;
  files: ProtoFile[];
  totalMethods: number;
}

function deriveGroupKey(path: string): string {
  if (path.startsWith("reflection://")) return path;
  const parts = path.replace(/\\/g, "/").split("/");
  const fileName = parts[parts.length - 1];
  if (fileName.endsWith(".proto")) {
    return parts.slice(0, -1).join("/");
  }
  return path;
}

function deriveDisplayName(groupKey: string): string {
  if (groupKey.startsWith("reflection://")) {
    return groupKey.replace("reflection://", "reflection: ");
  }
  const parts = groupKey.replace(/\\/g, "/").split("/");
  const last = parts[parts.length - 1];
  const parent = parts[parts.length - 2];
  return parent ? `${parent}/${last}` : last;
}

function ProtoGroupNode({
  group,
  current, target, inspect, onMethodClick,
  onRemove,
}: Navigation & {
  group: ProtoGroup;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [expandServices, setExpandServices] = useState(false);
  const [expandKey, setExpandKey] = useState(0);
  const { t } = useTranslation();
  const allServices = useMemo(() => group.files.flatMap(f => f.services ?? []), [group]);
  useLayoutEffect(() => {
    if (target && allServices.some(service => service.methods?.includes(target.method))) setExpanded(true);
  }, [target, allServices]);

  const toggleAllServices = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandServices((prev) => !prev);
    setExpandKey((k) => k + 1);
  }, []);

  return (
    <div className="border-b border-[var(--line-soft)]/50">
      <div
        className="flex items-center gap-1 px-2 py-1.5 hover:bg-[var(--surface-1)] cursor-pointer text-xs group/source"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Package size={12} className="text-[var(--state-info)] shrink-0" />
        <span className="truncate font-medium" title={group.fullPath}>
          {group.displayName}
        </span>
        <span className="text-[10px] text-[var(--text-muted)] ml-auto shrink-0">
          {allServices.length}s/{group.totalMethods}m
        </span>
        {expanded && (
          <button
            className="opacity-0 group-hover/source:opacity-100 p-0.5 rounded hover:bg-[var(--surface-1)] text-[var(--text-muted)] hover:text-[var(--text-normal)] transition-opacity shrink-0"
            title={t(expandServices ? "protoNav.collapse" : "protoNav.expand")}
            onClick={toggleAllServices}
          >
            <ChevronsUpDown size={12} />
          </button>
        )}
        <button
          className="opacity-0 group-hover/source:opacity-100 p-0.5 rounded hover:bg-[var(--surface-1)] text-[var(--text-muted)] hover:text-[var(--state-error)] transition-opacity shrink-0"
          title={t("protoNav.remove")}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X size={12} />
        </button>
      </div>
      {expanded && (
        <div>
          {allServices.map((service) => (
            <ServiceNode
              key={`${service.fullName}-${expandKey}`}
              service={service}
              current={current}
              target={target && service.methods?.includes(target.method) ? target : undefined}
              inspect={inspect}
              onMethodClick={onMethodClick}
              defaultExpanded={expandServices}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ServiceTree({ width, collapsed, setCollapsed }: SidebarSection & { width: number }) {
  const { t } = useTranslation();
  const {review:reviewCall,reviewDialog} = useCallReview();
  const protoFiles = useAppStore(state => state.protoFiles);
  const activeProjectId = useAppStore(state => state.activeProjectId);
  const activeTabId = useAppStore(state => state.activeTabId);
  const tabProjectId = useAppStore(state => state.tabs.find(tab => tab.id === activeTabId)?.projectId);
  const activeMethod = useAppStore(state => state.tabs.find(tab => tab.id === activeTabId)?.method);
  const {
    setProtoProjects, setActiveProjectId, removeProtoFile, addProtoFile, refreshProtoSources,
    clearProtoSourcesForProject, addTab, updateTab,
  } = useAppStore.getState();
  const [searchOpen, setSearchOpen] = useState(false);
  const [target, setTarget] = useState<Navigation["target"]>();
  const [schema, setSchema] = useState<ServiceMethod>();
  const [review, setReview] = useState<{ group?: ProtoGroup; sources: ProtoImportSource[] }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const loadedRef = useRef(false);
  const loadedProjectsRef = useRef<Set<string>>(new Set());
  const loadingProjectRef = useRef<string | null>(null);
  const handlersRef = useRef<{
    handleImportFile: () => void;
    handleImportDir: () => void;
    handleReflection: () => void;
    handleReload: () => void;
  }>({ handleImportFile: () => {}, handleImportDir: () => {}, handleReflection: () => {}, handleReload: () => {} });

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    (async () => {
      try {
        setLoading(true);
        const projects = (await window.go.main.App.ListProtoProjects()) || [];
        setProtoProjects(projects);
        const initialProjectId = projects.some(p => p.id === activeProjectId) ? activeProjectId : projects[0]?.id ?? null;
        setActiveProjectId(initialProjectId);
      } catch {
        // silent
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const visibleFiles = useMemo(
    () => protoFiles.filter((f) => (activeProjectId ? f.projectId === activeProjectId : false)),
    [protoFiles, activeProjectId]
  );

  const current = useMemo(() => activeMethod && activeProjectId && activeProjectId === tabProjectId
    ? findMethod(visibleFiles, activeProjectId, activeMethod) : undefined,
    [visibleFiles, activeProjectId, tabProjectId, activeMethod]);

  const locate = () => {
    if (!current) { setError(t("protoNav.missing")); return; }
    setCollapsed(false);
    setSearchOpen(false);
    setTarget({ method: current, onLocated: () => setTarget(undefined) });
  };

  useEffect(() => {
    setTarget(undefined);
    setReview(undefined);
    setSchema(undefined);
    setSearchOpen(false);
  }, [activeProjectId]);

  const onClearProtos = useCallback(() => {
    if (activeProjectId && visibleFiles.length && !loading) setReview({ sources: [] });
  }, [activeProjectId, visibleFiles, loading]);

  useEffect(() => {
    const onImportFile = () => handlersRef.current.handleImportFile();
    const onImportDir = () => handlersRef.current.handleImportDir();
    const onReflection = () => handlersRef.current.handleReflection();
    const onReloadProtos = () => handlersRef.current.handleReload();
    document.addEventListener("rpccall:import-file", onImportFile);
    document.addEventListener("rpccall:import-dir", onImportDir);
    document.addEventListener("rpccall:reflection", onReflection);
    document.addEventListener("rpccall:clear-protos", onClearProtos);
    document.addEventListener("rpccall:reload-protos", onReloadProtos);
    return () => {
      document.removeEventListener("rpccall:import-file", onImportFile);
      document.removeEventListener("rpccall:import-dir", onImportDir);
      document.removeEventListener("rpccall:reflection", onReflection);
      document.removeEventListener("rpccall:clear-protos", onClearProtos);
      document.removeEventListener("rpccall:reload-protos", onReloadProtos);
    };
  }, [onClearProtos]);

  const groups = useMemo<ProtoGroup[]>(() => {
    const map = new Map<string, ProtoFile[]>();
    for (const file of visibleFiles) {
      const key = deriveGroupKey(file.path);
      const list = map.get(key) || [];
      list.push(file);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([key, files]) => ({
      groupKey: key,
      displayName: deriveDisplayName(key),
      fullPath: key,
      files,
      totalMethods: files.reduce((sum, f) => sum + (f.services ?? []).reduce((s, svc) => s + (svc.methods?.length ?? 0), 0), 0),
    }));
  }, [visibleFiles]);

  useEffect(() => {
    setError(null);
    if (!activeProjectId) return;
    if (loadedProjectsRef.current.has(activeProjectId)) return;
    if (loadingProjectRef.current === activeProjectId) return;
    (async () => {
      loadingProjectRef.current = activeProjectId;
      setLoading(true);
      try {
        await loadProject(activeProjectId);
        loadedProjectsRef.current.add(activeProjectId);
      } catch (error) {
        setError(String(error));
      } finally {
        loadingProjectRef.current = null;
        setLoading(false);
      }
    })();
  }, [activeProjectId]);

  useEffect(() => {
    setWarnings([]);
    setChanges(false);
    if (!activeProjectId || loading) return;
    let disposed = false;
    let pending = false;
    const check = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const result = await window.go.main.App.CheckProtoChanges(activeProjectId);
        if (!disposed) {
          setChanges(result.changed);
          setWarnings(result.warnings ?? []);
        }
      } catch (e) {
        if (!disposed) setError(String(e));
      } finally {
        pending = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 10000);
    window.addEventListener("focus", check);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [activeProjectId, loading]);

  useEffect(() => {
    if (tabProjectId) setActiveProjectId(tabProjectId);
  }, [activeTabId]);

  useEffect(() => {
    if (activeProjectId && activeTabId && !tabProjectId) updateTab(activeTabId, { projectId: activeProjectId });
  }, [activeProjectId, activeTabId, tabProjectId, updateTab]);

  const handleMethodClick = async (method: ServiceMethod) => {
    if (!activeProjectId) return;
    const tabId = addTab(method);
    const original = useAppStore.getState().getActiveTab()?.requestBody;
    updateTab(tabId, { projectId: activeProjectId });
    try {
      const template = await window.go.main.App.GetMethodTemplate(
        activeProjectId,
        method.serviceName,
        method.methodName
      );
      const draft = useAppStore.getState().tabs.find(t => t.id === tabId);
      if (template && draft && draft.requestBody === original) {
        updateTab(tabId, { requestBody: template });
      }
    } catch {
      // template generation failed
    }
  };

  const handleRemoveGroup = async (group: ProtoGroup) => {
    if (!activeProjectId || loading) return;
    setLoading(true);
    setError(null);
    try {
      const all = group.fullPath.startsWith("reflection://") ? [] : await fetchProtoSources(activeProjectId);
      const sources = new Map<string, ProtoImportSource>();
      for (const file of group.files) {
        const source = findImportSourceForProto(file.path, all);
        if (!source) throw new Error(t("protoNav.unavailable"));
        sources.set(source.path, source);
      }
      if (useAppStore.getState().activeProjectId === activeProjectId) {
        setReview({ group, sources: [...sources.values()] });
      }
    } catch (err) { setError(String(err)); }
    finally { setLoading(false); }
  };

  const confirmRemoval = async () => {
    if (!review || !activeProjectId) return;
    setReview(undefined);
    setError(null);
    setLoading(true);
    try {
      if (!review.group) {
        await window.go.main.App.ClearProtoSources(activeProjectId);
        loadedProjectsRef.current.delete(activeProjectId);
        useAppStore.setState(state => ({ protoFiles: state.protoFiles.filter(f => f.projectId !== activeProjectId) }));
        clearProtoSourcesForProject(activeProjectId);
        setSearchOpen(false);
      } else if (review.group.fullPath.startsWith("reflection://")) {
        await window.go.main.App.RemoveReflectionSource(activeProjectId, review.group.fullPath.slice("reflection://".length));
        removeProtoFile(review.group.fullPath, activeProjectId);
      } else {
        const files = await window.go.main.App.RemoveProtoSources(activeProjectId, review.sources);
        replaceProjectFiles(activeProjectId, files ?? []);
        await refreshProtoSources(activeProjectId);
      }
    } catch (err) { setError(String(err)); }
    finally { setLoading(false); }
  };

  const handleImportFile = async () => {
    if (!activeProjectId) {
      setError(t("decode.selectProjectFirst"));
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const files = await window.go.main.App.OpenProtoFileDialog(activeProjectId);
      if (files?.length) {
        setCollapsed(false);
        files.forEach((f: any) => addProtoFile(f));
        await refreshProtoSources(activeProjectId);
      }
    } catch (e: any) {
      setError(typeof e === "string" ? e : e?.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleImportDir = async () => {
    if (!activeProjectId) {
      setError(t("decode.selectProjectFirst"));
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const files = await window.go.main.App.OpenProtoDirDialog(activeProjectId);
      if (files?.length) {
        setCollapsed(false);
        files.forEach((f: any) => addProtoFile(f));
        await refreshProtoSources(activeProjectId);
      }
    } catch (e: any) {
      setError(typeof e === "string" ? e : e?.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleReflection = async () => {
    if (!activeProjectId) {
      setError(t("decode.selectProjectFirst"));
      return;
    }
    const tab = useAppStore.getState().getActiveTab();
    const env = useEnvStore.getState().activeEnv;
    const rawAddress = tab?.address || "localhost:50051";
    const address = effectiveAddress(rawAddress,env);
    if (address.includes("{{")) { setError(t("rpc.missingHost")); return; }
    setError(null);
    setLoading(true);
    try {
      const approval = await reviewCall("reflection",[{projectId:activeProjectId,address:rawAddress,serviceName:"",methodName:""}],env,activeTabId);
      if (!approval) return;
      const services = await window.go.main.App.ListServicesViaReflection(activeProjectId, address, approval);
      if (services && services.length > 0) {
        setCollapsed(false);
        addProtoFile({
          path: `reflection://${address}`,
          projectId: activeProjectId,
          services: services,
        });
      } else {
        setError("No services found via reflection");
      }
    } catch (e: any) {
      setError(typeof e === "string" ? e : e?.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleReload = async () => {
    if (!activeProjectId) return;
    setError(null);
    setLoading(true);
    try {
      loadedProjectsRef.current.delete(activeProjectId);
      await loadProject(activeProjectId, true);
      loadedProjectsRef.current.add(activeProjectId);
    } catch (e: any) {
      setError(typeof e === "string" ? e : e?.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  handlersRef.current.handleImportFile = handleImportFile;
  handlersRef.current.handleImportDir = handleImportDir;
  handlersRef.current.handleReflection = handleReflection;
  handlersRef.current.handleReload = handleReload;

  return (
    <div data-proto-panel className={cn("flex min-h-0 flex-col overflow-hidden bg-[var(--surface-1)]",
      collapsed ? "shrink-0" : "flex-1")}>
      {reviewDialog}
      <ProjectPicker key={activeProjectId} />
      <SidebarHeader collapsed={collapsed} setCollapsed={setCollapsed} controls="proto-list" label={`Proto (${groups.length})`}>
        <ProtoActions width={width} loading={loading} hasFiles={visibleFiles.length > 0} importFile={handleImportFile}
          importDir={handleImportDir} reflection={handleReflection} reload={handleReload} clear={onClearProtos}
          search={() => { setCollapsed(false); setSearchOpen(collapsed || !searchOpen); }}
          locate={activeMethod ? locate : undefined} inspect={current ? () => setSchema(current) : undefined} />
      </SidebarHeader>

      {!collapsed && changes && (
        <button onClick={handleReload} className="shrink-0 text-left px-3 py-2 text-xs bg-[var(--state-info)]/10 text-[var(--state-info)]">
          <RefreshCw size={12} className="inline mr-1" />{t("rpc.protoChanged")}
        </button>
      )}
      {!collapsed && warnings.length > 0 && (
        <details className="shrink-0 max-h-24 overflow-y-auto px-3 py-1.5 text-[11px] break-all text-[var(--state-warn)]">
          <summary className="cursor-pointer">{t("rpc.protoWarning", { count: warnings.length })}</summary>
          {warnings.map((w, i) => <p key={i} className="select-text">{w}</p>)}
        </details>
      )}
      {error && (
        <div className="max-h-24 overflow-auto break-all px-3 py-1.5 text-[10px] text-[var(--state-error)] bg-[var(--state-error)]/10 border-b">
          {error}
        </div>
      )}

      {searchOpen && (
        <ProtoSearch collapsed={collapsed} files={visibleFiles} onOpen={handleMethodClick} onInspect={setSchema} onClose={() => setSearchOpen(false)} />
      )}
      <div id="proto-list" className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", (collapsed || searchOpen) && "hidden")}>
        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)] text-xs px-4 text-center gap-2">
            <FolderOpen size={32} className="opacity-30" />
            <p>{t("services.noServices")}</p>
          </div>
        ) : (
          groups.map((group) => (
            <ProtoGroupNode
              key={group.groupKey}
              group={group}
              current={current}
              target={target}
              inspect={setSchema}
              onMethodClick={handleMethodClick}
              onRemove={() => handleRemoveGroup(group)}
            />
          ))
        )}
      </div>
      {activeProjectId && schema && <MethodSchemaDialog projectId={activeProjectId} method={schema} onClose={() => setSchema(undefined)} />}
      {review && <ConfirmDialog
        title={t(review.group ? "protoNav.remove" : "services.clearAll")}
        message={review.group ? <>
          <p>{t(review.group.fullPath.startsWith("reflection://") ? "protoNav.removeReflection" : "protoNav.sources")}</p>
          {review.sources.map(source => <code className="mt-2 block break-all" key={source.path}>{source.path}</code>)}
        </> : t("protoNav.clear", { count: groups.length })}
        onCancel={() => setReview(undefined)} onConfirm={confirmRemoval} />}
    </div>
  );
}
