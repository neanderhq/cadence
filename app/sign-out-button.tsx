"use client";

import { AppShell } from "./house/app-shell";
import { CadenceLogo } from "@/components/cadence-logo";
import { Columns3, Settings } from "lucide-react";
import Link from "next/link";
import { PageEnter } from "./house/motion";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { authClient } from "./auth-client";

type PageActions = {
  /** What the header names after the section: a board, or the page itself for Settings. */
  page?: string; workspaceName?: string; userName?: string; userEmail?: string;
};
const RegisterActions = createContext<((value: PageActions) => void) | null>(null);

// The private layout owns navigation. Pages contribute only their authorized actions.
export function CalendarShell({ children, page, workspaceName, userName, userEmail }: PageActions & { children: ReactNode }) {
  const register = useContext(RegisterActions);
  useLayoutEffect(() => {
    register?.({ page, workspaceName, userName, userEmail });
    return () => register?.({});
  }, [register, page, workspaceName, userName, userEmail]);
  return <PageEnter page={usePathname()}>{children}</PageEnter>;
}

export function CalendarLayout({ children }: { children: ReactNode }) {
  const [{ page, workspaceName, userName, userEmail }, register] = useState<PageActions>({});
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

  const settings = usePathname() === "/settings";
  const home = workspaceName || "Workspace";
  return <AppShell link={Link} current={settings ? "/settings" : "/"}
    workspace={{name:home}}
    brand={{name:"Neander Content Calendar",mark:<CadenceLogo />,href:"/"}}
    crumbs={settings ? [{label:home,href:"/"},{label:"Settings"}] : page ? [{label:home,href:"/"},{label:"Boards",href:"/"},{label:page}] : [{label:home,href:"/"},{label:"Boards"}]}
    groups={[{caption:"Workspace",items:[{href:"/",label:"Boards",icon:Columns3}]}]}
    manage={[{href:"/settings",label:"Settings",icon:Settings}]}
    account={{page:{href:"/settings",label:"Settings"},email:userEmail || "",name:userName,role:"Member",signOut}}>
    {error && <p role="alert">{error}</p>}
    <RegisterActions.Provider value={register}>{children}</RegisterActions.Provider>
  </AppShell>;
}
