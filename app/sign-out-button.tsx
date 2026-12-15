"use client";

import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { avatarColor, initials } from "@/lib/avatar";
import { ChevronDown, LogOut, Moon, Sun } from "lucide-react";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "./auth-client";

export function AccountMenu({ userName = "Account", userEmail, onRename, workspaceName, reviewerId }: { workspaceName?: string; reviewerId?: string; userName?: string; userEmail?: string; onRename?: () => void }) {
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
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const enabled = localStorage.getItem("cadence-theme") === "dark";
    document.documentElement.classList.toggle("dark", enabled);
    setDark(enabled);
  }, []);

  function toggleTheme() {
    document.documentElement.classList.toggle("dark", !dark);
    setDark(!dark);
    localStorage.setItem("cadence-theme", dark ? "light" : "dark");
  }

  return <div className="actions">
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Account menu" className="flex items-center gap-1.5 rounded-lg p-1 hover:bg-muted focus-visible:ring-2">
        <span className="grid size-8 place-items-center rounded-full text-xs font-semibold" style={avatarColor(userName)} aria-hidden="true">{initials(userName)}</span>
        <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuLabel>
          <span className="block truncate text-sm font-semibold">{userName}</span>
          {userEmail && <span className="block truncate text-xs font-normal text-muted-foreground">{userEmail}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="break-words">Workspace · {workspaceName || "Unnamed"}</DropdownMenuLabel>
        {!onRename && <DropdownMenuItem asChild><a href="/">Manage workspace</a></DropdownMenuItem>}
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
        <DropdownMenuItem onSelect={(event) => { event.preventDefault(); toggleTheme(); }}>
          {dark ? <Sun /> : <Moon />}{dark ? "Light theme" : "Dark theme"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}><LogOut />Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {error && <span className="error" role="alert">{error}</span>}
  </div>;
}
