import { and, eq } from "drizzle-orm";
import { handleApi, notFound, ownedCard, ownedLabel, pathId, readJson, requiredText } from "../../../../../server/api";
import { getDb } from "../../../../../server/db";
import { cardLabelLimit, checkCardLabelCapacity, labelPage, readCardLabels } from "../../../../../server/label-limits";
import { withReadableCard } from "../../../../../server/reviewer-access";
import { cardLabels } from "../../../../../server/schema";

type Context = { params: Promise<{ cardId: string }> };

export function GET(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    const after = new URL(request.url).searchParams.get("after");
    return withReadableCard(userId, cardId, async (db, { card, boardId }) => {
      if (after === null) return Response.json(await readCardLabels(db, card.id, boardId));
      const rows = await readCardLabels(db, card.id, boardId, cardLabelLimit + 1, after ? pathId(after) : undefined);
      return Response.json(labelPage(rows, cardLabelLimit), { headers: { "Cache-Control": "no-store" } });
    });
  });
}

export function POST(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    const validatedCardId = pathId(cardId);
    const body = await readJson(request);
    const labelId = pathId(requiredText(body, "labelId", "Label ID", 64));
    const card = await ownedCard(userId, validatedCardId);
    const label = await ownedLabel(userId, labelId);
    if (card.boardId !== label.boardId) notFound();
    await getDb().transaction(async (transaction) => {
      await checkCardLabelCapacity(transaction, card.id, label.id);
      await transaction.insert(cardLabels).values({ cardId: card.id, labelId: label.id }).onConflictDoNothing();
    });
    return Response.json({ cardId: card.id, labelId: label.id }, { status: 201 });
  });
}

export async function DELETE(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    const validatedCardId = pathId(cardId);
    const body = await readJson(request);
    const labelId = pathId(requiredText(body, "labelId", "Label ID", 64));
    const card = await ownedCard(userId, validatedCardId);
    const label = await ownedLabel(userId, labelId);
    if (card.boardId !== label.boardId) notFound();
    const [deleted] = await getDb().delete(cardLabels)
      .where(and(eq(cardLabels.cardId, card.id), eq(cardLabels.labelId, label.id))).returning();
    if (!deleted) notFound();
    return new Response(null, { status: 204 });
  });
}
