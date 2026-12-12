import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { PanelTabs } from "@/components/ui/PanelTabs";
import { SideBySideDiff } from "@/components/ui/SideBySideDiff";
import { formatMetadata } from "@/lib/text-diff";
import type { HistoryDetail } from "./HistoryPanel";

interface Props {
  left: HistoryDetail;
  right: HistoryDetail;
  onClose: () => void;
}

function title(row: HistoryDetail) {
  return "#" + row.id + " · " + row.serviceName + "/" + row.methodName + " · " + row.statusCode + " · " + row.elapsedMs + " ms";
}

type TabKey = "request" | "response" | "metadata" | "headers" | "trailers" | "errors";

function content(entry: HistoryDetail, tab: TabKey) {
  switch (tab) {
    case "request": return entry.requestBody || "";
    case "response": return entry.responseBody || entry.error || "";
    case "metadata": return formatMetadata(entry.requestMetadata);
    case "headers": return formatMetadata(entry.responseHeaders);
    case "trailers": return formatMetadata(entry.responseTrailers);
    case "errors": return entry.error || "";
  }
}

export function DiffViewer({ left, right, onClose }: Props) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<TabKey>("request");
  const tabs: { key: TabKey; label: string }[] = [
    { key: "request", label: t("history.request") },
    { key: "response", label: t("history.response") },
    { key: "metadata", label: t("compare.requestMeta") },
    { key: "headers", label: t("compare.headers") },
    { key: "trailers", label: t("compare.trailers") },
  ];
  if (left.error || right.error) tabs.push({key:"errors", label:t("compare.errors")});
  return (
    <ModalDialog title={t("history.diff")} onClose={onClose} className="h-[82vh] w-[92vw] max-w-[1100px]">
      <div className="shrink-0 overflow-x-auto border-b border-[var(--line-soft)]">
        <PanelTabs tabs={tabs} active={tab} onChange={setTab} />
      </div>
      <SideBySideDiff key={tab} leftTitle={title(left)} rightTitle={title(right)}
        leftText={content(left, tab)} rightText={content(right, tab)} />
    </ModalDialog>
  );
}
