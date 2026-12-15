import { handleApi, optionalText, ownedBoard, readJson } from "../../../../../../server/api";
import { labelPageNumber, loadLabelCatalog } from "../../../../../../server/label-page";

export function POST(request: Request, { params }: { params: Promise<{ boardId: string }> }) {
  return handleApi(request, async (userId) => {
    const { boardId } = await params;
    const board = await ownedBoard(userId, boardId);
    const page = labelPageNumber(new URL(request.url).searchParams);
    const query = optionalText(await readJson(request), "query", "Label search", 80);
    return Response.json(await loadLabelCatalog(board.id, page, query), { headers: { "Cache-Control": "no-store" } });
  });
}
