import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ApiError, isAllowedOrigin, readJson } from "../../../../server/api";
import { authConfiguration, sessionCookie, sessionCookieName, sessionId, tenantAuth } from "../../../../server/auth";
import { getDb } from "../../../../server/db";
import { session, user } from "../../../../server/schema";
import { initializeSampleBoard } from "../../../../server/workspace";

const sessionSeconds = 5 * 24 * 60 * 60;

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

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) return Response.json({ error: "Request origin rejected." }, { status: 403 });
  try {
    const input = await readJson(request);
    if (typeof input.idToken !== "string" || input.idToken.length > 20000) throw new ApiError(400, "Sign in again.");
    const native = await tenantAuth().verifyIdToken(input.idToken, true);
    if (!native.email || Date.now() / 1000 - native.auth_time > 300) throw new ApiError(401, "Sign in again.");
    const email = native.email.trim().toLowerCase();
    const name = (typeof input.name === "string" ? input.name.trim() : "") || email.split("@")[0];
    if (name.length > 120) throw new ApiError(400, "Name must be 120 characters or fewer.");
    const nativeIdentity = authConfiguration().tenantId + "/" + native.uid;
    const cookie = randomBytes(32).toString("base64url");
    const token = sessionId(cookie);
    const profile = await getDb().transaction(async (transaction) => {
      await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${email}, 4))`);
      const [linked] = await transaction.select().from(user).where(eq(user.nativeIdentity, nativeIdentity));
      let actor = linked;
      if (!actor) {
        const existing = await transaction.select().from(user).where(sql`lower(${user.email}) = ${email}`).limit(2);
        if (existing.length > 1 || existing[0]?.nativeIdentity) {
          throw new ApiError(409, "This email is already associated with another Cadence identity.");
        }
        if (existing[0]) {
          if (!native.email_verified) throw new ApiError(428, "Verify this email before reconnecting the existing Cadence workspace.");
          [actor] = await transaction.update(user).set({ nativeIdentity, emailVerified: true })
            .where(and(eq(user.id, existing[0].id), isNull(user.nativeIdentity))).returning();
        } else {
          [actor] = await transaction.insert(user).values({
            id: randomUUID(), email, name, nativeIdentity, emailVerified: Boolean(native.email_verified),
          }).returning();
          await initializeSampleBoard(actor.id, transaction);
        }
      }
      if (!actor) throw new ApiError(409, "Sign in again to reconnect the workspace.");
      await transaction.insert(session).values({
        id: token, token, userId: actor.id, createdAt: new Date(native.auth_time * 1000),
        expiresAt: new Date(Date.now() + sessionSeconds * 1000), updatedAt: new Date(),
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
  }
}

export async function DELETE(request: Request) {
  if (!isAllowedOrigin(request)) return Response.json({ error: "Request origin rejected." }, { status: 403 });
  const cookie = sessionCookie(request.headers);
  if (cookie) await getDb().delete(session).where(eq(session.id, sessionId(cookie)));
  return responseCookie(NextResponse.json({ ok: true }), "", 0);
}
