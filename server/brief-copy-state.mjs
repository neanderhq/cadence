import { createHmac } from "node:crypto";

export function usesLegacyCopyRetryFormat() {
  return process.env.CADENCE_COPY_RETRY_COMPATIBILITY === "legacy";
}

export const clearedCopyRequestId = "00000000-0000-0000-0000-000000000000";
export const expiredCopyRequestState = "";
export const copyMaintenanceBatchSize = 64;

export function copyRequestFingerprint(boardId, requestId, sourceId, destinationId, title) {
  // A password rotation makes outstanding request fingerprints fail closed.
  const password = new URL(process.env.DATABASE_URL ?? "").password;
  if (!password) throw new Error("Copy retries require a database password.");
  return createHmac("sha256", decodeURIComponent(password))
    .update(JSON.stringify(["cadence/brief-copy/v1", boardId, requestId, sourceId, destinationId, title]))
    .digest("hex");
}

export function copyRequestState(fingerprint, now) {
  const retryWindowMs = 24 * 60 * 60 * 1000;
  return `${new Date(now + retryWindowMs).toISOString()}|${fingerprint}`;
}
