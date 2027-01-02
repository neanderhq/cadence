"use client";

import { useRouter } from "next/navigation";
import { InlineText } from "../../house/inline-text";
import { apiRequest } from "../client-api";

export function WorkspaceName({ name }: { name: string }) {
  const router = useRouter();
  return <InlineText id="workspace-name" label="Workspace name" help="Shown at the top of the side panel." value={name} maxLength={120} autoComplete="organization"
    onSave={async name => {
      await apiRequest<{ name: string }>("/api/workspace", { method: "PUT", body: JSON.stringify({ name }) });
      router.refresh();
    }} />;
}
