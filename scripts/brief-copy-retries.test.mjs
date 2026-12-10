import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import EmbeddedPostgres from 'embedded-postgres';
import { require as requireTsx } from 'tsx/cjs/api';

test('deleted brief copies remain deleted during the retry window without retaining titles', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cadence-copy-'));
  const password = randomUUID();
  const postgres = new EmbeddedPostgres({
    databaseDir: join(directory, 'data'),
    user: 'fixture',
    password,
    port: 5432,
    postgresFlags: ['-c', 'listen_addresses=', '-k', directory],
    onLog: () => {},
  });
  let client;
  const previousUrl = process.env.DATABASE_URL;
  try {
    await postgres.initialise();
    await postgres.start();
    const url = new URL(`postgresql://fixture:${password}@localhost/postgres`);
    url.searchParams.set('host', directory);
    process.env.DATABASE_URL = url.href;
    const { getDb } = requireTsx('../server/db.ts', import.meta.url);
    const { copyBoardCard, deleteBoardCard } = requireTsx('../server/card-order.ts', import.meta.url);
    const db = getDb();
    client = db.$client;
    await migrate(db, { migrationsFolder: 'drizzle' });

    const owner = 'brief-copy-fixture';
    await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
      [owner, 'Fixture Editor', 'fixture-editor@example.test']);
    const { rows: [board] } = await client.query('INSERT INTO boards (owner_id, name) VALUES ($1, $2) RETURNING id',
      [owner, 'Fixture Board']);
    const { rows: [list] } = await client.query('INSERT INTO lists (board_id, name) VALUES ($1, $2) RETURNING id',
      [board.id, 'Drafts']);
    const { rows: [source, legacyCopy] } = await client.query(
      'INSERT INTO cards (list_id, title, position) VALUES ($1, $2, 0), ($1, $3, 1) RETURNING id',
      [list.id, 'Source brief', 'Earlier fixture copy']);
    const legacy = { title: 'Earlier fixture copy', id: randomUUID() };
    await client.query(
      'INSERT INTO brief_copies (board_id, request_id, source_id, destination_id, title, copy_id) VALUES ($1, $2, $3, $4, $5, $6)',
      [board.id, legacy.id, source.id, list.id, legacy.title, legacyCopy.id]);

    const current = { title: 'New fixture copy', id: randomUUID() };
    const submit = ({ title, id }) => copyBoardCard(owner, source.id, list.id, title, id);
    const created = await submit(current);
    assert.equal(created.replayed, false);
    assert.equal((await submit(legacy)).card.id, legacyCopy.id);
    assert.equal((await submit(current)).card.id, created.card.id);

    await deleteBoardCard(owner, legacyCopy.id);
    await deleteBoardCard(owner, created.card.id);
    const { rows: retries } = await client.query('SELECT * FROM brief_copies WHERE board_id = $1', [board.id]);
    assert.equal(retries.length, 2);
    for (const row of retries) {
      assert.equal(row.copy_id, null);
      assert.match(row.title, /^\d{4}-\d\d-\d\dT[\d:.]+Z\|[0-9a-f]{64}$/);
    }
    const results = await Promise.allSettled([submit(legacy), submit(current), submit(current)]);
    for (const result of results) {
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason.status, 409);
      assert.match(result.reason.message, /earlier copy is no longer active/);
    }
    const { rows: remaining } = await client.query('SELECT id FROM cards WHERE list_id = $1', [list.id]);
    assert.deepEqual(remaining, [source]);
  } finally {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    try {
      await client?.end();
      await postgres.stop();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
