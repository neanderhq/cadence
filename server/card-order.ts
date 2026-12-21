import { and, asc, eq, or, sql } from "drizzle-orm";
import type { CardMoveAnchor } from "@/lib/board-drag";
import { labelsPerPage } from "../lib/board-filters";
import { cardLabelLimit } from "../lib/label-pages";
import { ApiError } from "./api";
import { lockBoard, type BoardTransaction } from "./board-lock";
import { maintainCopyRequests, scrubLegacyCopyRequests } from "./brief-copy-retries";
import { clearedCopyRequestId, copyRequestFingerprint, copyRequestState, usesLegacyCopyRetryFormat } from "./brief-copy-state.mjs";
import { getDb } from "./db";
import { boards, briefCopies, cardLabels, cards, checklistItems, comments, labels, lists } from "./schema";

async function orderedCardIds(transaction: BoardTransaction, listId: string) {
  const rows = await transaction.select({ id: cards.id, archived: cards.archived }).from(cards)
    .where(eq(cards.listId, listId)).orderBy(asc(cards.position), asc(cards.id));
  return {
    active: rows.filter((card) => !card.archived).map((card) => card.id),
    archived: rows.filter((card) => card.archived).map((card) => card.id),
  };
}

async function persistOrder(transaction: BoardTransaction, listId: string, cardIds: string[]) {
  for (const [position, id] of cardIds.entries()) {
    await transaction.update(cards).set({ listId, position }).where(eq(cards.id, id));
  }
}

async function ownedBoardCard(transaction: BoardTransaction, userId: string, cardId: string) {
  const [card] = await transaction.select({ id: cards.id, listId: cards.listId, boardId: lists.boardId, archived: cards.archived })
    .from(cards).innerJoin(lists, eq(cards.listId, lists.id)).innerJoin(boards, eq(lists.boardId, boards.id))
    .where(and(eq(cards.id, cardId), eq(boards.ownerId, userId))).limit(1);
  if (!card) throw new ApiError(404, "Resource not found.");
  return card;
}

function withOwnedBoardCard<T>(
  userId: string,
  cardId: string,
  mutate: (transaction: BoardTransaction, card: Awaited<ReturnType<typeof ownedBoardCard>>) => Promise<T>,
) {
  return getDb().transaction(async (transaction) => {
    const { boardId } = await ownedBoardCard(transaction, userId, cardId);
    await lockBoard(transaction, boardId);
    return mutate(transaction, await ownedBoardCard(transaction, userId, cardId));
  });
}

async function moveCard(
  transaction: BoardTransaction,
  userId: string,
  card: Awaited<ReturnType<typeof ownedBoardCard>>,
  destinationListId: string | undefined,
  requestedPosition: number | undefined,
  anchor?: CardMoveAnchor,
) {
  const targetListId = destinationListId ?? card.listId;
  const [target] = await transaction.select({ id: lists.id, boardId: lists.boardId }).from(lists)
    .innerJoin(boards, eq(lists.boardId, boards.id))
    .where(and(eq(lists.id, targetListId), eq(boards.ownerId, userId))).limit(1);
  if (!target || target.boardId !== card.boardId) throw new ApiError(404, "Resource not found.");

  const sourceOrder = await orderedCardIds(transaction, card.listId);
  const sourceIds = [...sourceOrder.active, ...sourceOrder.archived];
  if (!sourceIds.includes(card.id)) throw new ApiError(404, "Resource not found.");
  const sourceActive = sourceOrder.active.filter((id) => id !== card.id);
  const sourceArchived = sourceOrder.archived.filter((id) => id !== card.id);

  const changingLists = target.id !== card.listId;
  const targetOrder = changingLists
    ? await orderedCardIds(transaction, target.id)
    : { active: sourceActive, archived: sourceArchived };
  if (changingLists && targetOrder.active.length + targetOrder.archived.length >= 500) {
    throw new ApiError(400, "You can have up to 500 cards per list.");
  }
  const destination = card.archived ? targetOrder.archived : targetOrder.active;
  let position = requestedPosition ?? destination.length;
  if (anchor) {
    const index = destination.indexOf(anchor.cardId);
    if (index === -1) throw new ApiError(409, "That card moved. Reload the board and try again.");
    position = anchor.side === "before" ? index : index + 1;
  }
  destination.splice(Math.min(position, destination.length), 0, card.id);
  if (changingLists) {
    await persistOrder(transaction, card.listId, [...sourceActive, ...sourceArchived]);
  }
  await persistOrder(transaction, target.id, [...targetOrder.active, ...targetOrder.archived]);
  const [updated] = await transaction.select().from(cards).where(eq(cards.id, card.id)).limit(1);
  return updated;
}

