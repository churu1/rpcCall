import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";

interface Props {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  className?: string;
}

export function ModalDialog({ title, children, onClose, busy, className }: Props) {
  const { t } = useTranslation();
  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content
          data-modal-dialog
          aria-describedby={undefined}
          onPointerDownOutside={event => event.preventDefault()}
          onOpenAutoFocus={event => {
            const field = (event.target as HTMLElement).querySelector<HTMLInputElement>('input:not([type="checkbox"]):not([type="radio"]):not(:disabled)');
            if (field) { event.preventDefault(); field.focus(); field.select(); }
          }}
          className={cn(
            "fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[420px] max-w-[94vw] max-h-[90vh] flex flex-col overflow-hidden rounded-xl border border-[var(--line-soft)] bg-[var(--surface-0)] shadow-xl text-xs",
            className,
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line-soft)] px-4 py-2">
            <Dialog.Title className="truncate text-sm font-medium" title={title}>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton disabled={busy} aria-label={t("common.close")} size="sm" className="border-0 bg-transparent">
                <X size={14} />
              </IconButton>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
