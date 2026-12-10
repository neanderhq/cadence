import { closestCenter, pointerWithin, rectIntersection, type CollisionDetection } from "@dnd-kit/core";

type Column = { id: string; cards: { id: string }[] };
export type CardInsertion = { listId: string; position: number; beforeId: string | null };
export type CardMoveAnchor = { cardId: string; side: "before" | "after" };

export function cardInsertion(columns: Column[], visible: Column[], cardId: string, listId: string, overId: string | null, after: boolean): CardInsertion | null {
  const destination = columns.find((column) => column.id === listId);
  const shown = visible.find((column) => column.id === listId)?.cards.filter((card) => card.id !== cardId) ?? [];
  if (!destination || !columns.some((column) => column.cards.some((card) => card.id === cardId))) return null;
  const canonical = destination.cards.filter((card) => card.id !== cardId);
  const hoveredIndex = shown.findIndex((card) => card.id === overId);
  const beforeId = hoveredIndex < 0 ? null : shown[hoveredIndex + (after ? 1 : 0)]?.id ?? null;
  const lastShownId = hoveredIndex >= 0 && after ? shown[hoveredIndex].id : shown.at(-1)?.id;
  const position = beforeId ? canonical.findIndex((card) => card.id === beforeId)
    : lastShownId ? canonical.findIndex((card) => card.id === lastShownId) + 1 : canonical.length;
  return { listId, position, beforeId };
}

export function isInteractiveTarget(target: EventTarget | null, surface: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  const interactive = target.closest('button, a, input, textarea, select, label, [role="combobox"], [role="checkbox"], [role="option"], [role^="menuitem"], [role="menu"], [role="listbox"], [role="dialog"], [contenteditable="true"], [data-no-drag]');
  return Boolean(interactive && interactive !== surface);
}

export const boardCollision: CollisionDetection = (args) => {
  const type = args.active.data.current?.type;
  const droppableContainers = args.droppableContainers.filter((container) => type === "column" ? container.data.current?.type === "column" : container.data.current?.type !== "column");
  const scoped = { ...args, droppableContainers };
  if (!args.pointerCoordinates) return closestCenter(scoped);
  const hits = pointerWithin(scoped);
  // Use the list under the pointer: the dragged list's center depends on where it was grabbed.
  if (type === "column") return hits.length ? hits : closestCenter(scoped);
  if (hits.length) return hits.filter((hit) => droppableContainers.find((container) => container.id === hit.id)?.data.current?.type === "card").length
    ? hits.filter((hit) => droppableContainers.find((container) => container.id === hit.id)?.data.current?.type === "card") : hits;
  return rectIntersection(scoped);
};