export function moveBoardCard(userId: string, cardId: string, destinationListId: string | undefined, requestedPosition: number | undefined, anchor?: CardMoveAnchor) {
  return withOwnedBoardCard(userId, cardId, (transaction, card) =>
    moveCard(transaction, userId, card, destinationListId, requestedPosition, anchor));
}

export async function createBoardCard(userId: string, listId: string, values: { title: string; description: string; dueDate: Date | null; position?: number }) {
  return getDb().transaction(async (transaction) => {
    const [list] = await transaction.select({ id: lists.id, boardId: lists.boardId }).from(lists)
      .innerJoin(boards, eq(lists.boardId, boards.id))
      .where(and(eq(lists.id, listId), eq(boards.ownerId, userId))).limit(1);
    if (!list) throw new ApiError(404, "Resource not found.");
    await lockBoard(transaction, list.boardId);
    const [currentList] = await transaction.select({ id: lists.id }).from(lists)
      .innerJoin(boards, eq(lists.boardId, boards.id))
      .where(and(eq(lists.id, list.id), eq(boards.ownerId, userId))).limit(1);
    if (!currentList) throw new ApiError(404, "Resource not found.");
    const order = await orderedCardIds(transaction, list.id);
    if (order.active.length + order.archived.length >= 500) {
      throw new ApiError(400, "You can have up to 500 cards per list.");
    }
    const [created] = await transaction.insert(cards).values({
      listId: list.id,
      title: values.title,
      description: values.description,
      dueDate: values.dueDate,
      position: order.active.length + order.archived.length,
    }).returning();
    const index = Math.min(values.position ?? order.active.length, order.active.length);
    order.active.splice(index, 0, created.id);
    await persistOrder(transaction, list.id, [...order.active, ...order.archived]);
    return { ...created, position: index };
  });
}

export async function copyBoardCard(userId: string, sourceId: string, destinationId: string, title: string, requestId: string) {
  await maintainCopyRequests();
  return getDb().transaction(async (transaction) => {
    const sourceBoard = await ownedBoardCard(transaction, userId, sourceId);
    await lockBoard(transaction, sourceBoard.boardId);
    const [source] = await transaction.select({ description: cards.description, archived: cards.archived, boardId: lists.boardId })
      .from(cards).innerJoin(lists, eq(cards.listId, lists.id)).innerJoin(boards, eq(lists.boardId, boards.id))
      .where(and(eq(cards.id, sourceId), eq(boards.ownerId, userId))).for("update", { of: cards });
    if (!source || source.archived || source.boardId !== sourceBoard.boardId) throw new ApiError(404, "Resource not found.");

    const requestKey = and(eq(briefCopies.boardId, source.boardId), eq(briefCopies.requestId, requestId));
    const fingerprint = copyRequestFingerprint(source.boardId, requestId, sourceId, destinationId, title);
    const now = Date.now();
    const [previous] = await transaction.select().from(briefCopies).where(requestKey);
    // An older instance can still write legacy rows during a rolling deployment.
    const legacy = previous && previous.sourceId !== clearedCopyRequestId;
    const [expiresAt, storedFingerprint] = previous?.requestState.split("|", 2) ?? [];
    let copy: typeof cards.$inferSelect | undefined;
    if (previous) {
      if (!legacy && (!expiresAt || expiresAt <= new Date(now).toISOString())) {
        throw new ApiError(409, "This copy request has expired. Cancel and start a new copy.");
      }
      const previousFingerprint = legacy
        ? copyRequestFingerprint(source.boardId, requestId, previous.sourceId, previous.destinationId, previous.requestState)
        : storedFingerprint;
      if (previousFingerprint !== fingerprint) {
        throw new ApiError(409, "This copy request was already used. Cancel and start a new copy.");
      }
      if (previous.copyId) {
        [copy] = await transaction.select().from(cards)
          .where(and(eq(cards.id, previous.copyId), eq(cards.archived, false)));
      }
      if (!copy) throw new ApiError(409, "The earlier copy is no longer active. Check this board before starting again.");
    } else {
      const [destination] = await transaction.select({ id: lists.id }).from(lists)
        .where(and(eq(lists.id, destinationId), eq(lists.boardId, source.boardId))).for("key share");
      if (!destination) throw new ApiError(404, "Choose a list on this board.");
      const order = await orderedCardIds(transaction, destinationId);
      if (order.active.length + order.archived.length >= 500) {
        throw new ApiError(400, "You can have up to 500 cards per list.");
      }

      const sourceLabels = await transaction.select({ labelId: cardLabels.labelId }).from(cardLabels)
        .innerJoin(labels, eq(cardLabels.labelId, labels.id))
        .where(and(eq(cardLabels.cardId, sourceId), eq(labels.boardId, source.boardId)))
        .orderBy(asc(cardLabels.labelId)).limit(cardLabelLimit + 1);
      if (sourceLabels.length > cardLabelLimit) {
        throw new ApiError(409, "Remove labels from this card until it has at most 50 labels, then copy it again.");
      }
      const [created] = await transaction.insert(cards).values({
        listId: destinationId, title, description: source.description, position: order.active.length,
      }).returning();
      if (sourceLabels.length) {
        await transaction.insert(cardLabels).values(sourceLabels.map(({ labelId }) => ({ cardId: created.id, labelId })));
      }
      const sourceItems = await transaction.select({ text: checklistItems.text }).from(checklistItems)
        .where(eq(checklistItems.cardId, sourceId)).orderBy(asc(checklistItems.position), asc(checklistItems.id));
      if (sourceItems.length) {
        await transaction.insert(checklistItems).values(sourceItems.map(({ text }, position) => ({ cardId: created.id, text, position })));
      }
      await persistOrder(transaction, destinationId, [...order.active, created.id, ...order.archived]);
      const retryState = usesLegacyCopyRetryFormat()
        ? { sourceId, destinationId, requestState: title }
        : { sourceId: clearedCopyRequestId, destinationId: clearedCopyRequestId, requestState: copyRequestState(fingerprint, now) };
      await transaction.insert(briefCopies).values({
        boardId: source.boardId, requestId, ...retryState, copyId: created.id,
      });
      copy = created;
    }

    const copyLabels = await transaction.select({ id: labels.id, name: labels.name, color: labels.color }).from(cardLabels)
      .innerJoin(labels, eq(cardLabels.labelId, labels.id))
      .where(and(eq(cardLabels.cardId, copy.id), eq(labels.boardId, source.boardId)))
      .orderBy(asc(cardLabels.labelId)).limit(labelsPerPage);
    const copyItems = await transaction.select({ done: checklistItems.done }).from(checklistItems).where(eq(checklistItems.cardId, copy.id));
    const [copyComments] = await transaction.select({ count: sql<number>`count(*)::integer` }).from(comments).where(eq(comments.cardId, copy.id));
    return {
      card: {
        id: copy.id,
        title: copy.title,
        description: copy.description,
        dueDate: copy.dueDate?.toISOString() ?? null,
        labels: copyLabels,
        checklistDone: copyItems.filter((item) => item.done).length,
        checklistTotal: copyItems.length,
        commentCount: copyComments.count,
      },
      listId: copy.listId,
      position: copy.position,
      replayed: Boolean(previous),
    };
  });
}

