/** Pausing, kept against Stripe itself. See real-stripe.test.ts for the key it needs. About 120 requests. */
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { createTenant, expectCode, type Tenant } from "../integration/helpers";
import { addMonths } from "@/domain/pause";
import { changePlan, getBilling, pausePlan, resumePlan } from "@/server/billing";
import { applyRepairs } from "@/server/billing/repair";
import { applyStripeEvent, fetchSubscriptionFrom, findLiveFrom, stripeClient } from "@/server/billing/stripe";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { stripeConfig, type StripeConfig } from "@/server/env";

let config: StripeConfig;
let stripe: Stripe;
let a: Tenant;

beforeAll(async () => {
  const secretKey = process.env.STRIPE_TEST_KEY ?? "";
  stripe = stripeClient({ secretKey }, { retries: 2 });
  const price = async (name: string, amount: number) => (await stripe.prices.create({ currency: "usd", unit_amount: amount, recurring: { interval: "month" }, product_data: { name } })).id;
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET: "whsec_unused",
    STRIPE_PRICE_STUDIO: await price("Studio", 4900), STRIPE_PRICE_AGENCY: await price("Agency", 14900),
  });
  const read = stripeConfig();
  if (!read) throw new Error("Stripe is not configured");
  config = read;
});

beforeEach(async () => {
  await ownerDb().delete(t.subscriptionRepairs);
  a = await createTenant();
  await ownerDb().update(t.organizations).set({ isDemo: false, expiresAt: null }).where(eq(t.organizations.id, a.workspace.id));
  a.workspace = { ...a.workspace, isDemo: false };
});

const webhook = (id: string) =>
  applyStripeEvent({ id: `evt_${randomUUID()}`, type: "customer.subscription.updated", data: { object: { id, metadata: { org_id: a.owner.orgId } } } } as unknown as Stripe.Event, config, fetchSubscriptionFrom(config), findLiveFrom(config));

async function subscribe(clock?: string): Promise<Stripe.Subscription> {
  const customer = await stripe.customers.create({ ...(clock && { test_clock: clock }), email: "owner@example.com", payment_method: "pm_card_visa", invoice_settings: { default_payment_method: "pm_card_visa" } });
  const subscription = await stripe.subscriptions.create({ customer: customer.id, items: [{ price: config.prices.studio }], metadata: { org_id: a.owner.orgId } });
  await webhook(subscription.id);
  return subscription;
}
const read = (id: string) => stripe.subscriptions.retrieve(id);
const endOf = (subscription: Stripe.Subscription) => subscription.items.data[0]?.current_period_end ?? 0;
const charges = async (id: string) => (await stripe.invoices.list({ subscription: id, limit: 100 })).data.filter((i) => i.total > 0);
const pausedUntil = async () => (await getBilling(a.owner)).pausedUntil;
const expectNear = (actual: number, expected: number) => expect(Math.abs(actual - expected), `${actual} is not near ${expected}`).toBeLessThan(30);

it("moves the next charge past the pause, takes it back on return, and then charges once", async () => {
  const before = await subscribe();
  const paidDays = endOf(before) - before.start_date;
  await Promise.allSettled(Array.from({ length: 5 }, () => pausePlan(a.owner, a.workspace, 3)));
  const paused = await read(before.id);
  expect(paused.status).toBe("trialing");
  expectNear(endOf(paused), addMonths(new Date(), 3).getTime() / 1000 + paidDays);
  expect(await pausedUntil()).not.toBeNull();
  expect(await charges(before.id)).toHaveLength(1);

  await Promise.allSettled([resumePlan(a.owner, a.workspace), resumePlan(a.owner, a.workspace)]);
  expectNear(endOf(await read(before.id)), endOf(before));
  expect(await pausedUntil()).toBeNull();
  await expectCode(pausePlan(a.owner, a.workspace, 1), "conflict"); // once per paid month

  // This key has no test clock, so the kept days are cut to seconds instead of waiting a month.
  const end = Math.floor(Date.now() / 1000) + 15;
  await stripe.subscriptions.update(before.id, { trial_end: end, proration_behavior: "none" });
  await expect.poll(async () => (await charges(before.id)).length, { timeout: 150_000, interval: 10_000 }).toBe(2);
  const [renewal] = await charges(before.id);
  expect(renewal).toMatchObject({ total: 4900, lines: { data: [{ period: { start: end } }] } });
  // Stripe leaves a renewal as a draft for an hour. It is owed already.
  expect(renewal?.status).toBe("draft");
  await expectCode(pausePlan(a.owner, a.workspace, 1), "conflict");
  if (!renewal?.id) throw new Error("Missing renewal invoice");
  const finalized = await stripe.invoices.finalizeInvoice(renewal.id, { auto_advance: false });
  if (finalized.status === "open") await stripe.invoices.pay(renewal.id);
  await expect.poll(async () => (await stripe.invoices.retrieve(renewal.id)).status).toBe("paid");
  expect((await stripe.invoices.retrieve(renewal.id)).amount_paid).toBe(4900);
  expect(await charges(before.id)).toHaveLength(2);
});

