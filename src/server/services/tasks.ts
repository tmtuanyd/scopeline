import "server-only";
import { and, asc, count, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { applyMove } from "@/domain/board";
import { AppError } from "@/domain/errors";
import type { TaskStatus } from "@/domain/forecast";
import type * as s from "@/domain/schemas";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { withActor, type Tx } from "@/server/db/client";
import { lockFor } from "@/server/db/locks";
import { memberships, scopeItems, tasks, timeEntries, user } from "@/server/db/schema";
import { findActiveProject } from "./projects";

export type TaskCard = {
  id: string; title: string; status: TaskStatus; scopeItemId: string; scopeTitle: string; estimateMinutes: number; loggedMinutes: number;
  assignee: { id: string; name: string } | null;
};

export async function listTasks(actor: StaffActor, projectId: string): Promise<TaskCard[]> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const logged = tx
      .select({ taskId: timeEntries.taskId, minutes: sql<number>`sum(${timeEntries.minutes})::int`.as("minutes") })
      .from(timeEntries)
      .innerJoin(tasks, and(eq(tasks.orgId, timeEntries.orgId), eq(tasks.id, timeEntries.taskId)))
      .where(eq(tasks.projectId, projectId))
      .groupBy(timeEntries.taskId)
      .as("logged");
    const rows = await tx
      .select({
        id: tasks.id, title: tasks.title, status: tasks.status, scopeItemId: tasks.scopeItemId, scopeTitle: scopeItems.title, estimateMinutes: tasks.estimateMinutes,
        loggedMinutes: sql<number>`coalesce(${logged.minutes}, 0)`, assigneeId: tasks.assigneeId, assigneeName: user.name,
      })
      .from(tasks)
      .innerJoin(scopeItems, eq(scopeItems.id, tasks.scopeItemId))
      .leftJoin(logged, eq(logged.taskId, tasks.id))
      .leftJoin(memberships, eq(memberships.id, tasks.assigneeId))
      .leftJoin(user, eq(user.id, memberships.userId))
      .where(eq(tasks.projectId, projectId))
      .orderBy(asc(tasks.position), asc(tasks.id));
    return rows.map(({ assigneeId, assigneeName, ...task }) => ({ ...task, assignee: assigneeId && assigneeName ? { id: assigneeId, name: assigneeName } : null }));
  });
}

const MAX_TASKS = 500;

async function requireScopeItem(tx: Tx, projectId: string, scopeItemId: string): Promise<void> {
  const [item] = await tx.select({ id: scopeItems.id }).from(scopeItems).where(and(eq(scopeItems.id, scopeItemId), eq(scopeItems.projectId, projectId)));
  if (!item) throw new AppError("invalid", "Choose a scope item of this project.", { scopeItemId: "Choose a scope item" });
}

async function requireAssignee(tx: Tx, membershipId: string | null): Promise<void> {
  if (membershipId === null) return;
  const [member] = await tx.select({ role: memberships.role }).from(memberships).where(eq(memberships.id, membershipId));
  if (!member || member.role === "client") throw new AppError("invalid", "Choose someone on your team.", { assigneeId: "Choose someone on your team" });
}

async function findTask(tx: Tx, taskId: string): Promise<{ projectId: string }> {
  const [task] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw new AppError("not_found", "This task no longer exists.");
  return task;
}

type NewTask = Pick<z.output<typeof s.createTaskInput>, "projectId" | "scopeItemId" | "title" | "estimateMinutes" | "assigneeId">;

/** Adds the task at the end of "To do". Shared with requests that turn out to be in scope. */
export async function insertTask(tx: Tx, actor: StaffActor, input: NewTask): Promise<string> {
  await findActiveProject(tx, input.projectId);
  await requireScopeItem(tx, input.projectId, input.scopeItemId);
  await requireAssignee(tx, input.assigneeId);
  await lockFor(tx, `board:${input.projectId}`);
  const [current] = await tx.select({ n: count(), last: sql<number>`coalesce(max(${tasks.position}), -1)` }).from(tasks).where(eq(tasks.projectId, input.projectId));
  if ((current?.n ?? 0) >= MAX_TASKS) throw new AppError("conflict", `A project can hold ${MAX_TASKS} tasks.`);
  const [row] = await tx.insert(tasks).values({ ...input, orgId: actor.orgId, position: (current?.last ?? -1) + 1 }).returning({ id: tasks.id });
  if (!row) throw new AppError("internal", "The task was not saved.");
  return row.id;
}

export async function createTask(actor: StaffActor, input: z.output<typeof s.createTaskInput>): Promise<{ id: string }> {
  authorize(actor, "task:manage");
  return withActor(actor, async (tx) => ({ id: await insertTask(tx, actor, input) }));
}

export async function updateTask(actor: StaffActor, { taskId, ...fields }: z.output<typeof s.updateTaskInput>): Promise<void> {
  authorize(actor, "task:manage");
  return withActor(actor, async (tx) => {
    const { projectId } = await findTask(tx, taskId);
    await findActiveProject(tx, projectId);
    await requireScopeItem(tx, projectId, fields.scopeItemId);
    await requireAssignee(tx, fields.assigneeId);
    await tx.update(tasks).set(fields).where(eq(tasks.id, taskId));
  });
}

export async function deleteTask(actor: StaffActor, input: z.output<typeof s.taskRef>): Promise<void> {
  authorize(actor, "task:manage");
  return withActor(actor, async (tx) => {
    const { projectId } = await findTask(tx, input.taskId);
    await findActiveProject(tx, projectId);
    const [entry] = await tx.select({ id: timeEntries.id }).from(timeEntries).where(eq(timeEntries.taskId, input.taskId)).limit(1);
    if (entry) throw new AppError("conflict", "This task has logged time, so it has to stay. Delete its time entries first.");
    await tx.delete(tasks).where(eq(tasks.id, input.taskId));
  });
}

/**
 * Moves a card and renumbers its new column. The lock makes concurrent moves on one board run one after
 * the other, each against the order the previous one left behind.
 */
export async function moveTask(actor: StaffActor, move: z.output<typeof s.moveTaskInput>): Promise<void> {
  authorize(actor, "task:manage");
  return withActor(actor, async (tx) => {
    const { projectId } = await findTask(tx, move.taskId);
    await findActiveProject(tx, projectId);
    await lockFor(tx, `board:${projectId}`);
    const board = await tx.select({ id: tasks.id, status: tasks.status }).from(tasks).where(eq(tasks.projectId, projectId)).orderBy(asc(tasks.position), asc(tasks.id));
    const column = applyMove(board, move).flatMap((task) => (task.status === move.status ? [task.id] : []));
    await tx.execute(sql`
      update ${tasks} set status = ${move.status}, position = next.position::int
      from unnest(${sql.param(column)}::uuid[]) with ordinality as next(id, position)
      where ${tasks.id} = next.id`);
  });
}
