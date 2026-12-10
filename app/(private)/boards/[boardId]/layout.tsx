import type { ReactNode } from "react";
import { BoardSearchMemory } from "../../board-search-memory";

export default function BoardLayout({ children }: { children: ReactNode }) {
  return <BoardSearchMemory>{children}</BoardSearchMemory>;
}
