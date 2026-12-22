"use client";

import {
  closestCorners, defaultDropAnimation, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type Announcements, type DragEndEvent, type DragOverEvent, type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, MoveRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Avatar } from "@/components/avatar";
import { applyMove, moveOnto, type Move } from "@/domain/board";
import { formatHours, formatHoursRounded } from "@/domain/duration";
import { TASK_STATUSES, type TaskStatus } from "@/domain/forecast";
import { TASK_STATUS_LABEL } from "@/domain/labels";
import type { TaskCard } from "@/server/services/tasks";
import { TaskForm, type MemberOption, type ScopeOption } from "./task-form";
import { useBoardMoves } from "./use-board-moves";

type Props = { slug: string; projectId: string; tasks: TaskCard[]; items: ScopeOption[]; members: MemberOption[]; canEdit: boolean };

const isStatus = (id: UniqueIdentifier): id is TaskStatus => (TASK_STATUSES as readonly UniqueIdentifier[]).includes(id);
const targetOf = (id: UniqueIdentifier) => (isStatus(id) ? { column: id } : { taskId: String(id) });

export function Board({ slug, projectId, tasks: serverTasks, items, members, canEdit }: Props) {
  const { tasks: board, commit } = useBoardMoves(slug, serverTasks);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  /** Where the dragged card would land. Shown while dragging, sent on drop, dropped on cancel. */
  const [preview, setPreview] = useState<Move | null>(null);
  const [editing, setEditing] = useState<TaskCard | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [scopeFilter, setScopeFilter] = useScopeFilter(items);
  useRefreshOnReturn();

  const shown = (preview ? applyMove(board, preview) : board).filter((task) => scopeFilter === null || task.scopeItemId === scopeFilter);
  const dragged = board.find((task) => task.id === draggedId) ?? null;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A short hold, so that swiping still scrolls the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || over.id === active.id) return;
    const move = moveOnto(shown, String(active.id), targetOf(over.id));
    // Within a column the sortable list already animates; only a change of column alters the layout.
    if (move && move.status !== shown.find((task) => task.id === active.id)?.status) setPreview(move);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const move = over && !isStatus(over.id) && over.id !== active.id ? moveOnto(shown, String(active.id), targetOf(over.id)) : preview;
    setDraggedId(null);
    setPreview(null);
    if (over && move) commit(move);
  };
  const moveTo = (task: TaskCard, status: TaskStatus) => {
    commit({ taskId: task.id, status, beforeId: null });
    setAnnouncement(`${task.title} moved to ${TASK_STATUS_LABEL[status]}`);
  };

  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <label htmlFor="scope-filter" className="text-sm text-ink-2">
          Scope item
        </label>
        <select id="scope-filter" value={scopeFilter ?? ""} onChange={(event) => setScopeFilter(event.target.value || null)} className="h-8 max-w-60 rounded-md bg-surface px-2 text-sm ring-1 ring-inset ring-line hover:ring-line-strong">
          <option value="">All items</option>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <DndContext
        id="board"
        sensors={sensors}
        collisionDetection={closestCorners}
        accessibility={{ announcements: announcementsFor(shown), screenReaderInstructions: { draggable: "Press space to pick up a task, the arrow keys to move it, space to drop it, and escape to cancel. The move menu on each task does the same." } }}
        onDragStart={({ active }) => setDraggedId(String(active.id))}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setDraggedId(null);
          setPreview(null);
        }}
      >
        <div className="relative -mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-3 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:snap-none lg:grid-cols-4 lg:overflow-visible lg:px-0">
          {TASK_STATUSES.map((status) => {
            const column = shown.filter((task) => task.status === status);
            return (
              <Column key={status} status={status} tasks={column} isTarget={preview?.status === status}>
                {column.map((task) => (
                  <SortableCard key={task.id} task={task} canEdit={canEdit} onOpen={() => setEditing(task)} onMove={(next) => moveTo(task, next)} />
                ))}
              </Column>
            );
          })}
        </div>
        <DragOverlay dropAnimation={{ ...defaultDropAnimation, duration: 160 }}>
          {dragged && (
            // dnd-kit measures this wrapper. Measuring the tilted card would make its own column count as "to the right".
            <div>
              <CardBody task={dragged} isLifted />
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {editing && <TaskForm slug={slug} projectId={projectId} task={editing} items={items} members={members} onClose={() => setEditing(null)} />}
    </>
  );
}

