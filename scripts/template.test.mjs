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

test('card detail shows comment deletion only to the board owner', () => {
  const { CardCommentList } = requireTsx('../app/(private)/card-detail.tsx', import.meta.url);
  const props = {
    comments: [{
      id: 'reviewer-comment',
      authorId: 'reviewer',
      authorName: 'Reviewer',
      text: 'Reviewer comment',
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
    saving: false,
    onDelete() {},
  };
  const deleteButton = /<button\b[^>]*>Delete<\/button>/;
  const ownerMarkup = renderToStaticMarkup(createElement(CardCommentList, { ...props, reviewOnly: false }));
  assert.match(ownerMarkup, /<p>Reviewer comment<\/p>/);
  assert.match(ownerMarkup, deleteButton);

  const reviewerMarkup = renderToStaticMarkup(createElement(CardCommentList, { ...props, reviewOnly: true }));
  assert.match(reviewerMarkup, /<p>Reviewer comment<\/p>/);
  assert.doesNotMatch(reviewerMarkup, deleteButton);
});

test('board owners can free a comment slot after revoking reviewer access', async (t) => {
  const db = new DatabaseSync(':memory:');
  const boardId = '00000000-0000-4000-8000-000000000001';
  const commentId = '00000000-0000-4000-8000-000000000002';
  const cardId = '00000000-0000-4000-8000-000000000003';
  const ownerCommentId = '00000000-0000-4000-8000-000000000004';
  const replacementId = '00000000-0000-4000-8000-000000000005';
  const otherBoardId = '00000000-0000-4000-8000-000000000006';
  const createdAt = '2026-01-01T00:00:00.000Z';
  const origin = 'http://localhost:3000';
  const tenantId = 'fixture-tenant';
  const env = {
    DATABASE_URL: 'postgresql:///cadence_comment_test',
    CADENCE_APP_URL: origin,
    NEANDER_AUTH_API_KEY: 'fixture',
    NEANDER_AUTH_DOMAIN: 'auth.example.test',
    NEANDER_AUTH_PROJECT_ID: 'fixture-project',
    NEANDER_AUTH_TENANT_ID: tenantId,
    FIREBASE_AUTH_EMULATOR_HOST: undefined,
  };
  const previousEnv = Object.keys(env).map(key => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    db.close();
  });
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  db.exec(`
    CREATE TABLE boards (id TEXT PRIMARY KEY, owner_id TEXT);
    CREATE TABLE board_reviewers (board_id TEXT PRIMARY KEY, reviewer_id TEXT);
    CREATE TABLE lists (id TEXT PRIMARY KEY, board_id TEXT);
    CREATE TABLE cards (
      id TEXT PRIMARY KEY, list_id TEXT, title TEXT, description TEXT,
      position INTEGER, due_date TEXT, archived INTEGER, archived_at TEXT
    );
    CREATE TABLE comments (
      id TEXT PRIMARY KEY NOT NULL ON CONFLICT REPLACE DEFAULT '${replacementId}',
      card_id TEXT, author_id TEXT, text TEXT,
      created_at TEXT NOT NULL ON CONFLICT REPLACE DEFAULT '${createdAt}'
    );
    INSERT INTO lists VALUES ('list', '${boardId}');
    INSERT INTO cards VALUES ('${cardId}', 'list', 'Card', '', 0, NULL, 0, NULL);
    INSERT INTO boards VALUES ('${boardId}', 'owner'), ('${otherBoardId}', 'other-owner');
    INSERT INTO board_reviewers VALUES ('${boardId}', 'reviewer');
    INSERT INTO comments (id, card_id, author_id, text) VALUES
      ('${commentId}', '${cardId}', 'reviewer', 'Reviewer comment'),
      ('${ownerCommentId}', '${cardId}', 'owner', 'Owner comment');
    WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM slots WHERE n < 498)
      INSERT INTO comments (id, card_id, author_id, text) SELECT n, '${cardId}', 'owner', 'Existing comment' FROM slots;
  `);

  const { getTableColumns, getTableName } = requireTsx('drizzle-orm', import.meta.url);
  const { session, user } = requireTsx('../server/schema.ts', import.meta.url);
  const { sessionCookieName, sessionId, tenantAuth } = requireTsx('../server/auth.ts', import.meta.url);
  const accounts = ['owner', 'reviewer', 'outsider', 'other-owner'];

  // Authentication selects the full user and session records.
  function seedAuthTable(table, rows) {
    const columns = getTableColumns(table);
    const name = getTableName(table);
    const definitions = Object.values(columns).map(column => `"${column.name}" TEXT`);
    db.exec(`CREATE TABLE "${name}" (${definitions.join(', ')})`);
    const keys = Object.keys(rows[0]);
    const fields = keys.map(key => `"${columns[key].name}"`);
    const values = keys.map(() => '?');
    const insert = db.prepare(`INSERT INTO "${name}" (${fields.join(', ')}) VALUES (${values.join(', ')})`);
    for (const row of rows) insert.run(...keys.map(key => row[key]));
  }

  seedAuthTable(user, accounts.map(id => ({ id, name: id, nativeIdentity: `${tenantId}/${id}` })));
  seedAuthTable(session, accounts.map(userId => ({
    id: sessionId(userId),
    userId,
    createdAt,
    expiresAt: '9999-01-01T00:00:00.000Z',
  })));

  const { initializeApp, deleteApp } = requireTsx('firebase-admin/app', import.meta.url);
  const app = initializeApp({
    projectId: env.NEANDER_AUTH_PROJECT_ID,
    credential: {
      async getAccessToken() { throw new Error('The test must use the stubbed identity provider'); },
    },
  }, 'cadence');
  t.after(() => deleteApp(app));
  t.mock.method(tenantAuth(), 'getUser', async id => {
    assert.ok(accounts.includes(id));
    return { disabled: false };
  });

  async function query(config, params = []) {
    if (config.text === 'SELECT pg_advisory_xact_lock(hashtextextended($1, 3))') return { rows: [] };
    let sql = config.text.replace(/ for (?:no key update|share(?: of "cards")?)$/i, '');
    // The fixture's NOT NULL constraints apply the column defaults for explicit NULLs.
    if (sql.startsWith('insert into "comments"')) sql = sql.replace(/\bdefault\b/gi, 'NULL');
    const statement = db.prepare(sql);
    statement.setReturnArrays(config.rowMode === 'array');
    const bindings = Object.fromEntries(params.map((value, index) => [
      `$${index + 1}`, typeof value === 'boolean' ? Number(value) : value,
    ]));
    return { rows: statement.all(bindings) };
  }
  t.mock.method(pg.Pool.prototype, 'query', query);
  t.mock.method(pg.Pool.prototype, 'connect', async () => ({ query, release() {} }));

  const { GET: getComment, DELETE: deleteComment } = requireTsx('../app/api/comments/[commentId]/route.ts', import.meta.url);
  const { GET: listComments, POST: createComment } = requireTsx('../app/api/cards/[cardId]/comments/route.ts', import.meta.url);
  const { revokeBoardReviewer } = requireTsx('../server/reviewer-access.ts', import.meta.url);
  const count = db.prepare('SELECT count(*) AS total FROM comments WHERE card_id = ?');
  const findComment = db.prepare('SELECT id FROM comments WHERE id = ?');
  const text = 'Replacement comment';

  function request(method, path, account, body) {
    const headers = { origin, cookie: `${sessionCookieName()}=${account}` };
    if (body) headers['content-type'] = 'application/json';
    return new Request(new URL(path, origin), { method, headers, body: JSON.stringify(body) });
  }

  const cardPath = `/api/cards/${cardId}/comments`;
  const cardContext = { params: Promise.resolve({ cardId }) };
  const commentPath = `/api/comments/${commentId}`;
  const commentContext = { params: Promise.resolve({ commentId }) };
  const ownerComment = await getComment(
    request('GET', `/api/comments/${ownerCommentId}`, 'owner'),
    { params: Promise.resolve({ commentId: ownerCommentId }) },
  );
  assert.equal(ownerComment.status, 200);
  assert.equal((await ownerComment.json()).id, ownerCommentId);
  assert.equal((await getComment(request('GET', commentPath, 'owner'), commentContext)).status, 404);
  assert.equal((await getComment(request('GET', commentPath, 'reviewer'), commentContext)).status, 404);

  const shared = await listComments(request('GET', cardPath, 'reviewer'), cardContext);
  assert.equal(shared.status, 200);
  assert.ok((await shared.json()).some(comment => comment.id === commentId));
  assert.equal((await deleteComment(request('DELETE', commentPath, 'reviewer'), commentContext)).status, 404);
  await revokeBoardReviewer('owner', boardId, 'reviewer');
  assert.equal((await listComments(request('GET', cardPath, 'reviewer'), cardContext)).status, 404);
  assert.equal((await deleteComment(request('DELETE', commentPath, 'reviewer'), commentContext)).status, 404);
  assert.equal((await deleteComment(request('DELETE', commentPath, 'outsider'), commentContext)).status, 404);
  assert.equal((await deleteComment(request('DELETE', commentPath, 'other-owner'), commentContext)).status, 404);
  assert.equal(findComment.get(commentId)?.id, commentId);
  assert.equal(count.get(cardId).total, 500);
  const full = await createComment(request('POST', cardPath, 'owner', { text }), cardContext);
  assert.equal(full.status, 400);
  assert.match((await full.json()).error, /up to 500 comments/);

  assert.equal((await deleteComment(request('DELETE', commentPath, 'owner'), commentContext)).status, 204);
  assert.equal(findComment.get(commentId), undefined);
  assert.equal(count.get(cardId).total, 499);
  const created = await createComment(request('POST', cardPath, 'owner', { text }), cardContext);
  assert.equal(created.status, 201);
  const replacement = await created.json();
  assert.equal(replacement.authorId, 'owner');
  assert.equal(replacement.text, text);
  assert.equal(findComment.get(replacement.id)?.id, replacement.id);
  assert.equal(count.get(cardId).total, 500);
});
