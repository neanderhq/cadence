"use client";

import { CadenceLogo } from "@/components/cadence-logo";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

import { WorkspaceSetup } from "./workspace-setup";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AccountMenu } from "../sign-out-button";
import { apiRequest } from "./client-api";
import { Badge } from "@/components/ui/badge";
import { ConfirmDelete } from "@/components/ui/confirm-delete";
import { Pencil, Plus, Trash2 } from "lucide-react";

// The random board UUID keeps each cover consistent across visits and renames.
const covers = [
  "linear-gradient(115deg, #ffddb9, #ffabba 50%, #b7a4fa)",
  "linear-gradient(130deg, #b9eada, #7fc8e8 48%, #838ee7)",
  "linear-gradient(120deg, #f4c9eb, #bbaafa 52%, #96dbfb)",
  "linear-gradient(135deg, #fce6a1, #ffbb90 55%, #ed91a5)",
  "linear-gradient(115deg, #b7d7ff, #92ddd9 50%, #daf1b2)",
  "linear-gradient(125deg, #c1b5ff, #f5b8d8 55%, #ffdcaf)",
];

export type DashboardBoard = { id: string; name: string; listCount: number; example?: boolean; archivedCount?: number; cardCount: number };
type Props = { initialWorkspaceName: string | null; initialBoards: DashboardBoard[]; userName: string; userEmail: string; reviewerId: string; sharedBoards: { owner: string; id: string; name: string }[] };

