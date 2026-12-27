import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeStripe } from "../fake-stripe";
import { AppError } from "@/domain/errors";
import { addMonths } from "@/domain/pause";
import { pageQuery } from "@/domain/schemas";
import { route, type Operation } from "@/server/api/operation";
import { operations } from "@/server/api/operations";
import { changePlan, getBilling, pausePlan, resumePlan } from "@/server/billing";
import { maintainBilling } from "@/server/billing/maintenance";
import { previewRepairs, applyRepairs } from "@/server/billing/repair";
import { applyStripeEvent, fetchSubscriptionFrom, findLiveFrom } from "@/server/billing/stripe";
import { ownerDb, withActor } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { stripeConfig, type StripeConfig } from "@/server/env";
import { findContexts } from "@/server/session";
import { createApiKey, listApiKeys } from "@/server/services/api-keys";
import { decideChangeOrder, getChangeOrder, listChangeOrders } from "@/server/services/change-orders";
import { getPortalHome, getPortalProject } from "@/server/services/portal";
import { getProjectOverview, listProjects } from "@/server/services/projects";
import { createRequest, listDecisions, listRequests } from "@/server/services/requests";
import { createTask, listTasks } from "@/server/services/tasks";
import { acceptInvite, createInvite, getTeam } from "@/server/services/team";
import { listTime } from "@/server/services/time";
import { createTenant, expectCode, newId, sentVersion, type Tenant } from "./helpers";

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

const stripe = new FakeStripe();
let config: StripeConfig;
let a: Tenant;

beforeAll(async () => {
  Object.assign(process.env, {
    STRIPE_API_BASE: await stripe.listen(), STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x",
    STRIPE_PRICE_STUDIO: "price_studio", STRIPE_PRICE_AGENCY: "price_agency",
  });
  const read = stripeConfig();
  if (!read) throw new Error("Stripe is not configured");
  config = read;
});
afterAll(() => stripe.close());

beforeEach(async () => {
  stripe.reset();
  await ownerDb().delete(t.subscriptionRepairs);
  a = await createTenant();
  await ownerDb().update(t.organizations).set({ isDemo: false, expiresAt: null }).where(eq(t.organizations.id, a.workspace.id));
  a.workspace = { ...a.workspace, isDemo: false };
});
afterEach(() => void vi.useRealTimers());

/** Only our clock moves. The database keeps its own, which decides nothing in the tests that use this. */
const setNow = (unixSeconds: number) => vi.useFakeTimers({ toFake: ["Date"], now: unixSeconds * 1000 });

type FakeSubscription = ReturnType<FakeStripe["addSubscription"]>;

const webhook = (id: string, eventId = `evt_${randomUUID()}`) => {
  const event = { id: eventId, type: "customer.subscription.updated", data: { object: { id, metadata: { org_id: a.owner.orgId } } } };
  return applyStripeEvent(event as unknown as Stripe.Event, config, fetchSubscriptionFrom(config), findLiveFrom(config));
};

/** A customer who paid for 30 days, `usedDays` ago. */
async function paying(usedDays = 10, price = "price_studio"): Promise<FakeSubscription> {
  const subscription = stripe.addSubscription({ customer: stripe.addCustomer("owner@example.com"), price, metadata: { org_id: a.owner.orgId }, startedAt: now() - usedDays * DAY });
  await webhook(subscription.id);
  return subscription;
}
const pause = (months: 1 | 2 | 3 = 1) => pausePlan(a.owner, a.workspace, months);
const resume = () => resumePlan(a.owner, a.workspace);
const row = async () => (await ownerDb().select().from(t.subscriptions).where(eq(t.subscriptions.orgId, a.owner.orgId)))[0];
const paidInvoices = (subscription: FakeSubscription) => [...stripe.invoices.values()].filter((i) => i.subscription === subscription.id && i.status === "paid");
/** Within a few seconds, which is what the requests take. */
const expectNear = (actual: number, expected: number) => expect(Math.abs(actual - expected), `${actual} is not near ${expected}`).toBeLessThan(5);

