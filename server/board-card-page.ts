import { and, asc, count, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import type { getDb } from "./db";
import { cardLabels, cards, checklistItems, comments, labels, lists } from "./schema";

const PAGE_SIZE = 100;

export async function loadBoardCardPage(db: ReturnType<typeof getDb>, boardId: string, includeArchived: boolean, requestedPage: number) {
  const onBoard = and(eq(lists.boardId, boardId), includeArchived ? undefined : eq(cards.archived, false));
  const [{ total }] = await db.select({ total: count() }).from(cards)
    .innerJoin(lists, eq(cards.listId, lists.id)).where(onBoard);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount);
  const rows = await db.select({
    ...getTableColumns(cards),
    listIndex: sql<number>`row_number() over (
      partition by ${cards.listId}, ${cards.archived} order by ${cards.position}, ${cards.id}
    ) - 1`.mapWith(Number),
  }).from(cards).innerJoin(lists, eq(cards.listId, lists.id)).where(onBoard)
    .orderBy(asc(cards.position), asc(cards.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  if (!rows.length) return { page, pageCount, cards: [] };

  const ids = rows.map((card) => card.id);
  const [labelRows, checklistRows, commentRows] = await Promise.all([
    db.select({ cardId: cardLabels.cardId, id: labels.id, name: labels.name, color: labels.color })
      .from(cardLabels).innerJoin(labels, eq(cardLabels.labelId, labels.id)).where(inArray(cardLabels.cardId, ids)),
    db.select({
      cardId: checklistItems.cardId,
      total: count(),
      done: sql<number>`count(*) filter (where ${checklistItems.done})`.mapWith(Number),
    }).from(checklistItems).where(inArray(checklistItems.cardId, ids)).groupBy(checklistItems.cardId),
    db.select({ cardId: comments.cardId, total: count() })
      .from(comments).where(inArray(comments.cardId, ids)).groupBy(comments.cardId),
  ]);

  const labelsByCard = new Map<string, { id: string; name: string; color: string }[]>();
  for (const { cardId, ...label } of labelRows) {
    const assigned = labelsByCard.get(cardId);
    if (assigned) assigned.push(label);
    else labelsByCard.set(cardId, [label]);
  }
  const checklistsByCard = new Map(checklistRows.map((row) => [row.cardId, row]));
  const commentsByCard = new Map(commentRows.map((row) => [row.cardId, row.total]));
  return {
    page,
    pageCount,
    cards: rows.map(({ id, listId, listIndex, archived, archivedAt, title, description, dueDate }) => ({
      listId, listIndex, archived, archivedAt,
      view: {
        id, title, description,
        dueDate: dueDate?.toISOString() ?? null,
        labels: labelsByCard.get(id) ?? [],
        checklistDone: checklistsByCard.get(id)?.done ?? 0,
        checklistTotal: checklistsByCard.get(id)?.total ?? 0,
        commentCount: commentsByCard.get(id) ?? 0,
      },
    })),
  };
}
