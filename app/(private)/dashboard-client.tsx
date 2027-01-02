"use client";



import { Dialog, DialogContent, DialogClose } from "@/components/ui/dialog";
import { ModalHead, modalClass, drawerForm, DrawerBody, DrawerFooter } from "@/components/modal-parts";
import { Label } from "@/components/ui/label";

import { PageHeader } from "../house/page-header";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { CalendarDays, Columns3, Ellipsis, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarShell } from "../sign-out-button";
import { apiRequest } from "./client-api";
import { Badge } from "@/components/ui/badge";
import { ConfirmDelete } from "@/components/ui/confirm-delete";

// The random board UUID keeps each cover consistent across visits and renames.
export type DashboardBoard = { id: string; name: string; listCount: number; example?: boolean; archivedCount?: number; cardCount: number };
type Props = { workspaceName?: string; initialBoards: DashboardBoard[]; userId: string; userName: string; userEmail: string; sharedBoards: { owner: string; id: string; name: string }[] };

export function DashboardClient({ workspaceName, initialBoards, userId, userName, userEmail, sharedBoards }: Props) {
  const deleteFocusRef = useRef<HTMLElement | null>(null);
  const [boards, setBoards] = useState(initialBoards);
  const router = useRouter();
  const example = boards.find(board => board.example);
  const storageKey = example && `cadence:hidden-example:${example.id}`;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!storageKey) return;
    try { setHidden(localStorage.getItem(storageKey) === "yes"); } catch { /* Storage is optional. */ }
  }, [storageKey]);
  function toggleExample() {
    if (!storageKey) return;
    setHidden(!hidden);
    try {
      if (hidden) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, "yes");
    } catch { /* Keep the preference for this visit. */ }
  }
  const visibleBoards = boards.filter(board => !hidden || !board.example);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DashboardBoard | null>(null);

  async function createBoard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      setError("Give your board a name before creating it.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const created = await apiRequest<{ id: string; name: string }>("/api/boards", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setBoards((current) => [...current, { ...created, listCount: 0, cardCount: 0 }]);
      setNewName("");
      router.push(`/boards/${created.id}`);
      router.refresh();
      setCreating(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t create that board.");
    } finally {
      setBusy(false);
    }
  }

  async function renameBoard(event: FormEvent<HTMLFormElement>, boardId: string) {
    event.preventDefault();
    const name = editingName.trim();
    if (!name) {
      setError("Board name is required.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const updated = await apiRequest<{ id: string; name: string }>(`/api/boards/${boardId}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      setBoards((current) => current.map((board) => board.id === boardId ? { ...board, name: updated.name } : board));
      setEditingId(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t rename that board.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteBoard(board: DashboardBoard) {
    setError("");
    setBusy(true);
    try {
      await apiRequest<void>(`/api/boards/${board.id}`, { method: "DELETE" });
      setBoards((current) => current.filter((item) => item.id !== board.id));
      setDeleteTarget(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that board.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <CalendarShell workspaceName={workspaceName} userId={userId} userName={userName} userEmail={userEmail}>
        <PageHeader title="Boards">
          {example && hidden && <Button variant="outline" onClick={toggleExample}>Show example</Button>}
          <Button onClick={() => { setError(""); setNewName(""); setCreating(true); }}><Plus aria-hidden="true" />Create board</Button>
        </PageHeader>

        <section aria-label="Your boards">
          {visibleBoards.length > 0 ? <div className="board-grid">
            {visibleBoards.map((board) => (
              <Card className="board-tile" key={board.id}>
                <div className="board-tile-top">
                  <span className="board-symbol" aria-hidden="true">{board.example ? <CalendarDays /> : <Columns3 />}</span>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild><Button variant="ghost" type="button" size="icon" className="board-tile-menu" id={`board-menu-${board.id}`} aria-label={`More actions for ${board.name}`}><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => { setError(""); setEditingName(board.name); setEditingId(board.id); }}>Rename</DropdownMenuItem>
                      {board.example && <DropdownMenuItem onSelect={toggleExample}>Hide example</DropdownMenuItem>}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => { deleteFocusRef.current = document.getElementById(`board-menu-${board.id}`); setError(""); setDeleteTarget(board); }}>Delete board</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <Link className="board-tile-link" href={`/boards/${board.id}`}>
                  <span className="board-tile-title"><span>{board.name}</span>{board.example && <Badge data-status-badge="neutral" variant="secondary">Example</Badge>}</span>
                  <span className="board-tile-meta">{board.listCount} {board.listCount === 1 ? "list" : "lists"} · {board.cardCount} {board.cardCount === 1 ? "card" : "cards"}</span>
                </Link>
              </Card>
            ))}
          </div> : <div data-panel=""><Empty data-empty-state="initial"><EmptyHeader>
            <EmptyMedia aria-hidden="true"><Columns3 /></EmptyMedia>
            <EmptyTitle>No boards yet</EmptyTitle>
            <EmptyDescription>Create a board to start planning your content.</EmptyDescription>
          </EmptyHeader></Empty></div>}
        </section>

        {sharedBoards.length > 0 && <section className="shared-boards" aria-labelledby="shared-boards-heading">
          <h2 id="shared-boards-heading">Shared with you</h2>
          <div className="board-grid">{sharedBoards.map((board) => <Card className="board-tile" key={board.id}>
            <div className="board-tile-top"><span className="board-symbol" aria-hidden="true"><Columns3 /></span></div>
            <Link className="board-tile-link" prefetch={false} href={`/boards/${board.id}`}>
              <span className="board-tile-title"><span>{board.name}</span><Badge data-status-badge="neutral" variant="secondary">Reviewer</Badge></span>
              <span className="board-tile-meta">Shared by {board.owner}</span>
            </Link>
          </Card>)}</div>
        </section>}

      <NameWindow open={creating} setOpen={value => { setCreating(value); setError(""); }} title="Create board" description="Boards are private until you share them with a reviewer."
        action="Create board" pending="Creating…" placeholder="Product launch" value={newName} setValue={value => { setNewName(value); setError(""); }} busy={busy} error={error} submit={createBoard} />
      <NameWindow open={editingId !== null} setOpen={value => { if (!value) setEditingId(null); setError(""); }} title="Rename board"
        action="Save name" pending="Saving…" value={editingName} setValue={value => { setEditingName(value); setError(""); }} busy={busy} error={error} submit={event => renameBoard(event, editingId!)} />
      <ConfirmDelete onRestoreFocus={() => { (deleteFocusRef.current?.isConnected ? deleteFocusRef.current : document.querySelector<HTMLElement>("[data-heading-actions] button"))?.focus(); }} open={Boolean(deleteTarget)} title={`Delete “${deleteTarget?.name ?? "board"}”?`} description={`This permanently deletes ${deleteTarget?.listCount ?? 0} lists, ${deleteTarget?.cardCount ?? 0} active cards and ${deleteTarget?.archivedCount ?? 0} archived cards. This cannot be undone.`} busy={busy} error={error} onCancel={() => setDeleteTarget(null)} onConfirm={() => { if (deleteTarget) void deleteBoard(deleteTarget); }} />
    </CalendarShell>
  );
}

function NameWindow({ open, setOpen, title, description, action, pending, placeholder, value, setValue, busy, error, submit }: {
  open: boolean; setOpen: (open: boolean) => void; title: string; description?: string; action: string; pending: string; placeholder?: string;
  value: string; setValue: (value: string) => void; busy: boolean; error: string; submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogContent className={modalClass} {...(description ? {} : { "aria-describedby": undefined })}>
      <ModalHead title={title} description={description} />
      <form method="post" className={drawerForm} onSubmit={event => void submit(event)}>
        <DrawerBody><div className="grid gap-2">
          <Label htmlFor="board-name">Board name</Label>
          <Input id="board-name" value={value} onChange={event => setValue(event.target.value)} placeholder={placeholder} maxLength={120} required disabled={busy} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div></DrawerBody>
        <DrawerFooter>
          <DialogClose asChild><Button type="button" variant="outline" disabled={busy}>Cancel</Button></DialogClose>
          <Button type="submit" disabled={busy}>{busy ? pending : action}</Button>
        </DrawerFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
