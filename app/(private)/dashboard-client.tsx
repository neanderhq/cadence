"use client";

import { CadenceLogo } from "@/components/cadence-logo";

import { Label } from "@/components/ui/label";

import { WorkspaceSetup } from "./workspace-setup";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { SignOutButton } from "../sign-out-button";
import { apiRequest } from "./client-api";
import { Badge } from "@/components/ui/badge";
import { ConfirmDelete } from "@/components/ui/confirm-delete";
import { LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react";

export type DashboardBoard = { id: string; name: string; listCount: number; cardCount: number };
type Props = { initialWorkspaceName: string | null; initialBoards: DashboardBoard[]; userName: string; reviewerId: string; sharedBoards: { id: string; name: string }[] };

export function DashboardClient({ initialWorkspaceName, initialBoards, userName, reviewerId, sharedBoards }: Props) {
  const deleteFocusRef = useRef<HTMLButtonElement | null>(null);
  const [workspaceName, setWorkspaceName] = useState(initialWorkspaceName);
  const [boards, setBoards] = useState(initialBoards);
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
      <div className="app-shell">
        <header className="topbar">
          <Link href="/" className="brand"><CadenceLogo /><span>Cadence</span></Link>
          <div className="topbar-actions"><span className="private-pill"><LockKeyhole className="size-4" aria-hidden="true" /> Private workspace</span><SignOutButton /></div>
        </header>

        <section className="dashboard-intro">
          <div>
            <p className="eyebrow">Your workspace</p>
            <h1 id="workspace-heading" tabIndex={-1}>{workspaceName ?? `Good to see you, ${userName.split(" ")[0]}.`}</h1>
            <p>Keep every campaign moving, from the first spark to publish day.</p>
          </div>
          <div className="intro-note"><LockKeyhole aria-hidden="true" size={18} /><span>Your boards are private by default.</span></div>
        </section>

        {error && <p className="app-error" role="alert">{error}</p>}

        {!workspaceName && !sharedBoards.length && <WorkspaceSetup onSaved={setWorkspaceName} />}

        {sharedBoards.length > 0 && <section className="workspace-section shared-boards" aria-labelledby="shared-boards-heading">
          <div className="section-heading"><div><h2 id="shared-boards-heading">Shared with you</h2><p>Open a board to review active cards and leave comments.</p></div></div>
          <ul>{sharedBoards.map((board) => <li key={board.id}><Link prefetch={false} href={`/boards/${board.id}`}>{board.name}</Link><span className="reviewer-badge">Reviewer</span></li>)}</ul>
        </section>}

        <section className="workspace-section" aria-labelledby="boards-heading">
          <div className="section-heading">
            <div><h2 id="boards-heading" tabIndex={-1}>Your boards</h2><p>A clear view of what your team is creating.</p></div>
            <Badge variant="secondary" className="board-total shrink-0 whitespace-nowrap">{boards.length} {boards.length === 1 ? "board" : "boards"}</Badge>
          </div>
          <div className="board-grid">
            {boards.map((board) => (
              <Card className="board-tile gap-0 py-0" key={board.id}>
                <div className="board-tile-art" aria-hidden="true"><span /><span /><span /></div>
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
                        <span className="board-tile-title">{board.name}</span>
                        <span className="board-tile-meta">{board.listCount} lists <span>·</span> {board.cardCount} cards</span>
                      </Link>
                      <div className="board-tile-actions">
                        <Button variant="ghost" type="button" className="button-quiet" onClick={() => { setEditingId(board.id); setEditingName(board.name); setError(""); }}><Pencil aria-hidden="true" />Rename</Button>
                        <Button variant="ghost" type="button" className="button-quiet danger-text text-destructive hover:text-destructive" disabled={busy} onClick={(event) => { deleteFocusRef.current = event.currentTarget; setError(""); setDeleteTarget(board); }}><Trash2 aria-hidden="true" />Delete</Button>
                      </div>
                    </>
                  )}
                </div>
              </Card>
            ))}

            <Card className="create-board-tile gap-0">
              <div className="create-board-icon" aria-hidden="true"><Plus size={18} /></div>
              <h3>Create a board</h3>
              <p>Start a new space for a campaign or content series.</p>
              <form onSubmit={(event) => void createBoard(event)}>
                <Label className="visually-hidden" htmlFor="new-board-name">Board name</Label>
                <Input id="new-board-name" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="e.g. Product launch" maxLength={120} required />
                <Button variant="default" type="submit" disabled={busy}>{busy ? "Creating…" : "Create board"}</Button>
              </form>
            </Card>
          </div>
          {boards.length === 0 && <p className="empty-workspace">No boards yet. Create one to start planning.</p>}
        </section>
        <Collapsible className="workspace-reviewer-id">
          <CollapsibleTrigger asChild><Button variant="ghost" type="button">Your reviewer ID<ChevronDown aria-hidden="true" /></Button></CollapsibleTrigger><CollapsibleContent className="mt-2 space-y-2">
          <p>Share this ID with a board owner who wants to give you reviewer access.</p>
          <Input aria-label="Your reviewer ID" value={reviewerId} readOnly onFocus={(event) => event.currentTarget.select()} />
        </CollapsibleContent></Collapsible>
        <footer className="workspace-footer"><span>Small steps make great stories.</span><span>Cadence · Private by design</span></footer>
      </div>
      <ConfirmDelete onRestoreFocus={() => { (deleteFocusRef.current?.isConnected ? deleteFocusRef.current : document.getElementById("boards-heading"))?.focus(); }} open={Boolean(deleteTarget)} title={`Delete “${deleteTarget?.name ?? "board"}”?`} description="This permanently deletes this board and all of its lists and cards. This cannot be undone." busy={busy} error={error} onCancel={() => setDeleteTarget(null)} onConfirm={() => { if (deleteTarget) void deleteBoard(deleteTarget); }} />
    </main>
  );
}
