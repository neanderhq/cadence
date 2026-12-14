"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest } from "./client-api";

export function WorkspaceSetup({ onSaved }: { onSaved: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await apiRequest<{ name: string }>("/api/workspace", { method: "PUT", body: JSON.stringify({ name }) });
      onSaved(result.name);
      requestAnimationFrame(() => document.getElementById("workspace-heading")?.focus());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Workspace could not be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={(value) => { if (!busy) { setOpen(value); setError(""); } }}>
    <DialogTrigger asChild><Button type="button"><Plus />Create new</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Set up your workspace</DialogTitle>
        <DialogDescription>Name your editorial workspace. You can share individual boards with reviewers.</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <Label htmlFor="workspace-name">Workspace name</Label>
        <Input id="workspace-name" value={name} onChange={(event) => { setName(event.target.value); setError(""); }}
          maxLength={120} disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? "workspace-error" : undefined} />
        {error && <p id="workspace-error" className="text-sm text-destructive" role="alert">{error}</p>}
        <Button className="justify-self-end" type="submit" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
