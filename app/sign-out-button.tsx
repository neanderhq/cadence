"use client";

import { AppShell } from "./house/app-shell";
import { CadenceLogo } from "@/components/cadence-logo";
import { Columns3, Settings } from "lucide-react";
import Link from "next/link";
import { PageEnter } from "./house/motion";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { authClient } from "./auth-client";
import { settingsHref, settingsSection } from "./(private)/settings/sections";

type PageActions = {
  /** What the header names after the section: a board, or the page itself for Settings. */
  page?: string;
  /** The board a page belongs to, as the link back. */
  board?: { id: string; name: string }; workspaceName?: string; userId?: string; userName?: string; userEmail?: string;
};
const RegisterActions = createContext<((value: PageActions) => void) | null>(null);

// The private layout owns navigation. Pages contribute only their authorized actions.
export function CalendarShell({ children, page, board, workspaceName, userId, userName, userEmail }: PageActions & { children: ReactNode }) {
  const register = useContext(RegisterActions);
  const boardId = board?.id, boardName = board?.name;
  useLayoutEffect(() => {
    register?.({ page, board: boardId && boardName ? { id: boardId, name: boardName } : undefined, workspaceName, userId, userName, userEmail });
    return () => register?.({});
  }, [register, page, boardId, boardName, workspaceName, userId, userName, userEmail]);
  const path = usePathname();
  // The settings pages share one title and one list, which stay while the section changes.
  return <PageEnter page={path.startsWith("/settings/") ? "/settings" : path}>{children}</PageEnter>;
}

export function CalendarLayout({ children }: { children: ReactNode }) {
  const [{ page, board, workspaceName, userId, userName, userEmail }, register] = useState<PageActions>({});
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

  const [, area, asked] = usePathname().split("/"), settings = area === "settings";
  const settingsHome = settingsHref("profile");
  const home = workspaceName || "Workspace";
  return <AppShell link={Link} current={settings ? settingsHome : "/"}
    workspace={{name:home}}
    brand={{name:"Neander Content Calendar",mark:<CadenceLogo />,href:"/"}}
    crumbs={settings ? [{label:"Settings",href:settingsHome},{label:settingsSection(asked).label}] : board ? [{label:"Boards",href:"/"},{label:board.name,href:`/boards/${board.id}`},{label:page ?? ""}] : page ? [{label:home,href:"/"},{label:"Boards",href:"/"},{label:page}] : [{label:home,href:"/"},{label:"Boards"}]}
    groups={[{caption:"Workspace",items:[{href:"/",label:"Boards",icon:Columns3}]}]}
    manage={[{href:settingsHome,label:"Settings",icon:Settings}]}
    account={{page:{href:settingsHome,label:"Your profile"},email:userEmail || "",id:userId,name:userName,role:"Member",signOut}}>
    {error && <p role="alert">{error}</p>}
    <RegisterActions.Provider value={register}>{children}</RegisterActions.Provider>
  </AppShell>;
}
