"use client";

import { Label } from "@/components/ui/label";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select-field";
import { SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { startTransition, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SaveStatus } from "@/components/ui/save-status";
import { Skeleton } from "@/components/ui/skeleton";
import { CardDetailSkeleton } from "@/components/loading-states";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Archive, Copy, MoreHorizontal, Plus, X } from "lucide-react";
import { BriefCopyForm } from "./brief-copy-form";
import { apiRequest } from "./client-api";
import type { BoardCardView, BoardColumnView } from "./board-client";

type DetailCard = BoardCardView & { description: string; listId: string; archived: boolean; movement?: { position: number; counts: Record<string,number> } };
type ChecklistItem = { id: string; text: string; done: boolean; position: number };
type CardComment = { id: string; authorId: string; authorName: string; text: string; createdAt: string };
type BoardLabel = { id: string; name: string; color: string };
type LabelPage = { labels: BoardLabel[]; next: string | null };
type CatalogPage = LabelPage & { exact: BoardLabel | null };
type TextField = "title" | "description";

function readAssignedLabels(cardId: string, after = "") {
  return apiRequest<LabelPage>(`/api/cards/${cardId}/labels?after=${encodeURIComponent(after)}`);
}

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

type Props = {
  boardId: string;
  cardId: string;
  columns: BoardColumnView[];
  onClose: () => void;
  onRestoreFocus?: () => void;
  reviewOnly?: boolean;
  absoluteOrdering?: boolean;
  onCardChange?: (cardId: string, updates: Partial<BoardCardView> & { archived?: boolean }, catalogChanged?: boolean) => void;
  onBriefCopied?: (result: BriefCopyResult) => void;
  onMove?: (cardId: string, listId: string, position: number) => Promise<void>;
};

