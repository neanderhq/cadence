import type { ReactNode } from "react";
import { BoardViewMemory } from "../../board-view-memory";

export default function BoardLayout({ children }: { children: ReactNode }) {
  return <BoardViewMemory>{children}</BoardViewMemory>;
}
