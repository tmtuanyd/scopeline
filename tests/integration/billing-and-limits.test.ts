import { eq, sql } from "drizzle-orm";
import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as settings from "@/server/env";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { changePlan, getBilling, pausePlan, resumePlan } from "@/server/billing";
import { applyStripeEvent, verifyWebhook, type SubscriptionSnapshot } from "@/server/billing/stripe";
import { createProject, setProjectArchived } from "@/server/services/projects";
import { acceptInvite, createInvite, getTeam } from "@/server/services/team";
import { createTenant, expectCode, newId, type Tenant } from "./helpers";

let a: Tenant;
beforeEach(async () => {
  a = await createTenant();
});

const newProject = (name: string) => createProject(a.owner, { name, summary: "", dueOn: null, client: { name: `${name} client` } });
const settled = async (work: Promise<unknown>[]) => (await Promise.allSettled(work)).filter((r) => r.status === "fulfilled").length;

it("never substitutes demo billing for an existing Stripe account without configuration", async ({ onTestFinished }) => {
  const config = vi.spyOn(settings, "stripeConfig").mockReturnValue(null);
  onTestFinished(() => { config.mockRestore(); });
  const workspace = { ...a.workspace, isDemo: false };
  await ownerDb().update(t.subscriptions).set({ provider: "stripe", plan: "studio", stripeSubscriptionId: "sub_" + newId() }).where(eq(t.subscriptions.orgId, a.owner.orgId));
  await expectCode(pausePlan(a.owner, workspace, 1), "unavailable");
  await expectCode(resumePlan(a.owner, workspace), "unavailable");
  await expectCode(changePlan(a.owner, workspace, "agency"), "unavailable");
  expect(await getBilling(a.owner)).toMatchObject({ requiresStripe: true, plan: { id: "studio" } });
});

describe("plan limits", () => {
  it("stop a fourth project on Solo until the plan changes", async () => {
    await expectCode(newProject("Fourth"), "plan_limit");
    await changePlan(a.owner, a.workspace, "studio");
    await newProject("Fourth");
    await expectCode(changePlan(a.owner, a.workspace, "solo"), "plan_limit");
  });

  it("give the last free place to one of many simultaneous requests", async () => {
    await setProjectArchived(a.owner, { projectId: a.campaign, archived: true });
    expect(await settled(Array.from({ length: 8 }, (_, i) => newProject(`Race ${i}`)))).toBe(1);
    expect((await getBilling(a.owner)).usage.activeProjects).toBe(3);
    await expectCode(setProjectArchived(a.owner, { projectId: a.campaign, archived: false }), "plan_limit");
  });

  it("count open invites as seats", async () => {
    await createInvite(a.owner, { email: "one@example.com", access: { role: "member" } });
    await expectCode(createInvite(a.owner, { email: "two@example.com", access: { role: "member" } }), "plan_limit");
  });

  it("are for owners to change", async () => {
    await expectCode(changePlan(a.member, a.workspace, "agency"), "forbidden");
  });
});

it("admits one person per invite, and only the invited address", async () => {
  const { token } = await createInvite(a.owner, { email: "sam@example.com", access: { role: "member" } });
  const [sam, eve] = await ownerDb()
    .insert(t.user)
    .values([{ id: newId(), name: "Sam", email: `sam@example.com` }, { id: newId(), name: "Eve", email: `eve-${newId()}@example.com` }])
    .onConflictDoUpdate({ target: t.user.email, set: { name: "Sam" } })
    .returning();
  if (!sam || !eve) throw new Error("no users");
  await expectCode(acceptInvite(eve, token), "forbidden");
  expect(await settled([acceptInvite(sam, token), acceptInvite(sam, token), acceptInvite(sam, token)])).toBe(1);
  expect((await getTeam(a.owner)).members.filter((m) => m.email === "sam@example.com")).toHaveLength(1);
});

