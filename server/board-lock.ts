import { sql } from "drizzle-orm";
import { ApiError } from "./api";
import type { getDb } from "./db";

export type BoardTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

const lockSeeds = {
  accountBoards: 0,
  boardOrder: 1,
  cardChecklist: 2,
  cardComments: 3,
} as const;

export function lockBoard(transaction: BoardTransaction, boardId: string) {
  return lockWrite(transaction, boardId, "boardOrder");
}

export async function lockWrite(transaction: BoardTransaction, id: string, scope: keyof typeof lockSeeds) {
  const { rows: [result] } = await transaction.execute<{ locked: boolean }>(
    sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${id}, ${lockSeeds[scope]})) AS locked`,
  );
  if (!result?.locked) {
    throw new ApiError(503, "This board is busy. Try again shortly.", {
      "Retry-After": "1",
      "X-Cadence-Board-Busy": "1",
    });
  }
}
