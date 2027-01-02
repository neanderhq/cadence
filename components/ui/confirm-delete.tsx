"use client";

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./alert-dialog";

type Props = {
  open: boolean;
  title: string;
  description: string;
  busy: boolean;
  confirmDisabled?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
  onRestoreFocus?: () => void;
};

export function ConfirmDelete({ open, title, description, busy, confirmDisabled, error, onCancel, onConfirm, onRestoreFocus }: Props) {
  return <AlertDialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !busy) onCancel(); }}>
    <AlertDialogContent className="outline-none"
      onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
      onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} onCloseAutoFocus={onRestoreFocus ? (event) => { event.preventDefault(); onRestoreFocus(); } : undefined}>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" disabled={busy || confirmDisabled} onClick={(event) => { event.preventDefault(); onConfirm(); }}>{busy ? "Deleting…" : "Delete forever"}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
