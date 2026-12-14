"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest } from "./client-api";

export function WorkspaceSetup({ onSaved, currentName, onCancel }: {
  onSaved: (name: string) => void;
  currentName?: string;
  onCancel?: () => void;
}) {
  const [open, setOpen] = useState(Boolean(currentName));
  const [name, setName] = useState(currentName ?? "");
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

  return <Dialog open={open} onOpenChange={(value) => { if (!busy) { setOpen(value); setError(""); if (!value) onCancel?.(); } }}>
    {!currentName && <DialogTrigger asChild><Button type="button" variant="outline"><Plus />Name workspace</Button></DialogTrigger>}
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{currentName ? "Rename workspace" : "Name your workspace"}</DialogTitle>
        <DialogDescription>This name appears on your boards. Sharing and permissions stay the same.</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <Label htmlFor="workspace-name">Workspace name</Label>
        <Input id="workspace-name" value={name} onChange={(event) => { setName(event.target.value); setError(""); }}
          maxLength={120} disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? "workspace-error" : undefined} />
        {error && <p id="workspace-error" className="text-sm text-destructive" role="alert">{error}</p>}
        <Button className="justify-self-end" type="submit" disabled={busy}>{busy ? "Saving…" : currentName ? "Save changes" : "Create workspace"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
