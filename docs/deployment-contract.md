# Deployment contract

The starter owns a complete `.neander/compose.yaml`, Dockerfile, literal-secret entrypoint and public `/api/health` route. Keep them current as features are added. Publish statically validates this recipe and sends valid source to Cloud Run Compose without a separate recipe sandbox build. The production build, application probes and public URL verification still run. A recipe-attributable failure may trigger one bounded repair; application errors and provider outages are not repaired by repeatedly rewriting deployment files.

## Adding persistence or auth

Use the block's complete `.neander/compose.yaml.example` as the maintained declaration. Merge it rather than inventing environment metadata or replacing application-specific settings. Install the block's dependencies, lockfile changes, runtime files and migrations together. Production builds must work without database credentials. Migrations run explicitly before rollout, never during image build or application startup. A private application must protect each data API and scope records by the authenticated user.

Each environment requirement includes an explicit provider: `Neon` for provisioned `DATABASE_URL`, `Neander` with `binding: public_origin` for a provisioned application origin, and `null` for user or generated values. Generated secrets use `generator: opaque-random`. Keep runtime variables server-side; do not embed secrets in frontend bundles or Docker build arguments. Preserve the literal-secret entrypoint; never source/eval its input.

## Database ownership and connectivity

Application database code consumes the injected PostgreSQL `DATABASE_URL` and honors its TLS settings. The Publish declaration selects the managed Neon provider. Do not infer the deployment environment from `NODE_ENV`, a hostname suffix, or whether the database uses a loopback address: local Docker validation and managed production have different endpoints. Do not replace provider-issued TLS settings with `sslmode=disable` or disable certificate verification.

The shipped database blocks work with local PostgreSQL for development/validation and separately provisioned Neon for production. Keep local URLs in ignored `.env.local`; never copy local credentials into deployment settings. An application with additional restrictions requiring Neon-only/TLS connections in every nonlocal environment needs a compatible validation database; do not silently remove those restrictions or invent a bypass flag to pass validation.

## Historical account recovery

Only a maintainer authorized to administer both the deployment's PostgreSQL
database and its managed Auth tenant can approve a historical binding. Deploy
the guarded managed exchange before making associations.

1. Identify the historical profile by its local user ID in trusted migration
   records. Verify that the requester controlled that specific profile before
   migration. For example, use a trusted export that maps the local user ID
   to an original identity whose control the requester can still prove, or a
   pre-migration ownership record and a previously authenticated support channel.
   If independent proof is unavailable, leave the profile unbound.
2. Through the authorized tenant administration process, establish a managed
   credential that the verified owner controls exclusively. Confirm control
   with a fresh tenant sign-in verified by the provider. In the deployment's
   configured project and tenant, look up the exact UID and confirm that the
   account is enabled and its verified normalized email matches the historical
   profile. Email verification by itself cannot authorize recovery. Treat a
   pre-existing managed account for the address as unapproved until its ownership
   and credential control are established. Stop if control is uncertain or the
   address cannot be safely used.
3. Record the approval for the exact local user ID and tenant UID in the
   restricted maintenance record. In a single database transaction, acquire
   the managed exchange's transaction advisory locks in order. Hash the full
   identity value with `hashtextextended` and seed 5, then hash the trimmed,
   lowercased email with seed 4. Match the historical row by local
   ID, expected email and a null `native_identity`. Require a single profile
   for that normalized email and an unused tenant UID. Set `native_identity`
   to the configured tenant ID, a slash and the verified UID. Clear local
   `email_verified`, update `updated_at` and delete any local sessions for
   that user ID in the same transaction. Commit only if exactly one profile was
   updated. Roll back on ambiguity, a uniqueness conflict or a changed binding.
   Preserve the user ID and board ownership.
4. Have the owner sign in through the normal managed flow. It rechecks tenant
   verification and issues the session for the original local profile. Have
   the owner confirm access to their existing board. Record the outcome with
   the approval and keep credentials and session material out of the record.

## Before handing the app back

- Keep `root_probe` on a public, unauthenticated route. Auth examples use `/api/health` so protecting `/` does not break readiness.
- Run the production build with no application credentials, and check the declared HTTP routes.
- Verify database CRUD and login independently when installed; creating a schema is not proof that an owner can sign in.
- Commit recipe, migration and lockfile changes with the implementation. Do not rewrite valid recipes merely because Publish can repair them.
- Keep local Docker commands scoped with an explicit unique `-p` and explicit `-f`; preserve existing volumes.

Run `python3 scripts/test_deployment_contract.py` (test dependency: PyYAML 6.0.3). This checks the starter examples for common declaration drift. Neander's publisher remains the authoritative validator; these checks do not prove managed connectivity or a successful deployment.
