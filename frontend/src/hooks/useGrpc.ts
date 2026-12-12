import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/store/app-store";
import { executeRequest, loadProject, prepareRequest } from "@/lib/request-runner";
import { evaluateAssertions } from "@/lib/collection-assertions";
import { findMethod, metadataSource } from "@/lib/request-data";
import { useCallReview } from "./useCallReview";
import { useEnvStore } from "@/store/env-store";

export function useGrpc() {
  const calls = useRef(new Map<string, AbortController>());
  const { i18n } = useTranslation();
  const {review, reviewDialog} = useCallReview();

  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((state, prev) => {
      if (state.tabs.length === prev.tabs.length && state.tabs[0]?.id === prev.tabs[0]?.id) return;
      for (const [id, controller] of calls.current) {
        if (!state.tabs.some(t => t.id === id)) controller.abort();
      }
    });
    return () => {
      unsubscribe();
      calls.current.forEach(c => c.abort());
    };
  }, []);

  const stop = useCallback(() => {
    const id = useAppStore.getState().activeTabId;
    if (id) calls.current.get(id)?.abort();
  }, []);

  const send = useCallback(async () => {
    const { getActiveTab, updateTab } = useAppStore.getState();
    const tab = getActiveTab();
    if (!tab?.method || !tab.projectId || calls.current.has(tab.id)) return;
    const env = useEnvStore.getState().activeEnv;
    const controller = new AbortController();
    const { signal } = controller;
    calls.current.set(tab.id, controller);
    if (!env?.isProduction) updateTab(tab.id, {isLoading:true});
    let frame = 0;
    try {
      if (tab.metadataJsonError) {
        window.dispatchEvent(new CustomEvent("rpccall:metadata-json-error", {
          detail: { tabId: tab.id, message: tab.metadataJsonError },
        }));
        throw new Error(tab.metadataJsonError);
      }
      await loadProject(tab.projectId);
      const method = findMethod(useAppStore.getState().protoFiles, tab.projectId, tab.method) ?? tab.method;
      const req = await prepareRequest({ ...tab, method }, env);
      if (signal.aborted) return;
      const approval = await review("rpc",[req],env,tab.id);
      if (!approval || signal.aborted) return;
      updateTab(tab.id, {
        isLoading: true, responseSource: undefined, responseBody: "", responseMetadata: [], responseTrailers: [],
        statusCode: null, elapsedMs: null, timing: null, assertionResults: undefined,
      });
      const messages: string[] = [];
      const resp = await executeRequest(req, approval, signal, tab.id, msg => {
        messages.push(msg);
        if (!frame) frame = requestAnimationFrame(() => {
          frame = 0;
          if (!signal.aborted) updateTab(tab.id, { responseBody: messages.join("\n---\n") });
        });
      });
      updateTab(tab.id, {
        responseSource: metadataSource(req, tab.metadata),
        responseBody: resp.error ? "Error: " + resp.error : resp.body || messages.join("\n---\n"),
        responseMetadata: resp.headers?.map(h => ({ ...h, enabled: true })) ?? [],
        responseTrailers: resp.trailers?.map(t => ({ ...t, enabled: true })) ?? [],
        statusCode: resp.statusCode, elapsedMs: resp.elapsedMs, timing: resp.timing ?? null,
        assertionResults: tab.savedRequest?.assertions
          ? evaluateAssertions(tab.savedRequest.assertions, resp, i18n.language, method.methodType) : undefined,
      });
    } catch (e) {
      updateTab(tab.id, {
        responseSource: undefined, responseMetadata: [], responseTrailers: [],
        elapsedMs: null, timing: null, assertionResults: undefined,
        responseBody: signal.aborted ? i18n.t("rpc.canceled") : "Error: " + (e instanceof Error ? e.message : String(e)),
        statusCode: signal.aborted ? "Canceled" : "ERROR",
      });
    } finally {
      cancelAnimationFrame(frame);
      calls.current.delete(tab.id);
      updateTab(tab.id, { isLoading: false });
    }
  }, [i18n,review]);

  return { send, stop, reviewDialog };
}
