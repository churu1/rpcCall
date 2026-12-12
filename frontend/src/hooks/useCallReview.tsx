import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useEnvStore } from "@/store/env-store";
import { useAppStore } from "@/store/app-store";
import { effectiveAddress } from "@/lib/request-data";

type Operation = "rpc" | "chain" | "metadata" | "reflection";
interface Pending {
  operation: Operation;
  env: Environment;
  tabId: string | null;
  targets: CallTarget[];
  finish: (accepted: boolean) => void;
}

// A confirmation belongs only to its originating tab, environment and operation.
export function useCallReview() {
  const { t } = useTranslation();
  const [pending, setPending] = useState<Pending>();
  const current = useRef<Pending>();
  const env = useEnvStore(s => s.activeEnv);
  const tabId = useAppStore(s => s.activeTabId);
  useEffect(() => () => current.current?.finish(false), []);
  useEffect(() => {
    if (pending && (env !== pending.env || tabId !== pending.tabId)) pending.finish(false);
  }, [pending, tabId, env]);

  const review = useCallback(async (operation: Operation, destinations: CallTarget[], expected: Environment | null,
    origin: string | null): Promise<CallReview | undefined> => {
    const valid = () => useEnvStore.getState().activeEnv === expected && useAppStore.getState().activeTabId === origin;
    if (!valid() || current.current) return;
    // Never pass the body, keys or metadata through the review UI.
    const targets = destinations.map(({projectId,address,serviceName,methodName}) => ({
      projectId,serviceName,methodName,address: operation === "rpc" ? address : effectiveAddress(address,expected),
    }));
    if (!targets.length || targets.some(target => !target.address || target.address.includes("{{"))) {
      throw new Error(t("callReview.invalidTarget"));
    }
    if (expected?.isProduction) {
      const accepted = await new Promise<boolean>(resolve => {
        const item: Pending = { operation,env:expected,tabId:origin,targets,finish:ok => {
          if (current.current !== item) return;
          current.current = undefined;
          setPending(undefined);
          resolve(ok);
        }};
        current.current = item;
        setPending(item);
      });
      if (!accepted || !valid()) return;
    }
    return { environmentId:expected?.id ?? 0, confirmedProduction:!!expected?.isProduction, targets };
  }, [t]);

  const reviewDialog = pending && <ConfirmDialog title={t("callReview." + pending.operation)}
    message={<>
      <strong className="block break-all text-[var(--state-error)]">{pending.env.name}</strong>
      <p className="mb-2">{t("callReview.note")}</p>
      {pending.targets.map((target, index) => <div key={index} className="mt-1 select-text break-all rounded bg-[var(--surface-1)] p-2 font-mono">
        <div>{index+1} · {target.address}</div>
        {target.serviceName && <div>/{target.serviceName}/{target.methodName}</div>}
      </div>)}
    </>}
    confirmLabel={t("callReview.send")} onCancel={() => pending.finish(false)} onConfirm={() => pending.finish(true)} />;

  return { review, reviewDialog };
}
