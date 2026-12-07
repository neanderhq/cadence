import Link from "next/link";
import { Button } from "@/components/ui/button";

export type BoardPaginationState = { page: number; pageCount: number };

export function BoardPagination({ page, pageCount, view = "board" }: BoardPaginationState & { view?: string }) {
  if (pageCount <= 1) return null;
  const href = (next: number) => `?page=${next}${view === "board" ? "" : `&view=${view}`}`;
  return <nav className="board-footer" aria-label="Card pages">
    {page > 1 && <Button asChild variant="outline"><Link href={href(page - 1)} prefetch={false}>Previous page</Link></Button>}
    <span>Page {page} of {pageCount}</span>
    {page < pageCount && <Button asChild variant="outline"><Link href={href(page + 1)} prefetch={false}>Next page</Link></Button>}
  </nav>;
}
