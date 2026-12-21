import { createHash } from "node:crypto";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth as firebaseAuth } from "firebase-admin/auth";
import { and, eq, gt, sql } from "drizzle-orm";
import { getDb } from "./db";
import { session, user } from "./schema";

const liveLookupWindowSeconds = 5;
const maxAccountLookups = 32;
const maxTenantLookups = 160;
const maxPendingLookups = 8;

type NativeUser = Awaited<ReturnType<ReturnType<typeof tenantAuth>["getUser"]>>;
const processState = globalThis as typeof globalThis & {
  cadencePendingSessionLookups?: Map<string, Promise<NativeUser>>;
};
const pendingLookups = processState.cadencePendingSessionLookups ??= new Map();

export class SessionValidationBusy extends Error {
  constructor() {
    super("Session validation is busy. Try again shortly.");
  }

  toResponse() {
    return Response.json({ error: this.message }, {
      status: 429,
      headers: { "Retry-After": String(liveLookupWindowSeconds), "Cache-Control": "no-store" },
    });
  }
}

async function reserveLiveLookup(tenantId: string, uid: string) {
  const budgetId = "cadence-live-validation:" + tenantId;
  const accountKey = "uid:" + uid;
  // One atomic update shares both budgets across instances. The fixed-size window
  // bounds the document and the provider call starts after the transaction ends.
  const now = sql`(statement_timestamp() AT TIME ZONE 'UTC')`;
  const expired = sql`budget.expires_at <= ${now}`;
  const total = sql`(budget.value::jsonb ->> 'total')::int`;
  const account = sql`COALESCE((budget.value::jsonb ->> ${accountKey}::text)::int, 0)`;
  const result = await getDb().execute(sql`
    INSERT INTO "verification" AS budget (id, identifier, value, expires_at)
    VALUES (${budgetId}, ${budgetId}, jsonb_build_object('total', 1, ${accountKey}::text, 1)::text,
      ${now} + ${liveLookupWindowSeconds} * interval '1 second')
    ON CONFLICT (id) DO UPDATE SET
      value = CASE WHEN ${expired} THEN excluded.value ELSE
        (budget.value::jsonb || jsonb_build_object('total', ${total} + 1, ${accountKey}::text, ${account} + 1))::text END,
      expires_at = CASE WHEN ${expired} THEN excluded.expires_at ELSE budget.expires_at END
    WHERE ${expired} OR (${total} < ${maxTenantLookups} AND ${account} < ${maxAccountLookups})
    RETURNING id
  `);
  if (!result.rows.length) throw new SessionValidationBusy();
}

async function lookupLiveIdentity(tenantId: string, identity: string) {
  const existing = pendingLookups.get(identity);
  if (existing) return existing;
  if (pendingLookups.size >= maxPendingLookups) throw new SessionValidationBusy();

  const uid = identity.slice(tenantId.length + 1);
  const lookup = reserveLiveLookup(tenantId, uid)
    .then(() => tenantAuth().getUser(uid))
    .finally(() => pendingLookups.delete(identity));
  pendingLookups.set(identity, lookup);
  return lookup;
}

export function authConfiguration() {
  const { NEANDER_AUTH_API_KEY: apiKey, NEANDER_AUTH_DOMAIN: authDomain,
    NEANDER_AUTH_PROJECT_ID: projectId, NEANDER_AUTH_TENANT_ID: tenantId } = process.env;
  if (!apiKey || !authDomain || !projectId || !tenantId) throw new Error("Managed sign-in is unavailable.");
  let emulatorUrl: string | undefined;
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    const origin = new URL(process.env.CADENCE_APP_URL ?? "");
    const emulator = new URL(process.env.CADENCE_TEST_AUTH_EMULATOR_URL ?? "");
    const loopback = (url: URL) => url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
    if (!loopback(origin) || !loopback(emulator)) throw new Error("Auth emulator requires loopback fixtures.");
    emulatorUrl = emulator.origin;
  }
  return { apiKey, authDomain, projectId, tenantId, emulatorUrl };
}

export function tenantAuth() {
  const { projectId, tenantId } = authConfiguration();
  const app = getApps().find(app => app.name === "cadence") ?? initializeApp({
    projectId, credential: applicationDefault(),
  }, "cadence");
  return firebaseAuth(app).tenantManager().authForTenant(tenantId);
}

export function sessionCookieName() {
  return "cadence." + authConfiguration().tenantId + ".session";
}

export function sessionCookie(headers: Headers) {
  if (!process.env.NEANDER_AUTH_TENANT_ID) return undefined;
  const prefix = sessionCookieName() + "=";
  return headers.get("cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length);
}

export function sessionId(cookie: string) {
  return createHash("sha256").update(cookie).digest("hex");
}

async function getSession({ headers }: { headers: Headers }) {
  if (!headers.get("cookie")) return null;
  const cookie = sessionCookie(headers);
  if (!cookie) return null;
  const [claim] = await getDb().select({ profile: user, lease: session }).from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(eq(session.id, sessionId(cookie)), gt(session.expiresAt, new Date()))).limit(1);
  const { tenantId } = authConfiguration();
  const identity = claim?.profile.nativeIdentity;
  if (!claim?.profile.emailVerified || !identity?.startsWith(tenantId + "/")) return null;
  try {
    const native = await lookupLiveIdentity(tenantId, identity);
    if (native.disabled || !native.emailVerified || native.email?.trim().toLowerCase() !== claim.profile.email.trim().toLowerCase()
      || claim.lease.createdAt.getTime() < Date.parse(native.tokensValidAfterTime ?? "")) return null;
    return { user: claim.profile, session: claim.lease };
  } catch (error) {
    if ((error as { code?: string }).code === "auth/user-not-found") return null;
    throw error;
  }
}

export function getAuth() { return { api: { getSession } }; }
