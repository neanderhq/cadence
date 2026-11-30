---
name: template-ui-refinement
description: Refine existing template interfaces using genuine native-default shadcn/ui components, neutral tokens, Lucide icons and accessible interactions. Inspect real screens and behavior first, apply explicit user exceptions narrowly, preserve data and permissions, and verify desktop/mobile visuals and workflows independently.
---

# Template UI refinement

## Purpose and source status

Use this skill when auditing, refining or extending an existing template interface without changing its product behavior. Improve consistency across typography, colors, icons, spacing, controls, surfaces and interactions through the existing shared component system—not a parallel redesign.

**This is a portable repository document, not an installed system skill.** Its presence does not register, activate or automatically install it. Following it does not authorize setup changes, application edits, publication or data writes beyond the current task.

The earlier attached `VSKILL.md` was not accessible when this consolidation was created. Available workspace searches for skill filenames and attachment-source files did not locate it; the available tools offered no separate attachment-retrieval resource. This is a **consolidated replacement**, based on the user's supplied original-guidance summary, subsequent preferences and re-read repository evidence—not a verbatim preservation of the attachment. Original sidebar/settings/upload/PDF/signing sections could not be recovered. Their applicability rules below are safeguards, not reconstructed original text. If the original becomes available, compare it and retain relevant nonconflicting guidance while preserving the frontmatter name `template-ui-refinement`.

## Non-negotiable foundation: native default shadcn/ui

**Use genuine shadcn/ui components from the official supported registry/CLI. “Shadcn-looking” custom CSS, homemade dialogs or visual imitations are not adoption.** Inspect and reuse the project's existing source-owned shadcn components before adding anything.

Read `components.json`, package manifests, lockfile, shared styles, aliases and installed framework guidance. Align registry/CLI output with the configured style, framework, Tailwind generation and installed dependencies. Do not paste a registry generation that assumes incompatible imports or silently migrate between primitive libraries, framework versions or styles. Compare generated changes before accepting them; preserve attribution and deliberate existing behavior. Consult the official documentation at https://ui.shadcn.com/docs and its supported registry/CLI instructions for the actual project rather than hard-coding a moving `latest` command into this skill.

When setup or dependencies are missing, explain the gap and obtain authorization before installation or migration. Once authorized, install only what is necessary using the repository's package manager and version policy; review manifest and lockfile changes. Do not silently replace an existing setup or introduce a framework/backend change under the label of visual polish.

Baseline expectations:

- Default neutral semantic tokens for background, foreground, card, popover, muted, accent, primary, secondary, border, input, ring and destructive roles. A surface token such as `muted` is not a secondary-text color; use its foreground counterpart.
- Default typography scale and sans-serif stack, with clear heading/body/label hierarchy. **Shadcn has no mandatory font.** Do not add a font service or dependency merely to claim compliance.
- Lucide icons with consistent sizing; retain visible action labels or accessible names. Hide purely decorative icons from assistive technology.
- Registry spacing, radii, restrained shadows, focus rings, disabled states, validation styles and semantic component variants. Preserve visible keyboard focus even when borders are softened.
- Genuine Tabs, Select, Checkbox, Popover, DropdownMenu, Dialog/Sheet and AlertDialog interactions, including portals, keyboard navigation, focus containment and focus return. Use the primitives compatible with the existing setup; do not add competing document-level Escape handlers or focus traps.
- One shared design system. Do not layer custom theme tokens, legacy global button/form rules or screen-specific substitutes over native defaults. Trace stylesheet layers and specificity, including portalled content, before blaming a primitive.

### Preference precedence and scoped exceptions

The user's **latest explicit preference overrides native defaults only where specified**. Implement such exceptions as narrow shared variants or scoped compositions with clear ownership. They do **not** authorize globally redefining native shadcn defaults, recoloring all components, changing every dialog or rewriting the theme.

Keep supplied brand names, logos and artwork. Native-neutral adoption does not mean erasing branding, and retaining a colored logo does not mean extracting an accent palette for the rest of the interface. Do not force a brand accent or neutralize supplied artwork unless explicitly requested. Preserve meaningful existing data colors, such as label colors, unless their change is in scope.

## Start with evidence, not styling

1. Read repository guidance, README, development/testing documents and applicable framework guides. Inspect current changes using available read-only change tools; preserve unfinished user work and verify the assigned checkout before editing. Never reset, stash or overwrite unrelated work.
2. Inventory actual routes and shared components. Inspect desktop, mobile and short-screen screenshots, including populated, empty, loading, error and editor states. If a state cannot be observed safely, say so; do not invent evidence or seed a live workspace to obtain it.
3. Classify every reference as **desired target**, **negative/before example**, **brand asset** or **behavioral inspiration**. Ask if ambiguous. A negative screenshot diagnoses what to remove, not what to reproduce. In particular, heavily outlined gray inputs, a floating Labels legend, visible grip icons and a permanent add-card field can be a *before* example even when supplied alongside the request.
4. Map token/component definitions, their callers and the parent that owns layout. Follow interactions through local state, saves, uploads if present, routing, permission checks and persistence. Read adjacent codepaths until the full behavior is clear.
5. Record a small scope: shared fixes, explicit exceptions, affected screens and behavior invariants. For a new screen, use the nearest existing analogue. The parent owns shell and outer spacing; children must not introduce duplicate headers, navigation or padding systems.

