import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function verifyCardExperience(browser, context, origin, board, firstList) {
  const page = await context.newPage();
  const boardPath = origin + "/boards/" + board.id;
  const listCardsPath = origin + "/api/lists/" + firstList.id + "/cards";
  const headers = { origin };
  let createdCardId;

  try {
    await page.goto(boardPath);
    const column = page.locator('.list-column').filter({ has: page.getByRole('heading', { name: firstList.name, exact: true }) });
    const title = page.getByLabel("New card title in " + firstList.name, { exact: true });
    await expect(title).toHaveCount(0);
    await column.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect(title).toBeFocused();
    await title.fill('Fictional retained creation draft');
    await column.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(title).toHaveCount(0);
    await column.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect(title).toHaveValue('Fictional retained creation draft');
    const add = column.getByRole('button', { name: 'Save card', exact: true });
    const count = (await (await context.request.get(listCardsPath)).json()).length;
    for (const [value, message] of [
      ["   ", "Card title is required."],
      ["x".repeat(201), "Card title must be 200 characters or fewer."],
    ]) {
      await title.fill(value);
      await add.click();
      await expect(title).toBeFocused();
      await expect(title).toHaveAccessibleDescription(message);
      await expect(title).toHaveAttribute("aria-invalid", "true");
      assert.equal((await (await context.request.get(listCardsPath)).json()).length, count);
    }

    const originalTitle = "Fictional keyboard acceptance card";
    await title.fill(originalTitle);
    await expect(title).not.toHaveAttribute("aria-invalid", "true");
    const created = page.waitForResponse(response => response.url() === listCardsPath && response.request().method() === "POST");
    await title.press("Enter");
    const response = await created;
    assert.equal(response.status(), 201);
    createdCardId = (await response.json()).id;
    const card = page.locator(".task-card-open").filter({ hasText: originalTitle });
    await card.press("Enter");

    const editor = page.getByRole("dialog");
    const editTitle = editor.getByRole("textbox", { name: "Title", exact: true });
    const editDescription = editor.getByRole("textbox", { name: "Description", exact: true });
    const close = editor.getByRole("button", { name: "Close card details" });
    await expect(editor).toHaveAccessibleName(originalTitle);
    await expect(editTitle).toHaveCount(0);
    await expect(editDescription).toHaveCount(0);
    await expect(close).toBeFocused();
    await close.press("Shift+Tab");
    await expect(editor.getByRole("button", { name: "Archive card", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();

    await editor.getByRole('button', { name: 'Edit title', exact: true }).click();
    await editTitle.fill("  ");
    await editTitle.press("Tab");
    await expect(editTitle).toHaveAccessibleDescription("Card title is required.");
    await expect(editTitle).toHaveValue("  ");
    await expect(editor.getByRole('button', { name: 'Edit description', exact: true })).toBeFocused();
    for (const dismiss of [() => close.click(), () => page.keyboard.press("Escape"), () => page.mouse.click(1, 1)]) {
      await dismiss();
      await expect(editor).toBeVisible();
      await expect(editTitle).toHaveValue("  ");
      await expect(editTitle).toHaveAccessibleDescription("Card title is required.");
    }
    const cardPath = origin + "/api/cards/" + createdCardId;
    assert.equal((await (await context.request.get(cardPath)).json()).title, originalTitle);

    // Delay the first real write so focus and a second draft are exercised in flight.
    const isTitleWrite = request => request.url() === cardPath && request.method() === "PATCH" && "title" in request.postDataJSON();
    const titleRequest = page.waitForRequest(isTitleWrite);
    const releaseTitle = Promise.withResolvers();
    const hold = async route => {
      if (isTitleWrite(route.request())) {
        await releaseTitle.promise;
      }
      await route.continue();
    };
    await page.route(cardPath, hold);
    const updatedTitle = originalTitle + " edited";
    const updatedDescription = "The second edit was entered while the first request was still saving.";
    try {
      await editTitle.fill(updatedTitle);
      await expect(editor.getByRole("status")).toHaveText("Unsaved changes");
      await expect(editor.locator(".save-status-dirty svg")).toHaveCount(1);
      await editTitle.press("Tab");
      await expect(editor.getByRole('button', { name: 'Edit description', exact: true })).toBeFocused();
      await editor.getByRole('button', { name: 'Edit description', exact: true }).press('Enter');
      await expect(editDescription).toBeFocused();
      await titleRequest;
      await expect(editor.getByRole("status")).toHaveText("Saving…");
      await editDescription.fill(updatedDescription);
      await page.keyboard.press("Escape");
      await expect(editor).toBeVisible();
    } finally {
      releaseTitle.resolve();
    }
    await expect(editor).toHaveCount(0);
    await page.unroute(cardPath, hold);
    const updatedCard = page.locator(".task-card-open").filter({ hasText: updatedTitle });
    await expect(updatedCard).toBeFocused();
    await page.reload();
    await expect(updatedCard).toBeVisible();
    await updatedCard.focus();
    await expect(updatedCard).toBeFocused();
    await updatedCard.press("Enter");
    await expect(editor.getByRole('button', { name: 'Edit title', exact: true })).toHaveText(updatedTitle);
    await expect(editor.getByRole('button', { name: 'Edit description', exact: true })).toHaveText(updatedDescription);
    const stored = await (await context.request.get(cardPath)).json();
    assert.equal(stored.title, updatedTitle);
    assert.equal(stored.description, updatedDescription);

    const refuseTextWrites = async route => {
      if (route.request().method() === "PATCH") {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fictional save unavailable. Try again." }) });
      } else await route.continue();
    };
    await page.route(cardPath, refuseTextWrites);
    try {
      await editor.getByRole('button', { name: 'Edit description', exact: true }).click();
      await editDescription.fill("Fictional retained draft after a failed save.");
      await editDescription.press("Tab");
      await expect(editor.getByRole("status")).toHaveText("Changes not saved");
      await close.click();
      await expect(editor).toBeVisible();
      await expect(editor.getByRole("status")).toHaveText("Changes not saved");
      await page.keyboard.press("Escape");
      await expect(editor).toBeVisible();
      await expect(editor.getByRole("status")).toHaveText("Changes not saved");
      await page.mouse.click(4, 4);
      await expect(editor).toBeVisible();
      await expect(editor.getByRole("status")).toHaveText("Changes not saved");
      await expect(editDescription).toHaveValue("Fictional retained draft after a failed save.");
    } finally {
      await page.unroute(cardPath, refuseTextWrites);
    }
    await close.click();
    await expect(editor).toHaveCount(0);
    await expect(updatedCard).toBeFocused();

    const menuTrigger = page.getByRole("button", { name: "Actions for " + firstList.name, exact: true });
    await menuTrigger.focus();
    await menuTrigger.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Rename list" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menuTrigger).toBeFocused();
    await menuTrigger.press("Enter");
    await page.getByRole("menuitem", { name: "Delete list" }).click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(menuTrigger).toBeFocused();

    const reviewerTrigger = page.getByRole("button", { name: "Reviewer access", exact: true });
    await reviewerTrigger.click();
    await expect(page.getByRole("heading", { name: "Private reviewer access" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Private reviewer access" })).toHaveCount(0);
    await expect(reviewerTrigger).toBeFocused();
  } finally {
    await page.close();
    if (createdCardId) {
      const removed = await context.request.delete(origin + "/api/cards/" + createdCardId, { headers });
      assert.equal(removed.status(), 204);
    }
  }

  const phone = await browser.newContext({
    storageState: await context.storageState(),
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const boardPage = await phone.newPage();
    await boardPage.goto(boardPath);
    await boardPage.getByRole("button", { name: "Filters", exact: true }).click();
    await expect(boardPage.getByRole("searchbox", { name: "Search cards" })).toBeVisible();
    const layout = await boardPage.evaluate(() => ({
      width: innerWidth,
      pageWidth: document.documentElement.scrollWidth,
      cardArea: document.querySelector(".card-stack").clientHeight,
    }));
    assert.equal(layout.width, 375);
    assert.ok(layout.pageWidth <= layout.width, "Expanded filters cause horizontal page overflow");
    assert.ok(layout.cardArea >= 80, "Expanded filters squeeze the card area below one usable row");
    await expect(boardPage.locator(".task-card-title").first()).toBeInViewport({ ratio: 1 });
    for (const viewport of [{ width: 375, height: 560 }, { width: 1280, height: 600 }]) {
      await boardPage.setViewportSize(viewport);
      const column = boardPage.locator(".list-column").filter({ has: boardPage.locator(".task-card") }).first();
      const stack = column.locator(".card-stack");
      const lastCard = column.locator(".task-card").last();
      await lastCard.getByRole("button", { name: "Move to", exact: true }).click();
      const move = lastCard.getByRole("button", { name: "Move", exact: true });
      await column.getByRole('button', { name: 'Add card', exact: true }).click();
      await move.scrollIntoViewIfNeeded();
      const stackBounds = await stack.boundingBox();
      const moveBounds = await move.boundingBox();
      const formBounds = await column.locator(".add-card-form").boundingBox();
      assert.ok(moveBounds.y >= stackBounds.y - 1 && moveBounds.y + moveBounds.height <= stackBounds.y + stackBounds.height + 1, "Explicit Move control is clipped by the card stack");
      assert.ok(formBounds.y >= stackBounds.y + stackBounds.height - 1, "Add-card form overlaps the card stack");
      assert.ok(await boardPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Short-screen page overflows horizontally");
      await lastCard.getByRole("button", { name: "Move to", exact: true }).click();
      await column.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
  } finally {
    await phone.close();
  }
  console.log("Card validation, autosave focus, queued draft persistence and 375px filter layout passed.");
}
