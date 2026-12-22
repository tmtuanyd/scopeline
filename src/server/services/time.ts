import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@/domain/errors";
import type * as s from "@/domain/schemas";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { decodeCursor, toPage, type Page } from "@/server/cursor";
import { withActor } from "@/server/db/client";
import { memberships, projects, scopeItems, tasks, timeEntries, user } from "@/server/db/schema";
import { findActiveProject } from "./projects";

const MINUTES_IN_DAY = 1440;

export async function logTime(actor: StaffActor, input: z.output<typeof s.logTimeInput>): Promise<{ id: string }> {
  authorize(actor, "time:log");
  return withActor(actor, async (tx) => {
    const [task] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, input.taskId));
    if (!task) throw new AppError("invalid", "Choose a task.", { taskId: "Choose a task" });
    await findActiveProject(tx, task.projectId);
    // A day ahead of UTC is still "today" for a team in Auckland.
    if (input.spentOn > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) {
      throw new AppError("invalid", "Time can only be logged for days that have passed.", { spentOn: "Choose today or earlier" });
    }
    const [inserted] = await tx.insert(timeEntries).values({ ...input, orgId: actor.orgId, membershipId: actor.membershipId }).onConflictDoNothing({ target: timeEntries.id }).returning({ id: timeEntries.id });
    if (!inserted) {
      const [existing] = await tx.select({ id: timeEntries.id }).from(timeEntries).where(and(eq(timeEntries.id, input.id), eq(timeEntries.membershipId, actor.membershipId)));
      if (!existing) throw new AppError("conflict", "This id is already in use. Generate a new one.");
      return existing;
    }
    const [day] = await tx
      .select({ minutes: sql<number>`sum(${timeEntries.minutes})::int` })
      .from(timeEntries)
      .where(and(eq(timeEntries.membershipId, actor.membershipId), eq(timeEntries.spentOn, input.spentOn)));
    if ((day?.minutes ?? 0) > MINUTES_IN_DAY) throw new AppError("invalid", "That is more than 24 hours on one day.", { minutes: "More than 24 hours on this day" });
    return inserted;
  });
}

export async function deleteTimeEntry(actor: StaffActor, input: z.output<typeof s.timeEntryRef>): Promise<void> {
  authorize(actor, "time:log");
  return withActor(actor, async (tx) => {
    // The policy lets members delete their own entries and owners delete any, so no row means not allowed or gone.
    const deleted = await tx.delete(timeEntries).where(eq(timeEntries.id, input.timeEntryId)).returning({ id: timeEntries.id });
    if (deleted.length === 0) throw new AppError("not_found", "This entry is gone, or it belongs to someone else.");
  });
}

export type TimeRow = {
  id: string; projectId: string; projectName: string; taskId: string; taskTitle: string; scopeItemId: string; scopeTitle: string;
  membershipId: string; personName: string; minutes: number; spentOn: string; note: string;
};

const cursorShape = z.tuple([z.iso.date(), z.uuid()]);

/** Newest first. Keyset paging: page 500 costs the same as page 1, and new entries do not shift the pages. */
export async function listTime(actor: StaffActor, filter: { projectId: string | null }, page: s.PageQuery): Promise<Page<TimeRow>> {
  authorize(actor, "project:read");
  const after = decodeCursor(page.cursor, cursorShape);
  return withActor(actor, async (tx) => {
    const rows = await tx
      .select({
        id: timeEntries.id, projectId: tasks.projectId, projectName: projects.name, taskId: tasks.id, taskTitle: tasks.title, scopeItemId: scopeItems.id, scopeTitle: scopeItems.title,
        membershipId: timeEntries.membershipId, personName: user.name, minutes: timeEntries.minutes, spentOn: timeEntries.spentOn, note: timeEntries.note,
      })
      .from(timeEntries)
      .innerJoin(tasks, and(eq(tasks.orgId, timeEntries.orgId), eq(tasks.id, timeEntries.taskId)))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .innerJoin(scopeItems, eq(scopeItems.id, tasks.scopeItemId))
      .innerJoin(memberships, eq(memberships.id, timeEntries.membershipId))
      .innerJoin(user, eq(user.id, memberships.userId))
      .where(
        and(
          eq(timeEntries.orgId, actor.orgId),
          filter.projectId === null ? undefined : eq(tasks.projectId, filter.projectId),
          after === null ? undefined : sql`(${timeEntries.spentOn}, ${timeEntries.id}) < (${after[0]}::date, ${after[1]}::uuid)`,
        ),
      )
      .orderBy(desc(timeEntries.spentOn), desc(timeEntries.id))
      .limit(page.limit + 1);
    return toPage(rows, page.limit, (row) => [row.spentOn, row.id]);
  });
}
