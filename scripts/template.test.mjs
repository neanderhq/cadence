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
  const { getAuth, sessionId, tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const { getTableColumns } = requireTsx('drizzle-orm', import.meta.url);
  const { session: sessionTable } = requireTsx('../server/schema.ts', import.meta.url);
  const { POST } = requireTsx('../app/api/auth/managed/route.ts', import.meta.url);
  const auth = Object.getPrototypeOf(tenantAuth());
  let email = 'editor@example.invalid';
  let uid = 'pending-editor';
  let tokenVerified = false;
  let verified = false;
  let liveEmail;
  let displayName;
  t.mock.method(auth, 'verifyIdToken', async () => ({
    uid, email, email_verified: tokenVerified, auth_time: Math.floor(Date.now() / 1000),
  }));
  t.mock.method(auth, 'getUser', async () => ({ email: liveEmail ?? email, emailVerified: verified, displayName }));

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
  const row = (id, identity, emailVerified, name = 'Editor', boundEmail = email) => [
    id, name, boundEmail, emailVerified, null, identity, '2026-01-01 00:00:00', '2026-01-01 00:00:00',
  ];
  const linkedLookup = /^select .* from "user" where "user"\."native_identity"/;
  const emailLookup = /^select .* from "user" where lower/;
  const locks = [[/^begin$/], [/pg_advisory_xact_lock/, [], (params) => assert.deepEqual(params, ['cadence-test/' + uid])],
    [/pg_advisory_xact_lock/, [], (params) => assert.deepEqual(params, [email])]];
  const begin = [...locks, [linkedLookup]];
  const session = (ownerId) => [/^insert into "session"/, [], (params) => assert.ok(params.includes(ownerId))];

  const pending = await exchange();
  assert.equal(pending.status, 428);
  assert.equal(pending.headers.get('set-cookie'), null);
  tokenVerified = true;
  const stale = await exchange();
  assert.equal(stale.status, 428);
  assert.equal(stale.headers.get('set-cookie'), null);
  tokenVerified = false;
  verified = true;
  const unverifiedToken = await exchange();
  assert.equal(unverifiedToken.status, 428);
  assert.equal(unverifiedToken.headers.get('set-cookie'), null);
  assert.equal(connect.mock.callCount(), 0, 'Pending verification leaves local identities and sessions untouched');

  uid = 'verified-editor';
  tokenVerified = true;
  displayName = 'Verified Editor';
  queries.push(...begin, [/^select .* from "user" where lower/],
    [/^insert into "user"/, [row(uid, 'cadence-test/' + uid, true, displayName)],
      (params) => {
        assert.ok(params.includes(email));
        assert.ok(params.includes(displayName));
      }],
    [/pg_advisory_xact_lock/], [/^select .* from "boards"/, [['starter-board']]], session(uid), [/^commit$/]);
  const accepted = await exchange();
  assert.equal(accepted.status, 200);
  assert.deepEqual((await accepted.json()).user, { id: uid, name: displayName });
  assert.match(accepted.headers.get('set-cookie'), /^cadence\.cadence-test\.session=/);
  assert.equal(queries.length, 0);

  email = 'linked@example.invalid';
  uid = 'verified-linked';
  const identity = 'cadence-test/' + uid;
  const linked = row('linked-owner', identity, false);
  queries.push(...locks, [linkedLookup, [linked]], [emailLookup, [linked]],
    [/^update "user" set "email_verified" = \$1/, [row('linked-owner', identity, true)], (params) => {
      assert.equal(params[0], true);
      assert.equal(params.at(-1), 'linked-owner');
    }],
    [/^delete from "session"/, [], (params) => assert.deepEqual(params, ['linked-owner'])],
    session('linked-owner'), [/^commit$/]);
  const upgraded = await exchange();
  assert.equal(upgraded.status, 200);
  assert.deepEqual((await upgraded.json()).user, { id: 'linked-owner', name: 'Editor' });
  assert.match(upgraded.headers.get('set-cookie'), /^cadence\.cadence-test\.session=/);
  assert.equal(queries.length, 0);

  const previousEmail = email;
  email = 'changed@example.invalid';
  queries.push(...locks, [linkedLookup, [row('linked-owner', identity, false, 'Editor', previousEmail)]],
    [/^rollback$/]);
  const unverifiedBindingChange = await exchange();
  assert.equal(unverifiedBindingChange.status, 409);
  assert.equal(unverifiedBindingChange.headers.get('set-cookie'), null);
  assert.equal(queries.length, 0);

  queries.push(...locks, [linkedLookup, [row('linked-owner', identity, true, 'Editor', previousEmail)]],
    [emailLookup, [], (params) => assert.deepEqual(params, [email])],
    [/^update "user" set "email" = \$1, "email_verified" = \$2/, [row('linked-owner', identity, true)],
      (params) => assert.deepEqual(params, [email, true, 'linked-owner'])],
    [/^delete from "session"/, [], (params) => assert.deepEqual(params, ['linked-owner'])],
    session('linked-owner'), [/^commit$/]);
  const changed = await exchange();
  assert.equal(changed.status, 200);
  assert.deepEqual((await changed.json()).user, { id: 'linked-owner', name: 'Editor' });
  assert.match(changed.headers.get('set-cookie'), /^cadence\.cadence-test\.session=/);
  assert.equal(queries.length, 0);

  const changedEmail = email;
  email = 'claimed@example.invalid';
  const verifiedOwner = row('verified-owner', 'cadence-test/other-uid', true);
  queries.push(...locks, [linkedLookup, [row('linked-owner', identity, true, 'Editor', changedEmail)]],
    [emailLookup, [verifiedOwner]], [/^rollback$/]);
  const blockedChange = await exchange();
  assert.equal(blockedChange.status, 409);
  assert.equal(blockedChange.headers.get('set-cookie'), null);
  assert.equal(queries.length, 0);

  uid = 'unlinked-uid';
  queries.push(...begin, [emailLookup, [verifiedOwner]], [/^rollback$/]);
  const blockedClaim = await exchange();
  assert.equal(blockedClaim.status, 409);
  assert.equal(blockedClaim.headers.get('set-cookie'), null);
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

  await t.test('session lookup requires local and live verification of the bound email', async () => {
    t.mock.method(pg.Pool.prototype, 'query', client.query);
    const cookie = 'fixture-session';
    const token = sessionId(cookie);
    const headers = new Headers({ cookie: `cadence.cadence-test.session=${cookie}` });
    const lease = {
      id: token, token, userId: 'new-owner', createdAt: '2026-01-01 00:00:00',
      expiresAt: '2099-01-01 00:00:00', updatedAt: '2026-01-01 00:00:00',
    };
    const leaseRow = Object.keys(getTableColumns(sessionTable)).map(key => lease[key]);
    const lookup = (localVerified) => {
      queries.push([/^select .* from "session" inner join "user"/,
        [[...row(lease.userId, 'cadence-test/' + uid, localVerified), ...leaseRow]],
        (params) => assert.equal(params[0], token)]);
      return getAuth().api.getSession({ headers });
    };

    assert.equal(await lookup(false), null, 'A verified live account needs a verified local profile');
    verified = false;
    assert.equal(await lookup(true), null, 'A verified local profile needs a verified live account');
    verified = true;
    liveEmail = 'other@example.invalid';
    assert.equal(await lookup(true), null, 'The live email must match the local binding');
    liveEmail = ` ${email.toUpperCase()} `;
    const matched = await lookup(true);
    assert.equal(matched?.user.id, lease.userId);
    assert.equal(matched?.session.id, token);
    assert.equal(queries.length, 0);
  });
});
