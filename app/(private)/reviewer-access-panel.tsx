"use client";

import { Label } from "@/components/ui/label";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { apiRequest } from "./client-api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Users, X } from "lucide-react";
import { InitialsAvatar } from "../house/initials-avatar";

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
    const email = draft.trim();
    if (!reviewer && !email) {
      setError("Enter your reviewer’s email address.");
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
        method: removing ? "DELETE" : "POST", body: JSON.stringify(reviewer ? { reviewerId: reviewer.id } : { email }),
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
    <PopoverTrigger asChild><Button variant="outline" type="button" aria-controls="reviewer-access-panel"><Users aria-hidden="true" />Reviewer access</Button></PopoverTrigger>
    <PopoverContent align="end" sideOffset={8} collisionPadding={16} data-button-popover="" id="reviewer-access-panel" aria-labelledby="reviewer-access-heading" onOpenAutoFocus={(event) => { event.preventDefault(); (reviewer ? revokeRef : inputRef).current?.focus(); }} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} onInteractOutside={(event) => { if (busy) event.preventDefault(); }}>
      <div data-popover-head="">
        <h2 id="reviewer-access-heading">Reviewer access</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}><X aria-hidden="true" /></Button>
        <p>One person can read this board’s active cards and leave comments. You can revoke access anytime.</p>
      </div>
      <form className="grid gap-4" onSubmit={(event) => void changeAccess(event)}>
        {reviewer ? <div className="flex min-w-0 items-center gap-3">
          <InitialsAvatar id={reviewer.id} name={reviewer.name} />
          <p className="grid min-w-0 flex-1 text-sm"><strong className="font-medium wrap-anywhere">{reviewer.name}</strong><span className="text-muted-foreground">Current reviewer</span></p>
          <Button variant="ghost" ref={revokeRef} className="shrink-0 text-destructive hover:text-destructive" type="submit" disabled={busy}>{busy ? "Revoking…" : "Revoke access"}</Button>
        </div> : <div className="grid gap-2">
          <Label htmlFor="reviewer-email">Reviewer’s email address</Label>
          <Input ref={inputRef} id="reviewer-email" type="email" autoComplete="off" value={draft} maxLength={254} disabled={busy} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? "reviewer-email-error" : "reviewer-email-help"} onChange={(event) => { setDraft(event.target.value); setError(""); }} />
          <p id="reviewer-email-help" className="text-sm text-muted-foreground">They need a Neander Content Calendar account with this email. Then send them the board link.</p>
        </div>}
        {manualLink && <Input aria-label="Reviewer board link" readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} />}
        {error && <p className="text-sm text-destructive" id="reviewer-email-error" role="alert">{error}</p>}
        {status && <p className="text-sm" role="status">{status}</p>}
        <div className="flex justify-end">{reviewer
          ? <Button type="button" variant="outline" onClick={() => void copyInvite()}>Copy reviewer link</Button>
          : <Button type="submit" disabled={busy}>{busy ? "Granting…" : "Grant access"}</Button>}</div>
      </form>
    </PopoverContent>
  </Popover>;
}
