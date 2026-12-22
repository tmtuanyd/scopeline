import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import { forecastMargin, summariseProject, type Margin, type ProjectOutlook } from "@/domain/forecast";
import { can } from "@/domain/permissions";
import type * as s from "@/domain/schemas";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { withActor, type Tx } from "@/server/db/client";
import { changeOrderLines, changeOrderVersions, clients, projects, requests, scopeItems } from "@/server/db/schema";
import { recordAudit } from "./audit";
import { reservePlanRoom } from "./plan-limits";
import { loadAverageRate, loadCost, loadScope, type ScopeRow } from "./usage";

export type Project = typeof projects.$inferSelect & { clientName: string };

export async function findProject(tx: Tx, projectId: string): Promise<Project> {
  const [row] = await tx.select({ project: projects, clientName: clients.name }).from(projects).innerJoin(clients, eq(clients.id, projects.clientId)).where(eq(projects.id, projectId));
  if (!row) throw new AppError("not_found", "This project does not exist.");
  return { ...row.project, clientName: row.clientName };
}

/** Work is only planned and logged against a scope both sides agreed to. */
export async function findActiveProject(tx: Tx, projectId: string): Promise<Project> {
  const project = await findProject(tx, projectId);
  if (project.archivedAt) throw new AppError("conflict", "This project is archived. Restore it first.");
  if (!project.scopeAgreedAt) throw new AppError("conflict", "Agree the scope before planning work on it.");
  return project;
}

export type ProjectSummary = Project & { items: ScopeRow[]; outlook: ProjectOutlook; openRequests: number; awaitingClient: number };

export async function listProjects(actor: StaffActor, filter: { archived: boolean }): Promise<ProjectSummary[]> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const rows = await tx
      .select({ project: projects, clientName: clients.name })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(filter.archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt))
      .orderBy(asc(projects.createdAt), asc(projects.id));
    const ids = rows.map((row) => row.project.id);
    const scope = Map.groupBy(await loadScope(tx, ids), (item) => item.projectId);
    const open = await countByProject(tx, "requests", ids);
    const sent = await countByProject(tx, "sent_versions", ids);
    return rows.map(({ project, clientName }) => {
      const items = scope.get(project.id) ?? [];
      return { ...project, clientName, items, outlook: summariseProject(items), openRequests: open.get(project.id) ?? 0, awaitingClient: sent.get(project.id) ?? 0 };
    });
  });
}

async function countByProject(tx: Tx, what: "requests" | "sent_versions", projectIds: string[]): Promise<Map<string, number>> {
  if (projectIds.length === 0) return new Map();
  const table = what === "requests" ? requests : changeOrderVersions;
  const condition = what === "requests" ? eq(requests.status, "open") : eq(changeOrderVersions.status, "sent");
  const rows = await tx.select({ projectId: table.projectId, n: count() }).from(table).where(and(inArray(table.projectId, projectIds), condition)).groupBy(table.projectId);
  return new Map(rows.map((row) => [row.projectId, row.n]));
}

export type Finance =
  /** The viewer may not see margin, or no cost rate exists to work it out from. */
  | { visible: false; reason: "role" | "no_rates" }
  | { visible: true; margin: Margin; unratedMinutes: number };

export type ProjectOverview = {
  project: Project;
  items: ScopeRow[];
  outlook: ProjectOutlook;
  /** What approved change orders have added to the first agreement. */
  approvedChanges: { count: number; priceMinor: number; budgetMinutes: number };
  finance: Finance;
};

export async function getProjectOverview(actor: StaffActor, projectId: string): Promise<ProjectOverview> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const project = await findProject(tx, projectId);
    const items = await loadScope(tx, [projectId]);
    const outlook = summariseProject(items);
    const [approved] = await tx
      .select({
        count: sql<number>`count(distinct ${changeOrderVersions.id})::int`,
        priceMinor: sql<number>`coalesce(sum(${changeOrderLines.priceMinor}), 0)::float8`,
        budgetMinutes: sql<number>`coalesce(sum(${changeOrderLines.budgetMinutes}), 0)::int`,
      })
      .from(changeOrderVersions)
      .innerJoin(changeOrderLines, eq(changeOrderLines.versionId, changeOrderVersions.id))
      .where(and(eq(changeOrderVersions.projectId, projectId), eq(changeOrderVersions.status, "approved")));
    return { project, items, outlook, approvedChanges: approved ?? { count: 0, priceMinor: 0, budgetMinutes: 0 }, finance: await loadFinance(tx, actor, project, items, outlook) };
  });
}

async function loadFinance(tx: Tx, actor: StaffActor, project: Project, items: ScopeRow[], outlook: ProjectOutlook): Promise<Finance> {
  if (!can(actor.role, "margin:read")) return { visible: false, reason: "role" };
  const { costMinor, unratedMinutes } = await loadCost(tx, project.id);
  const averageRate = await loadAverageRate(tx);
  const ratedMinutes = outlook.loggedMinutes - unratedMinutes;
  if (averageRate === null && ratedMinutes === 0) return { visible: false, reason: "no_rates" };
  const margin = forecastMargin({
    priceMinor: items.reduce((sum, item) => sum + item.priceMinor, 0),
    costSoFarMinor: costMinor,
    loggedMinutes: ratedMinutes,
    expectedMinutes: outlook.expectedMinutes,
    fallbackHourlyMinor: averageRate ?? 0,
  });
  return { visible: true, margin, unratedMinutes };
}

