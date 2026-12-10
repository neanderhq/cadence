import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, like, lte, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ApiError, isAllowedOrigin, readJson } from "../../../../server/api";
import { authConfiguration, sessionCookie, sessionCookieName, sessionId, tenantAuth } from "../../../../server/auth";
import { getDb } from "../../../../server/db";
import { session, user, verification } from "../../../../server/schema";
import { initializeSampleBoard } from "../../../../server/workspace";

const sessionSeconds = 5 * 24 * 60 * 60;
const exchangeWindowMs = 5 * 60 * 1000;
const maxActiveLeases = 5;
const maxIssuances = 8;
const issuancePrefix = "cadence-session:";
const maxPendingVerifications = 8;
const maxPendingIssuances = 4;
const pendingVerifications = new Map<string, string>();
const pendingIssuances = new Map<string, string>();

function signInBusy() {
  return new ApiError(429, "Too many sign-in requests. Try again shortly.");
}

async function requireActiveIdentity(
  auth: ReturnType<typeof tenantAuth>, nativeIdentity: string, uid: string, exchangeId: string, authenticatedAt: Date,
  email: string,
) {
  if (pendingVerifications.get(nativeIdentity) === exchangeId) throw new ApiError(409, "Sign in again.");
  if (pendingVerifications.has(nativeIdentity) || pendingVerifications.size >= maxPendingVerifications) throw signInBusy();
  pendingVerifications.set(nativeIdentity, exchangeId);
  try {
    // Firebase's revocation check compares auth_time with the tenant user's current validity boundary.
    const current = await auth.getUser(uid);
    if (current.disabled || current.email?.trim().toLowerCase() !== email ||
      (current.tokensValidAfterTime && Date.parse(current.tokensValidAfterTime) > authenticatedAt.getTime())) {
      throw new ApiError(401, "Sign in again.");
    }
    if (!current.emailVerified) {
      throw new ApiError(428, "Verify your email before signing in to Cadence.");
    }
    return current;
  } finally {
    pendingVerifications.delete(nativeIdentity);
  }
}

function ensureIssuanceAvailable(nativeIdentity: string, exchangeId: string) {
  if (pendingIssuances.get(nativeIdentity) === exchangeId) throw new ApiError(409, "Sign in again.");
  if (pendingIssuances.has(nativeIdentity) || pendingIssuances.size >= maxPendingIssuances) throw signInBusy();
}

function jwtSignedContent(token: string) {
  const [header, payload, signature, ...extra] = token.split(".");
  const canonical = (segment: string) => Buffer.from(segment, "base64url").toString("base64url") === segment;
  if (!header || !payload || signature === undefined || extra.length ||
      ![header, payload, signature].every(canonical)) return undefined;
  return `${header}.${payload}`;
}

function responseCookie(response: NextResponse, value: string, maxAge: number) {
  const secure = new URL(process.env.CADENCE_APP_URL!).protocol === "https:";
  response.cookies.set(sessionCookieName(), value, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge });
  return response;
}

