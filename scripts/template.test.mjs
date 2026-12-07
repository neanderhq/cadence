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
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { require as requireTsx } from 'tsx/cjs/api';
import { sampleData, sampleDueDate, seed } from '../.neander/seed.mjs';

test('login and signup render POST forms with submission disabled before hydration', async () => {
  const { AppRouterContext } = requireTsx('next/dist/shared/lib/app-router-context.shared-runtime', import.meta.url);
  const { default: LoginPage } = requireTsx('../app/login/page.tsx', import.meta.url);
  const { default: SignupPage } = requireTsx('../app/signup/page.tsx', import.meta.url);

  for (const [path, page] of [
    ['/login', await LoginPage({ searchParams: Promise.resolve({}) })],
    ['/signup', SignupPage()],
  ]) {
    const markup = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} }, page));
    const form = markup.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0];
    assert.ok(form, `${path} renders a form`);
    assert.match(form, /^<form\b[^>]*\smethod="post"/, `${path} keeps native form data out of the URL`);
    assert.doesNotMatch(form, /\sformmethod=/i, `${path} preserves the form method on submit`);
    assert.match(form, /<button\b[^>]*\stype="submit"[^>]*\sdisabled=""/, `${path} blocks submission until hydration`);
  }
});

test('seed rejects missing database configuration before connecting', async () => {
  await assert.rejects(seed({}), /DATABASE_URL/);
});

test('sample cards reference real lists and labels', () => {
  assert.equal(sampleData.lists.length, 5);
  assert.equal(sampleData.cards.length, 8);
  for (const card of sampleData.cards) {
    assert.ok(sampleData.lists.includes(card.list));
    for (const label of card.labels) assert.ok(sampleData.labels.some(value => value.name === label));
  }
});

test('sample due dates use UTC across month and year boundaries', () => {
  assert.equal(sampleDueDate(2, new Date('2026-12-31T23:59:00-08:00')).toISOString(), '2027-01-03T12:00:00.000Z');
  assert.equal(sampleDueDate(-1, new Date('2026-03-01T05:00:00Z')).toISOString(), '2026-02-28T12:00:00.000Z');
  assert.equal(sampleDueDate(null), null);
});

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
  const verified = t.mock.method(native, 'verifyIdToken', async () => ({
    uid: 'session-fixture', email: 'session-fixture@example.invalid', auth_time: Math.floor(now / 1000),
  }));
  t.mock.method(native, 'getUser', async () => ({ disabled: false }));
  const path = origin + '/api/auth/managed';
  const exchange = idToken => POST(new Request(path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ idToken }),
  }));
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
  assert.equal(verified.mock.callCount(), 20, 'Only the request burst can reach verification');
  assert.deepEqual(await counts(), { leases: 4, issuances: 8 });

  now += 5 * 24 * 60 * 60 * 1000 + 1000;
  const fresh = await exchange('renewed-fixture-token');
  assert.equal(fresh.status, 200);
  assert.ok(await signedIn(cookie(fresh)));
  assert.deepEqual(await counts(), { leases: 1, issuances: 1 });
  clock.mock.restore();
});
