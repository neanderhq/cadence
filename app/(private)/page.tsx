import sample from "../../.neander/sample-data.json";
import { user } from "../../server/auth-schema";
import { count, eq, inArray } from "drizzle-orm";
import { requireSession } from "./require-session";
import { SessionValidationRetry } from "./session-validation-retry";
import { DashboardClient, type DashboardBoard } from "./dashboard-client";
import { getDb } from "../../server/db";
import { boardReviewers, boards, cards, lists, workspaces } from "../../server/schema";

export default async function HomePage() {
  const session = await requireSession();
  if (!session) return <SessionValidationRetry />;

  const ownedBoards = await getDb().select().from(boards).where(eq(boards.ownerId, session.user.id))
    .orderBy(boards.position, boards.id);
  const boardIds = ownedBoards.map((board) => board.id);
  let listCounts: { boardId: string; count: number }[] = [];
  let cardCounts: { archived: boolean; boardId: string; count: number }[] = [];
  if (boardIds.length) {
    listCounts = await getDb().select({ boardId: lists.boardId, count: count() }).from(lists)
      .where(inArray(lists.boardId, boardIds)).groupBy(lists.boardId);
    cardCounts = await getDb().select({ archived: cards.archived, boardId: lists.boardId, count: count() }).from(cards)
      .innerJoin(lists, eq(cards.listId, lists.id)).where(inArray(lists.boardId, boardIds)).groupBy(lists.boardId, cards.archived);
  }
  const countByBoard = (rows: { boardId: string; count: number }[]) => new Map(rows.map((row) => [row.boardId, row.count]));
  const listsByBoard = countByBoard(listCounts);
  const cardsByBoard = countByBoard(cardCounts.filter(row => !row.archived));
  const archivedByBoard = countByBoard(cardCounts.filter(row => row.archived));
  // Older boards have no seed flag. Require the original content, not just a matching name.
  const candidate = ownedBoards.find(board => board.position === 0 && board.name === "Marketing Content Calendar");
  const titles = candidate ? await getDb().select({ title: cards.title }).from(cards)
    .innerJoin(lists, eq(cards.listId, lists.id)).where(eq(lists.boardId, candidate.id))
    .limit(sample.cards.length + 1) : [];
  const exampleId = titles.length === sample.cards.length && sample.cards.every(card => titles.some(row => row.title === card.title))
    ? candidate?.id : undefined;
  const dashboardBoards: DashboardBoard[] = ownedBoards.map((board) => ({
    id: board.id, example: board.id === exampleId,
    name: board.name,
    listCount: listsByBoard.get(board.id) ?? 0,
    archivedCount: archivedByBoard.get(board.id) ?? 0,
    cardCount: cardsByBoard.get(board.id) ?? 0,
  }));

  const sharedBoards = await getDb().select({ id: boards.id, name: boards.name, owner: user.name }).from(boardReviewers)
    .innerJoin(boards, eq(boardReviewers.boardId, boards.id))
    .innerJoin(user, eq(user.id, boards.ownerId))
    .where(eq(boardReviewers.reviewerId, session.user.id)).orderBy(boards.name, boards.id);
  const [workspace] = await getDb().select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.ownerId, session.user.id));
  return <DashboardClient initialWorkspaceName={workspace?.name ?? null} initialBoards={dashboardBoards} userName={session.user.name} userEmail={session.user.email} reviewerId={session.user.id} sharedBoards={sharedBoards} />;
}
