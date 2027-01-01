import Image from "next/image";
import { Skeleton } from "@/components/ui/skeleton";

export function PageLoader() {
  return <div className="page-loader" role="status">
    <span className="sr-only">Loading Neander Content Calendar…</span>
    <Image className="page-loader-logo" src="/product-mark.svg?v=6baaeb879c41" width={64} height={64} sizes="64px" alt="" aria-hidden="true" loading="eager" />
  </div>;
}

function HeaderSkeleton() {
  return <div className="mb-10 flex items-center justify-between gap-6">
    <Skeleton className="h-9 w-36" />
    <Skeleton className="h-9 w-24" />
  </div>;
}

export function WorkspaceSkeleton() {
  return <div className="route-skeleton" role="status" aria-busy="true">
    <span className="sr-only">Loading workspace…</span>
    <HeaderSkeleton />
    <div className="mb-10 space-y-4">
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-10 w-72 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
    </div>
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {["first", "second", "third"].map((placeholder) => <div key={placeholder} className="space-y-5 rounded-xl border p-5">
        <Skeleton className="h-8 w-10" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-9 w-full" />
      </div>)}
    </div>
  </div>;
}

export function BoardSkeleton() {
  return <div className="route-skeleton" role="status" aria-busy="true">
    <span className="sr-only">Loading board…</span>
    <HeaderSkeleton />
    <div className="mb-7 space-y-3">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-9 w-96 max-w-full" />
      <Skeleton className="h-4 w-80 max-w-full" />
    </div>
    <div className="mb-7 grid gap-4 sm:grid-cols-3">
      {["search", "labels", "date"].map((placeholder) => <div key={placeholder} className="space-y-2">
        <Skeleton className="h-4 w-20" /><Skeleton className="h-9 w-full" />
      </div>)}
    </div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {["first", "second", "third"].map((column) => <div key={column} className="space-y-4 rounded-xl bg-muted/40 p-3">
        <Skeleton className="h-5 w-24" />
        {["first", "second"].map((card) => <div key={card} className="space-y-4 rounded-lg bg-background p-4">
          <Skeleton className="h-5 w-16" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
        </div>)}
      </div>)}
    </div>
  </div>;
}

export function CardDetailSkeleton() {
  return <div className="card-dialog-content space-y-7" role="status" aria-busy="true">
    <span className="sr-only">Loading card details…</span>
    <div className="space-y-3">
      <Skeleton className="h-4 w-12" /><Skeleton className="h-8 w-4/5" />
    </div>
    <div className="space-y-3">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-2/3" />
    </div>
    <div className="flex gap-2">
      <Skeleton className="h-6 w-16 rounded-full" /><Skeleton className="h-6 w-20 rounded-full" />
    </div>
    {["checklist", "comments"].map((section) => <div key={section} className="space-y-4 border-t pt-5">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-3/4" />
    </div>)}
  </div>;
}
