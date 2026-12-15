import { and, asc, count, eq, exists, getTableColumns, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { ArchivedCardView, BoardColumnView } from "../app/(private)/board-client";
import type { ReadDatabase } from "./db";
import { cardLabels, cards, checklistItems, comments, labels, lists } from "./schema";

const PAGE_SIZE = 100;
import { labelsPerPage } from "../lib/board-filters";
export { labelsPerPage };

export type CardPageFilter = { query?: string; month?: string; labelIds?: string[]; due?: "overdue" | "week" | "no-date" };

export async function loadBoardPageData(db: ReadDatabase, boardId: string, isOwner: boolean, requestedPage: number,
  criteria: CardPageFilter, labelPage: number, archiveView = false) {
  const boardLists = await db.select().from(lists).where(eq(lists.boardId, boardId))
    .orderBy(asc(lists.position), asc(lists.id));
  const labelFields = { id: labels.id, name: labels.name, color: labels.color };
  const boardLabels = isOwner ? await db.select(labelFields).from(labels).where(eq(labels.boardId, boardId))
    .orderBy(asc(labels.name), asc(labels.id)).limit(labelsPerPage + 1).offset((labelPage - 1) * labelsPerPage) : [];
  const selectedLabels = isOwner && criteria.labelIds?.length ? await db.select(labelFields).from(labels)
    .where(and(eq(labels.boardId, boardId), inArray(labels.id, criteria.labelIds))).orderBy(asc(labels.name), asc(labels.id)) : [];
  const visibleLabels = [...new Map([...boardLabels.slice(0, labelsPerPage), ...selectedLabels].map(label => [label.id, label])).values()];
  const display: CardPageFilter = isOwner ? { ...criteria, labelIds: selectedLabels.map(label => label.id) } : {};
  const archivedOnly = isOwner && archiveView;
  const { page, pageCount, total, cards:pageCards } = await loadBoardCardPage(db, boardId, requestedPage, display, archivedOnly);
  const archiveRows = isOwner && !archivedOnly ? await db.select({listId: cards.listId, total:count()}).from(cards)
    .innerJoin(lists,eq(lists.id,cards.listId)).where(and(eq(lists.boardId,boardId),eq(cards.archived,true))).groupBy(cards.listId) : [];
  const archivedByList = new Map(archiveRows.map(row => [row.listId, row.total]));
  const archivedCount = archivedOnly ? total : archiveRows.reduce((sum, row) => sum + row.total, 0);
  const filtered = Boolean(display.query || display.month || display.labelIds?.length || display.due);
  const serverOrdering = isOwner && !archivedOnly && (pageCount>1 || filtered);
  const activeTotals = serverOrdering ? await db.select({ listId:cards.listId, total:count() }).from(cards)
    .innerJoin(lists,eq(lists.id,cards.listId)).where(and(eq(lists.boardId,boardId),eq(cards.archived,false)))
    .groupBy(cards.listId) : [];
  const absolutePositions = serverOrdering && filtered && pageCards.length ? await db.select({
    id:cards.id,
    index:sql<number>`(SELECT count(*) FROM cards earlier
      WHERE earlier.list_id="cards"."list_id" AND NOT earlier.archived
        AND (earlier.position,earlier.id)<("cards"."position","cards"."id"))`.mapWith(Number),
  }).from(cards).where(inArray(cards.id,pageCards.map(card=>card.view.id))) : [];
  const absoluteById=new Map(absolutePositions.map(({id,index})=>[id,index]));
  const totalsByList=new Map(activeTotals.map(row=>[row.listId,row.total]));
  const columns: BoardColumnView[] = boardLists.map((list) => ({
    id: list.id, name: list.name, position: list.position, cards: [],
    archivedCount: archivedByList.get(list.id) ?? 0,
    activeCount: serverOrdering ? totalsByList.get(list.id)??0 : undefined,
  }));
  const columnsById = new Map(columns.map((column) => [column.id, column]));
  const archivedCards: ArchivedCardView[] = [];
  for (const card of pageCards) {
    const column = columnsById.get(card.listId);
    if (card.archived) {
      archivedCards.push({
        ...card.view,
        listId: card.listId,
        listName: column?.name ?? "Deleted list",
        archivedAt: card.archivedAt?.toISOString() ?? null,
      });
    } else if (column) {
      const listIndex=absoluteById.get(card.view.id)??card.listIndex;
      if (column.cards.length === 0) column.cardOffset = listIndex;
      column.cards.push(serverOrdering ? {...card.view,listIndex} : card.view);
    }
  }
  return {
    columns, archivedCards, archivedCount, labels: visibleLabels,
    labelPagination: { page: labelPage, hasNext: boardLabels.length > labelsPerPage },
    pagination: { page, pageCount, pageSize: PAGE_SIZE, total, ...display },
  };
}

export type BoardPageData = Awaited<ReturnType<typeof loadBoardPageData>>;

export async function loadBoardCardPage(db: ReadDatabase, boardId: string, requestedPage: number,
  filter: CardPageFilter = {}, archivedOnly = false) {
  const { query, month, labelIds, due } = filter;
  const firstDay = month ? new Date(month + "-01T00:00:00.000Z") : undefined;
  const nextMonth = firstDay ? new Date(firstDay) : undefined;
  if (nextMonth) nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const endOfWeek = new Date(today);
  endOfWeek.setUTCDate(endOfWeek.getUTCDate() + 7);
  const onBoard = and(
    eq(lists.boardId, boardId),
    eq(cards.archived, archivedOnly),
    query ? sql`strpos(lower(concat_ws(' ', ${cards.title}, ${cards.description})), lower(${query})) > 0` : undefined,
    firstDay ? gte(cards.dueDate, firstDay) : undefined,
    nextMonth ? lt(cards.dueDate, nextMonth) : undefined,
    labelIds?.length ? exists(db.select({ id: cardLabels.cardId }).from(cardLabels)
      .where(and(eq(cardLabels.cardId, cards.id), inArray(cardLabels.labelId, labelIds)))) : undefined,
    due === "overdue" ? lt(cards.dueDate, today) : undefined,
    due === "week" ? and(gte(cards.dueDate, today), lt(cards.dueDate, endOfWeek)) : undefined,
    due === "no-date" ? isNull(cards.dueDate) : undefined,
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
  if (!rows.length) return { page, pageCount, total, cards: [] };

  const ids = rows.map((card) => card.id);
  const preview = db.select({ id: labels.id, name: labels.name, color: labels.color })
    .from(cardLabels).innerJoin(labels, eq(cardLabels.labelId, labels.id))
    .where(and(eq(cardLabels.cardId, cards.id), eq(labels.boardId, boardId)))
    .orderBy(asc(cardLabels.labelId)).limit(labelsPerPage).as("preview");
  const [labelRows, checklistRows, commentRows] = await Promise.all([
    db.select({ cardId: cards.id, id: preview.id, name: preview.name, color: preview.color })
      .from(cards).innerJoinLateral(preview, sql`true`).where(inArray(cards.id, ids))
      .orderBy(asc(preview.id)),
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
    total,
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