describe("the money", () => {
  it.each([1, 2, 3] as const)("charges nothing for %i months, and gives all 20 unused days back before the next charge", async (months) => {
    const subscription = await paying(10);
    const end = Math.floor(addMonths(new Date(), months).getTime() / 1000);
    await pause(months);
    stripe.runUntil(end + 20 * DAY - 60);
    expect(paidInvoices(subscription)).toHaveLength(1);
    stripe.runUntil(end + 20 * DAY + 60);
    expect(paidInvoices(subscription)).toHaveLength(2);
    expectNear(paidInvoices(subscription)[1]?.start ?? 0, end + 20 * DAY);
  });

  it.each([0, 1, 17, 29])("gives back the same 20 days to someone who returns after %i days", async (days) => {
    const start = now();
    const subscription = await paying(10);
    await pause(1);
    setNow(start + days * DAY);
    await resume();
    expectNear(subscription.period_end, start + days * DAY + 20 * DAY);
    expect(paidInvoices(subscription)).toHaveLength(1);
    expect((await row())?.pausedUntil).toBeNull();
  });

  it("loses no day and sells none twice over a year of pauses", async () => {
    const start = now();
    const subscription = await paying(0);
    let pausedSeconds = 0;
    for (const [usedDays, awayDays] of [[3, 12], [29, 5], [11, 1], [20, 27]] as const) {
      const periodStart = paidInvoices(subscription).at(-1)?.start ?? start;
      setNow(periodStart + usedDays * DAY);
      await pause(1);
      setNow(periodStart + (usedDays + awayDays) * DAY);
      await resume();
      pausedSeconds += awayDays * DAY;
      stripe.runUntil(subscription.period_end);
      setNow(paidInvoices(subscription).at(-1)?.start ?? start);
    }
    // Four full months were used up between the first charge and the fifth.
    expect(paidInvoices(subscription)).toHaveLength(5);
    expectNear((paidInvoices(subscription)[4]?.start ?? 0) - start, 4 * 30 * DAY + pausedSeconds);
  });

  it("can be paused once per paid month, so nobody pays by the evening", async () => {
    const subscription = await paying();
    await pause();
    await resume();
    await expectCode(pause(), "conflict");
    stripe.runUntil(subscription.period_end);
    await pause();
    expect((await row())?.pausedUntil).not.toBeNull();
  });
});

describe("who may not pause", () => {
  const refusedWithoutAChange = async () => {
    stripe.writes = [];
    await expectCode(pause(), "conflict");
    expect(stripe.writes).toEqual([]);
    expect((await row())?.pausedUntil).toBeNull();
  };

  it.each(["open", "draft", "uncollectible"])("someone with an invoice that is %s, although Stripe calls the subscription active", async (status) => {
    stripe.addInvoice(await paying(), now(), status);
    await refusedWithoutAChange();
  });

  it.each(["past_due", "unpaid", "incomplete"])("someone whose subscription is %s", async (status) => {
    (await paying()).status = status; // no webhook has told us
    await refusedWithoutAChange();
  });

  it("someone who still owes for an earlier subscription", async () => {
    const subscription = await paying();
    const earlier = stripe.addSubscription({ customer: subscription.customer, price: "price_agency", metadata: { org_id: a.owner.orgId }, months: 0 });
    earlier.status = "canceled";
    stripe.addInvoice(earlier, now() - 60 * DAY, "open");
    await refusedWithoutAChange();
  });

  it("checks previous customers beyond the first page of search results", async () => {
    const { customer } = await paying();
    for (let i = 0; i < 100; i++) {
      stripe.addSubscription({ customer, price: "price_studio", metadata: { org_id: a.owner.orgId }, months: 0 }).status = "canceled";
    }
    const old = stripe.addSubscription({ customer: stripe.addCustomer("old@example.com"), price: "price_studio", metadata: { org_id: a.owner.orgId }, months: 0 });
    old.status = "canceled";
    stripe.addInvoice(old, now() - 60 * DAY, "open");
    await refusedWithoutAChange();
  });

  it("someone who owes on the separate customer of an old checkout", async () => {
    await paying();
    const earlier = stripe.addSubscription({ customer: stripe.addCustomer("old@example.com"), price: "price_studio", metadata: { org_id: a.owner.orgId }, months: 0 });
    earlier.status = "canceled";
    stripe.addInvoice(earlier, now() - 60 * DAY, "open");
    await refusedWithoutAChange();
  });

  it("someone with a second subscription that Stripe's search does not show yet", async () => {
    const { customer } = await paying();
    stripe.notIndexed.add(stripe.addSubscription({ customer, price: "price_studio", metadata: { org_id: a.owner.orgId } }).id);
    await refusedWithoutAChange();
  });

  it("someone with an upgrade that has not been billed", async () => {
    stripe.pendingItems.set((await paying()).customer, 6000);
    await refusedWithoutAChange();
  });

  it("someone whose renewal is minutes away, or whose plan is ending", async () => {
    const subscription = await paying();
    subscription.period_end = now() + 600;
    await refusedWithoutAChange();
    subscription.period_end = now() + 10 * DAY;
    subscription.cancel_at_period_end = true;
    await refusedWithoutAChange();
  });

  it("someone who pays twice: the other subscription would go on charging", async () => {
    await paying();
    stripe.addSubscription({ customer: stripe.addCustomer("x@example.com"), price: "price_studio", metadata: { org_id: a.owner.orgId } });
    await refusedWithoutAChange();
  });

  it("a workspace on the free plan, and a team member", async () => {
    await ownerDb().update(t.subscriptions).set({ plan: "solo" }).where(eq(t.subscriptions.orgId, a.owner.orgId));
    await expectCode(pause(), "conflict");
    await expectCode(pausePlan(a.member, a.workspace, 1), "forbidden");
    await expectCode(resumePlan(a.member, a.workspace), "forbidden");
  });
});

