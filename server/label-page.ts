import { and, asc, eq, getTableColumns, sql } from "drizzle-orm";
import { labelsPerPage } from "../lib/board-filters";
import { labelPage } from "../lib/label-pages";
import { ApiError } from "./api";
import { getDb } from "./db";
import { labels } from "./schema";

export function labelPageNumber(params: URLSearchParams) {
  const page = params.get("page");
  if (page === null) return 1;
  if (!/^[1-9][0-9]{0,6}$/.test(page)) throw new ApiError(400, "Invalid label page.");
  return Number(page);
}

export async function loadLabelCatalog(boardId: string, page: number, query?: string) {
  const exactMatch = query ? sql<boolean>`lower(${labels.name}) = lower(${query})` : sql<boolean>`false`;
  const rows = await getDb().select({ ...getTableColumns(labels), exactMatch }).from(labels).where(and(
    eq(labels.boardId, boardId),
    query ? sql`strpos(lower(${labels.name}), lower(${query})) > 0` : undefined,
  )).orderBy(...(query ? [sql`(${exactMatch}) desc`] : []), asc(labels.name), asc(labels.id))
    .limit(labelsPerPage + 1).offset((page - 1) * labelsPerPage);
  const exactId = rows[0]?.exactMatch ? rows[0].id : undefined;
  const result = labelPage(rows.map(({ id, boardId, name, color }) => ({ id, boardId, name, color })));
  return { ...result, exact: result.labels.find(label => label.id === exactId) ?? null };
}