Do not invent a missing sidebar, settings area, upload flow, PDF preview, signing feature, activity tab or backend. If these exist, inspect their actual components and callers: preserve sidebar navigation/collapse, settings save semantics, upload validation/progress/retry/cancellation and file-access controls, PDF viewing/download behavior, and signing permissions/status/audit semantics. Otherwise mark them **not applicable**, not implemented or verified. Do not infer details from an inaccessible companion guide.

## Protect behavior while refining presentation

Preserve routes, deep links, navigation history, ownership boundaries, authentication, authorization and server validation. Hiding an edit button is not permission enforcement. Read-only/reviewer modes must not gain title editing, moving, deletion or other unauthorized mutations; retain only actions already permitted, such as commenting where supported.

Keep actual save semantics: serialized writes, pending edits, validation, errors, retries, idempotency keys, optimistic rollback and status feedback. Never add a cosmetic Save button to an autosave flow, discard drafts to dismiss a drawer, or report success before the existing operation completes. Preserve upload and mutation security contracts rather than replacing domain logic with component-library behavior.

Use only fictional, isolated fixtures for data-writing tests. Never seed/reset a production or customer database, reuse an existing workspace as a disposable test target, expose secrets, or capture private customer evidence. Scope disposable resources uniquely and clean up only resources created for the check. Do not publish, deploy, commit, push or open a PR without permission. A document-only task changes only its authorized artifact.

## Reusable refinement patterns

Apply the following learned preferences in the relevant context. They are not permission to impose a board interface on unrelated products.

### Shell, controls and filters

- Make the top navigation full-width and white when requested; keep content padding separate. Avoid a padded parent that accidentally insets the header. Allow actions to wrap on narrow screens without horizontal page overflow.
- Compact header actions may use a white background with a subtle neutral hover. **Native shadcn `secondary` is gray, not white.** Treat “white secondary-like actions” as an explicit scoped exception, not a reason to redefine `secondary` globally. Preserve focus, disabled and busy states.
- Board/Calendar segmentation uses genuine Tabs with connected panels and native keyboard semantics. In this requested variant, the active tab is white without a stroke and heights match adjacent controls. Do not substitute a button group or add decorative outlines to the active state.
- In the existing 36px-control context, align single-line input, select and button defaults to **36px**. Do not introduce a blanket 40px minimum or force textareas, multiline editors and full-card surfaces into that height. Keep touch operation usable and verify the rendered result rather than assuming class names determine size.
- Use fixed, associated labels above filters. Do not mix these with floating labels or fieldset legends that cut through a border. Retain accessible grouping where needed without recreating the unwanted visual treatment.
- Labels can be a compact accessible multiselect dropdown: show selection state/count, allow reset, retain sensible empty/no-label behavior and keyboard operation. Preserve the actual **OR/AND** contract: for example, OR among selected labels may still combine with search and due-date filters using AND. Changing presentation must not change matching logic, counts or reset behavior.
- White input backgrounds are an explicit context preference. Light-neutral gray **open dropdown surfaces** are a separate scoped exception when requested; native popover surfaces are not inherently gray. Apply scope through portal-aware variants rather than descendant rules that miss portalled content. Clarify ambiguous wording instead of recoloring unrelated dot indicators.
- Tone down heavy outlines through scoped soft-border variants. Use gray columns without strokes only where requested; do not erase useful separators or focus/error contrast across the entire application.
- Destructive text **and icons** must remain red on hover and focus. Use semantic destructive menu/action variants and `currentColor` inheritance; avoid a muted icon rule overriding the destructive state. Do not globally change filled destructive buttons into red text links.

### Progressive creation and read-first drawers

