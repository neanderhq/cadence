"use client";

import { DrawerBody, DrawerFooter, ModalHead, drawerForm, modalClass } from "@/components/modal-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/select-field";
import { SelectItem } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";

import { useRef, useState, type FormEvent } from "react";
import type { BoardColumnView } from "./board-client";

type Props = {
  onCancel: () => void;
  onRestoreFocus: () => void;
  title: string;
  listId: string;
  columns: BoardColumnView[];
  busy: boolean;
  onCopy: (title: string, listId: string, requestId: string) => Promise<void>;
};

export function BriefCopyForm({ title, listId, columns, busy, onCopy, onCancel, onRestoreFocus }: Props) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState(() => `Copy of ${title}`.slice(0, 200).replace(/[\uD800-\uDBFF]$/, ""));
  const [destination, setDestination] = useState(listId);
  const [error, setError] = useState<{ message: string; invalidTitle?: boolean } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const name = draft.trim();
    if (!name || name.length > 200) {
      setError({ message: name ? "Brief title must be 200 characters or fewer." : "Brief title is required.", invalidTitle: true });
      inputRef.current?.focus();
      return;
    }
    setError(null);
    try {
      await onCopy(name, destination, requestId);
    } catch (failure) {
      setError({ message: failure instanceof Error ? failure.message : "Couldn’t copy the brief. Try again." });
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
    <DialogContent className={modalClass} onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}>
      <ModalHead title="Duplicate card" description="The copy keeps the description, labels and checklist. Dates and comments are left out." />
      <form className={drawerForm} onSubmit={(event) => void submit(event)}>
        <DrawerBody><div className="grid gap-5">
          <div className="grid gap-2">
            <Label htmlFor="brief-copy-title">Brief title</Label>
            <Input id="brief-copy-title" autoFocus ref={inputRef} value={draft} maxLength={200} readOnly={busy} aria-invalid={error?.invalidTitle} aria-describedby={error ? "brief-copy-error" : undefined} onChange={(event) => { setDraft(event.target.value); setError(null); }} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="brief-copy-list">Destination list</Label>
            <SelectField id="brief-copy-list" value={destination} disabled={busy} onValueChange={(value) => { setDestination(value); setError(null); }}>
              {columns.map((column) => <SelectItem value={column.id} key={column.id}>{column.name}</SelectItem>)}
            </SelectField>
          </div>
          {error && <p className="text-sm text-destructive" id="brief-copy-error" role="alert">{error.message}</p>}
        </div></DrawerBody>
        <DrawerFooter>
          <Button variant="outline" type="button" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create brief"}</Button>
        </DrawerFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
