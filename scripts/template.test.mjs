import assert from 'node:assert/strict';
import test from 'node:test';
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

test('board card pages contain bounded card and count rows', async () => {
  const { drizzle } = requireTsx('drizzle-orm/node-postgres', import.meta.url);
  const { loadBoardCardPage } = requireTsx('../server/board-card-page.ts', import.meta.url);
  const boardId = '00000000-0000-4000-8000-000000000001';
  const listId = '00000000-0000-4000-8000-000000000002';
  const fixture = Array.from({ length: 215 }, (_, index) => ({
    id: `00000000-0000-4000-8001-${String(index).padStart(12, '0')}`,
    title: `Editorial brief ${index + 1}`,
    checklist: index % 2 ? [true, false, true] : [],
    comments: index % 3,
  }));
  const countQueries = [];
  let displayedIds;
  const db = drizzle({ client: {
    async query({ text }, params) {
      if (text.includes('from "cards"')) {
        assert.match(text, /"lists"\."board_id" = \$1/);
        assert.equal(params[0], boardId);
        if (text.startsWith('select count(*)')) return { rows: [[String(fixture.length)]] };
        assert.match(text, /order by "cards"\."position" asc, "cards"\."id" asc limit \$\d+/);
        const [, limit, offset = 0] = params;
        assert.equal(limit, 100);
        const selected = fixture.slice(offset, offset + limit);
        displayedIds = selected.map(({ id }) => id);
        return { rows: selected.map(({ id, title }, index) => [
          id, listId, title, '', offset + index, null, false, null, String(offset + index),
        ]) };
      }
      assert.deepEqual(params, displayedIds);
      if (text.includes('from "card_labels"')) return { rows: [] };

      const table = text.includes('from "checklist_items"') ? 'checklist_items' : 'comments';
      assert.ok(text.includes(`from "${table}" where "${table}"."card_id" in (`));
      assert.ok(text.endsWith(`group by "${table}"."card_id"`));
      assert.ok(text.includes('count(*)'));
      if (table === 'checklist_items') assert.ok(text.includes('count(*) filter (where "checklist_items"."done")'));
      const selected = fixture.filter(({ id }) => params.includes(id));
      const rows = table === 'checklist_items'
        ? selected.filter(({ checklist }) => checklist.length).map(({ id, checklist }) => [
          id, String(checklist.length), String(checklist.filter(Boolean).length),
        ])
        : selected.filter(({ comments }) => comments).map(({ id, comments }) => [id, String(comments)]);
      assert.ok(rows.length <= displayedIds.length);
      assert.equal(new Set(rows.map(([id]) => id)).size, rows.length);
      countQueries.push(table);
      return { rows };
    },
  } });

  for (const page of [1, 2, 3]) {
    const offset = (page - 1) * 100;
    const result = await loadBoardCardPage(db, boardId, true, page);
    assert.equal(result.page, page);
    assert.equal(result.pageCount, 3);
    assert.deepEqual(result.cards.map(({ view, listIndex }) => [
      view.id, listIndex, view.checklistTotal, view.checklistDone, view.commentCount,
    ]), fixture.slice(offset, offset + 100).map(({ id, checklist, comments }, index) => [
      id, offset + index, checklist.length, checklist.filter(Boolean).length, comments,
    ]));
  }
  assert.deepEqual(countQueries.sort(), [
    'checklist_items', 'checklist_items', 'checklist_items', 'comments', 'comments', 'comments',
  ]);
});