describe("a paused workspace", () => {
  it("can be read by everyone and changed by nobody", async () => {
    await paying();
    const { versionId, changeOrderId } = await sentVersion(a);
    await pause();

    await Promise.all([
      listProjects(a.member, { archived: false }), getProjectOverview(a.owner, a.store), listTasks(a.member, a.store), getTeam(a.owner), listApiKeys(a.owner), listDecisions(a.owner),
      listRequests(a.member, a.store), listChangeOrders(a.member, a.store), getChangeOrder(a.owner, changeOrderId), listTime(a.member, { projectId: a.store }, pageQuery.parse({})),
      getPortalHome(a.client), getPortalProject(a.client, a.store),
    ]);
    const { items } = await getProjectOverview(a.owner, a.store);
    await expectCode(createTask(a.member, { projectId: a.store, scopeItemId: items[0]?.id ?? "", title: "No", estimateMinutes: 60, assigneeId: null } as never), "paused");
    await expectCode(createRequest(a.client, { projectId: a.store, title: "No", body: "" }), "paused");
    await expectCode(decideChangeOrder(a.client, { versionId, decision: "approved", note: "" }), "paused");
    await expectCode(createApiKey(a.owner, { name: "No" }), "paused");
  });

  it("refuses a write to any tenant table in the database itself, for staff and clients", async () => {
    await paying();
    await pause();
    const { rows } = await ownerDb().execute<{ table: string }>(sql`select table_name as "table" from information_schema.columns where table_schema = 'public' and column_name = 'org_id'`);
    expect(rows.length).toBeGreaterThan(12);
    for (const actor of [a.owner, a.member, a.client]) {
      for (const { table } of rows) {
        const write = withActor(actor, (tx) => tx.execute(sql`delete from ${sql.identifier(table)}`));
        const error: unknown = await write.then(() => null, (reason: unknown) => reason);
        // 42501: this role may never delete here, paused or not.
        const refusal = error instanceof AppError ? error.code : error instanceof Error && error.cause instanceof Error && "code" in error.cause ? error.cause.code : "not refused";
        expect(["paused", "42501"], `${actor.role} on ${table}`).toContain(refusal);
      }
    }
  });

  it("answers reads and refuses every write through the API", async () => {
    await paying();
    const { token } = await createApiKey(a.owner, { name: "script" });
    await pause();
    const call = async (operation: Operation) => {
      const init = { method: operation.method, headers: { authorization: `Bearer ${token}` }, ...(operation.body && { body: "{}" }) };
      const params = Object.fromEntries([...operation.path.matchAll(/\{(\w+)\}/g)].map(([, name = ""]) => [name, name === "projectId" ? a.store : newId()]));
      return route(operation)(new Request(`http://localhost/api/v1${operation.path}`, init), { params: Promise.resolve(params) });
    };
    const writes = Object.values(operations).filter((o) => o.method !== "GET");
    expect(writes.length).toBeGreaterThan(3);
    for (const operation of writes) {
      const response = await call(operation);
      expect([response.status, (await response.json()).error.code], operation.id).toEqual([423, "paused"]);
    }
    expect((await call(operations.listProjects)).status).toBe(200);
    expect((await listApiKeys(a.owner)).find((key) => key.name === "script")?.lastUsedAt).toBeNull();
    await resume();
    await call(operations.listProjects);
    expect((await listApiKeys(a.owner)).find((key) => key.name === "script")?.lastUsedAt).toBeInstanceOf(Date);
    for (const operation of writes) expect((await call(operation)).status, operation.id).not.toBe(423);
  });

  it("lets nobody join, and the invite works again afterwards", async () => {
    await paying();
    const email = `new-${newId()}@example.com`;
    const { token } = await createInvite(a.owner, { email, access: { role: "member" } });
    const person = { id: newId(), name: "New", email };
    await ownerDb().insert(t.user).values(person);
    await pause();
    await expectCode(acceptInvite(person, token), "paused");
    await resume();
    await acceptInvite(person, token);
  });

  it("opens again by the clock, without a webhook or a job", async () => {
    await paying();
    await pause();
    await ownerDb().update(t.subscriptions).set({ pausedUntil: new Date(Date.now() - 1000) }).where(eq(t.subscriptions.orgId, a.owner.orgId));
    await createApiKey(a.owner, { name: "back" });
  });

  it("does not touch another workspace", async () => {
    await paying();
    await pause();
    await createApiKey((await createTenant()).owner, { name: "elsewhere" });
  });
});

