"use client";

import { useEffect, useState } from "react";
import { boardReturn } from "../../lib/board-return";

function linkedCard() {
  const path = boardReturn(location.pathname + location.search);
  return new URL(path, location.origin).searchParams.get("card");
}

export function useCardLink(boardId: string) {
  const [activeCardId, setCard] = useState<string | null>(null);
  useEffect(() => {
    function sync() {
      if (location.pathname !== `/boards/${boardId}`) return;
      const id = linkedCard();
      if (id) setCard(id);
      else window.dispatchEvent(new Event("cadence:close-card"));
    }
    const initial = linkedCard();
    if (initial && !history.state?.cadenceDrawer) {
      // Give a direct visit a board entry underneath the drawer.
      const board = new URL(location.href);
      board.searchParams.delete("card");
      const link = location.href;
      history.replaceState(null, "", board);
      history.pushState({ cadenceDrawer: true }, "", link);
    }
    if (initial) setCard(initial);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [boardId]);

  function setActiveCardId(id: string | null) {
    const url = new URL(location.href);
    if (id) {
      url.searchParams.set("card", id);
      if (history.state?.cadenceDrawer) history.replaceState({ cadenceDrawer: true }, "", url);
      else history.pushState({ cadenceDrawer: true }, "", url);
    } else if (url.searchParams.has("card")) {
      if (history.state?.cadenceDrawer) history.back();
      else {
        url.searchParams.delete("card");
        history.replaceState(null, "", url);
      }
    }
    setCard(id);
  }
  return [activeCardId, setActiveCardId] as const;
}
