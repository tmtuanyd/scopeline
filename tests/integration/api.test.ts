import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/actor";
import { openApiDocument } from "@/server/api/openapi";
import { LIMIT_PER_MINUTE, route, type Operation } from "@/server/api/operation";
import { operations } from "@/server/api/operations";
import { createApiKey, deleteApiKey, listApiKeys } from "@/server/services/api-keys";
import { listChangeOrders } from "@/server/services/change-orders";
import { getProjectOverview } from "@/server/services/projects";
import { listTasks } from "@/server/services/tasks";
import { listTime } from "@/server/services/time";
import { createTenant, newId, type Tenant } from "./helpers";

let a: Tenant;
let b: Tenant;
let ownerKey: string;
let memberKey: string;

const keyFor = async (actor: Actor) => {
  if (actor.role === "client") throw new Error("Clients have no keys");
  return (await createApiKey(actor, { name: "test" })).token;
};

beforeAll(async () => {
  a = await createTenant();
  b = await createTenant();
  ownerKey = await keyFor(a.owner);
  memberKey = await keyFor(a.member);
});

type Call = { params?: Record<string, string>; query?: string; body?: unknown; key?: string | null };

async function call(operation: Operation, { params = {}, query = "", body, key = ownerKey }: Call = {}) {
  const request = new Request(`http://localhost/api/v1${operation.path}${query}`, {
    method: operation.method,
    headers: { "x-request-id": "req-1", ...(key === null ? {} : { authorization: `Bearer ${key}` }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await route(operation)(request, { params: Promise.resolve(params) });
  const text = await response.text();
  return { status: response.status, json: text === "" ? null : JSON.parse(text) };
}

it("has a route file for every operation, exporting its method", () => {
  for (const [name, operation] of Object.entries(operations)) {
    const file = new URL(`../../src/app/api/v1${operation.path.replaceAll("{", "[").replaceAll("}", "]")}/route.ts`, import.meta.url);
    expect(existsSync(file), `${file.pathname} is missing`).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(`export const ${operation.method} = route(operations.${name});`);
  }
});

it("documents every operation in OpenAPI", () => {
  const document = openApiDocument("https://example.com") as { paths: Record<string, Record<string, { operationId: string }>> };
  const documented = Object.values(document.paths).flatMap((methods) => Object.values(methods).map((o) => o.operationId));
  expect(documented.toSorted()).toEqual(Object.values(operations).map((o) => o.id).toSorted());
  expect(JSON.stringify(document)).not.toContain("$defs");
});

describe("access", () => {
  it("needs a valid key", async () => {
    for (const key of [null, "slk_wrong"]) {
      const { status, json } = await call(operations.listProjects, { key });
      expect([status, json.error.code, json.error.requestId]).toEqual([401, "unauthenticated", "req-1"]);
    }
  });

  it("ends when the key is deleted", async () => {
    const key = await keyFor(b.owner);
    const [stored] = await listApiKeys(b.owner);
    expect((await call(operations.listProjects, { key })).status).toBe(200);
    await deleteApiKey(b.owner, { apiKeyId: stored?.id ?? "" });
    expect((await call(operations.listProjects, { key })).status).toBe(401);
  });

  it("carries the permissions of the person who made the key", async () => {
    const [draft] = (await listChangeOrders(a.owner, a.membershipSite)).map((o) => o.current);
    const refused = await call(operations.sendChangeOrder, { params: { versionId: draft?.id ?? "" }, key: memberKey });
    expect([refused.status, refused.json.error.code]).toEqual([403, "forbidden"]);
    expect((await call(operations.sendChangeOrder, { params: { versionId: draft?.id ?? "" } })).status).toBe(204);
  });

  it("answers 404 for every resource of another tenant", async () => {
    const [order] = await listChangeOrders(b.owner, b.store);
    const [draft] = (await listChangeOrders(b.owner, b.membershipSite)).map((o) => o.current);
    const [item] = (await getProjectOverview(b.owner, b.campaign)).items;
    const [entry] = (await listTime(b.owner, { projectId: null }, { limit: 1 })).items;
    const project = { projectId: b.store };
    const fields = { title: "x", description: "", priceMinor: 1, budgetMinutes: 60 };
    const terms = { title: "x", reason: "", internalNote: "", lines: [] };
    const attempts: [Operation, Call][] = [
      [operations.getProject, { params: project }],
      [operations.listScopeItems, { params: project }],
      [operations.addScopeItem, { params: { projectId: b.campaign }, body: fields }],
      [operations.updateScopeItem, { params: { scopeItemId: item?.id ?? "" }, body: fields }],
      [operations.deleteScopeItem, { params: { scopeItemId: item?.id ?? "" } }],
      [operations.deleteTimeEntry, { params: { timeEntryId: entry?.id ?? "" } }],
      [operations.createChangeOrder, { params: project, body: { title: "x" } }],
      [operations.getChangeOrder, { params: { changeOrderId: order?.id ?? "" } }],
      [operations.saveChangeOrderDraft, { params: { versionId: draft?.id ?? "" }, body: terms }],
      [operations.sendChangeOrder, { params: { versionId: draft?.id ?? "" } }],
    ];
    for (const [operation, input] of attempts) expect((await call(operation, input)).status, operation.id).toBe(404);
    for (const operation of [operations.listTasks, operations.listChangeOrders]) expect((await call(operation, { params: project })).json.items, operation.id).toEqual([]);
    expect((await call(operations.listTimeEntries, { query: `?projectId=${b.store}` })).json.items).toEqual([]);
    const projects = (await call(operations.listProjects)).json.items as { id: string }[];
    expect(projects.map((p) => p.id).toSorted()).toEqual([a.store, a.membershipSite, a.campaign].toSorted());
  });
});

describe("behaviour", () => {
  it("reports each invalid field in the shared error contract", async () => {
    const { status, json } = await call(operations.logTime, { body: { id: "nope", minutes: 0 } });
    expect(status).toBe(422);
    expect(json.error).toMatchObject({ code: "invalid", requestId: "req-1" });
    expect(Object.keys(json.error.fields).toSorted()).toEqual(["id", "minutes", "spentOn", "taskId"]);
  });

  it("logs time once when the same request is retried", async () => {
    const [task] = await listTasks(a.owner, a.store);
    const body = { id: newId(), taskId: task?.id, minutes: 45, spentOn: "2026-01-05", note: "retry" };
    const results = await Promise.all([1, 2, 3].map(() => call(operations.logTime, { body })));
    expect(results.map((r) => [r.status, r.json.id])).toEqual([1, 2, 3].map(() => [201, body.id]));
    const { items } = await listTime(a.owner, { projectId: a.store }, { limit: 100 });
    expect(items.filter((entry) => entry.note === "retry")).toHaveLength(1);
  });

  it("pages through all time entries without repeats or gaps, even while entries are added", async () => {
    const all = (await listTime(a.owner, { projectId: null }, { limit: 100 })).items.map((e) => e.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const { json } = await call(operations.listTimeEntries, { query: `?limit=7${cursor ? `&cursor=${cursor}` : ""}` });
      seen.push(...json.items.map((entry: { id: string }) => entry.id));
      cursor = json.nextCursor;
      const [task] = await listTasks(a.owner, a.store);
      if (seen.length === 7) await call(operations.logTime, { body: { id: newId(), taskId: task?.id, minutes: 5, spentOn: new Date().toISOString().slice(0, 10) } });
    } while (cursor);
    expect(seen).toEqual(all);
    expect((await call(operations.listTimeEntries, { query: "?cursor=garbage" })).status).toBe(422);
  });

  it("limits requests per key", async () => {
    const key = await keyFor(b.member);
    const statuses = await Promise.all(Array.from({ length: LIMIT_PER_MINUTE + 5 }, () => call(operations.listTasks, { key, params: { projectId: b.store } }).then((r) => r.status)));
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
  });
});
