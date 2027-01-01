import { and, eq, or } from "drizzle-orm";
import { requireSession } from "../../require-session";
import { SessionValidationRetry } from "../../session-validation-retry";
import { notFound } from "next/navigation";
import { BoardClient } from "../../board-client";
import { labelQueryLengthLimit } from "../../../../lib/board-filters";
import { ReviewerBoard } from "../../reviewer-board";
import { boardReviewer } from "../../../../server/reviewer-access";
import { labelsPerPage, loadBoardPageData, type CardPageFilter } from "../../../../server/board-card-page";
import { withReadSnapshot, type ReadDatabase } from "../../../../server/db";
import { boardReviewers, boards, workspaces } from "../../../../server/schema";

type Context = {
  params: Promise<{ boardId: string }>;
  searchParams: Promise<{ page?: string | string[]; view?: string | string[]; month?: string | string[]; labels?: string | string[]; due?: string | string[]; labelPage?: string | string[] }>;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function BoardPage({ params, searchParams }: Context) {
  const { boardId } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.set(key, value);
  }
  const session = await requireSession(`/boards/${boardId}?${query}`);
  if (!session) return <SessionValidationRetry />;
  if (!uuid.test(boardId)) notFound();

  const { page: rawPage, view, month, labels: labelQuery, due: dueQuery, labelPage: rawLabelPage } = await searchParams;
  const parsedPage = typeof rawPage === "string" && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const initialView = view === "archive" || view === "calendar" ? view : "board";
  const calendarMonth = initialView === "calendar"
    ? (typeof month === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ? month : new Date().toISOString().slice(0, 7))
    : undefined;
  const labelIds = initialView === "board" && typeof labelQuery === "string"
    ? labelQuery.slice(0, labelQueryLengthLimit).split(",").filter(id => uuid.test(id)) : [];
  const candidateLabelPage = typeof rawLabelPage === "string" && /^\d+$/.test(rawLabelPage) ? Number(rawLabelPage) : 1;
  const labelPage = candidateLabelPage > 0 && candidateLabelPage <= Math.floor(2_147_483_647 / labelsPerPage) ? candidateLabelPage : 1;
  const due = initialView === "board" && (dueQuery === "overdue" || dueQuery === "week" || dueQuery === "no-date") ? dueQuery : undefined;
  const criteria: CardPageFilter = { month: calendarMonth, labelIds, due };
  const page = await withReadSnapshot((db) => readBoard(db, boardId, session.user.id, session.user.name, session.user.email, requestedPage, initialView, criteria, labelPage));
  return page ?? notFound();
}

async function readBoard(db: ReadDatabase, boardId: string, userId: string, userName: string, userEmail: string, requestedPage: number,
  initialView: "board" | "calendar" | "archive", criteria: CardPageFilter, labelPage: number) {
  const [board] = await db.select({ id: boards.id, name: boards.name, ownerId: boards.ownerId }).from(boards)
    .leftJoin(boardReviewers, and(eq(boardReviewers.boardId, boards.id), eq(boardReviewers.reviewerId, userId)))
    .where(and(eq(boards.id, boardId), or(eq(boards.ownerId, userId), eq(boardReviewers.reviewerId, userId)))).limit(1);
  if (!board) return null;

  const isOwner = board.ownerId === userId;
  const data = await loadBoardPageData(db, board.id, isOwner, requestedPage, criteria, labelPage, initialView === "archive");
  const boardView = { id: board.id, name: board.name, columns: data.columns };
  const [workspace] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.ownerId, userId));
  if (!isOwner) return <ReviewerBoard workspaceName={workspace?.name} viewerId={userId} userName={userName} userEmail={userEmail} key={data.pagination.page} board={boardView} pagination={data.pagination} />;

  const { month, labelIds, due } = data.pagination;
  return <BoardClient viewerId={userId} workspaceName={workspace?.name} userName={userName} userEmail={userEmail} key={JSON.stringify([board.id, initialView, requestedPage, month, labelIds, due])} initialBoard={boardView} initialArchivedCards={data.archivedCards}
    initialArchivedCount={data.archivedCount} initialLabels={data.labels} labelPagination={data.labelPagination}
    initialReviewer={await boardReviewer(board.id, db)} initialView={initialView} pagination={data.pagination} />;
}
