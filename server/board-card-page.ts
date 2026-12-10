import { and, asc, count, eq, getTableColumns, gte, inArray, lt, sql } from "drizzle-orm";
import type { ReadDatabase } from "./db";
import { cardLabels, cards, checklistItems, comments, labels, lists } from "./schema";

const PAGE_SIZE = 100;

type CardPageFilter = { query?: string; month?: string };

export async function loadBoardCardPage(db: ReadDatabase, boardId: string, includeArchived: boolean, requestedPage: number, filter: CardPageFilter = {}) {
  const { query, month } = filter;
  const firstDay = month ? new Date(month + "-01T00:00:00.000Z") : undefined;
  const nextMonth = firstDay ? new Date(firstDay) : undefined;
  if (nextMonth) nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const onBoard = and(
    eq(lists.boardId, boardId),
    includeArchived && !query && !firstDay ? undefined : eq(cards.archived, false),
    query ? sql`strpos(lower(concat_ws(' ', ${cards.title}, ${cards.description})), lower(${query})) > 0` : undefined,
    firstDay ? gte(cards.dueDate, firstDay) : undefined,
    nextMonth ? lt(cards.dueDate, nextMonth) : undefined,
  );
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
