import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { CadenceLogo } from "../components/cadence-logo";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SaveStatus } from "../components/ui/save-status";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";
import { Card, CardContent, CardTitle } from "../components/ui/card";
import { Checkbox } from "../components/ui/checkbox";
import { Label } from "../components/ui/label";
import { Progress } from "../components/ui/progress";
import { SelectField } from "../components/ui/select-field";
import { SelectItem } from "../components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible";
import { boardCollision, cardInsertion } from "../lib/board-drag";
import { Skeleton } from "../components/ui/skeleton";
import { PageLoader, WorkspaceSkeleton, BoardSkeleton, CardDetailSkeleton } from "../components/loading-states";
import RootLoading from "../app/loading";
import WorkspaceLoading from "../app/(private)/loading";
import BoardLoading from "../app/(private)/boards/[boardId]/loading";
import { apiRequest } from "../app/(private)/client-api";

test("card edits retry only an explicit board-busy response and retry it once", async t => {
  const markedBusy = () => Response.json({ error: "This board is busy." }, {
    status: 503, headers: { "Retry-After": "1", "X-Cadence-Board-Busy": "1" },
  });
  const otherBusy = Response.json({ error: "Service unavailable." }, {
    status: 503, headers: { "Retry-After": "1" },
  });
  const options = { method: "PATCH", body: JSON.stringify({ dueDate: "2030-04-05" }), retryBoardBusy: true };
  const path = "/api/cards/fixture";
  const payload = { dueDate: "2030-04-05" };
  const responses = [markedBusy(), Response.json(payload), otherBusy, markedBusy(), markedBusy(), markedBusy()];
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    const response = responses.shift();
    assert.ok(response);
    return response;
  });
  assert.deepEqual(await apiRequest(path, options), payload);
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(fetch.mock.calls[0].arguments, fetch.mock.calls[1].arguments);
  await assert.rejects(apiRequest(path, options), /Service unavailable/);
  assert.equal(fetch.mock.callCount(), 3);
  await assert.rejects(apiRequest(path, options), /This board is busy/);
  assert.equal(fetch.mock.callCount(), 5);
  await assert.rejects(apiRequest(path, { ...options, retryBoardBusy: false }), /This board is busy/);
  assert.equal(fetch.mock.callCount(), 6);
});

test("Cadence branding uses the new logo across screens and matching icon files", () => {
  const logo = readFileSync(new URL("../public/cadence-logo.png", import.meta.url));
  assert.equal(createHash("sha256").update(logo).digest("hex"), "f1048b21cd09cd61381fa4ebdf760a40be7da7e663d3dad34ce3d8fba6b61b0f");
  const master = readFileSync(new URL("../public/product-mark.svg", import.meta.url), "utf8");
  assert.ok(master.includes(logo.toString("base64")));
  const markup = renderToStaticMarkup(<CadenceLogo />);
  assert.match(markup, /product-mark\.svg/);
  assert.match(markup, /alt=""/);
  assert.match(markup, /aria-hidden="true"/);
  assert.match(markup, /width="28"/);
  assert.match(markup, /height="28"/);
  for (const screen of ["auth-form", "(private)/dashboard-client", "(private)/board-client", "(private)/reviewer-board"]) {
    const source = readFileSync(new URL(`../app/${screen}.tsx`, import.meta.url), "utf8");
    if (screen === "auth-form") {
      assert.match(source, /<SignInPage\b/);
      assert.match(source, /<CadenceLogo\s*\/>/);
      assert.match(readFileSync(new URL("../app/house/auth.tsx", import.meta.url), "utf8"), /<AuthBrand\b/);
      assert.match(readFileSync(new URL("../app/house/shell.tsx", import.meta.url), "utf8"), /src="\/product-mark\.svg"/);
    } else {
      assert.match(source, /<CalendarShell\b/);
      assert.match(readFileSync(new URL("../app/sign-out-button.tsx", import.meta.url), "utf8"), /mark:\s*<CadenceLogo\s*\/>/);
    }
    assert.doesNotMatch(source, /className="brand-mark">C</);
  }
  const icon = readFileSync(new URL("../app/icon.png", import.meta.url));
  assert.equal(icon.readUInt32BE(16), 64);
  assert.equal(icon.readUInt32BE(20), 64);
  assert.equal(icon[25], 6);
  const favicon = readFileSync(new URL("../app/favicon.ico", import.meta.url));
  assert.equal(favicon.readUInt16LE(2), 1);
  assert.equal(favicon.readUInt16LE(4), 3);
  for (const [index, size] of [16, 32, 48].entries()) {
    assert.equal(favicon[6 + index * 16], size);
    assert.equal(favicon[7 + index * 16], size);
  }
});
test("shared buttons retain native semantics, disabled state and link composition", () => {
  const button = renderToStaticMarkup(<Button type="submit" disabled aria-label="Create board">Create</Button>);
  assert.match(button, /type="submit"/);
  assert.match(button, /disabled=""/);
  assert.match(button, /aria-label="Create board"/);
  assert.match(button, /h-9/);
  assert.match(button, /focus-visible:ring-\[3px\]/);
  assert.doesNotMatch(button.replace("box-shadow,opacity]", "opacity]"), /shadow|min-h-|--green/);
  assert.match(renderToStaticMarkup(<Button size="sm">Small</Button>), /h-8/);
  const link = renderToStaticMarkup(<Button asChild variant="outline"><a href="/boards/fictional">Open board</a></Button>);
  assert.match(link, /^<a /);
  assert.doesNotMatch(link, /<button/);
  const outline = renderToStaticMarkup(<Button variant="outline" className="button-small">Archive</Button>);
  assert.match(outline, /bg-background/);
  assert.match(outline, /shadow-xs/);
  assert.match(renderToStaticMarkup(<Button variant="destructive">Delete</Button>), /text-destructive-foreground/);
});

