import { and, eq, or, sql } from "drizzle-orm";
import { ApiError, notFound, pathId } from "./api";
import { getDb, withReadSnapshot, type ReadDatabase } from "./db";
import { boardReviewers, boards, cards, lists, user } from "./schema";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function boardReviewer(boardId: string, db: ReadDatabase = getDb()) {
  const [reviewer] = await db.select({ id: user.id, name: user.name }).from(boardReviewers)
    .innerJoin(user, eq(user.id, boardReviewers.reviewerId)).where(eq(boardReviewers.boardId, boardId));
  return reviewer ?? null;
}

async function lockOwnedBoard(transaction: Transaction, ownerId: string, rawBoardId: string) {
  const [board] = await transaction.select({ id: boards.id }).from(boards)
    .where(and(eq(boards.id, pathId(rawBoardId)), eq(boards.ownerId, ownerId))).for("no key update");
  if (!board) notFound();
  return board.id;
}

export function grantBoardReviewer(ownerId: string, rawBoardId: string, email: string) {
  return getDb().transaction(async (transaction) => {
    const boardId = await lockOwnedBoard(transaction, ownerId, rawBoardId);
    const [reviewer] = await transaction.select({ id: user.id, name: user.name }).from(user)
      .where(and(sql`lower(${user.email}) = lower(${email})`, eq(user.emailVerified, true))).for("key share");
    if (reviewer?.id === ownerId) throw new ApiError(400, "You own this board, so you already have access.");
    const [current] = await transaction.select({ id: boardReviewers.reviewerId }).from(boardReviewers)
      .where(eq(boardReviewers.boardId, boardId));
    if (current && current.id !== reviewer?.id) throw new ApiError(409, "Revoke the current reviewer before adding another.");
    if (!reviewer) throw new ApiError(400, "No account uses this email yet. Ask your reviewer to create one, then try again.");
    if (!current) await transaction.insert(boardReviewers).values({ boardId, reviewerId: reviewer.id });
    return { reviewer, created: !current };
  });
}

export function revokeBoardReviewer(ownerId: string, rawBoardId: string, reviewerId: string) {
  return getDb().transaction(async (transaction) => {
    const boardId = await lockOwnedBoard(transaction, ownerId, rawBoardId);
    const [current] = await transaction.select({ id: boardReviewers.reviewerId }).from(boardReviewers)
      .where(eq(boardReviewers.boardId, boardId));
    if (!current) return;
    if (current.id !== reviewerId) throw new ApiError(409, "Reviewer access changed. Reload the board before revoking access.");
    await transaction.delete(boardReviewers).where(and(eq(boardReviewers.boardId, boardId), eq(boardReviewers.reviewerId, reviewerId)));
  });
}

export async function readableCard(userId: string, rawCardId: string, db: ReadDatabase = getDb()) {
  return selectReadableCard(userId, pathId(rawCardId), db);
}

async function selectReadableCard(userId: string, id: string, db: ReadDatabase) {
  const [result] = await db.select({ card: cards, boardId: boards.id, ownerId: boards.ownerId }).from(cards)
    .innerJoin(lists, eq(lists.id, cards.listId)).innerJoin(boards, eq(boards.id, lists.boardId))
    .leftJoin(boardReviewers, and(eq(boardReviewers.boardId, boards.id), eq(boardReviewers.reviewerId, userId)))
    .where(and(eq(cards.id, id), or(eq(boards.ownerId, userId), and(eq(boardReviewers.reviewerId, userId), eq(cards.archived, false)))));
  if (!result) notFound();
  return { card: result.card, boardId: result.boardId, isOwner: result.ownerId === userId };
}

export function withReadableCard<T>(
  userId: string,
  rawCardId: string,
  read: (db: ReadDatabase, access: Awaited<ReturnType<typeof readableCard>>) => Promise<T>,
) {
  const cardId = pathId(rawCardId);
  return withReadSnapshot(async (db) => read(db, await selectReadableCard(userId, cardId, db)));
}

export async function lockReadableCard(userId: string, cardId: string, transaction: Transaction) {
  const result = await readableCard(userId, cardId, transaction);
  if (!result.isOwner) {
    // A comment commits before a concurrent revoke or archive, or it uses the new access state.
    const [grant] = await transaction.select({ id: boardReviewers.boardId }).from(boardReviewers)
      .where(and(eq(boardReviewers.boardId, result.boardId), eq(boardReviewers.reviewerId, userId))).for("share");
    if (!grant) notFound();
    const [active] = await transaction.select({ id: cards.id }).from(cards)
      .innerJoin(lists, eq(lists.id, cards.listId))
      .where(and(eq(cards.id, result.card.id), eq(cards.archived, false), eq(lists.boardId, result.boardId))).for("share", { of: cards });
    if (!active) notFound();
  }
  return result;
}
