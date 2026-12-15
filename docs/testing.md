# Verification

Run `pnpm verify` after [development setup](development.md). This preserves the
existing app tests and build, and adds the common repository policy check.
TypeScript is the existing static gate; this migration does not introduce a new lint ruleset.

## CI gates

- **policy** checks repository identity/files, runtime pins, immutable action pins,
  read-only permissions and the production verification entry point.
- **app** runs the source checks and existing app-specific assertions.
- **Runtime security** (the `production` job) builds the real Docker image,
  scans it with checksum-verified Trivy, initializes a disposable PostgreSQL
  service and runs `pnpm test:production`. The alias preserves `test:template`.
- **Dependency audit**, **Dependency review** and GitHub CodeQL remain required.
  Runtime and dependency scans also run daily. Existing additional deployment
  checks remain in their separate workflow where present.

## Production smoke coverage

The built image first runs against an empty migrated database with an official
Firebase Auth tenant emulator. It checks workspace setup by keyboard, a board
and first brief, a screened 375px reviewer view, comments across reload, grant
revocation and disabled identity. It verifies a historical email through the
emulator's out-of-band action, checks that sign-in is denied with no session,
UID binding or board access, then approves the fixture binding and checks
access to the original board.

The seeded run approves the fictional profile's emulator UID before login and
checks access to the original seeded board. It also covers pointer drag,
edit/move, signup isolation, seed retries, retained edits and deletions, and
restart persistence. It checks card
validation and focus, keyboard navigation across edits, focus return from the
editor, and expanded filters at a measured 375px.

CI supplies only fictional credentials and an isolated local PostgreSQL service.
`DATABASE_URL` and `NEANDER_TEMPLATE_TEST_DATABASE_URL` must identify the same
explicitly disposable database. Build the image and apply the existing recipe's
migration/seed commands before invoking the smoke suite. `.github/workflows/check.yml`
is the executable setup reference; test credentials there are CI fixtures.
The suite starts and stops its own local app container and creates and drops an
additional isolated empty database on the same disposable PostgreSQL service.
Never copy these commands onto an existing customer database.

Passing this CI establishes the assertions in the existing suites, not complete
product acceptance, physical-device/mobile coverage, managed Neon/Cloud Run
deployment, real email delivery or the desktop Neander Publish path. Keep the
README's product-specific limitations. Add regression tests for behavior changes;
do not replace real app checks with boilerplate-only assertions.

Keyboard checks wait for streamed card content to become visible and confirm
focus before activating it with Enter. Once a loading boundary starts streaming,
Next.js can return HTTP 200 for a not-found page; revoked-access checks require
the not-found screen, a noindex tag and no board content, while private API
requests must still return 404.
