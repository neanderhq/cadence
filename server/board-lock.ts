import { sql } from "drizzle-orm";
import { ApiError } from "./api";
import type { getDb } from "./db";

export type BoardTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function lockBoard(transaction: BoardTransaction, boardId: string) {
  const { rows: [result] } = await transaction.execute<{ locked: boolean }>(
    sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${boardId}, 1)) AS locked`,
  );
  if (!result?.locked) {
    throw new ApiError(503, "This board is busy. Try again shortly.", {
      "Retry-After": "1",
      "X-Cadence-Board-Busy": "1",
    });
  }
}
