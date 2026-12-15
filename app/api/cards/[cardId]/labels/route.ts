import { and, asc, eq } from "drizzle-orm";
import { handleApi, notFound, ownedCard, ownedLabel, pathId, readJson, requiredText } from "../../../../../server/api";
import { getDb } from "../../../../../server/db";
import { withReadableCard } from "../../../../../server/reviewer-access";
import { cardLabels, labels } from "../../../../../server/schema";

import { labelsPerPage } from "../../../../../lib/board-filters";
import { labelPage } from "../../../../../lib/label-pages";
import { labelPageNumber } from "../../../../../server/label-page";

type Context = { params: Promise<{ cardId: string }> };

export function GET(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    return withReadableCard(userId, cardId, async (db, { card, boardId }) => {
      const search = new URL(request.url).searchParams;
      const page = labelPageNumber(search);
      const assigned = await db.select({ id: labels.id, boardId: labels.boardId, name: labels.name, color: labels.color })
        .from(cardLabels).innerJoin(labels, eq(cardLabels.labelId, labels.id))
        .where(and(eq(cardLabels.cardId, card.id), eq(labels.boardId, boardId)))
        .orderBy(asc(cardLabels.labelId)).limit(labelsPerPage + 1).offset((page - 1) * labelsPerPage);
      const result = labelPage(assigned);
      return Response.json(search.has("page") ? result : result.labels);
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
    await getDb().insert(cardLabels).values({ cardId: card.id, labelId: label.id }).onConflictDoNothing();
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
