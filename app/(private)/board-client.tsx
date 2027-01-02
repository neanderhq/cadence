"use client";

import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { DrawerBody, DrawerFooter, ModalHead, drawerForm, modalClass } from "@/components/modal-parts";
import { SelectField } from "@/components/ui/select-field";
import { SelectItem, selectTriggerClass } from "@/components/ui/select";
import { Input } from "@/components/ui/input";

import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ConfirmDelete } from "@/components/ui/confirm-delete";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Archive, Search, X, ArrowLeft, ArrowRight, CalendarDays, Check, CheckSquare, ChevronDown, Clock3, GripVertical, LayoutList, MessageSquare, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type DragEndEvent, type DragOverEvent, type KeyboardCoordinateGetter, type UniqueIdentifier } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useContext, useEffect, useEffectEvent, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { boardCollision, cardInsertion, isInteractiveTarget, type CardInsertion, type CardMoveAnchor } from "@/lib/board-drag";
import { useCardLink } from "./use-card-link";
import { CalendarShell } from "../sign-out-button";
import { apiRequest } from "./client-api";
import { BoardCalendar } from "./board-calendar";
import { BoardPagination, type BoardPaginationState } from "./board-pagination";
import { labelsPerPage, labelSelectionLimit } from "../../lib/board-filters";
import type { BoardPageData, CardPageFilter } from "../../server/board-card-page";
import { CardDetail, type BriefCopyResult } from "./card-detail";
import { ReviewerAccessPanel } from "./reviewer-access-panel";
import { BoardViewMemoryContext, type BoardSearchCriteria, type CardComposers, useListDrafts } from "./board-view-memory";

export type BoardCardView = {
  id: string;
  title: string;
  description: string;
  dueDate: string | null;
  labels: { id: string; name: string; color: string }[];
  checklistDone: number;
  checklistTotal: number;
  commentCount: number;
  listIndex?: number;
};

export type ArchivedCardView = BoardCardView & { listId: string; listName: string; archivedAt: string | null };
export type BoardColumnView = { id: string; name: string; position: number; cards: BoardCardView[]; cardOffset?: number; activeCount?: number; archivedCount?: number };
export type BoardView = { id: string; name: string; columns: BoardColumnView[] };

type BoardMode = "board" | "calendar" | "archive";
type Props = {
  viewerId: string;
  workspaceName?: string;
  initialBoard: BoardView;
  initialArchivedCards: ArchivedCardView[];
  initialArchivedCount?: number;
  initialLabels?: BoardCardView["labels"];
  labelPagination?: { page: number; hasNext: boolean };
  userName?: string; userEmail?: string;
  initialReviewer: { id: string; name: string } | null;
  initialView?: BoardMode;
  pagination?: BoardPaginationState;
};
const CARD_TRIGGER_PREFIX = "open-card-";
const CARD_PREFIX = "card-";

function CardLabels({ labels }: { labels: BoardCardView["labels"] }) {
  return <div className="label-row">{labels.map((label) => <Badge data-status-badge="neutral" variant="secondary" className="label-chip" key={label.id}><span className="label-dot" style={{ backgroundColor: label.color }} /><span className="truncate">{label.name}</span></Badge>)}</div>;
}

function CardText({ card, due }: { card: BoardCardView; due: { label: string; overdue: boolean } | null }) {
  return <><span className="task-card-title">{card.title}</span>
    {(due || card.checklistTotal > 0 || card.commentCount > 0) && <span className="card-meta">
      {due && (due.overdue
        ? <Badge data-status-badge="critical" variant="secondary" className="due-badge"><Clock3 aria-hidden="true" /><span className="visually-hidden">Overdue, due</span>{due.label}</Badge>
        : <span className="due-badge"><Clock3 aria-hidden="true" />{due.label}</span>)}
      {card.checklistTotal > 0 && <span><CheckSquare aria-hidden="true" /><span aria-hidden="true">{card.checklistDone}/{card.checklistTotal}</span><span className="visually-hidden">{card.checklistDone} of {card.checklistTotal} checklist items complete</span></span>}
      {card.commentCount > 0 && <span><MessageSquare aria-hidden="true" /><span aria-hidden="true">{card.commentCount}</span><span className="visually-hidden">{card.commentCount === 1 ? "1 comment" : `${card.commentCount} comments`}</span></span>}
    </span>}
  </>;
}

type SortableCardProps = {
  card: BoardCardView;
  column: BoardColumnView;
  columns: BoardColumnView[];
  busy: boolean;
  onOpen: () => void;
  onMove: (cardId: string, listId: string, position: number) => Promise<void>;
  formatDueDate: (value: string) => { label: string; overdue: boolean };
  suppressOpen: () => boolean;
};

function SortableCard({ card, column, columns, busy, onOpen, onMove, formatDueDate, suppressOpen }: SortableCardProps) {
  const index = card.listIndex ?? column.cards.findIndex((item) => item.id === card.id);
  const [targetListId, setTargetListId] = useState(column.id);
  const [targetPosition, setTargetPosition] = useState(index + 1);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveError, setMoveError] = useState("");
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", listId: column.id },
    disabled: busy,
  });

  useEffect(() => {
    setTargetListId(column.id);
    setTargetPosition(index + 1);
  }, [column.id, index]);

  const targetColumn = columns.find((item) => item.id === targetListId);
  const absoluteOrdering=card.listIndex!==undefined;
  const positionCount = Math.max(1,(targetColumn?.activeCount ?? targetColumn?.cards.length ?? 0) + (targetListId === column.id ? 0 : 1));
  const due = card.dueDate ? formatDueDate(card.dueDate) : null;

  async function submitMove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!targetPosition)return;
    setMoveError("");
    try {
      await onMove(card.id, targetListId, targetPosition - 1);
      setMoveOpen(false);
    } catch (error) {
      setMoveError(error instanceof Error ? error.message : "We couldn’t move that card.");
    }
  }

  return (
    <Dialog open={moveOpen} onOpenChange={(open) => {
      if (open) {
        setTargetListId(column.id);
        setTargetPosition(index + 1);
        setMoveError("");
      }
      setMoveOpen(open);
    }}>
      <Card ref={setNodeRef} id={CARD_PREFIX + card.id} data-board-card="" className={`task-card${isDragging ? " is-dragging" : ""}`}
        onMouseDown={(event) => { if (startsCardDrag(event.target, event.currentTarget)) listeners?.onMouseDown?.(event); }}
        onTouchStart={(event) => { if (startsCardDrag(event.target, event.currentTarget)) listeners?.onTouchStart?.(event); }}
        onClick={(event) => { if (!isInteractiveTarget(event.target, event.currentTarget) && !suppressOpen()) onOpen(); }}>
        {card.labels.length > 0 && <CardLabels labels={card.labels} />}
        <button ref={setActivatorNodeRef} type="button" {...attributes} id={CARD_TRIGGER_PREFIX + card.id} data-drag-handle="" aria-roledescription="draggable card" className="task-card-open task-card-open-button"
          onKeyDown={(event) => { if (event.key !== "Enter") listeners?.onKeyDown?.(event); }}
          onClick={() => { if (!suppressOpen()) onOpen(); }}><CardText card={card} due={due} /></button>
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon" data-row-more="" className="card-move-trigger" type="button" aria-describedby={CARD_TRIGGER_PREFIX + card.id} title="Move to">
            <span className="visually-hidden">Move to</span><MoreHorizontal aria-hidden="true" />
          </Button>
        </DialogTrigger>
      </Card>
      <DialogContent className={modalClass}>
        <ModalHead title="Move to" description={card.title} />
        <form className={drawerForm} onSubmit={(event) => void submitMove(event)}>
          <DrawerBody><div className="grid gap-5">
            <Label className="grid gap-2"><span>List</span><SelectField disabled={busy} value={targetListId} onValueChange={(value) => { setTargetListId(value); setTargetPosition(1); }}>{columns.map((item) => <SelectItem value={item.id} key={item.id}>{item.name}</SelectItem>)}</SelectField></Label>
            <Label className="grid gap-2"><span>Position</span>{absoluteOrdering
              ? <Input type="number" min={1} max={positionCount} step={1} required disabled={busy} value={targetPosition||""}
                  onChange={(event)=>setTargetPosition(Number(event.target.value))} />
              : <SelectField disabled={busy} value={String(Math.min(targetPosition, positionCount))} onValueChange={(value) => setTargetPosition(Number(value))}>{Array.from({ length: positionCount }, (_, itemIndex) => <SelectItem value={String(itemIndex + 1)} key={itemIndex}>{itemIndex + 1}</SelectItem>)}</SelectField>}
            </Label>
            {moveError && <p className="text-sm text-destructive" role="alert">{moveError}</p>}
          </div></DrawerBody>
          <DrawerFooter>
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" disabled={busy}>Move</Button>
          </DrawerFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Drag starts from the card surface or its open button, not from other controls inside the card.
function startsCardDrag(target: EventTarget | null, surface: EventTarget | null) {
  return (target instanceof Element && Boolean(target.closest(".task-card-open-button"))) || !isInteractiveTarget(target, surface);
}

function DroppableCardStack({ column, children }: { column: BoardColumnView; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: `list:${column.id}`, data: { type: "list", listId: column.id } });
  return <div ref={setNodeRef} className="card-stack">{children}</div>;
}

