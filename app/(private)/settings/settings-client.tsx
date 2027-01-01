"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { InlineText } from "../../house/inline-text";
import { PageHeader } from "../../house/page-header";
import { SettingRow, SettingRows } from "../../house/setting-row";
import { CalendarShell } from "../../sign-out-button";
import { apiRequest } from "../client-api";

export function SettingsClient({ workspaceName, userName, userEmail, reviewerId }: { workspaceName?: string; userName: string; userEmail: string; reviewerId: string }) {
  const [workspace, setWorkspace] = useState(workspaceName);
  const [copied, setCopied] = useState("");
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
        <SettingRow id="email" label="Email" help="You sign in with this address, so it can’t be changed here.">{userEmail}</SettingRow>
        <SettingRow id="reviewer-id" label="Your reviewer ID" help="Give this to a board owner. They add it under Reviewer access, and you can then read their board and comment.">
          <div className="flex flex-wrap items-center justify-end gap-3 max-md:justify-start">
            <code className="select-all break-all text-xs" data-reviewer-id="">{reviewerId}</code>
            <Button variant="outline" onClick={async () => {
              try { await navigator.clipboard.writeText(reviewerId); setCopied("Copied"); }
              catch { setCopied("Select the ID to copy it"); }
            }}><span aria-live="polite">{copied || "Copy reviewer ID"}</span></Button>
          </div>
        </SettingRow>
      </SettingRows>
    </div>
  </CalendarShell>;
}
