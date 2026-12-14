import { and, asc, eq } from "drizzle-orm";
import { ApiError, handleApi, notFound, ownedBoard, ownedCard, pathId, readJson, requiredText } from "../../../../../server/api";
import { getDb } from "../../../../../server/db";
import { boardLabelLimit, checkCardLabelCapacity } from "../../../../../server/label-limits";
import { boards, cardLabels, labels } from "../../../../../server/schema";

type Context = { params: Promise<{ boardId: string }> };

function checkedColor(value: string) {
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) {
    throw new ApiError(400, "Label color must be a 3- or 6-digit hex color, such as #336699.");
  }
  return value;
}

export function GET(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { boardId } = await params;
    const board = await ownedBoard(userId, boardId);
    return Response.json(await getDb().select().from(labels).where(eq(labels.boardId, board.id))
      .orderBy(asc(labels.name), asc(labels.id)).limit(boardLabelLimit));
  });
}

export function POST(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { boardId } = await params;
    const validatedBoardId = pathId(boardId);
    const body = await readJson(request);
    const name = requiredText(body, "name", "Label name", 80);
    const color = checkedColor(requiredText(body, "color", "Label color", 32));
    if ("cardId" in body && typeof body.cardId !== "string") throw new ApiError(400, "Card ID must be text.");
    const cardId = typeof body.cardId === "string" ? pathId(body.cardId) : undefined;
    const card = cardId ? await ownedCard(userId, cardId) : null;
    const created = await getDb().transaction(async (transaction) => {
      const [board] = await transaction.select({ id: boards.id }).from(boards)
        .where(and(eq(boards.id, validatedBoardId), eq(boards.ownerId, userId))).for("no key update");
      if (!board || (card && card.boardId !== board.id)) notFound();
      const catalog = await transaction.select({ id: labels.id }).from(labels)
        .where(eq(labels.boardId, board.id)).limit(boardLabelLimit);
      if (catalog.length === boardLabelLimit) {
        throw new ApiError(409, `You can create up to ${boardLabelLimit} labels per board.`);
      }
      if (card) await checkCardLabelCapacity(transaction, card.id);
      const [label] = await transaction.insert(labels).values({ boardId: board.id, name, color }).returning();
      if (card) await transaction.insert(cardLabels).values({ cardId: card.id, labelId: label.id });
      return label;
    });
    return Response.json(created, { status: 201 });
  });
}