function SortableColumn({ column, busy, children }: { column: BoardColumnView; busy: boolean; children: ReactNode }) {
  // The pointer drags the list surface. The keyboard uses a handle that appears when it has focus.
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: `column:${column.id}`, data: { type: "column", listId: column.id }, disabled: busy });
  return <article ref={setNodeRef} aria-label={column.name} className={`list-column${isDragging ? " is-dragging" : ""}`} style={{ transform: CSS.Transform.toString(transform), transition }}
    onMouseDown={(event) => { if (!(event.target as Element).closest(".task-card") && !isInteractiveTarget(event.target, event.currentTarget)) listeners?.onMouseDown?.(event); }}
    onTouchStart={(event) => { if (!(event.target as Element).closest(".task-card") && !isInteractiveTarget(event.target, event.currentTarget)) listeners?.onTouchStart?.(event); }}>
    <Button ref={setActivatorNodeRef} {...attributes} variant="outline" size="sm" type="button" className="list-reorder-handle" onKeyDown={(event) => listeners?.onKeyDown?.(event)}><GripVertical aria-hidden="true" />Reorder {column.name}</Button>
    {children}</article>;
}

const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const containers = args.context.droppableContainers;
  const isColumn = args.context.active?.data.current?.type === "column";
  const eligible = containers.toArray().filter((container) => isColumn ? container.data.current?.type === "column" : container.data.current?.type !== "column");
  const droppableContainers = Object.assign(new Map(eligible.map((container) => [container.id, container])), {
    get: (id: UniqueIdentifier | null | undefined) => containers.get(id),
    toArray: () => eligible,
    getEnabled: () => eligible.filter((container) => !container.disabled),
    getNodeFor: (id: UniqueIdentifier | null | undefined) => containers.getNodeFor(id),
  });
  return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers } });
};

