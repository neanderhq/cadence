"use client";

import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { avatarColor, initials } from "@/lib/avatar";
import { ChevronDown, LogOut, Moon, Sun } from "lucide-react";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "./auth-client";

export function AccountMenu({ userName = "Account", userEmail, onRename }: { userName?: string; userEmail?: string; onRename?: () => void }) {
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
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <span className="block truncate text-sm font-semibold">{userName}</span>
          {userEmail && <span className="block truncate text-xs font-normal text-muted-foreground">{userEmail}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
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
