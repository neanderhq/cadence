"use client";

import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { SelectItem } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";

import { useRef, useState, type FormEvent } from "react";
import type { BoardColumnView } from "./board-client";

type Props = {
  onCancel: () => void;
  title: string;
  listId: string;
  columns: BoardColumnView[];
  busy: boolean;
  onCopy: (title: string, listId: string, requestId: string) => Promise<void>;
};

export function BriefCopyForm({ title, listId, columns, busy, onCopy, onCancel }: Props) {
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

  return <section className="detail-section brief-copy-section">
      <form aria-labelledby="brief-copy-heading" className="brief-copy-form" onSubmit={(event) => void submit(event)}>
        <h3 id="brief-copy-heading">Duplicate as new brief</h3>
        <p className="break-words">The copy in <strong>{columns.find(column => column.id === destination)?.name}</strong> keeps the description and labels. Checklist items start unchecked. Dates and comments are excluded.</p>
        <Label htmlFor="brief-copy-title">Brief title</Label>
        <Input id="brief-copy-title" autoFocus ref={inputRef} value={draft} maxLength={200} disabled={busy} aria-invalid={error?.invalidTitle} aria-describedby={error ? "brief-copy-error" : undefined} onChange={(event) => { setDraft(event.target.value); setError(null); }} />
        <Label htmlFor="brief-copy-list">Destination list</Label>
        <SelectField id="brief-copy-list" value={destination} disabled={busy} onValueChange={(value) => { setDestination(value); setError(null); }}>
          {columns.map((column) => <SelectItem value={column.id} key={column.id}>{column.name}</SelectItem>)}
        </SelectField>
        {error && <span className="field-error" id="brief-copy-error" role="alert">{error.message}</span>}
        <div className="inline-actions">
          <Button variant="default" className="button-small" type="submit" disabled={busy}>{busy ? "Creating…" : "Create brief"}</Button>
          <Button variant="ghost" className="button-quiet" type="button" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </form>
  </section>;
}