export function BoardClient({
  viewerId, workspaceName, initialBoard, initialArchivedCards, initialArchivedCount = 0, initialLabels = [], labelPagination: initialLabelPagination,
  userName, userEmail, initialReviewer, initialView = "board", pagination: initialPagination,
}: Props) {
  const board = initialBoard;
  const [boardName, setBoardName] = useState(initialBoard.name);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleError, setTitleError] = useState("");
  const titleInput = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const dndContextId = useId();
  const [columns, setColumns] = useState(initialBoard.columns);
  const [archivedCards, setArchivedCards] = useState(initialArchivedCards);
  const [loadedBoard, setLoadedBoard] = useState(initialBoard);
  if (loadedBoard !== initialBoard) {
    setLoadedBoard(initialBoard);
    setBoardName(initialBoard.name);
    setColumns(initialBoard.columns);
    setArchivedCards(initialArchivedCards);
  }
  const [view, setView] = useState<BoardMode>(initialView);
  const archiveView = view === "archive";
  const [createdLabels, setCreatedLabels] = useState<BoardCardView["labels"]>([]);
  const [searchedPage, setSearchedPage] = useState<Pick<BoardPageData, "pagination" | "labelPagination" | "labels" | "archivedCount"> | null>(null);
  const searchRequest = useRef(0);
  const pendingSearch = useRef<BoardSearchCriteria | null>(null);
  const boardMemory = useContext(BoardViewMemoryContext);
  const savedSearch = boardMemory?.savedSearch;
  const pagination = searchedPage?.pagination ?? initialPagination;
  const labelPagination = searchedPage?.labelPagination ?? initialLabelPagination;
  const paged = (pagination?.pageCount ?? 1) > 1;
  const filteredPage = Boolean(pagination?.query || pagination?.month || pagination?.labelIds?.length || pagination?.due);
  const pageBacked = initialView === "archive" || Boolean(searchedPage) || paged || filteredPage ||
    Boolean(labelPagination && (labelPagination.page > 1 || labelPagination.hasNext));
  const absoluteMoveControls=pageBacked && (view==="calendar" || (view==="board" && (paged || filteredPage)));
  const [searchText, setSearchText] = useState(pagination?.query ?? "");
  const [selectedLabelIds, setSelectedLabelIds] = useState(pagination?.labelIds ?? []);
  const pendingLabelIds = useRef(selectedLabelIds);
  const [dueFilter, setDueFilter] = useState<CardPageFilter["due"] | "">(pagination?.due ?? "");
  const localListDrafts = useListDrafts();
  const { newListName, setNewListName, showAddList, setShowAddList, renamingId, setRenamingId,
    renamingValue, setRenamingValue } = boardMemory?.listDrafts ?? localListDrafts;
  const [localCardComposers, setLocalCardComposers] = useState<CardComposers>({});
  const cardComposers = boardMemory?.cardComposers ?? localCardComposers;
  const setCardComposers = boardMemory?.setCardComposers ?? setLocalCardComposers;
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setBusy] = useState(false);
  const [pageLoading, startPageLoad] = useTransition();
  // Two refreshes at once make the router reload the whole document, which closes what is open.
  // The next one waits until the page has finished loading.
  const [refreshWanted, setRefreshWanted] = useState(false);
  const loadingPage = pageLoading || refreshWanted;
  const busy = saving || loadingPage;
  const busyRef = useRef(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "list"; value: BoardColumnView } | { kind: "card"; value: ArchivedCardView } | null>(null);
  const [notice, setNotice] = useState<{ id: string; title: string; restoredTo?: string } | null>(null);
  const [activeCardId, setActiveCardId] = useCardLink(board.id);
  const deleteFocusRef = useRef<HTMLElement | null>(null);
  const boardHeadingRef = useRef<HTMLHeadingElement>(null);
  const calendarHeadingRef = useRef<HTMLHeadingElement>(null);
  const calendarTriggerRef = useRef<HTMLButtonElement>(null);
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [insertion, setInsertion] = useState<CardInsertion | null>(null);
  const dragActive = useRef(false);
  const suppressClickUntil = useRef(0);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 7 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates }),
  );

  function startBusy(whilePageLoads = false) {
    if (busyRef.current || (loadingPage && !whilePageLoads)) return false;
    busyRef.current = true;
    setBusy(true);
    return true;
  }

  function loadSearchedPage(criteria: BoardSearchCriteria) {
    pendingSearch.current = criteria;
    const sequence = ++searchRequest.current;
    startPageLoad(async () => {
      try {
        const result = await apiRequest<BoardPageData>(`/api/boards/${board.id}/card-page`, {
          method: "POST",
          body: JSON.stringify({ ...criteria, query: criteria.query || undefined }),
        });
        if (sequence !== searchRequest.current) return;
        pendingSearch.current = null;
        setColumns(result.columns);
        setArchivedCards(result.archivedCards);
        setSearchedPage({ pagination: result.pagination, labelPagination: result.labelPagination, labels: result.labels, archivedCount: result.archivedCount });
        pendingLabelIds.current = result.pagination.labelIds ?? [];
        setSelectedLabelIds(pendingLabelIds.current);
        setDueFilter(result.pagination.due ?? "");
        setError("");
      } catch (requestError) {
        if (sequence === searchRequest.current) {
          pendingSearch.current = null;
          pendingLabelIds.current = pagination?.labelIds ?? [];
          setSelectedLabelIds(pendingLabelIds.current);
          setError(requestError instanceof Error ? requestError.message : "We couldn’t load those cards.");
        }
      }
    });
  }

  const restoreBoardSearch = useEffectEvent(() => {
    if (!savedSearch?.current || initialView !== "board") return;
    const criteria = savedSearch.current;
    savedSearch.current = null;
    setSearchText(criteria.query ?? "");
    loadSearchedPage(criteria);
  });
  useEffect(() => { restoreBoardSearch(); }, [initialView]);

  function navigateBoard(mode: BoardMode, criteria: Omit<CardPageFilter, "due"> & {
    due?: CardPageFilter["due"] | ""; labelPage?: number; page?: number;
  } = {}) {
    const search = new URLSearchParams();
    if (mode !== "board") search.set("view", mode);
    if (mode === "board") {
      const query = criteria.query ?? pendingSearch.current?.query ?? pagination?.query;
      const labelIds = criteria.labelIds ?? pendingLabelIds.current;
      const due = criteria.due ?? (pendingSearch.current ? pendingSearch.current.due : pagination?.due);
      if (query || searchedPage || pendingSearch.current) {
        loadSearchedPage({
          query, labelIds, due: due || undefined,
          page: criteria.page ?? (criteria.labelPage === undefined ? 1 : pagination?.page),
          labelPage: criteria.labelPage ?? labelPagination?.page,
        });
        return;
      }
      if (labelIds?.length) search.set("labels", labelIds.join(","));
      if (due) search.set("due", due);
      if (criteria.labelPage !== undefined) {
        if (criteria.labelPage > 1) search.set("labelPage", String(criteria.labelPage));
        if (pagination && pagination.page > 1) search.set("page", String(pagination.page));
      }
    }
    if (mode === "calendar" && criteria.month) search.set("month", criteria.month);
    searchRequest.current++;
    startPageLoad(() => router.push(`/boards/${board.id}${search.size ? `?${search}` : ""}`));
  }

  useEffect(() => {
    if (pageBacked || initialView !== "board") return;
    const sync = () => setView(new URLSearchParams(location.search).get("view") === "calendar" ? "calendar" : "board");
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [initialView, pageBacked]);

  function selectView(mode: BoardMode) {
    if (mode === initialView) setView(mode);
    if (mode === "archive" || pageBacked || initialView !== "board") {
      if (savedSearch && view === "board" && mode !== "board") {
        const criteria = pendingSearch.current ?? {
          query: searchText.trim(), labelIds: pendingLabelIds.current, due: dueFilter || undefined,
          page: pagination?.page, labelPage: labelPagination?.page,
        };
        if (criteria.query || criteria.labelIds?.length || criteria.due ||
            (criteria.page ?? 1) > 1 || (criteria.labelPage ?? 1) > 1) savedSearch.current = criteria;
      }
      navigateBoard(mode);
    } else if (mode !== view) {
      const url = new URL(location.href);
      if (mode === "board") url.searchParams.delete("view");
      else url.searchParams.set("view", mode);
      if (url.href !== location.href) history.pushState(null, "", url);
      setView(mode);
    }
  }

  const refreshPage = () => { if (pageBacked) setRefreshWanted(true); };
  const runRefresh = useEffectEvent(() => {
    setRefreshWanted(false);
    if (searchedPage) loadSearchedPage({ ...searchedPage.pagination, labelPage: searchedPage.labelPagination.page });
    else startPageLoad(() => router.refresh());
  });
  useEffect(() => { if (refreshWanted && !pageLoading) runRefresh(); }, [refreshWanted, pageLoading]);

  function finishBusy() {
    busyRef.current = false;
    setBusy(false);
  }

  function closeTitleEditor() {
    setEditingTitle(false);
    setTitleError("");
    requestAnimationFrame(() => boardHeadingRef.current?.focus({ preventScroll: true }));
  }

  async function saveTitle(value: string) {
    const name = value.trim();
    if (!name) {
      setTitleError("Board name is required.");
      return;
    }
    if (name === boardName) return closeTitleEditor();
    if (!startBusy()) return;
    try {
      const updated = await apiRequest<{ name: string }>(`/api/boards/${board.id}`, {
        method: "PATCH", body: JSON.stringify({ name }),
      });
      setBoardName(updated.name);
      closeTitleEditor();
    } catch (failure) {
      setTitleError(failure instanceof Error ? failure.message : "Could not rename this board.");
    } finally {
      finishBusy();
    }
  }

  async function addList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newListName.trim();
    if (!name) {
      setError("List name is required.");
      return;
    }
    if (!startBusy()) return;
    setError("");
    try {
      const created = await apiRequest<BoardColumnView>(`/api/boards/${board.id}/lists`, { method: "POST", body: JSON.stringify({ name }) });
      setColumns((current) => [...current, { ...created, cards: [] }].sort((a, b) => a.position - b.position));
      setNewListName("");
      requestAnimationFrame(() => document.getElementById(`add-card-${created.id}`)?.focus());
      setShowAddList(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t create that list.");
    } finally {
      finishBusy();
    }
  }

  async function renameList(event: FormEvent<HTMLFormElement>, listId: string) {
    event.preventDefault();
    const name = renamingValue.trim();
    if (!name) {
      setError("List name is required.");
      return;
    }
    if (!startBusy()) return;
    setError("");
    try {
      await apiRequest(`/api/lists/${listId}`, { method: "PATCH", body: JSON.stringify({ name }) });
      setColumns((current) => current.map((column) => column.id === listId ? { ...column, name } : column));
      setRenamingId(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t rename that list.");
    } finally {
      finishBusy();
    }
  }

  async function deleteList(column: BoardColumnView) {
    if (!startBusy()) return;
    setError("");
    try {
      await apiRequest<void>(`/api/lists/${column.id}`, { method: "DELETE" });
      setColumns((current) => current.filter((item) => item.id !== column.id).map((item, position) => ({ ...item, position })));
      setDeleteTarget(null);
      if (pageBacked) refreshPage();
      else router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that list.");
    } finally {
      finishBusy();
    }
  }

  async function saveOrder(nextColumns: BoardColumnView[]) {
    if (!startBusy()) return;
    const previous = columns;
    setColumns(nextColumns.map((column, position) => ({ ...column, position })));
    setError("");
    try {
      await apiRequest(`/api/boards/${board.id}/lists/reorder`, { method: "POST", body: JSON.stringify({ listIds: nextColumns.map((column) => column.id) }) });
    } catch (requestError) {
      setColumns(previous);
      setError(requestError instanceof Error ? requestError.message : "We couldn’t save the list order.");
    } finally {
      finishBusy();
    }
  }

  function moveColumn(listId: string, targetIndex: number) {
    const sourceIndex = columns.findIndex((column) => column.id === listId);
    if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= columns.length || sourceIndex === targetIndex) return;
    const next = [...columns];
    const [moved] = next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, moved);
    void saveOrder(next);
  }

  function toggleCardComposer(listId: string, open: boolean) {
    setCardComposers((current) => ({ ...current, [listId]: { title: current[listId]?.title ?? "", open } }));
  }

  async function addCard(event: FormEvent<HTMLFormElement>, column: BoardColumnView) {
    event.preventDefault();
    const input = event.currentTarget.querySelector("input");
    function showError(message: string) {
      setCardErrors((current) => ({ ...current, [column.id]: message }));
      input?.focus();
    }
    const title = (cardComposers[column.id]?.title ?? "").trim();
    if (!title) return showError("Card title is required.");
    if (title.length > 200) return showError("Card title must be 200 characters or fewer.");
    if (!startBusy()) return;
    setCardErrors((current) => ({ ...current, [column.id]: "" }));
    setError("");
    try {
      const created = await apiRequest<{ id: string; title: string; description: string; dueDate: string | null }>(`/api/lists/${column.id}/cards`, { method: "POST", body: JSON.stringify({ title }) });
      if (pageBacked) refreshPage();
      else setColumns((current) => current.map((item) => item.id === column.id ? { ...item, cards: [...item.cards, { ...created, labels: [], checklistDone: 0, checklistTotal: 0, commentCount: 0 }] } : item));
      setCardComposers((current) => ({ ...current, [column.id]: { title: "", open: false } }));
      requestAnimationFrame(() => document.getElementById(`add-card-${column.id}`)?.focus());
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : "We couldn’t add that card.");
    } finally {
      finishBusy();
    }
  }

  function applyOptimisticMove(source: BoardColumnView[], cardId: string, destinationId: string, position: number) {
    const next = source.map((column) => ({ ...column, cards: [...column.cards] }));
    const sourceColumn = next.find((column) => column.cards.some((card) => card.id === cardId));
    const destination = next.find((column) => column.id === destinationId);
    if (!sourceColumn || !destination) return source;
    const sourceIndex = sourceColumn.cards.findIndex((card) => card.id === cardId);
    const [card] = sourceColumn.cards.splice(sourceIndex, 1);
    destination.cards.splice(Math.max(0, Math.min(position, destination.cards.length)), 0, card);
    return next;
  }

  async function moveCard(cardId: string, destinationId: string, position: number, anchor?: CardMoveAnchor | "end") {
    const target = columns.find((column) => column.id === destinationId);
    const absolutePosition = absoluteMoveControls && anchor === undefined;
    // Until the page is loaded again its cards may still show the order before the last move.
    if (anchor === undefined && !loadingPage && target?.cards.some((card,index)=>
      card.id===cardId && (absolutePosition?card.listIndex:index)===position)) return;
    if (busyRef.current) throw new Error("Another change is still saving. Please wait and try again.");
    const previous = columns;
    const next = absolutePosition ? previous : applyOptimisticMove(previous, cardId, destinationId, position);
    // A chosen list and position is complete without the page, so it does not wait for the last refresh. A drop does.
    if (!startBusy(anchor === undefined)) throw new Error("Another change is still saving. Please wait and try again.");
    setColumns(next);
    setError("");
    try {
      let relative = anchor;
      if (pageBacked && !relative && !absolutePosition) {
        const shown = target?.cards.filter((card) => card.id !== cardId) ?? [];
        const before = shown[position];
        const after = shown.at(-1);
        relative = before ? { cardId: before.id, side: "before" } : after ? { cardId: after.id, side: "after" } : undefined;
      }
      const move = !pageBacked || !relative ? { listId: destinationId, position }
        : relative !== "end" ? { listId: destinationId, placement: relative.side, anchorId: relative.cardId }
        : { listId: destinationId, placement: "end" };
      await apiRequest(`/api/cards/${cardId}/move`, {
        method: "POST", body: JSON.stringify(move), retryBoardBusy: true,
      });
      refreshPage();
    } catch (requestError) {
      setColumns(previous);
      const message = requestError instanceof Error ? requestError.message : "We couldn’t move that card.";
      setError(message);
      throw new Error(message);
    } finally {
      finishBusy();
    }
  }

  const dragPointerY = useRef<number | null>(null);

  function proposedInsertion(event: DragOverEvent | DragEndEvent) {
    if (!event.over || event.active.data.current?.type !== "card") return null;
    if (event.active.id === event.over.id) return null;
    const cardId = String(event.active.id);
    const listId = event.over.data.current?.listId as string | undefined;
    if (!listId) return null;
    const activeRect = event.active.rect.current.translated;
    // A card grabbed near its bottom can straddle the target midpoint.
    // Use the pointer for mouse and touch, and the translated center for keyboard moves.
    const center = dragPointerY.current ?? (activeRect ? activeRect.top + activeRect.height / 2 : event.over.rect.top);
    let after = center > event.over.rect.top + event.over.rect.height / 2;
    const scopedInsertion = (overId: string | null, after: boolean): (CardInsertion & { anchor: CardMoveAnchor | "end" }) | null => {
      const slot = cardInsertion(columns, filteredColumns, cardId, listId, overId, after);
      if (!slot) return null;
      const lastVisible = filteredColumns.find(column => column.id === listId)?.cards.filter(card => card.id !== cardId).at(-1)?.id;
      const anchor = slot.beforeId ? { cardId: slot.beforeId, side: "before" } as const
        : lastVisible ? { cardId: lastVisible, side: "after" } as const : "end";
      return { ...slot, anchor };
    };
    if (event.over.data.current?.type === "card") {
      const source = columns.find((column) => column.cards.some((card) => card.id === cardId));
      if (event.activatorEvent instanceof KeyboardEvent && source?.id === listId) after = source.cards.findIndex((card) => card.id === cardId) < source.cards.findIndex((card) => card.id === event.over?.id);
      return scopedInsertion(String(event.over.id), after);
    }
    const before = filteredColumns.find((column) => column.id === listId)?.cards.find((card) => {
      if (card.id === cardId) return false;
      const rect = document.getElementById(CARD_PREFIX + card.id)?.getBoundingClientRect();
      return rect && center < rect.top + rect.height / 2;
    });
    return scopedInsertion(before?.id ?? null, false);
  }

  function resetDrag() {
    dragActive.current = false;
    suppressClickUntil.current = Date.now() + 300;
    setDraggingCardId(null);
    setInsertion(null);
  }

  function finishDrag(event: DragEndEvent) {
    const destination = proposedInsertion(event);
    resetDrag();
    if (busyRef.current || !event.over) return;
    if (event.active.data.current?.type === "column") {
      moveColumn(event.active.data.current.listId, columns.findIndex((column) => column.id === event.over?.data.current?.listId));
    } else if (destination) {
      const cardId = String(event.active.id);
      void moveCard(cardId, destination.listId, destination.position, destination.anchor).catch(() => undefined);
    }
  }

  function updateCardFront(cardId: string, updates: Partial<BoardCardView> & { archived?: boolean }, createdLabel?: BoardCardView["labels"][number]) {
    const catalogChanged = Boolean(createdLabel);
    const localQuery = searchText.trim();
    const changesFilter = updates.title !== undefined || updates.description !== undefined
      || updates.dueDate !== undefined || updates.labels !== undefined;
    const pending = pendingSearch.current;
    if (pending && view === "board" && (catalogChanged || updates.archived || changesFilter)) {
      loadSearchedPage(pending);
    } else if (catalogChanged && !pageBacked && view === "board" && (localQuery || selectedLabelIds.length || dueFilter)) {
      loadSearchedPage({ query: localQuery, labelIds: selectedLabelIds, due: dueFilter || undefined, labelPage: labelPagination?.page });
    } else if (createdLabel && !pageBacked && boardLabels.length < labelsPerPage) {
      // Keep new labels available when Back restores the pre-drawer server snapshot.
      setCreatedLabels(current => [...current, createdLabel]);
    } else if (catalogChanged && labelPagination && !searchedPage) startPageLoad(() => router.refresh());
    else if (catalogChanged || updates.archived || (filteredPage && changesFilter)) refreshPage();
    if (updates.archived) {
      setNotice({ id: cardId, title: updates.title || "Card" });
      const source = columns.find((column) => column.cards.some((card) => card.id === cardId));
      const card = source?.cards.find((item) => item.id === cardId);
      if (card && source) {
        setArchivedCards((current) => [{ ...card, ...updates, listId: source.id, listName: source.name, archivedAt: new Date().toISOString() }, ...current.filter((item) => item.id !== cardId)]);
      }
    }
    if (!updates.archived) {
      setArchivedCards((current) => current.map((card) => card.id === cardId ? { ...card, ...updates } : card));
    }
    setColumns((current) => current.map((column) => ({
      ...column,
      cards: column.cards
        .filter((card) => !(card.id === cardId && updates.archived))
        .map((card) => card.id === cardId ? { ...card, ...updates } : card),
    })));
  }

  async function restoreCard(card: Pick<ArchivedCardView, "id" | "title">) {
    if (!startBusy()) return;
    setError("");
    try {
      const restored = await apiRequest<{ id: string; listId: string }>(`/api/cards/${card.id}`, { method: "POST" });
      setNotice({ id: card.id, title: card.title, restoredTo: columns.find(list => list.id === restored.listId)?.name ?? "Board" });
      const original = archivedCards.find(item => item.id === card.id);
      if (original) setColumns((current) => current.map((column) => column.id === restored.listId
        ? { ...column, cards: [...column.cards, original] }
        : column));
      setArchivedCards((current) => current.filter((item) => item.id !== card.id));
      if (!original) router.refresh();
      else refreshPage();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t restore that card.");
    } finally {
      finishBusy();
    }
  }

  async function permanentlyDeleteCard(card: ArchivedCardView) {
    if (!startBusy()) return;
    setError("");
    try {
      await apiRequest<void>(`/api/cards/${card.id}`, { method: "DELETE" });
      setArchivedCards((current) => current.filter((item) => item.id !== card.id));
      setDeleteTarget(null);
      refreshPage();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that card.");
    } finally {
      finishBusy();
    }
  }

  function formatDueDate(value: string) {
    const date = new Date(value);
    const now = new Date();
    const dueDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return {
      label: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(date),
      overdue: dueDay < today,
    };
  }

  function matchesDueFilter(card: BoardCardView) {
    if (!dueFilter) return true;
    if (dueFilter === "no-date") return card.dueDate === null;
    if (!card.dueDate) return false;
    const date = new Date(card.dueDate);
    const today = new Date();
    const dueDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    const todayDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (dueFilter === "overdue") return dueDay < todayDay;
    return dueDay >= todayDay && dueDay < todayDay + 7 * 24 * 60 * 60 * 1000;
  }

  const boardCards = columns.flatMap((column) => column.cards);
  const draggedCard = boardCards.find((card) => card.id === draggingCardId);
  const boardLabels = labelPagination && pageBacked ? searchedPage?.labels ?? initialLabels
    : Array.from(new Map([...initialLabels, ...createdLabels, ...boardCards.flatMap((card) => card.labels)].map((label) => [label.id, label])).values());
  const normalizedSearch = (pageBacked ? pagination?.query ?? "" : searchText.trim()).toLocaleLowerCase();
  const filteredColumns = columns.map((column) => ({
    ...column,
    cards: column.cards.filter((card) => {
      const matchesText = pageBacked || !normalizedSearch || `${card.title} ${card.description}`.toLocaleLowerCase().includes(normalizedSearch);
      const matchesLabels = pageBacked || selectedLabelIds.length === 0 ||
        selectedLabelIds.some((id) => card.labels.some((label) => label.id === id));
      return matchesText && matchesLabels && matchesDueFilter(card);
    }),
  }));
  const matchingCardCount = filteredColumns.reduce((count, column) => count + column.cards.length, 0);
  const hasFilters = Boolean(normalizedSearch || selectedLabelIds.length || dueFilter);
  const canClearFilters = hasFilters || Boolean(searchText.trim() || pendingSearch.current?.query);
  function changeLabels(labelIds: string[]) {
    if (labelIds.length > labelSelectionLimit) return;
    pendingLabelIds.current = labelIds;
    setSelectedLabelIds(labelIds);
    if (pageBacked) navigateBoard("board", { labelIds });
  }

  function changeDue(value: string) {
    const due = value === "overdue" || value === "week" || value === "no-date" ? value : "";
    if (pageBacked) navigateBoard("board", { due });
    else setDueFilter(due);
  }

  function clearFilters() {
    setSearchText("");
    pendingLabelIds.current = [];
    setSelectedLabelIds([]);
    setDueFilter("");
    if (filteredPage || pendingSearch.current || (pageBacked && loadingPage)) {
      if (searchedPage || pendingSearch.current) {
        // The card page is loaded by POST, so it cannot clear persisted URL filters.
        const address = new URL(window.location.href);
        const previous = address.search;
        for (const key of ["due", "labels", "page"]) address.searchParams.delete(key);
        if (address.search !== previous) window.history.replaceState(null, "", address);
      }
      navigateBoard("board", { query: "", labelIds: [], due: "" });
    }
  }

  function openCopiedBrief({ card, listId, position }: BriefCopyResult) {
    if (pageBacked) {
      refreshPage();
      setActiveCardId(card.id);
      return;
    }
    setColumns((current) => current.map((column) => {
      const nextCards = column.cards.filter((entry) => entry.id !== card.id);
      if (column.id === listId) nextCards.splice(position, 0, card);
      return { ...column, cards: nextCards };
    }));
    clearFilters();
    calendarTriggerRef.current = null;
    setView("board");
    setActiveCardId(card.id);
  }

  function restoreCardFocus(cardId: string) {
    const trigger = calendarTriggerRef.current;
    calendarTriggerRef.current = null;
    if (view === "calendar") {
      (trigger?.isConnected && trigger.getClientRects().length ? trigger : calendarHeadingRef.current)?.focus();
      return;
    }
    (document.getElementById(CARD_TRIGGER_PREFIX + cardId) ?? boardHeadingRef.current)?.focus();
  }

  function openListComposer() {
    setShowAddList(true);
    requestAnimationFrame(() => {
      const input = document.getElementById("new-list-name");
      input?.scrollIntoView({ block: "nearest", inline: "center" });
      input?.focus();
    });
  }

  const deletingList = deleteTarget?.kind === "list" ? deleteTarget.value : null;
  const archivedInList = deletingList ? (deletingList.archivedCount ?? 0) + archivedCards.filter(card => card.listId === deletingList.id).length : 0;
  const destination = columns.find(column => column.id !== deletingList?.id);
  const activeInList = deletingList?.activeCount ?? deletingList?.cards.length ?? 0;
  const archiveWarning = !archivedInList ? "No archived cards." : !destination
    ? `Create another list first to keep ${archivedInList} archived ${archivedInList === 1 ? "card" : "cards"}.`
    : `${archivedInList} archived ${archivedInList === 1 ? "card stays" : "cards stay"} in Archive under “${destination.name}”.`;
  const resultCount = paged && pagination?.total !== undefined ? pagination.total : matchingCardCount;
  const archiveTotal = paged && pagination?.total !== undefined ? pagination.total : archivedCards.length;
  const addListForm = showAddList && <form className="new-list-column" onSubmit={(event) => void addList(event)}><Label className="visually-hidden" htmlFor="new-list-name">New list name</Label><Input id="new-list-name" autoFocus value={newListName} onChange={(event) => setNewListName(event.target.value)} placeholder="Name your list" maxLength={120} required onKeyDown={(event) => { if (event.key === "Escape") setShowAddList(false); }} /><div className="inline-actions"><Button type="submit" disabled={busy}>Add list</Button><Button variant="ghost" type="button" onClick={() => setShowAddList(false)}>Cancel</Button></div></form>;

  return (
    <CalendarShell page={boardName} workspaceName={workspaceName} userId={viewerId} userName={userName} userEmail={userEmail}>
    <Tabs asChild className="gap-0" value={view} onValueChange={(value) => selectView(value as BoardMode)}><div className="board-page" onPointerDownCapture={() => { if (!dragActive.current) suppressClickUntil.current = 0; }} onKeyDownCapture={(event) => { if (!dragActive.current && event.key === "Enter") suppressClickUntil.current = 0; }}>
      <div data-page-heading="">
        <div className="min-w-0">
          {editingTitle && !archiveView ? <>
            <Input ref={titleInput} autoFocus aria-label="Board name" defaultValue={boardName} maxLength={120}
              className="board-title-input" readOnly={saving} aria-invalid={Boolean(titleError)}
              onFocus={event => event.currentTarget.select()} onChange={() => setTitleError("")}
              onBlur={event => { if (titleInput.current && !busy) void saveTitle(event.currentTarget.value); }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || busy) return;
                if (event.key === "Escape") closeTitleEditor();
                if (event.key === "Enter") { event.preventDefault(); void saveTitle(event.currentTarget.value); }
              }} />
            {titleError && <span role="alert" className="text-sm text-destructive">{titleError}</span>}
          </> : <h1 ref={boardHeadingRef} tabIndex={archiveView ? -1 : 0}
            title={archiveView ? undefined : "Double-click or press Enter to rename"}
            onDoubleClick={() => { if (!archiveView && !busy) setEditingTitle(true); }}
            onKeyDown={event => { if (!archiveView && !busy && event.key === "Enter") setEditingTitle(true); }}>
            {archiveView ? `Archive · ${boardName}` : boardName}
          </h1>}
          <p>{archiveView ? `${archiveTotal} archived ${archiveTotal === 1 ? "card" : "cards"}` :
            `${columns.length} ${columns.length === 1 ? "list" : "lists"} · ${resultCount}${hasFilters ? " matching" : ""} ${resultCount === 1 ? "card" : "cards"}`}</p>
        </div>
        <div data-heading-actions="">
          {archiveView ? <Button variant="outline" type="button" onClick={() => selectView("board")}><ArrowLeft aria-hidden="true" />Back to board</Button>
            : <>{view === "board" && <Button variant="outline" type="button"
              aria-label={paged ? "Archive" : `Archive (${(searchedPage?.archivedCount ?? initialArchivedCount) + archivedCards.length})`}
              onClick={() => selectView("archive")}><Archive aria-hidden="true" />Archive</Button>}
            <ReviewerAccessPanel boardId={board.id} initialReviewer={initialReviewer} /></>}
        </div>
      </div>

      {!archiveView && <div data-list-tools="">
          <TabsList aria-label="Board view" className="shrink-0">
            <TabsTrigger value="board"><LayoutList aria-hidden="true" />Board</TabsTrigger>
            <TabsTrigger value="calendar"><CalendarDays aria-hidden="true" />Calendar</TabsTrigger>
          </TabsList>
          {view === "calendar" && <Button variant="outline" type="button" onClick={() => {
            if (savedSearch) savedSearch.current = null;
            if (pageBacked) {
              router.push(`/boards/${board.id}?due=no-date`);
            } else {
              clearFilters();
              setDueFilter("no-date");
              setView("board");
            }
          }}>View unscheduled cards</Button>}
          {view === "board" && <>
              <div className="labels-filter"><Label className="sr-only" id="labels-filter-label" htmlFor="labels-filter-trigger">Labels</Label><DropdownMenu><DropdownMenuTrigger asChild><button type="button" id="labels-filter-trigger" data-slot="select-trigger" data-field-trigger="" data-size="default" className={`${selectTriggerClass} w-full`} aria-labelledby="labels-filter-label labels-filter-trigger">{selectedLabelIds.length ? `${selectedLabelIds.length} selected` : "All labels"}<ChevronDown data-chevron="" aria-hidden="true" className="size-4" /></button></DropdownMenuTrigger><DropdownMenuContent align="start">
                {boardLabels.length === 0 && <DropdownMenuItem disabled>No labels</DropdownMenuItem>}
                {boardLabels.map((label) => <DropdownMenuCheckboxItem key={label.id} checked={selectedLabelIds.includes(label.id)} disabled={selectedLabelIds.length >= labelSelectionLimit && !selectedLabelIds.includes(label.id)} onSelect={(event) => event.preventDefault()} onCheckedChange={(checked) => changeLabels(checked ? [...pendingLabelIds.current, label.id] : pendingLabelIds.current.filter((id) => id !== label.id))}><span className="label-dot" style={{ backgroundColor: label.color }} />{label.name}</DropdownMenuCheckboxItem>)}
                {labelPagination && (labelPagination.page > 1 || labelPagination.hasNext) && <>
                  <DropdownMenuSeparator />
                  {labelPagination.page > 1 && <DropdownMenuItem disabled={loadingPage} onSelect={(event) => { event.preventDefault(); navigateBoard("board", { labelPage: labelPagination.page - 1 }); }}>Previous labels</DropdownMenuItem>}
                  {labelPagination.hasNext && <DropdownMenuItem disabled={loadingPage} onSelect={(event) => { event.preventDefault(); navigateBoard("board", { labelPage: labelPagination.page + 1 }); }}>Next labels</DropdownMenuItem>}
                </>}
                {selectedLabelIds.length > 0 && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => changeLabels([])}>Clear labels</DropdownMenuItem></>}
              </DropdownMenuContent></DropdownMenu></div>
              <Label className="due-filter"><span className="sr-only">Due date</span><SelectField value={dueFilter || "any"} onValueChange={changeDue}><SelectItem value="any">Any date</SelectItem><SelectItem value="overdue">Overdue</SelectItem><SelectItem value="week">Due this week</SelectItem><SelectItem value="no-date">No due date</SelectItem></SelectField></Label>
              {canClearFilters && <Button variant="ghost" size="icon" aria-label="Clear filters" title="Clear filters" type="button" onClick={clearFilters}><X aria-hidden="true" /><span aria-hidden="true" className="md:hidden">Clear filters</span></Button>}
            <form data-list-search="" role="search" onSubmit={(event) => { event.preventDefault(); if (pageBacked) navigateBoard("board", { query: searchText.trim() }); }}>
              <Search aria-hidden="true" />
              <Input type="search" aria-label="Search cards" value={searchText} onChange={(event) => setSearchText(event.target.value)} maxLength={200} placeholder={pageBacked ? "Search cards, then Enter" : "Search cards"} />
            </form>
          </>}
      </div>}

      {error && <p className="app-error" role="alert">{error}</p>}

      {notice && <div role="status" className="board-notice">
        <span className="min-w-0 flex-1 break-words">{notice.title} · {notice.restoredTo ? `Restored to ${boardName} / ${notice.restoredTo}` : `Archived in ${boardName}`}</span>
        {notice.restoredTo ? <Button size="sm" variant="outline" onClick={() => {
          if (archiveView) router.push(`/boards/${board.id}?card=${notice.id}`);
          else setActiveCardId(notice.id);
          setNotice(null);
        }}>View card</Button> : <Button size="sm" variant="outline" disabled={busy} onClick={() => void restoreCard(notice)}>Undo</Button>}
        <Button size="icon-sm" variant="ghost" aria-label="Dismiss confirmation" onClick={() => setNotice(null)}><X aria-hidden="true" /></Button>
      </div>}
      {archiveView ? <section data-panel="" className="archive-view" aria-label="Archived cards">
        {archivedCards.length === 0 ? <Empty data-empty-state="initial"><EmptyHeader>
          <EmptyMedia aria-hidden="true"><Archive /></EmptyMedia>
          <EmptyTitle>{paged ? "No archived cards on this page" : "No archived cards yet"}</EmptyTitle>
          <EmptyDescription>Cards you archive are kept here. You can restore them anytime.</EmptyDescription>
        </EmptyHeader></Empty> : archivedCards.map((card) => <article className="archive-card" key={card.id}>
          <div><h2>{card.title}</h2><p>{card.listName} · Archived {card.archivedAt ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" }).format(new Date(card.archivedAt)) : "date unavailable"}</p>{card.description && <p className="line-clamp-2">{card.description}</p>}</div>
          <div><Button variant="outline" type="button" disabled={busy} onClick={() => void restoreCard(card)}>{busy ? "Saving…" : "Restore"}</Button><Button variant="ghost" className="text-destructive hover:text-destructive" type="button" disabled={busy} onClick={(event) => { deleteFocusRef.current = event.currentTarget; setError(""); setDeleteTarget({ kind: "card", value: card }); }}>Delete permanently</Button></div>
        </article>)}
      </section> : view === "calendar" ? <TabsContent value="calendar" className="contents"><BoardCalendar monthTotal={pagination?.month ? pagination.total : undefined} columns={columns} headingRef={calendarHeadingRef} selectedMonth={pagination?.month}
        onMonthChange={pageBacked ? (month) => navigateBoard("calendar", { month }) : undefined} onOpen={(id, trigger) => {
        calendarTriggerRef.current = trigger;
        setActiveCardId(id);
      }} /></TabsContent> : <TabsContent value="board" className="contents">
      {hasFilters && matchingCardCount === 0 && <div className="filter-empty" role="status"><span>{paged && pagination?.total ? "No matches on this page. Try another page." : "No cards match your filters."}</span>
        <div className="filter-chips">
          {normalizedSearch && <Button variant="secondary" size="sm" onClick={() => {
            setSearchText("");
            if (pageBacked) navigateBoard("board", { query: "" });
          }}><span className="sr-only">Remove search </span><span className="truncate">{pageBacked ? pagination?.query : searchText}</span> ×</Button>}
          {selectedLabelIds.map((id, index) => <Button key={id} variant="secondary" size="sm" onClick={() => changeLabels(selectedLabelIds.filter(value => value !== id))}>
            <span className="sr-only">Remove label </span><span className="truncate">{boardLabels.find(label => label.id === id)?.name ?? `Label ${index + 1}`}</span> ×
          </Button>)}
          {dueFilter && <Button variant="secondary" size="sm" onClick={() => changeDue("any")}><span className="sr-only">Remove </span>{dueFilter === "week" ? "Due this week" : dueFilter === "overdue" ? "Overdue" : "No due date"} ×</Button>}
        </div><Button variant="outline" size="sm" type="button" onClick={clearFilters}>Clear filters</Button></div>}
      <section className="board-scroll" aria-label={`${boardName} lists`}>
        {columns.length === 0 ? <div data-panel=""><Empty data-empty-state="initial">
          <EmptyHeader>
            <EmptyMedia aria-hidden="true"><LayoutList /></EmptyMedia>
            <EmptyTitle>No lists yet</EmptyTitle>
            <EmptyDescription>Add a list to start organizing your cards.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{addListForm || <Button autoFocus type="button" disabled={busy} onClick={openListComposer}><Plus aria-hidden="true" />Add a list</Button>}</EmptyContent>
        </Empty></div> : <div className="list-track">
          <DndContext id={dndContextId} sensors={sensors} collisionDetection={(args) => {
            dragPointerY.current = args.pointerCoordinates?.y ?? null;
            return boardCollision(args);
          }} onDragStart={(event) => { dragActive.current = true; setDraggingCardId(event.active.data.current?.type === "card" ? String(event.active.id) : null); }} onDragMove={(event) => setInsertion(proposedInsertion(event))} onDragOver={(event) => setInsertion(proposedInsertion(event))} onDragCancel={resetDrag} onDragEnd={finishDrag}>
            <SortableContext items={columns.map((column) => `column:${column.id}`)} strategy={horizontalListSortingStrategy}>
            {filteredColumns.map((column, index) => (
              <SortableColumn key={column.id} column={column} busy={busy}>
                <header className="list-header">
                  {renamingId === column.id ? <form className="list-rename-form" onSubmit={(event) => void renameList(event, column.id)}><Label className="visually-hidden" htmlFor={`list-name-${column.id}`}>List name</Label><Input id={`list-name-${column.id}`} autoFocus maxLength={120} disabled={busy} value={renamingValue} onChange={(event) => setRenamingValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setRenamingId(null); }} /><Button variant="ghost" size="icon" type="submit" disabled={busy} aria-label="Save list name"><Check aria-hidden="true" /></Button></form> : <h2>{column.name}</h2>}
                  <span className="list-count">{column.cards.length}</span>
                  <DropdownMenu open={openMenuId === column.id} onOpenChange={(open) => setOpenMenuId(open ? column.id : null)}>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" type="button" disabled={busy} id={`list-menu-trigger-${column.id}`} aria-label={`Actions for ${column.name}`} aria-controls={`list-menu-${column.id}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" id={`list-menu-${column.id}`} onCloseAutoFocus={(event) => { if (showAddList || deleteTarget || renamingId === column.id) event.preventDefault(); }}>
                      <DropdownMenuItem onSelect={() => { setRenamingId(column.id); setRenamingValue(column.name); setError(""); }}><Pencil aria-hidden="true" />Rename list</DropdownMenuItem>
                      <DropdownMenuItem onSelect={openListComposer}><Plus aria-hidden="true" />Add a list</DropdownMenuItem>
                      <DropdownMenuItem disabled={index === 0 || busy} onSelect={() => moveColumn(column.id, index - 1)}><ArrowLeft aria-hidden="true" />Move left</DropdownMenuItem>
                      <DropdownMenuItem disabled={index === columns.length - 1 || busy} onSelect={() => moveColumn(column.id, index + 1)}><ArrowRight aria-hidden="true" />Move right</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => { deleteFocusRef.current = document.getElementById(`list-menu-trigger-${column.id}`); setError(""); setDeleteTarget({ kind: "list", value: column }); }}><Trash2 aria-hidden="true" />Delete list</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </header>

                <DroppableCardStack column={column}>
                  <SortableContext id={column.id} items={column.cards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
                    {column.cards.map((card) => <div className="card-position" key={card.id}>{insertion?.listId === column.id && insertion.beforeId === card.id && <div className="card-insertion-slot" data-drop-slot="ready" data-target="true" role="status" aria-label={`Drop before ${card.title}`} />}<SortableCard card={card} column={columns[index]} columns={columns} busy={busy} suppressOpen={() => dragActive.current || Date.now() < suppressClickUntil.current} onOpen={() => setActiveCardId(card.id)} onMove={moveCard} formatDueDate={formatDueDate} /></div>)}
                  </SortableContext>
                  {insertion?.listId === column.id && insertion.beforeId === null && <div className="card-position insertion-end"><div className="card-insertion-slot" data-drop-slot="ready" data-target="true" role="status" aria-label={`Drop at end of ${column.name}`} /></div>}
                  {column.cards.length === 0 && <span className="empty-drop-hint">{hasFilters && columns[index]?.cards.length ? "No matching cards" : paged ? "No cards on this page" : "No cards yet"}</span>}
                </DroppableCardStack>

                {cardComposers[column.id]?.open ? <form className="add-card-form" onSubmit={(event) => void addCard(event, column)}>
                  <Label className="visually-hidden" htmlFor={`new-card-${column.id}`}>New card title in {column.name}</Label>
                  <Input
                    id={`new-card-${column.id}`} className="bg-background"
                    autoFocus
                    onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest" })}
                    readOnly={busy}
                    value={cardComposers[column.id]?.title ?? ""}
                    aria-invalid={cardErrors[column.id] ? true : undefined}
                    aria-describedby={cardErrors[column.id] ? `new-card-error-${column.id}` : undefined}
                    onChange={(event) => {
                      setCardComposers((current) => ({ ...current, [column.id]: { title: event.target.value, open: true } }));
                      if (cardErrors[column.id]) setCardErrors((current) => ({ ...current, [column.id]: "" }));
                    }}
                    placeholder="Add a card…"
                  />
                  {cardErrors[column.id] && <span id={`new-card-error-${column.id}`} className="text-sm text-destructive" role="alert">{cardErrors[column.id]}</span>}
                  <div className="inline-actions"><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save card"}</Button><Button variant="ghost" type="button" disabled={busy} onClick={() => { toggleCardComposer(column.id, false); requestAnimationFrame(() => document.getElementById(`add-card-${column.id}`)?.focus()); }}>Cancel</Button></div>
                </form> : <Button id={`add-card-${column.id}`} variant="ghost" className="add-card-button" disabled={busy} onClick={() => toggleCardComposer(column.id, true)}><Plus aria-hidden="true" />Add card</Button>}
              </SortableColumn>
            ))}
            </SortableContext>
            <DragOverlay>{draggedCard && <Card aria-hidden="true" className="task-card drag-card-preview">{draggedCard.labels.length > 0 && <CardLabels labels={draggedCard.labels} />}<CardText card={draggedCard} due={draggedCard.dueDate ? formatDueDate(draggedCard.dueDate) : null} /></Card>}</DragOverlay>
          </DndContext>

          {addListForm}
          {!showAddList && <Button variant="ghost" className="add-list-tile" type="button" onClick={openListComposer}><Plus aria-hidden="true" />Add a list</Button>}
        </div>}
      </section>
      </TabsContent>}
      {pagination && <BoardPagination {...pagination} view={view}
        onPageChange={searchedPage ? page => navigateBoard("board", { page }) : undefined} />}

      {activeCardId && <CardDetail viewerId={viewerId} viewerName={userName} key={activeCardId} boardId={board.id} cardId={activeCardId} columns={columns} absoluteOrdering={absoluteMoveControls} onClose={() => setActiveCardId(null)} onRestoreFocus={() => restoreCardFocus(activeCardId)} onCardChange={updateCardFront} onMove={moveCard} onBriefCopied={openCopiedBrief} />}
      <ConfirmDelete onRestoreFocus={() => { (deleteFocusRef.current?.isConnected ? deleteFocusRef.current : boardHeadingRef.current)?.focus(); }} open={Boolean(deleteTarget)} confirmDisabled={!!archivedInList && !destination} title={deleteTarget ? `Delete “${deleteTarget.kind === "list" ? deleteTarget.value.name : deleteTarget.value.title}”?` : "Delete?"} description={deletingList
        ? `This permanently deletes the list and all its active cards, including cards on other pages (${activeInList} total). ${archiveWarning} This cannot be undone.`
        : deleteTarget?.kind === "card" ? `This permanently deletes 1 card, ${deleteTarget.value.checklistTotal} checklist items and ${deleteTarget.value.commentCount} comments. This cannot be undone.` : ""} busy={busy} error={error} onCancel={() => setDeleteTarget(null)} onConfirm={() => { if (deleteTarget?.kind === "list") void deleteList(deleteTarget.value); else if (deleteTarget) void permanentlyDeleteCard(deleteTarget.value); }} />
    </div></Tabs></CalendarShell>
  );
}