export function CardDetail({ boardId, cardId, columns, onClose, onRestoreFocus, onCardChange, onMove, onBriefCopied, reviewOnly = false, absoluteOrdering = false }: Props) {
  const [card, setCard] = useState<DetailCard | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [editing, setEditing] = useState<Partial<Record<TextField, boolean>>>({});
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<CardComment[]>([]);
  const [assignedPage, setAssignedPage] = useState<LabelPage>({ labels: [], next: null });
  const [assignedCursors, setAssignedCursors] = useState([""]);
  const [catalogPage, setCatalogPage] = useState<CatalogPage | null>(null);
  const [catalogAfter, setCatalogAfter] = useState<string>();
  const [catalogError, setCatalogError] = useState("");
  const [copying, setCopying] = useState(false);
  const openingCopy = useRef(false);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const descriptionRef = useRef<HTMLButtonElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState("#52765c");
  const [newItem, setNewItem] = useState("");
  const [newComment, setNewComment] = useState("");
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
  const assignedLabels = assignedPage.labels;
  const query = newLabelName.trim();

  function changeLabelQuery(value: string) {
    if (value.trim() !== query || catalogAfter) {
      setCatalogPage(null);
      setCatalogError("");
      setCatalogAfter(undefined);
    }
    setNewLabelName(value);
  }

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
      readAssignedLabels(cardId),
    ]).then(([loadedCard, loadedItems, loadedComments, loadedLabels]) => {
      if (!active) return;
      setCard(loadedCard);
      savedText.current = { title: loadedCard.title, description: loadedCard.description };
      setTitleDraft(loadedCard.title);
      setDescriptionDraft(loadedCard.description);
      setItems(loadedItems);
      setItemDrafts({});
      setComments(loadedComments);
      setAssignedPage(loadedLabels);
      setAssignedCursors([""]);
      setSelectedList(loadedCard.listId);
      setSelectedPosition(null);
      setLoading(false);
    }).catch((requestError) => {
      if (!active) return;
      setError(requestError instanceof Error ? requestError.message : "We couldn’t load this card.");
      setLoading(false);
    });
    return () => { active = false; };
  }, [boardId, cardId, reviewOnly]);

  useEffect(() => {
    if (reviewOnly) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiRequest<CatalogPage>(`/api/boards/${boardId}/labels/search`, {
        method: "POST",
        body: JSON.stringify({ query: query || undefined, after: catalogAfter }),
        signal: controller.signal,
      }).then((page) => {
        if (!controller.signal.aborted) setCatalogPage(page);
      }).catch((requestError) => {
        if (!controller.signal.aborted) {
          setCatalogError(requestError instanceof Error ? requestError.message : "We couldn’t load labels.");
        }
      });
    }, query && !catalogAfter ? 150 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [boardId, catalogAfter, query, reviewOnly]);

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
      const saved = await apiRequest<DetailCard>(`/api/cards/${cardId}`, { method: "PATCH", body: JSON.stringify({ [field]: value }) });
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
        const saved = await apiRequest<DetailCard>(`/api/cards/${cardId}`, { method: "PATCH", body: JSON.stringify({ [field]: value }) });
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

  async function requestClose() {
    if (closingRef.current || savingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    // Escape does not blur a field before closing the editor.
    const validTitle = saveTextOnBlur("title");
    saveTextOnBlur("description");
    await textQueue.current;
    closingRef.current = false;
    setClosing(false);
    if (validTitle !== false && !failedText.current.size) onClose();
  }

  async function copyBrief(title: string, listId: string, requestId: string) {
    if (!startSaving()) return;
    try {
      saveTextOnBlur("description");
      await textQueue.current;
      if (failedText.current.has("description")) throw new Error("Save the description before copying the brief.");
      const result = await apiRequest<BriefCopyResult>(`/api/cards/${cardId}/copy`, {
        method: "POST", body: JSON.stringify({ title, listId, requestId }),
      });
      onBriefCopied?.(result);
    } finally {
      finishSaving();
    }
  }

  async function loadAssignedPage(cursors: string[]) {
    if (!startSaving()) return;
    try {
      setAssignedPage(await readAssignedLabels(cardId, cursors.at(-1)));
      setAssignedCursors(cursors);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t load assigned labels.");
    } finally {
      finishSaving();
    }
  }

  async function refreshAssignedLabels(catalogChanged = false) {
    const after = assignedCursors.at(-1);
    const first = await readAssignedLabels(cardId);
    onCardChange?.(cardId, { labels: first.labels }, catalogChanged);
    const current = after ? await readAssignedLabels(cardId, after) : first;
    if (after && !current.labels.length) {
      setAssignedCursors([""]);
      setAssignedPage(first);
    } else {
      setAssignedPage(current);
    }
  }

  async function changeAssignment(label: BoardLabel, method: "DELETE" | "POST") {
    if (!startSaving()) return;
    const removing = method === "DELETE";
    if (removing) setAssignedPage({ ...assignedPage, labels: assignedLabels.filter((item) => item.id !== label.id) });
    try {
      await apiRequest(`/api/cards/${cardId}/labels`, {
        method,
        body: JSON.stringify({ labelId: label.id }),
      });
    } catch (requestError) {
      if (removing) setAssignedPage(assignedPage);
      setError(requestError instanceof Error ? requestError.message : "We couldn’t update labels.");
      finishSaving();
      return;
    }
    try {
      if (!removing) changeLabelQuery("");
      await refreshAssignedLabels();
    } catch {
      setError("Label saved. Reopen the card to refresh its labels.");
    } finally {
      finishSaving();
    }
  }

  async function createLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!startSaving()) return;
    try {
      await apiRequest(`/api/boards/${boardId}/labels`, {
        method: "POST",
        body: JSON.stringify({ name: newLabelName, color: newLabelColor, cardId }),
      });
      // Dismiss the picker after creation so Escape closes the drawer.
      tagRef.current?.blur();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "We couldn’t create that label.");
      finishSaving();
      return;
    }
    try {
      changeLabelQuery("");
      await refreshAssignedLabels(true);
    } catch {
      setError("Label created. Reopen the card to refresh its labels.");
    } finally {
      finishSaving();
    }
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
    } catch (requestError) {
      setItems(previous);
      reflectChecklist(previous);
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that checklist item.");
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
    } catch (requestError) {
      setComments(previous);
      onCardChange?.(cardId, { commentCount: previous.length });
      setError(requestError instanceof Error ? requestError.message : "We couldn’t delete that comment.");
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
  const checklistPercent = items.length ? Math.round(items.filter((item) => item.done).length / items.length * 100) : 0;

  const dirty = !reviewOnly && Boolean(card) && (titleDraft.trim() !== savedText.current.title || descriptionDraft.trim() !== savedText.current.description);

  const existingLabel = catalogPage?.exact;
  const exactAlreadyAssigned = assignedLabels.some(label => label.id === existingLabel?.id);
  const matchingLabels = [...new Map(
    [...(existingLabel ? [existingLabel] : []), ...(catalogPage?.labels ?? [])].map(label => [label.id, label]),
  ).values()].filter(label => !assignedLabels.some(item => item.id === label.id));

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent className="card-dialog card-drawer inset-y-0 left-auto right-0 top-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 gap-0 rounded-none p-0 data-[state=open]:animate-none data-[state=closed]:animate-none sm:w-[min(760px,100vw)] sm:max-w-none" aria-labelledby="card-dialog-title" showCloseButton={false}
        onOpenAutoFocus={(event) => { event.preventDefault(); closeRef.current?.focus(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); if (!document.getElementById("card-dialog-title")) onRestoreFocus?.(); }}
        onEscapeKeyDown={(event) => { if (tagRef.current?.form?.contains(document.activeElement)) { event.preventDefault(); changeLabelQuery(""); (document.activeElement as HTMLElement)?.blur(); return; } event.preventDefault(); void requestClose(); }}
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
              }}>{titleDraft}</Button>}
            {textErrors.title && <span id="card-detail-title-error" className="field-error" role="alert">{textErrors.title}</span>}

            </>}
            {loading && <Skeleton className="h-6 w-64 max-w-full" />}
            {!loading && card && <SaveStatus loading={false} saving={saving || pendingTextCount > 0} dirty={dirty} failed={Boolean(error || textErrors.title || textErrors.description)} reviewOnly={reviewOnly} />}
          </div>
          {card && !reviewOnly && !card.archived && <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={actionsRef} variant="ghost" size="icon" aria-label="More actions" disabled={saving || closing}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={event => {
              if (!openingCopy.current) return;
              event.preventDefault();
              openingCopy.current = false;
              setCopying(true);
            }}>
              <DropdownMenuItem disabled={copying} onSelect={() => { openingCopy.current = true; }}><Copy />Duplicate</DropdownMenuItem>
              <DropdownMenuItem disabled={!!pendingTextCount || dirty} onSelect={() => void saveCardField("archived", true)}><Archive />Archive</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
          <Button variant="ghost" size="icon" ref={closeRef} className="icon-button shrink-0" type="button" onClick={() => void requestClose()} aria-label="Close card details"><X aria-hidden="true" /></Button>
        </header>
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

            {!reviewOnly && !card.archived && copying && <BriefCopyForm onCancel={() => { setCopying(false); actionsRef.current?.focus(); }} title={titleDraft.trim() || card.title} listId={card.listId} columns={columns} busy={saving || closing} onCopy={copyBrief} />}

            <div className="card-properties">
            {!reviewOnly && !card.archived && onMove && (!absoluteOrdering || currentMovement) && <section className="property-row" aria-label="Move to">
              <h3>Column</h3>
              <form className="move-card-form" onSubmit={(event) => void moveCard(event)}>
                <Label className="grid gap-2"><span className="sr-only">List</span>
                  <SelectField disabled={saving} value={selectedList} onValueChange={(value) => {
                    setSelectedList(value);
                    setSelectedPosition(value === card.listId ? null : 1);
                  }}>
                    {columns.map((column) => <SelectItem value={column.id} key={column.id}>{column.name}</SelectItem>)}
                  </SelectField>
                </Label>
                <Label className="grid gap-2"><span className="sr-only">Position</span>
                  {currentMovement ? <Input type="number" min={1} max={availablePositions} step={1} required disabled={saving}
                    value={selectedPosition===0 ? "" : selectedPosition ?? currentMovement.position}
                    onChange={(event)=>setSelectedPosition(event.target.value==="" ? 0 : Number(event.target.value))} />
                    : <SelectField disabled={saving} value={displayedPosition} onValueChange={(value) => setSelectedPosition(value === "keep" ? null : Number(value))}>
                    {keepOffPagePosition && <SelectItem value="keep">Keep current position</SelectItem>}
                    {Array.from({ length: availablePositions }, (_, index) => <SelectItem value={String(index + 1)} key={index}>{index + 1}</SelectItem>)}
                  </SelectField>}
                </Label>
                <Button variant="default" className="button-small" type="submit" aria-label="Move card" disabled={saving || !selectedList} data-unchanged={selectedPosition === null}>{saving ? "Moving…" : "Move"}</Button>
              </form>
            </section>}

            <section className="property-row" aria-labelledby="labels-heading">
              <h3 id="labels-heading">Labels</h3>
              <div className="card-tags">
                {assignedLabels.map(label => <Badge variant="secondary" key={label.id} className="max-w-full h-auto py-1 gap-1.5">
                  <span className="label-swatch shrink-0" style={{ backgroundColor: label.color }} />
                  <span className="truncate">{label.name}</span>
                  {!reviewOnly && <button type="button" aria-label={label.name} aria-pressed="true" title={`Remove ${label.name}`} disabled={saving} onClick={() => void changeAssignment(label, "DELETE")}><X className="size-3.5" /></button>}
                </Badge>)}
                {reviewOnly ? !assignedLabels.length && assignedCursors.length === 1 && "No labels." :
                  <form className="tag-entry" onSubmit={event => {
                    event.preventDefault();
                    if (!query || saving || !catalogPage) return;
                    if (!existingLabel) void createLabel(event);
                    else if (!exactAlreadyAssigned) {
                      void changeAssignment(existingLabel, "POST");
                    }
                  }}>
                    <Input ref={tagRef} aria-label="New label name" placeholder="+ Add label" maxLength={80} readOnly={saving} value={newLabelName} onChange={event => changeLabelQuery(event.target.value)} />
                    <div className="tag-options shadow-md">
                      {catalogError && <span role="alert" className="p-2">{catalogError}</span>}
                      {!catalogPage && !catalogError && <span role="status" className="p-2">Loading labels…</span>}
                      {matchingLabels.map(label => <Button key={label.id} type="button" variant="ghost" size="sm" disabled={saving} onClick={() => {
                        tagRef.current?.focus();
                        void changeAssignment(label, "POST");
                      }}><span className="label-swatch" style={{ backgroundColor: label.color }} />{label.name}</Button>)}
                      {query && catalogPage && !existingLabel && <div className="flex items-center">
                        <Input aria-label="New label color" className="size-8 p-1" type="color" value={newLabelColor} onChange={event => setNewLabelColor(event.target.value)} />
                        <Button size="sm" variant="ghost" type="submit" disabled={saving} onClick={() => tagRef.current?.focus()}><Plus />Create label</Button>
                      </div>}
                      {exactAlreadyAssigned && <span className="text-muted-foreground p-2">Already added</span>}
                      {catalogAfter && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => {
                        tagRef.current?.focus();
                        changeLabelQuery(newLabelName);
                      }}>First results</Button>}
                      {catalogPage?.next && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => {
                        tagRef.current?.focus();
                        setCatalogAfter(catalogPage.next ?? undefined);
                        setCatalogPage(null);
                      }}>More matching labels</Button>}
                    </div>
                  </form>}
              </div>
              {(assignedPage.next || assignedCursors.length > 1) && <div className="flex flex-wrap gap-1">
                {assignedCursors.length > 1 && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void loadAssignedPage(assignedCursors.slice(0, -1))}>Previous assigned labels</Button>}
                {assignedPage.next && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => {
                  if (assignedPage.next) void loadAssignedPage([...assignedCursors, assignedPage.next]);
                }}>More assigned labels</Button>}
              </div>}
            </section>
            <section className="property-row" aria-labelledby="due-heading">
              <h3 id="due-heading">Due date</h3>
              {reviewOnly ? <p>{card.dueDate ? <time dateTime={card.dueDate.slice(0, 10)}>{new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(card.dueDate))}</time> : "No due date."}</p> : <div className="due-input-row"><Input aria-label="Due date" type="date" disabled={saving} value={card.dueDate ? new Date(card.dueDate).toISOString().slice(0, 10) : ""} onChange={(event) => void saveCardField("dueDate", event.target.value || null)} /><Button variant="ghost" className="button-quiet" type="button" disabled={!card.dueDate || saving} onClick={() => void saveCardField("dueDate", null)} aria-label="Clear date" size="icon"><X /></Button></div>}
            </section>

            </div>
            <section className="detail-section" aria-labelledby="checklist-heading">
              <div className="detail-section-heading"><h3 id="checklist-heading">Checklist <span>{items.filter((item) => item.done).length}/{items.length}</span></h3></div>
              <Progress aria-label="Checklist progress" value={checklistPercent} />
              {reviewOnly ? <ul className="reviewer-checklist">{items.map((item) => <li key={item.id}><span className="reviewer-checklist-status">{item.done ? "Done" : "Open"}</span><span>{item.text}</span></li>)}</ul> : <>
              <div className="checklist-items">{items.map((item) => <div className="checklist-row" key={item.id}><Label className="checklist-checkbox justify-start"><Checkbox aria-label={`Mark ${item.text} ${item.done ? "incomplete" : "complete"}`} disabled={saving} checked={item.done} onCheckedChange={(checked) => void updateChecklistItem(item, { done: checked === true })} /></Label><Input className={item.done ? "checklist-done" : ""} aria-label="Checklist item" maxLength={500} disabled={saving} value={itemDrafts[item.id] ?? item.text} onChange={(event) => setItemDrafts((current) => ({ ...current, [item.id]: event.target.value }))} onBlur={() => { const text = (itemDrafts[item.id] ?? item.text).trim(); if (text && text !== item.text) void updateChecklistItem(item, { text }); else setItemDrafts((current) => { const nextDrafts = { ...current }; delete nextDrafts[item.id]; return nextDrafts; }); }} /><Button variant="ghost" size="icon" className="icon-button checklist-delete" type="button" disabled={saving} aria-label={`Delete ${item.text}`} onClick={() => void deleteChecklistItem(item)}><X aria-hidden="true" /></Button></div>)}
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
              <h3 id="comments-heading">Comments <span>{comments.length}</span></h3>
              <CardCommentList comments={comments} reviewOnly={reviewOnly} saving={saving} onDelete={(comment) => void deleteComment(comment)} />
              <form className="comment-form" onSubmit={(event) => void addComment(event)}><Label className="visually-hidden" htmlFor="new-card-comment">Add a comment</Label><Textarea id="new-card-comment" maxLength={5000} disabled={saving} value={newComment} onChange={(event) => setNewComment(event.target.value)} placeholder="Write a comment…" /><Button variant="default" className="button-small" type="submit" disabled={saving || !newComment.trim()}>{saving ? "Saving…" : "Add comment"}</Button></form>
            </section>

            {!reviewOnly && failedText.current.size > 0 && !pendingTextCount && <footer className="card-dialog-footer"><Button variant="ghost" className="button-quiet" type="button" onClick={onClose}>Discard unsaved changes</Button></footer>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
