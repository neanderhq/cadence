import { eq } from "drizzle-orm";
import { getDb } from "../../../server/db";
import { workspaces } from "../../../server/schema";
import { requireSession } from "../require-session";
import { SettingsClient } from "./settings-client";

export default async function SettingsPage() {
  const { user } = await requireSession();
  const [workspace] = await getDb().select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.ownerId, user.id));
  return <SettingsClient workspaceName={workspace?.name} userName={user.name} userEmail={user.email} reviewerId={user.id} />;
}
