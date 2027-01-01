import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import EmbeddedPostgres from 'embedded-postgres';
import { require as requireTsx } from 'tsx/cjs/api';

test('managed exchanges enforce admission and lease budgets while preserving sign-in and sign-out', { timeout: 60_000 }, async (t) => {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));

  const directory = await mkdtemp(join(tmpdir(), 'cadence-session-'));
  const password = randomUUID();
  const postgres = new EmbeddedPostgres({
    databaseDir: join(directory, 'db'), user: 'fixture', password, port, postgresFlags: ['-h', '127.0.0.1'],
  });
  let db, pool, started;
  t.after(async () => {
    await pool?.end();
    await db?.end();
    if (started) await postgres.stop();
    await rm(directory, { recursive: true, force: true });
  });
  await postgres.initialise();
  await postgres.start();
  started = true;
  db = postgres.getPgClient('postgres', '127.0.0.1');
  await db.connect();
  await migrate(drizzle(db), { migrationsFolder: 'drizzle' });

  const origin = 'http://127.0.0.1:3000';
  const config = {
    DATABASE_URL: `postgresql://fixture:${password}@127.0.0.1:${port}/postgres`,
    CADENCE_APP_URL: origin,
    NEANDER_AUTH_API_KEY: 'fixture', NEANDER_AUTH_DOMAIN: 'example.invalid',
    NEANDER_AUTH_PROJECT_ID: 'demo-cadence', NEANDER_AUTH_TENANT_ID: 'fixture',
    FIREBASE_AUTH_EMULATOR_HOST: undefined,
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  let now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  const { POST, DELETE } = requireTsx('../app/api/auth/managed/route.ts', import.meta.url);
  const { getAuth, sessionId, tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const { getDb } = requireTsx('../server/db.ts', import.meta.url);
  pool = getDb().$client;
  const native = Object.getPrototypeOf(tenantAuth());
  const releaseVerification = Promise.withResolvers();
  const verificationStarted = Array.from({ length: 8 }, () => Promise.withResolvers());
  const pauseAccount = Promise.withResolvers();
  const accountLookupStarted = Promise.withResolvers();
  let holdSessionAccount = false;
  t.mock.method(native, 'verifyIdToken', async (token, checkRevoked) => {
    assert.equal(checkRevoked, undefined);
    const fixture = Buffer.from(token.split('.')[1], 'base64url').toString('utf8');
    const separate = /^(independent-account|pending-verification-|unverified-account-|disabled-account|revoked-account|changed-account)/.test(fixture);
    const uid = separate ? fixture : 'session-fixture';
    const authTime = fixture === 'stale-token' ? now - 5 * 60_000 : now;
    return { uid, email: uid + '@example.invalid', email_verified: !fixture.startsWith('unverified-account-'), auth_time: Math.floor(authTime / 1000) };
  });
  let changingAccountReads = 0;
  const verified = t.mock.method(native, 'getUser', async uid => {
    if (uid.startsWith('pending-verification-')) {
      verificationStarted[Number(uid.at(-1))]?.resolve();
      await releaseVerification.promise;
      return { disabled: true };
    }
    if (uid === 'session-fixture' && holdSessionAccount) {
      accountLookupStarted.resolve();
      await pauseAccount.promise;
      return { disabled: true };
    }
    if (uid === 'revoked-account') return { disabled: false, email: uid + '@example.invalid', emailVerified: true, tokensValidAfterTime: new Date(now + 1000).toISOString() };
    if (uid === 'changed-account' && ++changingAccountReads === 2) return {
      disabled: false, email: 'new-account@example.invalid', emailVerified: true,
    };
    return { disabled: uid === 'disabled-account', email: uid + '@example.invalid', emailVerified: true };
  });
  const path = origin + '/api/auth/managed';
  const fixtureToken = value => ['fixture-header', value, 'fixture-signature'].map(part => Buffer.from(part).toString('base64url')).join('.');
  const sendToken = idToken => POST(new Request(path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ idToken }),
  }));
  const exchange = value => sendToken(fixtureToken(value));
  const cookie = response => response.headers.get('set-cookie')?.split(';')[0];
  const signedIn = value => getAuth().api.getSession({ headers: new Headers({ cookie: value }) });
  const counts = async () => (await db.query(`SELECT
    (SELECT count(*)::int FROM session) AS leases,
    (SELECT count(*)::int FROM verification WHERE identifier LIKE 'cadence-session:%') AS issuances`)).rows[0];

  const repeated = await Promise.all(Array.from({ length: 4 }, () => exchange('first-fixture-token')));
  assert.deepEqual(repeated.map(response => response.status).sort(), [200, 409, 409, 409]);
  const first = repeated.find(response => response.ok);
  assert.ok(await signedIn(cookie(first)));
  assert.equal((await exchange('first-fixture-token')).status, 409);
  const nonCanonical = await sendToken(fixtureToken('first-fixture-token') + '=');
  assert.equal(nonCanonical.status, 400);
  assert.equal(cookie(nonCanonical), undefined);
  assert.deepEqual(await counts(), { leases: 1, issuances: 1 });
  const verifiedBeforeStale = verified.mock.callCount();
  assert.equal((await exchange('stale-token')).status, 401);
  assert.equal(verified.mock.callCount(), verifiedBeforeStale);
  assert.equal((await exchange('disabled-account')).status, 401);
  for (const subject of ['revoked-account', 'changed-account']) {
    const reduced = await exchange(subject);
    assert.equal(reduced.status, 401);
    assert.equal(cookie(reduced), undefined);
    assert.deepEqual(await counts(), { leases: 1, issuances: 1 });
  }
  assert.equal(changingAccountReads, 2);

  const lookupCount = verified.mock.callCount();
  const unverified = Array.from({ length: 8 }, (_, index) => exchange(`unverified-account-${index}`));
  const [verifiedResponse, ...unverifiedResponses] = await Promise.all([
    exchange('independent-account-after-verification'), ...unverified,
  ]);
  assert.equal(verifiedResponse.status, 200);
  assert.deepEqual(unverifiedResponses.map(response => response.status), Array(8).fill(428));
  assert.ok(unverifiedResponses.every(response => cookie(response) === undefined));
  assert.deepEqual(verified.mock.calls.slice(lookupCount).map(call => call.arguments[0]),
    Array(2).fill('independent-account-after-verification'));
  assert.ok(await signedIn(cookie(verifiedResponse)));
  assert.equal((await DELETE(new Request(path, {method: 'DELETE', headers: {origin, cookie: cookie(verifiedResponse)}}))).status, 200);
  await db.query("DELETE FROM verification WHERE identifier = 'cadence-session:fixture/independent-account-after-verification'");


  holdSessionAccount = true;
  const heldAccount = exchange('pending-same-account');
  try {
    await Promise.race([accountLookupStarted.promise, heldAccount]);
    assert.equal((await exchange('pending-same-account')).status, 409);
    assert.deepEqual((await Promise.all(Array.from({length:8}, (_, index) => exchange(`same-account-${index}`))))
      .map(response => response.status), Array(8).fill(429));
    const independent = await exchange('independent-account-during-verification');
    assert.equal(independent.status, 200);
    assert.ok(await signedIn(cookie(independent)));
    assert.equal((await DELETE(new Request(path, {method: 'DELETE', headers: {origin, cookie: cookie(independent)}}))).status, 200);
    await db.query("DELETE FROM verification WHERE identifier = 'cadence-session:fixture/independent-account-during-verification'");
  } finally {
    holdSessionAccount = false;
    pauseAccount.resolve();
  }
  assert.equal((await heldAccount).status, 401);

  const waitingVerification = verificationStarted.map((_, index) => exchange(`pending-verification-${index}`));
  try {
    await Promise.race([Promise.all(verificationStarted.map(started => started.promise)), Promise.all(waitingVerification)]);
    const callsBeforeOverflow = verified.mock.callCount();
    assert.equal((await exchange('verification-overflow')).status, 429);
    assert.equal(verified.mock.callCount(), callsBeforeOverflow);
  } finally {
    releaseVerification.resolve();
  }
  assert.deepEqual((await Promise.all(waitingVerification)).map(response => response.status), Array(8).fill(401));

  now += 1;
  await db.query(`
    CREATE FUNCTION hold_fixture_issuance() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND native_identity = 'fixture/session-fixture') THEN
        PERFORM pg_advisory_xact_lock(3110230);
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER hold_fixture_issuance BEFORE INSERT ON session
      FOR EACH ROW EXECUTE FUNCTION hold_fixture_issuance();
  `);
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(3110230)');
  const pausedIssuance = exchange('fresh-fixture-0');
  try {
    let insertWaiting = false;
    for (let attempt = 0; attempt < 100 && !insertWaiting; attempt++) {
      const result = await db.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 3110230 AND NOT granted");
      insertWaiting = result.rowCount > 0;
      if (!insertWaiting) await delay(25);
    }
    assert.ok(insertWaiting, 'The first issuance is paused in PostgreSQL');
    assert.equal((await exchange('fresh-fixture-0')).status, 409);
    assert.deepEqual((await Promise.all(Array.from({ length: 8 }, (_, index) => exchange(`parallel-issuance-${index}`))))
      .map(response => response.status), Array(8).fill(429));
    assert.equal(pool.waitingCount, 0);
    const independent = await exchange('independent-account-during-issuance');
    assert.equal(independent.status, 200, 'An independent identity signs in while issuance is paused');
    assert.ok(await signedIn(cookie(independent)));
    assert.equal((await DELETE(new Request(path, { method: 'DELETE', headers: { origin, cookie: cookie(independent) } }))).status, 200);
  } finally {
    await db.query('ROLLBACK');
  }
  await db.query("DELETE FROM verification WHERE identifier = 'cadence-session:fixture/independent-account-during-issuance'");
  const issued = [await pausedIssuance];
  for (let index = 1; index < 7; index++) issued.push(await exchange(`fresh-fixture-${index}`));
  assert.deepEqual(issued.map(response => response.status), Array(7).fill(200));
  assert.deepEqual(await counts(), { leases: 5, issuances: 8 });
  assert.equal(await signedIn(cookie(first)), null);

  const activeIndex = (await Promise.all(issued.map(response => response.ok && signedIn(cookie(response))))).findIndex(Boolean);
  assert.ok(activeIndex >= 0);
  const active = cookie(issued[activeIndex]);
  const signedOut = await DELETE(new Request(path, { method: 'DELETE', headers: { origin, cookie: active } }));
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/i);
  assert.equal(await signedIn(active), null);
  assert.equal((await exchange(`fresh-fixture-${activeIndex}`)).status, 409);
  for (let index = 0; index < 7; index++) assert.equal((await exchange(`later-fixture-${index}`)).status, 429);
  assert.deepEqual(await counts(), { leases: 4, issuances: 8 });

  const completeBodies = Promise.withResolvers();
  const reading = Array.from({length:8}, () => Promise.withResolvers());
  const readingRequests = reading.map(started => POST(new Request(path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, duplex: 'half',
    body: new ReadableStream({
      async pull(controller) {
        started.resolve();
        await completeBodies.promise;
        controller.close();
      },
    }, {highWaterMark:0}),
  })));
  let independent;
  try {
    await Promise.race([Promise.all(reading.map(started => started.promise)), Promise.all(readingRequests)]);
    independent = await exchange('independent-account');
  } finally {
    completeBodies.resolve();
  }
  assert.deepEqual((await Promise.all(readingRequests)).map(response => response.status), Array(8).fill(400));
  assert.equal(independent.status, 200);
  assert.ok(await signedIn(cookie(independent)));
  assert.equal((await DELETE(new Request(path, { method: 'DELETE', headers: { origin, cookie: cookie(independent) } }))).status, 200);
  await db.query("DELETE FROM verification WHERE identifier = 'cadence-session:fixture/independent-account'");

  now += 5 * 24 * 60 * 60 * 1000 + 1000;
  const fresh = await exchange('renewed-fixture-token');
  assert.equal(fresh.status, 200);
  assert.ok(await signedIn(cookie(fresh)));
  assert.deepEqual(await counts(), { leases: 1, issuances: 1 });
  clock.mock.restore();

  await t.test('live session validation coalesces provider calls and enforces shared budgets', async (t) => {
    const { GET } = requireTsx('../app/api/me/route.ts', import.meta.url);
    const { GET: getBoards } = requireTsx('../app/api/boards/route.ts', import.meta.url);
    const fixtureEmail = uid => uid + '@example.invalid';
    const lease = async (uid, suffix = '', createdAt = '2026-01-02') => {
      const token = uid + suffix;
      await db.query(`INSERT INTO "user" (id, name, email, email_verified, native_identity)
        VALUES ($1, $1, $2, true, $3) ON CONFLICT DO NOTHING`, [uid, fixtureEmail(uid), 'fixture/' + uid]);
      await db.query(`INSERT INTO session (id, token, user_id, created_at, updated_at, expires_at)
        VALUES ($1, $1, $2, $3::timestamp, $3::timestamp, '2099-01-01')`, [sessionId(token), uid, createdAt]);
      return 'cadence.fixture.session=' + token;
    };
    const me = cookie => GET(new Request(origin + '/api/me', { headers: { cookie } }));
    const editor = await lease('lookup-editor');
    const olderLease = await lease('lookup-editor', '-old', '2026-01-01');
    const independent = await lease('lookup-independent');
    const held = Promise.withResolvers();
    const editorEntered = Promise.withResolvers();
    const allLeasesRead = Promise.withResolvers();
    const burstSize = 12;
    let burstLeasesRead = 0;
    const query = pool.query.bind(pool);
    const observeReads = t.mock.method(pool, 'query', async (statement, params) => {
      const result = await query(statement, params);
      if (params?.[0] === sessionId('lookup-editor-old') && ++burstLeasesRead === burstSize) allLeasesRead.resolve();
      return result;
    });
    const defaultUser = uid => ({ email: fixtureEmail(uid), emailVerified: true, disabled: false });
    let editorState = { tokensValidAfterTime: '2026-01-01T12:00:00Z' };
    let holdEditor = true;
    const getUser = uid => {
      if (uid !== 'lookup-editor') return defaultUser(uid);
      return { ...defaultUser(uid), ...editorState };
    };
    const lookup = t.mock.method(native, 'getUser', async uid => {
      if (uid === 'lookup-editor' && holdEditor) {
        editorEntered.resolve();
        await held.promise;
      }
      return getUser(uid);
    });

    const firstLookup = me(editor);
    let burst = [];
    try {
      await Promise.race([editorEntered.promise, firstLookup]);
      burst = Array.from({ length: burstSize }, () => me(olderLease));
      await allLeasesRead.promise;
      assert.equal((await me(independent)).status, 200);
      assert.equal(lookup.mock.calls.filter(call => call.arguments[0] === 'lookup-editor').length, 1);
    } finally {
      holdEditor = false;
      held.resolve();
      observeReads.mock.restore();
    }
    assert.equal((await firstLookup).status, 200);
    assert.deepEqual((await Promise.all(burst)).map(response => response.status), Array(burstSize).fill(401));
    assert.equal(lookup.mock.calls.filter(call => call.arguments[0] === 'lookup-editor').length, 1);

    const budgetId = 'cadence-live-validation:fixture';
    await db.query("UPDATE verification SET expires_at = '2099-01-01' WHERE id = $1", [budgetId]);
    for (const state of [{ disabled: true }, { emailVerified: false }, { tokensValidAfterTime: '2026-01-03T00:00:00Z' }]) {
      editorState = state;
      assert.equal((await me(editor)).status, 401, 'Completed provider results are not reused');
    }
    editorState = {};
    for (let call = 4; call < 32; call++) assert.equal((await me(editor)).status, 200);
    const editorCalls = () => lookup.mock.calls.filter(call => call.arguments[0] === 'lookup-editor').length;
    assert.equal(editorCalls(), 32);
    const limited = await me(olderLease);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '5');
    assert.equal(editorCalls(), 32);
    assert.equal((await me(independent)).status, 200);

    const third = await lease('lookup-third');
    await db.query(`UPDATE verification SET value = jsonb_set(value::jsonb, '{total}', '159')::text
      WHERE id = $1`, [budgetId]);
    const beforeTenantLimit = lookup.mock.callCount();
    const finalAdmissions = await Promise.all([me(independent), me(third)]);
    assert.deepEqual(finalAdmissions.map(response => response.status).sort(), [200, 429]);
    assert.equal(lookup.mock.callCount(), beforeTenantLimit + 1);
    const boards = await getBoards(new Request(origin + '/api/boards', { headers: { cookie: third } }));
    assert.equal(boards.status, 429);
    assert.equal(boards.headers.get('retry-after'), '5');

    await db.query("UPDATE verification SET expires_at = now() - interval '1 second' WHERE id = $1", [budgetId]);
    assert.equal((await me(editor)).status, 200, 'An elapsed window restores admission');

    const slots = Array.from({ length: 8 }, (_, index) => 'lookup-held-' + index);
    const cookies = [];
    for (const uid of slots) cookies.push(await lease(uid));
    const allSlotsHeld = Promise.withResolvers();
    const releaseSlots = Promise.withResolvers();
    let slotsEntered = 0;
    lookup.mock.mockImplementation(async uid => {
      if (slots.includes(uid)) {
        if (++slotsEntered === slots.length) allSlotsHeld.resolve();
        await releaseSlots.promise;
      }
      return getUser(uid);
    });
    const pending = cookies.map(me);
    try {
      await Promise.race([allSlotsHeld.promise, ...pending]);
      assert.equal(slotsEntered, slots.length);
      assert.equal((await me(independent)).status, 429);
    } finally {
      releaseSlots.resolve();
    }
    assert.deepEqual((await Promise.all(pending)).map(response => response.status), Array(slots.length).fill(200));
    assert.equal((await me(independent)).status, 200, 'Completed calls free their slots');
  });
});
