import { Client } from "pg";
import { clearedCopyRequestId, copyMaintenanceBatchSize, copyRequestFingerprint, copyRequestState, usesLegacyCopyRetryFormat } from "../server/brief-copy-state.mjs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
if (usesLegacyCopyRetryFormat()) throw new Error("Retire legacy application revisions before converting copy retries.");
const client = new Client({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10_000,
  statement_timeout: 30_000,
});

const now = Date.now();
let converted = 0;
await client.connect();
try {
  for (;;) {
    await client.query("BEGIN");
    try {
      const { rows } = await client.query(`
        SELECT board_id, request_id, source_id, destination_id, title FROM brief_copies
        WHERE source_id <> $1 ORDER BY board_id, request_id LIMIT $2 FOR UPDATE
      `, [clearedCopyRequestId, copyMaintenanceBatchSize]);
      for (const row of rows) {
        const fingerprint = copyRequestFingerprint(row.board_id, row.request_id, row.source_id, row.destination_id, row.title);
        await client.query(`
          UPDATE brief_copies SET source_id = $1, destination_id = $1, title = $2
          WHERE board_id = $3 AND request_id = $4
        `, [clearedCopyRequestId, copyRequestState(fingerprint, now), row.board_id, row.request_id]);
      }
      await client.query("COMMIT");
      if (!rows.length) break;
      converted += rows.length;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}
console.log(`Converted ${converted} legacy Cadence copy retries.`);
