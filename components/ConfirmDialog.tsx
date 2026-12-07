import { useEffect, useRef, type ReactNode } from "react";
import { dangerButton, secondaryButton } from "./ui";

/** Modal confirmation built on <dialog>: native focus trap, Esc to cancel, focus returns afterwards. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onCancel}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
      className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-xl border border-zinc-200 bg-white p-5 text-zinc-900 shadow-xl backdrop:bg-black/50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
    >
      <h2 id="confirm-title" className="text-base font-semibold">
        {title}
      </h2>
      <div id="confirm-body" className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        {children}
      </div>
      <form method="dialog" className="mt-5 flex justify-end gap-2">
        {/* Cancel is focused first so Enter never destroys data by accident. */}
        <button type="submit" value="cancel" autoFocus className={secondaryButton}>
          Cancel
        </button>
        <button type="button" onClick={onConfirm} className={dangerButton}>
          {confirmLabel}
        </button>
      </form>
    </dialog>
  );
}
