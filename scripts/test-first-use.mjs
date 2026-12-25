import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { Client } from 'pg';
import { initializeApp, deleteApp } from '@firebase/app';
import { connectAuthEmulator, getAuth } from '@firebase/auth';
import { redeemEmulatorVerification } from './test-native-auth.mjs';

const desktop = { width: 1440, height: 1000 };
const phone = { width: 375, height: 812 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const drawer = (page) => page.getByRole('dialog').filter({ has: button(page, 'Close card details') });
const access = (page) => page.getByRole('dialog', { name: 'Private reviewer access' });
const copyTitle = 'Newsletter follow-up brief';

export async function verifyFirstUse(browser, origin, databaseUrl, fixture, evidence) {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const contexts = [];
  const videos = {};
  const makeContext = async (viewport, extra = {}, record = false) => {
    const context = await browser.newContext({ viewport, ...extra,
      ...(evidence && record ? { recordVideo: { dir: join(evidence, 'raw-video'), size: viewport } } : {}) });
    contexts.push(context);
    return context;
  };
  const screen = async (page, path) => {
    if (!evidence) return;
    await page.bringToFront();
    await page.screenshot({ path: join(evidence, path + '.png'), animations: 'disabled' });
    await page.waitForTimeout(900);
  };
  const account = (name) => ({ name, email: randomUUID() + '@example.invalid', password: 'Fixture-' + randomUUID() });
  const req = (context, method, path, data) => context.request.fetch(origin + path, { method, headers: { origin }, data });
  const assertStatus = async (response, status) => assert.equal(response.status(), status, await response.text());
  const fillCredentials = async (page, details) => {
    await page.getByLabel('Email address', { exact: true }).fill(details.email);
    await page.getByLabel('Password', { exact: true }).fill(details.password);
  };
  async function redeemVerification(context, email) {
    const config = await (await context.request.get(origin + '/api/auth/managed')).json();
    assert.equal(new URL(config.emulatorUrl).hostname, '127.0.0.1');
    const nativeApp = initializeApp(config, randomUUID());
    try {
      const auth = getAuth(nativeApp);
      auth.tenantId = config.tenantId;
      connectAuthEmulator(auth, config.emulatorUrl, { disableWarnings: true });
      await redeemEmulatorVerification(auth, config, email);
    } finally { await deleteApp(nativeApp); }
  }
  async function signup(page, details, existing = false) {
    await page.goto(origin + '/');
    await expect(page).toHaveURL(origin + '/login');
    await page.getByRole('link', { name: 'Create an account', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill(details.name);
    await fillCredentials(page, details);
    await button(page, 'Create account').click();
    await expect(page.locator('main').getByRole('status')).toContainText('We sent a verification email');
    if (existing) return;
    await assertStatus(await req(page.context(), 'GET', '/api/boards'), 401);
    await redeemVerification(page.context(), details.email);
    await page.goto(origin + '/login');
    await fillCredentials(page, details);
    await button(page, 'Sign in').click();
    await expect(page).toHaveURL(origin + '/');
  }
  try {
    assert.deepEqual((await db.query('SELECT (SELECT count(*)::int FROM "user") AS users, (SELECT count(*)::int FROM boards) AS boards')).rows[0], { users: 0, boards: 0 });
    const owner = await makeContext(desktop, { permissions: ['clipboard-read', 'clipboard-write'] }, true);
    const reviewer = await makeContext(phone, { isMobile: true, hasTouch: true }, true);
    const unrelated = await makeContext(desktop);
    const editor = await owner.newPage();
    const guest = await reviewer.newPage();
    videos.owner = editor.video();
    videos.reviewer = guest.video();
    const admin = account('Emery Quill');
    const collaborator = account('Morgan Pines');
    const title = 'Spring newsletter';
    const comment = 'The opening is ready for the next draft.';
    await editor.goto(origin + '/');
    await expect(button(editor, 'Sign in')).toHaveAttribute('data-slot', 'button');
    assert.notEqual(await editor.locator('html').evaluate((root) => getComputedStyle(root).getPropertyValue('--brand-accent').trim()), '');
    await screen(editor, 'first-entry');
    await fillCredentials(editor, admin);
    await button(editor, 'Sign in').click();
    await expect(editor.locator('main').getByRole('alert')).toContainText('Check your details');
    await signup(editor, admin);

    await button(editor, 'Name workspace').click();
    const field = editor.getByRole('textbox', { name: 'Workspace name', exact: true });
    await expect(field).toHaveAttribute('data-slot', 'input');
    await field.fill('   ');
    await field.press('Tab');
    await expect(button(editor, 'Create workspace')).toBeFocused();
    await editor.keyboard.press('Enter');
    await expect(editor.getByRole('dialog').getByRole('alert')).toContainText('Workspace name is required');
    await screen(editor, 'first-workspace-validation');
    await field.fill('Juniper Editorial');
    await field.press('Tab');
    await editor.keyboard.press('Enter');
    await expect(editor.getByRole('heading', { name: 'Juniper Editorial' })).toBeVisible();
    await screen(editor, 'first-workspace');
    const compact = await makeContext(phone, { isMobile: true, hasTouch: true, storageState: await owner.storageState() });
    const compactEditor = await compact.newPage();
    await compactEditor.goto(origin + '/');
    await expect(compactEditor.getByRole('heading', { name: 'Juniper Editorial' })).toBeVisible();
    assert.equal(await compactEditor.evaluate(() => innerWidth), 375);
    await screen(compactEditor, 'first-workspace-phone');

    await button(editor, 'Create a board').click();
    await editor.getByRole('textbox', { name: 'Board name' }).fill('Juniper launch');
    await button(editor, 'Create board').click();
    await expect(button(editor, 'Add a list')).toBeFocused();
    await expect(editor.getByRole('heading', { name: 'Juniper launch' })).toBeVisible();
    const boardUrl = editor.url();
    const boardPath = new URL(boardUrl).pathname;
    const nativeOwner = await fixture.auth.getUserByEmail(admin.email);
    const budgetId = 'cadence-live-validation:' + fixture.environment.NEANDER_AUTH_TENANT_ID;
    // Set admission state directly in the disposable database for both private pages.
    for (const [path, heading] of [['/', 'Juniper Editorial'], [boardPath + '?view=calendar', 'Juniper launch']]) {
      const url = origin + path;
      await db.query(`INSERT INTO verification (id, identifier, value, expires_at)
        VALUES ($1, $1, $2, '2099-01-01')
        ON CONFLICT (id) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      [budgetId, JSON.stringify({ total: 32, ['uid:' + nativeOwner.uid]: 32 })]);
      try {
        await compactEditor.goto(url);
        await expect(compactEditor.getByRole('heading', { name: 'Session validation is busy' })).toBeVisible();
        await expect(compactEditor.getByRole('heading', { name: heading, exact: true })).toHaveCount(0);
        await expect(compactEditor).toHaveURL(url);
      } finally {
        await db.query('DELETE FROM verification WHERE id = $1', [budgetId]);
      }
      await compactEditor.getByRole('link', { name: 'Try again', exact: true }).click();
      await expect(compactEditor).toHaveURL(url);
      await expect(compactEditor.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    }
    await button(editor, 'Add a list').first().click();
    await editor.getByRole('textbox', { name: 'New list name' }).fill('Drafts');
    await button(editor, 'Add list').click();
    await button(editor, 'Add card').click();
    await editor.getByRole('textbox', { name: 'New card title in Drafts' }).fill(title);
    await button(editor, 'Save card').click();
    await editor.getByRole('button', { name: new RegExp(title) }).first().click();
    await expect(drawer(editor).getByRole('heading', { name: title, exact: true })).toBeVisible();
    const now = new Date();
    const due = now.toISOString().slice(0, 7) + '-15';
    const dateSaved = editor.waitForResponse((response) => response.url().includes('/api/cards/') && response.request().method() === 'PATCH');
    await drawer(editor).locator('input[type="date"]').fill(due);
    await assertStatus(await dateSaved, 200);
    await button(drawer(editor), 'Close card details').click();
    await editor.getByRole('tab', { name: 'Calendar' }).click();
    await editor.getByRole('button', { name: new RegExp(title) }).first().click();
    await button(drawer(editor), 'More actions').click();
    await editor.getByRole('menuitem', {name:'Duplicate'}).click();
    await drawer(editor).getByLabel('Brief title', { exact: true }).fill(copyTitle);
    await button(drawer(editor), 'Create brief').click();
    await expect(drawer(editor).getByRole('heading', { name: copyTitle, exact: true })).toBeVisible();
    await button(drawer(editor), 'Close card details').click();

    if (evidence) await guest.bringToFront();
    await signup(guest, collaborator);
    await button(guest, 'Your reviewer ID').tap();
    const reviewerId = await guest.getByRole('textbox', { name: 'Your reviewer ID' }).inputValue();
    assert.ok(reviewerId);
    await assertStatus(await req(reviewer, 'GET', '/api' + boardPath), 404);
    await guest.goto(boardUrl);
    await expect(guest.getByRole('heading', { name: 'Juniper launch' })).toHaveCount(0);
    await button(editor, 'Reviewer access').click();
    await editor.getByLabel('Reviewer ID', { exact: true }).fill(reviewerId);
    await button(editor, 'Grant access').click();
    await expect(editor.getByText('Current reviewer', { exact: true })).toBeVisible();
    await button(editor, 'Copy reviewer link').click();
    await expect(access(editor).getByRole('status')).toContainText('Board link copied');
    assert.equal(await editor.evaluate(() => navigator.clipboard.readText()), boardUrl);
    await screen(editor, 'first-invite');
    await assertStatus(await req(unrelated, 'GET', '/api' + boardPath), 401);
    await guest.goto(boardUrl);
    await expect(guest.getByRole('heading', { name: 'Juniper launch' })).toBeVisible();
    await expect(button(guest, 'Reviewer access')).toHaveCount(0);
    await guest.getByRole('button', { name: new RegExp(title) }).tap();
    await drawer(guest).getByLabel('Add a comment').fill(comment);
    await button(drawer(guest), 'Add comment').tap();
    await expect(drawer(guest).locator('.comment-item').getByText(comment, { exact: true })).toBeVisible();
    assert.deepEqual(guest.viewportSize(), phone);
    assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screen(guest, 'first-reviewer-phone');
    const cardUrl = guest.url();
    assert.ok(new URL(cardUrl).searchParams.get('card'));
    await guest.reload();
    await expect(guest).toHaveURL(cardUrl);
    await expect(drawer(guest).getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(drawer(guest).getByText(comment, { exact: true })).toBeVisible();
    await guest.goBack();
    await expect(guest).toHaveURL(boardUrl);
    await expect(drawer(guest)).toHaveCount(0);
    await guest.getByRole('button', { name: new RegExp(title) }).tap();
    await expect(drawer(guest).getByText(comment, { exact: true })).toBeVisible();
    await screen(guest, 'first-reopened');

    await editor.reload();
    const lists = await (await req(owner, 'GET', '/api' + boardPath + '/lists')).json();
    const cards = await (await req(owner, 'GET', '/api/lists/' + lists[0].id + '/cards')).json();
    const original = cards.find(card => card.title === title);
    assert.equal(original.dueDate.slice(0, 10), due);
    assert.equal(cards.find(card => card.title === copyTitle).dueDate, null);
    const cardPath = '/api/cards/' + original.id;
    await assertStatus(await req(reviewer, 'PATCH', cardPath, { title: 'Unauthorized change' }), 404);
    const comments = await (await req(owner, 'GET', cardPath + '/comments')).json();
    assert.ok(comments.some(value => value.text === comment && value.authorId === reviewerId));
    await button(editor, 'Reviewer access').click();
    await button(editor, 'Revoke access').click();
    await expect(access(editor).getByRole('status')).toContainText('Reviewer access revoked');
    await assertStatus(await req(reviewer, 'GET', cardPath), 404);
    await assertStatus(await req(reviewer, 'POST', cardPath + '/comments', { text: 'No longer authorized' }), 404);
    assert.ok((await (await req(owner, 'GET', cardPath + '/comments')).json()).some(value => value.text === comment));
    const native = await fixture.auth.getUserByEmail(collaborator.email);
    await fixture.auth.updateUser(native.uid, { disabled: true });
    await assertStatus(await req(reviewer, 'GET', cardPath), 401);

    const old = account('Legacy editor');
    const oldId = 'legacy-' + randomUUID();
    await db.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)', [oldId, old.name, old.email]);
    const { rows: [historicalBoard] } = await db.query(
      'INSERT INTO boards (owner_id,name) VALUES ($1,$2) RETURNING id', [oldId, 'Historical launch'],
    );
    const historicalPath = '/boards/' + historicalBoard.id;
    const legacy = await unrelated.newPage();
    await signup(legacy, old, true);
    const system = await unrelated.request.post(origin + '/api/auth/managed', { headers: { origin: 'https://example.invalid' }, data: { idToken: 'invalid' } });
    await assertStatus(system, 403);
    await assertStatus(await req(unrelated, 'GET', '/api/boards'), 401);
    await redeemVerification(unrelated, old.email);
    await legacy.goto(origin + '/login');
    await fillCredentials(legacy, old);
    const waitForExchange = () => legacy.waitForResponse(response =>
      response.url() === origin + '/api/auth/managed' && response.request().method() === 'POST');
    const denial = waitForExchange();
    await button(legacy, 'Sign in').click();
    const denied = await denial;
    await assertStatus(denied, 409);
    assert.equal(await denied.headerValue('set-cookie'), null);
    await expect(legacy.locator('main').getByRole('alert')).toContainText('This email is already associated');
    await expect(legacy).toHaveURL(origin + '/login');
    await assertStatus(await req(unrelated, 'GET', '/api' + historicalPath), 401);
    const { rows: [unbound] } = await db.query(`SELECT native_identity,
      (SELECT count(*)::int FROM session WHERE user_id=$1) AS sessions FROM "user" WHERE id=$1`, [oldId]);
    assert.deepEqual(unbound, { native_identity: null, sessions: 0 });

    // Approve the fixture UID for the historical profile created by this test.
    const returningEditor = await fixture.auth.getUserByEmail(old.email);
    assert.equal(returningEditor.emailVerified, true);
    const identity = fixture.environment.NEANDER_AUTH_TENANT_ID + '/' + returningEditor.uid;
    const approved = await db.query(
      'UPDATE "user" SET native_identity=$1 WHERE id=$2 AND email=$3 AND native_identity IS NULL',
      [identity, oldId, old.email],
    );
    assert.equal(approved.rowCount, 1);
    const recovery = waitForExchange();
    await button(legacy, 'Sign in').click();
    const restored = await recovery;
    await assertStatus(restored, 200);
    assert.equal((await restored.json()).user.id, oldId);
    await expect(legacy).toHaveURL(origin + '/');
    const historicalLink = legacy.getByRole('link', { name: /Historical launch/ });
    await expect(historicalLink).toHaveAttribute('href', historicalPath);
    await historicalLink.click();
    await expect(legacy.getByRole('heading', { name: 'Historical launch', exact: true })).toBeVisible();
    await assertStatus(await req(unrelated, 'GET', '/api' + historicalPath), 200);
    assert.equal((await db.query('SELECT owner_id FROM boards WHERE id=$1', [historicalBoard.id])).rows[0].owner_id, oldId);
    console.log('Company first use passed with keyboard setup, 375px review, persisted content, revocation and approved historical recovery.');
  } finally {
    for (const context of contexts) await context.close();
    if (evidence && videos.reviewer && videos.owner) {
      await writeFile(join(evidence, 'videos.json'), JSON.stringify({
        owner: await videos.owner.path(),
        reviewer: await videos.reviewer.path(),
      }));
    }
    await db.end();
  }
}
