import { Info, LoaderCircle } from "lucide-react";

type Props = { draft?: boolean; saving: boolean; dirty: boolean; failed: boolean; reviewOnly: boolean };

const look = "inline-flex items-center gap-1.5 text-sm text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0";

export function SaveStatus({ draft, saving, dirty, failed, reviewOnly }: Props) {
  const state = reviewOnly ? "reviewer" : failed ? "error" : saving ? "saving" : dirty ? "dirty" : "saved";
  if (draft && (state === "saved" || state === "reviewer")) {
    return <div className={look} role="status"><Info aria-hidden="true" />Unsubmitted draft in this tab</div>;
  }
  // Saved is the normal state, so only a screen reader hears it after "Saving…".
  return <div className={`${state === "saved" ? "sr-only" : look} save-status-${state}${state === "error" ? " text-destructive!" : ""}`} role="status" aria-live="polite" aria-atomic="true">
    {state === "dirty" ? <><Info aria-hidden="true" />Unsaved changes</> : state === "saving" ? <><LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />Saving…</> : state === "saved" ? "All changes saved" : state === "reviewer" ? "Reviewer access" : "Changes not saved"}
  </div>;
}
