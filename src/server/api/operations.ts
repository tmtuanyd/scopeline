import "server-only";
import { z } from "zod";
import { assessScope } from "@/domain/forecast";
import * as s from "@/domain/schemas";
import * as changeOrders from "@/server/services/change-orders";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";
import * as time from "@/server/services/time";
import type { ScopeRow } from "@/server/services/usage";
import { defineOperation, type Operation } from "./operation";

/** The public shape of each resource. Changing one is a change to the v1 contract. */

const id = z.uuid();
const instant = z.iso.datetime();
const minutes = z.number().int();
const money = z.number().int().describe("Minor units of the workspace currency");
const health = z.enum(["unplanned", "on_track", "heading_over", "over", "finished"]);

const projectResource = z
  .object({
    id, name: z.string(), summary: z.string(), clientId: id, clientName: z.string(), dueOn: z.iso.date().nullable(), currency: z.string(),
    scopeAgreedAt: instant.nullable().describe("Null while the scope is still being priced"), archivedAt: instant.nullable(), createdAt: instant,
    budgetMinutes: minutes, loggedMinutes: minutes, expectedMinutes: minutes.describe("Forecast total at completion"), progress: z.number().min(0).max(1), health,
  })
  .meta({ id: "Project" });

const scopeItemResource = z
  .object({
    id, projectId: id, position: z.number().int(), title: z.string(), description: z.string(), priceMinor: money, budgetMinutes: minutes, loggedMinutes: minutes,
    expectedMinutes: minutes.nullable().describe("Null when the item has no tasks to forecast from"), progress: z.number().min(0).max(1).nullable(), health,
  })
  .meta({ id: "ScopeItem" });

const taskResource = z
  .object({ id, title: z.string(), status: z.enum(["todo", "doing", "review", "done"]), scopeItemId: id, estimateMinutes: minutes, loggedMinutes: minutes })
  .meta({ id: "Task" });

const timeEntryResource = z
  .object({ id, projectId: id, taskId: id, taskTitle: z.string(), scopeItemId: id, membershipId: id, personName: z.string(), minutes, spentOn: z.iso.date(), note: z.string() })
  .meta({ id: "TimeEntry" });

const changeOrderResource = z
  .object({
    id, projectId: id, number: z.number().int(),
    current: z.object({
      id, version: z.number().int(), status: z.enum(["draft", "sent", "approved", "declined", "withdrawn"]), title: z.string(), reason: z.string(), internalNote: z.string(),
      sentAt: instant.nullable(), decidedAt: instant.nullable(), decidedByName: z.string().nullable(), decisionNote: z.string().nullable(),
      lines: z.array(z.object({ id, scopeItemId: id.nullable(), title: z.string(), priceMinor: money, budgetMinutes: minutes })),
      total: z.object({ priceMinor: money, budgetMinutes: minutes }),
    }),
  })
  .meta({ id: "ChangeOrder" });

const created = z.object({ id });
const list = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) });

const projectParams = z.object({ projectId: id });
const orderParams = z.object({ changeOrderId: id });

function toScopeItem(row: ScopeRow) {
  const { forecast, health: state } = assessScope(row);
  const known = forecast.method !== "none";
  return { ...row, expectedMinutes: known ? forecast.totalMinutes : null, progress: known ? forecast.progress : null, health: state };
}

/** JSON has no Date; `instant` describes what the client receives. */
const json = (date: Date | null) => date?.toISOString() ?? null;

