import { createHash } from "node:crypto";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth as firebaseAuth } from "firebase-admin/auth";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "./db";
import { session, user } from "./schema";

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
  const prefix = authConfiguration().tenantId + "/";
  if (!claim?.profile.emailVerified || !claim.profile.nativeIdentity?.startsWith(prefix)) return null;
  try {
    const native = await tenantAuth().getUser(claim.profile.nativeIdentity.slice(prefix.length));
    if (native.disabled || !native.emailVerified || native.email?.trim().toLowerCase() !== claim.profile.email.trim().toLowerCase()
      || claim.lease.createdAt.getTime() < Date.parse(native.tokensValidAfterTime ?? "")) return null;
    return { user: claim.profile, session: claim.lease };
  } catch (error) {
    if ((error as { code?: string }).code === "auth/user-not-found") return null;
    throw error;
  }
}

export function getAuth() { return { api: { getSession } }; }
