import { eq, getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/actor";
import { ownerDb, withActor } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { getChangeOrder, listChangeOrders } from "@/server/services/change-orders";
import { getPortalChangeOrder, getPortalHome, getPortalProject } from "@/server/services/portal";
import { getProjectOverview, listProjects } from "@/server/services/projects";
import { createRequest, listDecisions } from "@/server/services/requests";
import { createTask, listTasks, moveTask, updateTask } from "@/server/services/tasks";
import { getTeam } from "@/server/services/team";
import { listTime, logTime } from "@/server/services/time";
import { createTenant, expectCode, newId, pgCode, sentVersion, type Tenant } from "./helpers";

const INSUFFICIENT_PRIVILEGE = "42501"; // also what a failed row-level security check reports
const FOREIGN_KEY = "23503";

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  a = await createTenant();
  b = await createTenant();
});

/** Names a workspace but belongs to the operator: the app roles have no rights on it at all. */
const operatorTables: string[] = [getTableName(t.subscriptionRepairs)];
const tenantTables = Object.values(t)
  .flatMap((value) => (is(value, PgTable) && "orgId" in getTableColumns(value) ? [getTableName(value)] : []))
  .filter((name) => !operatorTables.includes(name));
const run = (actor: Actor, query: ReturnType<typeof sql>) => withActor(actor, (tx) => tx.execute(query));

