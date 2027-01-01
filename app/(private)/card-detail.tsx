"use client";

import { Label } from "@/components/ui/label";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select-field";
import { SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { startTransition, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SaveStatus } from "@/components/ui/save-status";
import { Skeleton } from "@/components/ui/skeleton";
import { CardDetailSkeleton } from "@/components/loading-states";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Archive, Copy, Pencil, MoreHorizontal, Plus, X } from "lucide-react";
import { BriefCopyForm } from "./brief-copy-form";
import { apiRequest } from "./client-api";
import type { LabelPage } from "@/lib/label-pages";
import type { BoardCardView, BoardColumnView } from "./board-client";

type DetailCard = BoardCardView & { description: string; listId: string; archived: boolean; movement?: { position: number; counts: Record<string,number> } };
type ChecklistItem = { id: string; text: string; done: boolean; position: number };
type CardComment = { id: string; authorId: string; authorName: string; text: string; createdAt: string };
type BoardLabel = { id: string; name: string; color: string };
type LabelCatalog = LabelPage<BoardLabel> & { exact: BoardLabel | null };

function searchLabels(catalogUrl: string, page: number, query: string) {
  return apiRequest<LabelCatalog>(`${catalogUrl}/search?page=${page}`, {
    method: "POST", body: JSON.stringify({ query: query || undefined }),
  });
}

type TextField = "title" | "description";

export function CardCommentList({ comments, reviewOnly, saving, onDelete }: {
  comments: CardComment[];
  reviewOnly: boolean;
  saving: boolean;
  onDelete: (comment: CardComment) => void;
}) {
  return (
    <div className="comment-list">
      {comments.map((comment) => (
        <article className="comment-item" key={comment.id}>
          <div className="comment-byline">
            <strong>{comment.authorName}</strong>
            <time dateTime={comment.createdAt}>{new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }).format(new Date(comment.createdAt))}</time>
            {!reviewOnly && <Button variant="ghost" className="button-quiet danger-text text-destructive hover:text-destructive" type="button" disabled={saving} onClick={() => onDelete(comment)}>Delete</Button>}
          </div>
          <p>{comment.text}</p>
        </article>
      ))}
    </div>
  );
}

export type BriefCopyResult = { card: BoardCardView; listId: string; position: number };

// Keep unsubmitted text in this tab only. A card can be opened by different accounts.
const temporaryDrafts = new Map<string, string>();

function useCardDraft(key: string) {
  const [text, setText] = useState("");
  useLayoutEffect(() => {
    if (temporaryDrafts.has(key)) {
      setText(temporaryDrafts.get(key) ?? "");
      return;
    }
    try { setText(sessionStorage.getItem(key) ?? ""); }
    catch { setText(""); }
  }, [key]);
  function update(value: string) {
    setText(value);
    try {
      if (value) sessionStorage.setItem(key, value);
      else sessionStorage.removeItem(key);
      temporaryDrafts.delete(key);
    } catch {
      temporaryDrafts.set(key, value);
    }
  }
  return [text, update] as const;
}

type Props = {
  viewerId: string;
  boardId: string;
  cardId: string;
  columns: BoardColumnView[];
  onClose: () => void;
  onRestoreFocus?: () => void;
  reviewOnly?: boolean;
  absoluteOrdering?: boolean;
  onCardChange?: (cardId: string, updates: Partial<BoardCardView> & { archived?: boolean }, createdLabel?: BoardLabel) => void;
  onBriefCopied?: (result: BriefCopyResult) => void;
  onMove?: (cardId: string, listId: string, position: number) => Promise<void>;
};

