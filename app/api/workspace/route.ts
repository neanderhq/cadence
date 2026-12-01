import { handleApi, readJson, requiredText } from "../../../server/api";
import { getDb } from "../../../server/db";
import { workspaces } from "../../../server/schema";

export function PUT(request: Request) {
  return handleApi(request, async (ownerId) => {
    const name = requiredText(await readJson(request), "name", "Workspace name", 120);
    const [workspace] = await getDb().insert(workspaces).values({ ownerId, name })
      .onConflictDoUpdate({ target: workspaces.ownerId, set: { name } }).returning({ name: workspaces.name });
    return Response.json(workspace);
  });
}
