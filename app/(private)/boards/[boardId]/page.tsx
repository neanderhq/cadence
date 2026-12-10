import { and, asc, eq, or } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { BoardClient, type BoardView, type BoardColumnView, type ArchivedCardView } from "../../board-client";
import { ReviewerBoard } from "../../reviewer-board";
import { boardReviewer } from "../../../../server/reviewer-access";
import { loadBoardCardPage } from "../../../../server/board-card-page";
import { getAuth } from "../../../../server/auth";
import { withReadSnapshot, type ReadDatabase } from "../../../../server/db";
import { boardReviewers, boards, lists } from "../../../../server/schema";

type Context = {
  params: Promise<{ boardId: string }>;
  searchParams: Promise<{ page?: string | string[]; view?: string | string[]; q?: string | string[]; month?: string | string[] }>;
};

export default async function BoardPage({ params, searchParams }: Context) {
  const { boardId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(boardId)) notFound();
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/login");

  const { page: rawPage, view, q, month } = await searchParams;
  const parsedPage = typeof rawPage === "string" && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const initialView = view === "archive" || view === "calendar" ? view : "board";
  const query = initialView === "board" && typeof q === "string" ? q.trim().slice(0, 200) : undefined;
  const calendarMonth = initialView === "calendar"
    ? (typeof month === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ? month : new Date().toISOString().slice(0, 7))
    : undefined;
  const page = await withReadSnapshot((db) => readBoard(db, boardId, session.user.id, requestedPage, initialView, query, calendarMonth));
  return page ?? notFound();
}

async function readBoard(db: ReadDatabase, boardId: string, userId: string, requestedPage: number,
  initialView: "board" | "calendar" | "archive", query?: string, month?: string) {
  const [board] = await db.select({ id: boards.id, name: boards.name, ownerId: boards.ownerId }).from(boards)
    .leftJoin(boardReviewers, and(eq(boardReviewers.boardId, boards.id), eq(boardReviewers.reviewerId, userId)))
    .where(and(eq(boards.id, boardId), or(eq(boards.ownerId, userId), eq(boardReviewers.reviewerId, userId)))).limit(1);
  if (!board) return null;

  const isOwner = board.ownerId === userId;
  const boardLists = await db.select().from(lists).where(eq(lists.boardId, board.id))
    .orderBy(asc(lists.position), asc(lists.id));
  const display = isOwner ? { query, month } : {};
  const { page, pageCount, cards } = await loadBoardCardPage(db, board.id, isOwner, requestedPage, display);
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
  const pagination = { page, pageCount, ...display };
  if (!isOwner) return <ReviewerBoard key={page} board={boardView} pagination={pagination} />;

  const revision = pageCount > 1 || query || month ? cards.map((card) => [card.view.id, card.listId, card.listIndex, card.archived]) : [];
  return <BoardClient key={JSON.stringify([page, initialView, query, month, revision])} initialBoard={boardView} initialArchivedCards={archivedCards}
    initialReviewer={await boardReviewer(board.id, db)} initialView={initialView} pagination={pagination} />;
}
