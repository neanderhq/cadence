"use client";

import { createContext, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import type { CardPageFilter } from "../../server/board-card-page";

export type BoardSearchCriteria = CardPageFilter & { page?: number; labelPage?: number };
export type CardComposers = Record<string, { title: string; open: boolean }>;
export const BoardViewMemoryContext = createContext<{
  savedSearch: RefObject<BoardSearchCriteria | null>;
  cardComposers: CardComposers;
  setCardComposers: Dispatch<SetStateAction<CardComposers>>;
} | null>(null);

export function BoardViewMemory({ children }: { children: ReactNode }) {
  const savedSearch = useRef<BoardSearchCriteria | null>(null);
  const [cardComposers, setCardComposers] = useState<CardComposers>({});
  return <BoardViewMemoryContext.Provider value={{ savedSearch, cardComposers, setCardComposers }}>{children}</BoardViewMemoryContext.Provider>;
}
