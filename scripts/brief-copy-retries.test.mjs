import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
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
    t.mock.method(Object.getPrototypeOf(tenantAuth()), 'getUser', async id => ({
      disabled: false, email: id === owner ? 'fixture-editor@example.test' : 'fixture-reviewer@example.test', emailVerified: true,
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
    const results = await Promise.allSettled([submit(legacy), submit(current), submit(current)]);
    for (const result of results) {
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason.status, 409);
      assert.match(result.reason.message, /earlier copy is no longer active/);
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

    await t.test('label capacities and board reads preserve owner and reviewer scope', async () => {
      const { boardLabelLimit, cardLabelLimit } = requireTsx('../server/label-limits.ts', import.meta.url);
      const { labelsPerPage, loadBoardPageData } = requireTsx('../server/board-card-page.ts', import.meta.url);
      const { labelSelectionLimit } = requireTsx('../lib/board-filters.ts', import.meta.url);
      const { GET: getCatalog, POST: createLabel } = requireTsx('../app/api/boards/[boardId]/labels/route.ts', import.meta.url);
      const { POST: searchCatalog } = requireTsx('../app/api/boards/[boardId]/labels/search/route.ts', import.meta.url);
      const { GET: getAssigned, POST: assignLabel, DELETE: removeLabel } = requireTsx('../app/api/cards/[cardId]/labels/route.ts', import.meta.url);
      const { POST: getCardPage } = requireTsx('../app/api/boards/[boardId]/card-page/route.ts', import.meta.url);
      const reviewer = 'fixture-reviewer';
      const reviewerCookie = 'fixture-reviewer-session';
      const catalogPath = '/api/boards/' + board.id + '/labels';
      const cardLabelsPath = '/api/cards/' + source.id + '/labels';
      const cardPagePath = '/api/boards/' + board.id + '/card-page';
      const boardContext = { params: Promise.resolve({ boardId: board.id }) };
      const cardContext = { params: Promise.resolve({ cardId: source.id }) };
      const requestLabel = (name, cardId) =>
        createLabel(apiRequest(catalogPath, 'POST', { name, color: '#336699', cardId }), boardContext);
      const requestAssignment = labelId =>
        assignLabel(apiRequest(cardLabelsPath, 'POST', { labelId }), cardContext);
      const catalog = () => getCatalog(apiRequest(catalogPath, 'GET'), boardContext);
      const search = (body, cookie) => searchCatalog(apiRequest(catalogPath + '/search', 'POST', body, cookie), boardContext);
      const assignedPage = (after, cookie) =>
        getAssigned(apiRequest(cardLabelsPath + '?after=' + after, 'GET', undefined, cookie), cardContext);
      const catalogCount = async () => (await client.query('SELECT count(*)::int AS count FROM labels WHERE board_id=$1',
        [board.id])).rows[0].count;
      const assignments = async cardId => (await client.query(
        'SELECT label_id FROM card_labels WHERE card_id=$1 ORDER BY label_id', [cardId])).rows.map(row => row.label_id);

      await client.query(`INSERT INTO "user" (id,name,email,email_verified,native_identity)
        VALUES ($1, 'Fixture Reviewer', 'fixture-reviewer@example.test', true, $2)`, [reviewer, 'fixture/' + reviewer]);
      await client.query(`INSERT INTO session (id,token,user_id,expires_at,updated_at)
        VALUES ($1,$1,$2,$3,now())`, [sessionId(reviewerCookie), reviewer, new Date(now + 600_000)]);
      await client.query('INSERT INTO board_reviewers (board_id,reviewer_id) VALUES ($1,$2)', [board.id, reviewer]);
      const { rows: [otherBoard] } = await client.query(
        "INSERT INTO boards (owner_id,name) VALUES ($1,'Reviewer Board') RETURNING id", [reviewer]);
      const { rows: [otherLabel] } = await client.query(
        "INSERT INTO labels (board_id,name,color) VALUES ($1,'Other board label','#336699') RETURNING id", [otherBoard.id]);
      const { rows: fixtureLabels } = await client.query(`
        INSERT INTO labels (board_id,name,color)
        SELECT $1,'Fixture label ' || lpad(n::text,4,'0'),'#336699' FROM generate_series(1,$2::int) n
        RETURNING id,name
      `, [board.id, boardLabelLimit - 2]);
      await client.query('INSERT INTO card_labels (card_id,label_id) SELECT $1,unnest($2::uuid[])',
        [source.id, fixtureLabels.slice(0, cardLabelLimit - 1).map(label => label.id)]);

      const competingAssignments = await Promise.all([
        requestAssignment(fixtureLabels[cardLabelLimit - 1].id),
        requestLabel('Attached fixture label', source.id),
      ]);
      assert.deepEqual(competingAssignments.map(response => response.status).sort(), [201, 409]);
      const atCardLimit = await assignments(source.id);
      assert.equal(atCardLimit.length, cardLabelLimit);
      assert.equal(await catalogCount(), boardLabelLimit - (competingAssignments[1].status === 201 ? 1 : 2));
      assert.equal((await requestAssignment(atCardLimit[0])).status, 201);
      if (await catalogCount() < boardLabelLimit - 1) {
        assert.equal((await requestLabel('Catalog fixture label')).status, 201);
      }
      const competingCreates = await Promise.all([requestLabel('Catalog candidate A'), requestLabel('Catalog candidate B')]);
      assert.deepEqual(competingCreates.map(response => response.status).sort(), [201, 409]);
      assert.equal(await catalogCount(), boardLabelLimit);
      const atCatalogLimit = await catalog();
      assert.equal(atCatalogLimit.status, 200);
      assert.equal((await atCatalogLimit.json()).length, boardLabelLimit);

      const atLimitCopy = await replay({ requestId: randomUUID(), title: 'Fixture copy at capacity', listId: list.id });
      assert.equal(atLimitCopy.status, 201);
      assert.deepEqual(await assignments((await atLimitCopy.json()).card.id), atCardLimit);

      const { rows: [extraLabel] } = await client.query(
        "INSERT INTO labels (board_id,name,color) VALUES ($1,'ZZZ fixture label','#336699') RETURNING id", [board.id]);
      await client.query('INSERT INTO card_labels (card_id,label_id) VALUES ($1,$2)', [source.id, extraLabel.id]);
      const overCatalogLimit = await catalog();
      assert.equal(overCatalogLimit.status, 200);
      const visibleCatalog = await overCatalogLimit.json();
      assert.equal(visibleCatalog.length, boardLabelLimit);
      assert.ok(visibleCatalog.every(label => label.boardId === board.id && label.id !== extraLabel.id));
      const foundExtra = await search({ query: 'zzz fixture label' });
      assert.equal(foundExtra.status, 200);
      const result = await foundExtra.json();
      assert.deepEqual(result.labels.map(label => label.id), [extraLabel.id]);
      assert.equal(result.exact.id, extraLabel.id);
      assert.equal(result.next, null);
      const firstCatalogPage = await (await search({ query: 'fixture' })).json();
      assert.equal(firstCatalogPage.labels.length, 20);
      assert.ok(firstCatalogPage.next);
      const nextCatalogPage = await (await search({ query: 'fixture', after: firstCatalogPage.next })).json();
      assert.equal(nextCatalogPage.labels.length, 20);
      assert.ok(nextCatalogPage.labels.every(label => label.boardId === board.id && label.id > firstCatalogPage.next));
      assert.deepEqual((await (await search({ query: 'Other board label' })).json()).labels, []);
      assert.equal((await search({ query: 'fixture', after: firstCatalogPage.next }, reviewerCookie)).status, 404);
      assert.equal((await search({ after: 'invalid-cursor' })).status, 400);
      assert.equal((await requestLabel('Over-capacity fixture label')).status, 409);
      assert.equal((await requestAssignment(fixtureLabels.at(-1).id)).status, 409);
      assert.equal((await replay({ requestId: randomUUID(), title: 'Fixture copy above capacity', listId: list.id })).status, 409);

      const allAssignments = await assignments(source.id);
      assert.equal(allAssignments.length, cardLabelLimit + 1);
      const cursor = allAssignments[cardLabelLimit - 1];
      const omitted = allAssignments.at(-1);
      for (const cookie of [undefined, reviewerCookie]) {
        const response = await getAssigned(apiRequest(cardLabelsPath, 'GET', undefined, cookie), cardContext);
        assert.equal(response.status, 200);
        const assigned = await response.json();
        assert.deepEqual(assigned.map(label => label.id), allAssignments.slice(0, cardLabelLimit));
        assert.ok(assigned.every(label => label.boardId === board.id));
        const first = await (await assignedPage('', cookie)).json();
        assert.deepEqual(first.labels, assigned);
        assert.equal(first.next, cursor);
        const later = await assignedPage(first.next, cookie);
        assert.equal(later.status, 200);
        const last = await later.json();
        assert.deepEqual(last.labels.map(label => label.id), [omitted]);
        assert.equal(last.labels[0].boardId, board.id);
        assert.equal(last.next, null);
      }
      assert.equal((await assignedPage('invalid-cursor')).status, 400);
      const selected = fixtureLabels.slice(-(labelSelectionLimit - 3)).map(label => label.id);
      const page = await getCardPage(apiRequest(cardPagePath, 'POST', {
        labelPage: 2, labelIds: [...selected, omitted, extraLabel.id, otherLabel.id],
      }), boardContext);
      assert.equal(page.status, 200);
      const data = await page.json();
      assert.ok(data.labels.length <= labelsPerPage + labelSelectionLimit);
      assert.deepEqual(data.labelPagination, { page: 2, hasNext: true });
      assert.ok(data.labels.some(label => label.id === extraLabel.id));
      assert.ok(!data.labels.some(label => label.id === otherLabel.id));
      const sourceOnPage = data.columns.flatMap(column => column.cards).find(card => card.id === source.id);
      assert.deepEqual(sourceOnPage?.labels.map(label => label.id), allAssignments.slice(0, cardLabelLimit));
      assert.equal((await getCardPage(apiRequest(cardPagePath, 'POST', {}, reviewerCookie), boardContext)).status, 404);
      assert.equal((await getCatalog(apiRequest(catalogPath, 'GET', undefined, reviewerCookie), boardContext)).status, 404);
      assert.equal((await assignLabel(apiRequest(cardLabelsPath, 'POST', { labelId: allAssignments[0] }, reviewerCookie),
        cardContext)).status, 404);

      await client.query('UPDATE cards SET archived=true WHERE id=$1', [source.id]);
      assert.equal((await getAssigned(apiRequest(cardLabelsPath, 'GET', undefined, reviewerCookie), cardContext)).status, 404);
      assert.equal((await getAssigned(apiRequest(cardLabelsPath, 'GET'), cardContext)).status, 200);
      assert.equal((await assignedPage(cursor, reviewerCookie)).status, 404);
      assert.equal((await assignedPage(cursor)).status, 200);
      const reviewerData = await loadBoardPageData(db, board.id, false, 1, { labelIds: [otherLabel.id] }, 1);
      assert.deepEqual(reviewerData.labels, []);
      assert.ok(reviewerData.columns.flatMap(column => column.cards).every(card => card.id !== source.id));
      await client.query('UPDATE cards SET archived=false WHERE id=$1', [source.id]);
      await client.query('DELETE FROM board_reviewers WHERE board_id=$1 AND reviewer_id=$2', [board.id, reviewer]);
      assert.equal((await assignedPage(cursor, reviewerCookie)).status, 404);

      assert.equal((await removeLabel(apiRequest(cardLabelsPath, 'DELETE', { labelId: omitted }), cardContext)).status, 204);
      const afterRemoval = await replay({ requestId: randomUUID(), title: 'Fixture copy after removing a legacy label', listId: list.id });
      assert.equal(afterRemoval.status, 201);
      assert.deepEqual(await assignments((await afterRemoval.json()).card.id), allAssignments.slice(0, cardLabelLimit));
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
