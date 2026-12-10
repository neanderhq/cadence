import Link from "next/link";
import { Button } from "@/components/ui/button";

export type BoardPaginationState = { page: number; pageCount: number; query?: string; month?: string };

export function BoardPagination({ page, pageCount, query, month, view = "board" }: BoardPaginationState & { view?: string }) {
  if (pageCount <= 1) return null;
  const href = (next: number) => {
    const search = new URLSearchParams({ page: String(next) });
    if (view !== "board") search.set("view", view);
    if (view === "board" && query) search.set("q", query);
    if (view === "calendar" && month) search.set("month", month);
    return `?${search}`;
  };
  return <nav className="board-footer" aria-label="Card pages">
    {page > 1 && <Button asChild variant="outline"><Link href={href(page - 1)} prefetch={false}>Previous page</Link></Button>}
    <span>Page {page} of {pageCount}</span>
    {page < pageCount && <Button asChild variant="outline"><Link href={href(page + 1)} prefetch={false}>Next page</Link></Button>}
  </nav>;
}
