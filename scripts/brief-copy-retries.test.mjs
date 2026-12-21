import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import EmbeddedPostgres from 'embedded-postgres';
import { require as requireTsx } from 'tsx/cjs/api';
import { clearedCopyRequestId, expiredCopyRequestState } from '../server/brief-copy-state.mjs';

const exec = promisify(execFile);

test('copy maintenance preserves retries without delaying authenticated reads', async t => {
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
    const { maintainCopyRequests } = requireTsx('../server/brief-copy-retries.ts', import.meta.url);
    const { DELETE: deleteCard } = requireTsx('../app/api/cards/[cardId]/route.ts', import.meta.url);
    const { DELETE: deleteList } = requireTsx('../app/api/lists/[listId]/route.ts', import.meta.url);
    const { POST: copyCard } = requireTsx('../app/api/cards/[cardId]/copy/route.ts', import.meta.url);
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const db = getDb();
    client = db.$client;
    const legacyMigrations = join(directory, 'legacy-migrations');
    await cp('drizzle', legacyMigrations, { recursive: true });
    const journalPath = join(legacyMigrations, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    const capacityMigration = journal.entries.findIndex(({ tag }) => tag === '0005_label_capacity');
    assert.ok(capacityMigration > 0);
    journal.entries = journal.entries.slice(0, capacityMigration);
    await writeFile(journalPath, JSON.stringify(journal));
    await migrate(db, { migrationsFolder: legacyMigrations });

    const owner = 'brief-copy-fixture';
    await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
      [owner, 'Fixture Editor', 'fixture-editor@example.test']);
    // Seed old data before the capacity migration. Both triggers stay active during the copy request.
    const { rows: [legacyBoard] } = await client.query(
      "INSERT INTO boards (owner_id, name) VALUES ($1, 'Legacy label fixture') RETURNING id", [owner]);
    const { rows: [legacySourceList, legacyDestination] } = await client.query(
      "INSERT INTO lists (board_id, name) VALUES ($1, 'Old briefs'), ($1, 'New briefs') RETURNING id", [legacyBoard.id]);
    const { rows: [oversizedSource] } = await client.query(
      "INSERT INTO cards (list_id, title, position) VALUES ($1, 'Legacy brief with labels', 0) RETURNING id", [legacySourceList.id]);
    await client.query(`
      WITH legacy_labels AS (
        INSERT INTO labels (board_id, name, color)
        SELECT $1, 'Legacy label ' || n, '#336699' FROM generate_series(1, 51) n RETURNING id
      )
      INSERT INTO card_labels (card_id, label_id) SELECT $2, id FROM legacy_labels
    `, [legacyBoard.id, oversizedSource.id]);
    await migrate(db, { migrationsFolder: 'drizzle' });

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

    const nativeEnvironment = {
      CADENCE_APP_URL: 'http://127.0.0.1:3000',
      NEANDER_AUTH_PROJECT_ID: 'demo-cadence-copy', NEANDER_AUTH_TENANT_ID: 'fixture',
      NEANDER_AUTH_API_KEY: 'fixture', NEANDER_AUTH_DOMAIN: 'example.invalid',
      FIREBASE_AUTH_EMULATOR_HOST: undefined,
    };
    for (const [key, value] of Object.entries(nativeEnvironment)) {
      const original = process.env[key];
      t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    const { sessionCookieName, sessionId, tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
    const { GET: getMe } = requireTsx('../app/api/me/route.ts', import.meta.url);
    t.mock.method(Object.getPrototypeOf(tenantAuth()), 'getUser', async (uid) => ({
      disabled: false, email: uid === owner ? 'fixture-editor@example.test' : 'fixture-reviewer@example.test', emailVerified: true,
    }));
    const lease = sessionId('fixture-session');
    await client.query('UPDATE "user" SET native_identity=$2,email_verified=true WHERE id=$1',[owner,'fixture/'+owner]);
    await client.query(`INSERT INTO session (id,token,user_id,expires_at,updated_at)
      VALUES ($1,$1,$2,now()+interval '10 minutes',now())`,[lease,owner]);
    const holder = await client.connect();
    let maintenance;
    try {
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE brief_copies IN ACCESS EXCLUSIVE MODE');
      maintenance = maintainCopyRequests();
      let waiting;
      for (let attempt=0; attempt<50; attempt++) {
        ({rows:[waiting]}=await holder.query(`SELECT EXISTS (
          SELECT 1 FROM pg_locks WHERE relation='brief_copies'::regclass AND NOT granted
        ) AS blocked`));
        if(waiting.blocked) break;
        await delay(10);
      }
      assert.ok(waiting?.blocked);
      const response = await getMe(new Request('http://127.0.0.1:3000/api/me', {
        headers: { cookie: sessionCookieName()+'=fixture-session' },
      }));
      assert.equal(response.status,200);
      assert.equal((await response.json()).id,owner);
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
      await maintenance;
    }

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
    const requests = [legacy, current, current];
    const results = await Promise.allSettled(requests.map(submit));
    for (const [index, result] of results.entries()) {
      assert.equal(result.status, 'rejected');
      const checkDeletedCopy = { status: 409, message: /earlier copy is no longer active/ };
      if (result.reason.status === 503) {
        assert.equal(result.reason.headers['Retry-After'], '1');
        await assert.rejects(submit(requests[index]), checkDeletedCopy);
      } else {
        assert.match(result.reason.message, checkDeletedCopy.message);
        assert.equal(result.reason.status, checkDeletedCopy.status);
      }
    }
    const { rows: remaining } = await client.query('SELECT id FROM cards WHERE list_id = $1', [list.id]);
    assert.deepEqual(remaining, [source]);

    const { rows: [destination] } = await client.query('INSERT INTO lists (board_id, name) VALUES ($1, $2) RETURNING id',
      [board.id, 'Legacy destination']);
    const { rows: [deletedCard, deletedThroughList] } = await client.query(
      'INSERT INTO cards (list_id, title, position) VALUES ($1, $2, 0), ($3, $4, 0) RETURNING id',
      [list.id, 'Remove this card', destination.id, 'Remove with its list']);
    const deletedLegacy = [
      { requestId: randomUUID(), title: 'Historic card copy', listId: list.id, copyId: deletedCard.id },
      { requestId: randomUUID(), title: 'Historic list copy', listId: destination.id, copyId: deletedThroughList.id },
    ];
    await client.query(`
      INSERT INTO brief_copies (board_id, request_id, source_id, destination_id, title)
      SELECT $1, gen_random_uuid(), $2, $3, 'Historic retry ' || n FROM generate_series(1, 130) AS n
    `, [board.id, source.id, list.id]);
    for (const { requestId, listId, title, copyId } of deletedLegacy) {
      await client.query(`
        INSERT INTO brief_copies (board_id, request_id, source_id, destination_id, title, copy_id)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [board.id, requestId, source.id, listId, title, copyId]);
    }
    const origin = 'http://127.0.0.1:3000';
    const apiRequest = (path, method, data, cookie = 'fixture-session') => new Request(origin + path, {
      method, headers: { origin, 'content-type': 'application/json', cookie: sessionCookieName()+'='+cookie },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal((await deleteCard(apiRequest('/api/cards/' + deletedCard.id, 'DELETE'),
      { params: Promise.resolve({cardId: deletedCard.id}) })).status, 204);
    assert.equal((await deleteList(apiRequest('/api/lists/' + destination.id, 'DELETE'),
      { params: Promise.resolve({listId: destination.id}) })).status, 204);
    const { rows: scrubbed } = await client.query('SELECT source_id, destination_id, title, copy_id FROM brief_copies WHERE request_id=ANY($1::uuid[])',
      [deletedLegacy.map(({requestId}) => requestId)]);
    assert.equal(scrubbed.length, 2);
    for (const row of scrubbed) {
      assert.equal(row.source_id, clearedCopyRequestId);
      assert.equal(row.destination_id, clearedCopyRequestId);
      assert.equal(row.copy_id, null);
      assert.match(row.title, /\|[0-9a-f]{64}$/);
    }
    const replay = ({requestId, title, listId}) => copyCard(apiRequest('/api/cards/' + source.id + '/copy', 'POST',
      { requestId, title, listId }), { params: Promise.resolve({cardId: source.id}) });
    for (const entry of deletedLegacy) {
      assert.equal((await replay(entry)).status, 409);
    }

    const transition = { requestId: randomUUID(), title: 'Copy made during rolling upgrade', listId: list.id };
    const compatibility = process.env.CADENCE_COPY_RETRY_COMPATIBILITY;
    let transitionId;
    try {
      process.env.CADENCE_COPY_RETRY_COMPATIBILITY = 'legacy';
      const response = await replay(transition);
      assert.equal(response.status, 201);
      transitionId = (await response.json()).card.id;
      const { rows: [legacyRecord] } = await client.query(
        'SELECT source_id, destination_id, title, copy_id FROM brief_copies WHERE request_id=$1', [transition.requestId]);
      assert.deepEqual(legacyRecord, {
        source_id: source.id, destination_id: list.id, title: transition.title, copy_id: transitionId,
      });
      await assert.rejects(exec(process.execPath, ['.neander/scrub-copy-retries.mjs']), /Retire legacy application revisions/);
    } finally {
      if (compatibility === undefined) delete process.env.CADENCE_COPY_RETRY_COMPATIBILITY;
      else process.env.CADENCE_COPY_RETRY_COMPATIBILITY = compatibility;
    }

    for (const expected of [131, 0]) {
      const { stdout } = await exec(process.execPath, ['.neander/scrub-copy-retries.mjs']);
      assert.match(stdout, new RegExp(`Converted ${expected} legacy Cadence copy retries`));
    }
    const { rows: [legacyRemaining] } = await client.query('SELECT count(*)::int AS count FROM brief_copies WHERE source_id<>$1',
      [clearedCopyRequestId]);
    assert.equal(legacyRemaining.count, 0);
    const transitioned = await replay(transition);
    assert.equal(transitioned.status, 200);
    assert.equal((await transitioned.json()).card.id, transitionId);
    const expired = { requestId: randomUUID(), title: 'Active copy across expiry', listId: list.id };
    const createdResponse = await replay(expired);
    assert.equal(createdResponse.status, 201);
    const activeCopy = (await createdResponse.json()).card;
    const cardCount = async () => (await client.query('SELECT count(*)::int AS count FROM cards WHERE list_id=$1', [list.id])).rows[0].count;
    const getMarker = async () => (await client.query('SELECT source_id, destination_id, title, copy_id FROM brief_copies WHERE board_id=$1 AND request_id=$2', [board.id, expired.requestId])).rows[0];
    const beforeExpiryRetry = await cardCount();
    const activeMarker = await getMarker();
    assert.equal(activeMarker.copy_id, activeCopy.id);
    assert.match(activeMarker.title, /\|[0-9a-f]{64}$/);
    const expiry = Date.parse(activeMarker.title.split('|')[0]);
    now = expiry - 1;
    const beforeExpiry = await replay(expired);
    assert.equal(beforeExpiry.status, 200);
    assert.equal((await beforeExpiry.json()).card.id, activeCopy.id);
    // This request is inside the preceding maintenance run's cooldown.
    now = expiry + 1;
    const afterExpiry = await replay(expired);
    assert.equal(afterExpiry.status, 409);
    assert.match((await afterExpiry.json()).error, /copy request has expired/i);
    assert.deepEqual(await getMarker(), activeMarker);
    for (let batch = 0; batch < 3; batch++) {
      now += 60_001;
      await maintainCopyRequests();
    }
    assert.deepEqual(await getMarker(), { source_id: clearedCopyRequestId, destination_id: clearedCopyRequestId, title: expiredCopyRequestState, copy_id: null });
    assert.equal((await replay(expired)).status, 409);
    assert.equal(await cardCount(), beforeExpiryRetry);

    await t.test('copy rejects an oversized legacy card before writing a destination or retry', async () => {
      const { rows: [assignments] } = await client.query(
        'SELECT count(*)::int AS count FROM card_labels WHERE card_id=$1', [oversizedSource.id]);
      assert.equal(assignments.count, 51);
      const requestId = randomUUID();
      const path = '/api/cards/' + oversizedSource.id + '/copy';
      const response = await copyCard(apiRequest(path, 'POST', {
        requestId, title: 'Copy of legacy brief', listId: legacyDestination.id,
      }), { params: Promise.resolve({ cardId: oversizedSource.id }) });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), {
        error: 'Remove labels from this card until it has at most 50 labels, then copy it again.',
      });
      const { rows: destinationCards } = await client.query('SELECT id FROM cards WHERE list_id=$1', [legacyDestination.id]);
      const { rows: retryRecords } = await client.query(
        'SELECT request_id FROM brief_copies WHERE board_id=$1 AND request_id=$2', [legacyBoard.id, requestId]);
      assert.deepEqual(destinationCards, []);
      assert.deepEqual(retryRecords, []);
    });

    await t.test('label capacity serializes concurrent writes and scopes paged reads', async () => {
      const { GET: getCatalog, POST: createLabel } = requireTsx('../app/api/boards/[boardId]/labels/route.ts', import.meta.url);
      const { POST: searchCatalog } = requireTsx('../app/api/boards/[boardId]/labels/search/route.ts', import.meta.url);
      const { GET: getAssignments, POST: assignLabel } = requireTsx('../app/api/cards/[cardId]/labels/route.ts', import.meta.url);
      const { POST: getBoardPage } = requireTsx('../app/api/boards/[boardId]/card-page/route.ts', import.meta.url);
      const { loadBoardPageData } = requireTsx('../server/board-card-page.ts', import.meta.url);
      const { withReadSnapshot } = requireTsx('../server/db.ts', import.meta.url);
      const context = (ids) => ({ params: Promise.resolve(ids) });
      const boardContext = context({ boardId: board.id });
      const cardContext = context({ cardId: source.id });
      const catalogPath = '/api/boards/' + board.id + '/labels';
      const assignmentPath = '/api/cards/' + source.id + '/labels';
      const color = '#336699';

      // Hold the parent row until both route calls have reached their insert.
      async function raceAtCapacity(lockSql, parentId, insertPrefix, writes) {
        const blocker = await client.connect();
        let pending;
        let waiting = 0;
        try {
          await blocker.query('BEGIN');
          await blocker.query(lockSql, [parentId]);
          pending = Promise.all(writes.map(write => write()));
          for (let attempt = 0; attempt < 100; attempt++) {
            const { rows: [row] } = await client.query(`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND starts_with(query, $1)
            `, [insertPrefix]);
            waiting = row.waiting;
            if (waiting === 2) break;
            await delay(10);
          }
        } finally {
          await blocker.query('ROLLBACK');
          blocker.release();
        }
        const responses = await pending;
        assert.equal(waiting, 2);
        assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
      }

      const { rows: [otherBoard] } = await client.query(
        "INSERT INTO boards (owner_id, name) VALUES ($1, 'Catalog capacity fixture') RETURNING id", [owner]);
      await client.query(`
        INSERT INTO labels (board_id, name, color)
        SELECT $1, 'Catalog fixture ' || n, $2 FROM generate_series(1, 249) n
      `, [otherBoard.id, color]);
      await raceAtCapacity('SELECT id FROM boards WHERE id=$1 FOR NO KEY UPDATE', otherBoard.id,
        'insert into "labels"', ['Catalog race A', 'Catalog race B'].map(name => () =>
          createLabel(apiRequest('/api/boards/' + otherBoard.id + '/labels', 'POST', { name, color }),
            context({ boardId: otherBoard.id }))));
      const catalogCount = async (id) => (await client.query(
        'SELECT count(*)::int AS count FROM labels WHERE board_id=$1', [id])).rows[0].count;
      assert.equal(await catalogCount(otherBoard.id), 250);

      const { rows: candidates } = await client.query(`
        INSERT INTO labels (board_id, name, color)
        SELECT $1, 'Assignment fixture ' || n, $2 FROM generate_series(1, 51) n RETURNING id
      `, [board.id, color]);
      await client.query('INSERT INTO card_labels (card_id, label_id) SELECT $1, unnest($2::uuid[])',
        [source.id, candidates.slice(0, 49).map(({ id }) => id)]);
      await raceAtCapacity('SELECT id FROM cards WHERE id=$1 FOR NO KEY UPDATE', source.id,
        'insert into "card_labels"', candidates.slice(49).map(({ id }) => () =>
          assignLabel(apiRequest(assignmentPath, 'POST', { labelId: id }), cardContext)));
      const assignmentCount = async (id) => (await client.query(
        'SELECT count(*)::int AS count FROM card_labels WHERE card_id=$1', [id])).rows[0].count;
      assert.equal(await assignmentCount(source.id), 50);
      assert.equal((await assignLabel(apiRequest(assignmentPath, 'POST', { labelId: candidates[0].id }), cardContext)).status, 201);
      const before = await catalogCount(board.id);
      assert.ok(before < 250);
      const rejected = await createLabel(apiRequest(catalogPath, 'POST',
        { cardId: source.id, name: 'Rejected atomic fixture', color }), boardContext);
      assert.equal(rejected.status, 409);
      assert.equal(await catalogCount(board.id), before);
      assert.equal(await assignmentCount(source.id), 50);

      const reviewer = 'label-fixture-reviewer';
      const reviewerCookie = 'reviewer-fixture-session';
      const reviewerLease = sessionId(reviewerCookie);
      await client.query(`
        INSERT INTO "user" (id, name, email, email_verified, native_identity)
        VALUES ($1, 'Fixture Reviewer', 'fixture-reviewer@example.test', true, $2)
      `, [reviewer, 'fixture/' + reviewer]);
      await client.query(`INSERT INTO session (id, token, user_id, expires_at, updated_at)
        VALUES ($1, $1, $2, now()+interval '10 minutes', now())`, [reviewerLease, reviewer]);
      await client.query('INSERT INTO board_reviewers (board_id, reviewer_id) VALUES ($1, $2)', [board.id, reviewer]);
      const readPage = async (get, path, params, cookie) => {
        const response = await get(apiRequest(path, 'GET', undefined, cookie), params);
        assert.equal(response.status, 200);
        return response.json();
      };
      const catalog = await readPage(getCatalog, catalogPath + '?page=1', boardContext);
      assert.equal(catalog.labels.length, 20);
      assert.equal(catalog.hasNext, true);
      assert.ok(catalog.labels.every(label => label.boardId === board.id));
      const last = await readPage(getCatalog, catalogPath + '?page=3', boardContext);
      assert.equal(last.labels.length, 11);
      assert.equal(last.hasNext, false);
      const search = (query, cookie) => searchCatalog(apiRequest(catalogPath + '/search?page=1', 'POST', { query }, cookie), boardContext);
      const match = await search('assignment fixture 1');
      assert.equal(match.status, 200);
      assert.equal((await match.json()).exact.name, 'Assignment fixture 1');
      const outOfScope = await search('Catalog fixture');
      assert.equal(outOfScope.status, 200);
      assert.deepEqual((await outOfScope.json()).labels, []);
      assert.equal((await search('Assignment fixture', reviewerCookie)).status, 404);
      assert.equal((await getCatalog(apiRequest(catalogPath, 'GET', undefined, reviewerCookie), boardContext)).status, 404);
      const first = await readPage(getAssignments, assignmentPath + '?page=1', cardContext);
      const second = await readPage(getAssignments, assignmentPath + '?page=2', cardContext, reviewerCookie);
      assert.equal(first.labels.length, 20);
      assert.equal(second.labels.length, 20);
      assert.equal(first.hasNext && second.hasNext, true);
      assert.ok(second.labels.every(label => label.boardId === board.id && !first.labels.some(item => item.id === label.id)));

      const omitted = second.labels[0].id;
      const response = await getBoardPage(apiRequest('/api/boards/' + board.id + '/card-page',
        'POST', { labelIds: [omitted] }), boardContext);
      assert.equal(response.status, 200);
      const { columns } = await response.json();
      const cards = columns.flatMap(column => column.cards);
      assert.deepEqual(cards.map(card => card.id), [source.id]);
      assert.deepEqual(cards[0].labels.map(label => label.id), first.labels.map(label => label.id));
      const reviewerBoard = await withReadSnapshot(db => loadBoardPageData(db, board.id, false, 1, {}, 1));
      assert.deepEqual(reviewerBoard.labels, []);
      assert.deepEqual(reviewerBoard.columns.flatMap(column => column.cards).find(card => card.id === source.id).labels, cards[0].labels);
      await client.query('DELETE FROM board_reviewers WHERE board_id=$1', [board.id]);
      assert.equal((await getAssignments(apiRequest(assignmentPath, 'GET', undefined, reviewerCookie), cardContext)).status, 404);

      const copyRequest = { requestId: randomUUID(), title: 'Copy at label capacity', listId: list.id };
      const copiedResponse = await replay(copyRequest);
      assert.equal(copiedResponse.status, 201);
      const { card } = await copiedResponse.json();
      assert.equal(await assignmentCount(card.id), 50);
      assert.equal(card.labels.length, 20);
      const replayed = await replay(copyRequest);
      assert.equal(replayed.status, 200);
      assert.deepEqual((await replayed.json()).card.labels, card.labels);
    });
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
