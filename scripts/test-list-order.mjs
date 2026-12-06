import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

// Moves lists through the real UI, API and database. Every new order must survive a reload.
export async function verifyListOrder(context, origin) {
  const headers = { origin };
  const names = ['First', 'Second', 'Third', 'Fourth'];
  const created = await context.request.post(`${origin}/api/boards`, { headers, data: { name: 'Fictional list order' } });
  assert.equal(created.status(), 201, await created.text());
  const board = await created.json();
  const page = await context.newPage();
  try {
    for (const name of names) {
      const response = await context.request.post(`${origin}/api/boards/${board.id}/lists`, { headers, data: { name } });
      assert.equal(response.status(), 201, await response.text());
    }
    // Wide enough that the board never scrolls, so each drop point stays under the pointer.
    await page.setViewportSize({ width: 1800, height: 1000 });
    const column = (name) => page.locator('.list-column').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const shown = () => page.locator('.list-column').getByRole('heading', { level: 2 }).allTextContents();
    const stored = async () => (await (await context.request.get(`${origin}/api/boards/${board.id}/lists`)).json()).map((list) => list.name);
    const move = (order, from, to) => { const next = [...order]; next.splice(to, 0, ...next.splice(from, 1)); return next; };
    const changeOrder = async (action, expected) => {
      const saved = page.waitForResponse((response) => response.url().endsWith(`/api/boards/${board.id}/lists/reorder`) && response.request().method() === 'POST');
      await action();
      const response = await saved;
      assert.equal(response.status(), 200, await response.text());
      await expect.poll(shown).toEqual(expected);
      assert.deepEqual(await stored(), expected);
      await page.reload();
      await expect.poll(shown).toEqual(expected);
    };

    await page.goto(`${origin}/boards/${board.id}`);
    await expect.poll(shown).toEqual(names);
    let order = names;

    for (let from = 0; from < names.length; from++) {
      for (let to = 0; to < names.length; to++) {
        if (from === to) continue;
        const expected = move(order, from, to);
        const source = await column(order[from]).boundingBox();
        const target = await column(order[to]).boundingBox();
        assert.ok(source && target);
        // Grab the far side of the list and drop on the near side of its target: the reported failure.
        const right = to > from;
        const startX = right ? source.x + source.width - 6 : source.x + 6;
        const endX = right ? target.x + 12 : target.x + target.width - 12;
        const y = source.y + 6;
        await changeOrder(async () => {
          await page.mouse.move(startX, y);
          await page.mouse.down();
          await page.mouse.move(startX + (right ? 12 : -12), y, { steps: 3 });
          await page.mouse.move(endX, y, { steps: 20 });
          await page.mouse.up();
        }, expected);
        order = expected;
      }
    }

    const menuMove = async (name, item) => {
      await column(name).getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
      await page.getByRole('menuitem', { name: item, exact: true }).click();
    };
    let expected = move(order, 2, 3);
    await changeOrder(() => menuMove(order[2], 'Move right'), expected);
    order = expected;
    expected = move(order, 3, 2);
    await changeOrder(() => menuMove(order[3], 'Move left'), expected);
    order = expected;

    const keyboardMove = async (name, key) => {
      await column(name).getByRole('button', { name: `Reorder ${name}`, exact: true }).focus();
      await page.keyboard.press('Space');
      await expect(column(name)).toHaveClass(/is-dragging/);
      await page.waitForTimeout(250);
      await page.keyboard.press(key);
      await page.waitForTimeout(250);
      await page.keyboard.press('Space');
    };
    expected = move(order, 2, 3);
    await changeOrder(() => keyboardMove(order[2], 'ArrowRight'), expected);
    order = expected;
    expected = move(order, 3, 2);
    await changeOrder(() => keyboardMove(order[3], 'ArrowLeft'), expected);
    console.log('List order passed: every mouse, menu and keyboard move survived a reload.');
  } finally {
    await page.close();
    const removed = await context.request.delete(`${origin}/api/boards/${board.id}`, { headers });
    assert.equal(removed.status(), 204, await removed.text());
  }
}
