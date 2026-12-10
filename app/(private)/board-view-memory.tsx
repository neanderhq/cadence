"use client";

import { createContext, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import type { CardPageFilter } from "../../server/board-card-page";

export type BoardSearchCriteria = CardPageFilter & { page?: number; labelPage?: number };
export type CardComposers = Record<string, { title: string; open: boolean }>;
export const BoardViewMemoryContext = createContext<{
  savedSearch: RefObject<BoardSearchCriteria | null>;
  cardComposers: CardComposers;
  setCardComposers: Dispatch<SetStateAction<CardComposers>>;
  listDrafts: ReturnType<typeof useListDrafts>;
} | null>(null);

export function useListDrafts() {
  const [newListName, setNewListName] = useState("");
  const [showAddList, setShowAddList] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState("");
  return { newListName, setNewListName, showAddList, setShowAddList, renamingId, setRenamingId, renamingValue, setRenamingValue };
}

export function BoardViewMemory({ children }: { children: ReactNode }) {
  const savedSearch = useRef<BoardSearchCriteria | null>(null);
  const [cardComposers, setCardComposers] = useState<CardComposers>({});
  const listDrafts = useListDrafts();
  return <BoardViewMemoryContext.Provider value={{ savedSearch, cardComposers, setCardComposers, listDrafts }}>{children}</BoardViewMemoryContext.Provider>;
}