export async function listClients(actor: StaffActor): Promise<{ id: string; name: string }[]> {
  authorize(actor, "project:read");
  return withActor(actor, (tx) => tx.select({ id: clients.id, name: clients.name }).from(clients).orderBy(asc(clients.name)));
}

const MAX_CLIENTS = 200;

export async function createProject(actor: StaffActor, input: z.output<typeof s.createProjectInput>): Promise<{ id: string }> {
  authorize(actor, "project:manage");
  return withActor(actor, async (tx) => {
    await reservePlanRoom(tx, actor.orgId, "activeProjects");
    const clientId = "id" in input.client ? input.client.id : await createClient(tx, actor, input.client.name);
    const [known] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId));
    if (!known) throw new AppError("invalid", "Choose one of your clients.", { client: "Choose one of your clients" });
    const [row] = await tx
      .insert(projects)
      .values({ orgId: actor.orgId, clientId, name: input.name, summary: input.summary, dueOn: input.dueOn })
      .returning({ id: projects.id });
    if (!row) throw new AppError("internal", "The project was not saved.");
    return row;
  });
}

async function createClient(tx: Tx, actor: StaffActor, name: string): Promise<string> {
  const [total] = await tx.select({ n: count() }).from(clients);
  if ((total?.n ?? 0) >= MAX_CLIENTS) throw new AppError("conflict", `A workspace can hold ${MAX_CLIENTS} clients.`);
  const [row] = await tx.insert(clients).values({ orgId: actor.orgId, name }).returning({ id: clients.id });
  if (!row) throw new AppError("internal", "The client was not saved.");
  return row.id;
}

export async function setProjectArchived(actor: StaffActor, input: z.output<typeof s.setArchivedInput>): Promise<void> {
  authorize(actor, "project:manage");
  return withActor(actor, async (tx) => {
    const project = await findProject(tx, input.projectId);
    if (Boolean(project.archivedAt) === input.archived) return;
    if (!input.archived) await reservePlanRoom(tx, actor.orgId, "activeProjects");
    await tx.update(projects).set({ archivedAt: input.archived ? new Date() : null }).where(eq(projects.id, project.id));
    await recordAudit(tx, actor, { action: input.archived ? "project.archived" : "project.restored", projectId: project.id, changeOrderId: null, detail: {} });
  });
}

/* ---------- Scope, while it is still being priced ---------- */

const MAX_SCOPE_ITEMS = 60;

async function requireOpenScope(tx: Tx, projectId: string): Promise<Project> {
  const project = await findProject(tx, projectId);
  if (project.scopeAgreedAt) throw new AppError("conflict", "The scope is agreed. Use a change order to alter it.");
  return project;
}

async function openScopeOf(tx: Tx, scopeItemId: string): Promise<void> {
  const [item] = await tx.select({ projectId: scopeItems.projectId }).from(scopeItems).where(eq(scopeItems.id, scopeItemId));
  if (!item) throw new AppError("not_found", "This scope item does not exist.");
  await requireOpenScope(tx, item.projectId);
}

export async function addScopeItem(actor: StaffActor, input: z.output<typeof s.addScopeItemInput>): Promise<{ id: string }> {
  authorize(actor, "scope:edit");
  return withActor(actor, async (tx) => {
    const project = await requireOpenScope(tx, input.projectId);
    const [last] = await tx.select({ position: scopeItems.position, n: sql<number>`(count(*) over ())::int` }).from(scopeItems).where(eq(scopeItems.projectId, project.id)).orderBy(desc(scopeItems.position)).limit(1);
    if ((last?.n ?? 0) >= MAX_SCOPE_ITEMS) throw new AppError("conflict", `A project can hold ${MAX_SCOPE_ITEMS} scope items.`);
    const [row] = await tx.insert(scopeItems).values({ ...input, orgId: actor.orgId, position: (last?.position ?? -1) + 1 }).returning({ id: scopeItems.id });
    if (!row) throw new AppError("internal", "The scope item was not saved.");
    return row;
  });
}

export async function updateScopeItem(actor: StaffActor, { scopeItemId, ...fields }: z.output<typeof s.updateScopeItemInput>): Promise<void> {
  authorize(actor, "scope:edit");
  return withActor(actor, async (tx) => {
    await openScopeOf(tx, scopeItemId);
    await tx.update(scopeItems).set(fields).where(eq(scopeItems.id, scopeItemId));
  });
}

export async function deleteScopeItem(actor: StaffActor, input: z.output<typeof s.scopeItemRef>): Promise<void> {
  authorize(actor, "scope:edit");
  return withActor(actor, async (tx) => {
    await openScopeOf(tx, input.scopeItemId);
    await tx.delete(scopeItems).where(eq(scopeItems.id, input.scopeItemId));
  });
}

export async function agreeScope(actor: StaffActor, input: z.output<typeof s.projectRef>): Promise<void> {
  authorize(actor, "scope:edit");
  return withActor(actor, async (tx) => {
    const project = await requireOpenScope(tx, input.projectId);
    const [items] = await tx.select({ n: count() }).from(scopeItems).where(eq(scopeItems.projectId, project.id));
    if ((items?.n ?? 0) === 0) throw new AppError("conflict", "Add at least one scope item first.");
    await tx.update(projects).set({ scopeAgreedAt: new Date() }).where(eq(projects.id, project.id));
    await recordAudit(tx, actor, { action: "scope.agreed", projectId: project.id, changeOrderId: null, detail: {} });
  });
}