describe("Stripe webhooks", () => {
  const config = { secretKey: "sk_test_x", webhookSecret: "whsec_test", prices: { studio: "price_studio", agency: "price_agency" } };
  const subscriptionId = () => `sub_${newId()}`;
  const eventFor = (id: string) =>
    ({ id: `evt_${newId()}`, object: "event", type: "customer.subscription.updated", data: { object: { id, object: "subscription", metadata: { org_id: a.owner.orgId } } } }) as unknown as Stripe.Event;
  const snapshot = (id: string, over: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot => ({ id, customerId: `cus_${id}`, orgId: a.owner.orgId, status: "active", priceId: "price_studio", startedAt: 0, isEnding: false, periodEnd: 0, pausedUntil: null, unusedSeconds: 0, ...over });
  const plan = async () => (await getBilling(a.owner)).plan.id;

  it("are refused without a valid, recent signature", () => {
    const body = JSON.stringify(eventFor("sub_1"));
    const sign = (secret: string, timestamp: number) => new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload: body, secret, timestamp });
    const now = Math.floor(Date.now() / 1000);
    expect(verifyWebhook(config, body, sign("whsec_test", now)).type).toBe("customer.subscription.updated");
    for (const [payload, signature] of [[body, ""], [body, sign("whsec_other", now)], [body, sign("whsec_test", now - 3600)], [`${body} `, sign("whsec_test", now)]] as const) {
      expect(() => verifyWebhook(config, payload, signature)).toThrow("signature");
    }
  });

  it("apply once, however often they are delivered", async () => {
    const id = subscriptionId();
    const event = eventFor(id);
    const fetch = vi.fn(async () => snapshot(id));
    const results = await Promise.all(Array.from({ length: 5 }, () => applyStripeEvent(event, config, fetch)));
    expect(results.toSorted()).toEqual(["applied", "duplicate", "duplicate", "duplicate", "duplicate"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await plan()).toBe("studio");
  });

  it("are processed again after a failure, because nothing was recorded", async () => {
    const id = subscriptionId();
    const event = eventFor(id);
    await expect(applyStripeEvent(event, config, () => Promise.reject(new Error("timeout")))).rejects.toThrow("timeout");
    expect(await plan()).toBe("solo");
    expect(await applyStripeEvent(event, config, async () => snapshot(id))).toBe("applied");
    expect(await plan()).toBe("studio");
  });

  it("end in Stripe's current state when they arrive out of order", async () => {
    const id = subscriptionId();
    let current = snapshot(id);
    const fetch = async () => current;
    const [older, newer] = [eventFor(id), eventFor(id)];
    current = snapshot(id, { status: "canceled" });
    await applyStripeEvent(newer, config, fetch);
    await applyStripeEvent(older, config, fetch);
    expect(await plan()).toBe("solo");
  });

  it("ignore subscriptions of unknown workspaces and unrelated events", async () => {
    const id = subscriptionId();
    expect(await applyStripeEvent(eventFor(id), config, async () => snapshot(id, { orgId: newId() }))).toBe("ignored");
    expect(await applyStripeEvent({ ...eventFor(id), type: "invoice.paid" } as Stripe.Event, config, async () => null)).toBe("ignored");
  });
});

describe("demo workspaces", () => {
  it("disappear with their sample people after they expire", async () => {
    const { deleteExpiredDemos } = await import("@/server/demo/provision");
    const { findContexts } = await import("@/server/session");
    await ownerDb().update(t.organizations).set({ expiresAt: sql`now() - interval '1 minute'` }).where(eq(t.organizations.id, a.workspace.id));
    expect(await findContexts(eq(t.memberships.userId, a.owner.userId))).toEqual([]); // closed even before the cleanup runs
    await deleteExpiredDemos();
    expect(await ownerDb().select().from(t.organizations).where(eq(t.organizations.id, a.workspace.id))).toEqual([]);
    expect(await ownerDb().select().from(t.user).where(eq(t.user.id, a.owner.userId))).toEqual([]);
  });

  it("are limited per address", async () => {
    const { consumeRateLimit } = await import("@/server/rate-limit");
    const bucket = `demo:${newId()}`;
    const results = await Promise.allSettled(Array.from({ length: 9 }, () => consumeRateLimit(bucket, { limit: 6, windowSeconds: 3600 })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(6);
  });
});
