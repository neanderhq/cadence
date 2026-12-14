import assert from 'node:assert/strict';
import test from 'node:test';
import { require as requireTsx } from 'tsx/cjs/api';

test('managed exchange requires an approved binding for a historical profile', async (t) => {
  const origin = 'https://cadence.example.invalid';
  for (const [key, value] of Object.entries({
    CADENCE_APP_URL: origin,
    DATABASE_URL: 'postgresql://cadence.example.invalid/cadence',
    NEANDER_AUTH_API_KEY: 'fixture',
    NEANDER_AUTH_DOMAIN: 'cadence.example.invalid',
    NEANDER_AUTH_PROJECT_ID: 'cadence-fixture',
    NEANDER_AUTH_TENANT_ID: 'fixture',
    FIREBASE_AUTH_EMULATOR_HOST: undefined,
  })) {
    const previous = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const { getDb } = requireTsx('../server/db.ts', import.meta.url);
  const { POST } = requireTsx('../app/api/auth/managed/route.ts', import.meta.url);
  const { GET } = requireTsx('../app/api/boards/[boardId]/route.ts', import.meta.url);

  let uid = 'unassociated-editor';
  let email = 'editor@example.invalid';
  const auth = Object.getPrototypeOf(tenantAuth());
  t.mock.method(auth, 'verifyIdToken', async () => ({
    uid, email, email_verified: true, auth_time: Math.floor(Date.now() / 1000),
  }));
  t.mock.method(auth, 'getUser', async () => ({ email, emailVerified: true }));

  const profile = (id, name, identity) => [
    id, name, email, true, null, identity, '2026-01-01 00:00:00', '2026-01-01 00:00:00',
  ];
  const historicalId = 'historical-profile';
  const historical = profile(historicalId, 'Editor', null);
  const sessions = [];
  const profileWrites = [];
  const client = {
    async query(statement, params) {
      const sql = typeof statement === 'string' ? statement : statement.text;
      if (sql.includes('pg_try_advisory_xact_lock')) return { rows: [{ locked: true }] };
      if (sql.startsWith('select') && sql.includes('from "user"')) {
        const field = sql.includes('lower(') ? 2 : 5;
        return { rows: historical[field] === params[0] ? [historical] : [] };
      }
      if (sql.startsWith('update "user"')) {
        profileWrites.push(sql);
        historical[5] = params[0];
        return { rows: [historical] };
      }
      if (sql.startsWith('insert into "user"')) {
        profileWrites.push(sql);
        return { rows: [profile(params[0], 'Writer', `fixture/${uid}`)] };
      }
      if (sql.startsWith('select') && sql.includes('from "boards"')) return { rows: [['starter-board']] };
      if (sql.startsWith('insert into "session"')) sessions.push(params.at(-1));
      return { rows: [] };
    },
    release() {},
  };
  const pool = getDb().$client;
  t.mock.method(pool, 'connect', async () => client);
  t.mock.method(pool, 'query', client.query);
  const exchange = () => POST(new Request(`${origin}/api/auth/managed`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ idToken: ['fixture', uid, 'signature']
      .map(part => Buffer.from(part).toString('base64url')).join('.') }),
  }));

  const denied = await exchange();
  assert.equal(denied.status, 409);
  const cookie = denied.headers.get('set-cookie');
  assert.equal(cookie, null);
  assert.equal(historical[5], null);
  assert.deepEqual(profileWrites, []);
  assert.deepEqual(sessions, []);
  const boardId = '10000000-0000-4000-8000-000000000001';
  const board = await GET(new Request(`${origin}/api/boards/${boardId}`, {
    headers: cookie ? { cookie: cookie.split(';')[0] } : {},
  }), { params: Promise.resolve({ boardId }) });
  assert.equal(board.status, 401);

  uid = 'approved-editor';
  historical[5] = `fixture/${uid}`;
  const approved = await exchange();
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).user.id, historicalId);
  assert.ok(approved.headers.has('set-cookie'));

  uid = 'new-writer';
  email = 'writer@example.invalid';
  const created = await exchange();
  assert.equal(created.status, 200);
  const { user: writer } = await created.json();
  assert.notEqual(writer.id, historicalId);
  assert.ok(created.headers.has('set-cookie'));
  assert.deepEqual(sessions, [historicalId, writer.id]);
});
