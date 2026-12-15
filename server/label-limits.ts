import { and, asc, eq, gt } from "drizzle-orm";
import { ApiError, notFound } from "./api";
import type { getDb, ReadDatabase } from "./db";
import { cardLabels, cards, labels } from "./schema";

export const boardLabelLimit = 500;
export const cardLabelLimit = 20;

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function checkCardLabelCapacity(transaction: Transaction, cardId: string, labelId?: string) {
  const [card] = await transaction.select({ id: cards.id }).from(cards)
    .where(eq(cards.id, cardId)).for("no key update");
  if (!card) notFound();

  if (labelId) {
    const [existing] = await transaction.select({ labelId: cardLabels.labelId }).from(cardLabels)
      .where(and(eq(cardLabels.cardId, cardId), eq(cardLabels.labelId, labelId)));
    if (existing) return;
  }

  const assigned = await transaction.select({ id: cardLabels.labelId }).from(cardLabels)
    .where(eq(cardLabels.cardId, cardId)).limit(cardLabelLimit);
  if (assigned.length === cardLabelLimit) {
    throw new ApiError(409, `You can assign up to ${cardLabelLimit} labels per card.`);
  }
}

export function readCardLabels(db: ReadDatabase, cardId: string | typeof cards.id, boardId: string, limit = cardLabelLimit, after?: string) {
  return db.select({ id: labels.id, boardId: labels.boardId, name: labels.name, color: labels.color })
    .from(cardLabels).innerJoin(labels, eq(cardLabels.labelId, labels.id))
    .where(and(eq(cardLabels.cardId, cardId), eq(labels.boardId, boardId), after ? gt(cardLabels.labelId, after) : undefined))
    .orderBy(asc(cardLabels.labelId)).limit(limit);
}

export function labelPage<T extends { id: string }>(rows: T[], limit: number) {
  return { labels: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].id : null };
}