export const operations = {
  listProjects: defineOperation({
    id: "listProjects", method: "GET", path: "/projects", tag: "Projects", permission: "project:read", summary: "List projects with their budget outlook",
    query: z.object({ status: z.enum(["active", "archived"]).default("active") }),
    response: list(projectResource),
    handle: async ({ actor, currency }, { query }) => {
      const rows = await projects.listProjects(actor, { archived: query.status === "archived" });
      return { items: rows.map((row) => ({ ...row, ...row.outlook, currency, scopeAgreedAt: json(row.scopeAgreedAt), archivedAt: json(row.archivedAt), createdAt: row.createdAt.toISOString() })) };
    },
  }),
  createProject: defineOperation({
    id: "createProject", method: "POST", path: "/projects", tag: "Projects", permission: "project:manage", summary: "Create a project, within the plan's limit",
    body: s.createProjectInput, response: created,
    handle: ({ actor }, { body }) => projects.createProject(actor, body),
  }),
  getProject: defineOperation({
    id: "getProject", method: "GET", path: "/projects/{projectId}", tag: "Projects", permission: "project:read", summary: "Read one project",
    params: projectParams, response: projectResource,
    handle: async ({ actor, currency }, { params }) => {
      const { project, outlook } = await projects.getProjectOverview(actor, params.projectId);
      return { ...project, ...outlook, currency, scopeAgreedAt: json(project.scopeAgreedAt), archivedAt: json(project.archivedAt), createdAt: project.createdAt.toISOString() };
    },
  }),
  listTasks: defineOperation({
    id: "listTasks", method: "GET", path: "/projects/{projectId}/tasks", tag: "Projects", permission: "project:read", summary: "List a project's tasks in board order",
    params: projectParams, response: list(taskResource),
    handle: async ({ actor }, { params }) => ({ items: await tasks.listTasks(actor, params.projectId) }),
  }),
  listScopeItems: defineOperation({
    id: "listScopeItems", method: "GET", path: "/projects/{projectId}/scope-items", tag: "Scope items", permission: "project:read", summary: "List a project's scope with hours used and forecast",
    params: projectParams, response: list(scopeItemResource),
    handle: async ({ actor }, { params }) => ({ items: (await projects.getProjectOverview(actor, params.projectId)).items.map(toScopeItem) }),
  }),
  addScopeItem: defineOperation({
    id: "addScopeItem", method: "POST", path: "/projects/{projectId}/scope-items", tag: "Scope items", permission: "scope:edit", summary: "Add an item while the scope is not agreed yet",
    params: projectParams, body: s.scopeItemFields, response: created,
    handle: ({ actor }, { params, body }) => projects.addScopeItem(actor, { ...params, ...body }),
  }),
  updateScopeItem: defineOperation({
    id: "updateScopeItem", method: "PUT", path: "/scope-items/{scopeItemId}", tag: "Scope items", permission: "scope:edit", summary: "Replace an item while the scope is not agreed yet",
    params: s.scopeItemRef, body: s.scopeItemFields,
    handle: ({ actor }, { params, body }) => projects.updateScopeItem(actor, { ...params, ...body }),
  }),
  deleteScopeItem: defineOperation({
    id: "deleteScopeItem", method: "DELETE", path: "/scope-items/{scopeItemId}", tag: "Scope items", permission: "scope:edit", summary: "Delete an item while the scope is not agreed yet",
    params: s.scopeItemRef,
    handle: ({ actor }, { params }) => projects.deleteScopeItem(actor, params),
  }),
  listTimeEntries: defineOperation({
    id: "listTimeEntries", method: "GET", path: "/time-entries", tag: "Time entries", permission: "project:read", summary: "List logged time, newest first",
    query: s.pageQuery.extend({ projectId: id.optional() }),
    response: z.object({ items: z.array(timeEntryResource), nextCursor: z.string().nullable() }),
    handle: ({ actor }, { query: { projectId, ...page } }) => time.listTime(actor, { projectId: projectId ?? null }, page),
  }),
  logTime: defineOperation({
    id: "logTime", method: "POST", path: "/time-entries", tag: "Time entries", permission: "time:log", summary: "Log time as the key's owner. Safe to retry with the same id",
    body: s.logTimeInput, response: created,
    handle: ({ actor }, { body }) => time.logTime(actor, body),
  }),
  deleteTimeEntry: defineOperation({
    id: "deleteTimeEntry", method: "DELETE", path: "/time-entries/{timeEntryId}", tag: "Time entries", permission: "time:log", summary: "Delete your own entry, or any entry as an owner",
    params: s.timeEntryRef,
    handle: ({ actor }, { params }) => time.deleteTimeEntry(actor, params),
  }),
  listChangeOrders: defineOperation({
    id: "listChangeOrders", method: "GET", path: "/projects/{projectId}/change-orders", tag: "Change orders", permission: "project:read", summary: "List a project's change orders",
    params: projectParams, response: list(changeOrderResource),
    handle: async ({ actor }, { params }) => ({ items: (await changeOrders.listChangeOrders(actor, params.projectId)).map(toChangeOrder) }),
  }),
  createChangeOrder: defineOperation({
    id: "createChangeOrder", method: "POST", path: "/projects/{projectId}/change-orders", tag: "Change orders", permission: "change_order:draft", summary: "Start a change order as a draft",
    params: projectParams, body: s.createChangeOrderInput.omit({ projectId: true }), response: created,
    handle: ({ actor }, { params, body }) => changeOrders.createChangeOrder(actor, { ...params, ...body }),
  }),
  getChangeOrder: defineOperation({
    id: "getChangeOrder", method: "GET", path: "/change-orders/{changeOrderId}", tag: "Change orders", permission: "project:read", summary: "Read one change order",
    params: orderParams, response: changeOrderResource,
    handle: async ({ actor }, { params }) => toChangeOrder((await changeOrders.getChangeOrder(actor, params.changeOrderId)).order),
  }),
  saveChangeOrderDraft: defineOperation({
    id: "saveChangeOrderDraft", method: "PUT", path: "/change-order-versions/{versionId}", tag: "Change orders", permission: "change_order:draft", summary: "Replace the terms of a draft version",
    params: s.versionRef, body: s.saveDraftInput.omit({ versionId: true }),
    handle: ({ actor }, { params, body }) => changeOrders.saveDraft(actor, { ...params, ...body }),
  }),
  sendChangeOrder: defineOperation({
    id: "sendChangeOrder", method: "POST", path: "/change-order-versions/{versionId}/send", tag: "Change orders", permission: "change_order:send", summary: "Send a draft version to the client",
    params: s.versionRef,
    handle: ({ actor }, { params }) => changeOrders.sendChangeOrder(actor, params),
  }),
} satisfies Record<string, Operation>;

function toChangeOrder(order: changeOrders.ChangeOrder) {
  return { ...order, current: { ...order.current, sentAt: json(order.current.sentAt), decidedAt: json(order.current.decidedAt) } };
}
