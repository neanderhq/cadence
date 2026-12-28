import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import EmbeddedPostgres from 'embedded-postgres';
import { Client } from 'pg';
import { require as requireTsx } from 'tsx/cjs/api';

test('board writes with isolated PostgreSQL and authenticated route handlers', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cadence-order-'));
  const password = randomUUID();
  const postgres = new EmbeddedPostgres({
    databaseDir: join(directory, 'data'),
    user: 'fixture',
    password,
    port: 5432,
    postgresFlags: ['-c', 'listen_addresses=', '-k', directory],
    onLog: () => {},
  });
  let started, pool, fixture;
  t.after(async () => {
    await fixture?.end();
    await pool?.end();
    if (started) await postgres.stop();
    await rm(directory, { recursive: true, force: true });
  });
  await postgres.initialise();
  await postgres.start();
  started = true;

  const url = new URL(`postgresql://fixture:${password}@localhost/postgres`);
  url.searchParams.set('host', directory);
  const origin = 'http://127.0.0.1:3000';
  for (const [key, value] of Object.entries({
    DATABASE_URL: url.href,
    CADENCE_APP_URL: origin,
    NEANDER_AUTH_PROJECT_ID: 'demo-cadence-order',
    NEANDER_AUTH_TENANT_ID: 'fixture',
    NEANDER_AUTH_API_KEY: 'fixture',
    NEANDER_AUTH_DOMAIN: 'example.invalid',
    FIREBASE_AUTH_EMULATOR_HOST: undefined,
  })) {
    const original = process.env[key];
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }

  const { getDb } = requireTsx('../server/db.ts', import.meta.url);
  const { sessionCookieName, sessionId, tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const { POST: createBoard } = requireTsx('../app/api/boards/route.ts', import.meta.url);
  const { GET: getBoard } = requireTsx('../app/api/boards/[boardId]/route.ts', import.meta.url);
  const { POST: reorderLists } = requireTsx('../app/api/boards/[boardId]/lists/reorder/route.ts', import.meta.url);
  const { GET: getCard, PATCH: patchCard } = requireTsx('../app/api/cards/[cardId]/route.ts', import.meta.url);
  const { POST: createChecklistItem } = requireTsx('../app/api/cards/[cardId]/checklist/route.ts', import.meta.url);
  const { POST: createComment } = requireTsx('../app/api/cards/[cardId]/comments/route.ts', import.meta.url);
  const { loadBoardPageData } = requireTsx('../server/board-card-page.ts', import.meta.url);
  const db = getDb();
  pool = db.$client;
  await migrate(db, { migrationsFolder: 'drizzle' });
  fixture = new Client({ connectionString: url.href });
  await fixture.connect();
  t.mock.method(Object.getPrototypeOf(tenantAuth()), 'getUser', async uid => ({
    disabled: false, email: uid + '@example.test', emailVerified: true,
  }));
  for (const user of ['owner', 'reviewer']) {
    await fixture.query(
      'INSERT INTO "user" (id, name, email, native_identity, email_verified) VALUES ($1,$1,$2,$3,true)',
      [user, user + '@example.test', 'fixture/' + user]);
    await fixture.query(`INSERT INTO session (id,token,user_id,expires_at,updated_at)
      VALUES ($1,$1,$2,now()+interval '10 minutes',now())`, [sessionId(user + '-lease'), user]);
  }
  const { rows: [board, unrelated] } = await fixture.query(
    "INSERT INTO boards (owner_id, name) VALUES ('owner', 'Ordering fixture'), ('reviewer', 'Independent fixture') RETURNING id");
  const { rows: [source, destination] } = await fixture.query(
    "INSERT INTO lists (board_id, name, position) VALUES ($1, 'Source', 0), ($1, 'Destination', 1) RETURNING id", [board.id]);
  const { rows: [card] } = await fixture.query(`INSERT INTO cards (list_id, title, description, archived, archived_at)
    VALUES ($1, 'Original title', 'Original description', true, now()) RETURNING id`, [source.id]);
  await fixture.query("INSERT INTO board_reviewers (board_id, reviewer_id) VALUES ($1, 'reviewer')", [board.id]);

  const request = (path, user, method = 'GET', body) => new Request(origin + path, {
    method,
    headers: { origin, 'content-type': 'application/json', cookie: sessionCookieName() + '=' + user + '-lease' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const cardPath = '/api/cards/' + card.id;
  const cardContext = { params: Promise.resolve({ cardId: card.id }) };
  const boardContext = { params: Promise.resolve({ boardId: board.id }) };
  const changes = { archived: false, listId: destination.id, title: 'Updated title', description: 'Updated description' };
  const changeCard = () => patchCard(request(cardPath, 'owner', 'PATCH', changes), cardContext);
  const changeLists = () => reorderLists(request('/api/boards/' + board.id + '/lists/reorder', 'owner', 'POST', {
    listIds: [destination.id, source.id],
  }), boardContext);
  const cardState = async () => {
    const response = await getCard(request(cardPath, 'owner'), cardContext);
    assert.equal(response.status, 200);
    return response.json();
  };
  const original = await cardState();

  await t.test('busy card and list writes release their connections while an independent read succeeds', async () => {
    await fixture.query('BEGIN');
    try {
      await fixture.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [board.id]);
      const [writes, read] = await Promise.all([
        Promise.all([changeCard(), changeLists(), changeCard(), changeLists(), changeCard(), changeLists()]),
        getBoard(request('/api/boards/' + unrelated.id, 'reviewer'), { params: Promise.resolve({ boardId: unrelated.id }) }),
      ]);
      for (const response of writes) {
        assert.equal(response.status, 503, await response.text());
        assert.equal(response.headers.get('retry-after'), '1');
        assert.equal(response.headers.get('x-cadence-board-busy'), '1');
      }
      assert.equal(read.status, 200);
      assert.equal((await read.json()).id, unrelated.id);
      assert.equal(pool.waitingCount, 0);
      assert.equal(pool.idleCount, pool.totalCount);
      assert.deepEqual(await cardState(), original);
    } finally {
      await fixture.query('ROLLBACK');
    }
    assert.equal((await changeLists()).status, 200);
    const { rows } = await fixture.query('SELECT id FROM lists WHERE board_id=$1 ORDER BY position', [board.id]);
    assert.deepEqual(rows, [destination, source]);
  });

  await t.test('a failed restore and move stays archived and hidden from the reviewer', async () => {
    await fixture.query(`INSERT INTO cards (list_id, title, position)
      SELECT $1, 'Fictional card ' || n, n FROM generate_series(0, 499) n`, [destination.id]);
    const rejected = await changeCard();
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /500 cards per list/);
    assert.deepEqual(await cardState(), original);
    assert.equal((await getCard(request(cardPath, 'reviewer'), cardContext)).status, 404);
    const page = await loadBoardPageData(db, board.id, false, 1, {}, 1);
    assert.deepEqual(page.columns.find(list => list.id === source.id).cards, []);

    await fixture.query('DELETE FROM cards WHERE list_id=$1 AND position=499', [destination.id]);
    const accepted = await changeCard();
    assert.equal(accepted.status, 200);
    const saved = await accepted.json();
    assert.equal(saved.id, card.id);
    assert.equal(saved.archivedAt, null);
    for (const [key, value] of Object.entries(changes)) assert.equal(saved[key], value);
    const reviewed = await getCard(request(cardPath, 'reviewer'), cardContext);
    assert.equal(reviewed.status, 200);
    assert.deepEqual(await reviewed.json(), saved);
  });

  async function assertCreationFailsFast(key, seed, create) {
    await fixture.query('BEGIN');
    try {
      await fixture.query('SELECT pg_advisory_xact_lock(hashtextextended($1, $2))', [key, seed]);
      const startedAt = performance.now();
      const [writes, read] = await Promise.all([
        Promise.all(Array.from({ length: 6 }, () => create())),
        getBoard(request('/api/boards/' + unrelated.id, 'reviewer'), { params: Promise.resolve({ boardId: unrelated.id }) }),
      ]);
      assert.ok(performance.now() - startedAt < 4000, 'Finish before the five-second database statement timeout');
      for (const response of writes) {
        assert.equal(response.status, 503, await response.text());
        assert.equal(response.headers.get('retry-after'), '1');
        assert.equal(response.headers.get('x-cadence-board-busy'), '1');
      }
      assert.equal(read.status, 200);
      assert.equal((await read.json()).id, unrelated.id);
      assert.equal(pool.waitingCount, 0);
      assert.equal(pool.idleCount, pool.totalCount);
    } finally {
      await fixture.query('ROLLBACK');
    }
  }

  async function assertFinalSlot(create, limitMessage) {
    const created = await create();
    assert.equal(created.status, 201);
    const full = await create();
    assert.equal(full.status, 400);
    assert.match((await full.json()).error, limitMessage);
    return created.json();
  }

  const { rows: [activeCard] } = await fixture.query(
    "INSERT INTO cards (list_id, title) VALUES ($1, 'Write fixture') RETURNING id", [source.id]);
  const activeCardPath = '/api/cards/' + activeCard.id;
  const activeCardContext = { params: Promise.resolve({ cardId: activeCard.id }) };

  await t.test('board creation fails fast while an unrelated read succeeds and preserves capacity', async () => {
    await fixture.query(`INSERT INTO boards (owner_id, name)
      SELECT 'owner', 'Fictional board ' || n FROM generate_series(1, 48) n`);
    const create = () => createBoard(request('/api/boards', 'owner', 'POST', { name: 'Final board' }));
    await assertCreationFailsFast('owner', 0, create);
    const saved = await assertFinalSlot(create, /up to 50 boards/);
    assert.equal(saved.ownerId, 'owner');
  });

  await t.test('checklist creation fails fast while an unrelated read succeeds and preserves capacity', async () => {
    await fixture.query(`INSERT INTO checklist_items (card_id, text, position)
      SELECT $1, 'Fictional item ' || n, n FROM generate_series(0, 98) n`, [activeCard.id]);
    const path = activeCardPath + '/checklist';
    const body = { text: 'Final item', position: 0 };
    const create = () => createChecklistItem(request(path, 'owner', 'POST', body), activeCardContext);
    assert.equal((await createChecklistItem(request(path, 'reviewer', 'POST', body), activeCardContext)).status, 404);
    await assertCreationFailsFast(activeCard.id, 2, create);
    const saved = await assertFinalSlot(create, /up to 100 checklist items/);
    assert.equal(saved.position, 0);
  });

  await t.test('reviewer comment creation fails fast while an unrelated read succeeds and preserves capacity', async () => {
    await fixture.query(`INSERT INTO comments (card_id, author_id, text)
      SELECT $1, 'owner', 'Fictional comment ' || n FROM generate_series(1, 499) n`, [activeCard.id]);
    const create = () => createComment(request(activeCardPath + '/comments', 'reviewer', 'POST', {
      text: 'Final comment',
    }), activeCardContext);
    await assertCreationFailsFast(activeCard.id, 3, create);
    const saved = await assertFinalSlot(create, /up to 500 comments/);
    assert.equal(saved.authorId, 'reviewer');
    assert.equal(saved.canDelete, false);
  });
});