test("shared text fields preserve labels, validation, drafts and read-only state", () => {
  const input = renderToStaticMarkup(<Input id="fictional-title" name="title" aria-invalid="true" aria-describedby="title-error" defaultValue="Fictional brief" readOnly maxLength={200} />);
  for (const attribute of ['id="fictional-title"', 'name="title"', 'aria-invalid="true"', 'aria-describedby="title-error"', 'readOnly=""', 'maxLength="200"', 'value="Fictional brief"']) assert.ok(input.includes(attribute), attribute);
  assert.match(input, /aria-invalid:border-destructive/);
  const textarea = renderToStaticMarkup(<Textarea id="description" rows={3} defaultValue="Keep this draft" aria-label="Description" />);
  assert.match(textarea, /aria-label="Description"/);
  assert.match(textarea, /rows="3"/);
  assert.match(textarea, />Keep this draft<\/textarea>/);
});

test("badges remain phrasing content suitable for card buttons", () => {
  const badge = renderToStaticMarkup(<Badge variant="secondary">Reviewer</Badge>);
  assert.match(badge, /^<span /);
  assert.match(badge, /bg-secondary/);
  assert.doesNotMatch(badge, /<div/);
});

test("save feedback distinguishes dirty, saving, saved, error and reviewer states", () => {
  const defaults = { loading: false, saving: false, dirty: false, failed: false, reviewOnly: false };
  for (const [props, state, text] of [
    [{}, "saved", "All changes saved"],
    [{ dirty: true }, "dirty", "Unsaved changes"],
    [{ dirty: true, saving: true }, "saving", "Saving…"],
    [{ dirty: true, failed: true }, "error", "Changes not saved"],
    [{ reviewOnly: true }, "reviewer", "Reviewer access"],
    [{ loading: true }, "loading", "Loading…"],
  ] as const) {
    const markup = renderToStaticMarkup(<SaveStatus {...defaults} {...props} />);
    assert.ok(markup.includes(`save-status-${state}`));
    assert.ok(markup.includes(text));
    assert.match(markup, /role="status"/);
    assert.match(markup, /aria-live="polite"/);
    if (state === "dirty") assert.ok(markup.indexOf("<svg") < markup.indexOf(text), "Information icon precedes unsaved copy");
  }
});

test("utility composition allows callers to override shared dimensions", () => {
  const classes = cn("h-9 px-4", false, "h-auto px-0");
  assert.equal(classes, "h-auto px-0");
});

