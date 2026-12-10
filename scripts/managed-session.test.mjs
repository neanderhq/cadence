import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
  const { getAuth, tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const { getDb } = requireTsx('../server/db.ts', import.meta.url);
  pool = getDb().$client;
  const native = Object.getPrototypeOf(tenantAuth());
  const verified = t.mock.method(native, 'verifyIdToken', async token => {
    const fixture = Buffer.from(token.split('.')[1], 'base64url').toString('utf8');
    const uid = fixture === 'independent-account' ? fixture : 'session-fixture';
    return { uid, email: uid + '@example.invalid', auth_time: Math.floor(now / 1000) };
  });
  t.mock.method(native, 'getUser', async () => ({ disabled: false }));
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
    (SELECT count(*)::int FROM verification) AS issuances`)).rows[0];

  const repeated = await Promise.all(Array.from({ length: 4 }, () => exchange('first-fixture-token')));
  assert.deepEqual(repeated.map(response => response.status).sort(), [200, 409, 409, 409]);
  const first = repeated.find(response => response.ok);
  assert.ok(await signedIn(cookie(first)));
  assert.equal((await exchange('first-fixture-token')).status, 409);
  const nonCanonical = await sendToken(fixtureToken('first-fixture-token') + '=');
  assert.equal(nonCanonical.status, 400);
  assert.equal(cookie(nonCanonical), undefined);
  assert.deepEqual(await counts(), { leases: 1, issuances: 1 });

  now += 1;
  const concurrent = await Promise.all(Array.from({ length: 9 }, (_, index) => exchange(`fresh-fixture-${index}`)));
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 200, 200, 200, 200, 200, 200, 429, 429]);
  assert.equal(verified.mock.callCount(), 13, 'The ninth concurrent request cannot enter verification');
  assert.deepEqual(await counts(), { leases: 5, issuances: 8 });
  assert.equal(await signedIn(cookie(first)), null);

  const activeIndex = (await Promise.all(concurrent.map(response => response.ok && signedIn(cookie(response))))).findIndex(Boolean);
  assert.ok(activeIndex >= 0);
  const active = cookie(concurrent[activeIndex]);
  const signedOut = await DELETE(new Request(path, { method: 'DELETE', headers: { origin, cookie: active } }));
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/i);
  assert.equal(await signedIn(active), null);
  assert.equal((await exchange(`fresh-fixture-${activeIndex}`)).status, 409);
  for (let index = 0; index < 7; index++) assert.equal((await exchange(`later-fixture-${index}`)).status, 429);
  assert.equal(verified.mock.callCount(), 21, 'The saturated account cannot exceed its issuance limit');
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
});
