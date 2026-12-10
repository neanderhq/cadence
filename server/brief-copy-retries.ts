import { createHmac } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "./db";
import { briefCopies } from "./schema";

// Copy requests can be retried for 24 hours. Legacy rows have no creation time,
// so their window starts at conversion. Expired rows are pruned on activity.
const retryWindowMs = 24 * 60 * 60 * 1000;
const maintenanceBatchSize = 64;
// The existing schema requires these UUIDs. Clear both when storing a
// fingerprint. The nil UUID also distinguishes converted rows from legacy rows.
export const clearedCopyRequestId = "00000000-0000-0000-0000-000000000000";

export function copyRequestFingerprint(boardId: string, requestId: string, sourceId: string, destinationId: string, title: string) {
  // Use the existing deployment secret without storing the key with retry rows.
  // A password rotation makes outstanding request fingerprints fail closed.
  const password = new URL(process.env.DATABASE_URL ?? "").password;
  if (!password) throw new Error("Copy retries require a database password.");
  return createHmac("sha256", decodeURIComponent(password))
    .update(JSON.stringify(["cadence/brief-copy/v1", boardId, requestId, sourceId, destinationId, title]))
    .digest("hex");
}

export function copyRequestState(fingerprint: string, now: number) {
  return `${new Date(now + retryWindowMs).toISOString()}|${fingerprint}`;
}

let maintenance: Promise<void> | undefined;
let nextMaintenance = 0;

export function maintainCopyRequests() {
  if (maintenance) return maintenance;
  if (Date.now() < nextMaintenance) return;

  maintenance = getDb().transaction(async (transaction) => {
    const now = Date.now();
    const legacy = await transaction.select().from(briefCopies)
      .where(ne(briefCopies.sourceId, clearedCopyRequestId))
      .orderBy(briefCopies.boardId, briefCopies.requestId).limit(maintenanceBatchSize)
      .for("update", { skipLocked: true });
    for (const { boardId, requestId, sourceId, destinationId, requestState } of legacy) {
      const fingerprint = copyRequestFingerprint(boardId, requestId, sourceId, destinationId, requestState);
      await transaction.update(briefCopies).set({
        sourceId: clearedCopyRequestId,
        destinationId: clearedCopyRequestId,
        requestState: copyRequestState(fingerprint, now),
      }).where(and(eq(briefCopies.boardId, boardId), eq(briefCopies.requestId, requestId)));
    }
    const expired = transaction.select({ boardId: briefCopies.boardId, requestId: briefCopies.requestId }).from(briefCopies)
      .where(and(eq(briefCopies.sourceId, clearedCopyRequestId),
        sql`split_part(${briefCopies.requestState}, '|', 1) COLLATE "C" <= ${new Date(now).toISOString()}`))
      .orderBy(briefCopies.boardId, briefCopies.requestId).limit(maintenanceBatchSize)
      .for("update", { skipLocked: true });
    await transaction.execute(sql`DELETE FROM ${briefCopies}
      WHERE (${briefCopies.boardId}, ${briefCopies.requestId}) IN (${expired})`);
  }).then(() => { nextMaintenance = Date.now() + 60_000; })
    .finally(() => { maintenance = undefined; });
  return maintenance;
}
