import { eq, inArray } from "drizzle-orm";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeStripe } from "../fake-stripe";
import { applyRepairs, previewRepairs } from "@/server/billing/repair";
import { applyStripeEvent, fetchSubscriptionFrom } from "@/server/billing/stripe";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { stripeConfig, type StripeConfig } from "@/server/env";

const DAY = 86_400;
const daysAgo = (days: number) => Math.floor(Date.now() / 1000) - days * DAY;

const stripe = new FakeStripe();
let config: StripeConfig;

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
});

async function workspaces(count: number): Promise<string[]> {
  const rows = Array.from({ length: count }, () => ({ id: randomUUID(), slug: `pays-${randomUUID()}`, name: "Pays" }));
  await ownerDb().insert(t.organizations).values(rows);
  return rows.map((row) => row.id);
}

const subscribe = (orgId: string, price: string, startedAt: number, months: number) =>
  stripe.addSubscription({ customer: stripe.addCustomer("owner@example.com"), price, metadata: { org_id: orgId }, startedAt, months });

/** Three months on the first, and two charges on the second, which started later. */
async function payingTwice(count: number) {
  return (await workspaces(count)).map((orgId) => ({ orgId, keep: subscribe(orgId, "price_studio", daysAgo(75), 3), surplus: subscribe(orgId, "price_studio", daysAgo(40), 2) }));
}
type Customer = Awaited<ReturnType<typeof payingTwice>>[number];

/** One live subscription each, everything paid for the other returned, and no payment refunded twice. */
function expectSettled(customers: Customer[]) {
  for (const { orgId, keep, surplus } of customers) {
    expect(stripe.live(orgId).map((s) => s.id)).toEqual([keep.id]);
    expect(stripe.kept(keep.id)).toBe(3 * 4900);
    expect(stripe.kept(surplus.id)).toBe(0);
  }
  expect(stripe.refunds).toHaveLength(customers.length * 2);
  expect(new Set(stripe.refunds.map((r) => r.payment_intent)).size).toBe(stripe.refunds.length);
}

const apply = () => applyRepairs(config);

