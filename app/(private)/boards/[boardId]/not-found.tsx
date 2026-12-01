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
        <Button asChild><Link href="/">Back to your boards</Link></Button>
      </Card>
    </main>
  );
}