export function DashboardClient({ initialWorkspaceName, initialBoards, userName, userEmail, reviewerId, sharedBoards }: Props) {
  const deleteFocusRef = useRef<HTMLButtonElement | null>(null);
  const [renamingWorkspace, setRenamingWorkspace] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [workspaceName, setWorkspaceName] = useState(initialWorkspaceName);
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
    <main className="app-main workspace-page">
        <header className="topbar">
          <Link href="/" className="brand"><CadenceLogo /><span>Neander Content Calendar</span></Link>
          <div className="topbar-actions"><AccountMenu workspaceName={workspaceName ?? undefined} reviewerId={reviewerId} onRename={workspaceName ? () => setRenamingWorkspace(true) : undefined} userName={userName} userEmail={userEmail} /></div>
        </header>

      <div className="app-shell">
        {workspaceName && renamingWorkspace && <WorkspaceSetup currentName={workspaceName} onCancel={() => setRenamingWorkspace(false)}
          onSaved={name => { setWorkspaceName(name); setRenamingWorkspace(false); }} />}
        {workspaceName && <h1 id="workspace-heading" tabIndex={-1} className="mb-5 break-words text-2xl font-semibold tracking-tight">{workspaceName}</h1>}

        {error && !creating && !deleteTarget && <p className="app-error" role="alert">{error}</p>}

        {sharedBoards.length > 0 && <section className="workspace-section shared-boards" aria-labelledby="shared-boards-heading">
          <div className="section-heading"><div><h2 id="shared-boards-heading">Shared with you</h2><p>Open a board to review active cards and leave comments.</p></div></div>
          <ul>{sharedBoards.map((board) => <li key={board.id}><Link prefetch={false} href={`/boards/${board.id}`}>{board.name}</Link><span className="text-sm text-muted-foreground break-words">Shared by {board.owner}</span><span className="reviewer-badge">Reviewer</span></li>)}</ul>
        </section>}

        <section className="workspace-section" aria-labelledby="boards-heading">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {workspaceName ? <h2 id="boards-heading" tabIndex={-1} className="text-base font-semibold">Your boards</h2> :
                <h1 id="boards-heading" tabIndex={-1} className="text-xl font-semibold tracking-tight sm:text-2xl">Your boards</h1>}
              <Badge variant="secondary" className="board-total shrink-0">{visibleBoards.length}</Badge>
              {example && hidden && <Button variant="ghost" size="sm" onClick={toggleExample}>Show example</Button>}
            </div>
            {!workspaceName && <WorkspaceSetup onSaved={setWorkspaceName} />}
          </div>
          <div className="board-grid">
            {visibleBoards.map((board) => (
              <Card className="board-tile gap-0 py-0 hover:shadow-md" key={board.id}>
                <div className="board-tile-art" style={{ background: covers[parseInt(board.id.slice(-6), 16) % covers.length] }}>
                  {editingId !== board.id && <div className="board-tile-actions">
                    {board.example && <Button variant="ghost" size="sm" className="mr-auto" onClick={toggleExample} title="Hide on this browser">Hide example</Button>}
                    <Button variant="ghost" type="button" size="icon" aria-label={`Rename ${board.name}`} title="Rename" onClick={() => { setEditingId(board.id); setEditingName(board.name); setError(""); }}><Pencil aria-hidden="true" /></Button>
                        <Button variant="ghost" type="button" size="icon" aria-label={`Delete ${board.name}`} title="Delete" className="text-destructive hover:text-destructive" disabled={busy} onClick={(event) => { deleteFocusRef.current = event.currentTarget; setError(""); setDeleteTarget(board); }}><Trash2 aria-hidden="true" /></Button>
                      </div>}
                </div>
                <div className="board-tile-body">
                  {editingId === board.id ? (
                    <form className="rename-board-form" onSubmit={(event) => void renameBoard(event, board.id)}>
                      <Label className="visually-hidden" htmlFor={`rename-${board.id}`}>Board name</Label>
                      <Input id={`rename-${board.id}`} autoFocus maxLength={120} value={editingName} onChange={(event) => setEditingName(event.target.value)} />
                      <div className="inline-actions"><Button variant="default" className="button-small" type="submit" disabled={busy}>Save</Button><Button variant="ghost" className="button-quiet" type="button" onClick={() => setEditingId(null)}>Cancel</Button></div>
                    </form>
                  ) : (
                    <>
                      <Link className="board-tile-link" href={`/boards/${board.id}`}>
                        <span className="board-tile-title">{board.name} {board.example && <Badge variant="secondary">Example</Badge>}</span>
                        <span className="board-tile-meta">{board.listCount} lists <span>·</span> {board.cardCount} cards</span>
                      </Link>
                    </>
                  )}
                </div>
              </Card>
            ))}

            <Dialog open={creating} onOpenChange={(value) => { if (!busy) { setCreating(value); setError(""); } }}>
              <DialogTrigger className="create-board-tile" aria-label="Create a board">
                <span className="create-board-icon"><Plus size={20} aria-hidden="true" /></span>
                <span className="text-base font-semibold">Create a board</span>
                <span className="text-sm text-muted-foreground">Start a new space for a campaign or content series.</span>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create a board</DialogTitle>
                  <DialogDescription>Boards are private until you share them with a reviewer.</DialogDescription>
                </DialogHeader>
                <form className="grid gap-3" onSubmit={createBoard}>
                  <Label htmlFor="new-board-name">Board name</Label>
                  <Input id="new-board-name" value={newName} onChange={(event) => { setNewName(event.target.value); setError(""); }} placeholder="e.g. Product launch" maxLength={120} required disabled={busy} />
                  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                  <Button className="justify-self-end" type="submit" disabled={busy}>{busy ? "Creating…" : "Create board"}</Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
          {visibleBoards.length === 0 && <p className="empty-workspace">No boards yet. Create one to start planning.</p>}
        </section>
        <Collapsible className="workspace-reviewer-id">
          <CollapsibleTrigger asChild><Button variant="ghost" type="button">Your reviewer ID<ChevronDown aria-hidden="true" /></Button></CollapsibleTrigger><CollapsibleContent className="mt-2 space-y-2">
          <p>Give this ID to a board owner so they can invite you to read and comment on their board.</p>
          <div className="grid gap-2 justify-items-start">
          <Input className="w-full" id="my-reviewer-id" aria-label="Your reviewer ID" value={reviewerId} readOnly onFocus={(event) => event.currentTarget.select()} />
        <Button variant="outline" type="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText(reviewerId);
              setCopyStatus("Reviewer ID copied.");
            } catch {
              const field = document.getElementById("my-reviewer-id") as HTMLInputElement | null;
              field?.focus();
              field?.select();
              setCopyStatus("Copy the selected ID manually.");
            }
          }}>Copy reviewer ID</Button>
          </div>
          <span role="status">{copyStatus}</span>
          </CollapsibleContent></Collapsible>
      </div>
      <footer className="workspace-footer"><span>Small steps make great stories.</span><span>Neander Content Calendar · Private by design</span></footer>
      <ConfirmDelete onRestoreFocus={() => { (deleteFocusRef.current?.isConnected ? deleteFocusRef.current : document.getElementById("boards-heading"))?.focus(); }} open={Boolean(deleteTarget)} title={`Delete “${deleteTarget?.name ?? "board"}”?`} description={`This permanently deletes ${deleteTarget?.listCount ?? 0} lists, ${deleteTarget?.cardCount ?? 0} active cards and ${deleteTarget?.archivedCount ?? 0} archived cards. This cannot be undone.`} busy={busy} error={error} onCancel={() => setDeleteTarget(null)} onConfirm={() => { if (deleteTarget) void deleteBoard(deleteTarget); }} />
    </main>
  );
}