export function deleteBoardCard(userId: string, cardId: string) {
  return withOwnedBoardCard(userId, cardId, async (transaction, card) => {
    await scrubLegacyCopyRequests(transaction, Date.now(), and(eq(briefCopies.boardId, card.boardId),
      or(eq(briefCopies.copyId, card.id), eq(briefCopies.sourceId, card.id)))!);
    await transaction.delete(cards).where(eq(cards.id, card.id));
    const order = await orderedCardIds(transaction, card.listId);
    await persistOrder(transaction, card.listId, [...order.active, ...order.archived]);
  });
}

type CardChanges = {
  title?: string;
  description?: string;
  dueDate?: Date | null;
  archived?: boolean;
  listId?: string;
  position?: number;
};

export function updateBoardCard(userId: string, cardId: string, changes: CardChanges) {
  return withOwnedBoardCard(userId, cardId, async (transaction, card) => {
    const { title, description, dueDate, archived, listId, position } = changes;
    const restoring = archived === false;
    const moving = listId !== undefined || position !== undefined;
    if (restoring && !card.archived) throw new ApiError(400, "This card is not archived.");
    if ([title, description, dueDate, archived].some((value) => value !== undefined)) {
      const archivedAt = archived === undefined ? undefined : archived ? new Date() : null;
      await transaction.update(cards).set({ title, description, dueDate, archived, archivedAt })
        .where(eq(cards.id, card.id));
    }
    if (moving) {
      return moveCard(transaction, userId, { ...card, archived: archived ?? card.archived }, listId, position);
    }
    if (restoring) {
      const order = await orderedCardIds(transaction, card.listId);
      await persistOrder(transaction, card.listId, [
        ...order.active.filter((id) => id !== card.id), card.id, ...order.archived,
      ]);
    }
    const [updated] = await transaction.select().from(cards).where(eq(cards.id, card.id)).limit(1);
    return updated;
  });
}

export function restoreBoardCard(userId: string, cardId: string) {
  return updateBoardCard(userId, cardId, { archived: false });
}
