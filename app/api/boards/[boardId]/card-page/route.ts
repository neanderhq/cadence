import { and, eq } from "drizzle-orm";
import { labelSelectionLimit } from "../../../../../lib/board-filters";
import { ApiError, handleApi, optionalText, pathId, readJson } from "../../../../../server/api";
import { labelsPerPage, loadBoardPageData, type CardPageFilter } from "../../../../../server/board-card-page";
import { withReadSnapshot } from "../../../../../server/db";
import { boards } from "../../../../../server/schema";

function pageNumber(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return 1;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new ApiError(400, "Page number is invalid.");
  }
  return value;
}

export function POST(request: Request, { params }: { params: Promise<{ boardId: string }> }) {
  return handleApi(request, async (userId) => {
    const boardId = pathId((await params).boardId);
    const body = await readJson(request);
    const query = optionalText(body, "query", "Search text", 200);
    const due = body.due;
    if (due !== undefined && due !== "" && due !== "overdue" && due !== "week" && due !== "no-date") {
      throw new ApiError(400, "Due date filter is invalid.");
    }
    if (body.labelIds !== undefined && (!Array.isArray(body.labelIds) ||
        body.labelIds.length > labelSelectionLimit || body.labelIds.some(id => typeof id !== "string"))) {
      throw new ApiError(400, "Label filters are invalid.");
    }
    const labelIds = (body.labelIds as string[] | undefined)?.map(pathId);
    const criteria: CardPageFilter = { query, labelIds, due: due || undefined };
    const page = pageNumber(body.page);
    const labelPage = pageNumber(body.labelPage, Math.floor(2_147_483_647 / labelsPerPage));
    const data = await withReadSnapshot(async db => {
      const [board] = await db.select({ id: boards.id }).from(boards)
        .where(and(eq(boards.id, boardId), eq(boards.ownerId, userId))).limit(1);
      if (!board) throw new ApiError(404, "Board not found.");
      return loadBoardPageData(db, board.id, true, page, criteria, labelPage);
    });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  });
}
