import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { register, require as requireTsx } from 'tsx/cjs/api';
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
  const unregister = register({ namespace: 'historical-binding-test' });
  t.after(() => unregister());
  const { tenantAuth } = unregister.require('../server/auth.ts', import.meta.url);
  const { getDb } = unregister.require('../server/db.ts', import.meta.url);
  const { POST } = unregister.require('../app/api/auth/managed/route.ts', import.meta.url);
  const { GET } = unregister.require('../app/api/boards/[boardId]/route.ts', import.meta.url);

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

test('board and card reads share an authorized snapshot and reviewer comment writes recheck access', async (t) => {
  const previousAppUrl = process.env.CADENCE_APP_URL;
  process.env.CADENCE_APP_URL = 'https://snapshot.invalid';
  t.after(() => {
    if (previousAppUrl === undefined) delete process.env.CADENCE_APP_URL;
    else process.env.CADENCE_APP_URL = previousAppUrl;
  });
  const unregister = register({ namespace: 'reviewer-snapshot-test' });
  t.after(() => unregister());
  const reviewerId = 'reviewer';
  const ownerId = 'owner';
  let userId = reviewerId;
  const auth = { getAuth: () => ({ api: { getSession: async () => ({ user: { id: userId } }) } }) };
  const originalRequire = Module.prototype.require;
  t.mock.method(Module.prototype, 'require', function (specifier) {
    const filename = this.filename?.split('?')[0];
    if (filename?.endsWith('/server/api.ts') && specifier === './auth') return auth;
    if (filename?.endsWith('/boards/[boardId]/page.tsx')) {
      if (specifier === '../../../../server/auth') return auth;
      if (specifier === 'next/headers') return { headers: async () => new Headers() };
    }
    return originalRequire.apply(this, arguments);
  });

  const { getDb } = unregister.require('../server/db.ts', import.meta.url);
  const { default: BoardPage } = unregister.require('../app/(private)/boards/[boardId]/page.tsx', import.meta.url);
  const { POST: postComment } = unregister.require('../app/api/cards/[cardId]/comments/route.ts', import.meta.url);
  const routes = [
    ['checklist', 'checklist_items', 'text'],
    ['comments', 'comments', 'text'],
    ['labels', 'card_labels', 'name'],
  ].map(([name, table, field]) => ({
    name, table, field,
    GET: unregister.require(`../app/api/cards/[cardId]/${name}/route.ts`, import.meta.url).GET,
  }));

  const priorDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://snapshot.invalid/snapshot';
  t.after(() => {
    if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorDatabaseUrl;
  });

  const boardId = '10000000-0000-4000-8000-000000000002';
  const cardId = '10000000-0000-4000-8000-000000000001';
  const listId = 'list';
  const transactions = [];
  let committed;
  let pendingChange;
  let commentWrite;

  function assertWhere(text, params, expected, values) {
    const where = text.match(/ where (.*?)(?= group by | order by | limit | for |$)/)?.[1];
    assert.ok(where, 'expected a WHERE clause');
    assert.equal(where.replace(/\$\d+/g, '?'), expected);
    assert.deepEqual([...where.matchAll(/\$(\d+)/g)].map(([, index]) => params[Number(index) - 1]), values);
  }

  function queryRows(text, params, state, tables) {
    const table = text.match(/ from "([^"]+)"/)?.[1];
    tables.push(table);
    const card = [cardId, listId, 'Fictional brief', '', 0, null, state.archived, null];
    const boardRead = tables[0] === 'boards';

    if (tables.length === 1) {
      assert.ok(table === 'cards' || table === 'boards', 'authorize before reading protected data');
      const join = text.match(/left join "board_reviewers" on \("board_reviewers"\."board_id" = "boards"\."id" and "board_reviewers"\."reviewer_id" = \$(\d+)\)/);
      assert.ok(join, 'scope the reviewer grant to this board and reviewer');
      assert.equal(params[Number(join[1]) - 1], userId);

      if (boardRead) {
        assertWhere(text, params,
          '("boards"."id" = ? and ("boards"."owner_id" = ? or "board_reviewers"."reviewer_id" = ?))',
          [boardId, userId, userId]);
      } else {
        assertWhere(text, params,
          '("cards"."id" = ? and ("boards"."owner_id" = ? or ' +
            '("board_reviewers"."reviewer_id" = ? and "cards"."archived" = ?)))',
          [cardId, userId, userId, false]);
      }

      if (userId !== ownerId && (!state.granted || (!boardRead && state.archived))) return [];
      if (pendingChange) {
        committed = { ...committed, ...pendingChange, records: [...committed.records, 'Later'] };
        pendingChange = undefined;
      }
      return boardRead ? [[boardId, 'Board', ownerId]] : [[...card, boardId, ownerId]];
    }

    if (table === 'lists') {
      assertWhere(text, params, '"lists"."board_id" = ?', [boardId]);
      return [[listId, boardId, 'List', 0]];
    }
    if (table === 'cards') {
      const counting = text.startsWith('select count(*)');
      const archiveCount = userId === ownerId && counting && tables.filter(name => name === 'cards').length > 1;
      assertWhere(text, params, '("lists"."board_id" = ? and "cards"."archived" = ?)', [boardId, archiveCount]);
      const visible = state.archived === archiveCount;
      return counting ? [[Number(visible)]] : visible ? [[...card, '0']] : [];
    }
    if (table === 'board_reviewers' && boardRead && userId === ownerId) {
      assertWhere(text, params, '"board_reviewers"."board_id" = ?', [boardId]);
      return state.granted ? [[reviewerId, 'Reviewer']] : [];
    }
    if (table === 'labels' && boardRead && userId === ownerId) {
      assertWhere(text, params, '"labels"."board_id" = ?', [boardId]);
      return [];
    }
    if (table === 'card_labels' && !boardRead) {
      assertWhere(text, params, '("card_labels"."card_id" = ? and "labels"."board_id" = ?)', [cardId, boardId]);
    } else if (boardRead) {
      assertWhere(text, params, `"${table}"."card_id" in (?)`, [cardId]);
    } else {
      assertWhere(text, params, `"${table}"."card_id" = ?`, [cardId]);
    }
    if (boardRead && table === 'checklist_items') return [[cardId, state.records.length, state.records.length]];
    if (boardRead && table === 'comments') return [[cardId, state.records.length]];
    return state.records.map((record, index) => {
      const id = String(index);
      if (table === 'checklist_items') return [id, cardId, record, true, index];
      if (table === 'comments') {
        return [id, cardId, reviewerId, 'Reviewer', record, '2026-01-01T00:00:00.000Z'];
      }
      if (table === 'card_labels') {
        return boardRead ? [cardId, id, record, '#000000'] : [id, boardId, record, '#000000'];
      }
      assert.fail(`Unexpected snapshot table: ${table}`);
    });
  }

  function commentWriteRows(text, params, steps) {
    if (steps.length === 1) {
      const tables = [];
      const rows = queryRows(text, params, committed, tables);
      steps.push(...tables);
      return rows;
    }
    if (text.includes(' from "board_reviewers"')) {
      steps.push('lock grant');
      assert.match(text, / for share$/);
      assertWhere(text, params,
        '("board_reviewers"."board_id" = ? and "board_reviewers"."reviewer_id" = ?)', [boardId, reviewerId]);
      return committed.granted ? [[boardId]] : [];
    }
    if (text.includes(' from "cards"')) {
      steps.push('lock active card');
      assert.match(text, /inner join "lists" on "lists"\."id" = "cards"\."list_id"/);
      assert.match(text, / for share of "cards"$/);
      assertWhere(text, params,
        '("cards"."id" = ? and "cards"."archived" = ? and "lists"."board_id" = ?)', [cardId, false, boardId]);
      return committed.archived ? [] : [[cardId]];
    }
    if (text.includes('pg_advisory_xact_lock')) {
      steps.push('lock comment count');
      assert.deepEqual(params, [cardId]);
      return [];
    }
    if (text.includes(' from "comments"')) {
      steps.push('count comments');
      assertWhere(text, params, '"comments"."card_id" = ?', [cardId]);
      return [[0]];
    }
    if (text.startsWith('insert into "comments"')) {
      steps.push('insert comment');
      assert.deepEqual(params, [cardId, reviewerId, 'New comment']);
      return [['new-comment', cardId, reviewerId, 'New comment', '2026-01-01T00:00:00.000Z']];
    }
    assert.fail('Unexpected comment write query');
  }

  const pool = getDb().$client;
  t.mock.method(pool, 'query', async (query, params) => {
    assert.ok(commentWrite, 'Protected reads must use the authorization transaction');
    assert.equal(commentWrite.at(-1), 'commit', 'Look up the author after committing the comment');
    const authorTable = query.text.match(/^select "name" from "([^"]+)" where /)?.[1];
    assert.ok(authorTable, 'Read the author name');
    assertWhere(query.text, params, `"${authorTable}"."id" = ?`, [reviewerId]);
    commentWrite.push('read author');
    return { rows: [['Reviewer']] };
  });
  t.mock.method(pool, 'connect', async () => {
    if (commentWrite) {
      const steps = commentWrite;
      return {
        async query(query, params) {
          if (['begin', 'commit', 'rollback'].includes(query.text)) {
            steps.push(query.text);
            return { rows: [] };
          }
          assert.equal(steps[0], 'begin', 'Authorize and insert inside the write transaction');
          return { rows: commentWriteRows(query.text, params, steps) };
        },
        release() {},
      };
    }
    const tables = [];
    transactions.push(tables);
    let snapshot;
    return {
      async query(query, params) {
        if (query.text === 'begin isolation level repeatable read read only') {
          snapshot = committed;
          return { rows: [] };
        }
        if (['commit', 'rollback'].includes(query.text)) return { rows: [] };
        assert.ok(snapshot, 'reads must use a repeatable-read, read-only transaction');
        return { rows: queryRows(query.text, params, snapshot, tables) };
      },
      release() {},
    };
  });

  function startRead(change) {
    committed = { granted: true, archived: false, records: ['Existing'] };
    pendingChange = change;
  }

  function assertTransaction(...tables) {
    assert.deepEqual(transactions.splice(0), [tables]);
  }

  const readBoard = () => BoardPage({ params: Promise.resolve({ boardId }), searchParams: Promise.resolve({}) });

  const invalidCardId = 'invalid';
  for (const { name, GET } of routes) {
    const response = await GET(new Request(`https://snapshot.invalid/api/cards/${invalidCardId}/${name}`), {
      params: Promise.resolve({ cardId: invalidCardId }),
    });
    assert.ok(response.status >= 400 && response.status < 500, `${name} rejects malformed card IDs`);
    assert.deepEqual(transactions, [], `${name} validates the card ID before connecting`);
  }

  for (const change of [{ granted: false }, { archived: true }]) {
    for (const { name, table, field, GET } of routes) {
      const read = () => GET(new Request(`https://snapshot.invalid/api/cards/${cardId}/${name}`), {
        params: Promise.resolve({ cardId }),
      });

      startRead(change);
      const response = await read();
      assert.equal(response.status, 200, name);
      assert.deepEqual((await response.json()).map((row) => row[field]), ['Existing'], name);
      assertTransaction('cards', table);

      assert.equal((await read()).status, 404, name);
      assertTransaction('cards');
    }

    startRead(change);
    const { props: { board } } = await readBoard();
    const [card] = board.columns[0].cards;
    assert.equal(card.id, cardId);
    assert.deepEqual(card.labels.map((label) => label.name), ['Existing']);
    assert.equal(card.checklistTotal, 1);
    assert.equal(card.commentCount, 1);
    assertTransaction('boards', 'lists', 'cards', 'cards', 'card_labels', 'checklist_items', 'comments');

    if (change.archived) {
      const { props } = await readBoard();
      assert.deepEqual(props.board.columns[0].cards, []);
      assertTransaction('boards', 'lists', 'cards', 'cards');
    } else {
      await assert.rejects(readBoard(), { digest: /^(NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND)$/ });
      assertTransaction('boards');
    }
  }

  userId = ownerId;
  startRead({ granted: false });
  const { props: ownerSnapshot } = await readBoard();
  assert.deepEqual(ownerSnapshot.initialReviewer, { id: reviewerId, name: 'Reviewer' });
  assert.equal(ownerSnapshot.initialBoard.columns[0].cards[0].commentCount, 1);
  assertTransaction('boards', 'lists', 'labels', 'cards', 'cards', 'card_labels', 'checklist_items', 'comments', 'cards', 'board_reviewers');

  const { props: ownerAfterRevocation } = await readBoard();
  assert.equal(ownerAfterRevocation.initialReviewer, null);
  assert.equal(ownerAfterRevocation.initialBoard.columns[0].cards[0].commentCount, 2);
  assertTransaction('boards', 'lists', 'labels', 'cards', 'cards', 'card_labels', 'checklist_items', 'comments', 'cards', 'board_reviewers');

  userId = reviewerId;
  const writeComment = () => postComment(new Request(`https://snapshot.invalid/api/cards/${cardId}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://snapshot.invalid' },
    body: JSON.stringify({ text: 'New comment' }),
  }), { params: Promise.resolve({ cardId }) });

  startRead();
  commentWrite = [];
  const accepted = await writeComment();
  assert.equal(accepted.status, 201);
  const created = await accepted.json();
  assert.equal(created.authorName, 'Reviewer');
  assert.equal(created.canDelete, false);
  assert.deepEqual(commentWrite, [
    'begin', 'cards', 'lock grant', 'lock active card', 'lock comment count', 'count comments',
    'insert comment', 'commit', 'read author',
  ]);

  for (const [change, locks] of [
    [{ granted: false }, ['lock grant']],
    [{ archived: true }, ['lock grant', 'lock active card']],
  ]) {
    startRead(change);
    commentWrite = [];
    const denied = await writeComment();
    assert.equal(denied.status, 404);
    assert.deepEqual(commentWrite, ['begin', 'cards', ...locks, 'rollback']);
  }
});
