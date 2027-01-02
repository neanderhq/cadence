import { eq } from "drizzle-orm";
import type { ReactNode } from "react";
import { getDb } from "../../../server/db";
import { workspaces } from "../../../server/schema";
import { requireSession } from "../require-session";
import { SettingsFrame } from "./settings-frame";

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const { user } = await requireSession();
  const [workspace] = await getDb().select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.ownerId, user.id));
  return <SettingsFrame workspaceName={workspace?.name} userId={user.id} userName={user.name} userEmail={user.email}>{children}</SettingsFrame>;
}
