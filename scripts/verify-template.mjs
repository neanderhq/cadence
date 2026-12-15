// Exercises the exact built image against an explicitly disposable PostgreSQL DB.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { Client } from 'pg';
import { verifyEditorialExperience } from './test-editorial-experience.mjs';
import { startAuthEmulator, nativeIdToken, nativeLogin } from './test-native-auth.mjs';
import { verifyFirstUse } from './test-first-use.mjs';
import { verifyCardExperience, verifyPagedBoard } from './test-card-experience.mjs';
import { verifyListOrder } from './test-list-order.mjs';
import { DEMO_OWNER_ID, DEMO_EMAIL, seed } from '../.neander/seed.mjs';

const exec = promisify(execFile);
const image = process.env.NEANDER_TEMPLATE_IMAGE;
const databaseUrl = process.env.NEANDER_TEMPLATE_TEST_DATABASE_URL;
assert.ok(image, 'The shared verifier must supply the built image');
assert.ok(databaseUrl, 'An explicitly disposable test database is required');
assert.equal(process.env.DATABASE_URL, databaseUrl);
const origin = new URL(process.env.CADENCE_APP_URL ?? process.env.NEANDER_TEMPLATE_TEST_ORIGIN ?? 'http://127.0.0.1:8080');
assert.equal(origin.protocol, 'http:');
assert.ok(['127.0.0.1', 'localhost'].includes(origin.hostname));
const password = 'Fixture-only-' + randomUUID();
const name = `content-board-template-check-${randomUUID().slice(0, 12)}`;
const directory = await mkdtemp(join(tmpdir(), 'content-board-template-'));
const bundle = join(directory, 'neander_environment');
const runtimeDatabase = new URL(databaseUrl);
if (process.platform === 'darwin' && ['localhost', '127.0.0.1'].includes(runtimeDatabase.hostname)) runtimeDatabase.hostname = 'host.docker.internal';
const environment = { DATABASE_URL: runtimeDatabase.href, CADENCE_APP_URL: origin.origin };
let authFixture;
const emptyDbName = 'cadence_first_' + randomUUID().replaceAll('-', '');
let emptyDatabaseCreated = false;
const db = new Client({ connectionString: databaseUrl });
let browser;
let connected = false;
let secondUserId;
const editorialUsers = [];
async function ready() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try { if ((await fetch(`${origin.origin}/api/health`)).ok) return; } catch {}
    await delay(500);
  }
  throw new Error('Built image did not become ready within 60 seconds');
}
async function json(response, status = 200) {
  assert.equal(response.status(), status, await response.text());
  return status === 204 ? undefined : response.json();
}
const headers = { origin: origin.origin };
async function launch(database) {
  await writeFile(bundle, Object.entries({ ...environment, DATABASE_URL: database.href }).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o644 });
  const networking = process.platform === 'linux' ? ['--network', 'host', '--env', `PORT=${origin.port || 80}`] : ['--publish', `127.0.0.1:${origin.port || 80}:8080`];
  const testEnvironment = Object.entries(authFixture.runtimeEnvironment).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
  await exec('docker', ['run', '--detach', '--name', name, '--mount', `type=bind,src=${bundle},dst=/run/secrets/neander_environment,readonly`, ...networking, ...testEnvironment, image], { timeout: 60000 });
  await ready();
}
async function verifyRetiredBinding(previousWasVerified = false) {
  const previous = await browser.newContext();
  const fresh = await browser.newContext();
  try {
    const credentials = { name: 'Fictional editor', email: randomUUID() + '@example.invalid', password };
    const { user: editor } = await nativeLogin(previous.request, origin.origin, credentials, true);
    editorialUsers.push(editor.id);
    const originalBoards = await json(await previous.request.get(origin.origin + '/api/boards'));
    assert.equal(originalBoards.length, 1);

    const staleOwner = randomUUID(), staleBoard = randomUUID(), staleUid = randomUUID();
    const staleIdentity = authFixture.environment.NEANDER_AUTH_TENANT_ID + '/' + staleUid;
    const newEmail = randomUUID() + '@example.invalid';
    if (previousWasVerified) {
      await authFixture.auth.createUser({ uid: staleUid, email: newEmail, password, emailVerified: true });
      await authFixture.auth.deleteUser(staleUid);
    }
    await db.query(`INSERT INTO "user" (id,name,email,email_verified,native_identity,created_at,updated_at)
      VALUES ($1,'Fictional stale profile',$2,$3,$4,now(),now())`,
    [staleOwner, newEmail, previousWasVerified, staleIdentity]);
    editorialUsers.push(staleOwner);
    await db.query("INSERT INTO boards (id,owner_id,name) VALUES ($1,$2,'Separate stale board')", [staleBoard, staleOwner]);
    const native = await authFixture.auth.getUserByEmail(credentials.email);
    const priorToken = await nativeIdToken(previous.request, origin.origin, credentials);
    const identity = authFixture.environment.NEANDER_AUTH_TENANT_ID + '/' + native.uid;
    const exchange = () => previous.request.post(origin.origin + '/api/auth/managed', {
      headers, data: {idToken:priorToken}, timeout:3000,
    });
    const exchangeCounts = async () => (await db.query(`SELECT
      (SELECT count(*) FROM session WHERE user_id=$1) AS sessions,
      (SELECT count(*) FROM verification WHERE identifier=$2) AS issuances`, [editor.id, 'cadence-session:' + identity])).rows[0];
    const before = await exchangeCounts();
    for (const [value, salt] of [[identity,5],[credentials.email.toLowerCase(),4]]) {
      await db.query('BEGIN');
      try {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,$2))', [value,salt]);
        const busy = await exchange();
        assert.equal(busy.status(), 429, await busy.text());
        assert.equal(busy.headers()['set-cookie'], undefined);
      } finally {
        await db.query('ROLLBACK');
      }
    }
    assert.deepEqual(await exchangeCounts(), before);
    await authFixture.auth.updateUser(native.uid, { email: newEmail, emailVerified: true });
    assert.equal((await exchange()).status(), 401);
    assert.equal((await previous.request.get(origin.origin + '/api/boards')).status(), 401);

    const reconnected = await nativeLogin(fresh.request, origin.origin, { ...credentials, email: newEmail });
    assert.equal(reconnected.user.id, editor.id);
    const currentBoards = await json(await fresh.request.get(origin.origin + '/api/boards'));
    assert.deepEqual(currentBoards.map(board => board.id), originalBoards.map(board => board.id));
    assert.equal((await fresh.request.get(origin.origin + '/api/boards/' + staleBoard)).status(), 404);
    const { rows: [retired] } = await db.query(`SELECT u.email,u.native_identity,b.owner_id FROM "user" u
      JOIN boards b ON b.owner_id=u.id WHERE u.id=$1 AND b.id=$2`, [staleOwner, staleBoard]);
    assert.match(retired.email, /^retired:/);
    assert.equal(retired.native_identity, staleIdentity);
    assert.equal(retired.owner_id, staleOwner);
    assert.equal((await previous.request.get(origin.origin + '/api/boards')).status(), 401);
  } finally {
    await Promise.all([previous.close(), fresh.close()]);
  }
}
async function verifyLegacyOwnerReconnect() {
  for (const claimantSignsIn of [false, true]) {
    const owner = await browser.newContext(), next = await browser.newContext(), claimant = await browser.newContext();
    try {
      const prior = { name: 'Prior fictional owner', email: randomUUID() + '@example.invalid', password };
      const {user: original} = await nativeLogin(owner.request,origin.origin,prior,true);
      editorialUsers.push(original.id);
      const [board] = await json(await owner.request.get(origin.origin + '/api/boards'));
      assert.ok(board);
      await db.query('UPDATE "user" SET email_verified=false WHERE id=$1',[original.id]);
      const native = await authFixture.auth.getUserByEmail(prior.email);
      const newEmail = randomUUID() + '@example.invalid';
      await authFixture.auth.updateUser(native.uid,{email:newEmail,emailVerified:true});

      if (claimantSignsIn) {
        const {user: other} = await nativeLogin(claimant.request,origin.origin,prior,true);
        editorialUsers.push(other.id);
        assert.notEqual(other.id,original.id);
        assert.equal((await claimant.request.get(origin.origin + '/api/boards/' + board.id)).status(),404);
        const {rows:[legacy]} = await db.query('SELECT email,native_identity FROM "user" WHERE id=$1',[original.id]);
        assert.match(legacy.email,/^retired:/);
        assert.equal(legacy.native_identity, authFixture.environment.NEANDER_AUTH_TENANT_ID + '/' + native.uid);
      }

      const {user: restored} = await nativeLogin(next.request,origin.origin,{...prior,email:newEmail});
      assert.equal(restored.id,original.id);
      assert.equal((await next.request.get(origin.origin + '/api/boards/' + board.id)).status(),200);
      assert.equal((await owner.request.get(origin.origin + '/api/boards')).status(),401);
    } finally {
      await Promise.all([owner.close(),next.close(),claimant.close()]);
    }
  }
}
try {
  authFixture = await startAuthEmulator();
  const demoIdentity = await authFixture.auth.createUser({
    uid: 'cadence-demo-fixture', email: DEMO_EMAIL, password, emailVerified: true,
  });
  await db.connect(); connected = true;
  await db.query(`CREATE DATABASE "${emptyDbName}"`);
  emptyDatabaseCreated = true;
  const emptyUrl = new URL(databaseUrl);
  emptyUrl.pathname = '/' + emptyDbName;
  await exec(process.execPath, ['.neander/migrate.mjs'], { env: { ...process.env, DATABASE_URL: emptyUrl.href }, timeout: 60000 });
  const emptyRuntimeUrl = new URL(runtimeDatabase);
  emptyRuntimeUrl.pathname = emptyUrl.pathname;
  await launch(emptyRuntimeUrl);
  await exec('pnpm', ['exec', 'playwright', 'install', ...(process.platform === 'linux' ? ['--with-deps'] : []), 'chromium'], { timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  browser = await chromium.launch();
  await verifyFirstUse(browser, origin.origin, emptyUrl.href, authFixture);
  await exec('docker', ['rm', '--force', name]);
  await launch(runtimeDatabase);
  console.log('Built container is ready; checking entrypoint and public routes.');
  await exec('python3', ['scripts/test_entrypoint.py'], { timeout: 60000 });
  await exec('python3', ['scripts/smoke.py', origin.origin], { timeout: 60000 });
  assert.deepEqual(await seed({ databaseUrl }), { created: false });
  const demoBinding = authFixture.environment.NEANDER_AUTH_TENANT_ID + '/' + demoIdentity.uid;
  const bound = await db.query(
    'UPDATE "user" SET native_identity=$1 WHERE id=$2 AND email=$3 AND native_identity IS NULL',
    [demoBinding, DEMO_OWNER_ID, DEMO_EMAIL],
  );
  assert.equal(bound.rowCount, 1, 'Bind the seeded profile to the disposable emulator identity');
  const seededBoards = await db.query('SELECT id FROM boards WHERE owner_id=$1', [DEMO_OWNER_ID]);
  assert.equal(seededBoards.rowCount, 1);
  const [seededBoard] = seededBoards.rows;
  console.log('Checking the original seeded board with its approved emulator identity.');
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, timezoneId: 'UTC' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const anonymous = await browser.newContext();
  assert.equal((await anonymous.request.get(`${origin.origin}/api/boards`)).status(), 401);
  const anonymousPage = await anonymous.newPage();
  await anonymousPage.goto(origin.origin);
  await expect(anonymousPage).toHaveURL(/\/login$/);
  await page.goto(`${origin.origin}/login`);
  await page.getByLabel('Email address', { exact: true }).fill(DEMO_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${origin.origin}/`);
  const boards = await json(await context.request.get(`${origin.origin}/api/boards`));
  assert.equal(boards.length, 1);
  const board = boards[0];
  assert.equal(board.id, seededBoard.id);
  assert.equal(board.name, 'Marketing Content Calendar');
  await page.goto(`${origin.origin}/boards/${board.id}`);
  await expect(page.getByRole('heading', { name: board.name, exact: true })).toBeVisible();
  await expect(page.locator('.list-column')).toHaveCount(5);
  await expect(page.locator('.task-card')).toHaveCount(8);
  await page.evaluate(() => document.fonts.ready);
  if (process.env.NEANDER_TEMPLATE_SCREENSHOT) await page.screenshot({ path: process.env.NEANDER_TEMPLATE_SCREENSHOT, fullPage: true, animations: 'disabled' });
  const lists = await json(await context.request.get(`${origin.origin}/api/boards/${board.id}/lists`));
  const ideas = lists.find(list => list.name === 'Ideas');
  const drafting = lists.find(list => list.name === 'Drafting');
  const readyList = lists.find(list => list.name === 'Ready');
  await verifyCardExperience(browser, context, origin.origin, board, ideas);
  await verifyPagedBoard(context, origin.origin, db, async () => {
    const { stdout, stderr } = await exec('docker', ['logs', '--tail', '80', name]);
    return stdout + stderr;
  });
  await verifyListOrder(context, origin.origin);
  await verifyEditorialExperience(browser, context, origin.origin, { createdUsers: editorialUsers });
  await verifyRetiredBinding();
  await verifyRetiredBinding(true);
  await verifyLegacyOwnerReconnect();
  const cards = await json(await context.request.get(`${origin.origin}/api/lists/${ideas.id}/cards`));
  const card = cards[0];
  // Real pointer drag through dnd-kit, with persisted state as the postcondition.
  const handle = page.locator('.task-card').filter({ hasText: card.title });
  const source = await handle.boundingBox();
  const target = await page.locator('.list-column').filter({ has: page.getByRole('heading', { name: 'Drafting', exact: true }) }).locator('.card-stack').boundingBox();
  assert.ok(source && target);
  const moved = page.waitForResponse(response => response.url().endsWith(`/api/cards/${card.id}/move`) && response.request().method() === 'POST');
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2, { steps: 3 });
  await page.mouse.move(target.x + target.width / 2, target.y + 30, { steps: 20 });
  await expect(page.locator('.card-insertion-slot')).toHaveCount(1);
  await page.mouse.up();
  await json(await moved);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await json(await context.request.get(`${origin.origin}/api/cards/${card.id}`))).listId).toBe(drafting.id);
  // Edit through the card dialog and wait for the real save response.
  await page.locator('.task-card-open').filter({ hasText: card.title }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /, edit title$/ })).toHaveText(card.title);
  await dialog.getByRole('button', { name: /, edit title$/ }).click();
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: /, edit title$/ }).dblclick();
  const updatedTitle = `${card.title} — edited`;
  await dialog.getByLabel('Title', { exact: true }).fill(updatedTitle);
  const saved = page.waitForResponse(response => response.url().endsWith(`/api/cards/${card.id}`) && response.request().method() === 'PATCH');
  await dialog.getByRole('button', { name: /, edit description$/ }).click();
  await json(await saved);
  await dialog.locator('.move-card-form').getByRole('combobox').first().click();
  await page.getByRole('option', { name: readyList.name, exact: true }).click();
  const movedAgain = page.waitForResponse(response => response.url().endsWith(`/api/cards/${card.id}/move`) && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Move card', exact: true }).click();
  await json(await movedAgain);
  await dialog.getByRole('button', { name: 'Close card details' }).click();
  const removedCard = cards[1];
  await json(await context.request.delete(`${origin.origin}/api/cards/${removedCard.id}`, { headers }), 204);
  await Promise.all([seed({ databaseUrl }), seed({ databaseUrl })]);
  const persisted = await json(await context.request.get(`${origin.origin}/api/cards/${card.id}`));
  assert.equal(persisted.title, updatedTitle);
  assert.equal(persisted.listId, readyList.id);
  assert.equal((await context.request.get(`${origin.origin}/api/cards/${removedCard.id}`)).status(), 404);
  assert.equal((await db.query('SELECT native_identity FROM "user" WHERE id=$1', [DEMO_OWNER_ID])).rows[0].native_identity, demoBinding);
  console.log('Pointer drag, edit, move and concurrent seed retry checks passed.');
  // Signup still creates a separate private workspace; it cannot read/mutate demo records.
  const signup = await nativeLogin(anonymous.request, origin.origin, {
    name: 'Robin Taylor', email: `robin-${randomUUID()}@example.invalid`, password: `Test-${randomUUID()}`,
  }, true);
  secondUserId = signup.user.id;
  const ownBoards = await json(await anonymous.request.get(`${origin.origin}/api/boards`));
  assert.equal(ownBoards.length, 1);
  assert.notEqual(ownBoards[0].id, board.id);
  assert.equal((await anonymous.request.get(`${origin.origin}/api/boards/${board.id}`)).status(), 404);
  assert.equal((await anonymous.request.patch(`${origin.origin}/api/cards/${card.id}`, { headers, data: { title: 'Unauthorized edit' } })).status(), 404);
  await json(await anonymous.request.delete(`${origin.origin}/api/boards/${ownBoards[0].id}`, { headers }), 204);
  await exec('docker', ['restart', name], { timeout: 60000 });
  await ready();
  assert.equal((await json(await context.request.get(`${origin.origin}/api/cards/${card.id}`))).title, updatedTitle, 'Edit and session survive container restart');
  assert.equal((await json(await context.request.get(`${origin.origin}/api/cards/${card.id}`))).listId, readyList.id);
  assert.equal((await json(await anonymous.request.get(`${origin.origin}/api/boards`))).length, 0, 'Deleted signup board is not recreated after restart');
  await json(await context.request.delete(`${origin.origin}/api/boards/${board.id}`, { headers }), 204);
  await seed({ databaseUrl });
  assert.equal((await json(await context.request.get(`${origin.origin}/api/boards`))).length, 0, 'Template retry must not recreate a deleted sample board');
  const replay = await context.storageState();
  assert.equal((await context.request.delete(origin.origin + '/api/auth/managed', { headers })).status(), 200);
  const stale = await browser.newContext({ storageState: replay });
  assert.equal((await stale.request.get(origin.origin + '/api/boards')).status(), 401);
  await stale.close();
  assert.deepEqual(errors, [], 'Seeded UI must have no browser runtime errors');
  console.log('Built-image verification passed: seeded browser login/board, pointer drag, edit and move, signup isolation, concurrent seed retries, preserved ownership/deletions, restart persistence, and auth checks.');
} catch (error) {
  const logs = await exec('docker', ['logs', '--tail', '80', name]).catch(() => ({ stdout: '', stderr: '' }));
  console.error(logs.stdout, logs.stderr);
  throw error;
} finally {
  if (browser) await browser.close();
  await exec('docker', ['rm', '--force', name]).catch(() => {});
  if (connected) {
    // Remove only this verifier\'s fixture users; leave the disposable DB reseedable.
    await db.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [[DEMO_OWNER_ID, secondUserId, ...editorialUsers].filter(Boolean)]);
    if (emptyDatabaseCreated) await db.query(`DROP DATABASE "${emptyDbName}" WITH (FORCE)`);
    await db.end();
  }
  if (authFixture) await authFixture.close();
  await rm(directory, { recursive: true, force: true });
}
