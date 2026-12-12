import { type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { Button } from "./Button";

interface ConfirmDialogProps {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "primary" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = "danger",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/40" />
        <Dialog.Content data-confirm-dialog aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-[60] flex max-h-[90vh] w-[420px] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-[var(--line-soft)] bg-[var(--surface-0)] p-4 shadow-xl">
          <Dialog.Title className="text-sm font-semibold text-[var(--text-strong)]">{title}</Dialog.Title>
          <div className="min-h-0 overflow-auto break-words text-xs leading-relaxed text-[var(--text-muted)]">{message}</div>
          <div className="flex justify-end gap-2">
            <Button onClick={onCancel} variant="ghost">{cancelLabel ?? t("common.cancel")}</Button>
            <Button onClick={onConfirm} variant={variant}>{confirmLabel ?? t("common.confirm")}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