export function GET() {
  try {
    return Response.json(authConfiguration(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Managed sign-in is being prepared. Try again shortly." }, { status: 503 });
  }
}

async function providerReleasedEmail(auth: ReturnType<typeof tenantAuth>, tenantId: string, binding: string, email: string) {
  const prefix = tenantId + "/";
  if (!binding.startsWith(prefix)) return false;
  try {
    const previous = await auth.getUser(binding.slice(prefix.length));
    return Boolean(previous.email && previous.email.trim().toLowerCase() !== email);
  } catch (error) {
    if ((error as { code?: string }).code === "auth/user-not-found") return true;
    throw error;
  }
}

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) return Response.json({ error: "Request origin rejected." }, { status: 403 });
  let issuingIdentity: string | undefined;
  try {
    const input = await readJson(request);
    const idToken = input.idToken;
    if (typeof idToken !== "string" || idToken.length > 20000) throw new ApiError(400, "Sign in again.");
    const signedContent = jwtSignedContent(idToken);
    if (!signedContent) throw new ApiError(400, "Sign in again.");
    const auth = tenantAuth();
    const native = await auth.verifyIdToken(idToken);
    const authenticatedAt = new Date(native.auth_time * 1000);
    const age = Date.now() - authenticatedAt.getTime();
    if (!native.email || !Number.isFinite(age) || age >= exchangeWindowMs) throw new ApiError(401, "Sign in again.");
    const email = native.email.trim().toLowerCase();
    if (!email.includes("@")) throw new ApiError(401, "Sign in again.");
    if (native.email_verified !== true) throw new ApiError(428, "Verify your email before signing in to Cadence.");
    const requestedName = typeof input.name === "string" ? input.name.trim() : "";
    const { tenantId } = authConfiguration();
    const nativeIdentity = tenantId + "/" + native.uid;
    const issuanceKey = issuancePrefix + nativeIdentity;
    const exchangeId = issuancePrefix + sessionId(signedContent);
    const liveIdentity = () => requireActiveIdentity(auth, nativeIdentity, native.uid, exchangeId, authenticatedAt,
      email);
    ensureIssuanceAvailable(nativeIdentity, exchangeId);
    await liveIdentity();
    ensureIssuanceAvailable(nativeIdentity, exchangeId);
    pendingIssuances.set(nativeIdentity, exchangeId);
    issuingIdentity = nativeIdentity;
    const cookie = randomBytes(32).toString("base64url");
    const token = sessionId(cookie);
    const profile = await getDb().transaction(async (transaction) => {
      const identityLock = await transaction.execute<{ locked: boolean }>(sql`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${nativeIdentity}, 5)) AS locked
      `);
      if (!identityLock.rows[0]?.locked) throw signInBusy();
      const emailLock = await transaction.execute<{ locked: boolean }>(sql`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${email}, 4)) AS locked
      `);
      if (!emailLock.rows[0]?.locked) throw signInBusy();
      // Recheck inside both locks before binding the identity or retiring its sessions.
      const current = await liveIdentity();
      const displayName = current.displayName?.trim();
      const name = requestedName || (displayName && displayName.length <= 120 ? displayName : email.split("@")[0]);
      if (name.length > 120) throw new ApiError(400, "Name must be 120 characters or fewer.");
      const now = new Date(Date.now());
      if (now.getTime() - authenticatedAt.getTime() >= exchangeWindowMs) throw new ApiError(401, "Sign in again.");
      // Issuance records outlive sign-out, so revoking a lease cannot restore its exchange budget.
      const recent = await transaction.select({ id: verification.id }).from(verification)
        .where(and(eq(verification.identifier, issuanceKey), gt(verification.expiresAt, now))).limit(maxIssuances);
      if (recent.some(row => row.id === exchangeId)) throw new ApiError(409, "Sign in again.");
      if (recent.length >= maxIssuances) throw new ApiError(429, "Too many sign-ins. Try again shortly.");
      await transaction.insert(verification).values({
        id: exchangeId, identifier: issuanceKey, value: "session-issued",
        expiresAt: new Date(Math.max(now.getTime(), authenticatedAt.getTime()) + exchangeWindowMs),
      });
      const [linked] = await transaction.select().from(user).where(eq(user.nativeIdentity, nativeIdentity));
      const emailChanged = linked && linked.email.trim().toLowerCase() !== email;
      let actor = linked?.emailVerified && !emailChanged ? linked : undefined;
      if (!actor) {
        const [existing, duplicate] = await transaction.select().from(user).where(sql`lower(btrim(${user.email})) = ${email}`).limit(2);
        const claimedByAnother = existing && existing.id !== linked?.id;
        const priorBinding = claimedByAnother ? existing.nativeIdentity : null;
        const canRetire = priorBinding && (!existing.emailVerified || await providerReleasedEmail(auth, tenantId, priorBinding, email));
        if (duplicate || (claimedByAnother && !canRetire && (linked || priorBinding))) {
          throw new ApiError(409, "This email is already associated with another Cadence identity.");
        }
        if (canRetire) {
          // Release the address while preserving the original native identity and workspace.
          const [released] = await transaction.update(user).set({ email: `retired:${randomUUID()}`, emailVerified: false })
            .where(and(eq(user.id, existing.id), eq(user.nativeIdentity, priorBinding),
              eq(user.emailVerified, existing.emailVerified), sql`lower(btrim(${user.email})) = ${email}`))
            .returning({ id: user.id });
          if (!released) throw new ApiError(409, "This email is already associated with another Cadence identity.");
          await transaction.delete(session).where(eq(session.userId, released.id));
        }
        if (linked) {
          [actor] = await transaction.update(user).set({ ...(emailChanged ? { email } : {}), emailVerified: true })
            .where(eq(user.id, linked.id)).returning();
          await transaction.delete(session).where(eq(session.userId, linked.id));
        } else if (existing && !existing.nativeIdentity) {
          [actor] = await transaction.update(user).set({ nativeIdentity, emailVerified: true })
            .where(and(eq(user.id, existing.id), isNull(user.nativeIdentity))).returning();
        } else {
          [actor] = await transaction.insert(user).values({
            id: randomUUID(), email, name, nativeIdentity, emailVerified: true,
          }).returning();
          await initializeSampleBoard(actor.id, transaction);
        }
      }
      if (!actor) throw new ApiError(409, "Sign in again to reconnect the workspace.");
      // Keep the newest existing leases and leave room for the new sign-in.
      await transaction.delete(session).where(inArray(session.id, transaction.select({ id: session.id }).from(session)
        .where(and(eq(session.userId, actor.id), gt(session.expiresAt, now)))
        .orderBy(desc(session.updatedAt), desc(session.id)).offset(maxActiveLeases - 1)));
      await transaction.delete(session).where(inArray(session.id, transaction.select({ id: session.id }).from(session)
        .where(lte(session.expiresAt, now)).limit(32).for("update", { skipLocked: true })));
      await transaction.delete(verification).where(inArray(verification.id, transaction.select({ id: verification.id }).from(verification)
        .where(and(like(verification.identifier, issuancePrefix + "%"), lte(verification.expiresAt, now)))
        .limit(32).for("update", { skipLocked: true })));
      await transaction.insert(session).values({
        id: token, token, userId: actor.id, createdAt: authenticatedAt,
        expiresAt: new Date(now.getTime() + sessionSeconds * 1000), updatedAt: now,
      });
      return actor;
    });
    return responseCookie(NextResponse.json({ user: { id: profile.id, name: profile.name } }), cookie, sessionSeconds);
  } catch (error) {
    if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status });
    const code = (error as { code?: string }).code ?? "unavailable";
    const invalid = ["auth/argument-error", "auth/invalid-id-token", "auth/id-token-expired", "auth/id-token-revoked", "auth/user-disabled", "auth/tenant-id-mismatch", "auth/user-not-found"].includes(code);
    console.error("Managed sign-in failed", { code });
    return Response.json({ error: invalid ? "Sign in again." : "Managed sign-in is temporarily unavailable. Try again shortly." }, { status: invalid ? 401 : 503 });
  } finally {
    if (issuingIdentity !== undefined) pendingIssuances.delete(issuingIdentity);
  }
}

export async function DELETE(request: Request) {
  if (!isAllowedOrigin(request)) return Response.json({ error: "Request origin rejected." }, { status: 403 });
  const cookie = sessionCookie(request.headers);
  if (cookie) await getDb().delete(session).where(eq(session.id, sessionId(cookie)));
  return responseCookie(NextResponse.json({ ok: true }), "", 0);
}
