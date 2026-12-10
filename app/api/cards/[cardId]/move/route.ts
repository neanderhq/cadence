import { handleApi, optionalPosition, pathId, readJson, requiredText } from "../../../../../server/api";
import { moveBoardCard } from "../../../../../server/card-order";

type Context = { params: Promise<{ cardId: string }> };

export function POST(request: Request, { params }: Context) {
  return handleApi(request, async (userId) => {
    const { cardId } = await params;
    const body = await readJson(request);
    const listId = pathId(requiredText(body, "listId", "List ID", 64));
    const position = optionalPosition(body);
    const placement = body.placement;
    const anchor = placement === "before" || placement === "after"
      ? { side: placement, cardId: pathId(requiredText(body, "anchorId", "Anchor card ID", 64)) } as const
      : undefined;
    if (position === undefined && !anchor && placement !== "end") return Response.json({ error: "Position is required." }, { status: 400 });
    return Response.json(await moveBoardCard(userId, pathId(cardId), listId, position, anchor));
  });
}