describe("repairing double subscriptions", () => {
  it("settles 20 customers, leaves everyone else alone, and finds nothing the second time", async () => {
    const customers = await payingTwice(20);
    const [single = "", officeA = "", officeB = ""] = await workspaces(3);
    subscribe(single, "price_studio", daysAgo(10), 1);
    // One person with two workspaces pays for both on purpose.
    const person = stripe.addCustomer("two-offices@example.com");
    for (const orgId of [officeA, officeB]) stripe.addSubscription({ customer: person, price: "price_studio", metadata: { org_id: orgId } });

    const preview = await previewRepairs(config);
    expect(preview.settlements).toHaveLength(20);
    expect(stripe.writes).toEqual([]);
    expect(await ownerDb().select().from(t.subscriptionRepairs)).toEqual([]);

    const report = await apply();
    expect(report.problems).toEqual([]);
    expect(report.settlements.map((s) => [s.orgId, s.cancelled, s.refunds]).toSorted()).toEqual(preview.settlements.map((s) => [s.orgId, s.cancelled, s.refunds]).toSorted());
    expectSettled(customers);
    for (const orgId of [single, officeA, officeB]) expect(stripe.live(orgId)).toHaveLength(1);
    const rows = await ownerDb().select().from(t.subscriptions).where(inArray(t.subscriptions.orgId, customers.map((c) => c.orgId)));
    expect(rows.map((r) => r.stripeSubscriptionId).toSorted()).toEqual(customers.map((c) => c.keep.id).toSorted());

    // Two runs at the same moment get one refund and the same answer.
    for (const refund of stripe.refunds) expect(refund.key).toBe(`repair:${refund.payment_intent}:4900`);

    const writes = stripe.writes.length;
    expect(await apply()).toEqual({ settlements: [], problems: [] });
    expect(stripe.writes).toHaveLength(writes);
  });

  it("ends the same after a crash at any write, even when the next run comes days later", async () => {
    const writesOfACleanRun = 2 * 3; // two customers: one cancellation and two refunds each
    for (const when of ["before", "after"] as const) {
      for (let at = 1; at <= writesOfACleanRun; at++) {
        stripe.reset();
        await ownerDb().delete(t.subscriptionRepairs);
        const customers = await payingTwice(2);
        stripe.crashAtWrite(at, when);
        expect((await apply()).problems.length, `crash ${when} write ${at}`).toBeGreaterThan(0);
        stripe.recover();
        stripe.forgetIdempotencyKeys();
        expect((await apply()).problems).toEqual([]);
        expectSettled(customers);
      }
    }
  });

  it("finds overlap on the second page of invoice lines and refunds exactly once", async () => {
    const [orgId = ""] = await workspaces(1);
    const keep = subscribe(orgId, "price_studio", daysAgo(20), 1);
    const other = subscribe(orgId, "price_studio", daysAgo(10), 1);
    const invoice = [...stripe.invoices.values()].find((i) => i.subscription === other.id);
    if (!invoice) throw new Error("Missing invoice");
    invoice.lineEnds = [...Array(100).fill(keep.start_date), invoice.end];
    expect((await previewRepairs(config)).settlements[0]?.refunds).toHaveLength(1);
    await apply();
    await apply();
    expect(stripe.refunds).toHaveLength(1);
    expect(stripe.kept(other.id)).toBe(0);
  });

  it("refunds once when two runs overlap", async () => {
    const customers = await payingTwice(5);
    stripe.delayMs = 2;
    await Promise.all([apply(), apply()]);
    stripe.delayMs = 0;
    expect((await apply()).problems).toEqual([]); // whatever one of them had to give up on
    expectSettled(customers);
  });

  it("survives being killed, again and again, as a real process", async () => {
    const customers = await payingTwice(20);
    const run = () =>
      new Promise<number | null>((resolve, reject) => {
        const child = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/repair-subscriptions.ts", "--apply"], { stdio: "ignore" });
        const last = stripe.writes.length + 13;
        stripe.onWrite = (count) => count === last && child.kill("SIGKILL");
        child.once("error", reject).once("exit", resolve);
      });
    let killed = 0;
    while ((await run()) === null) {
      killed++;
      stripe.forgetIdempotencyKeys();
      expect(killed).toBeLessThan(10);
    }
    expect(killed).toBe(4); // 60 writes, killed at every 13th
    expectSettled(customers);
  }, 60_000);
});

