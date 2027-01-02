import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function verifyPagedBoard(context, origin, db, readAppLogs) {
  const headers = { origin };
  const post = async (path, data) => {
    const response = await context.request.post(origin + path, { headers, data });
    assert.equal(response.status(), 201, await response.text());
    return response.json();
  };
  const board = await post("/api/boards", { name: "Fictional paged planning" });
  const boardApi = `/api/boards/${board.id}`;
  const page = await context.newPage();
  const searchRequest = (query, cardPage = 1) => page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== "POST" || new URL(request.url()).pathname !== boardApi + "/card-page") return false;
    const input = request.postDataJSON();
    return input.query === query && input.page === cardPage;
  });
  const searchCards = async (query) => {
    const search = page.getByRole("searchbox", { name: "Search cards" });
    await search.fill(query);
    const [response] = await Promise.all([searchRequest(query), search.press("Enter")]);
    assert.equal(response.status(), 200);
    assert.equal(new URL(response.url()).search, "");
    assert.equal(new URL(page.url()).searchParams.has("q"), false);
  };
  try {
    const primary = await post(boardApi + "/lists", { name: "Planning" });
    const later = await post(boardApi + "/lists", { name: "Later work" });
    const earlier = await post(boardApi + "/lists", { name: "Earlier work" });
    const boardPath = origin + "/boards/" + board.id;
    await db.query("INSERT INTO cards(list_id,title,position) VALUES ($1,'Prior fixture A',0),($1,'Prior fixture B',1)",[earlier.id]);
    await page.goto(boardPath);
    await page.getByRole("button", { name: "Prior fixture A", exact: true }).click();
    const detail = page.getByRole("dialog");
    const picker = detail.getByRole("textbox", { name: "Find or create label" });
    const lookupPath = (url) => url.pathname === boardApi + "/labels/search";
    const releaseSuggestion = Promise.withResolvers();
    let pendingSuggestion;
    await page.route(lookupPath, route => {
      const request = route.request();
      // Hold the debounced lookup and let the lookup from Enter reach the app.
      if (!pendingSuggestion && request.method() === "POST" && request.postDataJSON()?.query === "Fresh label") {
        pendingSuggestion = releaseSuggestion.promise.then(() => route.continue());
        return pendingSuggestion;
      }
      return route.continue();
    });
    try {
      await picker.fill("Fresh label");
      await expect.poll(() => Boolean(pendingSuggestion)).toBe(true);
      await picker.press("Enter");
      await expect(detail.getByRole("button", { name: "Remove Fresh label", exact: true })).toBeVisible();
    } finally {
      releaseSuggestion.resolve();
      await pendingSuggestion;
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await page.getByRole("button", { name: /All labels/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "Fresh label", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".task-card-open")).toHaveCount(1);
    await expect(page.getByRole("button", {name:"Prior fixture A",exact:true})).toBeVisible();
    await db.query("DELETE FROM labels WHERE board_id=$1 AND name='Fresh label'", [board.id]);
    const {rows: archivedBeforeActive}=await db.query(`
      INSERT INTO cards (list_id,title,position,archived,archived_at)
      SELECT $1,'Earlier archived card ' || position,position,true,now()
      FROM generate_series(-101,-1) position RETURNING id`,[primary.id]);
    try {
      const response=await context.request.post(origin+boardApi+'/card-page',{headers,data:{}});
      assert.equal(response.status(),200);
      const current=await response.json();
      assert.equal(current.pagination.pageCount,1);
      assert.equal(current.archivedCount,101);
      assert.ok(current.columns.some(column=>column.cards.some(card=>card.title==='Prior fixture A')));
      await db.query("UPDATE cards SET due_date=now()+interval '30 days' WHERE list_id=$1 AND title='Prior fixture B'",[earlier.id]);
      await page.goto(boardPath);
      const search=page.getByRole('searchbox',{name:'Search cards'});
      await search.fill('Prior fixture');
      await page.getByRole('combobox',{name:'Due date',exact:true}).click();
      await page.getByRole('option',{name:'No due date',exact:true}).click();
      await expect(page.getByRole('button',{name:'Prior fixture A',exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Prior fixture B',exact:true})).toHaveCount(0);
      await page.locator('#add-card-'+earlier.id).click();
      const draft=page.locator('#new-card-'+earlier.id);
      await draft.fill('Unsaved draft from the board');
      await page.getByRole('button',{name:'Add a list',exact:true}).click();
      const listDraft=page.getByRole('textbox',{name:'New list name',exact:true});
      await listDraft.fill('Unsaved list from the board');
      await page.locator('#list-menu-trigger-'+earlier.id).click();
      await page.getByRole('menuitem',{name:'Rename list',exact:true}).click();
      const renameDraft=page.getByRole('textbox',{name:'List name',exact:true});
      await renameDraft.fill('Unsaved list rename');
      await page.getByRole('button',{name:'Archive (101)',exact:true}).click();
      await expect(page.getByRole('region',{name:'Archived cards'})).toBeVisible();
      await expect(page.getByText('Page 1 of 2',{exact:true})).toBeVisible();
      await expect(page.getByRole('heading',{name:'Earlier archived card -101',exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Prior fixture A',exact:true})).toHaveCount(0);
      const restored=searchRequest('Prior fixture');
      await page.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:board.name,exact:true}).click();
      const restoredResponse=await restored;
      assert.equal(restoredResponse.status(),200);
      assert.equal(restoredResponse.request().postDataJSON().due,'no-date');
      await expect(search).toHaveValue('Prior fixture');
      await expect(draft).toHaveValue('Unsaved draft from the board');
      await expect(listDraft).toHaveValue('Unsaved list from the board');
      await expect(renameDraft).toHaveValue('Unsaved list rename');
      await expect(page.getByRole('button',{name:'Prior fixture B',exact:true})).toHaveCount(0);
      assert.equal(new URL(page.url()).searchParams.has('query'),false);
    } finally {
      await db.query("UPDATE cards SET due_date=NULL WHERE list_id=$1 AND title='Prior fixture B'",[earlier.id]);
      await db.query('DELETE FROM cards WHERE id=ANY($1::uuid[])',[archivedBeforeActive.map(({id})=>id)]);
    }

    await db.query(`
      INSERT INTO cards (list_id, title, position)
      SELECT $1,'Fixture card ' || position,position FROM generate_series(0,104) position
    `, [primary.id]);
    const {rows:[archived]}=await db.query(`
      INSERT INTO cards(list_id,title,position,archived,archived_at)
      VALUES($1,'Archived after active cards',200,true,now()) RETURNING id`,[primary.id]);
    await page.goto(boardPath+"?view=archive");
    const archive=page.getByRole("region",{name:"Archived cards"});
    await expect(archive.getByRole("heading",{name:"Archived after active cards"})).toBeVisible();
    await expect(archive.getByRole("button",{name:"Restore",exact:true})).toBeVisible();
    await expect(page.getByRole("navigation",{name:"Card pages"})).toHaveCount(0);
    await db.query('DELETE FROM cards WHERE id=$1',[archived.id]);
    const due = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const { rows: [deadline] } = await db.query("INSERT INTO cards (list_id,title,position,due_date) VALUES ($1,$2,105,$3) RETURNING id",
      [later.id, "Hidden deadline", due]);
    const { rows: [label] } = await db.query(
      "INSERT INTO labels(id,board_id,name,color) VALUES ('ffffffff-ffff-4fff-bfff-ffffffffffff',$1,'Later only','#2563eb') RETURNING id", [board.id]);
    await db.query(`INSERT INTO labels(board_id,name,color)
      SELECT $1,'Catalog label '||lpad(i::text,2,'0'),'#2563eb' FROM generate_series(1,25) i`,[board.id]);
    await db.query("INSERT INTO card_labels(card_id,label_id) SELECT $1,id FROM labels WHERE board_id=$2", [deadline.id, board.id]);
    const hiddenDeadline = page.locator(".task-card-open").filter({ hasText: "Hidden deadline" });
    await page.goto(boardPath);
    await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
    await expect(page.locator(".task-card-open").filter({ hasText: "Hidden deadline" })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions for Later work" }).click();
    await page.getByRole("menuitem", { name: "Delete list" }).click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation).toContainText("all its active cards, including cards on other pages");
    await confirmation.getByRole("button", { name: "Cancel" }).click();

    const beforeAppend = await db.query("SELECT max(position) AS position FROM cards WHERE list_id=$1", [primary.id]);
    const privateQuery = "Synthetic private editorial note";
    await db.query("ALTER TABLE cards RENAME COLUMN description TO unavailable_description");
    try {
      const failure = await context.request.post(origin + boardApi + "/card-page", { headers, data: { query: privateQuery } });
      assert.equal(failure.status(), 500);
      assert.deepEqual(await failure.json(), { error: "The server couldn’t complete this request. Please try again." });
      const logs = await readAppLogs();
      assert.ok(logs.includes("Cadence API request failed."));
      assert.ok(!logs.includes(privateQuery), "The API log must omit private search text on a database failure");
    } finally {
      await db.query("ALTER TABLE cards RENAME COLUMN unavailable_description TO description");
    }
    const column = page.locator(".list-column").filter({ has: page.getByRole("heading", { name: "Planning", exact: true }) });
    await column.getByRole("button", { name: "Add card", exact: true }).click();
    await column.getByRole("textbox", { name: "New card title in Planning" }).fill("Appended after the first page");
    const saved = page.waitForResponse(response => response.url().endsWith(`/api/lists/${primary.id}/cards`) && response.request().method() === "POST");
    await column.getByRole("button", { name: "Save card", exact: true }).click();
    assert.equal((await saved).status(), 201);
    await expect(column.getByRole("button", { name: "Add card", exact: true })).toBeEnabled();
    await expect(page.locator(".task-card-open").filter({ hasText: "Appended after the first page" })).toHaveCount(0);
    const appended = await db.query("SELECT position FROM cards WHERE list_id=$1 AND title=$2", [primary.id, "Appended after the first page"]);
    assert.ok(appended.rows[0].position > beforeAppend.rows[0].position);

    await page.goto(boardPath + "?page=2");
    await expect(hiddenDeadline).toBeVisible();
    await expect(page.locator("#card-" + deadline.id).getByText("Later only", { exact: true })).toHaveCount(0);
    await expect(page.locator(".task-card-open").filter({ hasText: "Fixture card 104" })).toBeVisible();
    await page.getByRole("button", { name: /All labels/ }).click();
    await expect(page.getByRole("menuitemcheckbox")).toHaveCount(20);
    await expect(page.getByRole("menuitemcheckbox",{name:"Later only"})).toHaveCount(0);
    await page.getByRole("menuitem",{name:"Next labels"}).click();
    await expect(page.getByRole("menuitemcheckbox")).toHaveCount(6);
    await page.getByRole("menuitemcheckbox", { name: "Later only" }).click();
    await expect(hiddenDeadline).toBeVisible();
    await expect(page.locator(".task-card-open")).toHaveCount(1);
    await page.getByRole("button", { name: /1 selected/ }).click();
    await expect(page.getByRole("menuitemcheckbox",{name:"Later only"})).toHaveAttribute("aria-checked","true");
    await page.keyboard.press("Escape");
    await hiddenDeadline.click();
    const filteredDrawer = page.getByRole("dialog");
    const removeLabel = filteredDrawer.getByRole("button", {name:"Remove Later only",exact:true});
    await expect(removeLabel).toHaveCount(0);
    await filteredDrawer.getByRole("button", { name: "Next assigned labels", exact: true }).click();
    await expect(removeLabel).toBeVisible();
    const labelMutation = `**/api/cards/${deadline.id}/labels`;
    const releaseRemoval = Promise.withResolvers();
    let pendingRemoval;
    await page.route(labelMutation, route => {
      if (route.request().method() === "DELETE") {
        pendingRemoval = releaseRemoval.promise.then(() => route.continue());
        return pendingRemoval;
      }
      return route.continue();
    });
    try {
      await removeLabel.click();
      await expect.poll(() => Boolean(pendingRemoval)).toBe(true);
      await expect(hiddenDeadline).toHaveCount(1);
    } finally {
      releaseRemoval.resolve();
      await pendingRemoval;
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(hiddenDeadline).toHaveCount(0);
    await page.keyboard.press("Escape");
    await db.query("INSERT INTO card_labels(card_id,label_id) VALUES($1,$2)",[deadline.id,label.id]);
    await page.getByRole("button", { name: "Clear filters", exact:true }).click();
    await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Due date", exact:true }).click();
    await page.getByRole("option", { name: "Due this week", exact:true }).click();
    await expect(hiddenDeadline).toBeVisible();
    await expect(page.locator(".task-card-open")).toHaveCount(1);

    await page.goto(boardPath+"?page=2");
    const { rows: [moving] } = await db.query("SELECT id FROM cards WHERE list_id=$1 AND title='Fixture card 104'",[primary.id]);
    const movable = page.locator("#card-"+moving.id).getByRole("button",{name:"Fixture card 104",exact:true});
    const destination = page.locator(".list-column").filter({ has: page.getByRole("heading", { name:"Earlier work", exact:true }) });
    await expect(destination.getByText("No cards on this page")).toBeVisible();
    await movable.scrollIntoViewIfNeeded();
    const from = await movable.boundingBox();
    const to = await destination.locator(".card-stack").boundingBox();
    assert.ok(from && to);
    await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
    await page.mouse.down();
    await page.mouse.move(from.x+from.width/2+12,from.y+from.height/2,{steps:3});
    await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:20});
    await expect(page.getByRole("status", {name:"Drop at end of Earlier work"})).toBeVisible();
    const [moved] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(`/api/cards/${moving.id}/move`) && response.request().method()==="POST"),
      page.mouse.up(),
    ]);
    assert.equal(moved.status(),200);
    const { rows: order } = await db.query("SELECT title FROM cards WHERE list_id=$1 ORDER BY position",[earlier.id]);
    assert.deepEqual(order.map(item=>item.title),["Prior fixture A","Prior fixture B","Fixture card 104"]);

    const {rows:[filteredMove]}=await db.query(`
      INSERT INTO cards(list_id,title,position) VALUES
        ($1,'Filtered move source',0),($2,'Filtered move anchor',3),($2,'Hidden trailing fixture',4)
      RETURNING id
    `,[primary.id,earlier.id]);
    await page.goto(boardPath);
    await searchCards("Filtered move");
    await expect(page.locator(".task-card-open")).toHaveCount(2);
    const filteredCard=page.locator("#card-"+filteredMove.id);
    await filteredCard.getByRole("button",{name:"Move to",exact:true}).click();
    await page.getByRole('dialog',{name:'Move to',exact:true}).getByRole("combobox",{name:"List",exact:true}).click();
    await page.getByRole("option",{name:"Earlier work",exact:true}).click();
    await page.getByRole('dialog',{name:'Move to',exact:true}).getByRole("spinbutton",{name:"Position",exact:true}).fill("1");
    const [filteredResult]=await Promise.all([
      page.waitForResponse(response=>response.url().endsWith(`/api/cards/${filteredMove.id}/move`)),
      page.getByRole('dialog',{name:'Move to',exact:true}).getByRole("button",{name:"Move",exact:true}).click(),
    ]);
    assert.equal(filteredResult.status(),200);
    const {rows:relativeOrder}=await db.query("SELECT title FROM cards WHERE list_id=$1 ORDER BY position",[earlier.id]);
    assert.deepEqual(relativeOrder.slice(0,2).map(item=>item.title),["Filtered move source","Prior fixture A"]);
    await expect(page.getByRole("searchbox",{name:"Search cards"})).toHaveValue("Filtered move");
    await db.query(`UPDATE cards SET position=position+1 WHERE list_id=$1
      AND position>=(SELECT position FROM cards WHERE id=$2)`, [earlier.id, filteredMove.id]);
    await db.query(`INSERT INTO cards(list_id,title,position)
      SELECT $1,'Hidden in between',position-1 FROM cards WHERE id=$2`, [earlier.id, filteredMove.id]);
    await page.reload();
    await searchCards("Filtered move");
    const savedOrder = async () => (await db.query("SELECT title FROM cards WHERE list_id=$1 ORDER BY position", [earlier.id])).rows;
    const beforeNoop = await savedOrder();
    const anchorCard = page.locator(".task-card").filter({ hasText: "Filtered move anchor" });
    await anchorCard.getByRole("button", { name: "Move to", exact: true }).click();
    const submitUnchanged = page.getByRole('dialog',{name:'Move to',exact:true}).getByRole("button", {name:"Move",exact:true});
    await submitUnchanged.click();
    await expect(submitUnchanged).toBeHidden();
    await anchorCard.getByRole('button',{name:'Move to',exact:true}).click();
    assert.deepEqual(await savedOrder(), beforeNoop);
    const anchorPosition=page.getByRole('dialog',{name:'Move to',exact:true}).getByRole('spinbutton',{name:'Position',exact:true});
    assert.ok(beforeNoop.findIndex(({title})=>title==='Filtered move anchor')>0);
    await expect(anchorPosition).toHaveValue(String(beforeNoop.findIndex(({title})=>title==='Filtered move anchor')+1));
    await anchorPosition.fill('1');
    const anchorMoved=page.waitForResponse(response=>response.url().endsWith('/move')&&response.request().method()==='POST');
    await page.getByRole('dialog',{name:'Move to',exact:true}).getByRole('button',{name:'Move',exact:true}).click();
    assert.equal((await anchorMoved).status(),200);
    assert.equal((await savedOrder())[0].title,'Filtered move anchor');
    await db.query("DELETE FROM cards WHERE list_id=$1 AND title='Hidden in between'", [earlier.id]);

    const { rows: [dragSource, dragAnchor] } = await db.query(`
      INSERT INTO cards(list_id,title,position) VALUES
        ($1,'Drag check source',0),($2,'Drag check anchor',10),($2,'Hidden drag trailing',11)
      RETURNING id
    `,[primary.id,earlier.id]);
    for (const target of ['card','stack']) {
      await page.goto(boardPath);
      await searchCards("Drag check");
      const sourceButton=page.locator('#card-'+dragSource.id).getByRole('button',{name:'Drag check source',exact:true});
      const anchorCard=page.locator('#card-'+dragAnchor.id);
      const stackTarget=destination.locator('.card-stack');
      await expect(sourceButton).toBeVisible();
      await expect(anchorCard).toBeVisible();
      await sourceButton.scrollIntoViewIfNeeded();
      await anchorCard.scrollIntoViewIfNeeded();
      const anchorBox=await anchorCard.boundingBox();
      const stack=await stackTarget.boundingBox();
      const sourceBox=await sourceButton.boundingBox();
      assert.ok(anchorBox&&stack&&sourceBox);
      const y=target==='card'?anchorBox.y+anchorBox.height*.75:Math.min(stack.y+stack.height-2,anchorBox.y+anchorBox.height+12);
      if(target==='stack')assert.ok(y>anchorBox.y+anchorBox.height,'Drop below the visible anchor in its list');
      await page.mouse.move(sourceBox.x+sourceBox.width/2,sourceBox.y+sourceBox.height/2);
      await page.mouse.down();
      await page.mouse.move(sourceBox.x+sourceBox.width/2+12,sourceBox.y+sourceBox.height/2,{steps:3});
      await page.mouse.move(anchorBox.x+anchorBox.width/2,y,{steps:20});
      const [savedDrop]=await Promise.all([
        page.waitForResponse(response=>response.url().endsWith(`/api/cards/${dragSource.id}/move`)&&response.request().method()==='POST'),
        page.mouse.up(),
      ]);
      assert.equal(savedDrop.status(),200);
      const { rows }=await db.query('SELECT title FROM cards WHERE list_id=$1 ORDER BY position',[earlier.id]);
      assert.deepEqual(rows.slice(-3).map(card=>card.title),['Drag check anchor','Drag check source','Hidden drag trailing']);
      if(target==='card')await db.query('UPDATE cards SET list_id=$1,position=0 WHERE id=$2',[primary.id,dragSource.id]);
    }
    await db.query(`
      INSERT INTO cards(list_id,title,position)
      SELECT $1,'Pagination padding '||i,5000+i FROM generate_series(1,
        200-(SELECT count(*)::int FROM cards c JOIN lists l ON c.list_id=l.id WHERE l.board_id=$2)) i
    `, [earlier.id,board.id]);
    await page.goto(boardPath+"?page=2");
    await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
    await page.locator(".task-card-open").filter({hasText:"Appended after the first page"}).click();
    const drawer = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Close card details", exact: true }) });
    await drawer.getByRole("button",{name:"More actions",exact:true}).click();
    await page.getByRole("menuitem", {name:"Duplicate"}).click();
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByLabel("Brief title",{exact:true}).fill("Copy remains open on refresh");
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByRole("button",{name:"Create brief",exact:true}).click();
    await expect(drawer).toHaveAccessibleName("Copy remains open on refresh");
    await expect(page.getByText("Page 2 of 3", { exact: true })).toBeVisible();
    await expect(drawer).toHaveAccessibleName("Copy remains open on refresh");
    await expect(page.locator(".task-card-open").filter({hasText:"Copy remains open on refresh"})).toBeVisible();
    await drawer.getByRole("button",{name:"Close card details"}).click();
    await db.query("DELETE FROM cards WHERE list_id=$1 AND position>5000 AND title LIKE 'Pagination padding %'", [earlier.id]);

    await page.locator(".task-card-open").filter({hasText:"Appended after the first page"}).click();
    await drawer.getByRole("button",{name:"More actions",exact:true}).click();
    await page.getByRole("menuitem", {name:"Duplicate"}).click();
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByLabel("Brief title",{exact:true}).fill("Copy lives off this page");
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByRole("combobox",{name:"Destination list",exact:true}).click();
    await page.getByRole("option",{name:"Earlier work",exact:true}).click();
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByRole("button",{name:"Create brief",exact:true}).click();
    await expect(drawer).toHaveAccessibleName("Copy lives off this page");
    await expect(page.locator(".task-card-open").filter({hasText:"Copy lives off this page"})).toHaveCount(0);
    const destinationForm=drawer.getByRole("region",{name:"Move to",exact:true});
    await destinationForm.getByRole("combobox",{name:"List",exact:true}).click();
    await page.getByRole("option",{name:"Later work",exact:true}).click();
    const [offPageMove]=await Promise.all([
      page.waitForResponse(response=>response.url().endsWith("/move")&&response.request().method()==="POST"),
      destinationForm.getByRole("button",{name:"Move card",exact:true}).click(),
    ]);
    assert.equal(offPageMove.status(),200);
    assert.equal((await db.query("SELECT list_id FROM cards WHERE title=$1",["Copy lives off this page"])).rows[0].list_id,later.id);
    await drawer.getByRole("button",{name:"Close card details"}).click();

    await page.goto(boardPath);
    const unchangedCopyTitle = "Off-page copy stays in its saved position";
    await page.getByRole("button", { name: "Fixture card 40", exact: true }).click();
    await drawer.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", {name:"Duplicate"}).click();
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByLabel("Brief title", { exact: true }).fill(unchangedCopyTitle);
    await page.getByRole("dialog",{name:"Duplicate card",exact:true}).getByRole("button", { name: "Create brief", exact: true }).click();
    await expect(drawer).toHaveAccessibleName(unchangedCopyTitle);
    await expect(page.locator(".task-card-open").filter({ hasText: unchangedCopyTitle })).toHaveCount(0);
    const moveForm = drawer.getByRole("region", { name: "Move to", exact: true });
    const absolutePosition=moveForm.getByRole("spinbutton", { name: "Position", exact: true });
    await expect(absolutePosition).toBeVisible();
    const savedPosition = async () => (await db.query("SELECT id,position FROM cards WHERE list_id=$1 AND title=$2",
      [primary.id, unchangedCopyTitle])).rows[0];
    const original = await savedPosition();
    await expect(moveForm.locator('button[type=submit]')).toBeHidden();
    assert.deepEqual(await savedPosition(), original);
    await absolutePosition.fill('1');
    const [explicitMove] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(`/api/cards/${original.id}/move`)),
      moveForm.getByRole("button", { name: "Move card", exact: true }).click(),
    ]);
    assert.equal(explicitMove.status(), 200);
    assert.ok((await savedPosition()).position < original.position);
    await drawer.getByRole("button", { name: "Close card details" }).click();

    await searchCards("Fixture card");
    await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
    const [nextSearch] = await Promise.all([
      searchRequest("Fixture card", 2),
      page.getByRole("button", { name: "Next page" }).click(),
    ]);
    assert.equal(nextSearch.status(), 200);
    assert.equal(new URL(nextSearch.url()).search, "");
    await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
    assert.equal(page.url(),boardPath);
    await searchCards("Hidden deadline");
    await expect(page.locator(".task-card-open").filter({ hasText: "Hidden deadline" })).toBeVisible();
    await page.goto(boardPath+"?view=calendar&month="+due.slice(0,7));
    await expect(page.getByRole("button", { name: /Hidden deadline/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "Next month" }).click();
    await expect(page.getByText("No cards are due this month.")).toBeVisible();
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(page.getByRole("button", { name: /Hidden deadline/ }).first()).toBeVisible();

    const now = new Date();
    const calendarDate = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+2,15)).toISOString().slice(0,10);
    const nextCalendarDate = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+3,15)).toISOString().slice(0,10);
    const { rows: calendarCards } = await db.query(`
      INSERT INTO cards(list_id,title,position,due_date)
      SELECT $1,CASE WHEN i=101 THEN 'Last calendar card' ELSE 'Calendar fixture '||i END,6000+i,$2
      FROM generate_series(1,101) i RETURNING id,title
    `,[earlier.id,calendarDate]);
    const lastCalendarCard = calendarCards.find(card=>card.title==="Last calendar card");
    await page.goto(boardPath+"?view=calendar&month="+calendarDate.slice(0,7)+"&page=2");
    await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
    await page.getByRole("button",{name:/^Last calendar card/}).click();
    const savedDate = page.waitForResponse(response =>
      response.url().endsWith(`/api/cards/${lastCalendarCard.id}`) && response.request().method()==="PATCH");
    await drawer.locator('[data-date-value]').fill(nextCalendarDate);
    assert.equal((await savedDate).status(),200);
    await expect(page.getByRole("navigation",{name:"Card pages"})).toHaveCount(0);
    await expect(drawer).toHaveAccessibleName("Last calendar card");
    await expect(drawer.locator('[data-date-value]')).toHaveValue(nextCalendarDate);
    const undated = await post(`/api/lists/${later.id}/cards`, { title:"Undated calendar destination" });
    const {rows:[datedDestination]}=await db.query(
      "INSERT INTO cards(list_id,title,position,due_date) VALUES ($1,'Dated calendar destination',9000,$2) RETURNING id",
      [later.id,nextCalendarDate],
    );
    await page.goto(boardPath+"?view=calendar&month="+nextCalendarDate.slice(0,7));
    await expect(page.getByRole("button",{name:/^Dated calendar destination/})).toBeVisible();
    await page.getByRole("button",{name:/^Last calendar card/}).click();
    const moveFromCalendar = drawer.getByRole("region",{name:"Move to",exact:true});
    await moveFromCalendar.getByRole("combobox",{name:"List",exact:true}).click();
    await page.getByRole("option",{name:"Later work",exact:true}).click();
    const calendarPosition=moveFromCalendar.getByRole("spinbutton",{name:"Position",exact:true});
    await expect(calendarPosition).toHaveValue("1");
    // On a slow connection the page is still loading after the first move. The next one must go out all the same.
    await page.evaluate(() => { window.sameDocument = true; });
    const refreshRelease = Promise.withResolvers();
    let heldRefreshes = 0;
    const isRefresh = (url) => url.pathname === new URL(boardPath).pathname;
    await page.route(isRefresh, async (route) => {
      if (route.request().headers().rsc) { heldRefreshes++; await refreshRelease.promise; }
      await route.continue();
    });
    const [calendarMove] = await Promise.all([
      page.waitForResponse(response=>response.url().endsWith(`/api/cards/${lastCalendarCard.id}/move`)),
      moveFromCalendar.getByRole("button",{name:"Move card",exact:true}).click(),
    ]);
    assert.equal(calendarMove.status(),200);
    const {rows:calendarOrder}=await db.query("SELECT id FROM cards WHERE list_id=$1 AND NOT archived ORDER BY position,id",[later.id]);
    assert.equal(calendarOrder[0].id,lastCalendarCard.id);
    assert.ok(calendarOrder.some(card=>card.id===undated.id));
    await expect(moveFromCalendar.getByRole("combobox",{name:"List",exact:true})).toHaveText("Later work");
    await calendarPosition.fill("2");
    await expect.poll(() => heldRefreshes).toBeGreaterThan(0);
    const [secondPositionMove] = await Promise.all([
      page.waitForResponse(response=>response.url().endsWith(`/api/cards/${lastCalendarCard.id}/move`)),
      moveFromCalendar.getByRole("button",{name:"Move card",exact:true}).click(),
    ]);
    assert.equal(secondPositionMove.status(),200);
    refreshRelease.resolve();
    await page.unrouteAll({ behavior: "wait" });
    const {rows:secondPosition}=await db.query("SELECT id FROM cards WHERE list_id=$1 AND NOT archived ORDER BY position,id LIMIT 2",[later.id]);
    assert.deepEqual(secondPosition.map(card=>card.id),[calendarOrder[1].id,lastCalendarCard.id]);
    const finalPosition=String(calendarOrder.length);
    await expect(calendarPosition).toHaveAttribute("max",finalPosition);
    await calendarPosition.fill(finalPosition);
    const [movedToEnd]=await Promise.all([
      page.waitForResponse(response=>response.url().endsWith(`/api/cards/${lastCalendarCard.id}/move`)),
      moveFromCalendar.getByRole("button",{name:"Move card",exact:true}).click(),
    ]);
    assert.equal(movedToEnd.status(),200);
    const {rows:[lastInList]}=await db.query("SELECT id FROM cards WHERE list_id=$1 AND NOT archived ORDER BY position DESC,id DESC LIMIT 1",[later.id]);
    assert.equal(lastInList.id,lastCalendarCard.id);
    await page.waitForLoadState("networkidle");
    assert.equal(await page.evaluate(() => window.sameDocument),true,"Moving again while the page loads must not reload the document");
    await drawer.getByRole("button",{name:"Close card details"}).click();
    await db.query("DELETE FROM cards WHERE id=ANY($1::uuid[])",[[undated.id,datedDestination.id,...calendarCards.map(card=>card.id)]]);

    await page.goto(boardPath);
    await page.getByRole("button",{name:"Actions for Planning"}).click();
    await page.getByRole("menuitem",{name:"Delete list"}).click();
    await page.getByRole("alertdialog").getByRole("button",{name:"Delete forever",exact:true}).click();
    await expect(page.getByRole("navigation",{name:"Card pages"})).toHaveCount(0);
    await expect(hiddenDeadline).toBeVisible();

    const labelBoard=await post('/api/boards',{name:'Calendar label threshold'});
    const labelBoardApi='/api/boards/'+labelBoard.id;
    try {
      const list=await post(labelBoardApi+'/lists',{name:'Planning'});
      const hidden=await post(`/api/lists/${list.id}/cards`,{title:'Earlier card outside the filter'});
      const visible=await post(`/api/lists/${list.id}/cards`,{title:'Calendar label card',dueDate:new Date().toISOString().slice(0,10)});
      await page.goto(origin+'/boards/'+labelBoard.id);
      await page.getByRole('searchbox',{name:'Search cards'}).fill('Calendar label card');
      await expect(page.locator('.task-card-open')).toHaveCount(1);
      const inline=page.locator('.task-card').filter({hasText:'Calendar label card'});
      await inline.getByRole('button',{name:'Move to',exact:true}).click();
      await expect(page.getByRole('dialog',{name:'Move to',exact:true}).getByRole('combobox',{name:'Position'})).toHaveText('2');
      await page.getByRole('dialog',{name:'Move to',exact:true}).getByRole('button',{name:'Move',exact:true}).click();
      const {rows:order}=await db.query('SELECT id FROM cards WHERE list_id=$1 ORDER BY position,id',[list.id]);
      assert.deepEqual(order.map(({id})=>id),[hidden.id,visible.id]);
      await post(`/api/lists/${list.id}/cards`,{title:'Unrelated card'});
      const descriptionMatch='Unique text stored only in the description';
      await db.query('UPDATE cards SET description=$2 WHERE id=$1',[visible.id,descriptionMatch]);
      await db.query(`INSERT INTO labels(board_id,name,color) SELECT $1,'Label '||i,'#2563eb' FROM generate_series(1,20) i`,[labelBoard.id]);
      await page.goto(origin+'/boards/'+labelBoard.id);
      const search=page.getByRole('searchbox',{name:'Search cards'});
      const unrelated=page.locator('.task-card-open').filter({hasText:'Unrelated card'});
      await expect(unrelated).toBeVisible();
      await search.fill(descriptionMatch);
      await expect(unrelated).toHaveCount(0);
      const matchingCard=page.locator('.task-card-open').filter({hasText:'Calendar label card'});
      await matchingCard.click();
      const cardPath=origin+'/api/cards/'+visible.id;
      const pendingSave=Promise.withResolvers(),releaseSave=Promise.withResolvers();
      const descriptionAfterLabel='A saved description survives refreshed move positions.';
      await page.route(cardPath,async route=>{
        if(route.request().method()==='PATCH'&&route.request().postDataJSON()?.description===descriptionAfterLabel){
          pendingSave.resolve();
          await releaseSave.promise;
        }
        await route.continue();
      });
      try {
        await drawer.getByRole('button',{name:/, edit description$/}).click();
        await drawer.getByRole('textbox',{name:'Description',exact:true}).fill(descriptionAfterLabel);
        await drawer.getByRole('textbox',{name:'Find or create label'}).fill('Shows under current search');
        await pendingSave.promise;
        const [filteredPage]=await Promise.all([
          page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')&&response.request().method()==='POST'),
          drawer.getByRole('button',{name:'Create label',exact:true}).click(),
        ]);
        assert.equal(filteredPage.status(),200);
        assert.equal(filteredPage.request().postDataJSON().query,descriptionMatch);
        await expect(drawer.getByRole('spinbutton',{name:'Position'})).toBeVisible();
        const refreshed=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          && response.request().method()==='POST'&&response.request().postDataJSON().query===descriptionMatch);
        releaseSave.resolve();
        await drawer.getByRole('button',{name:'Close card details'}).click();
        assert.equal((await refreshed).status(),200);
        await expect(matchingCard).toHaveCount(0);
        await expect(search).toHaveValue(descriptionMatch);
        await search.fill('Calendar label card');
        await search.press('Enter');
        await matchingCard.click();
        await expect(drawer.getByRole('button',{name:descriptionAfterLabel+', edit description'})).toBeVisible();
        await drawer.getByRole('button',{name:'Close card details'}).click();
      } finally {
        releaseSave.resolve();
        await page.unroute(cardPath);
      }
      await expect(search).toHaveValue('Calendar label card');
      await expect(unrelated).toHaveCount(0);

      const searchedCard=page.locator('.task-card-open').filter({hasText:'Calendar label card'});
      await searchedCard.click();
      await drawer.getByRole('textbox',{name:'New checklist item'}).fill('Saved checklist item');
      await drawer.getByRole('button',{name:'Add',exact:true}).click();
      const check=drawer.getByRole('checkbox',{name:'Mark Saved checklist item complete'});
      await expect(check).toBeVisible();
      const heldWrite=Promise.withResolvers(),receivedWrite=Promise.withResolvers();
      const checklistPattern='**/api/checklist-items/*';
      const reads=[];
      const observe=request=>{
        if(request.method()==='POST'&&request.url().endsWith(labelBoardApi+'/card-page'))reads.push(request);
      };
      await page.route(checklistPattern,async route=>{
        receivedWrite.resolve();
        await heldWrite.promise;
        await route.continue();
      });
      page.on('request',observe);
      try {
        const saved=page.waitForResponse(response=>response.url().includes('/api/checklist-items/')&&response.request().method()==='PATCH');
        await check.click();
        await receivedWrite.promise;
        heldWrite.resolve();
        assert.equal((await saved).status(),200);
        await drawer.getByRole('button',{name:'Close card details'}).click();
        await expect(searchedCard.getByText('1 of 1 checklist items complete')).toBeVisible();
        assert.equal(reads.length,0,'An optimistic count change does not requery the filtered board');
      } finally {
        heldWrite.resolve();
        page.off('request',observe);
        await page.unroute(checklistPattern);
      }

      const {rows:[labelOne,labelTwo]}=await db.query("SELECT id FROM labels WHERE board_id=$1 AND name IN ('Label 1','Label 2') ORDER BY name",[labelBoard.id]);
      await page.goto(origin+'/boards/'+labelBoard.id);
      await expect(unrelated).toBeVisible();
      const heldFilters=Promise.withResolvers(),bothPending=Promise.withResolvers();
      const pagePattern='**'+labelBoardApi+'/card-page';
      const textHeld=Promise.withResolvers(), releaseText=Promise.withResolvers();
      await page.route(pagePattern,async route=>{
        if(route.request().postDataJSON().query==='Calendar label card'){
          textHeld.resolve();
          await releaseText.promise;
        }
        await route.continue();
      });
      try {
        await search.fill('Calendar label card');
        await search.press('Enter');
        await textHeld.promise;
        await search.fill('');
        const cleared=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          && !response.request().postDataJSON().query);
        await page.getByRole('button',{name:'Clear filters',exact:true}).first().click();
        assert.equal((await cleared).status(),200);
        const late=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          && response.request().postDataJSON().query==='Calendar label card');
        releaseText.resolve();
        await late;
        await expect(unrelated).toBeVisible();
        await expect(search).toHaveValue('');
      } finally {
        releaseText.resolve();
        await page.unroute(pagePattern);
      }
      let requests=0;
      await page.route(pagePattern,async route=>{
        if(route.request().postDataJSON().query==='Calendar label card'){
          if(++requests===2)bothPending.resolve();
          await heldFilters.promise;
        }
        await route.continue();
      });
      try {
        await search.fill('Calendar label card');
        await search.press('Enter');
        await page.getByRole('button',{name:/All labels/}).click();
        await page.getByRole('menuitemcheckbox',{name:'Label 1',exact:true}).click();
        await bothPending.promise;
        await page.keyboard.press('Escape');
        const cleared=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          && !response.request().postDataJSON().query);
        await page.getByRole('button',{name:'Clear filters',exact:true}).first().click();
        assert.equal((await cleared).status(),200);
        const late=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          && response.request().postDataJSON().labelIds?.includes(labelOne.id));
        heldFilters.resolve();
        await late;
        await expect(unrelated).toBeVisible();
        await expect(search).toHaveValue('');
      } finally {
        heldFilters.resolve();
        await page.unroute(pagePattern);
      }
      await search.fill('Calendar label card');
      const searched=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
        && response.request().postDataJSON().query==='Calendar label card');
      await search.press('Enter');
      assert.equal((await searched).status(),200);
      await expect(unrelated).toHaveCount(0);
      await db.query(`INSERT INTO card_labels(card_id,label_id)
        SELECT id,$2 FROM cards WHERE list_id=$1 AND title='Calendar label card'`,[list.id,labelOne.id]);
      const searchPattern='**'+labelBoardApi+'/card-page';
      const heldFirst=Promise.withResolvers(),receivedFirst=Promise.withResolvers(),continuedFirst=Promise.withResolvers();
      let interceptedFirst=false;
      await page.route(searchPattern,async route=>{
        const {labelIds,due}=route.request().postDataJSON();
        if(!interceptedFirst&&!due&&labelIds?.length===1&&labelIds.includes(labelOne.id)){
          interceptedFirst=true;
          receivedFirst.resolve();
          await heldFirst.promise;
          try { await route.continue(); } finally { continuedFirst.resolve(); }
        } else {
          await route.continue();
        }
      });
      try {
        await page.getByRole('button',{name:/All labels/}).click();
        await page.getByRole('menuitemcheckbox',{name:'Label 1',exact:true}).click();
        await receivedFirst.promise;
        await page.keyboard.press('Escape');
        const dueSearch=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          &&response.request().postDataJSON().due==='week');
        await page.getByRole('combobox',{name:'Due date'}).click();
        await page.getByRole('option',{name:'Due this week'}).click();
        const dueResponse=await dueSearch;
        assert.equal(dueResponse.status(),200);
        assert.deepEqual(dueResponse.request().postDataJSON().labelIds,[labelOne.id]);
        await expect(searchedCard).toBeVisible();
        await page.getByRole('button',{name:/1 selected/}).click();
        const secondSearch=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          &&response.request().postDataJSON().labelIds?.includes(labelTwo.id));
        await page.getByRole('menuitemcheckbox',{name:'Label 2',exact:true}).click();
        const response=await secondSearch;
        assert.equal(response.status(),200);
        assert.equal(response.request().postDataJSON().labelIds.length,2);
        assert.equal(response.request().postDataJSON().due,'week');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button',{name:/2 selected/})).toBeVisible();
      } finally {
        heldFirst.resolve();
        if(interceptedFirst)await continuedFirst.promise;
        await page.unroute(searchPattern);
      }
      for(const alternate of ['Calendar','Archive']){
        if(alternate==='Calendar')await page.getByRole('tab',{name:'Calendar',exact:true}).click();
        else await page.getByRole('button',{name:/^Archive(?: \(\d+\))?$/}).click();
        await expect.poll(()=>new URL(page.url()).searchParams.get('view')).toBe(alternate.toLowerCase());
        const restored=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
          &&response.request().postDataJSON().query==='Calendar label card');
        if(alternate==='Calendar')await page.getByRole('tab',{name:'Board',exact:true}).click();
        else await page.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:labelBoard.name,exact:true}).click();
        const response=await restored;
        assert.equal(response.status(),200);
        assert.equal(response.request().postDataJSON().due,'week');
        assert.deepEqual(response.request().postDataJSON().labelIds,[labelOne.id,labelTwo.id]);
        await expect(searchedCard).toBeVisible();
        await expect(search).toHaveValue('Calendar label card');
        assert.equal(new URL(page.url()).searchParams.has('query'),false);
      }
      await page.goto(origin+'/boards/'+labelBoard.id+'?due=week');
      await expect(unrelated).toHaveCount(0);
      await search.fill('Calendar label card');
      const searchedFromUrl=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
        && response.request().postDataJSON().query==='Calendar label card');
      await search.press('Enter');
      assert.equal((await searchedFromUrl).status(),200);
      const clearedFromUrl=page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')
        && !response.request().postDataJSON().query && !response.request().postDataJSON().due);
      await page.getByRole('button',{name:'Clear filters',exact:true}).first().click();
      assert.equal((await clearedFromUrl).status(),200);
      await expect(unrelated).toBeVisible();
      assert.equal(new URL(page.url()).searchParams.has('due'),false);
      await page.reload();
      await expect(unrelated).toBeVisible();

      await db.query("DELETE FROM labels WHERE board_id=$1 AND name='Shows under current search'",[labelBoard.id]);
      await page.goto(origin+'/boards/'+labelBoard.id);
      await page.getByRole('tab',{name:'Calendar',exact:true}).click();
      await page.getByRole('button',{name:/^Calendar label card/}).click();
      await drawer.getByRole('textbox',{name:'Find or create label'}).fill('One more calendar label');
      await drawer.getByRole('button',{name:'Create label',exact:true}).click();
      await expect(drawer.getByRole('button',{name:'Remove One more calendar label',exact:true})).toBeVisible();
      await drawer.getByRole('button',{name:'Close card details'}).click();
      await page.getByRole('tab',{name:'Board',exact:true}).click();
      await expect(page.getByRole('tab',{name:'Board',exact:true})).toHaveAttribute('aria-selected','true');
      await expect(page.locator('.task-card-open').filter({hasText:'Calendar label card'})).toBeVisible();
      await db.query(`INSERT INTO cards(list_id,title,position)
        SELECT $1,'Paged position card '||i,i FROM generate_series(1,105) i`,[list.id]);
      await page.goto(origin+'/boards/'+labelBoard.id+'?page=2');
      const paddingCard=page.locator('.task-card').filter({has:page.getByRole('button',{name:/^Paged position card /})}).first();
      const paddingId=(await paddingCard.getAttribute('id')).slice('card-'.length);
      await paddingCard.getByRole('button',{name:'Move to',exact:true}).click();
      await page.getByRole('dialog',{name:'Move to',exact:true}).getByRole('spinbutton',{name:'Position',exact:true}).fill('1');
      const [firstPosition]=await Promise.all([
        page.waitForResponse(response=>response.url().endsWith(`/api/cards/${paddingId}/move`)),
        page.getByRole('dialog',{name:'Move to',exact:true}).getByRole('button',{name:'Move',exact:true}).click(),
      ]);
      assert.equal(firstPosition.status(),200);
      assert.equal((await db.query('SELECT id FROM cards WHERE list_id=$1 ORDER BY position,id LIMIT 1',[list.id])).rows[0].id,paddingId);
      const {rows:limitLabels}=await db.query(`INSERT INTO labels(board_id,name,color)
        SELECT $1,'Threshold filter '||lpad(i::text,3,'0'),'#2563eb' FROM generate_series(1,108) i RETURNING id`,[labelBoard.id]);
      await db.query(`INSERT INTO card_labels(card_id,label_id)
        SELECT id,$2 FROM cards WHERE list_id=$1 AND title='Calendar label card'`,[list.id,limitLabels[0].id]);
      const filters=new URLSearchParams({labels:limitLabels.map(label=>label.id).join(',')});
      await page.goto(origin+'/boards/'+labelBoard.id+'?'+filters);
      await expect(page.getByRole('button',{name:/108 selected/})).toBeVisible();
      const privateSearch=page.getByRole('searchbox',{name:'Search cards'});
      await privateSearch.fill('Calendar label card');
      const [atLimit]=await Promise.all([
        page.waitForResponse(response=>response.url().endsWith(labelBoardApi+'/card-page')&&response.request().method()==='POST'),
        privateSearch.press('Enter'),
      ]);
      assert.equal(atLimit.request().postDataJSON().labelIds.length,108);
      assert.equal(atLimit.status(),200);
      await expect(page.locator('.task-card-open')).toHaveCount(1);
      await expect(page.locator('.task-card-open').filter({hasText:'Calendar label card'})).toBeVisible();
    } finally {
      const deleted=await context.request.delete(origin+labelBoardApi,{headers});
      assert.equal(deleted.status(),204);
    }
  } finally {
    await page.close();
    const response = await context.request.delete(origin + boardApi, { headers });
    assert.equal(response.status(), 204, await response.text());
  }
}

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
    await expect(page.locator(`#add-card-${firstList.id}`)).toBeFocused();
    await expect(card).toBeEnabled();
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
    await expect(editor.getByRole("button", { name: "More actions", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();

    await editor.getByRole('button', { name: /, edit title$/ }).dblclick();
    await editTitle.fill("  ");
    await editTitle.press("Tab");
    await expect(editTitle).toHaveAccessibleDescription("Card title is required.");
    await expect(editTitle).toHaveValue("  ");
    await expect(editor.getByRole('button', { name: /, edit description$/ })).toBeFocused();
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
      await expect(editor.getByRole('button', { name: /, edit description$/ })).toBeFocused();
      await editor.getByRole('button', { name: /, edit description$/ }).press('Enter');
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
    await expect(editor.getByRole('button', { name: /, edit title$/ })).toHaveText(updatedTitle);
    await expect(editor.getByRole('button', { name: /, edit description$/ })).toHaveText(updatedDescription);
    const stored = await (await context.request.get(cardPath)).json();
    assert.equal(stored.title, updatedTitle);
    assert.equal(stored.description, updatedDescription);

    const overlappingTitle = originalTitle + " with deadline";
    const deadline = "2030-04-05";
    const releaseOverlappingTitle = Promise.withResolvers();
    const dateWrites = [];
    const overlap = async route => {
      const request = route.request();
      if (request.method() !== "PATCH") return route.fallback();
      const body = request.postDataJSON();
      if (body.title === overlappingTitle) {
        await releaseOverlappingTitle.promise;
        return route.fulfill({ response: await route.fetch() });
      }
      if (!("dueDate" in body)) return route.fallback();
      dateWrites.push(body.dueDate);
      if (dateWrites.length !== 1) return route.fallback();
      return route.fulfill({
        status: 503,
        headers: { "Retry-After": "1", "X-Cadence-Board-Busy": "1" },
        json: { error: "This board is busy. Try again shortly." },
      });
    };
    await page.route(cardPath, overlap);
    try {
      const isOverlappingTitle = request => isTitleWrite(request) && request.postDataJSON().title === overlappingTitle;
      await editor.getByRole('button', { name: /, edit title$/ }).dblclick();
      await editTitle.fill(overlappingTitle);
      await Promise.all([page.waitForRequest(isOverlappingTitle), editTitle.press("Tab")]);
      const dateResponse = status => page.waitForResponse(response =>
        response.url() === cardPath && response.status() === status &&
        response.request().method() === "PATCH" && response.request().postDataJSON().dueDate === deadline);
      const [savedTitle, savedDate] = await Promise.all([
        page.waitForResponse(response => isOverlappingTitle(response.request())),
        dateResponse(200),
        Promise.all([dateResponse(503), editor.locator('[data-date-value]').fill(deadline)])
          .then(() => releaseOverlappingTitle.resolve()),
      ]);
      assert.equal(savedTitle.status(), 200, await savedTitle.text());
      await savedDate.finished();
      await expect(editor.getByRole("status")).toHaveText("All changes saved");
      assert.deepEqual(dateWrites, [deadline, deadline]);
      const persisted = await (await context.request.get(cardPath)).json();
      assert.equal(persisted.title, overlappingTitle);
      assert.equal(persisted.dueDate.slice(0, 10), deadline);
    } finally {
      releaseOverlappingTitle.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }

    const refuseTextWrites = async route => {
      if (route.request().method() === "PATCH") {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fictional save unavailable. Try again." }) });
      } else await route.continue();
    };
    await page.route(cardPath, refuseTextWrites);
    try {
      await editor.getByRole('button', { name: /, edit description$/ }).click();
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
    await expect(page.locator(".task-card-open").filter({ hasText: overlappingTitle })).toBeFocused();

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
    await expect(page.getByRole("heading", { name: "Reviewer access" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Reviewer access" })).toHaveCount(0);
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
      const move = boardPage.getByRole('dialog', { name: 'Move to', exact: true });
      await expect(move.getByRole('button', { name: 'Move', exact: true })).toBeInViewport();
      await boardPage.keyboard.press('Escape');
      await expect(move).toBeHidden();
      await column.getByRole('button', { name: 'Add card', exact: true }).click();
      const stackBounds = await stack.boundingBox();
      const formBounds = await column.locator(".add-card-form").boundingBox();
      assert.ok(formBounds.y >= stackBounds.y + stackBounds.height - 1, "Add-card form overlaps the card stack");
      assert.ok(await boardPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Short-screen page overflows horizontally");
      await column.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
  } finally {
    await phone.close();
  }
  console.log("Card validation, autosave focus, queued draft persistence and 375px filter layout passed.");
}
