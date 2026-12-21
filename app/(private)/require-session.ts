import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth, sessionCookie, SessionValidationBusy } from "../../server/auth";
import { boardReturn } from "../../lib/board-return";

export async function requireSession(destination?: string) {
  const requestHeaders = await headers();
  try {
    const session = await getAuth().api.getSession({ headers: requestHeaders });
    if (session) return session;
  } catch (error) {
    if (error instanceof SessionValidationBusy) return null;
    throw error;
  }
  const query = new URLSearchParams();
  if (sessionCookie(requestHeaders)) query.set("expired", "1");
  const target = boardReturn(destination ?? null);
  if (target !== "/") query.set("returnTo", target);
  redirect(query.size ? "/login?" + query : "/login");
}
