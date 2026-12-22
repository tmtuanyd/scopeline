import "server-only";
import { and, count, eq, inArray, lt, sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { AppError } from "@/domain/errors";
import { ownerDb, type Tx } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { env } from "@/server/env";
import { AGENCY, CLIENTS, demoEmail, isDemoEmail, PEOPLE, STORY, type ClientKey, type PersonKey, type StoryProject } from "./story";

const DAY = 86_400_000;
const LONGEST_DAY = 6.5;

type Ids<K extends string> = Record<K, string>;
const idsFor = <K extends string>(keys: K[]): Ids<K> => Object.fromEntries(keys.map((key) => [key, randomUUID()])) as Ids<K>;
const keysOf = <K extends string>(record: Record<K, unknown>): K[] => Object.keys(record) as K[];

function lookup(ids: Map<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) throw new Error(`The demo story refers to "${key}", which does not exist`);
  return id;
}

type Seed = { orgId: string; now: number; users: Ids<PersonKey>; members: Ids<PersonKey>; clients: Ids<ClientKey> };

export type DemoWorkspace = { orgId: string; slug: string };

export async function provisionDemo(): Promise<DemoWorkspace> {
  await deleteExpiredDemos();
  const db = ownerDb();
  const [active] = await db.select({ n: count() }).from(t.organizations).where(eq(t.organizations.isDemo, true));
  if ((active?.n ?? 0) >= env().DEMO_MAX_WORKSPACES) {
    throw new AppError("unavailable", "Every demo workspace is in use. They free up within a day, or you can sign up for your own.");
  }
  const now = Date.now();
  const slug = `fernhill-${randomBytes(4).toString("hex")}`;
  const seed: Seed = {
    orgId: randomUUID(), now, users: idsFor(keysOf(PEOPLE)), members: idsFor(keysOf(PEOPLE)), clients: idsFor(keysOf(CLIENTS)),
  };
  await db.transaction(async (tx) => {
    await seedPeople(tx, seed, slug);
    for (const project of STORY) await seedProject(tx, seed, project);
  });
  return { orgId: seed.orgId, slug };
}

/** Removing the workspace removes its sample people too: they exist nowhere else. */
export async function deleteDemo(orgId: string): Promise<void> {
  await deleteDemos([orgId]);
}

export async function deleteExpiredDemos(): Promise<number> {
  const expired = await ownerDb()
    .select({ id: t.organizations.id })
    .from(t.organizations)
    .where(and(t.organizations.isDemo, lt(t.organizations.expiresAt, sql`now()`)))
    .limit(50);
  await deleteDemos(expired.map((org) => org.id));
  return expired.length;
}

async function deleteDemos(orgIds: string[]): Promise<void> {
  if (orgIds.length === 0) return;
  await ownerDb().transaction(async (tx) => {
    const people = await tx
      .select({ id: t.user.id, email: t.user.email })
      .from(t.user)
      .innerJoin(t.memberships, eq(t.memberships.userId, t.user.id))
      .where(inArray(t.memberships.orgId, orgIds));
    // A real account may have joined a demo by invite. Only the sample people are deleted.
    const sampleIds = people.flatMap((person) => (isDemoEmail(person.email) ? [person.id] : []));
    await tx.delete(t.organizations).where(and(inArray(t.organizations.id, orgIds), t.organizations.isDemo));
    if (sampleIds.length > 0) await tx.delete(t.user).where(inArray(t.user.id, sampleIds));
  });
}

async function seedPeople(tx: Tx, seed: Seed, slug: string): Promise<void> {
  const { orgId, users, members, clients } = seed;
  await tx.insert(t.organizations).values({
    id: orgId, slug, name: AGENCY, currency: "USD", isDemo: true, expiresAt: new Date(seed.now + env().DEMO_HOURS * 3_600_000),
  });
  await tx.insert(t.subscriptions).values({ orgId, plan: "solo", provider: "demo" });
  await tx.insert(t.clients).values(keysOf(CLIENTS).map((key) => ({ id: clients[key], orgId, name: CLIENTS[key] })));
  const people = keysOf(PEOPLE).map((key) => ({ key, ...PEOPLE[key] }));
  await tx.insert(t.user).values(people.map((p) => ({ id: users[p.key], name: p.name, email: demoEmail(p.key, slug) })));
  await tx.insert(t.memberships).values(
    people.map((p) => ({ id: members[p.key], orgId, userId: users[p.key], role: p.role, title: p.title, clientId: p.client && clients[p.client] })),
  );
  await tx.insert(t.costRates).values(
    people.flatMap((p) => (p.hourlyMinor === null ? [] : [{ orgId, membershipId: members[p.key], effectiveFrom: dateAgo(seed.now, 90), hourlyMinor: p.hourlyMinor }])),
  );
}