function Column({ status, tasks, isTarget, children }: { status: TaskStatus; tasks: TaskCard[]; isTarget: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const estimate = tasks.reduce((sum, task) => sum + task.estimateMinutes, 0);
  return (
    <section aria-labelledby={`column-${status}`} className={`flex w-[82vw] max-w-80 shrink-0 snap-center flex-col rounded-xl p-2 transition-colors lg:w-auto lg:max-w-none ${isOver || isTarget ? "bg-logged-soft/60" : "bg-sunken/70"}`}>
      <h2 id={`column-${status}`} className="flex items-baseline gap-2 px-1.5 pt-1 pb-2.5 text-base">
        {TASK_STATUS_LABEL[status]}
        <span className="font-normal text-ink-3">{tasks.length}</span>
        <span className="ml-auto text-sm font-normal text-ink-3">{formatHoursRounded(estimate)}</span>
      </h2>
      <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="grid min-h-28 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-2">
          {children}
          {tasks.length === 0 && <li className="rounded-lg border border-dashed border-line-strong/50 px-3 py-6 text-center text-sm text-ink-3">Nothing here</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

function SortableCard({ task, canEdit, onOpen, onMove }: { task: TaskCard; canEdit: boolean; onOpen: () => void; onMove: (status: TaskStatus) => void }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners = {}, transform, transition, isDragging } = useSortable({ id: task.id, disabled: !canEdit });
  // The whole card drags with a pointer; the keyboard uses the grip, so the card can hold other controls.
  const { onKeyDown, ...pointer } = listeners;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={isDragging ? "opacity-35" : ""} {...pointer}>
      <CardBody
        task={task}
        onOpen={canEdit ? onOpen : null}
        controls={
          canEdit && (
            <>
              <button type="button" ref={setActivatorNodeRef} {...attributes} onKeyDown={onKeyDown as React.KeyboardEventHandler | undefined} aria-label={`Drag ${task.title}`} className="cursor-grab touch-manipulation rounded p-1 text-ink-3 hover:bg-hover hover:text-ink">
                <GripVertical className="size-3.5" aria-hidden="true" />
              </button>
              <span className="relative rounded p-1 text-ink-3 focus-within:outline-2 focus-within:outline-logged hover:bg-hover hover:text-ink" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}>
                <MoveRight className="size-3.5" aria-hidden="true" />
                <select aria-label={`Move ${task.title}`} value={task.status} onChange={(event) => isStatus(event.target.value) && onMove(event.target.value)} className="absolute inset-0 w-full opacity-0">
                  {TASK_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {TASK_STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </span>
            </>
          )
        }
      />
    </li>
  );
}

function CardBody({ task, onOpen = null, controls, isLifted = false }: { task: TaskCard; onOpen?: (() => void) | null; controls?: ReactNode; isLifted?: boolean }) {
  const isOver = task.loggedMinutes > task.estimateMinutes;
  return (
    <article className={`group grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg bg-surface p-3 ring-1 ring-line ${isLifted ? "rotate-[1.2deg] cursor-grabbing shadow-lift" : "hover:ring-line-strong"} ${onOpen ? "cursor-grab" : ""}`}>
      <div className="flex items-start gap-2">
        <h3 className="flex-1 text-base leading-snug font-medium" style={{ fontStretch: "100%", letterSpacing: 0 }}>
          {onOpen ? (
            <button type="button" onClick={onOpen} className="text-left hover:underline hover:underline-offset-3">
              {task.title}
            </button>
          ) : (
            task.title
          )}
        </h3>
        {controls && <div className="-mt-0.5 -mr-1 flex">{controls}</div>}
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate text-ink-3">{task.scopeTitle}</span>
        <span className={`whitespace-nowrap ${isOver ? "font-medium text-over-text" : "text-ink-2"}`}>
          {formatHours(task.loggedMinutes)} of {formatHours(task.estimateMinutes)}
        </span>
        {task.assignee && <Avatar name={task.assignee.name} />}
      </div>
      <HoursRail logged={task.loggedMinutes} estimate={task.estimateMinutes} />
    </article>
  );
}

/** The lane of the overview in miniature: the estimate is the line, and orange is what went past it. */
function HoursRail({ logged, estimate }: { logged: number; estimate: number }) {
  const scale = 100 / Math.max(logged, estimate, 1);
  return (
    <div className="flex h-1 overflow-hidden rounded-full bg-hover" aria-hidden="true">
      <span className="bg-logged" style={{ width: `${Math.min(logged, estimate) * scale}%` }} />
      {logged > estimate && <span className="ml-0.5 flex-1 bg-over" />}
    </div>
  );
}

/** Kept in the URL, so a filtered board can be shared or reopened. */
function useScopeFilter(items: ScopeOption[]): [string | null, (id: string | null) => void] {
  const value = useSearchParams().get("item");
  const known = items.some((item) => item.id === value) ? value : null;
  const change = (id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("item", id);
    else url.searchParams.delete("item");
    window.history.replaceState(null, "", url);
  };
  return [known, change];
}

/** A teammate may have moved things while this tab was in the background. */
function useRefreshOnReturn() {
  const router = useRouter();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);
}

function announcementsFor(tasks: TaskCard[]): Announcements {
  const titleOf = (id: UniqueIdentifier) => tasks.find((task) => task.id === id)?.title ?? "Task";
  const place = (id: UniqueIdentifier) => {
    if (isStatus(id)) return `the end of ${TASK_STATUS_LABEL[id]}`;
    const over = tasks.find((task) => task.id === id);
    if (!over) return "its place";
    const column = tasks.filter((task) => task.status === over.status);
    return `position ${column.indexOf(over) + 1} of ${column.length} in ${TASK_STATUS_LABEL[over.status]}`;
  };
  return {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}, ${place(active.id)}.`,
    // Picking up reports the card as over itself, which would cut off the first announcement.
    onDragOver: ({ active, over }) => (over && over.id !== active.id ? `${titleOf(active.id)} is over ${place(over.id)}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `${titleOf(active.id)} dropped at ${place(over.id)}.` : `${titleOf(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Moving ${titleOf(active.id)} was cancelled.`,
  };
}
