import { and, count, eq, sql } from "drizzle-orm";
import { handleApi, optionalDate, optionalPosition, optionalText, ownedCard, pathId, readJson } from "../../../../server/api";
import { deleteBoardCard, restoreBoardCard, updateBoardCard } from "../../../../server/card-order";
import { withReadableCard } from "../../../../server/reviewer-access";
import { cards, lists } from "../../../../server/schema";

type Context = { params: Promise<{ cardId: string }> };

export function GET(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    return withReadableCard(userId,cardId,async (database,{card,boardId,isOwner})=>{
      if (!isOwner || card.archived || new URL(request.url).searchParams.get("moveOrder")!=="1") return Response.json(card);
      const order=await database.select({
        listId:cards.listId, total:count(),
        before:sql<number>`count(*) filter (where (${cards.position},${cards.id}) < (${card.position}::integer,${card.id}::uuid))`.mapWith(Number),
      }).from(cards).innerJoin(lists,eq(lists.id,cards.listId)).where(and(eq(lists.boardId,boardId),eq(cards.archived,false)))
        .groupBy(cards.listId);
      const movement={
        position:1+(order.find(list=>list.listId===card.listId)?.before??0),
        counts:Object.fromEntries(order.map(list=>[list.listId,list.total])),
      };
      return Response.json({...card,movement});
    });
  });
}

export function PATCH(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    const validatedCardId = pathId(cardId);
    const body = await readJson(request);
    const title = optionalText(body, "title", "Card title", 200);
    const description = optionalText(body, "description", "Description", 10000);
    const position = optionalPosition(body);
    const dueDate = optionalDate(body, "dueDate", "Due date");
    let listId: string | undefined;
    if ("listId" in body) {
      if (typeof body.listId !== "string") {
        return Response.json({ error: "List ID must be text." }, { status: 400 });
      }
      listId = pathId(body.listId);
    }
    let archived: boolean | undefined;
    if ("archived" in body) {
      if (typeof body.archived !== "boolean") {
        return Response.json({ error: "Archived must be true or false." }, { status: 400 });
      }
      archived = body.archived;
    }
    if ([title, description, position, dueDate, archived, listId].every((value) => value === undefined)) {
      await ownedCard(userId, validatedCardId);
      return Response.json({ error: "Provide at least one valid card field to update." }, { status: 400 });
    }
    return Response.json(await updateBoardCard(userId, validatedCardId, {
      title, description, dueDate, archived, listId, position,
    }));
  });
}

export function DELETE(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    const owned = await ownedCard(userId, cardId);
    await deleteBoardCard(userId, owned.id);
    return new Response(null, { status: 204 });
  });
}

export function POST(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    return Response.json(await restoreBoardCard(userId, cardId));
  });
}
