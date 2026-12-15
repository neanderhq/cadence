import Link from "next/link";
import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export default function BoardNotFound() {
  return (
    <main className="app-main not-found-page">
      <Card className="not-found-card">
        <CircleHelp className="size-8 text-muted-foreground" aria-hidden="true" />
        <p className="eyebrow">Private workspace</p>
        <h1>Board not found</h1>
        <p>This board may have been deleted, or it isn’t part of your workspace.</p>
        <p>Check that you’re signed in with the right account. To switch accounts, sign out from your account menu on the boards page. You can also ask the person who shared the link to check your access.</p>
        <Button asChild><Link href="/">Back to your boards</Link></Button>
      </Card>
    </main>
  );
}
