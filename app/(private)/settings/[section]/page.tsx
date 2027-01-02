import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "../../../../server/db";
import { workspaces } from "../../../../server/schema";
import { SettingRow, SettingRows } from "../../../house/setting-row";
import { requireSession } from "../../require-session";
import { settingsHref, settingsSection } from "../sections";
import { ThemeSetting } from "../theme-setting";
import { WorkspaceName } from "../workspace-name";

export default async function SettingsSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { user } = await requireSession();
  const { section } = await params;
  const { id } = settingsSection(section);
  if (id !== section) redirect(settingsHref(id));
  if (id === "appearance") return <SettingRows><ThemeSetting /></SettingRows>;
  if (id === "general") {
    const [workspace] = await getDb().select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.ownerId, user.id));
    return <SettingRows><WorkspaceName name={workspace?.name ?? ""} /></SettingRows>;
  }
  return <SettingRows>
    <SettingRow id="name" label="Name">{user.name}</SettingRow>
    <SettingRow id="email" label="Email" help="You sign in with this address, so it can’t be changed here. Board owners use it to add you as a reviewer.">{user.email}</SettingRow>
  </SettingRows>;
}