it("refuses someone with an open invoice, and changes nothing", async () => {
  const subscription = await subscribe();
  const customer = String(subscription.customer);
  const invoice = await stripe.invoices.create({ customer, collection_method: "send_invoice", days_until_due: 7 });
  await stripe.invoiceItems.create({ customer, invoice: invoice.id ?? "", amount: 4900, currency: "usd" });
  await stripe.invoices.finalizeInvoice(invoice.id ?? "");
  await expectCode(pausePlan(a.owner, a.workspace, 1), "conflict");
  expect(endOf(await read(subscription.id))).toBe(endOf(subscription));
  expect(await pausedUntil()).toBeNull();
});

it("lets a customer cancel during a pause without losing the paid days", async () => {
  const subscription = await subscribe();
  await pausePlan(a.owner, a.workspace, 1);
  expect(await changePlan(a.owner, a.workspace, "solo")).toMatchObject({ url: expect.stringContaining("billing.stripe.com") });
  const [settings] = (await stripe.billingPortal.configurations.list({ is_default: true })).data;
  expect(settings?.features.subscription_pause.enabled).toBe(false);
  await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true }); // what the portal does
  await resumePlan(a.owner, a.workspace);
  expectNear((await read(subscription.id)).cancel_at ?? 0, endOf(subscription));
});

it("keeps the scheduled cancellation when the owner returns early", async () => {
  const before = await subscribe();
  await pausePlan(a.owner, a.workspace, 3);
  await stripe.subscriptions.update(before.id, { cancel_at_period_end: true });
  await resumePlan(a.owner, a.workspace);
  const returned = await read(before.id);
  expectNear(endOf(returned), endOf(before));
  expectNear(returned.cancel_at ?? 0, endOf(returned));
  expect(await charges(before.id)).toHaveLength(1);
});

it("repairs a double subscription without waking the paused one", async () => {
  const paused = await subscribe();
  await pausePlan(a.owner, a.workspace, 2);
  const other = await stripe.subscriptions.create({ customer: String(paused.customer), items: [{ price: config.prices.studio }], metadata: { org_id: a.owner.orgId } });
  const report = await applyRepairs(config);
  expect(report.problems.filter((p) => p.orgId === a.owner.orgId)).toEqual([]);
  expect(report.settlements.find((s) => s.orgId === a.owner.orgId)).toMatchObject({ kept: paused.id, cancelled: other.id, refunds: [{ amountMinor: 4900 }] });
  expect((await read(paused.id)).status).toBe("trialing");
  expect(await pausedUntil()).not.toBeNull();
});

it("follows the second subscription when the customer ends the first one himself", async () => {
  const [first, second] = [await subscribe(), await subscribe()];
  const find = findLiveFrom(config);
  await expect.poll(async () => (await find(a.owner.orgId)).length, { timeout: 150_000, interval: 10_000 }).toBe(2); // Stripe's index catches up
  await stripe.subscriptions.cancel(first.id);
  await webhook(first.id);
  const [row] = await ownerDb().select().from(t.subscriptions).where(eq(t.subscriptions.orgId, a.owner.orgId));
  expect(row).toMatchObject({ plan: "studio", stripeSubscriptionId: second.id });
}, 200_000);

it.runIf(process.env.STRIPE_TEST_CLOCK === "1")("keeps a full calendar month free and collects one renewal after the paid time", async () => {
  const clocks = stripe.testHelpers.testClocks;
  const clock = await clocks.create({ frozen_time: Math.floor(Date.now() / 1000) });
  const advance = async (time: number) => {
    await clocks.advance(clock.id, { frozen_time: time });
    await expect.poll(async () => (await clocks.retrieve(clock.id)).status, { interval: 2000, timeout: 60000 }).toBe("ready");
  };
  try {
    const sub = await subscribe(clock.id);
    await pausePlan(a.owner, a.workspace, 1);
    const paused = await read(sub.id);
    const until = Number(paused.metadata.paused_until);
    expectNear(until, addMonths(new Date(), 1).getTime() / 1000);
    await advance(until);
    expect(await charges(sub.id)).toHaveLength(1);
    await advance(endOf(paused) - 1);
    expect(await charges(sub.id)).toHaveLength(1);
    await advance(endOf(paused) + 7200);
    const invoices = await charges(sub.id);
    expect(invoices).toHaveLength(2);
    expect(invoices[0]).toMatchObject({ status: "paid", amount_paid: 4900 });
  } finally {
    await clocks.del(clock.id);
  }
}, 300_000);