- Do not show an always-visible add-card input by default. An Add card action reveals a white input and the existing creation controls. Preserve initial focus, drafts, validation, duplicate-submit protection and cancellation behavior; cancellation must not silently lose a draft that the existing flow retains.
- Clicking a card's noninteractive surface opens a **read-first right-side drawer**. Display title and description as readable text, not apparent input forms. For users with edit permission, click or keyboard activation enters inline editing with a labeled editor and deliberate focus. Read-only users keep readable content without edit activation.
- Where the requested detail experience warrants it, a desktop drawer may occupy approximately **90% of the viewport**, with an appropriate responsive maximum width; mobile is full width. Treat this as a detail-drawer preference, not a blanket rule for all Dialogs, confirmations or popovers. Resolve any contextual width conflict explicitly.
- Keep one accessible dialog name, one focus trap, a reachable close action and an independently scrollable body. Avoid clipped content on short screens. Nested select/menu portals must remain operable inside it.
- All dismissal paths—close button, Escape, outside interaction and applicable navigation—must respect existing validation and save guards. Flush the serialized autosave queue, wait for pending writes and retain invalid or failed drafts. A read-first redesign must not fabricate Save semantics. Autosave must not disable or steal focus from the next field while the user tabs through edits.
- Restore focus after the primitive finishes closing, to the originating card or a surviving meaningful fallback if it moved, was filtered out or disappeared. Avoid competing focus restorations during portal teardown. Verify that clicking Edit does not bubble into card opening or outside-dismissal logic.

### Whole-surface dragging and insertion slots

- Cards and columns drag from noninteractive surfaces without a visible grip unless requested. Keep tags left-aligned. Whole-card clicking and dragging coexist; drag completion or cancellation must not open the drawer.
- Exclude nested buttons, links, form fields, labels, contenteditable regions, menus, dialogs, selects and portalled controls from parent activation. Avoid invalid nested interactive markup; expose clear keyboard actions and names.
- Use an activation threshold for pointer drag and a deliberate touch long-press/tolerance that preserves normal touch scrolling. Preserve keyboard movement, cancellation and explicit Move alternatives; removing a grip must not remove accessibility.
- Compute the visible insertion slot and the persisted destination from **one canonical ordering rule**. Account for removal from the source before computing the target index and map filtered visible neighbors back to the full saved order. Never send a filtered-array index as a canonical index by accident.
- Cover before/after positions, same-list and cross-list moves, empty lists and lists with no visible matches. Hover must not persist writes. Cancellation preserves order; failed optimistic moves restore it. Retain focus, announce pickup/movement/drop/cancellation and test the saved order after reload, not just the animation.

### Loading, motion and artwork

- Normal content loading uses genuine **content-shaped shimmer skeletons**, not generic spinners, empty boxes or merely pulsing gray blocks labeled “shimmer.” Match the geometry of the upcoming content and reserve space to reduce layout shift. Keep decorative placeholders hidden from assistive technology; give the loading region an appropriate status and `aria-busy` state without repeated noisy announcements.
- An initial/full-document page loader is an **empty white viewport with only the original supplied logo spinning dead center**, with no visible text or application chrome. A visually hidden loading announcement is appropriate. Center against the viewport, not a padded content panel.
- Do not replay that splash on every client navigation or mutation. Nested updates use local shimmer; existing editable controls and save actions retain real saving/disabled/error feedback rather than disappearing behind skeletons. Inspect framework loading-boundary placement and streaming behavior; a root loading file alone does not prove which fallback appears in practice.
- Reduced motion makes both logo and skeleton static without hiding status or content. Respect real readiness: never insert an artificial wait or minimum splash duration to make animation visible.
- Reuse the supplied original artwork, not an approximation. Preserve transparency and image aspect ratio. Create favicon sizes from that source without stretching; verify actual browser icon delivery and appearance. Branding and loader images must not add duplicate accessible names next to a visible product name.

## Verification without weakening tests

Run repository-prescribed checks and build plus targeted regressions when application changes are authorized. Read scripts before executing them: some start containers or mutate data. Verify the actual runtime/package-manager version used by child commands, not just a wrapper's reported version. Preserve the running preview and unrelated infrastructure.

After changes, perform an **independent rendered review** with fresh desktop/mobile/short-screen screenshots and interaction checks. A successful page load, source assertion, stylesheet compile or implementer's report is not visual/behavioral proof. Compare before/after at equivalent states and inspect portals, scrolled content and open editors. If screenshots or a safe preview are unavailable, report visual verification as incomplete.

When library adoption changes semantics, update tests to the genuine contract without reducing coverage:

- Tabs are queried as tabs, not old buttons. A Popover may expose a dialog rather than the previous region. A read-first field is text or an edit-activation button until editing begins, not always a textbox. Scope repeated title assertions to the intended header rather than taking an arbitrary first match.
- After navigation, reload, streaming or hydration, wait for the intended content/readiness and **explicitly focus the target before keyboard input**. Assert focus and the resulting interaction. Wait for a dropdown's highlighted option before confirming when required by its real keyboard behavior.
- Use observable conditions and request/response coordination, not arbitrary sleeps, retries that conceal bugs, suppressed failures or removal of failing assertions. Diagnose whether a failure is product behavior, stale selectors, focus timing or environment before changing a test.
- Streaming can send an HTTP **200 shell** before resolving not-found. Do not simply relax a 404 assertion to accept success: require the rendered unavailable/not-found view, no protected record content or controls, appropriate noindex metadata where applicable, and continued **API 404** responses for unauthorized access. A shell status is not proof of authorization.
- An isolated harness using real React components with intercepted fictional responses can verify styling, animation and local interactions. It cannot prove real routing/hydration, database persistence, server permissions, physical-device behavior or real loader timing. Keep production integration and live review distinct.

