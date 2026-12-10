"use client";

import { createContext, useRef, type ReactNode, type RefObject } from "react";
import type { CardPageFilter } from "../../server/board-card-page";

export type BoardSearchCriteria = CardPageFilter & { page?: number; labelPage?: number };
export const BoardSearchMemoryContext = createContext<RefObject<BoardSearchCriteria | null> | null>(null);

export function BoardSearchMemory({ children }: { children: ReactNode }) {
  const savedSearch = useRef<BoardSearchCriteria | null>(null);
  return <BoardSearchMemoryContext.Provider value={savedSearch}>{children}</BoardSearchMemoryContext.Provider>;
}
