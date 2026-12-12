import { X, Send, FileText, ListFilter, Globe2, FolderHeart, Clock, Gauge, Link2, Server, Lock, Sparkles, Terminal, GitCompareArrows, Palette, Binary, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/IconButton";

interface Props {
  onClose: () => void;
}

const features = [
  { icon: Palette, titleKey: "help.windowSize", descKey: "help.windowSizeDesc", color: "text-indigo-400" },
  { icon: Send, titleKey: "help.grpcCall", descKey: "help.grpcCallDesc", tipKey: "help.grpcCallTip", color: "text-blue-400" },
  { icon: FileText, titleKey: "help.protoImport", descKey: "help.protoImportDesc", tipKey: "help.protoImportTip", color: "text-green-400" },
  { icon: Star, titleKey: "help.defaultAddress", descKey: "help.defaultAddressDesc", color: "text-amber-400" },
  { icon: ListFilter, titleKey: "help.metadata", descKey: "help.metadataDesc", color: "text-yellow-400" },
  { icon: Globe2, titleKey: "help.environment", descKey: "help.environmentDesc", color: "text-cyan-400" },
  { icon: FolderHeart, titleKey: "help.collections", descKey: "help.collectionsDesc", color: "text-pink-400" },
  { icon: Gauge, titleKey: "help.regression", descKey: "help.regressionDesc", color: "text-emerald-400" },
  { icon: ListFilter, titleKey: "help.responses", descKey: "help.responsesDesc", color: "text-teal-400" },
  { icon: FileText, titleKey: "help.drafts", descKey: "help.draftsDesc", color: "text-blue-400" },
  { icon: Clock, titleKey: "help.history", descKey: "help.historyDesc", tipKey: "help.historyTip", color: "text-orange-400" },
  { icon: GitCompareArrows, titleKey: "help.diff", descKey: "help.diffDesc", color: "text-violet-400" },
  { icon: Gauge, titleKey: "help.benchmark", descKey: "help.benchmarkDesc", color: "text-red-400" },
  { icon: Link2, titleKey: "help.chain", descKey: "help.chainDesc", color: "text-emerald-400" },
  { icon: Server, titleKey: "help.mock", descKey: "help.mockDesc", color: "text-amber-400" },
  { icon: Binary, titleKey: "help.decode", descKey: "help.decodeDesc", color: "text-cyan-400" },
  { icon: Lock, titleKey: "help.tls", descKey: "help.tlsDesc", color: "text-slate-400" },
  { icon: Sparkles, titleKey: "help.ai", descKey: "help.aiDesc", color: "text-purple-400" },
  { icon: Terminal, titleKey: "help.commandPalette", descKey: "help.commandPaletteDesc", color: "text-teal-400" },
  { icon: Clock, titleKey: "help.timeout", descKey: "help.timeoutDesc", color: "text-rose-400" },
  { icon: Palette, titleKey: "help.theme", descKey: "help.themeDesc", color: "text-indigo-400" },
];

export function HelpPanel({ onClose }: Props) {
  const { t } = useTranslation();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="bg-[var(--surface-0)] border border-[var(--line-soft)] rounded-lg shadow-[var(--elevation-2)] w-[560px] max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--line-soft)]">
          <h3 className="text-sm font-medium">{t("help.title")}</h3>
          <IconButton size="sm" className="border-0 bg-transparent" onClick={onClose}>
            <X size={14} />
          </IconButton>
        </div>
        <div className="overflow-auto p-3 flex flex-col gap-1.5">
          {features.map((f) => (
            <div
              key={f.titleKey}
              className="flex gap-3 p-2.5 rounded-md hover:bg-[var(--surface-2)] transition-colors"
            >
              <div className="shrink-0 mt-0.5">
                <f.icon size={16} className={f.color} />
              </div>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-medium text-[var(--text-strong)]">
                  {t(f.titleKey)}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  {t(f.descKey)}
                </span>
                {f.tipKey && (
                  <kbd className="self-start mt-0.5 text-[10px] text-[var(--state-info)] bg-[var(--state-info)]/10 px-1.5 py-0.5 rounded font-mono border border-[var(--line-soft)]">
                    {t(f.tipKey)}
                  </kbd>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