### Acceptance checklist

Mark each item passed, failed, not run or not applicable, with evidence and limitations.

- [ ] Genuine configured shadcn primitives reused; registry/CLI generation and dependencies compatible; no parallel theme or silent setup migration.
- [ ] Native neutral typography/tokens/icons/radii/shadows/focus retained outside explicitly scoped exceptions; original branding intact without a forced accent palette.
- [ ] Fresh desktop, mobile and short-screen screenshots cover populated, empty, loading, error and editor states; header/content spacing, control heights, wrapping, contrast and scroll reachability inspected.
- [ ] Keyboard focus, Tab order, Enter/Space activation, Tabs arrows, Escape, nested select/popover portal dismissal and focus return work; nested dismissal does not accidentally close the parent.
- [ ] Read-first drawer and inline activation work; dirty, invalid, in-flight and failed autosave preserve drafts, serialized writes and dismissal guards; reload confirms persistence.
- [ ] Reviewer/read-only users cannot edit or drag; allowed actions remain usable; revoked/outsider access renders unavailable with no data leak and private APIs still reject it.
- [ ] Filter multiselect counts/reset and original OR/AND behavior retained; calendar dates/grouping remain UTC where that is the existing contract, including month boundaries and mobile agenda.
- [ ] Pointer, touch and keyboard card/column moves work; nested controls are excluded; visible slot equals saved filtered/full index; same/cross/empty moves, cancellation, rollback, announcements and focus verified.
- [ ] Add-card is progressive with white input, deliberate focus, retained draft/cancel and validation behavior.
- [ ] Content shimmer has stable geometry and accessible status; full-document splash contains only centered original logo on white; reduced motion is static; no artificial wait; actual boundary/timing checked separately from an isolated harness.
- [ ] Repository-prescribed checks/build and targeted regressions reported accurately; failures not suppressed; no production/customer seeding, secrets or private evidence; no unrequested publication.

## Concise working sequence and handoff

**Inspect → classify references → trace behavior/shared ownership → agree scope and exceptions → refine shared components → test targeted flows → independently inspect screenshots/interactions → report.**

For a documentation-only request, stop at the authorized document work: do not run an implementation workflow merely because this skill describes one.

In the handoff, state the practical result and changed paths. Separate directly observed automated results, isolated-harness results, live visual/interaction observations and not-run checks. Name unresolved failures and constraints plainly. Do not turn earlier conversation reports into fresh verification claims or equate local success with deployment acceptance. Portable document creation is not system-skill installation.

## Grounding notes for maintainers

This skill remains portable: names, customer data, routes, package versions and framework choices from its host repository are not requirements for another project. The following relative links identify evidence re-read during consolidation, not a claim that every recommendation is already implemented:

- [Repository safeguards](../../../AGENTS.md), [development](../../development.md), [verification](../../testing.md) and [existing UI guidance](../../ui.md) establish shared-component ownership, isolated test data and separate visual/integration checks.
- [Component configuration](../../../components.json), [manifest](../../../package.json) and [Button variants](../../../components/ui/button.tsx) show a neutral, Lucide, source-owned shadcn setup; the native secondary variant is gray and the default button height is 36px.
- [Board callers](../../../app/(private)/board-client.tsx), [insertion helper](../../../lib/board-drag.ts), [card drawer](../../../app/(private)/card-detail.tsx) and [calendar](../../../app/(private)/board-calendar.tsx) ground whole-surface activation, canonical filtered insertion, serialized autosave/dismissal guards and UTC behavior.
- [Card API](../../../app/api/cards/[cardId]/route.ts), [move API](../../../app/api/cards/[cardId]/move/route.ts), [ordering service](../../../server/card-order.ts) and [reviewer access](../../../server/reviewer-access.ts) demonstrate why a UI refactor must preserve server-side ownership, persistence and retry contracts.
- [Loading components](../../../components/loading-states.tsx), [isolated browser harness](../../../scripts/test-board-ui.mjs), [card regressions](../../../scripts/test-card-experience.mjs) and [editorial regressions](../../../scripts/test-editorial-experience.mjs) ground the distinction between local component checks, keyboard readiness, real persistence and streamed not-found protection.

The approximately 90%-viewport drawer preference and the prohibition on treating scoped UI exceptions as global native-default replacements are user instructions, not assertions about the current application's implementation. This document's content was reviewed against the request and re-read evidence; no application checks or servers were run to create it.