describe("clicks, tabs and messages in any order", () => {
  it("pauses once from ten clicks, and returns once", async () => {
    const subscription = await paying();
    stripe.delayMs = 20;
    const count = async (work: () => Promise<void>) => {
      stripe.writes = [];
      const results = await Promise.allSettled(Array.from({ length: 10 }, work));
      for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "conflict" });
      return stripe.writes.filter((w) => w === `POST /v1/subscriptions/${subscription.id}`).length;
    };
    expect(await count(() => pause(2))).toBe(1);
    const end = subscription.period_end;
    await pause(3); // another tab, with another choice: the first one stands
    expect(subscription.period_end).toBe(end);
    expect(await count(resume)).toBe(1);
    const back = subscription.period_end;
    await resume();
    expect(subscription.period_end).toBe(back);
  });

  it("ends in one consistent state when pausing and returning race", async () => {
    const subscription = await paying();
    await pause();
    await Promise.allSettled([resume(), pause(), resume(), pause()]);
    expect((await row())?.pausedUntil).toBeNull();
    expectNear(subscription.period_end, now() + 20 * DAY);
  });

  it("is not undone or repeated by late and repeated events", async () => {
    const subscription = await paying();
    await pause();
    const paused = await row();
    expect(await webhook(subscription.id, "evt_late" + subscription.id)).toBe("applied");
    expect(await webhook(subscription.id, "evt_late" + subscription.id)).toBe("duplicate");
    expect((await row())?.pausedUntil).toEqual(paused?.pausedUntil);
    await resume();
    await webhook(subscription.id); // sent when it was paused, and delivered only now
    expect(await row()).toMatchObject({ pausedUntil: null, plan: "studio", status: "trialing" });
  });

  it.each(["before", "after"] as const)("recovers when we die %s Stripe carries out the pause", async (when) => {
    const subscription = await paying();
    stripe.portalSettings = []; // so that the pause is the first write
    stripe.crashAtWrite(1, when);
    await expectCode(pause(), "unavailable");
    stripe.recover();
    if (when === "after") {
      await webhook(subscription.id);
      expect((await row())?.pausedUntil, "the webhook brings the news").not.toBeNull();
    }
    const end = subscription.period_end;
    await pause();
    if (when === "after") expect(subscription.period_end).toBe(end);
    expect((await row())?.pausedUntil).not.toBeNull();
    expect(paidInvoices(subscription)).toHaveLength(1);
  });

  it("waits for a workspace transaction to finish before it moves the charge", async () => {
    const sub = await paying();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const saving = withActor(a.owner, async () => {
      started.resolve();
      await release.promise;
    });
    await started.promise;
    const pausing = pause();
    try {
      await expect.poll(async () => {
        const { rows } = await ownerDb().execute(sql`select 1 from pg_locks where locktype = 'advisory' and not granted and mode = 'ExclusiveLock'`);
        return rows.length;
      }).toBeGreaterThan(0);
      expect(sub.status).toBe("active");
    } finally {
      release.resolve();
      await Promise.all([saving, pausing]);
    }
    expect(sub.status).toBe("trialing");
  });

  it("reminds the verified owner only once across overlapping cron runs", async () => {
    await paying();
    await pause();
    await ownerDb().update(t.user).set({ emailVerified: true }).where(eq(t.user.id, a.owner.userId));
    const mail = vi.fn(async () => {});
    const run = () => maintainBilling(mail, a.owner.orgId);
    await run();
    expect(mail).not.toHaveBeenCalled();
    await ownerDb().update(t.subscriptions).set({ pausedUntil: new Date(Date.now() + DAY * 1000) }).where(eq(t.subscriptions.orgId, a.owner.orgId));
    await Promise.all([run(), run()]);
    await run();
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("flags an already invoiced return for review without charging again", async () => {
    const sub = await paying(29);
    await pause();
    stripe.crashAtWrite(1, "after");
    await expectCode(resume(), "unavailable");
    stripe.recover();
    stripe.runUntil(sub.period_end);
    await maintainBilling(async () => {}, a.owner.orgId);
    expect((await row())?.resumeReview).toContain(sub.id);
    expect((await row())?.pendingPauseId).toBeNull();
    expect(paidInvoices(sub)).toHaveLength(2);
    expect((await previewRepairs(config)).problems.some((p) => p.orgId === a.owner.orgId)).toBe(true);
    await ownerDb().update(t.subscriptions).set({ resumeReview: null }).where(eq(t.subscriptions.orgId, a.owner.orgId));
  });

  it("records the original entitlement if a new subscription replaces a pending return", async () => {
    const first = await paying();
    await pause();
    stripe.crashAtWrite(1, "after");
    await expectCode(resume(), "unavailable");
    stripe.recover();
    const second = await paying(1, "price_agency");
    await maintainBilling(async () => {}, a.owner.orgId);
    const result = await row();
    expect(result?.stripeSubscriptionId).toBe(second.id);
    expect(result?.resumeReview).toContain(first.id);
    expect(result?.resumeReview).toContain("unused seconds");
    await ownerDb().update(t.subscriptions).set({ resumeReview: null }).where(eq(t.subscriptions.orgId, a.owner.orgId));
  });

  it("restores unused time when a return response is lost for two days", async () => {
    const sub = await paying();
    await pause();
    stripe.crashAtWrite(1, "after");
    await expectCode(resume(), "unavailable");
    setNow(now() + 2 * DAY);
    stripe.recover();
    await webhook(sub.id);
    expect((await maintainBilling(async () => {}, a.owner.orgId)).recovered).toBe(1);
    expectNear(sub.period_end, now() + 20 * DAY);
    expect((await row())?.pendingPauseId).toBeNull();
    expect(paidInvoices(sub)).toHaveLength(1);
  });

  it("blocks writes after a lost pause response and recovers both directions without a webhook", async () => {
    const sub = await paying();
    stripe.portalSettings = [];
    const reload = async () => (await findContexts(eq(t.memberships.id, a.owner.membershipId)))[0]?.workspace;
    stripe.crashAtWrite(1, "after");
    await expectCode(pause(), "unavailable");
    await expectCode(createApiKey(a.owner, { name: "blocked" }), "paused");
    stripe.recover();
    expect((await reload())?.pausedUntil).toBeInstanceOf(Date);
    stripe.crashAtWrite(1, "after");
    await expectCode(resume(), "unavailable");
    stripe.recover();
    expect((await reload())?.pausedUntil).toBeNull();
    expect((await row())?.pendingPauseId).toBeNull();
    await createApiKey(a.owner, { name: "back" });
    expectNear(sub.period_end, now() + 20 * DAY);
  });

  it("closes the ways around it in Stripe's portal, also for a portal that is already open", async () => {
    await paying();
    await changePlan(a.owner, a.workspace, "agency");
    expect(stripe.portalSettings).toMatchObject([{ canPause: false, onTrial: "continue_trial" }]);
    expect(stripe.lastPortal).toBeNull();
  });
});

