import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/postcss';

const { build } = createRequire(import.meta.resolve('tsx'))('esbuild');
const postcss = createRequire(import.meta.resolve('@tailwindcss/postcss'))('postcss');
const root = resolve(import.meta.dirname, '..');
const label = { id: 'blog', name: 'Blog', color: '#276b60' };
const urgent = { id: 'urgent', name: 'Urgent', color: '#bb3636' };
const makeCard = (id, title, labels = []) => ({ id, title, labels, description: 'Fictional readable brief.', dueDate: null, checklistDone: 0, checklistTotal: 0, commentCount: 0 });
const board = { id: 'fictional-board', name: 'Fictional campaign', columns: [
  { id: 'ideas', name: 'Ideas', position: 0, cards: [makeCard('alpha', 'Alpha brief', [label]), makeCard('hidden', 'Hidden brief'), makeCard('beta', 'Beta brief', [urgent])] },
  { id: 'review', name: 'Review', position: 1, cards: [makeCard('gamma', 'Gamma brief', [label]), makeCard('delta', 'Delta brief', [urgent])] },
  { id: 'empty', name: 'Empty', position: 2, cards: [] },
] };
const stub = (name) => `import React from 'react'; export default function Component({children, href, ...props}) { return React.createElement('${name}', {...props, href}, children); }`;
const bundle = await build({
  absWorkingDir: root, bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' },
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {BoardClient} from './app/(private)/board-client'; import {CardDetail} from './app/(private)/card-detail'; import {PageLoader, WorkspaceSkeleton, BoardSkeleton} from './components/loading-states'; const root = createRoot(document.getElementById('root')); const board = ${JSON.stringify(board)}; root.render(<BoardClient initialBoard={board} initialArchivedCards={[]} initialReviewer={null}/>); window.showReviewer = () => root.render(<CardDetail boardId={board.id} cardId="alpha" columns={board.columns} initialPosition={0} reviewOnly onClose={() => {}}/>); window.showLoading = (kind) => root.render(kind === 'page' ? <PageLoader /> : kind === 'board' ? <BoardSkeleton /> : <WorkspaceSkeleton />);`, resolveDir: root, loader: 'tsx' },
  plugins: [{ name: 'isolated-next-elements', setup(builder) {
    builder.onResolve({ filter: /^next\/(link|image|navigation)$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: path.endsWith('navigation') ? 'export const useRouter = () => ({replace() {}, refresh() {}});' : stub(path.endsWith('image') ? 'img' : 'a'), loader: 'js', resolveDir: root }));
  } }],
});
const styles = await postcss([tailwind()]).process(await readFile(resolve(root, 'app/style.css'), 'utf8'), { from: resolve(root, 'app/style.css') });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
let touchContext;
let page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const moves = [];
const orders = [];
const writes = [];
let rejectMove = false;
let rejectText = false;
let holdText;
let holdRead;
const details = new Map(board.columns.flatMap((column) => column.cards.map((card) => [card.id, { ...card, listId: column.id, archived: false }])));
const handleRoute = async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/test.js"></script></body></html>' });
  if (path === '/style.css') return route.fulfill({ contentType: 'text/css', body: styles.css });
  if (path === '/test.js') return route.fulfill({ contentType: 'application/javascript', body: bundle.outputFiles[0].text });
  if (path === '/cadence-logo.png') return route.fulfill({ contentType: 'image/png', body: await readFile(resolve(root, 'public/cadence-logo.png')) });
  if (path.startsWith('/api/') && request.method() === 'GET' && holdRead) await holdRead.promise;
  if (path.endsWith('/move')) {
    moves.push(request.postDataJSON());
    return json(rejectMove ? { error: 'Fictional move unavailable.' } : {}, rejectMove ? 503 : 200);
  }
  if (path.endsWith('/reorder')) { orders.push(request.postDataJSON()); return json({}); }
  if (path.startsWith('/api/lists/') && path.endsWith('/cards')) return json(makeCard('created', request.postDataJSON().title), 201);
  if (path.endsWith('/checklist') || path.endsWith('/comments')) return json([]);
  if (path.endsWith('/labels/search')) {
    const { query = '' } = request.postDataJSON();
    const catalog = [label, urgent];
    return json({
      labels: catalog.filter(item => item.name.toLowerCase().includes(query.toLowerCase())),
      next: null,
      exact: catalog.find(item => item.name.toLowerCase() === query.toLowerCase()) ?? null,
    });
  }
  if (path.endsWith('/labels')) return json({ labels: details.get(path.split('/')[3])?.labels ?? [], next: null });
  if (path.startsWith('/api/cards/')) {
    const card = details.get(path.split('/')[3]);
    if (request.method() === 'PATCH') {
      const change = request.postDataJSON();
      writes.push(change);
      if (holdText) await holdText.promise;
      if (rejectText) return json({ error: 'Fictional save unavailable.' }, 503);
      Object.assign(card, change);
    }
    return json(card);
  }
  return route.fulfill({ status: 204, body: '' });
};
await context.route('**/*', handleRoute);

const card = (id) => page.locator(`#card-${id}`);
const openCard = (id) => page.locator(`#open-card-${id}`);
const column = (name) => page.locator('.list-column').filter({ has: page.getByRole('heading', { name, exact: true }) });
const button = (root, name) => root.getByRole('button', { name, exact: true });
const drawer = () => page.getByRole('dialog');
async function reset() { await page.goto('http://cadence-ui.test/'); await expect(card('alpha')).toBeVisible(); }
async function beginDrag(source, destination, fraction = .2) {
  const start = await source.boundingBox();
  const end = await destination.boundingBox();
  assert.ok(start && end);
  await page.mouse.move(start.x + start.width / 2, start.y + 25);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 12, start.y + 25, { steps: 3 });
  await page.mouse.move(end.x + end.width / 2, end.y + end.height * fraction, { steps: 20 });
  await expect(page.locator('.card-insertion-slot')).toHaveCount(1);
}

try {
  await reset();
  await page.evaluate(() => window.showLoading('page'));
  const splash = page.locator('.page-loader');
  const logo = splash.locator('img');
  await expect(splash).toBeVisible();
  await expect(splash.getByText('Loading Cadence…')).toHaveClass('sr-only');
  await expect(logo).toHaveJSProperty('naturalWidth', 84);
  assert.equal(await splash.evaluate((element) => getComputedStyle(element).backgroundColor), 'oklch(1 0 0)');
  assert.equal(await logo.evaluate((element) => getComputedStyle(element).animationName), 'cadence-logo-spin');
  const logoBounds = await logo.boundingBox();
  assert.ok(Math.abs(logoBounds.x + logoBounds.width / 2 - 720) < 1);
  assert.ok(Math.abs(logoBounds.y + logoBounds.height / 2 - 500) < 1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await logo.evaluate((element) => getComputedStyle(element).animationName), 'none');
  await page.setViewportSize({ width: 375, height: 560 });
  const mobileLogoBounds = await logo.boundingBox();
  assert.equal(mobileLogoBounds.x + mobileLogoBounds.width / 2, 187.5);
  assert.equal(mobileLogoBounds.y + mobileLogoBounds.height / 2, 280);
  for (const kind of ['workspace', 'board']) {
    await page.evaluate((value) => window.showLoading(value), kind);
    const placeholders = page.locator('[data-slot="skeleton"]');
    await expect(placeholders.first()).toBeVisible();
    await expect(page.locator('input, button, textarea, .page-loader')).toHaveCount(0);
    assert.equal(await placeholders.first().evaluate((element) => getComputedStyle(element, '::after').animationName), 'none');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await placeholders.first().evaluate((element) => getComputedStyle(element, '::after').animationName), 'skeleton-shimmer');
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await reset();
  await openCard('alpha').focus();
  await expect(openCard('alpha')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawer().getByRole('button', { name: /, edit title$/ })).toHaveText('Alpha brief');
  await expect(page.locator('.card-insertion-slot')).toHaveCount(0);
  await drawer().getByRole('button', { name: /, edit title$/ }).dblclick();
  await expect(drawer().getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
  await expect(drawer()).toBeVisible();
  await button(drawer(), 'Close card details').click();
  await expect(openCard('alpha')).toBeFocused();
  await reset();
  holdRead = Promise.withResolvers();
  await card('alpha').click();
  await expect(drawer().getByRole('status')).toHaveText('Loading card details…');
  await expect(drawer()).toHaveAccessibleName('Card details');
  await expect(button(drawer(), 'Close card details')).toBeFocused();
  await expect(drawer().getByRole('textbox')).toHaveCount(0);
  await expect(drawer().locator('[data-slot="skeleton"]').first()).toBeVisible();
  holdRead.resolve(); holdRead = null;
  await expect(drawer().getByRole('button', { name: /, edit title$/ })).toHaveText('Alpha brief');
  await expect(drawer().locator('[data-slot="skeleton"]')).toHaveCount(0);
  await button(drawer(), 'Close card details').click();
  await expect(openCard('alpha')).toBeFocused();
  await page.mouse.move(0, 0);

  await reset();
  assert.equal((await page.locator('.board-topbar').boundingBox()).x, 0);
  assert.equal((await page.locator('.board-topbar').boundingBox()).width, 1440);
  const controls = page.locator('.topbar [data-slot="button"], .board-heading-actions [data-slot="button"], [data-slot="tabs-list"], .board-filters input, .board-filters [data-slot="select-trigger"], #labels-filter-trigger');
  for (const control of await controls.all()) assert.equal(Math.round((await control.boundingBox()).height), 36, await control.evaluate((element) => element.outerHTML.slice(0, 350)));
  for (const control of await page.locator('.topbar [data-slot="button"], .board-filters input, .board-filters [data-slot="select-trigger"], #labels-filter-trigger').all()) assert.ok(['oklch(1 0 0)', 'rgba(0, 0, 0, 0)'].includes(await control.evaluate((element) => getComputedStyle(element).backgroundColor)));
  await button(page, 'Account menu').click();
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');
  const switcher = page.getByRole('tablist', { name: 'Board view' });
  await expect(switcher).toHaveCSS('padding', '2px');
  await expect(page.getByRole('tab', { name: 'Board', exact: true })).not.toHaveCSS('box-shadow', 'none');
  assert.equal(await page.getByRole('tab', { name: 'Board', exact: true }).evaluate((element) => getComputedStyle(element).borderTopWidth), '0px');
  assert.equal(await column('Ideas').evaluate((element) => getComputedStyle(element).borderTopWidth), '0px');
  await button(page, 'Actions for Ideas').click();
  const deletion = page.getByRole('menuitem', { name: 'Delete list' });
  assert.equal(await deletion.evaluate((element) => getComputedStyle(element).color), await deletion.locator('svg').evaluate((element) => getComputedStyle(element).color));
  await page.keyboard.press('Escape');
  await page.locator('#labels-filter-trigger').click();
  await page.getByRole('menuitemcheckbox', { name: 'Blog', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Urgent', exact: true }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Blog', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(card('alpha')).toBeVisible();
  await expect(card('beta')).toBeVisible();
  await expect(card('hidden')).toHaveCount(0);
  await expect(page.locator('.board-summary')).toHaveText('3 lists · 4 matching cards');
  await button(page, 'Clear filters').click();
  await expect(card('hidden')).toBeVisible();
  const cardHeight = (await card('alpha').boundingBox()).height;
  const moveDialog = page.getByRole('dialog', { name: 'Move to', exact: true });
  await button(card('alpha'), 'Move to').click();
  await expect(moveDialog).toBeVisible();
  expect((await card('alpha').boundingBox()).height).toBe(cardHeight);
  await moveDialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Review', exact: true }).click();
  await expect(moveDialog.getByRole('combobox').first()).toHaveText('Review');
  await page.keyboard.press('Escape');
  await expect(drawer()).toHaveCount(0);

  await card('alpha').locator('.label-chip').click();
  await expect(drawer().getByRole('button', { name: /, edit title$/ })).toHaveText('Alpha brief');
  await expect(drawer().getByRole('textbox', { name: 'Title', exact: true })).toHaveCount(0);
  await expect(drawer().getByRole('button', { name: /, edit description$/ })).toHaveText('Fictional readable brief.');
  const bounds = await drawer().boundingBox();
  assert.equal(bounds.x + bounds.width, 1440);
  assert.equal(bounds.y, 0);
  assert.equal(bounds.height, 1000);
  await drawer().getByRole('button', { name: /, edit title$/ }).press('Enter');
  const title = drawer().getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toBeFocused();
  await title.fill(' ');
  await page.keyboard.press('Escape');
  await expect(title).toHaveAccessibleDescription('Card title is required.');
  await expect(drawer()).toBeVisible();
  holdText = Promise.withResolvers();
  await title.fill('Alpha revised');
  await title.press('Tab');
  await expect(drawer().getByRole('button', { name: /, edit description$/ })).toBeFocused();
  await drawer().getByRole('button', { name: /, edit description$/ }).press('Enter');
  await expect(drawer().getByRole('status')).toHaveText('Saving…');
  const description = drawer().getByRole('textbox', { name: 'Description', exact: true });
  await description.fill('Fictional second edit queued while title saves.');
  await page.keyboard.press('Escape');
  await expect(drawer()).toBeVisible();
  holdText.resolve(); holdText = null;
  await expect(drawer()).toHaveCount(0);
  await expect(openCard('alpha')).toBeFocused();
  assert.equal(details.get('alpha').title, 'Alpha revised');
  assert.equal(details.get('alpha').description, 'Fictional second edit queued while title saves.');
  await card('alpha').click();
  await drawer().getByRole('button', { name: /, edit description$/ }).click();
  rejectText = true;
  await description.fill('Retain this failed draft.');
  await description.press('Tab');
  await expect(drawer().getByRole('status')).toHaveText('Changes not saved');
  await page.keyboard.press('Escape');
  await expect(description).toHaveValue('Retain this failed draft.');
  rejectText = false;
  await button(drawer(), 'Close card details').click();
  await expect(drawer()).toHaveCount(0);

  const input = page.getByLabel('New card title in Ideas');
  await expect(input).toHaveCount(0);
  await button(column('Ideas'), 'Add card').click();
  await expect(input).toBeFocused();
  await input.fill('Fictional retained draft');
  await button(column('Ideas'), 'Cancel').click();
  await button(column('Ideas'), 'Add card').click();
  await expect(input).toHaveValue('Fictional retained draft');
  await input.fill(' ');
  await button(column('Ideas'), 'Save card').click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription('Card title is required.');
  await input.fill('Fictional created brief');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(card('created')).toBeVisible();
  await expect(button(column('Ideas'), 'Add card')).toBeFocused();

  await reset();
  await beginDrag(card('alpha'), card('gamma'));
  await page.mouse.up();
  await expect(column('Review').locator('#open-card-alpha')).toBeVisible();
  assert.deepEqual(moves.at(-1), { listId: 'review', position: 0 });
  await expect(drawer()).toHaveCount(0);
  await expect(page.locator('.card-insertion-slot')).toHaveCount(0);
  assert.equal(orders.length, 0);
  await beginDrag(card('beta'), column('Empty').locator('.card-stack'));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(column('Ideas').locator('#open-card-beta')).toBeVisible();
  assert.equal(moves.length, 1);
  await beginDrag(card('beta'), column('Empty').locator('.card-stack'));
  await page.mouse.up();
  await expect(column('Empty').locator('#open-card-beta')).toBeVisible();
  assert.deepEqual(moves.at(-1), { listId: 'empty', position: 0 });
  await beginDrag(card('gamma'), card('delta'), .9);
  await page.mouse.up();
  await expect.poll(() => moves.at(-1)).toEqual({ listId: 'review', position: 2 });
  await expect(column('Review').locator('.task-card')).toHaveText(['Alpha briefMove to', 'Delta briefMove to', 'Gamma briefMove to'].map((text) => new RegExp(text.replace('Move to', '.*Move to'))));
  rejectMove = true;
  await beginDrag(card('hidden'), column('Empty').locator('.card-stack'));
  await page.mouse.up();
  await expect(page.getByRole('alert')).toContainText('Fictional move unavailable.');
  await expect(column('Ideas').locator('#open-card-hidden')).toBeVisible();
  rejectMove = false;
  await reset();
  await page.getByRole('searchbox', { name: 'Search cards' }).fill('brief');
  await page.locator('#labels-filter-trigger').click();
  await page.getByRole('menuitemcheckbox', { name: 'Urgent', exact: true }).click();
  await page.keyboard.press('Escape');
  await beginDrag(card('beta'), card('delta'));
  await page.mouse.up();
  await expect.poll(() => moves.at(-1)).toEqual({ listId: 'review', position: 1 });
  await reset();
  const header = await column('Ideas').locator('h2').boundingBox();
  const target = await column('Review').locator('h2').boundingBox();
  await page.mouse.move(header.x + 10, header.y + 8); await page.mouse.down();
  await page.mouse.move(target.x + 10, target.y + 8, { steps: 20 }); await page.mouse.up();
  await expect.poll(() => orders.length).toBe(1);
  assert.deepEqual(orders[0].listIds, ['review', 'ideas', 'empty']);
  await reset();
  await button(column('Ideas'), 'Reorder Ideas').focus(); await page.keyboard.press('Space');
  await expect(page.getByRole('status')).toContainText('column:ideas');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('status')).toContainText('column:review');
  await page.keyboard.press('Space');
  await expect.poll(() => orders.length).toBe(2);
  assert.deepEqual(orders.at(-1).listIds, ['review', 'ideas', 'empty']);
  await reset();
  // The list under the pointer is the target, wherever the dragged list was grabbed.
  const lists = board.columns.map(({ id, name }) => ({ id, name }));
  for (const source of lists) for (const destination of lists.filter((list) => list !== source)) {
    for (const [grab, drop] of [[.8, .1], [.1, .9]]) {
      await reset();
      const saved = orders.length;
      const start = await column(source.name).boundingBox();
      const end = await column(destination.name).boundingBox();
      assert.ok(start && end);
      await page.mouse.move(start.x + start.width * grab, start.y + 6); await page.mouse.down();
      await page.mouse.move(start.x + start.width * grab + 12, start.y + 6, { steps: 3 });
      await page.mouse.move(end.x + end.width * drop, end.y + 6, { steps: 20 }); await page.mouse.up();
      const move = `${source.name} onto ${destination.name}, grabbed at ${grab} and dropped at ${drop}`;
      await expect.poll(() => orders.length, { message: move }).toBe(saved + 1);
      const order = lists.map((list) => list.id).filter((id) => id !== source.id);
      order.splice(lists.indexOf(destination), 0, source.id);
      assert.deepEqual(orders.at(-1).listIds, order, move);
      await expect(page.locator('.list-column h2')).toHaveText(order.map((id) => lists.find((list) => list.id === id).name));
    }
  }
  await reset();
  await openCard('alpha').focus(); await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-insertion-slot')).toHaveCount(1);
  await page.keyboard.press('Space');
  await expect(drawer()).toHaveCount(0);
  await expect.poll(() => moves.at(-1)).toEqual({ listId: 'ideas', position: 1 });
  await reset();
  await openCard('gamma').focus(); await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-insertion-slot')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect.poll(() => moves.at(-1)).toEqual({ listId: 'review', position: 1 });
  await expect(drawer()).toHaveCount(0);

  await page.close();
  touchContext = await browser.newContext({ viewport: { width: 1100, height: 900 }, hasTouch: true });
  await touchContext.route('**/*', handleRoute);
  page = await touchContext.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await reset();
  const touch = await touchContext.newCDPSession(page);
  const touchSource = await card('alpha').boundingBox();
  const touchTarget = await column('Empty').locator('.card-stack').boundingBox();
  const touchPoint = (pointX, pointY) => [{ x: pointX, y: pointY, radiusX: 1, radiusY: 1, force: 1, id: 1 }];
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touchPoint(touchSource.x + touchSource.width / 2, touchSource.y + 25) });
  await page.waitForTimeout(240);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touchPoint(touchTarget.x + touchTarget.width / 2, touchTarget.y + 30) });
  await expect(page.locator('.card-insertion-slot')).toHaveCount(1);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(column('Empty').locator('#open-card-alpha')).toBeVisible();
  await expect.poll(() => moves.at(-1)).toEqual({ listId: 'empty', position: 0 });
  await expect(drawer()).toHaveCount(0);
  await reset();
  const movesBeforeSwipe = moves.length;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touchPoint(touchSource.x + touchSource.width / 2, touchSource.y + 25) });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touchPoint(touchSource.x + touchSource.width / 2, touchSource.y + 75) });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.card-insertion-slot')).toHaveCount(0);
  await expect(drawer()).toHaveCount(0);
  assert.equal(moves.length, movesBeforeSwipe);
  await touch.detach();

  await reset();
  holdRead = Promise.withResolvers();
  await page.evaluate(() => window.showReviewer());
  await expect(drawer().getByRole('status')).toHaveText('Loading card details…');
  await expect(drawer().getByRole('textbox')).toHaveCount(0);
  holdRead.resolve(); holdRead = null;
  await expect(drawer().getByRole('heading', { name: 'Alpha revised', exact: true }).last()).toBeVisible();
  await expect(drawer().getByRole('button', { name: /, edit title$/ })).toHaveCount(0);
  await expect(drawer().getByRole('button', { name: /, edit description$/ })).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 560 });
  await reset();
  await card('alpha').tap();
  await expect(drawer().getByRole('button', { name: /, edit title$/ })).toBeVisible();
  assert.equal((await drawer().boundingBox()).width, 375);
  assert.equal((await drawer().boundingBox()).x, 0);
  await drawer().getByRole('button', { name: /, edit description$/ }).click();
  await expect(drawer().getByRole('textbox', { name: 'Description', exact: true })).toBeFocused();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('Isolated Chromium UI checks passed: centered original-logo splash, desktop/mobile skeletons, reduced motion, owner/reviewer drawer loading, control styling, label OR filters, read-first responsive drawer, inline editing, serialized/failed saves, progressive creation, whole-card click, interactive-control isolation, positional cross/same/empty/filtered drops, cancellation, rollback, mouse/touch card drag and mouse/keyboard column drag. No database or preview server used.');
} finally {
  holdRead?.resolve();
  holdText?.resolve();
  await touchContext?.close();
  await context.close();
  await browser.close();
}
