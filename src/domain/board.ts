import type { TaskStatus } from "./forecast";

export type BoardTask = { id: string; status: TaskStatus };

/**
 * A move says where the task should land relative to a neighbour, not at which index. Two people can move
 * cards at once and both intentions still make sense against whatever order the server holds.
 */
export type Move = { taskId: string; status: TaskStatus; beforeId: string | null };

/** `tasks` is ordered: the position of a task in the array is its position in its column. */
export function applyMove<T extends BoardTask>(tasks: readonly T[], move: Move): T[] {
  const task = tasks.find((t) => t.id === move.taskId);
  if (!task || move.beforeId === move.taskId) return [...tasks];
  const rest = tasks.filter((t) => t.id !== move.taskId);
  const moved = { ...task, status: move.status };
  const anchor = rest.findIndex((t) => t.id === move.beforeId && t.status === move.status);
  // No anchor, or the anchor has left the column since: go to the end.
  return anchor === -1 ? [...rest, moved] : rest.toSpliced(anchor, 0, moved);
}

export type PendingMove = Move & { requestId: string };

/** What to draw: the server's order with every unconfirmed move replayed on top. Dropping a move undoes it. */
export function withPending<T extends BoardTask>(confirmed: readonly T[], pending: readonly PendingMove[]): T[] {
  return pending.reduce<T[]>((tasks, move) => applyMove(tasks, move), [...confirmed]);
}

export function isNoop(tasks: readonly BoardTask[], move: Move): boolean {
  const task = tasks.find((t) => t.id === move.taskId);
  if (!task) return true;
  const column = (list: readonly BoardTask[]) => list.filter((t) => t.status === move.status).map((t) => t.id).join();
  return task.status === move.status && column(tasks) === column(applyMove(tasks, move));
}

/**
 * What dropping `taskId` on a target means. The target is a column, or a card that the dragged card pushes
 * aside: upwards when dragging down the same column, downwards otherwise.
 */
export function moveOnto(tasks: readonly BoardTask[], taskId: string, target: { column: TaskStatus } | { taskId: string }): Move | null {
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return null;
  if ("column" in target) return { taskId, status: target.column, beforeId: null };
  const over = tasks.find((t) => t.id === target.taskId);
  if (!over || over.id === taskId) return null;
  const column = tasks.filter((t) => t.status === over.status).map((t) => t.id);
  const isDraggingDown = task.status === over.status && column.indexOf(taskId) < column.indexOf(over.id);
  return { taskId, status: over.status, beforeId: isDraggingDown ? (column[column.indexOf(over.id) + 1] ?? null) : over.id };
}
