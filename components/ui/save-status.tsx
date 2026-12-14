import { Check, Info, LoaderCircle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

type Props = { draft?: boolean; loading: boolean; saving: boolean; dirty: boolean; failed: boolean; reviewOnly: boolean };

export function SaveStatus({ draft, loading, saving, dirty, failed, reviewOnly }: Props) {
  const state = loading ? "loading" : reviewOnly ? "reviewer" : failed ? "error" : saving ? "saving" : dirty ? "dirty" : "saved";
  if (draft && (state === "saved" || state === "reviewer")) {
    return <div className="card-save-status" role="status"><Info aria-hidden="true" />Unsubmitted draft in this tab</div>;
  }
  return <div className={`card-save-status save-status-${state}`} role="status" aria-live="polite" aria-atomic="true">
    {state === "dirty" ? <><Info aria-hidden="true" />Unsaved changes</> : state === "saving" ? <><LoaderCircle aria-hidden="true" />Saving…</> : state === "saved" ? <><Check aria-hidden="true" />All changes saved</> : state === "reviewer" ? "Reviewer access" : state === "error" ? "Changes not saved" : <><span className="sr-only">Loading…</span><Skeleton className="h-4 w-24" /></>}
  </div>;
}
