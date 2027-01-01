"use client";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { AppShell } from "./house/app-shell";
import { CadenceLogo } from "@/components/cadence-logo";
import { Columns3 } from "lucide-react";
import Link from "next/link";
import { PageEnter } from "./house/motion";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { authClient } from "./auth-client";

type PageActions = {
  headerEnd?: ReactNode; workspaceName?: string; reviewerId?: string;
  userName?: string; userEmail?: string; onRename?: () => void;
};
const RegisterActions = createContext<((value: PageActions) => void) | null>(null);

// The private layout owns navigation. Pages contribute only their authorized actions.
export function CalendarShell({ children, headerEnd, workspaceName, reviewerId, userName, userEmail, onRename }: PageActions & { children: ReactNode }) {
  const register = useContext(RegisterActions);
  useLayoutEffect(() => {
    register?.({ headerEnd, workspaceName, reviewerId, userName, userEmail, onRename });
    return () => register?.({});
  }, [register, headerEnd, workspaceName, reviewerId, userName, userEmail, onRename]);
  return <PageEnter page={usePathname()}>{children}</PageEnter>;
}

export function CalendarLayout({ children }: { children: ReactNode }) {
  const [{ headerEnd, workspaceName, reviewerId, userName, userEmail, onRename }, register] = useState<PageActions>({});
  const router = useRouter();
  const [error, setError] = useState("");

  async function signOut() {
    setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setError(result.error.message || "We couldn’t sign you out. Please try again.");
        return;
      }
      router.replace("/login");
      router.refresh();
    } catch {
      setError("We couldn’t reach the server. Check your connection and try again.");
    }
  }

  const [help, setHelp] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");

  const actions = <>
        {!onRename && <DropdownMenuItem asChild><Link href="/">Manage workspace</Link></DropdownMenuItem>}
        {reviewerId && <DropdownMenuItem className="flex-col items-start gap-1" onSelect={async event => {
          event.preventDefault();
          try {
            await navigator.clipboard.writeText(reviewerId);
            setCopyStatus("Reviewer ID copied");
          } catch { setCopyStatus("Select the ID below to copy it"); }
        }}>
          <span aria-live="polite">{copyStatus || "Copy reviewer ID"}</span>
          <span className="select-text break-all text-xs text-muted-foreground">{reviewerId}</span>
        </DropdownMenuItem>}
        <DropdownMenuItem onSelect={event => { event.preventDefault(); setHelp(!help); }} aria-expanded={help}>Sharing help</DropdownMenuItem>
        {help && <p className="px-2 pb-2 text-xs text-muted-foreground">Send your reviewer ID to the board owner. They can grant access under Reviewer access. A card link alone does not grant permission.</p>}
        {onRename && <DropdownMenuItem onSelect={onRename}>Rename workspace</DropdownMenuItem>}
  </>;
  return <AppShell link={Link} current="/" headerEnd={headerEnd}
    workspace={{name:workspaceName || "Workspace"}}
    brand={{name:"Neander Content Calendar",mark:<CadenceLogo />,href:"/"}}
    crumbs={[{label:workspaceName || "Workspace",href:"/"},{label:"Boards"}]}
    groups={[{caption:"Workspace",items:[{href:"/",label:"Boards",icon:Columns3}]}]}
    account={{email:userEmail || "",name:userName,role:"Member",actions,signOut}}>
    {error && <p role="alert">{error}</p>}
    <RegisterActions.Provider value={register}>{children}</RegisterActions.Provider>
  </AppShell>;
}