describe("changing the plan around a pause", () => {
  it("waits for the next payment, but cancelling is always open", async () => {
    const subscription = await paying();
    await pause();
    await expectCode(changePlan(a.owner, a.workspace, "agency"), "conflict");
    expect(await changePlan(a.owner, a.workspace, "solo")).toMatchObject({ outcome: "redirect" });
    const limited = stripe.portalSettings.find((s) => s.id === stripe.lastPortal);
    expect(limited).toMatchObject({ is_default: false, canChangePlan: false, canPause: false });
    await resume();
    await expectCode(changePlan(a.owner, a.workspace, "agency"), "conflict");
    await changePlan(a.owner, a.workspace, "solo");
    expect(stripe.portalSettings).toHaveLength(2); // found again and not made anew
    stripe.runUntil(subscription.period_end);
    expect(await changePlan(a.owner, a.workspace, "agency")).toMatchObject({ outcome: "redirect" });
  });

  it("gives the plan that was paid for when an old portal tab changes the price", async () => {
    const subscription = await paying();
    await changePlan(a.owner, a.workspace, "agency");
    await pause();
    stripe.changeInPortal(subscription.id, "price_agency");
    expect(paidInvoices(subscription)).toHaveLength(1);
    await webhook(subscription.id);
    await resume();
    expect((await row())?.plan).toBe("studio");
    stripe.runUntil(subscription.period_end);
    await webhook(subscription.id);
    expect((await row())?.plan).toBe("agency");
    expect(paidInvoices(subscription).at(-1)?.amount).toBe(14900);
  });

  it("closes a checkout page that is still open", async () => {
    const { customer } = await paying();
    const page = { id: "cs_open", status: "open" as const, customer, price: "price_studio", sessionMetadata: { org_id: a.owner.orgId }, metadata: { org_id: a.owner.orgId }, success_url: "", url: "https://checkout.stripe.test/cs_open" };
    stripe.sessions.set(page.id, page);
    const other = { ...page, id: "cs_foreign", sessionMetadata: { org_id: newId() }, url: "https://checkout.stripe.test/cs_foreign" };
    stripe.sessions.set(other.id, other);
    await pause();
    expect(() => stripe.pay(page.url)).toThrow("expired");
    expect(other.status).toBe("open");
  });

  it("resumes to Solo if cancellation beat the webhook", async () => {
    const sub = await paying();
    await pause();
    sub.status = "canceled";
    await resume();
    expect(await row()).toMatchObject({ plan: "solo", pausedUntil: null, stripeSubscriptionId: null });
  });

  it("preserves cancellation when returning early and ends after exactly the unused time", async () => {
    const sub = await paying(20);
    await pause(3);
    sub.cancel_at_period_end = true;
    setNow(now() + 5 * DAY);
    await resume();
    expectNear(sub.period_end, now() + 10 * DAY);
    stripe.runUntil(sub.period_end);
    await webhook(sub.id);
    expect(sub.status).toBe("canceled");
    expect(paidInvoices(sub)).toHaveLength(1);
    expect((await row())?.plan).toBe("solo");
  });

  it("opens the workspace on the free plan when it is cancelled during the pause", async () => {
    const subscription = await paying();
    await pause();
    subscription.status = "canceled";
    await webhook(subscription.id);
    expect(await row()).toMatchObject({ plan: "solo", pausedUntil: null, stripeSubscriptionId: null });
  });
});