export function CardDetail({ viewerId, boardId, cardId, columns, onClose, onRestoreFocus, onCardChange, onMove, onBriefCopied, reviewOnly = false, absoluteOrdering = false }: Props) {
  const [card, setCard] = useState<DetailCard | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [editing, setEditing] = useState<Partial<Record<TextField, boolean>>>({});
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<CardComment[]>([]);
  const [assignmentPage, setAssignmentPage] = useState({ page: 1, labels: [] as BoardLabel[], hasNext: false });
  const assignedLabels = assignmentPage.labels;
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalog, setCatalog] = useState<(LabelCatalog & { page: number; query: string }) | null>(null);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [copying, setCopying] = useState(false);
  const editingFromMenu = useRef(false);
  const [labelStatus, setLabelStatus] = useState("");
  const [removal, setRemoval] = useState<
    { kind: "Checklist item"; item: ChecklistItem } | { kind: "Comment"; item: CardComment } | null
  >(null);
  const openingCopy = useRef(false);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const descriptionRef = useRef<HTMLButtonElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const labelQueryVersion = useRef(0);
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState("#52765c");
  const query = newLabelName.trim();
  const catalogUrl = `/api/boards/${boardId}/labels`;
  const assignmentsUrl = `/api/cards/${cardId}/labels`;
  const draftKey = `cadence-draft:${viewerId}:${cardId}`;
  const [newItem, setNewItem] = useCardDraft(draftKey + ":item");
  const [newComment, setNewComment] = useCardDraft(draftKey + ":comment");
  const [selectedList, setSelectedList] = useState("");
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const [movement, setMovement] = useState<DetailCard["movement"]>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const savingRef = useRef(false);
  const [pendingTextCount, setPendingTextCount] = useState(0);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const [textErrors, setTextErrors] = useState<Partial<Record<TextField, string>>>({});
  const textQueue = useRef(Promise.resolve());
  const onSavedCardChange = useRef(onCardChange);
  useLayoutEffect(() => { onSavedCardChange.current = onCardChange; }, [onCardChange]);
  const savedText = useRef<Record<TextField, string>>({ title: "", description: "" });
  const queuedText = useRef<Partial<Record<TextField, { value: string }>>>({});
  const failedText = useRef(new Set<TextField>());
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  function startSaving() {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setError("");
    return true;
  }

  function finishSaving() {
    savingRef.current = false;
    setSaving(false);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      apiRequest<DetailCard>(`/api/cards/${cardId}`),
      apiRequest<ChecklistItem[]>(`/api/cards/${cardId}/checklist`),
      apiRequest<CardComment[]>(`/api/cards/${cardId}/comments`),
      apiRequest<LabelPage<BoardLabel>>(`${assignmentsUrl}?page=1`),
    ]).then(([loadedCard, loadedItems, loadedComments, loadedLabels]) => {
      if (!active) return;
      if (!columns.some(list => list.id === loadedCard.listId) || loadedCard.archived) {
        throw new Error("Card unavailable. Check your account or ask the person who shared the link.");
      }
      setCard(loadedCard);
      savedText.current = { title: loadedCard.title, description: loadedCard.description };
      setTitleDraft(loadedCard.title);
      setDescriptionDraft(loadedCard.description);
      setItems(loadedItems);
      setItemDrafts({});
      setComments(loadedComments);
      setAssignmentPage({ page: 1, ...loadedLabels });
      setSelectedList(loadedCard.listId);
      setSelectedPosition(null);
      setLoading(false);
    }).catch((requestError) => {
      if (!active) return;
      setError(requestError instanceof Error ? requestError.message : "We couldn’t load this card.");
      setLoading(false);
    });
    return () => { active = false; };
  }, [assignmentsUrl, cardId, reviewOnly]);

  useEffect(() => {
    if (reviewOnly) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await searchLabels(catalogUrl, catalogPage, query);
        if (active) setCatalog({ ...result, page: catalogPage, query });
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : "We couldn’t load labels.");
      }
    }, query ? 150 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [catalogUrl, catalogPage, catalogRevision, query, reviewOnly]);

  useEffect(() => {
    let active = true;
    setMovement(undefined);
    setSelectedPosition(null);
    if (absoluteOrdering && !loading && !reviewOnly) {
      apiRequest<DetailCard>(`/api/cards/${cardId}?moveOrder=1`).then((result) => {
        if (active) setMovement(result.movement);
      }).catch((requestError) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "We couldn’t load card positions.");
      });
    }
    return () => { active = false; };
  }, [absoluteOrdering, cardId, loading, reviewOnly]);

  useEffect(() => {
    closeRef.current?.focus();
  }, [loading]);

  function reflectChecklist(nextItems: ChecklistItem[]) {
    onCardChange?.(cardId, { checklistDone: nextItems.filter((item) => item.done).length, checklistTotal: nextItems.length });
  }

  async function saveCardField<K extends "dueDate" | "archived">(field: K, value: DetailCard[K]) {
    if (!card || !startSaving()) return;
    const previous = card[field];
    setCard((current) => current ? { ...current, [field]: value } : current);
    try {
      const saved = await apiRequest<DetailCard>(`/api/cards/${cardId}`, {
        method: "PATCH", body: JSON.stringify({ [field]: value }), retryBoardBusy: true,
      });
      setCard((current) => current ? { ...current, [field]: saved[field] } : current);
      if (field === "dueDate") onCardChange?.(cardId, { dueDate: saved.dueDate });
      if (field === "archived") {
        onCardChange?.(cardId, { archived: saved.archived, title: saved.title, description: saved.description });
        if (saved.archived) onClose();
      }
    } catch (requestError) {
      setCard((current) => current ? { ...current, [field]: previous } : current);
      setError(requestError instanceof Error ? requestError.message : "We couldn’t save that change.");
    } finally {
      finishSaving();
    }
  }

  function saveTextOnBlur(field: TextField) {
    if (!card || reviewOnly) return;
    const value = (field === "title" ? titleDraft : descriptionDraft).trim();
    if (field === "title" && (!value || value.length > 200)) {
      const message = !value ? "Card title is required." : "Card title must be 200 characters or fewer.";
      failedText.current.add(field);
      setTextErrors((current) => ({ ...current, title: message }));
      return false;
    }

    const lastValue = queuedText.current[field]?.value ?? savedText.current[field];
    if (value === lastValue) {
      if (!queuedText.current[field]) {
        failedText.current.delete(field);
        setTextErrors((current) => ({ ...current, [field]: undefined }));
      }
      return;
    }

    // Serialize text edits without disabling the control the user tabs to next.
    const change = { value };
    queuedText.current[field] = change;
    setPendingTextCount((count) => count + 1);
    setTextErrors((current) => ({ ...current, [field]: undefined }));
    textQueue.current = textQueue.current.then(async () => {
      try {
        const saved = await apiRequest<DetailCard>(`/api/cards/${cardId}`, {
          method: "PATCH", body: JSON.stringify({ [field]: value }), retryBoardBusy: true,
        });
        savedText.current[field] = saved[field];
        failedText.current.delete(field);
        setCard((current) => current ? { ...current, [field]: saved[field] } : current);
        onSavedCardChange.current?.(cardId, { [field]: saved[field] });
      } catch (requestError) {
        if (queuedText.current[field] === change) {
          failedText.current.add(field);
          const message = requestError instanceof Error ? requestError.message : "We couldn’t save that change.";
          setTextErrors((current) => ({ ...current, [field]: message }));
        }
      } finally {
        if (queuedText.current[field] === change) delete queuedText.current[field];
        setPendingTextCount((count) => count - 1);
      }
    });
  }

  // Delay the write so Undo preserves the original record, author and ordering.
  async function commitRemoval() {
    if (!removal) return true;
    if (savingRef.current) return false;
    setRemoval(null);
    return removal.kind === "Comment"
      ? deleteComment(removal.item)
      : deleteChecklistItem(removal.item);
  }

  const expireRemoval = useEffectEvent(() => {
    if (savingRef.current) return false;
    void commitRemoval();
    return true;
  });
  useEffect(() => {
    if (!removal) return;
    function expire() {
      if (!expireRemoval()) timer = window.setTimeout(expire, 200);
    }
    let timer = window.setTimeout(expire, 6000);
    return () => window.clearTimeout(timer);
  }, [removal]);

  const closeFromHistory = useEffectEvent(() => { void requestClose(); });
  useEffect(() => {
    const close = () => closeFromHistory();
    window.addEventListener("cadence:close-card", close);
    return () => window.removeEventListener("cadence:close-card", close);
  }, []);

  const [linkStatus, setLinkStatus] = useState("");
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/boards/${boardId}?card=${cardId}`);
      setLinkStatus("Link copied · Access unchanged");
    } catch { setLinkStatus("Copy the link from your address bar."); }
  }

  const [exiting, setExiting] = useState(false);
  async function requestClose() {
    if (closingRef.current || savingRef.current) return;
    if (removal && !(await commitRemoval())) return;
    closingRef.current = true;
    setClosing(true);
    // Escape does not blur a field before closing the editor.
    const validTitle = saveTextOnBlur("title");
    saveTextOnBlur("description");
    await textQueue.current;
    closingRef.current = false;
    setClosing(false);
    if (validTitle !== false && !failedText.current.size) setExiting(true);
  }

  async function copyBrief(title: string, listId: string, requestId: string) {
    if (!startSaving()) return;
    try {
      saveTextOnBlur("description");
      await textQueue.current;
      if (failedText.current.has("description")) throw new Error("Save the description before copying the brief.");
      const result = await apiRequest<BriefCopyResult>(`/api/cards/${cardId}/copy`, {
        method: "POST", body: JSON.stringify({ title, listId, requestId }), retryBoardBusy: true,
      });
      onBriefCopied?.(result);
    } finally {
      finishSaving();
    }
  }

  async function loadAssignmentPage(page: number) {
    const result = await apiRequest<LabelPage<BoardLabel>>(`${assignmentsUrl}?page=${page}`);
    setAssignmentPage({ page, ...result });
    return result.labels;
  }

  async function browseAssignments(page: number) {
    if (!startSaving()) return;
    try {
      await loadAssignmentPage(page);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t load labels.");
    } finally {
      finishSaving();
    }
  }

  async function changeAssignment(label: BoardLabel, remove: boolean) {
    await apiRequest(assignmentsUrl, {
      method: remove ? "DELETE" : "POST",
      body: JSON.stringify({ labelId: label.id }),
    });
    setLabelStatus(`${label.name} ${remove ? "removed" : "added"}`);
  }

  async function saveAssignment(label: BoardLabel, remove = false) {
    if (!startSaving()) return;
    try {
      await changeAssignment(label, remove);
      const labels = await loadAssignmentPage(1);
      onCardChange?.(cardId, { labels });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t update labels.");
    } finally {
      finishSaving();
    }
  }

  async function submitLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query || !startSaving()) return;
    const version = labelQueryVersion.current;
    try {
      // Resolve the submitted text even if suggestions are still loading.
      const { exact: existing } = await searchLabels(catalogUrl, 1, query);
      if (version !== labelQueryVersion.current) return;
      let createdLabel: BoardLabel | undefined;
      if (existing) {
        if (assignedLabels.some(label => label.id === existing.id)) return;
        await changeAssignment(existing, false);
      } else {
        createdLabel = await apiRequest<BoardLabel>(catalogUrl, {
          method: "POST",
          body: JSON.stringify({ name: query, color: newLabelColor, cardId }),
        });
        setLabelStatus(`${createdLabel.name} added`);
        setCatalogRevision(current => current + 1);
      }
      tagRef.current?.blur();
      updateLabelQuery("");
      const labels = await loadAssignmentPage(1);
      onCardChange?.(cardId, { labels }, createdLabel);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t save that label.");
    } finally {
      finishSaving();
    }
  }

  function updateLabelQuery(value: string) {
    labelQueryVersion.current++;
    setCatalogPage(1);
    setNewLabelName(value);
  }

  async function addChecklistItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = newItem.trim();
    if (!text) return;
    if (!startSaving()) return;
    try {
      const created = await apiRequest<ChecklistItem>(`/api/cards/${cardId}/checklist`, { method: "POST", body: JSON.stringify({ text }) });
      const next = [...items, created];
      setItems(next);
      reflectChecklist(next);
      setNewItem("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t add that checklist item.");
    } finally {
      finishSaving();
    }
  }

  async function updateChecklistItem(item: ChecklistItem, updates: Partial<ChecklistItem>) {
    if (!startSaving()) return;
    const previous = items;
    const next = items.map((current) => current.id === item.id ? { ...current, ...updates } : current);
    setItems(next);
    reflectChecklist(next);
    try {
      await apiRequest(`/api/checklist-items/${item.id}`, { method: "PATCH", body: JSON.stringify(updates) });
      if ("text" in updates) setItemDrafts((current) => { const nextDrafts = { ...current }; delete nextDrafts[item.id]; return nextDrafts; });
    } catch (requestError) {
      setItems(previous);
      setItemDrafts((current) => { const nextDrafts = { ...current }; delete nextDrafts[item.id]; return nextDrafts; });
      reflectChecklist(previous);
      setError(requestError instanceof Error ? requestError.message : "We couldn’t update that checklist item.");
    } finally {
      finishSaving();
    }
  }

  async function deleteChecklistItem(item: ChecklistItem) {
    if (!startSaving()) return;
    const previous = items;
    const next = items.filter((current) => current.id !== item.id);
    setItems(next);
    reflectChecklist(next);
    try {
      await apiRequest<void>(`/api/checklist-items/${item.id}`, { method: "DELETE" });
      return true;
    } catch (requestError) {
      setItems(previous);
      reflectChecklist(previous);
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that checklist item.");
      return false;
    } finally {
      finishSaving();
    }
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = newComment.trim();
    if (!text) return;
    if (!startSaving()) return;
    try {
      const created = await apiRequest<CardComment>(`/api/cards/${cardId}/comments`, { method: "POST", body: JSON.stringify({ text }) });
      const next = [...comments, created];
      setComments(next);
      onCardChange?.(cardId, { commentCount: next.length });
      setNewComment("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t add that comment.");
    } finally {
      finishSaving();
    }
  }

  async function deleteComment(comment: CardComment) {
    if (!startSaving()) return;
    const previous = comments;
    const next = comments.filter((item) => item.id !== comment.id);
    setComments(next);
    onCardChange?.(cardId, { commentCount: next.length });
    try {
      await apiRequest<void>(`/api/comments/${comment.id}`, { method: "DELETE" });
      return true;
    } catch (requestError) {
      setComments(previous);
      onCardChange?.(cardId, { commentCount: previous.length });
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that comment.");
      return false;
    } finally {
      finishSaving();
    }
  }

  async function moveCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!card || !selectedPosition || (absoluteOrdering && !movement) || !startSaving()) return;
    try {
      const nextPosition=Math.min(selectedPosition, availablePositions);
      await onMove?.(cardId, selectedList, nextPosition - 1);
      setCard((current) => current ? { ...current, listId: selectedList } : current);
      setMovement((current) => {
        if (!current) return current;
        const counts={...current.counts};
        if (card.listId!==selectedList) {
          counts[card.listId]=Math.max(0,(counts[card.listId]??1)-1);
          counts[selectedList]=(counts[selectedList]??0)+1;
        }
        return {position:nextPosition,counts};
      });
      setSelectedPosition(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t move that card.");
    } finally {
      finishSaving();
    }
  }

  const selectedColumn = columns.find((column) => column.id === selectedList);
  const visibleIndex = selectedColumn?.cards.findIndex((item) => item.id === cardId) ?? -1;
  const currentMovement = absoluteOrdering ? movement : undefined;
  const availablePositions = Math.max(1, card && currentMovement
    ? (currentMovement.counts[selectedList]??0) + (selectedList === card.listId ? 0 : 1)
    : (selectedColumn?.cards.length ?? 0) + (visibleIndex < 0 ? 1 : 0));
  const keepOffPagePosition = selectedList === card?.listId && visibleIndex < 0;
  const displayedPosition = selectedPosition === null && keepOffPagePosition ? "keep"
    : String(Math.min(selectedPosition ?? Math.max(1, visibleIndex + 1), availablePositions));
  const visibleItems = removal?.kind === "Checklist item" ? items.filter(item => item.id !== removal.item.id) : items;
  const visibleComments = removal?.kind === "Comment" ? comments.filter(comment => comment.id !== removal.item.id) : comments;
  const completed = visibleItems.filter(item => item.done).length;
  const checklistPercent = visibleItems.length ? Math.round(completed / visibleItems.length * 100) : 0;

  const dirty = !reviewOnly && Boolean(card) && (titleDraft.trim() !== savedText.current.title || descriptionDraft.trim() !== savedText.current.description);

  const currentCatalog = catalog?.query === query && catalog.page === catalogPage ? catalog : null;
  const matchingLabels = currentCatalog?.labels.filter(label => !assignedLabels.some(item => item.id === label.id)) ?? [];
  const existingLabel = currentCatalog?.exact;

  return (
    <Dialog open={!exiting} onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent data-motion="drawer" className="card-dialog card-drawer inset-y-0 left-auto right-0 top-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 gap-0 rounded-none p-0 sm:w-[min(760px,100vw)] sm:max-w-none" aria-labelledby="card-dialog-title" showCloseButton={false}
        onOpenAutoFocus={(event) => { event.preventDefault(); closeRef.current?.focus(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); if (exiting) onClose(); if (!document.getElementById("card-dialog-title")) onRestoreFocus?.(); }}
        onEscapeKeyDown={(event) => { if (tagRef.current?.form?.contains(document.activeElement)) { event.preventDefault(); updateLabelQuery(""); (document.activeElement as HTMLElement)?.blur(); return; } event.preventDefault(); void requestClose(); }}
        onInteractOutside={(event) => { event.preventDefault(); void requestClose(); }}>
        <DialogDescription className="sr-only">{reviewOnly ? "Read this card and leave comments." : "Read this card. Double-click its title or description to edit. Changes save automatically when you leave a field."}</DialogDescription>
        <header className="card-dialog-header">
          <div className="dialog-record-heading">
            <DialogTitle id="card-dialog-title" className={loading || (card && !reviewOnly) ? "sr-only" : "card-dialog-title text-base leading-snug sm:text-lg"}>{card ? titleDraft.trim() || card.title : "Card details"}</DialogTitle>
            {card && !reviewOnly && <>
            {editing.title || textErrors.title ? <Textarea
              id="card-detail-title"
              aria-label="Title"
              ref={titleRef}
              autoFocus={Boolean(editing.title)}
              className="detail-title-input text-lg md:text-lg"
              rows={1}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Tab" && !event.shiftKey && descriptionRef.current) {
                  event.preventDefault();
                  descriptionRef.current.focus();
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              readOnly={closing}
              aria-invalid={textErrors.title ? true : undefined}
              aria-describedby={textErrors.title ? "card-detail-title-error" : undefined}
              value={titleDraft}
              onChange={(event) => {
                setTitleDraft(event.target.value);
                if (textErrors.title) setTextErrors((current) => ({ ...current, title: undefined }));
              }}
              onBlur={() => startTransition(() => { if (saveTextOnBlur("title") !== false) setEditing((current) => ({ ...current, title: false })); })}
            /> : <Button variant="ghost" className="inline-card-text inline-card-title -mx-2 h-auto w-[calc(100%+1rem)] px-2 justify-start whitespace-pre-wrap text-left text-xl font-semibold" aria-label={`${titleDraft}, edit title`} disabled={closing} title="Double-click to edit title"
              onDoubleClick={() => setEditing(current => ({ ...current, title: true }))}
              onClick={event => {
                if (event.detail === 0 || event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch")
                  setEditing(current => ({ ...current, title: true }));
              }}>{titleDraft}<Pencil aria-hidden="true" className="edit-cue shrink-0 text-muted-foreground" /></Button>}
            {textErrors.title && <span id="card-detail-title-error" className="field-error" role="alert">{textErrors.title}</span>}

            </>}
            {loading && <Skeleton className="h-6 w-64 max-w-full" />}
            {!loading && card && <SaveStatus draft={Boolean(newComment || newItem)} loading={false} saving={saving || pendingTextCount > 0} dirty={dirty || !!removal} failed={Boolean(error || textErrors.title || textErrors.description)} reviewOnly={reviewOnly} />}
          </div>
          {card && reviewOnly && <Button size="sm" variant="outline" onClick={copyLink}>Copy card link</Button>}
          {card && !reviewOnly && !card.archived && <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={actionsRef} variant="ghost" size="icon" aria-label="More actions" disabled={saving || closing}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={event => {
              if (editingFromMenu.current) {
                event.preventDefault();
                editingFromMenu.current = false;
                setEditing(current => ({ ...current, title: true }));
                return;
              }
              if (!openingCopy.current) return;
              event.preventDefault();
              openingCopy.current = false;
              setCopying(true);
            }}>
              <DropdownMenuItem onSelect={() => { editingFromMenu.current = true; }}><Pencil />Edit title</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyLink()}><Copy />Copy card link</DropdownMenuItem>
              <DropdownMenuItem disabled={copying || !!removal} onSelect={() => { openingCopy.current = true; }}><Copy />Duplicate</DropdownMenuItem>
              <DropdownMenuItem disabled={!!pendingTextCount || dirty || !!removal} onSelect={() => void saveCardField("archived", true)}><Archive />Archive</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
          <Button variant="ghost" size="icon" ref={closeRef} className="icon-button shrink-0" type="button" onClick={() => void requestClose()} aria-label="Close card details"><X aria-hidden="true" /></Button>
        </header>
        {linkStatus && <p role="status" className="px-5 py-2 text-sm text-muted-foreground">{linkStatus}</p>}
        {removal && <div className="flex shrink-0 items-center justify-between bg-secondary px-5 py-2 text-sm" role="status">
          <span>{removal.kind} removed</span>
          <Button variant="outline" size="sm" onClick={() => setRemoval(null)}>Undo</Button>
        </div>}
        {loading ? <CardDetailSkeleton /> : error && !card ? <p className="app-error" role="alert">{error}</p> : card && (
          <div className="card-dialog-content">
            {error && <p className="app-error detail-error" role="alert">{error}</p>}
            {reviewOnly ? <div className="reviewer-card-content">
              <p>{card.description || "No description."}</p>
            </div> : <>
            {editing.description || textErrors.description ? <Textarea
              id="card-detail-description"
              aria-label="Description"
              autoFocus={Boolean(editing.description)}
              className="detail-description"
              maxLength={10000}
              readOnly={closing}
              aria-invalid={textErrors.description ? true : undefined}
              aria-describedby={textErrors.description ? "card-detail-description-error" : undefined}
              value={descriptionDraft}
              onChange={(event) => {
                setDescriptionDraft(event.target.value);
                if (textErrors.description) setTextErrors((current) => ({ ...current, description: undefined }));
              }}
              onBlur={() => startTransition(() => { saveTextOnBlur("description"); setEditing((current) => ({ ...current, description: false })); })}
              placeholder="Add a description…"
            /> : <Button ref={descriptionRef} variant="ghost" className="inline-card-text inline-card-description -mx-2 h-auto w-[calc(100%+1rem)] px-2 justify-start whitespace-pre-wrap text-left font-normal" aria-label={`${descriptionDraft || "Add a description…"}, edit description`} disabled={closing} onClick={() => setEditing((current) => ({ ...current, description: true }))}>{descriptionDraft || <span className="description-hint">Add a description…</span>}</Button>}
            {textErrors.description && <span id="card-detail-description-error" className="field-error" role="alert">{textErrors.description}</span>}

            </>}

            {!reviewOnly && !card.archived && copying && <BriefCopyForm onCancel={() => { setCopying(false); actionsRef.current?.focus(); }} title={titleDraft.trim() || card.title} listId={card.listId} columns={columns} busy={saving || closing || !!removal} onCopy={copyBrief} />}

            <div className="card-properties">
            {!reviewOnly && !card.archived && onMove && (!absoluteOrdering || currentMovement) && <section className="property-row" aria-label="Move to">
              <h3 className="pt-6">List</h3>
              <form className="move-card-form" onSubmit={(event) => void moveCard(event)}>
                <Label className="grid gap-2"><span className="sr-only">List</span>
                  <SelectField disabled={saving} value={selectedList} onValueChange={(value) => {
                    setSelectedList(value);
                    setSelectedPosition(value === card.listId ? null : 1);
                  }}>
                    {columns.map((column) => <SelectItem value={column.id} key={column.id}>{column.name}</SelectItem>)}
                  </SelectField>
                </Label>
                <Label className="grid gap-2"><span>Position</span>
                  {currentMovement ? <Input type="number" min={1} max={availablePositions} step={1} required disabled={saving}
                    value={selectedPosition===0 ? "" : selectedPosition ?? currentMovement.position}
                    onChange={(event)=>setSelectedPosition(event.target.value==="" ? 0 : Number(event.target.value))} />
                    : <SelectField disabled={saving} value={displayedPosition} onValueChange={(value) => setSelectedPosition(value === "keep" ? null : Number(value))}>
                    {keepOffPagePosition && <SelectItem value="keep">Keep current position</SelectItem>}
                    {Array.from({ length: availablePositions }, (_, index) => <SelectItem value={String(index + 1)} key={index}>{index + 1}</SelectItem>)}
                  </SelectField>}
                </Label>
                {selectedPosition !== null && <div className="col-span-full flex flex-wrap items-center gap-2">
                  <span className="w-full text-sm text-muted-foreground break-words" role="status">
                    {selectedPosition > 0 && selectedPosition <= availablePositions ? `Move to ${selectedColumn?.name} · position ${selectedPosition}` : `Choose a position from 1 to ${availablePositions}`}
                  </span>
                  <Button variant="default" className="button-small" type="submit" aria-label="Move card" disabled={saving || !selectedList}>{saving ? "Moving…" : "Move"}</Button>
                  <Button type="button" variant="ghost" disabled={saving} onClick={() => { setSelectedList(card.listId); setSelectedPosition(null); }}>Cancel</Button>
                </div>}
              </form>
            </section>}

            <section className="property-row" aria-labelledby="labels-heading">
              <h3 id="labels-heading">Labels</h3>
              <div className="card-tags">
                {assignedLabels.map(label => <Badge variant="secondary" key={label.id} className="max-w-full h-auto py-1 gap-1.5">
                  <span className="label-swatch shrink-0" style={{ backgroundColor: label.color }} />
                  <span className="truncate">{label.name}</span>
                  {!reviewOnly && <button type="button" aria-label={`Remove ${label.name}`} title={`Remove ${label.name}`} disabled={saving} onClick={() => void saveAssignment(label, true)}><X className="size-3.5" /></button>}
                </Badge>)}
                {assignmentPage.page > 1 && <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void browseAssignments(assignmentPage.page - 1)}>Previous assigned labels</Button>}
                {assignmentPage.hasNext && <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void browseAssignments(assignmentPage.page + 1)}>Next assigned labels</Button>}
                {reviewOnly ? !assignedLabels.length && "No labels." :
                  <form className="tag-entry" onKeyDown={event => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".tag-options > button:enabled"));
                    if (!options.length) return;
                    event.preventDefault();
                    const current = options.findIndex(button => button === event.target);
                    const next = current + (event.key === "ArrowDown" ? 1 : -1);
                    (current < 0 && next < 0 ? options.at(-1) : options[next] ?? tagRef.current)?.focus();
                  }} onSubmit={event => void submitLabel(event)}>
                    <Input ref={tagRef} aria-label="Find or create label" aria-describedby="tag-help" placeholder="+ Add label" maxLength={80} readOnly={saving} value={newLabelName} onChange={event => updateLabelQuery(event.target.value)} />
                    <span id="tag-help" className="sr-only">Use arrow keys to browse labels and Enter to select. Escape closes suggestions.</span>
                    <span className="sr-only" aria-live="polite">{labelStatus}</span>
                    <div className="tag-options shadow-md">
                      {matchingLabels.map(label => <Button key={label.id} type="button" variant="ghost" size="sm" disabled={saving} onClick={() => {
                        tagRef.current?.focus();
                        updateLabelQuery("");
                        void saveAssignment(label);
                      }}><span className="label-swatch" style={{ backgroundColor: label.color }} />{label.name}</Button>)}
                      {catalogPage > 1 && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { tagRef.current?.focus(); setCatalogPage(catalogPage - 1); }}>Previous suggestions</Button>}
                      {currentCatalog?.hasNext && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { tagRef.current?.focus(); setCatalogPage(catalogPage + 1); }}>Next suggestions</Button>}
                      {query && !existingLabel && <div className="flex items-center">
                        <Input aria-label="New label color" className="size-8 p-1" type="color" value={newLabelColor} onChange={event => setNewLabelColor(event.target.value)} />
                        <Button size="sm" variant="ghost" type="submit" disabled={saving} onClick={() => tagRef.current?.focus()}><Plus />Create label</Button>
                      </div>}
                      {existingLabel && !matchingLabels.includes(existingLabel) && <span className="text-muted-foreground p-2">Already added</span>}
                    </div>
                  </form>}
              </div>
            </section>
            <section className="property-row" aria-labelledby="due-heading">
              <h3 id="due-heading">Due date</h3>
              {reviewOnly ? <p>{card.dueDate ? <time dateTime={card.dueDate.slice(0, 10)}>{new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(card.dueDate))}</time> : "No due date."}</p> : <div className="due-input-row"><Input aria-label="Due date" type="date" disabled={saving} value={card.dueDate ? new Date(card.dueDate).toISOString().slice(0, 10) : ""} onChange={(event) => void saveCardField("dueDate", event.target.value || null)} /><Button variant="ghost" className="button-quiet" type="button" disabled={!card.dueDate || saving} onClick={() => void saveCardField("dueDate", null)} aria-label="Clear date" size="icon"><X /></Button></div>}
            </section>

            </div>
            <section className="detail-section" aria-labelledby="checklist-heading">
              <div className="detail-section-heading"><h3 id="checklist-heading">Checklist <span aria-live="polite">{completed}/{visibleItems.length}</span></h3></div>
              <Progress aria-label="Checklist progress" value={checklistPercent} />
              {reviewOnly ? <ul className="reviewer-checklist">{items.map((item) => <li key={item.id}><span className="reviewer-checklist-status">{item.done ? "Done" : "Open"}</span><span>{item.text}</span></li>)}</ul> : <>
              <div className="checklist-items">{visibleItems.map((item) => <div className="checklist-row" key={item.id}><Label className="checklist-checkbox justify-start"><Checkbox aria-label={`Mark ${item.text} ${item.done ? "incomplete" : "complete"}`} disabled={saving} checked={item.done} onCheckedChange={(checked) => void updateChecklistItem(item, { done: checked === true })} /></Label><Input className={item.done ? "checklist-done" : ""} aria-label="Checklist item" maxLength={500} disabled={saving} value={itemDrafts[item.id] ?? item.text} onChange={(event) => setItemDrafts((current) => ({ ...current, [item.id]: event.target.value }))} onBlur={() => { const text = (itemDrafts[item.id] ?? item.text).trim(); if (text && text !== item.text) void updateChecklistItem(item, { text }); else setItemDrafts((current) => { const nextDrafts = { ...current }; delete nextDrafts[item.id]; return nextDrafts; }); }} /><Button variant="ghost" size="icon" className="icon-button checklist-delete" type="button" disabled={saving || !!removal} aria-label={`Delete ${item.text}`} onClick={() => setRemoval({ kind: "Checklist item", item })}><X aria-hidden="true" /></Button></div>)}
                <form className="checklist-row" onSubmit={(event) => void addChecklistItem(event)}>
                  <Label className="checklist-checkbox" htmlFor="new-checklist-item">
                    <span aria-hidden="true" className="size-4 rounded-[4px] border-2 border-dotted border-muted-foreground/60" />
                  </Label>
                  <Input id="new-checklist-item" aria-label="New checklist item" maxLength={500} disabled={saving} value={newItem} onChange={(event) => setNewItem(event.target.value)} placeholder="Add an item…" />
                  <Button variant="ghost" size="icon" className="icon-button shrink-0" type="submit" aria-label="Add" title="Add item" disabled={saving || !newItem.trim()}><Plus /></Button>
                </form>
              </div></>}
            </section>

            <section className="detail-section" aria-labelledby="comments-heading">
              <h3 id="comments-heading">Comments <span>{visibleComments.length}</span></h3>
              <CardCommentList comments={visibleComments} reviewOnly={reviewOnly} saving={saving || !!removal} onDelete={(item) => setRemoval({ kind: "Comment", item })} />
              <form className="comment-form" onSubmit={(event) => void addComment(event)}><Label className="visually-hidden" htmlFor="new-card-comment">Add a comment</Label><Textarea id="new-card-comment" maxLength={5000} disabled={saving} value={newComment} onChange={(event) => setNewComment(event.target.value)} placeholder="Write a comment…" /><Button variant="default" className="button-small" type="submit" disabled={saving || !newComment.trim()}>{saving ? "Saving…" : "Add comment"}</Button></form>
            </section>

            {!reviewOnly && failedText.current.size > 0 && !pendingTextCount && <footer className="card-dialog-footer"><Button variant="ghost" className="button-quiet" type="button" onClick={onClose}>Discard unsaved changes</Button></footer>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
