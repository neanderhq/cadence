# Cadence

A private content-planning board for marketing teams and creators.

**Product inspiration:** Trello-inspired boards and cards for content planning, with its own Cadence branding.

**Neander library:** Cadence · **Category:** Marketing

![Cadence with fictional sample data](.neander/thumbnail.png)

## What you can build

- Organize content in boards and lists with draggable cards.
- Track labels, due dates, checklists and comments.
- Search and filter cards, archive completed work and manage private boards.
- Start a named editorial workspace with a private starter board.
- Schedule cards in the calendar, reuse a brief and grant a signed-in reviewer access to one board.

## How this fits into Neander

This is the open-source app behind Neander’s **Cadence** starter. Neander
provisions its hosted PostgreSQL and managed authentication. Local tests use
disposable PostgreSQL and the official Firebase Auth emulator.

1. Choose **Use Template** in [Neander](https://neander.ai).
2. Neander creates a normal project from a registered version of this repository,
   with fresh Git history, and publishes a working app with sample data.
3. Open the live app and continue in the project. Prompt Neander to make changes
   in the codebase, just as you would in any other project.
4. Use **Publish** again when you want your changes reflected in the live app.

Your project starts from one version. Later changes to this repository or the
template library do not overwrite your project. Linked IDE projects use their
checkout; web projects use Neander’s managed project source.

## Run locally

Stack: Next.js, React, TypeScript, PostgreSQL, Drizzle, Neander managed Firebase
Auth, shadcn and dnd-kit.

Use **Node 24.22.3** and **pnpm 11.18.0**. Versions are listed in
`mise.toml`; if you use mise, run `mise install`. Install Docker for the local
PostgreSQL service.

### 1. Install the app

```sh
git clone https://github.com/neanderhq/cadence.git
cd cadence
pnpm install --frozen-lockfile
cp .env.example .env.local
```

### 2. Start local PostgreSQL

```sh
PGPORT=55434 docker compose -p cadence-dev -f compose.dev.yaml up -d --wait
```

The example database URL uses port `55434`. The Compose project name keeps
this app’s development data separate from other checkouts.

### 3. Configure the app

Edit `.env.local`. The database URL is already set for the local service above.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection used by this local app. |
| `CADENCE_APP_URL` | The exact browser origin, initially `http://127.0.0.1:3000`. |

Neander supplies the hosted database, app URL and Firebase tenant bindings.
Keep local fixture configuration out of Git.

Returning owners from the previous sign-in system can contact a maintainer to
recover their workspace. See the [historical account recovery procedure](docs/deployment-contract.md#historical-account-recovery).

### 4. Initialize and start

```sh
node --env-file=.env.local .neander/migrate.mjs
node --env-file=.env.local scripts/dev-auth-fixture.mjs
```

Open **http://127.0.0.1:3000**.

The development command starts a disposable Auth tenant. When it stops, its
credentials expire. Use fresh fictional identities in each development session.

Create a fictional account. The development terminal prints the path to the
local Auth emulator log. While the launcher is running, open that log and
follow the email verification link for the fictional address you just entered.
Return to Cadence and sign in to open your private sample board. Keep the
emulator log local because it contains account action links.

Name the workspace to organize it and the boards you create. A reviewer signs in
to get their reviewer ID. The board owner grants that ID access and shares the
board link with them.

### Try the content flow

Open **Marketing Content Calendar**, drag a card into another list, edit its title or checklist, and refresh to see the saved state.

## Sample data

A fictional Marketing Content Calendar with five lists, eight cards, labels, checklists and a comment.

All sample people, organizations and responses are fictional. Seed retries preserve
existing changes and ownership. Normal app restarts preserve your data.

## Development and checks

```sh
pnpm check
pnpm test
pnpm build
```

Public CI runs these app checks and a production build without Neander’s private
publishing tools or cloud credentials. Full template image/database verification
and library publication are run manually by Neander maintainers in private CI.
Merging a contribution does not automatically update the template library.

For an existing installation with an older Cadence revision serving requests,
start the upgraded revision with `CADENCE_COPY_RETRY_COMPATIBILITY=legacy`.
Both revisions can replay a copy committed during this transition. Retire
the older revision and confirm that any rollback target can read the current
copy retry format. Then clear the setting to start writing compact retry records.

With the current format enabled, run `node .neander/scrub-copy-retries.mjs` using
the same managed database connection as the app. This converts old records in
committed batches and can resume after interruption. Fresh installations write
compact retry records from their first request.

## Repository layout

| Path | Purpose |
| --- | --- |
| `app/` | Private board UI, login/signup and API routes. |
| `server/` | Board ownership, persistence and authentication. |
| `drizzle/` | Versioned PostgreSQL migrations. |
| `.neander/template.yaml` | Library metadata and install/check/test/seed commands. |
| `.neander/compose.yaml` | Normal Neander Publish recipe and runtime requirements. |
| `.neander/seed.mjs` | Fictional demo initializer. |
| `scripts/verify-template.mjs` | Maintainer verification of the built app image. |

## Maintaining the Neander template

The `.neander/template.yaml` manifest defines the library entry and verification
commands. `.neander/compose.yaml` defines the app’s normal Publish recipe,
including PostgreSQL, migrations and generated secrets. Keep these files in sync
when changing database, authentication or runtime requirements.

Neander’s private release workflow checks out an exact GitHub commit, verifies
the built app with a disposable database, and registers its image and metadata.
The application source stays in this repository.

## Contributing

Fork the repository, make a focused change, and run the checks above before
opening a pull request. Include the behavior you changed and how you verified it.
A maintainer decides when to publish a new version to Neander’s library.

Originally built by Ibrahim on Neander.

## License

[MIT](LICENSE). Third-party components retain their respective licenses and
existing attribution notices.

## Security

See [SECURITY.md](SECURITY.md) for private vulnerability reporting and the automated security checks.

## Contributing and checks

Use the pinned tools in `mise.toml`. Run `pnpm verify` for source validation;
see [development setup](docs/development.md) and [verification coverage](docs/testing.md)
for production-image tests and CI. Work through a feature branch and PR; preserve
the existing application, deployment recipe, fictional seeds and MIT license.
