import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { CardPageFilter } from "../../server/board-card-page";

export type BoardPaginationState = { page: number; pageCount: number; total?: number; pageSize?: number } & CardPageFilter;

export function BoardPagination({ page, pageCount, total, pageSize, month, labelIds, due, view = "board", onPageChange }:
  BoardPaginationState & { view?: string; onPageChange?: (page: number) => void }) {
  if (pageCount <= 1) return null;
  const href = (next: number) => {
    const search = new URLSearchParams({ page: String(next) });
    if (view !== "board") search.set("view", view);
    if (view === "board" && labelIds?.length) search.set("labels", labelIds.join(","));
    if (view === "board" && due) search.set("due", due);
    if (view === "calendar" && month) search.set("month", month);
    return `?${search}`;
  };
  const control = (next: number, label: string) => onPageChange
    ? <Button type="button" variant="outline" onClick={() => onPageChange(next)}>{label}</Button>
    : <Button asChild variant="outline"><Link href={href(next)} prefetch={false}>{label}</Link></Button>;
  return <nav className="board-footer flex-wrap" aria-label="Card pages">
    {page > 1 && control(page - 1, "Previous page")}
    <div className="grid text-center">
      <span>Page {page} of {pageCount}</span>
      {pageSize && total !== undefined && <span className="text-xs">{(page - 1) * pageSize + 1}{total === (page - 1) * pageSize + 1 ? "" : `–${Math.min(page * pageSize, total)}`} of {total} cards</span>}
    </div>
    {page < pageCount && control(page + 1, "Next page")}
  </nav>;
}