describe("the repair script and a pause", () => {
  it("keeps a paused subscription paused, and ends and refunds the other", async () => {
    const paused = await paying(20);
    await pause(2);
    const other = stripe.addSubscription({ customer: stripe.addCustomer("x@example.com"), price: "price_studio", metadata: { org_id: a.owner.orgId } });
    expect((await applyRepairs(config)).problems).toEqual([]);
    expect(stripe.live(a.owner.orgId).map((s) => s.id)).toEqual([paused.id]);
    expect(stripe.kept(other.id)).toBe(0);
    expect((await row())?.pausedUntil).not.toBeNull();
    expect(paused.status).toBe("trialing");
  });

  it("does not execute a stored cancellation against preserved paid days", async () => {
    const paused = await paying();
    await pause();
    const other = stripe.addSubscription({ customer: stripe.addCustomer("x@example.com"), price: "price_agency", metadata: { org_id: a.owner.orgId } });
    await ownerDb().insert(t.subscriptionRepairs).values({ orgId: a.owner.orgId, subscriptionId: paused.id, keptSubscriptionId: other.id, overlapFrom: new Date() });
    expect((await applyRepairs(config)).settlements).toEqual([]);
    expect(paused.status).toBe("trialing");
  });

  it("does not end a paused subscription with paid days left, and asks a person", async () => {
    const paused = await paying(20);
    await pause(3);
    const other = stripe.addSubscription({ customer: stripe.addCustomer("x@example.com"), price: "price_agency", metadata: { org_id: a.owner.orgId } });
    expect((await applyRepairs(config)).problems).toMatchObject([{ orgId: a.owner.orgId }]);
    expect(stripe.live(a.owner.orgId).map((s) => s.id).toSorted()).toEqual([paused.id, other.id].toSorted());
  });

  it("does not wake a workspace that was paused while the script was running", async () => {
    const [kept, other] = [await paying(20), await paying(10)];
    let requests = 0;
    stripe.onRequest = () => {
      if (++requests !== 2) return; // the script has read both, and another run ends one before the customer pauses
      other.status = "canceled";
      Object.assign(kept, { status: "trialing", period_end: now() + 40 * DAY, metadata: { ...kept.metadata, paused_until: String(now() + 30 * DAY), unused_seconds: String(10 * DAY) } });
    };
    await applyRepairs(config);
    expect((await row())?.pausedUntil).not.toBeNull();
  });

  it("finishes a repair that was interrupted before the customer paused", async () => {
    const [kept, other] = [await paying(20), await paying(10)];
    stripe.crashAtWrite(1, "after"); // the other one is cancelled, and not refunded yet
    await applyRepairs(config);
    stripe.recover();
    await pause();
    expect((await applyRepairs(config)).problems).toEqual([]);
    expect(stripe.kept(other.id)).toBe(0);
    expect(stripe.live(a.owner.orgId).map((s) => s.id)).toEqual([kept.id]);
  });
});

