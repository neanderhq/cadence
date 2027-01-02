"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "../../house/page-header";
import { CalendarShell } from "../../sign-out-button";
import { settingsGroups, settingsHref, settingsSection } from "./sections";

/** One title and one list for every settings page. */
export function SettingsFrame({ workspaceName, userId, userName, userEmail, children }: { workspaceName?: string; userId: string; userName: string; userEmail: string; children: ReactNode }) {
  const current = settingsSection(usePathname().split("/")[2]);
  return <CalendarShell page="Settings" workspaceName={workspaceName} userId={userId} userName={userName} userEmail={userEmail}>
    <PageHeader title="Settings" />
    <div className="flex min-w-0 flex-col gap-6 min-[1101px]:flex-row min-[1101px]:gap-8">
      <nav aria-label="Settings" data-stick="" className="flex shrink-0 flex-wrap gap-1 min-[1101px]:w-50 min-[1101px]:flex-col min-[1101px]:flex-nowrap">
        {settingsGroups.map(group => <div key={group.name} role="group" aria-label={group.name} className="contents min-[1101px]:mb-4 min-[1101px]:flex min-[1101px]:flex-col min-[1101px]:gap-0.5">
          <p className="hidden px-3 py-1 text-xs font-medium text-muted-foreground min-[1101px]:block">{group.name}</p>
          {group.sections.map(({ id, label, icon: Icon }) => <Button key={id} variant="ghost" asChild className="justify-start gap-2 px-3 text-muted-foreground aria-[current=page]:bg-(--nav-active) aria-[current=page]:text-foreground">
            <Link href={settingsHref(id)} aria-current={id === current.id ? "page" : undefined}><Icon aria-hidden="true" />{label}</Link>
          </Button>)}
        </div>)}
      </nav>
      <section aria-labelledby="section-heading" className="flex min-w-0 flex-1 flex-col gap-3">
        <h2 id="section-heading" className="text-lg font-semibold tracking-normal">{current.label}</h2>
        {children}
      </section>
    </div>
  </CalendarShell>;
}
