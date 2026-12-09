// Exercise the published Cadence candidate with its own Identity Platform tenant and database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origin = new URL(process.env.NEANDER_CERTIFICATION_ORIGIN);
assert.equal(origin.protocol, 'https:');
assert.equal(origin.href, origin.origin + '/');
const email = process.env.NEANDER_CERTIFICATION_HOST_EMAIL;
const password = process.env.NEANDER_CERTIFICATION_HOST_PASSWORD;
assert.ok(email && password, 'Require a dedicated staging identity');

let cookie;
function app(path, method = 'GET', payload) {
  const headers = { Origin: origin.origin };
  if (cookie) headers.Cookie = cookie;
  if (payload) headers['Content-Type'] = 'application/json';
  return fetch(new URL(path, origin), {
    method, headers, body: JSON.stringify(payload), redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
}

async function result(response, status, operation) {
  assert.equal(response.status, status, operation);
  return response.json();
}

const config = await result(await app('/api/auth/managed'), 200, 'Read the tenant binding');
assert.ok(config.projectId && config.tenantId && config.apiKey && !config.emulatorUrl,
  'Require live Identity Platform');

function identity(action) {
  const url = new URL(`/v1/accounts:${action}`, 'https://identitytoolkit.googleapis.com');
  url.searchParams.set('key', config.apiKey);
  return fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    body: JSON.stringify({ email, password, tenantId: config.tenantId, returnSecureToken: true }),
    signal: AbortSignal.timeout(20_000),
  });
}

assert.equal((await app('/api/boards')).status, 401, 'Boards require a session');
let signedIn = await identity('signInWithPassword');
if (signedIn.status === 400) {
  const error = await signedIn.json();
  assert.ok(['EMAIL_NOT_FOUND', 'INVALID_LOGIN_CREDENTIALS'].includes(error.error?.message),
    'Live authentication failed');
  signedIn = await identity('signUp');
}
const { idToken, localId } = await result(signedIn, 200, 'Sign in to the real staging tenant');
assert.ok(idToken && localId);
const session = await app('/api/auth/managed', 'POST', { idToken, name: 'Cadence staging certification' });
const { user } = await result(session, 200, 'Exchange the tenant token for an app session');
cookie = session.headers.getSetCookie()[0]?.split(';', 1)[0];
assert.ok(cookie && user?.id);

let boardId;
try {
  const name = `Staging certification ${randomUUID()}`;
  const board = await result(await app('/api/boards', 'POST', { name }), 201, 'Create a test board');
  assert.ok(board.id);
  boardId = board.id;
  const saved = await result(await app(`/api/boards/${boardId}`), 200, 'Read the test board from PostgreSQL');
  assert.equal(saved.id, boardId);
  assert.equal(saved.name, name);
} finally {
  try {
    if (boardId) assert.equal((await app(`/api/boards/${boardId}`, 'DELETE')).status, 204, 'Remove the test board');
  } finally {
    assert.equal((await app('/api/auth/managed', 'DELETE')).status, 200, 'Close the test session');
  }
}

await writeFile(process.argv[2], JSON.stringify({
  auth: { status: 'passed', reference: `user:${user.id}` },
  database: { status: 'passed', reference: `board:${boardId}` },
}));