describe("every table", () => {
  it("has row-level security on, and the app roles own nothing and cannot bypass it", async () => {
    const tables = await ownerDb().execute<{ relname: string }>(sql`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`);
    expect(tables.rows).toEqual([]);
    const roles = await ownerDb().execute(sql`
      select rolname, rolsuper, rolbypassrls, rolcanlogin, exists (select from pg_class where relowner = r.oid) as owns
      from pg_roles r where rolname in ('scopeline_staff', 'scopeline_client') order by rolname`);
    const harmless = { rolsuper: false, rolbypassrls: false, rolcanlogin: false, owns: false };
    expect(roles.rows).toEqual([{ rolname: "scopeline_client", ...harmless }, { rolname: "scopeline_staff", ...harmless }]);
  });

  it("covers the tenant tables this suite knows about", () => {
    expect(tenantTables.length).toBeGreaterThanOrEqual(14);
  });

  it.each(tenantTables)("%s shows an owner no row of another tenant", async (table) => {
    const seen = await run(a.owner, sql`select distinct org_id from ${sql.identifier(table)}`);
    expect(seen.rows.filter((row) => row.org_id !== a.owner.orgId)).toEqual([]);
  });

  it.each(operatorTables)("%s is closed to the app roles", async (table) => {
    for (const actor of [a.owner, a.client]) {
      expect(await pgCode(run(actor, sql`select from ${sql.identifier(table)}`))).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });
});

describe("raw SQL as an owner of tenant A, aimed at tenant B", () => {
  it("reads nothing without an identity", async () => {
    const rows = await ownerDb().transaction(async (tx) => {
      await tx.execute(sql`set local role scopeline_staff`);
      return tx.select().from(t.projects);
    });
    expect(rows).toEqual([]);
  });

  it("updates and deletes nothing", async () => {
    const updated = await run(a.owner, sql`update tasks set title = 'taken over' where project_id = ${b.store}`);
    const deleted = await run(a.owner, sql`delete from time_entries where org_id = ${b.owner.orgId}`);
    expect([updated.rowCount, deleted.rowCount]).toEqual([0, 0]);
  });

  it("cannot insert into the other tenant", async () => {
    expect(await pgCode(run(a.owner, sql`insert into clients (org_id, name) values (${b.owner.orgId}, 'Intruder')`))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it("cannot attach its own row to the other tenant's project, even as the table owner", async () => {
    const attach = ownerDb().insert(t.requests).values({ orgId: a.owner.orgId, projectId: b.store, title: "Crossed", createdByName: "x" });
    expect(await pgCode(attach)).toBe(FOREIGN_KEY);
  });

  it("cannot read accounts, sessions or anyone else's user row", async () => {
    for (const table of ["session", "account", "verification", "webhook_events", "rate_limits"]) {
      expect(await pgCode(run(a.owner, sql`select * from ${sql.identifier(table)}`)), table).toBe(INSUFFICIENT_PRIVILEGE);
    }
    const others = await run(a.owner, sql`select id from "user" where id = ${b.owner.userId}`);
    expect(others.rows).toEqual([]);
  });

  it("leaves no identity behind on the pooled connection", async () => {
    await run(a.owner, sql`select 1`);
    const after = await ownerDb().execute(sql`select current_setting('role') as role, nullif(current_setting('app.org_id', true), '') as org`);
    expect(after.rows).toEqual([{ role: "none", org: null }]);
  });
});

describe("services as tenant A, given ids of tenant B", () => {
  it("answers as if they did not exist", async () => {
    const [foreignTask] = await listTasks(b.owner, b.store);
    const [foreignOrder] = await listChangeOrders(b.owner, b.store);
    const taskId = foreignTask?.id ?? "";
    await expectCode(getProjectOverview(a.owner, b.store), "not_found");
    await expectCode(getChangeOrder(a.owner, foreignOrder?.id ?? ""), "not_found");
    await expectCode(moveTask(a.owner, { taskId, status: "done", beforeId: null }), "not_found");
    await expectCode(logTime(a.owner, { id: newId(), taskId, minutes: 60, spentOn: "2026-01-05", note: "" }), "invalid");
    await expectCode(createRequest(a.client, { projectId: b.store, title: "Hello", body: "" }), "not_found");
    expect((await listTime(a.owner, { projectId: b.store }, { limit: 10 })).items).toEqual([]);
  });

  it("lists only this tenant's decisions", async () => {
    const { requests, waiting } = await listDecisions(a.owner);
    const own = new Set((await listProjects(a.owner, { archived: false })).map((project) => project.id));
    expect([requests.length, waiting.length]).toEqual([1, 1]);
    expect([...requests, ...waiting].filter((entry) => !own.has(entry.projectId))).toEqual([]);
  });

  it("refuses another tenant's scope item or person on its own task", async () => {
    const [foreign] = (await getProjectOverview(b.owner, b.store)).items;
    const [own] = (await getProjectOverview(a.owner, a.store)).items;
    const task = { projectId: a.store, title: "Crossed", estimateMinutes: 60 };
    await expectCode(createTask(a.owner, { ...task, scopeItemId: foreign?.id ?? "", assigneeId: null }), "invalid");
    await expectCode(createTask(a.owner, { ...task, scopeItemId: own?.id ?? "", assigneeId: b.member.membershipId }), "invalid");
  });

  it("does not reveal whether a time entry id exists in another tenant", async () => {
    const [entry] = (await listTime(b.owner, { projectId: null }, { limit: 1 })).items;
    const [task] = await listTasks(a.owner, a.store);
    await expectCode(logTime(a.owner, { id: entry?.id ?? "", taskId: task?.id ?? "", minutes: 60, spentOn: "2026-01-05", note: "" }), "conflict");
  });

  it("refuses a scope item from another project of the same tenant", async () => {
    const [task] = await listTasks(a.owner, a.store);
    const [elsewhere] = (await getProjectOverview(a.owner, a.membershipSite)).items;
    const change = { title: "x", estimateMinutes: 60, assigneeId: null, scopeItemId: elsewhere?.id ?? "" };
    await expectCode(updateTask(a.owner, { taskId: task?.id ?? "", ...change }), "invalid");
    const direct = run(a.owner, sql`update tasks set scope_item_id = ${change.scopeItemId} where id = ${task?.id ?? ""}`);
    expect(await pgCode(direct)).toBe(FOREIGN_KEY);
  });
});

describe("the client portal", () => {
  it("cannot read hours, estimates, rates or internal notes, whatever the query", async () => {
    for (const query of [
      sql`select budget_minutes from scope_items`,
      sql`select estimate_minutes from tasks`,
      sql`select title from tasks`,
      sql`select budget_minutes from change_order_lines`,
      sql`select internal_note from change_order_versions`,
      sql`select * from time_entries`,
      sql`select * from cost_rates`,
      sql`select * from memberships`,
      sql`select * from subscriptions`,
      sql`select * from invites`,
      sql`select * from api_keys`,
    ]) {
      expect(await pgCode(run(a.client, query))).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  it("shows only this client's agreed projects", async () => {
    const home = await getPortalHome(a.client);
    expect(home.clientName).toBe("Harbour & Pine");
    expect(home.projects.map((p) => p.name)).toEqual(["Online store rebuild"]); // not the unagreed campaign
    await expectCode(getPortalProject(a.client, a.campaign), "not_found");
    await expectCode(getPortalProject(a.client, a.membershipSite), "not_found");
    await expectCode(getPortalProject(a.otherClient, a.store), "not_found");
  });

  it("hides another client's change orders and every draft", async () => {
    const { changeOrderId } = await sentVersion(a);
    await expectCode(getPortalChangeOrder(a.otherClient, changeOrderId), "not_found");
    const vale = await getPortalProject(a.otherClient, a.membershipSite);
    expect(vale.changeOrders.map((order) => order.versions.map((v) => v.status))).toEqual([["declined"]]);
  });

  it("carries no internal field in what the pages receive", async () => {
    const { changeOrderId } = await sentVersion(a);
    const everything = JSON.stringify([await getPortalHome(a.client), await getPortalProject(a.client, a.store), await getPortalChangeOrder(a.client, changeOrderId)]);
    expect(everything).not.toMatch(/minutes|estimate|hourly|cost|margin|internal/i);
    expect(everything).not.toContain("Do not start stock updates");
  });

  it("cannot write anything but a request and a decision", async () => {
    for (const query of [
      sql`update scope_items set price_minor = 0`,
      sql`update projects set archived_at = now()`,
      sql`delete from requests`,
      sql`update change_order_versions set title = 'Free'`,
      sql`insert into scope_items (org_id, project_id, position, title, price_minor, budget_minutes) values (${a.client.orgId}, ${a.store}, 99, 'x', 0, 60)`,
    ]) {
      expect(await pgCode(run(a.client, query))).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });
});

describe("roles inside one tenant", () => {
  it("keeps cost rates and margin from team members", async () => {
    const rates = await run(a.member, sql`select * from cost_rates`);
    expect(rates.rows).toEqual([]);
    expect((await getProjectOverview(a.member, a.store)).finance).toEqual({ visible: false, reason: "role" });
    expect((await getProjectOverview(a.owner, a.store)).finance.visible).toBe(true);
    expect((await getTeam(a.member)).members.every((m) => m.hourlyMinor === undefined)).toBe(true);
  });

  it("lets a member log time only as themselves", async () => {
    const [task] = await listTasks(a.member, a.store);
    const asOwner = run(a.member, sql`insert into time_entries (id, org_id, task_id, membership_id, minutes, spent_on) values (${newId()}, ${a.member.orgId}, ${task?.id ?? ""}, ${a.owner.membershipId}, 60, '2026-01-05')`);
    expect(await pgCode(asOwner)).toBe(INSUFFICIENT_PRIVILEGE);
    const removed = await run(a.member, sql`delete from time_entries where membership_id = ${a.owner.membershipId}`);
    expect(removed.rowCount).toBe(0);
  });

  it("keeps projects and scope for the owner", async () => {
    const renamed = await run(a.member, sql`update projects set name = 'Mine now' where id = ${a.store}`);
    expect(renamed.rowCount).toBe(0);
    expect((await listProjects(a.member, { archived: false })).length).toBe(3);
  });

  it("stops working when access is switched off", async () => {
    const { findContexts } = await import("@/server/session");
    await ownerDb().update(t.memberships).set({ deactivatedAt: new Date() }).where(eq(t.memberships.id, b.member.membershipId));
    expect(await findContexts(eq(t.memberships.id, b.member.membershipId))).toEqual([]);
  });
});
