import type { ReactNode } from "react";
import { Modal } from "./Modal.js";
import { Button } from "./Button.js";

interface ConfirmDialogProps {
  title: string;
  /** What will happen, in plain words. */
  children: ReactNode;
  confirmLabel: string;
  /** "danger" (red) for something destructive; "primary" otherwise. */
  variant?: "primary" | "danger";
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * "Are you sure?" built on Modal. Cancel, Escape, the close button and a
 * click on the backdrop all dismiss it without doing anything.
 */
export function ConfirmDialog({ title, children, confirmLabel, variant = "primary", isLoading, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="text-sm leading-relaxed text-slate-600">{children}</div>
      <div className="mt-6 flex justify-end gap-3">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={isLoading}>
          Cancel
        </Button>
        <Button type="button" variant={variant} onClick={onConfirm} isLoading={isLoading} autoFocus>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
