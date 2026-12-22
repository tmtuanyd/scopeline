import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { emptyEstimates, type ScopeUsage } from "@/domain/forecast";
import type { Tx } from "@/server/db/client";
import { costRates, memberships, scopeItems, tasks, timeEntries } from "@/server/db/schema";

export type ScopeRow = ScopeUsage & {
  id: string; projectId: string; position: number; title: string; description: string; priceMinor: number; changedByVersionId: string | null;
};

/** Scope items with their hours. Tasks and time are summed separately: joining both would multiply the rows. */
export async function loadScope(tx: Tx, projectIds: string[]): Promise<ScopeRow[]> {
  if (projectIds.length === 0) return [];
  const items = await tx.select().from(scopeItems).where(inArray(scopeItems.projectId, projectIds)).orderBy(asc(scopeItems.position), asc(scopeItems.id));
  const estimates = await tx
    .select({ scopeItemId: tasks.scopeItemId, status: tasks.status, minutes: sql<number>`sum(${tasks.estimateMinutes})::int` })
    .from(tasks)
    .where(inArray(tasks.projectId, projectIds))
    .groupBy(tasks.scopeItemId, tasks.status);
  const logged = await tx
    .select({ scopeItemId: tasks.scopeItemId, minutes: sql<number>`sum(${timeEntries.minutes})::int` })
    .from(tasks)
    .innerJoin(timeEntries, and(eq(timeEntries.orgId, tasks.orgId), eq(timeEntries.taskId, tasks.id)))
    .where(inArray(tasks.projectId, projectIds))
    .groupBy(tasks.scopeItemId);

  const loggedByItem = new Map(logged.map((row) => [row.scopeItemId, row.minutes]));
  const rows = new Map(
    items.map((item) => [
      item.id,
      {
        id: item.id, projectId: item.projectId, position: item.position, title: item.title, description: item.description, priceMinor: item.priceMinor,
        budgetMinutes: item.budgetMinutes, changedByVersionId: item.changedByVersionId, loggedMinutes: loggedByItem.get(item.id) ?? 0, estimateByStatus: emptyEstimates(),
      } satisfies ScopeRow,
    ]),
  );
  for (const { scopeItemId, status, minutes } of estimates) {
    const row = rows.get(scopeItemId);
    if (row) row.estimateByStatus[status] = minutes;
  }
  return [...rows.values()];
}

export type ProjectCost = {
  costMinor: number;
  /** Hours by people without a cost rate. They are missing from the cost, so the page has to say so. */
  unratedMinutes: number;
};

/** Each entry is priced at the rate that applied on its own day. Row-level security returns rates to owners only. */
export async function loadCost(tx: Tx, projectId: string): Promise<ProjectCost> {
  const rate = sql<number | null>`(
    select ${costRates.hourlyMinor} from ${costRates}
    where ${costRates.membershipId} = ${timeEntries.membershipId} and ${costRates.effectiveFrom} <= ${timeEntries.spentOn}
    order by ${costRates.effectiveFrom} desc limit 1)`;
  const [row] = await tx
    .select({
      costMinor: sql<number>`coalesce(round(sum(${timeEntries.minutes} * ${rate}) / 60.0), 0)::float8`,
      unratedMinutes: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${rate} is null), 0)::int`,
    })
    .from(timeEntries)
    .innerJoin(tasks, and(eq(tasks.orgId, timeEntries.orgId), eq(tasks.id, timeEntries.taskId)))
    .where(eq(tasks.projectId, projectId));
  return row ?? { costMinor: 0, unratedMinutes: 0 };
}

/** The team's average cost per hour, for a project where nothing is logged yet. Null when no rate is set. */
export async function loadAverageRate(tx: Tx): Promise<number | null> {
  const latest = tx
    .selectDistinctOn([costRates.membershipId], { hourly: costRates.hourlyMinor })
    .from(costRates)
    .innerJoin(memberships, eq(memberships.id, costRates.membershipId))
    .where(sql`${memberships.deactivatedAt} is null`)
    .orderBy(costRates.membershipId, sql`${costRates.effectiveFrom} desc`)
    .as("latest");
  const [row] = await tx.select({ average: sql<number | null>`round(avg(${latest.hourly}))::float8` }).from(latest);
  return row?.average ?? null;
}
