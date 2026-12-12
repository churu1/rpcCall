import { useState } from "react";
import { useTranslation } from "react-i18next";
import * as Popover from "@radix-ui/react-popover";
import { BookOpen, LocateFixed, Search, Ellipsis, FolderSearch, Import, Loader2, RefreshCw, Trash2, Wifi } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { useAppStore } from "@/store/app-store";
import { useFontScaleStore } from "@/store/font-scale-store";
import { cn } from "@/lib/utils";

interface Props {
  loading: boolean;
  hasFiles: boolean;
  importFile: () => void;
  importDir: () => void;
  reflection: () => void;
  reload: () => void;
  clear: () => void;
  search: () => void;
  locate?: () => void;
  inspect?: () => void;
}

const smallIcon = "h-6 w-6 shrink-0 border-transparent bg-transparent";

export function ProtoActions({ loading, hasFiles, importFile, importDir, reflection, reload, clear, search, locate, inspect }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const width = useAppStore(s => s.sidebarWidth);
  const scale = useFontScaleStore(s => s.scale);
  const actions = [
    ...(hasFiles ? [{ label: t("protoNav.search"), Icon: Search, run: search }] : []),
    { label: t("services.importFile"), Icon: Import, run: importFile },
    { label: t("services.importDir"), Icon: FolderSearch, run: importDir },
    { label: t("services.reflection"), Icon: Wifi, run: reflection },
  ];
  if (hasFiles) {
    actions.push({ label: t("services.reload"), Icon: RefreshCw, run: reload });
    if (locate) actions.push({ label: t("protoNav.locate"), Icon: LocateFixed, run: locate });
    if (inspect) actions.push({ label: t("protoNav.current"), Icon: BookOpen, run: inspect });
    actions.push({ label: t("services.clearAll"), Icon: Trash2, run: clear });
  }

  // Reserve space for the group count. Clear stays in the menu even on wide sidebars.
  const available = width * 100 / scale;
  const inline = available >= 315 ? 6 : available >= 270 ? 5 : available >= 240 ? 4 : available >= 180 ? 2 : available >= 145 ? 1 : 0;
  const menu = actions.slice(inline);
  return (
    <>
      {actions.slice(0, inline).map(({ label, Icon, run }, index) => (
        <IconButton key={label} className={smallIcon} title={label} aria-label={label} onClick={run} disabled={loading}>
          {loading && index === 0 ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
        </IconButton>
      ))}
      {menu.length > 0 && (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <IconButton className={smallIcon} title={t("services.more")} aria-label={t("services.more")}>
              {loading && !inline ? <Loader2 size={13} className="animate-spin" /> : <Ellipsis size={14} />}
            </IconButton>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content onCloseAutoFocus={event => event.preventDefault()} align="end" sideOffset={2} collisionPadding={6}
              className="z-40 min-w-32 rounded-md border border-[var(--line-soft)] bg-[var(--surface-0)] p-1 shadow-lg">
              {menu.map(({ label, Icon, run }) => (
                <button key={label} disabled={loading} onClick={() => { setOpen(false); run(); }}
                  className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[var(--surface-2)] disabled:opacity-50",
                    run === clear && "text-[var(--state-error)]")}>
                  <Icon size={12} />{label}
                </button>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </>
  );
}
