import "server-only";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { ChangeOrderStatus } from "@/domain/change-order";
import { AppError } from "@/domain/errors";
import type { ClientActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { withActor, type Tx } from "@/server/db/client";
import { changeOrderLines, changeOrders, changeOrderVersions, clients, projects, requests, scopeItems, tasks } from "@/server/db/schema";
import { listAudit, type AuditRow } from "./audit";

/**
 * Everything the client portal reads. Columns are always named: the scopeline_client role has no right to
 * read hour budgets, estimates, time, rates or internal notes, so `select *` here is a database error.
 */

export type PortalScopeItem = { id: string; title: string; description: string; priceMinor: number; tasks: number; tasksDone: number; isAddition: boolean };
export type PortalLine = { id: string; title: string; priceMinor: number; extendsTitle: string | null };
export type PortalVersion = {
  id: string; version: number; status: Exclude<ChangeOrderStatus, "draft">; title: string; reason: string; sentAt: Date | null; decidedAt: Date | null;
  decidedByName: string | null; decisionNote: string | null; lines: PortalLine[]; totalMinor: number;
};
export type PortalChangeOrder = { id: string; number: number; projectId: string; current: PortalVersion; versions: PortalVersion[] };
export type PortalProject = { id: string; name: string; summary: string; dueOn: string | null; scopeAgreedAt: Date | null; archivedAt: Date | null };
export type PortalRequest = { id: string; title: string; body: string; status: "open" | "in_scope" | "change_order"; createdByName: string; changeOrderId: string | null; createdAt: Date };

const projectColumns = { id: projects.id, name: projects.name, summary: projects.summary, dueOn: projects.dueOn, scopeAgreedAt: projects.scopeAgreedAt, archivedAt: projects.archivedAt };

async function loadScope(tx: Tx, projectIds: string[]): Promise<(PortalScopeItem & { projectId: string })[]> {
  if (projectIds.length === 0) return [];
  const items = await tx
    .select({
      id: scopeItems.id, projectId: scopeItems.projectId, title: scopeItems.title, description: scopeItems.description, priceMinor: scopeItems.priceMinor,
      isAddition: sql<boolean>`${scopeItems.changedByVersionId} is not null`,
    })
    .from(scopeItems)
    .where(inArray(scopeItems.projectId, projectIds))
    .orderBy(asc(scopeItems.position), asc(scopeItems.id));
  const progress = await tx
    .select({ scopeItemId: tasks.scopeItemId, tasks: count(tasks.id), tasksDone: sql<number>`(count(${tasks.id}) filter (where ${tasks.status} = 'done'))::int` })
    .from(tasks)
    .where(inArray(tasks.projectId, projectIds))
    .groupBy(tasks.scopeItemId);
  const byItem = new Map(progress.map((row) => [row.scopeItemId, row]));
  return items.map((item) => ({ ...item, tasks: byItem.get(item.id)?.tasks ?? 0, tasksDone: byItem.get(item.id)?.tasksDone ?? 0 }));
}

async function loadChangeOrders(tx: Tx, projectIds: string[]): Promise<PortalChangeOrder[]> {
  if (projectIds.length === 0) return [];
  const v = changeOrderVersions;
  const versions = await tx
    .select({
      id: v.id, projectId: v.projectId, changeOrderId: v.changeOrderId, number: changeOrders.number, version: v.version, status: v.status, title: v.title, reason: v.reason,
      sentAt: v.sentAt, decidedAt: v.decidedAt, decidedByName: v.decidedByName, decisionNote: v.decisionNote,
    })
    .from(v)
    .innerJoin(changeOrders, eq(changeOrders.id, v.changeOrderId))
    .where(inArray(v.projectId, projectIds))
    .orderBy(desc(changeOrders.number), desc(v.version));
  if (versions.length === 0) return [];
  const lines = await tx
    .select({ id: changeOrderLines.id, versionId: changeOrderLines.versionId, title: changeOrderLines.title, priceMinor: changeOrderLines.priceMinor, extendsTitle: scopeItems.title })
    .from(changeOrderLines)
    .leftJoin(scopeItems, eq(scopeItems.id, changeOrderLines.scopeItemId))
    .where(inArray(changeOrderLines.versionId, versions.map((version) => version.id)))
    .orderBy(asc(changeOrderLines.position));
  const linesByVersion = Map.groupBy(lines, (line) => line.versionId);
  return [...Map.groupBy(versions, (version) => version.changeOrderId)].flatMap(([id, rows]) => {
    const history = rows.flatMap(({ changeOrderId: _order, projectId: _project, number: _number, status, ...version }) => {
      if (status === "draft") return []; // also hidden by row-level security
      const own = (linesByVersion.get(version.id) ?? []).map(({ versionId: _version, ...line }) => line);
      return [{ ...version, status, lines: own, totalMinor: own.reduce((sum, line) => sum + line.priceMinor, 0) }];
    });
    const [current] = history;
    const [first] = rows;
    return current && first ? [{ id, number: first.number, projectId: first.projectId, current, versions: history }] : [];
  });
}

export type PortalHome = { clientName: string; projects: (PortalProject & { priceMinor: number; tasks: number; tasksDone: number })[]; waiting: PortalChangeOrder[] };

export async function getPortalHome(actor: ClientActor): Promise<PortalHome> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const [client] = await tx.select({ name: clients.name }).from(clients);
    const rows = await tx.select(projectColumns).from(projects).orderBy(desc(projects.scopeAgreedAt));
    const ids = rows.map((row) => row.id);
    const scope = Map.groupBy(await loadScope(tx, ids), (item) => item.projectId);
    const orders = await loadChangeOrders(tx, ids);
    return {
      clientName: client?.name ?? "",
      projects: rows.map((project) => {
        const items = scope.get(project.id) ?? [];
        const sum = (pick: (item: PortalScopeItem) => number) => items.reduce((total, item) => total + pick(item), 0);
        return { ...project, priceMinor: sum((i) => i.priceMinor), tasks: sum((i) => i.tasks), tasksDone: sum((i) => i.tasksDone) };
      }),
      waiting: orders.filter((order) => order.current.status === "sent"),
    };
  });
}

