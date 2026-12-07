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

test('reviewer entry points share the authorized snapshot across access changes', async (t) => {
  const unregister = register({ namespace: 'reviewer-snapshot-test' });
  t.after(() => unregister());
  const reviewerId = 'reviewer';
  const ownerId = 'owner';
  const auth = { getAuth: () => ({ api: { getSession: async () => ({ user: { id: reviewerId } }) } }) };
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

  function assertWhere(text, params, expected, values) {
    const where = text.match(/ where (.*?)(?= order by | limit |$)/)?.[1];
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
      assert.equal(params[Number(join[1]) - 1], reviewerId);

      if (boardRead) {
        assertWhere(text, params,
          '("boards"."id" = ? and ("boards"."owner_id" = ? or "board_reviewers"."reviewer_id" = ?))',
          [boardId, reviewerId, reviewerId]);
      } else {
        assertWhere(text, params,
          '("cards"."id" = ? and ("boards"."owner_id" = ? or ' +
            '("board_reviewers"."reviewer_id" = ? and "cards"."archived" = ?)))',
          [cardId, reviewerId, reviewerId, false]);
      }

      if (!state.granted || (!boardRead && state.archived)) return [];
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
      assertWhere(text, params, '("cards"."list_id" in (?) and "cards"."archived" = ?)', [listId, false]);
      return state.archived ? [] : [card];
    }
    if (table === 'card_labels' && !boardRead) {
      assertWhere(text, params, '("card_labels"."card_id" = ? and "labels"."board_id" = ?)', [cardId, boardId]);
    } else if (boardRead) {
      assertWhere(text, params, `"${table}"."card_id" in (?)`, [cardId]);
    } else {
      assertWhere(text, params, `"${table}"."card_id" = ?`, [cardId]);
    }
    return state.records.map((record, index) => {
      const id = String(index);
      if (table === 'checklist_items') return boardRead ? [cardId, true] : [id, cardId, record, true, index];
      if (table === 'comments') {
        return boardRead ? [cardId] : [id, cardId, reviewerId, 'Reviewer', record, '2026-01-01T00:00:00.000Z'];
      }
      if (table === 'card_labels') {
        return boardRead ? [cardId, id, record, '#000000'] : [id, boardId, record, '#000000'];
      }
      assert.fail(`Unexpected snapshot table: ${table}`);
    });
  }

  const pool = getDb().$client;
  t.mock.method(pool, 'query', async () => assert.fail('Protected reads must use the authorization transaction'));
  t.mock.method(pool, 'connect', async () => {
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

  const readBoard = () => BoardPage({ params: Promise.resolve({ boardId }) });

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
    assertTransaction('boards', 'lists', 'cards', 'card_labels', 'checklist_items', 'comments');

    if (change.archived) {
      const { props } = await readBoard();
      assert.deepEqual(props.board.columns[0].cards, []);
      assertTransaction('boards', 'lists', 'cards');
    } else {
      await assert.rejects(readBoard(), { digest: /^(NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND)$/ });
      assertTransaction('boards');
    }
  }
});
