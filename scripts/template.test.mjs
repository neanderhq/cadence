import assert from 'node:assert/strict';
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

test('card details use the authorized snapshot across reviewer access changes', async (t) => {
  const unregister = register({ namespace: 'reviewer-snapshot-test' });
  t.after(() => unregister());
  const { getDb } = unregister.require('../server/db.ts', import.meta.url);
  const { withReadableCard } = unregister.require('../server/reviewer-access.ts', import.meta.url);
  const { checklistItems } = unregister.require('../server/schema.ts', import.meta.url);
  const { eq } = unregister.require('drizzle-orm', import.meta.url);
  const priorDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://snapshot.invalid/snapshot';
  t.after(() => {
    if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorDatabaseUrl;
  });

  const cardId = '10000000-0000-4000-8000-000000000001';
  const cardRow = [cardId, 'list', 'Fictional brief', '', 0, null, false, null, 'board', 'owner'];
  let committed;
  const queryRows = ({ text }, state) => {
    if (text.includes('from "cards"')) return state.granted && !state.archived ? [cardRow] : [];
    if (text.includes('from "checklist_items"')) return state.items.map((item) => [item]);
    assert.fail(`Unexpected snapshot query: ${text}`);
  };
  const pool = getDb().$client;
  t.mock.method(pool, 'query', async (query) => ({ rows: queryRows(query, committed) }));
  t.mock.method(pool, 'connect', async () => {
    let snapshot;
    return {
      async query(query) {
        if (query.text === 'begin isolation level repeatable read read only') {
          snapshot = committed;
          return { rows: [] };
        }
        if (['begin', 'commit', 'rollback'].includes(query.text)) return { rows: [] };
        return { rows: queryRows(query, snapshot ?? committed) };
      },
      release() {},
    };
  });

  for (const change of [{ granted: false }, { archived: true }]) {
    committed = { granted: true, archived: false, items: ['Existing item'] };
    const response = await withReadableCard('reviewer', cardId, async (db, { card }) => {
      committed = { ...committed, ...change, items: [...committed.items, 'Later item'] };
      const items = await db.select({ text: checklistItems.text }).from(checklistItems)
        .where(eq(checklistItems.cardId, card.id));
      return Response.json(items);
    });
    assert.deepEqual(await response.json(), [{ text: 'Existing item' }]);
    await assert.rejects(withReadableCard('reviewer', cardId, async () => {
      assert.fail('A new read must stop before querying card details');
    }), { status: 404 });
  }
});