test("the Neander foundation owns the theme and legacy global overrides stay removed", () => {
  const styles = readFileSync(new URL("../app/style.css", import.meta.url), "utf8");
  const base = readFileSync(new URL("../app/foundation.css", import.meta.url), "utf8");
  const tokens = readFileSync(new URL("../app/foundation-tokens.css", import.meta.url), "utf8");
  assert.match(styles, /@import "\.\/foundation.css";/);
  assert.match(styles, /@import "\.\/foundation-tokens.css";/);
  assert.match(base, /@import "tailwindcss";/);
  assert.match(base, /@import "tw-animate-css";/);
  assert.match(tokens, /--foreground: #18181b;/);
  assert.match(tokens, /--muted: #f4f4f5;/);
  assert.match(tokens, /--ring: #2563eb;/);
  assert.doesNotMatch(styles, /--(?:green|mint|canvas|ink|line|shadow)\b|\.danger-text\s*\{/);
  assert.doesNotMatch(styles.replace(/\.skeleton::after\s*\{[^}]*\}/g, ""), /linear-gradient/);
  assert.doesNotMatch(styles, /^\s*(?:button|input|textarea|select)[^\n{]*\{[^}]*min-height/m);
  assert.match(styles, /prefers-reduced-motion: reduce[^}]*animation: none !important/s);
});

test("cards, labels, checkboxes and progress expose standard styling and meaningful semantics", () => {
  const card = renderToStaticMarkup(<Card><CardTitle>Fictional board</CardTitle><CardContent><Label htmlFor="fictional-check">Complete</Label><Checkbox id="fictional-check" checked disabled /></CardContent></Card>);
  assert.match(card, /bg-card/);
  assert.match(card, /shadow-sm/);
  assert.match(card, /for="fictional-check"/);
  assert.match(card, /role="checkbox"/);
  assert.match(card, /aria-checked="true"/);
  assert.match(card, /disabled=""/);
  const progress = renderToStaticMarkup(<Progress value={63} aria-label="Checklist progress" />);
  assert.match(progress, /role="progressbar"/);
  assert.match(progress, /aria-valuenow="63"/);
  assert.match(progress, /translateX\(-37%\)/);
});

test("selects, tabs and disclosures retain accessible state without native-styled substitutes", () => {
  const select = renderToStaticMarkup(<SelectField id="destination" aria-label="Destination list" value="fictional" disabled><SelectItem value="fictional">Fictional list</SelectItem></SelectField>);
  assert.match(select, /role="combobox"/);
  assert.match(select, /id="destination"/);
  assert.match(select, /aria-label="Destination list"/);
  assert.match(select, /disabled=""/);
  const tabs = renderToStaticMarkup(<Tabs defaultValue="board"><TabsList aria-label="Board view"><TabsTrigger value="board">Board</TabsTrigger></TabsList><TabsContent value="board">Fictional board</TabsContent></Tabs>);
  assert.match(tabs, /role="tablist"/);
  assert.match(tabs, /role="tab"/);
  assert.match(tabs, /aria-selected="true"/);
  assert.match(tabs, /role="tabpanel"/);
  const disclosure = renderToStaticMarkup(<Collapsible open><CollapsibleTrigger>Move to</CollapsibleTrigger><CollapsibleContent>List</CollapsibleContent></Collapsible>);
  assert.match(disclosure, /aria-expanded="true"/);
  assert.match(disclosure, /data-state="open"/);
});

test("card insertion uses canonical positions, including filtered and same-list moves", () => {
  const cards = (...ids: string[]) => ids.map((id) => ({ id }));
  const columns = [{ id: "ideas", cards: cards("first", "hidden", "moving", "last") }, { id: "review", cards: cards("hidden-review", "review-one", "hidden-middle", "review-two", "hidden-tail") }, { id: "empty", cards: [] }];
  const visible = [{ id: "ideas", cards: cards("first", "moving", "last") }, { id: "review", cards: cards("review-one", "review-two") }, { id: "empty", cards: [] }];
  assert.deepEqual(cardInsertion(columns, visible, "moving", "review", "review-one", false), { listId: "review", position: 1, beforeId: "review-one" });
  assert.deepEqual(cardInsertion(columns, visible, "moving", "review", "review-one", true), { listId: "review", position: 3, beforeId: "review-two" });
  assert.deepEqual(cardInsertion(columns, visible, "moving", "review", "review-two", true), { listId: "review", position: 4, beforeId: null });
  assert.deepEqual(cardInsertion(columns, visible, "moving", "ideas", "last", false), { listId: "ideas", position: 2, beforeId: "last" });
  assert.deepEqual(cardInsertion(columns, visible, "moving", "ideas", "last", true), { listId: "ideas", position: 3, beforeId: null });
  assert.deepEqual(cardInsertion(columns, visible, "moving", "ideas", "first", false), { listId: "ideas", position: 0, beforeId: "first" });
  assert.deepEqual(cardInsertion(columns, visible, "moving", "empty", null, false), { listId: "empty", position: 0, beforeId: null });
  assert.equal(cardInsertion(columns, visible, "missing", "empty", null, false), null);
  assert.equal(cardInsertion(columns, visible, "moving", "missing", null, false), null);
  assert.deepEqual(cardInsertion(columns, [{ id: "review", cards: [] }], "moving", "review", null, false), { listId: "review", position: 5, beforeId: null });
});

test("a dragged list targets the list under the pointer, wherever it was grabbed", () => {
  type CollisionArgs = Parameters<typeof boardCollision>[0];
  const rect = (left: number) => ({ left, top: 0, width: 300, height: 600, right: left + 300, bottom: 600 });
  const lists = [["review", 0], ["done", 320]] as const;
  const collide = (id: string, dragged: number, pointer: { x: number; y: number } | null) => boardCollision({
    active: { id, data: { current: { type: "column" } } },
    collisionRect: rect(dragged),
    droppableRects: new Map(lists.map(([list, left]) => [list, rect(left)])),
    droppableContainers: lists.map(([list]) => ({ id: list, data: { current: { type: "column" } } })),
    pointerCoordinates: pointer,
  } as unknown as CollisionArgs)[0]?.id;

  // Grabbed near one edge and dropped near the other: the list itself barely moves.
  assert.equal(collide("review", 110, { x: 350, y: 10 }), "done");
  assert.equal(collide("done", 210, { x: 270, y: 10 }), "review");
  // Between lists, or with the keyboard, the nearest list is still the target.
  assert.equal(collide("review", 200, { x: 310, y: 10 }), "done");
  assert.equal(collide("review", 320, null), "done");
});

test("shared fields retain focus rings and list chrome belongs to the board", () => {
  for (const markup of [renderToStaticMarkup(<Input />), renderToStaticMarkup(<Textarea />), renderToStaticMarkup(<SelectField value="all"><SelectItem value="all">All</SelectItem></SelectField>)]) {
    assert.match(markup, /border-input/);
    assert.match(markup, /focus-visible:ring-\[3px\]/);
  }
  const styles = readFileSync(new URL("../app/style.css", import.meta.url), "utf8");
  assert.match(styles, /\.list-column \{[^}]*border: 0/);
  assert.match(styles, /\.board-topbar \{[^}]*margin-inline: -24px/);
  assert.match(styles, /\.task-card-topline \.label-row \{ justify-content: flex-start/);
});

test("page loading shows the supplied logo without visible text or controls", () => {
  const markup = renderToStaticMarkup(<PageLoader />);
  assert.match(markup, /role="status"/);
  assert.match(markup, /class="sr-only">Loading Neander Content Calendar…/);
  assert.match(markup, /product-mark\.svg/);
  assert.match(markup, /class="page-loader-logo"/);
  assert.match(markup, /alt=""/);
  assert.match(markup, /aria-hidden="true"/);
  assert.doesNotMatch(markup, /<(?:button|input|nav|h1|h2)\b/);
  assert.equal(renderToStaticMarkup(<RootLoading />), markup);
});

test("content boundaries use decorative content-shaped skeletons, not editable controls", () => {
  const skeleton = renderToStaticMarkup(<Skeleton className="h-4 w-24" />);
  assert.match(skeleton, /data-slot="skeleton"/);
  assert.match(skeleton, /aria-hidden="true"/);
  assert.match(skeleton, /h-4 w-24/);
  for (const [component, label] of [[<WorkspaceSkeleton />, "Loading workspace…"], [<BoardSkeleton />, "Loading board…"], [<CardDetailSkeleton />, "Loading card details…"]] as const) {
    const markup = renderToStaticMarkup(component);
    assert.match(markup, /role="status"/);
    assert.match(markup, /aria-busy="true"/);
    assert.ok(markup.includes(`class="sr-only">${label}`));
    assert.ok((markup.match(/data-slot="skeleton"/g) ?? []).length > 5);
    assert.doesNotMatch(markup, /<(?:button|input|textarea|select)\b|page-loader/);
  }
  assert.equal(renderToStaticMarkup(<WorkspaceLoading />), renderToStaticMarkup(<WorkspaceSkeleton />));
  assert.equal(renderToStaticMarkup(<BoardLoading />), renderToStaticMarkup(<BoardSkeleton />));
});

test("shimmer and logo animations respect reduced motion while saves retain real feedback", () => {
  const styles = readFileSync(new URL("../app/style.css", import.meta.url), "utf8");
  assert.match(styles, /\.page-loader \{[^}]*position: fixed;[^}]*inset: 0;[^}]*place-items: center;[^}]*background: var\(--background\)/);
  assert.match(styles, /\.page-loader-logo \{[^}]*animation: cadence-logo-spin/);
  assert.match(styles, /\.skeleton::after \{[^}]*animation: skeleton-shimmer/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*, \*::before, \*::after \{[^}]*animation: none !important/);
  const saving = renderToStaticMarkup(<SaveStatus loading={false} saving dirty failed={false} reviewOnly={false} />);
  assert.match(saving, /Saving…/);
  assert.doesNotMatch(saving, /data-slot="skeleton"|page-loader/);
  const loading = renderToStaticMarkup(<SaveStatus loading saving={false} dirty={false} failed={false} reviewOnly={false} />);
  assert.match(loading, /class="sr-only">Loading…/);
  assert.match(loading, /data-slot="skeleton"/);
});