export type PortalProjectView = { project: PortalProject; items: PortalScopeItem[]; changeOrders: PortalChangeOrder[]; requests: PortalRequest[] };

export async function getPortalProject(actor: ClientActor, projectId: string): Promise<PortalProjectView> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const [project] = await tx.select(projectColumns).from(projects).where(eq(projects.id, projectId));
    if (!project) throw new AppError("not_found", "This project does not exist.");
    const asked = await tx
      .select({ id: requests.id, title: requests.title, body: requests.body, status: requests.status, createdByName: requests.createdByName, changeOrderId: requests.changeOrderId, createdAt: requests.createdAt })
      .from(requests)
      .where(eq(requests.projectId, projectId))
      .orderBy(desc(requests.createdAt));
    return { project, items: await loadScope(tx, [projectId]), changeOrders: await loadChangeOrders(tx, [projectId]), requests: asked };
  });
}

export type PortalChangeOrderView = { project: PortalProject; order: PortalChangeOrder; audit: AuditRow[]; currentPriceMinor: number };

export async function getPortalChangeOrder(actor: ClientActor, changeOrderId: string): Promise<PortalChangeOrderView> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const [row] = await tx
      .select({ project: projectColumns })
      .from(changeOrderVersions)
      .innerJoin(projects, eq(projects.id, changeOrderVersions.projectId))
      .where(and(eq(changeOrderVersions.changeOrderId, changeOrderId)))
      .limit(1);
    const order = row && (await loadChangeOrders(tx, [row.project.id])).find((candidate) => candidate.id === changeOrderId);
    if (!order) throw new AppError("not_found", "This change order does not exist.");
    const items = await loadScope(tx, [row.project.id]);
    return {
      project: row.project, order, audit: await listAudit(tx, { changeOrderId }, { before: null, limit: 100 }),
      currentPriceMinor: items.reduce((sum, item) => sum + item.priceMinor, 0),
    };
  });
}
