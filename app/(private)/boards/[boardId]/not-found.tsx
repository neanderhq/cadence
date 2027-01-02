import Link from "next/link";
import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { PageHeader } from "../../../house/page-header";
import { CalendarShell } from "../../../sign-out-button";
import { requireSession } from "../../require-session";

export default async function BoardNotFound() {
  const { user } = await requireSession();
  return <CalendarShell page="Board not found" userId={user.id} userName={user.name} userEmail={user.email}>
    <PageHeader title="Board not found" />
    <div data-panel=""><Empty>
      <EmptyHeader>
        <EmptyMedia aria-hidden="true"><CircleHelp /></EmptyMedia>
        <EmptyDescription>It may have been deleted, or it isn’t shared with the account you’re signed in with. You can also ask the person who sent you the link.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent><Button asChild><Link href="/">Back to your boards</Link></Button></EmptyContent>
    </Empty></div>
  </CalendarShell>;
}
