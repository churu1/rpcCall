import { useEffect } from "react";
import { useAppStore, type Tab } from "@/store/app-store";
import { useEnvStore } from "@/store/env-store";
import { effectiveAddress } from "@/lib/request-data";

type TLSFields = Pick<Tab, "useTls" | "certPath" | "keyPath" | "caPath">;

// Each certificate selection belongs to a resolved host, never to a template.
export function useAddressTls(tab: Tab | undefined, address: string) {
  const id = tab?.id;
  const loaded = tab?.tlsAddress;
  useEffect(() => {
    if (!id || !address || address.includes("{{") || loaded === address) return;
    let canceled = false;
    const timer = window.setTimeout(async () => {
      try {
        const settings = await window.go.main.App.GetAddressTLSSettings(address);
        const { tabs, updateTab } = useAppStore.getState();
        const current = tabs.find(t => t.id === id);
        if (canceled || !settings || !current || current.tlsAddress === address ||
          effectiveAddress(current.address, useEnvStore.getState().activeEnv) !== address) return;
        const { useTls, certPath, keyPath, caPath } = settings;
        updateTab(id, { tlsAddress: address, useTls, certPath, keyPath, caPath });
      } catch (error) {
        console.error(error);
      }
    }, 180);
    return () => { canceled = true; window.clearTimeout(timer); };
  }, [id, address, loaded]);

  return async (updates: Partial<TLSFields>) => {
    if (!id || !address || address.includes("{{")) return;
    const { tabs, updateTab } = useAppStore.getState();
    const current = tabs.find(t => t.id === id);
    if (!current || effectiveAddress(current.address, useEnvStore.getState().activeEnv) !== address) return;
    const base = current.tlsAddress === address ? current : await window.go.main.App.GetAddressTLSSettings(address);
    if (!base) return;
    const { useTls, certPath, keyPath, caPath } = base;
    const next = { useTls, certPath, keyPath, caPath, ...updates };
    updateTab(id, { tlsAddress: address, ...next });
    await window.go.main.App.SaveAddressTLSSettings({ address, ...next });
  };
}
