import { and, asc, eq, or } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { BoardClient, type BoardView, type BoardColumnView, type ArchivedCardView } from "../../board-client";
import { ReviewerBoard } from "../../reviewer-board";
import { boardReviewer } from "../../../../server/reviewer-access";
import { loadBoardCardPage } from "../../../../server/board-card-page";
import { getAuth } from "../../../../server/auth";
import { getDb } from "../../../../server/db";
import { boardReviewers, boards, lists } from "../../../../server/schema";

type Context = {
  params: Promise<{ boardId: string }>;
  searchParams: Promise<{ page?: string | string[]; view?: string | string[] }>;
};

export default async function BoardPage({ params, searchParams }: Context) {
  const { boardId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(boardId)) notFound();
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/login");

  const [board] = await getDb().select({ id: boards.id, name: boards.name, ownerId: boards.ownerId }).from(boards)
    .leftJoin(boardReviewers, and(eq(boardReviewers.boardId, boards.id), eq(boardReviewers.reviewerId, session.user.id)))
    .where(and(eq(boards.id, boardId), or(eq(boards.ownerId, session.user.id), eq(boardReviewers.reviewerId, session.user.id)))).limit(1);
  if (!board) notFound();

  const isOwner = board.ownerId === session.user.id;
  const boardLists = await getDb().select().from(lists).where(eq(lists.boardId, board.id))
    .orderBy(asc(lists.position), asc(lists.id));
  const { page: rawPage, view } = await searchParams;
  const parsedPage = typeof rawPage === "string" && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const { page, pageCount, cards } = await loadBoardCardPage(getDb(), board.id, isOwner, requestedPage);
  const columns: BoardColumnView[] = boardLists.map((list) => ({
    id: list.id,
    name: list.name,
    position: list.position,
    cards: [],
  }));
  const columnsById = new Map(columns.map((column) => [column.id, column]));
  const archivedCards: ArchivedCardView[] = [];
  for (const card of cards) {
    const column = columnsById.get(card.listId);
    if (card.archived) {
      archivedCards.push({
        ...card.view,
        listId: card.listId,
        listName: column?.name ?? "Deleted list",
        archivedAt: card.archivedAt?.toISOString() ?? null,
      });
    } else if (column) {
      if (column.cards.length === 0) column.cardOffset = card.listIndex;
      column.cards.push(card.view);
    }
  }

  const boardView: BoardView = { id: board.id, name: board.name, columns };
  const pagination = { page, pageCount };
  if (!isOwner) return <ReviewerBoard key={page} board={boardView} pagination={pagination} />;

  const initialView = view === "archive" || view === "calendar" ? view : "board";
  return <BoardClient key={`${page}:${initialView}`} initialBoard={boardView} initialArchivedCards={archivedCards}
    initialReviewer={await boardReviewer(board.id)} initialView={initialView} pagination={pagination} />;
}
