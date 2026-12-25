import { getAuth, SessionValidationBusy } from "../../../server/auth";

export async function GET(request: Request) {
  try {
    const session = await getAuth().api.getSession({ headers: request.headers });
    return session
      ? Response.json({ id: session.user.id, name: session.user.name })
      : Response.json({ error: "Sign in required" }, { status: 401 });
  } catch (error) {
    if (error instanceof SessionValidationBusy) return error.toResponse();
    throw error;
  }
}
