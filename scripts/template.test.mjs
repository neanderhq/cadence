import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import pg from 'pg';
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

test('managed sign-in requires a verified address before claiming email or issuing a session', async (t) => {
  const origin = 'http://localhost:3000';
  for (const [key, value] of Object.entries({
    CADENCE_APP_URL: origin,
    DATABASE_URL: 'postgresql://localhost/cadence_test',
    NEANDER_AUTH_API_KEY: 'fixture',
    NEANDER_AUTH_DOMAIN: 'example.invalid',
    NEANDER_AUTH_PROJECT_ID: 'cadence-test',
    NEANDER_AUTH_TENANT_ID: 'cadence-test',
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const { POST } = requireTsx('../app/api/auth/managed/route.ts', import.meta.url);
  const auth = Object.getPrototypeOf(tenantAuth());
  let email = 'editor@example.invalid';
  let uid = 'pending-editor';
  let tokenVerified = false;
  let verified = false;
  t.mock.method(auth, 'verifyIdToken', async () => ({
    uid, email, email_verified: tokenVerified, auth_time: Math.floor(Date.now() / 1000),
  }));
  t.mock.method(auth, 'getUser', async () => ({ email, emailVerified: verified }));

  const queries = [];
  const client = {
    async query(statement, parameters) {
      const text = typeof statement === 'string' ? statement : statement.text;
      const expected = queries.shift();
      assert.ok(expected, `Unexpected query: ${text}`);
      assert.match(text, expected[0]);
      expected[2]?.(parameters);
      return { rows: expected[1] ?? [] };
    },
    release() {},
  };
  const connect = t.mock.method(pg.Pool.prototype, 'connect', async () => client);
  const exchange = () => POST(new Request(origin + '/api/auth/managed', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ idToken: 'fixture' }),
  }));
  const row = (id, identity, emailVerified) => [
    id, 'Editor', email, emailVerified, null, identity, '2026-01-01 00:00:00', '2026-01-01 00:00:00',
  ];
  const begin = [[/^begin$/], [/pg_advisory_xact_lock/], [/^select .* from "user" where "user"\."native_identity"/]];
  const session = (ownerId) => [/^insert into "session"/, [], (params) => assert.ok(params.includes(ownerId))];

  const pending = await exchange();
  assert.equal(pending.status, 428);
  assert.equal(pending.headers.get('set-cookie'), null);
  tokenVerified = true;
  const stale = await exchange();
  assert.equal(stale.status, 428);
  assert.equal(stale.headers.get('set-cookie'), null);
  assert.equal(connect.mock.callCount(), 0, 'Pending verification leaves local identities and sessions untouched');

  uid = 'verified-editor';
  verified = true;
  queries.push(...begin, [/^select .* from "user" where lower/],
    [/^insert into "user"/, [row(uid, 'cadence-test/' + uid, true)], (params) => assert.ok(params.includes(email))],
    [/pg_advisory_xact_lock/], [/^select .* from "boards"/, [['starter-board']]], session(uid), [/^commit$/]);
  const accepted = await exchange();
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).user.id, uid);
  assert.match(accepted.headers.get('set-cookie'), /^cadence\.cadence-test\.session=/);
  assert.equal(queries.length, 0);

  email = 'legacy@example.invalid';
  uid = 'verified-legacy';
  queries.push(...begin, [/^select .* from "user" where lower/, [row('legacy-owner', null, false)]],
    [/^update "user"/, [row('legacy-owner', 'cadence-test/' + uid, true)]], session('legacy-owner'), [/^commit$/]);
  assert.equal((await (await exchange()).json()).user.id, 'legacy-owner');
  assert.equal(queries.length, 0);

  email = 'recovery@example.invalid';
  uid = 'verified-recovery';
  queries.push(...begin, [/^select .* from "user" where lower/, [row('retired-owner', 'cadence-test/pending-editor', false)]],
    [/^update "user" set "email" = \$1, "native_identity" = \$2/, [], (params) => assert.equal(params[1], null)],
    [/^delete from "session"/, [], (params) => assert.deepEqual(params, ['retired-owner'])],
    [/^insert into "user"/, [row('new-owner', 'cadence-test/' + uid, true)]],
    [/pg_advisory_xact_lock/], [/^select .* from "boards"/, [['starter-board']]], session('new-owner'), [/^commit$/]);
  assert.equal((await (await exchange()).json()).user.id, 'new-owner');
  assert.equal(queries.length, 0);
});
