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