describe("the three questions of round 2", () => {
  it("1. follows the other subscription when the customer ends the one we followed", async () => {
    const [first, second] = [await paying(20), await paying(10)];
    expect((await row())?.stripeSubscriptionId).toBe(first.id);
    stripe.notIndexed.add(second.id);
    first.status = "canceled";
    await webhook(first.id);
    expect(await row()).toMatchObject({ plan: "studio", stripeSubscriptionId: second.id, stripeCustomerId: second.customer });
  });

  it("repairs an old Solo downgrade without a renewal or another charge", async () => {
    const sub = await paying();
    await ownerDb().update(t.subscriptions).set({ plan: "solo", stripeSubscriptionId: null, status: "canceled" }).where(eq(t.subscriptions.orgId, a.owner.orgId));
    expect((await previewRepairs(config)).restored).toContain(a.owner.orgId);
    expect((await row())?.plan).toBe("solo");
    expect((await applyRepairs(config)).restored).toContain(a.owner.orgId);
    expect(await row()).toMatchObject({ plan: "studio", stripeSubscriptionId: sub.id });
    expect((await applyRepairs(config)).restored).toBeUndefined();
    expect(stripe.writes).toEqual([]);
  });

  it("1. sells nothing new to a customer who was already lost that way", async () => {
    await paying();
    await ownerDb().update(t.subscriptions).set({ plan: "solo", stripeSubscriptionId: null, stripeCustomerId: stripe.addCustomer("first@example.com") }).where(eq(t.subscriptions.orgId, a.owner.orgId));
    await changePlan(a.owner, a.workspace, "studio");
    expect(stripe.sessions.size).toBe(0);
  });

  it("keeps only one payable page across a delayed cancellation on an older customer", async () => {
    const first = await paying(20);
    first.status = "canceled";
    await webhook(first.id);
    const second = await paying();
    second.status = "canceled";
    await webhook(second.id);
    const page = await changePlan(a.owner, a.workspace, "studio");
    if (page.outcome !== "redirect") throw new Error("Missing checkout");
    await webhook(first.id);
    expect((await row())?.stripeCustomerId).toBe(second.customer);
    // Also cover a customer pointer changed by an older deployment.
    await ownerDb().update(t.subscriptions).set({ stripeCustomerId: first.customer }).where(eq(t.subscriptions.orgId, a.owner.orgId));
    const next = await changePlan(a.owner, a.workspace, "agency");
    if (next.outcome !== "redirect") throw new Error("Missing checkout");
    expect(() => stripe.pay(page.url)).toThrow("expired");
    stripe.pay(next.url);
    expect(stripe.live(a.owner.orgId)).toHaveLength(1);
  });

  it("leaves different prices bought in the same second for manual review", async () => {
    setNow(now());
    await paying(2, "price_agency");
    await paying(2);
    expect((await applyRepairs(config)).settlements).toEqual([]);
    expect(stripe.live(a.owner.orgId)).toHaveLength(2);
  });

  it("2. asks a person when the cheaper plan was bought last", async () => {
    const add = (price: string, daysAgo: number) => stripe.addSubscription({ customer: stripe.addCustomer("x@example.com"), price, metadata: { org_id: a.owner.orgId }, startedAt: now() - daysAgo * DAY });
    add("price_agency", 5);
    add("price_studio", 4);
    expect(await applyRepairs(config)).toMatchObject({ settlements: [], problems: [{ orgId: a.owner.orgId, reason: expect.stringContaining("cheaper plan last") }] });
    expect(stripe.live(a.owner.orgId)).toHaveLength(2);
  });

  it.each(["new", "existing"])("3. opens the board while 50 %s customers wait for Stripe", async (kind) => {
    const buyers = [a, ...(await Promise.all(Array.from({ length: 49 }, async () => {
      const [org] = await ownerDb().insert(t.organizations).values({ slug: `buys-${randomUUID()}`, name: "Buys" }).returning();
      await ownerDb().insert(t.subscriptions).values({ orgId: org?.id ?? "", provider: "demo" });
      return { owner: { ...a.owner, orgId: org?.id ?? "" }, workspace: { ...a.workspace, id: org?.id ?? "" } };
    })))];
    if (kind === "existing") {
      for (const { owner } of buyers) {
        const sub = stripe.addSubscription({ customer: stripe.addCustomer("buyer@example.com"), price: "price_agency", metadata: { org_id: owner.orgId } });
        await ownerDb().update(t.subscriptions).set({ provider: "stripe", plan: "agency", stripeCustomerId: sub.customer, stripeSubscriptionId: sub.id }).where(eq(t.subscriptions.orgId, owner.orgId));
      }
    }
    stripe.delayMs = 5000;
    const attempts = Promise.allSettled(buyers.map((b) => changePlan(b.owner, b.workspace, "studio")));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const started = performance.now();
    const [context] = await findContexts(eq(t.memberships.id, a.member.membershipId));
    expect(context?.workspace.id).toBe(a.workspace.id);
    await Promise.all([getProjectOverview(a.member, a.store), listTasks(a.member, a.store), getTeam(a.member)]);
    expect(performance.now() - started).toBeLessThan(500);
    const results = await attempts;
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    expect(stripe.sessions.size).toBe(kind === "new" ? 50 : 0);
    if (kind === "existing") expect(stripe.writes.filter((entry) => entry === "POST /v1/billing_portal/sessions")).toHaveLength(50);
  }, 105_000);
});

describe("the demo", () => {
  it("pauses and returns without Stripe", async () => {
    const demo = await createTenant();
    await changePlan(demo.owner, demo.workspace, "agency");
    await pausePlan(demo.owner, demo.workspace, 2);
    expect((await getBilling(demo.owner)).pausedUntil).not.toBeNull();
    await expectCode(createApiKey(demo.owner, { name: "No" }), "paused");
    await resumePlan(demo.owner, demo.workspace);
    await createApiKey(demo.owner, { name: "Yes" });
    expect(stripe.writes).toEqual([]);
  });
});
