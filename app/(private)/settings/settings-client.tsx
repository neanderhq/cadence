"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { InlineText } from "../../house/inline-text";
import { PageHeader } from "../../house/page-header";
import { SettingRow, SettingRows } from "../../house/setting-row";
import { CalendarShell } from "../../sign-out-button";
import { apiRequest } from "../client-api";

export function SettingsClient({ workspaceName, userName, userEmail }: { workspaceName?: string; userName: string; userEmail: string }) {
  const [workspace, setWorkspace] = useState(workspaceName);
  const router = useRouter();
  return <CalendarShell page="Settings" workspaceName={workspace} userName={userName} userEmail={userEmail}>
    <div className="settings-page">
      <PageHeader title="Settings" />
      <SettingRows>
        <InlineText id="workspace-name" label="Workspace name" help="Shown at the top of the side panel." value={workspace ?? ""} maxLength={120} autoComplete="organization"
          onSave={async name => {
            const saved = await apiRequest<{ name: string }>("/api/workspace", { method: "PUT", body: JSON.stringify({ name }) });
            setWorkspace(saved.name);
            router.refresh();
          }} />
        <SettingRow id="name" label="Name">{userName}</SettingRow>
        <SettingRow id="email" label="Email" help="You sign in with this address, so it can’t be changed here. Board owners use it to add you as a reviewer.">{userEmail}</SettingRow>
      </SettingRows>
    </div>
  </CalendarShell>;
}
