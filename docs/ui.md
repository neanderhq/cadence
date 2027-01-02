# Shared interface patterns

Cadence uses Neander's shadcn foundation 1.0.0 for Next.js, with its base
stylesheet, tokens, font and shared controls. Cadence's board and card editor
extend those controls using the app's existing visual language.
`components.json` records New York, neutral, CSS variables and Lucide. The
source-owned primitives in `components/ui/` follow the official `new-york-v4`
registry; imports use the individual installed Radix packages. Preserve the
Cadence name and the supplied transparent pastel seal through `CadenceLogo`.
The logo artwork is the only gradient accent. Do not reintroduce green branding,
tinted neutrals, decorative interface gradients, lifted cards or custom control
shadows.

## Foundation and composition

`app/style.css` imports Tailwind's base/preflight, theme and utilities, plus
`tw-animate-css`, and holds only what boards, lists, cards and the month need.
The page frame, headings, panels, fields, drawers, badges and motion come from
the shared files in `app/house/`, which `app/layout.tsx` imports after it. Copy
those files unchanged; a real local difference goes into `house/bridge.css`
with its reason. Root tokens
also apply to portalled surfaces. `--muted` is a surface; secondary text uses
`--muted-foreground`. Use Inter, neutral surfaces and
focus rings, standard radii and restrained registry shadows. Avoid global form
or button overrides and page-specific substitutes for component variants.
Reduced motion disables animation and transitions without hiding status text.

Every loading boundary and the card drawer show the shared logo loader
(`AppLoading`, `ContentLoading`) without skeletons. Keep loading announcements
visually hidden and the logo out of the accessibility tree. Reduced motion leaves
it static. Do not add artificial delays or loaders over existing editable
controls; saving, granting access and other busy actions retain their status.

Use `Button` variants and sizes, `Input`, `Textarea`, `Label`, `Badge` and `Card`.
Default buttons and inputs are 36px high; small buttons are 32px. Do not impose
a global 40px minimum or restyle shared controls through legacy class names.
Allow contextual layout sizing for full-card surfaces and inline text editors.
Keep visible action labels or accessible names on Lucide icons.

Use Radix-backed `Select`, `Checkbox`, `Progress`, `Collapsible`, `Tabs`,
`Dialog`, `AlertDialog`, `DropdownMenu` and `Popover` rather than native-styled
lookalikes. `SelectField` composes Select's trigger, value and portalled content;
callers supply named items and state. The due-date filter's `any` item maps to
the existing empty filter value, not a new stored enum. Keep progress values
forwarded to the accessible root. Date and color inputs retain native pickers.

Domain CSS owns board/calendar grids, scrolling, wrapping and responsive layout,
not alternate colors, shadows or control defaults. The private layout owns
authentication, not a second shell. Board columns have independently scrollable
card stacks and a separate add-card action that reveals a white title field,
Save card and Cancel. Cancelling retains the draft. On short screens the page can grow;
never reinstate a viewport-height clip. Board/calendar Tabs connect their
triggers to the visible panel; archive retains its existing separate action.
Calendar grouping remains UTC and narrow screens retain the agenda.

## Workflows and safeguards

The card drawer uses one Dialog focus trap and the actual card title. It opens
read-first as a floating window at the right (the full screen on phones), with the
text at the left and the details beside it; title and description become
editors only after clicking or keyboard activation. Every
dismissal calls `requestClose`, flushes the serialized title/description queue,
and refuses dismissal for invalid titles or failed saves. Do not add an
unconditional DialogClose or cosmetic Save button. `SaveStatus` distinguishes
blue unsaved information from saving, saved and error states. Callers restore
focus to the originating card or a surviving heading. Reviewer permissions,
brief-copy retry IDs and optimistic rollback remain domain responsibilities.

Cards and columns share a typed dnd-kit context. Cards open from their whole
surface, except interactive controls; drag completion and cancellation must not
open the drawer. Noninteractive column surfaces reorder lists. Mouse, delayed
touch and keyboard sensors coexist with the explicit Move controls. Hover slots
and persisted moves use the same canonical insertion calculation, including
filtered cards, and never persist during hover. Cancellation changes no order;
failed moves roll back optimistically displayed changes.

Use `ConfirmDelete` for destructive confirmations. Await the domain operation
before closing, retain errors inside the dialog and restore focus. The
dialog itself takes the focus, so no button looks chosen. Use the
standard destructive variant, not an `!important` text-color override. Reviewer
access uses Popover and list actions use DropdownMenu. Do not add competing
document-level Escape/focus handlers. Preserve busy, disabled, read-only,
validation and error states when composing shared controls.

Settings has one address per section, listed in `settings/sections.ts`. Do not
invent uploads, PDF previews or activity tabs: nothing in Cadence stores them.

## Checks

Run `pnpm verify` and the isolated production suite according to
`docs/testing.md`. UI unit tests assert neutral tokens, standard variants,
semantic control state and distinct save feedback. Production regressions cover
editor keyboard/focus behavior, invalid-title and failed-autosave dismissal,
menus/confirmation cancellation, Select keyboard/touch operation and
mobile/short-screen card/form separation. Source assertions are not rendered
UI or interaction verification. Review the managed preview independently at
desktop, mobile and short sizes, including portals and reduced motion. Never
run data-writing checks against an existing workspace database.

`node scripts/test-board-ui.mjs` runs the real React board and shared CSS in
headless Chromium with fictional, fully intercepted API responses. It uses the
existing tsx bundler, Tailwind and Playwright installations; it needs no database
or preview server. These focused interaction checks complement, not replace,
production persistence tests or the independent managed-preview review.
