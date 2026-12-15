// Exercise the published Cadence candidate with its own Identity Platform tenant and database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origin = new URL(process.env.NEANDER_CERTIFICATION_ORIGIN);
assert.equal(origin.protocol, 'https:');
assert.equal(origin.href, origin.origin + '/');
// Each certification publishes into a fresh tenant, so the probe signs up like a new user and
// verifies its address through the disposable staging inbox.
const email = process.env.NEANDER_CERTIFICATION_INBOX;
const mailToken = process.env.NEANDER_CERTIFICATION_MAIL_TOKEN;
assert.ok(email && mailToken, 'Require the disposable staging inbox to verify a new account');
const password = 'Cadence-cert-' + randomUUID();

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

function identity(action, body) {
  const url = new URL(`/v1/accounts:${action}`, 'https://identitytoolkit.googleapis.com');
  url.searchParams.set('key', config.apiKey);
  return fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    body: JSON.stringify({ ...body, tenantId: config.tenantId }),
    signal: AbortSignal.timeout(20_000),
  });
}

async function mailbox(path) {
  const response = await fetch(new URL(path, 'https://api.mail.tm'), {
    headers: { Authorization: `Bearer ${mailToken}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, 200, 'Read the disposable staging inbox');
  return response.json();
}

// Other certification runs share this inbox. Identity Platform action links name their tenant
// and API key, so accept only this tenant's verification code.
async function verificationCode(seen) {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    for (const listed of (await mailbox('/messages'))['hydra:member']) {
      if (seen.has(listed.id)) continue;
      seen.add(listed.id);
      const message = await mailbox(`/messages/${encodeURIComponent(listed.id)}`);
      // The default Identity Platform email may have no plain-text part.
      const content = [message.text ?? '', ...(message.html ?? [])].join('\n');
      for (const raw of content.match(/https:\/\/[^\s<>"']+/g) || []) {
        const outer = URL.parse(raw.replaceAll('&amp;', '&'));
        const action = outer && (URL.parse(outer.searchParams.get('link') ?? '') ?? outer);
        if (action?.searchParams.get('mode') !== 'verifyEmail' || !action.searchParams.get('oobCode')) continue;
        if (action.searchParams.get('tenantId') !== config.tenantId || action.searchParams.get('apiKey') !== config.apiKey) continue;
        return action.searchParams.get('oobCode');
      }
    }
    await new Promise(resolve => setTimeout(resolve, 3_000));
  }
  assert.fail('The verification email for the new account did not arrive');
}

const name = 'Cadence staging certification';
assert.equal((await app('/api/boards')).status, 401, 'Boards require a session');
const seen = new Set((await mailbox('/messages'))['hydra:member'].map(message => message.id));
const created = await result(await identity('signUp', { email, password, returnSecureToken: true }), 200,
  'Create a new account in this tenant');
assert.equal((await app('/api/auth/managed', 'POST', { idToken: created.idToken, name })).status, 428,
  'An unverified address cannot open a session');
await result(await identity('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: created.idToken }), 200,
  'Send the verification email');
await result(await identity('update', { oobCode: await verificationCode(seen) }), 200, 'Verify the address');
const signedIn = await identity('signInWithPassword', { email, password, returnSecureToken: true });
const { idToken, localId } = await result(signedIn, 200, 'Sign in with the verified account');
assert.equal(localId, created.localId);
const session = await app('/api/auth/managed', 'POST', { idToken, name });
const { user } = await result(session, 200, 'Exchange the verified tenant token for an app session');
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
