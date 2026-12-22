"use client";

import { CadenceLogo } from "@/components/cadence-logo";

import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

import Link from "next/link";
import { useRef } from "react";
import { useCardLink } from "./use-card-link";
import { AccountMenu } from "../sign-out-button";
import type { BoardView } from "./board-client";
import { CardDetail } from "./card-detail";
import { BoardPagination, type BoardPaginationState } from "./board-pagination";

export function ReviewerBoard({ workspaceName, viewerId, board, pagination, userName, userEmail }: { workspaceName?: string; viewerId: string; userName?: string; userEmail?: string; board: BoardView; pagination?: BoardPaginationState }) {
  const [activeCardId, setActiveCardId] = useCardLink(board.id);
  const triggerRef = useRef<HTMLButtonElement>(null);

  function closeCard() {
    setActiveCardId(null);
  }

  return <main className="app-main board-page reviewer-board">
    <header className="topbar board-topbar">
      <Link href="/" className="brand"><CadenceLogo /><span>Neander Content Calendar</span></Link>
      <AccountMenu reviewerId={viewerId} workspaceName={workspaceName} userName={userName} userEmail={userEmail} />
    </header>
    <section className="board-heading">
      <div><p className="eyebrow">Shared with you</p><h1>{board.name}</h1><p>You can read active cards and leave comments.</p></div>
      <Badge variant="secondary" className="reviewer-badge">Reviewer</Badge>
    </section>
    <section className="reviewer-lists" aria-label={`${board.name} lists`}>
      {board.columns.map((column) => <section className="reviewer-list" key={column.id}>
        <h2>{column.name}</h2>
        {column.cards.length ? <ul>{column.cards.map((card) => <li key={card.id}><Card className="task-card gap-0 py-3">
          <Button variant="ghost" className="task-card-open block h-auto w-full whitespace-normal rounded-sm px-0 py-1 text-left" type="button" onClick={(event) => { triggerRef.current = event.currentTarget; setActiveCardId(card.id); }}>
            <span className="task-card-title">{card.title}</span>
            {card.dueDate && <span className="due-badge">{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(card.dueDate))}</span>}
          </Button>
        </Card></li>)}</ul> : <p>{pagination && pagination.pageCount > 1 ? "No active cards on this page." : "No active cards."}</p>}
      </section>)}
      {!board.columns.length && <p className="archive-empty">No lists to review yet.</p>}
    </section>
    {pagination && <BoardPagination {...pagination} />}
    <footer className="board-footer"><Button asChild variant="link"><Link href="/"><ArrowLeft aria-hidden="true" />Back to workspace</Link></Button></footer>
    {activeCardId && <CardDetail viewerId={viewerId} key={activeCardId} cardId={activeCardId} boardId={board.id} columns={board.columns} reviewOnly onClose={closeCard} onRestoreFocus={() => triggerRef.current?.focus()} />}
  </main>;
}
