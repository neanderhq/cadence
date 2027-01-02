"use client";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Clock3, LayoutList } from "lucide-react";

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

  return <CalendarShell page={board.name} workspaceName={workspaceName} userId={viewerId} userName={userName} userEmail={userEmail}>
    <div className="board-page">
    <PageHeader title={board.name} status={<Badge data-status-badge="neutral" variant="secondary">Reviewer</Badge>} metadata="You can read active cards and leave comments." />
    <section className="board-scroll" aria-label={`${board.name} lists`}>
      {board.columns.length ? <div className="list-track">{board.columns.map((column) => <section className="list-column" key={column.id}>
        <header className="list-header"><h2>{column.name}</h2><span className="list-count">{column.cards.length}</span></header>
        <div className="card-stack">{column.cards.map((card) => <Card className="task-card" key={card.id}>
          <button type="button" className="task-card-open task-card-open-button" onClick={(event) => { triggerRef.current = event.currentTarget; setActiveCardId(card.id); }}>
            <span className="task-card-title">{card.title}</span>
            {card.dueDate && <span className="card-meta"><span className="due-badge"><Clock3 aria-hidden="true" />{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(card.dueDate))}</span></span>}
          </button>
        </Card>)}
        {!column.cards.length && <span className="empty-drop-hint">{pagination && pagination.pageCount > 1 ? "No active cards on this page" : "No active cards"}</span>}</div>
      </section>)}</div> : <div data-panel=""><Empty data-empty-state="initial"><EmptyHeader>
        <EmptyMedia aria-hidden="true"><LayoutList /></EmptyMedia>
        <EmptyTitle>No lists to review yet</EmptyTitle>
        <EmptyDescription>Cards appear here once the owner of this board adds them.</EmptyDescription>
      </EmptyHeader></Empty></div>}
    </section>
    {pagination && <BoardPagination {...pagination} />}
    {activeCardId && <CardDetail viewerId={viewerId} key={activeCardId} cardId={activeCardId} boardId={board.id} viewerName={userName} columns={board.columns} reviewOnly onClose={closeCard} onRestoreFocus={() => triggerRef.current?.focus()} />}
  </div></CalendarShell>;
}
