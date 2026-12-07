import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import pg from 'pg';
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

test('board owners can free a comment slot after revoking reviewer access', async (t) => {
  const db = new DatabaseSync(':memory:');
  const boardId = '00000000-0000-4000-8000-000000000001';
  const commentId = '00000000-0000-4000-8000-000000000002';
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql:///cadence_comment_test';
  t.after(() => {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    db.close();
  });

  db.exec(`
    CREATE TABLE boards (id TEXT PRIMARY KEY, owner_id TEXT);
    CREATE TABLE board_reviewers (board_id TEXT PRIMARY KEY, reviewer_id TEXT);
    CREATE TABLE lists (id TEXT PRIMARY KEY, board_id TEXT);
    CREATE TABLE cards (id TEXT PRIMARY KEY, list_id TEXT);
    CREATE TABLE comments (id TEXT PRIMARY KEY, card_id TEXT, author_id TEXT);
    INSERT INTO lists VALUES ('list', '${boardId}');
    INSERT INTO cards VALUES ('card', 'list');
    INSERT INTO boards VALUES ('${boardId}', 'owner');
    INSERT INTO board_reviewers VALUES ('${boardId}', 'reviewer');
    INSERT INTO comments VALUES ('${commentId}', 'card', 'reviewer');
    WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM slots WHERE n < 499)
      INSERT INTO comments SELECT n, 'card', 'owner' FROM slots;
  `);

  async function query(config, params = []) {
    // SQLite runs the authorization queries in memory without PostgreSQL row locks.
    const statement = db.prepare(config.text.replace(/ for no key update$/i, ''));
    statement.setReturnArrays(config.rowMode === 'array');
    const bindings = Object.fromEntries(params.map((value, index) => [`$${index + 1}`, value]));
    return { rows: statement.all(bindings) };
  }
  t.mock.method(pg.Pool.prototype, 'query', query);
  t.mock.method(pg.Pool.prototype, 'connect', async () => ({ query, release() {} }));

  const { deleteBoardComment } = requireTsx('../server/api.ts', import.meta.url);
  const { revokeBoardReviewer } = requireTsx('../server/reviewer-access.ts', import.meta.url);
  const count = db.prepare("SELECT count(*) AS total FROM comments WHERE card_id = 'card'");
  await assert.rejects(deleteBoardComment('reviewer', commentId), { status: 404 });
  await revokeBoardReviewer('owner', boardId, 'reviewer');
  await assert.rejects(deleteBoardComment('reviewer', commentId), { status: 404 });
  await assert.rejects(deleteBoardComment('outsider', commentId), { status: 404 });
  assert.equal(count.get().total, 500);
  await deleteBoardComment('owner', commentId);
  assert.equal(db.prepare('SELECT id FROM comments WHERE id = ?').get(commentId), undefined);
  assert.equal(count.get().total, 499);
});
