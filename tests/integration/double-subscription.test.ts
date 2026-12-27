import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeStripe } from "../fake-stripe";
import { changePlan, getBilling } from "@/server/billing";
import { applyStripeEvent, fetchSubscriptionFrom } from "@/server/billing/stripe";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { stripeConfig, type StripeConfig } from "@/server/env";
import { createTenant, expectCode, type Tenant } from "./helpers";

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
  a = await createTenant();
  // Demo workspaces never reach Stripe, so this one becomes a real one.
  await ownerDb().update(t.organizations).set({ isDemo: false, expiresAt: null }).where(eq(t.organizations.id, a.workspace.id));
  a.workspace = { ...a.workspace, isDemo: false };
});

const choose = async (plan: "studio" | "agency") => {
  const change = await changePlan(a.owner, a.workspace, plan);
  if (change.outcome !== "redirect") throw new Error("Expected a redirect");
  return change.url;
};
const live = () => stripe.live(a.owner.orgId);

const tryToPay = (url: string) => {
  try {
    stripe.pay(url);
  } catch {
    // The page has been closed, which is the point.
  }
};

describe("a workspace that is on its way to paying", () => {
  it("cannot pay in two tabs that were both open at checkout", async () => {
    const [first, second] = [await choose("studio"), await choose("studio")];
    for (const url of [first, second]) tryToPay(url);
    expect(live()).toHaveLength(1);
  });

  it("cannot start again after paying, before the webhook has arrived", async () => {
    stripe.pay(await choose("studio"));
    const again = await choose("agency");
    expect(again).toContain("billing.stripe.test");
    expect(live()).toHaveLength(1);
  });

  it("gets one payable page from many simultaneous clicks, and the others hear so at once", async () => {
    stripe.delayMs = 100;
    // More clicks than the pool has connections: if they queued for the lock, everyone else would wait for Stripe too.
    const clicks = Array.from({ length: 15 }, () => choose("studio").then((url) => ({ url }), (error: unknown) => ({ error })));
    const started = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await getBilling(a.owner);
    expect(Date.now() - started, "another request had to wait").toBeLessThan(200);

    const results = await Promise.all(clicks);
    const urls = results.flatMap((r) => ("url" in r ? [r.url] : []));
    expect(results.flatMap((r) => ("error" in r ? [(r.error as { code?: string }).code] : []))).toEqual(Array(14).fill("conflict"));
    urls.forEach(tryToPay);
    expect(live()).toHaveLength(1);
    expect(stripe.customers.size).toBe(1);
  });

  it("does not hear that nothing has changed when a payment is being processed", async () => {
    const old = await choose("studio");
    stripe.onRequest = () => {
      stripe.onRequest = null; // the open page has been listed, and is paid before it can be closed
      tryToPay(old);
    };
    await expectCode(choose("agency"), "conflict");
    expect(live()).toHaveLength(1);
  });

  it("pays once, whenever the payment on the old page lands during a new attempt", async () => {
    let requests = 0;
    for (let at = 1; at === 1 || at <= requests; at++) {
      stripe.reset();
      await ownerDb().update(t.subscriptions).set({ stripeCustomerId: null }).where(eq(t.subscriptions.orgId, a.owner.orgId));
      const old = await choose("studio");
      requests = 0;
      stripe.onRequest = () => {
        if (++requests === at) tryToPay(old);
      };
      const next = await choose("agency").catch(() => null); // refused is fine, paying twice is not
      stripe.onRequest = null;
      if (next) tryToPay(next);
      expect(live(), `paid during request ${at}`).toHaveLength(1);
    }
    expect(requests).toBeGreaterThanOrEqual(3);
  });
});

describe("a lost database connection during checkout", () => {
  it("gives the visitor no page to pay on, and the next attempt works", async () => {
    let requests = 0;
    let killed: Promise<number | null> | null = null;
    stripe.onRequest = async () => {
      if (++requests !== 2) return; // the customer is stored by now, and the next thing the database hears is the commit
      const cut = sql`select pg_terminate_backend(pid, 2000) from pg_stat_activity where datname = current_database() and state = 'idle in transaction'`;
      killed = ownerDb().execute(cut).then((result) => result.rowCount);
      await killed; // Drop the connection before the checkout response is released.
    };
    stripe.delayMs = 50;
    await expect(choose("studio")).rejects.toThrow();
    expect(await killed).toBe(1);
    expect(stripe.sessions.size, "a page was made, but its address was not given out").toBe(1);
    stripe.pay(await choose("studio"));
    expect(live()).toHaveLength(1);
  });
});

describe("a workspace that already has two", () => {
  const webhook = (id: string) => {
    const event = { id: `evt_${randomUUID()}`, type: "customer.subscription.updated", data: { object: { id, metadata: { org_id: a.owner.orgId } } } };
    return applyStripeEvent(event as unknown as Stripe.Event, config, fetchSubscriptionFrom(config));
  };
  const add = (price: string) => stripe.addSubscription({ customer: stripe.addCustomer("x@example.com"), price, metadata: { org_id: a.owner.orgId } });
  const plan = async () => (await getBilling(a.owner)).plan.id;

  it("stays on the higher plan, whichever event comes last", async () => {
    const [agency, studio] = [add("price_agency"), add("price_studio")];
    await webhook(agency.id);
    await webhook(studio.id);
    expect(await plan()).toBe("agency");
  });

  it("keeps its plan when one of them ends", async () => {
    const [first, second] = [add("price_studio"), add("price_studio")];
    await webhook(first.id);
    await webhook(second.id);
    second.status = "canceled";
    await webhook(second.id);
    expect(await plan()).toBe("studio");
    first.status = "canceled";
    await webhook(first.id);
    expect(await plan()).toBe("solo");
  });
});