async function seedProject(tx: Tx, seed: Seed, story: StoryProject): Promise<void> {
  const { orgId, now } = seed;
  const projectId = randomUUID();
  const itemIds = new Map(story.items.map((item) => [item.key, randomUUID()]));
  const orderIds = new Map(story.changeOrders.map((order) => [order.key, randomUUID()]));
  const addedByVersion = new Map<string, string>();

  await tx.insert(t.projects).values({
    id: projectId, orgId, clientId: seed.clients[story.client], name: story.name, summary: story.summary, dueOn: dateAgo(now, -story.dueIn),
    createdAt: ago(now, (story.agreed ?? 2) + 6),
  });
  const itemRow = (item: StoryProject["items"][number], changedByVersionId: string | null) => ({
    id: lookup(itemIds, item.key), orgId, projectId, position: story.items.indexOf(item), title: item.title, description: item.description,
    priceMinor: item.price * 100, budgetMinutes: item.hours * 60, changedByVersionId,
  });
  await tx.insert(t.scopeItems).values(story.items.filter((item) => !item.addedBy).map((item) => itemRow(item, null)));

  const audit: (typeof t.auditEvents.$inferInsert)[] = [];
  const event = (by: PersonKey, action: string, daysAgo: number, detail: Record<string, string | number>, changeOrderId: string | null) =>
    audit.push({
      orgId, projectId, changeOrderId, action, detail, actorName: PEOPLE[by].name, actorRole: PEOPLE[by].role, clientVisible: action !== "change_order.drafted", createdAt: ago(now, daysAgo),
    });
  if (story.agreed !== null) event("mara", "scope.agreed", story.agreed, {}, null);

  for (const [index, order] of story.changeOrders.entries()) {
    const changeOrderId = lookup(orderIds, order.key);
    const number = index + 1;
    await tx.insert(t.changeOrders).values({ id: changeOrderId, orgId, projectId, number });
    for (const [versionIndex, v] of order.versions.entries()) {
      const versionId = randomUUID();
      const version = versionIndex + 1;
      // Written the way the app writes them, draft first, so the guard triggers check the story too.
      await tx.insert(t.changeOrderVersions).values({
        id: versionId, orgId, projectId, changeOrderId, version, title: v.title, reason: v.reason, internalNote: v.internalNote, createdAt: ago(now, (v.sent ?? 1) + 1),
      });
      await tx.insert(t.changeOrderLines).values(
        v.lines.map((line, position) => ({
          orgId, versionId, position, scopeItemId: line.extends && lookup(itemIds, line.extends), title: line.title, priceMinor: line.price * 100, budgetMinutes: line.hours * 60,
        })),
      );
      const self = eq(t.changeOrderVersions.id, versionId);
      if (v.sent !== null) {
        await tx.update(t.changeOrderVersions).set({ status: "sent", sentAt: ago(now, v.sent) }).where(self);
        event("mara", "change_order.sent", v.sent, { number, version, title: v.title }, changeOrderId);
      }
      if (v.decided && (v.status === "approved" || v.status === "declined")) {
        await tx.update(t.changeOrderVersions).set({
          status: v.status, decidedAt: ago(now, v.decided.daysAgo), decidedByUserId: seed.users[v.decided.by], decidedByName: PEOPLE[v.decided.by].name, decisionNote: v.decided.note,
        }).where(self);
        event(v.decided.by, `change_order.${v.status}`, v.decided.daysAgo, { number, version, title: v.title }, changeOrderId);
      }
      if (v.status === "approved") addedByVersion.set(order.key, versionId);
    }
  }
  const added = story.items.flatMap((item) => (item.addedBy ? [itemRow(item, lookup(addedByVersion, item.addedBy))] : []));
  if (added.length > 0) await tx.insert(t.scopeItems).values(added);
  if (story.agreed !== null) await tx.update(t.projects).set({ scopeAgreedAt: ago(now, story.agreed) }).where(eq(t.projects.id, projectId));

  await seedWork(tx, seed, story, { projectId, itemIds });
  if (story.requests.length > 0) {
    await tx.insert(t.requests).values(
      story.requests.map((r) => ({
        orgId, projectId, title: r.title, body: r.body, createdByName: PEOPLE[r.by].name, status: r.status, changeOrderId: r.changeOrder && lookup(orderIds, r.changeOrder), createdAt: ago(now, r.daysAgo),
      })),
    );
  }
  if (audit.length > 0) {
    await tx.insert(t.auditEvents).values(audit.toSorted((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0)));
  }
}

async function seedWork(tx: Tx, seed: Seed, story: StoryProject, ids: { projectId: string; itemIds: Map<string, string> }): Promise<void> {
  const tasks: (typeof t.tasks.$inferInsert)[] = [];
  const entries: (typeof t.timeEntries.$inferInsert)[] = [];
  for (const item of story.items) {
    for (const task of item.tasks) {
      const taskId = randomUUID();
      tasks.push({
        id: taskId, orgId: seed.orgId, projectId: ids.projectId, scopeItemId: lookup(ids.itemIds, item.key), title: task.title, status: task.status,
        position: tasks.length, estimateMinutes: task.estimate * 60, assigneeId: seed.members[task.by],
      });
      for (const log of task.logs) {
        for (let left = log.hours, day = log.from; left > 0; left -= LONGEST_DAY, day -= 1) {
          entries.push({
            id: randomUUID(), orgId: seed.orgId, taskId, membershipId: seed.members[log.by], minutes: Math.min(left, LONGEST_DAY) * 60, spentOn: workdayAgo(seed.now, Math.max(day, 0)),
          });
        }
      }
    }
  }
  if (tasks.length > 0) await tx.insert(t.tasks).values(tasks);
  if (entries.length > 0) await tx.insert(t.timeEntries).values(entries);
}

const ago = (now: number, days: number) => new Date(now - days * DAY);
const dateAgo = (now: number, days: number) => ago(now, days).toISOString().slice(0, 10);

/** Nobody in the story logs hours on a weekend: those days move back to the Friday. */
function workdayAgo(now: number, days: number): string {
  const weekday = ago(now, days).getUTCDay();
  return dateAgo(now, days + (weekday === 6 ? 1 : weekday === 0 ? 2 : 0));
}
