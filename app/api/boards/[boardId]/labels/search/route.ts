import { and, asc, eq, gt, sql } from "drizzle-orm";
import { handleApi, optionalText, ownedBoard, pathId, readJson } from "../../../../../../server/api";
import { withReadSnapshot } from "../../../../../../server/db";
import { labelPage } from "../../../../../../server/label-limits";
import { labels } from "../../../../../../server/schema";

const catalogPageSize = 20;

export function POST(request: Request, { params }: { params: Promise<{ boardId: string }> }) {
  return handleApi(request, async (userId) => {
    const body = await readJson(request);
    const query = optionalText(body, "query", "Label name", 80);
    const cursor = optionalText(body, "after", "Label cursor", 36);
    const after = cursor ? pathId(cursor) : undefined;
    const { boardId } = await params;
    return withReadSnapshot(async (db) => {
      const board = await ownedBoard(userId, boardId, db);
      const onBoard = eq(labels.boardId, board.id);
      const lowerName = sql`lower(${labels.name})`;
      const rows = await db.select().from(labels).where(and(
        onBoard,
        after ? gt(labels.id, after) : undefined,
        query ? sql`strpos(${lowerName}, lower(${query})) > 0` : undefined,
      )).orderBy(asc(labels.id)).limit(catalogPageSize + 1);
      const exact = query ? (await db.select().from(labels)
        .where(and(onBoard, sql`${lowerName} = lower(${query})`))
        .orderBy(asc(labels.id)).limit(1))[0] : undefined;
      return Response.json({ ...labelPage(rows, catalogPageSize), exact: exact ?? null }, {
        headers: { "Cache-Control": "no-store" },
      });
    });
  });
}
