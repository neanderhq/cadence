"use client";



import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

import { PageHeader } from "../house/page-header";
import { useRef } from "react";
import { useCardLink } from "./use-card-link";
import { CalendarShell } from "../sign-out-button";
import type { BoardView } from "./board-client";
import { CardDetail } from "./card-detail";
import { BoardPagination, type BoardPaginationState } from "./board-pagination";

export function ReviewerBoard({ workspaceName, viewerId, board, pagination, userName, userEmail }: { workspaceName?: string; viewerId: string; userName?: string; userEmail?: string; board: BoardView; pagination?: BoardPaginationState }) {
  const [activeCardId, setActiveCardId] = useCardLink(board.id);
  const triggerRef = useRef<HTMLButtonElement>(null);

  function closeCard() {
    setActiveCardId(null);
  }

  return <CalendarShell page={board.name} workspaceName={workspaceName} userName={userName} userEmail={userEmail}>
    <div className="app-main board-page reviewer-board">
    <PageHeader title={board.name} status={<Badge variant="secondary">Reviewer</Badge>} metadata="You can read active cards and leave comments." />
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
    {activeCardId && <CardDetail viewerId={viewerId} key={activeCardId} cardId={activeCardId} boardId={board.id} columns={board.columns} reviewOnly onClose={closeCard} onRestoreFocus={() => triggerRef.current?.focus()} />}
  </div></CalendarShell>;
}
