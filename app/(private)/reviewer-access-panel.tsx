"use client";

import { Label } from "@/components/ui/label";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { apiRequest } from "./client-api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Users } from "lucide-react";

type Reviewer = { id: string; name: string };

export function ReviewerAccessPanel({ boardId, initialReviewer }: { boardId: string; initialReviewer: Reviewer | null }) {
  const [open, setOpen] = useState(false);
  const [reviewer, setReviewer] = useState(initialReviewer);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [manualLink, setManualLink] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const revokeRef = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);

  useLayoutEffect(() => {
    if (open && !busy) (reviewer ? revokeRef : inputRef).current?.focus();
  }, [open, busy, reviewer]);

  async function changeAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const removing = Boolean(reviewer);
    const reviewerId = reviewer?.id ?? draft.trim();
    if (!reviewerId) {
      setError("Enter the reviewer ID from their Neander Content Calendar workspace.");
      inputRef.current?.focus();
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    setManualLink("");
    try {
      const result = await apiRequest<Reviewer | undefined>(`/api/boards/${boardId}/reviewer`, {
        method: removing ? "DELETE" : "POST", body: JSON.stringify({ reviewerId }),
      });
      setReviewer(result ?? null);
      setDraft("");
      setStatus(result ? `${result.name} can now review this board.` : "Reviewer access revoked.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t update access. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function copyInvite() {
    const link = new URL(`/boards/${boardId}`, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setStatus("Board link copied. Send it to your reviewer.");
    } catch {
      setManualLink(link);
      setStatus("Copy the board link below and send it to your reviewer.");
    }
  }

  return <Popover open={open} onOpenChange={(visible) => { if (!busy) setOpen(visible); }}>
    <PopoverTrigger asChild><Button variant="outline" className="button-quiet reviewer-access-toggle" type="button" aria-controls="reviewer-access-panel"><Users aria-hidden="true" />Reviewer access</Button></PopoverTrigger>
    <PopoverContent align="end" className="reviewer-access-panel w-[min(425px,calc(100vw-2rem))]" id="reviewer-access-panel" aria-labelledby="reviewer-access-heading" onOpenAutoFocus={(event) => { event.preventDefault(); (reviewer ? revokeRef : inputRef).current?.focus(); }} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} onInteractOutside={(event) => { if (busy) event.preventDefault(); }}>
      <div>
        <h2 id="reviewer-access-heading">Private reviewer access</h2>
        <p>One Neander Content Calendar account can read active cards and leave comments. You can revoke access anytime.</p>
      </div>
      <form className="reviewer-access-form" onSubmit={(event) => void changeAccess(event)}>
        {reviewer ? <div className="reviewer-current">
          <p><strong>{reviewer.name}</strong><span>Current reviewer</span></p>
          <Button variant="ghost" ref={revokeRef} className="button-quiet danger-text text-destructive hover:text-destructive" type="submit" disabled={busy}>{busy ? "Revoking…" : "Revoke access"}</Button>
        </div> : <>
          <Label htmlFor="reviewer-account-id">Reviewer ID</Label>
          <div className="reviewer-id-controls">
            <Input ref={inputRef} id="reviewer-account-id" value={draft} maxLength={128} disabled={busy} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? "reviewer-id-error" : "reviewer-id-help"} onChange={(event) => { setDraft(event.target.value); setError(""); }} />
            <Button variant="default" className="button-small" type="submit" disabled={busy}>{busy ? "Granting…" : "Grant access"}</Button>
          </div>
          <span id="reviewer-id-help">Ask your reviewer to open Boards, expand Your reviewer ID below their boards and choose Copy reviewer ID. Paste it here, then send them the board link.</span>
        </>}
        {reviewer && <div className="grid gap-2">
          <Button type="button" variant="outline" className="justify-self-start" onClick={() => void copyInvite()}>Copy reviewer link</Button>
          {manualLink && <Input aria-label="Reviewer board link" readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} />}
        </div>}
        {error && <span className="field-error" id="reviewer-id-error" role="alert">{error}</span>}
        {status && <p className="reviewer-access-status" role="status">{status}</p>}
      </form>
    </PopoverContent>
  </Popover>;
}
