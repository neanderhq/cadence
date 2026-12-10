import { and, eq, ne, sql, type SQL } from "drizzle-orm";
import { clearedCopyRequestId, copyMaintenanceBatchSize, copyRequestFingerprint, copyRequestState, expiredCopyRequestState, usesLegacyCopyRetryFormat } from "./brief-copy-state.mjs";
import { getDb } from "./db";
import { briefCopies } from "./schema";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// Legacy rows have no creation time, so their 24-hour window starts at conversion.
export async function scrubLegacyCopyRequests(transaction: Transaction, now: number, scope?: SQL) {
  if (usesLegacyCopyRetryFormat()) return;
  const query = transaction.select().from(briefCopies)
    .where(and(ne(briefCopies.sourceId, clearedCopyRequestId), scope))
    .orderBy(briefCopies.boardId, briefCopies.requestId).$dynamic();
  const legacy = scope
    ? await query.for("update")
    : await query.limit(copyMaintenanceBatchSize).for("update", { skipLocked: true });
  for (const { boardId, requestId, sourceId, destinationId, requestState } of legacy) {
    const fingerprint = copyRequestFingerprint(boardId, requestId, sourceId, destinationId, requestState);
    await transaction.update(briefCopies).set({
      sourceId: clearedCopyRequestId,
      destinationId: clearedCopyRequestId,
      requestState: copyRequestState(fingerprint, now),
    }).where(and(eq(briefCopies.boardId, boardId), eq(briefCopies.requestId, requestId)));
  }
}

let maintenance: Promise<void> | undefined;
let nextMaintenance = 0;

export function maintainCopyRequests() {
  if (usesLegacyCopyRetryFormat()) return;
  if (maintenance) return maintenance;
  if (Date.now() < nextMaintenance) return;

  maintenance = getDb().transaction(async (transaction) => {
    const now = Date.now();
    await scrubLegacyCopyRequests(transaction, now);
    const expired = transaction.select({ boardId: briefCopies.boardId, requestId: briefCopies.requestId }).from(briefCopies)
      .where(and(eq(briefCopies.sourceId, clearedCopyRequestId),
        ne(briefCopies.requestState, expiredCopyRequestState),
        sql`split_part(${briefCopies.requestState}, '|', 1) COLLATE "C" <= ${new Date(now).toISOString()}`))
      .orderBy(briefCopies.boardId, briefCopies.requestId).limit(copyMaintenanceBatchSize)
      .for("update", { skipLocked: true });
    await transaction.update(briefCopies).set({ requestState: expiredCopyRequestState, copyId: null })
      .where(sql`(${briefCopies.boardId}, ${briefCopies.requestId}) IN (${expired})`);
  }).then(() => { nextMaintenance = Date.now() + 60_000; })
    .finally(() => { maintenance = undefined; });
  return maintenance;
}