describe("which one is kept and what is returned", () => {
  it("keeps the higher plan and refunds only the time that was paid twice", async () => {
    const [orgId = ""] = await workspaces(1);
    const studio = subscribe(orgId, "price_studio", daysAgo(100), 4); // charged at 100, 70, 40 and 10 days ago
    const agency = subscribe(orgId, "price_agency", daysAgo(35), 2);
    await apply();
    expect(stripe.live(orgId).map((s) => s.id)).toEqual([agency.id]);
    expect(stripe.kept(agency.id)).toBe(2 * 14900);
    expect(stripe.kept(studio.id)).toBe(2 * 4900); // the first two months came before the overlap
  });

  it("does not keep the one the customer has already asked to end", async () => {
    const [customer] = await payingTwice(1);
    if (!customer) throw new Error("no customer");
    customer.keep.cancel_at_period_end = true;
    await apply();
    expect(stripe.live(customer.orgId).map((s) => s.id)).toEqual([customer.surplus.id]);
  });

  it("keeps the one that is paid up, even if it is the newer one", async () => {
    const [customer] = await payingTwice(1);
    if (!customer) throw new Error("no customer");
    customer.keep.status = "past_due";
    await apply();
    expect(stripe.live(customer.orgId).map((s) => s.id)).toEqual([customer.surplus.id]);
  });

  it("returns only the rest of a payment that support has partly refunded", async () => {
    const customers = await payingTwice(1);
    const invoice = [...stripe.invoices.values()].find((i) => i.subscription === customers[0]?.surplus.id);
    stripe.payment(invoice?.intent ?? "").refunded = 1000;
    await apply();
    expect(stripe.refunds.map((r) => r.amount).toSorted((x, y) => x - y)).toEqual([3900, 4900]);
    expectSettled(customers);
  });

  it("voids an unpaid invoice, so its link cannot be paid later", async () => {
    const customers = await payingTwice(1);
    const surplus = customers[0]?.surplus;
    if (!surplus) throw new Error("no customer");
    const invoice = stripe.addInvoice(surplus, daysAgo(0), "open");
    surplus.status = "past_due";
    await apply();
    expect(invoice.status).toBe("void");
    expectSettled(customers);
  });

  it("closes checkout pages from before the fix, but not those of another product", async () => {
    const page = (id: string, success_url: string) => stripe.sessions.set(id, { id, status: "open", customer: null, price: "price_studio", metadata: {}, success_url, url: id });
    page("cs_old", `${process.env.APP_URL}/w/some-studio/billing?checkout=done`);
    page("cs_other", "https://shop.example.com/thanks");
    await apply();
    expect([...stripe.sessions.values()].map((s) => s.status)).toEqual(["expired", "open"]);
  });

  it("does not end the workspace's plan when the webhook of the cancellation arrives", async () => {
    const [customer] = await payingTwice(1);
    if (!customer) throw new Error("no customer");
    // The state the old code left behind: the workspace follows the subscription that changed last.
    await ownerDb().insert(t.subscriptions).values({ orgId: customer.orgId, plan: "studio", provider: "stripe", stripeSubscriptionId: customer.surplus.id });
    await apply();
    const event = { id: `evt_${randomUUID()}`, type: "customer.subscription.deleted", data: { object: { id: customer.surplus.id, metadata: { org_id: customer.orgId } } } };
    await applyStripeEvent(event as unknown as Stripe.Event, config, fetchSubscriptionFrom(config));
    const [row] = await ownerDb().select().from(t.subscriptions).where(eq(t.subscriptions.orgId, customer.orgId));
    expect(row).toMatchObject({ plan: "studio", stripeSubscriptionId: customer.keep.id });
  });
});

describe("cases for a person", () => {
  it("cancels nothing when neither subscription is paid up", async () => {
    const [customer] = await payingTwice(1);
    if (!customer) throw new Error("no customer");
    customer.keep.status = customer.surplus.status = "past_due";
    expect((await apply()).problems).toHaveLength(1);
    expect(stripe.writes).toEqual([]);
  });

  it("leaves the subscriptions of a deleted workspace alone and says so, in the preview too", async () => {
    const orgId = randomUUID();
    for (const days of [40, 10]) subscribe(orgId, "price_studio", daysAgo(days), 1);
    for (const report of [await previewRepairs(config), await apply()]) {
      expect(report).toMatchObject({ settlements: [], problems: [{ orgId, reason: expect.stringContaining("workspace is gone") }] });
    }
    expect(stripe.writes).toEqual([]);
  });

  it("does not refund a disputed payment, and still settles the other customers", async () => {
    const [disputed, ...others] = await payingTwice(3);
    const invoice = [...stripe.invoices.values()].find((i) => i.subscription === disputed?.surplus.id);
    stripe.payment(invoice?.intent ?? "").disputed = true;
    const report = await apply();
    expect(report.problems).toMatchObject([{ orgId: disputed?.orgId }]);
    expectSettled(others);
  });

  it("does not cancel the last subscription when the customer ended the other one after a crash", async () => {
    const [customer] = await payingTwice(1);
    if (!customer) throw new Error("no customer");
    stripe.crashAtWrite(1, "before");
    await apply();
    stripe.recover();
    customer.keep.status = "canceled";
    expect((await apply()).problems).toHaveLength(1);
    expect(stripe.live(customer.orgId).map((s) => s.id)).toEqual([customer.surplus.id]);
    expect(await apply()).toEqual({ settlements: [], problems: [] });
  });
});
