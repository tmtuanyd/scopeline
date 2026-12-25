/**
 * The same promises as the integration tests, kept against Stripe itself. Needs STRIPE_TEST_KEY of a sandbox in
 * .env.stripe-test; `stripe sandbox create --email you@example.com` makes one without an account. A full run makes
 * several hundred requests, and such a key allows 1,000 in three days.
 */
import { chromium, type Browser, type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTenant, type Tenant } from "../integration/helpers";
import { changePlan } from "@/server/billing";
import { applyRepairs, previewRepairs, type RepairReport } from "@/server/billing/repair";
import { stripeClient } from "@/server/billing/stripe";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { stripeConfig, type StripeConfig } from "@/server/env";

let config: StripeConfig;
let stripe: Stripe;
let browser: Browser;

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
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

describe("checkout", () => {
  let a: Tenant;
  beforeEach(async () => {
    a = await createTenant();
    await ownerDb().update(t.organizations).set({ isDemo: false, expiresAt: null }).where(eq(t.organizations.id, a.workspace.id));
    a.workspace = { ...a.workspace, isDemo: false };
  });

  const choose = async (plan: "studio" | "agency") => {
    const change = await changePlan(a.owner, a.workspace, plan);
    if (change.outcome !== "redirect") throw new Error("Expected a redirect");
    return change.url;
  };
  const liveCount = async () => (await stripe.subscriptions.list({ limit: 100 })).data.filter((s) => s.metadata.org_id === a.owner.orgId).length;
  const open = async (url: string) => {
    const page = await browser.newPage();
    await page.route(`${process.env.APP_URL}/**`, (route) => route.fulfill({ body: "back in the app" })); // no app runs here
    await page.goto(url);
    return page;
  };
  /** Stripe draws the card form in a frame of its own. */
  const form = (page: Page) => page.frameLocator(`iframe[src*="elements-inner-habanero"]`).locator(":root:has(#payment-numberInput)");
  const fillCard = async (page: Page) => {
    await form(page).locator("#payment-numberInput").fill("4242424242424242");
    await form(page).locator("#payment-expiryInput").fill("1234");
    await form(page).locator("#payment-cvcInput").fill("123");
    await form(page).locator("#payment-nameInput").fill("Test Person");
    await form(page).locator("#payment-linkOptInInput").uncheck({ force: true });
  };
  const submit = (page: Page) => form(page).getByTestId("payment-form-submit-button").click();

  it("lets a customer with two open tabs pay once, and sends them to the portal after that", async () => {
    const first = await open(await choose("studio"));
    await fillCard(first);
    const second = await open(await choose("studio"));
    await fillCard(second);
    await submit(first);
    await submit(second);
    await second.waitForURL(/checkout=done/, { timeout: 60_000 });
    await first.waitForTimeout(3_000);
    expect(first.url()).not.toContain("checkout=done");
    expect(await liveCount()).toBe(1);
    expect(await choose("agency")).toContain("billing.stripe.com"); // no webhook has arrived here at all
  });

  it.each([0, 400, 1200])("never sells a second one when the old page is paid %i ms before a new attempt", async (delay) => {
    const old = await open(await choose("studio"));
    await fillCard(old);
    await submit(old);
    await old.waitForTimeout(delay);
    const next = await choose("agency").catch(() => null);
    if (next?.includes("checkout.stripe.com")) {
      const page = await open(next);
      await fillCard(page);
      await submit(page);
      await page.waitForURL(/checkout=done/, { timeout: 60_000 });
    }
    await old.waitForTimeout(5_000);
    console.log(`paid ${delay} ms before: ${next ? new URL(next).host : "refused"}`);
    expect(await liveCount()).toBe(1);
  });
});

describe("repair", () => {
  const subscribe = async (orgId: string, options: Partial<Stripe.SubscriptionCreateParams> = {}) => {
    const customer = await stripe.customers.create({ email: "owner@example.com", payment_method: "pm_card_visa", invoice_settings: { default_payment_method: "pm_card_visa" } });
    return stripe.subscriptions.create({ customer: customer.id, items: [{ price: config.prices.studio }], metadata: { org_id: orgId }, ...options });
  };
  const workspaces = async (count: number) => {
    const rows = Array.from({ length: count }, () => ({ id: randomUUID(), slug: `pays-${randomUUID()}`, name: "Pays" }));
    await ownerDb().insert(t.organizations).values(rows);
    return rows.map((row) => row.id);
  };
  const refundsOf = async (subscription: string) => {
    const refunds: Stripe.Refund[] = [];
    for (const invoice of (await stripe.invoices.list({ subscription, expand: ["data.payments"] })).data) {
      for (const { payment } of invoice.payments?.data ?? []) {
        refunds.push(...(await stripe.refunds.list({ payment_intent: String(payment.payment_intent) })).data);
      }
    }
    return refunds.map((r) => r.amount);
  };

  beforeEach(async () => {
    await ownerDb().delete(t.subscriptionRepairs);
  });

  it("cancels, voids and refunds, and refuses a second refund", async () => {
    const [paid = "", unpaid = ""] = await workspaces(2);
    const [keep, surplus] = [await subscribe(paid), await subscribe(paid)];
    const [keepToo, open] = [await subscribe(unpaid), await subscribe(unpaid, { payment_behavior: "default_incomplete" })];
    // Other runs may have left doubles of their own in this sandbox.
    const problemsHere = (report: RepairReport) => report.problems.filter((p) => [paid, unpaid].includes(p.orgId));
    expect(problemsHere(await previewRepairs(config))).toEqual([]);
    expect(problemsHere(await applyRepairs(config))).toEqual([]);

    const status = async (id: string) => (await stripe.subscriptions.retrieve(id)).status;
    const ends = await Promise.all([keep, surplus, keepToo, open].map((s) => status(s.id)));
    expect([ends[0], ends[1], ends[2]]).toEqual(["active", "canceled", "active"]);
    expect(["canceled", "incomplete_expired"]).toContain(ends[3]);
    expect((await stripe.invoices.list({ subscription: open.id })).data.map((i) => i.status)).toEqual(["void"]);
    expect(await refundsOf(surplus.id)).toEqual([4900]);
    expect(await refundsOf(keep.id)).toEqual([]);

    // As if the last run had died just before it could note that it was finished.
    await ownerDb().update(t.subscriptionRepairs).set({ finishedAt: null });
    expect((await applyRepairs(config)).settlements.map((s) => s.refunds)).toEqual([[], []]);
    expect(await refundsOf(surplus.id)).toEqual([4900]);
  });

  it("settles 20 customers although the process is killed on the way", async () => {
    const orgIds = await workspaces(20);
    const customers = await Promise.all(orgIds.map(async (orgId) => ({ orgId, first: await subscribe(orgId), second: await subscribe(orgId) })));
    const run = (killAfterMs: number | null) =>
      new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        let output = "";
        const child = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/repair-subscriptions.ts", "--apply"]);
        child.stdout.on("data", (chunk) => (output += String(chunk)));
        child.stderr.on("data", (chunk) => (output += String(chunk)));
        if (killAfterMs) setTimeout(() => child.kill("SIGKILL"), killAfterMs);
        child.once("error", reject).once("exit", (code) => resolve({ code, output }));
      });
    const unfinished = async () => (await ownerDb().select().from(t.subscriptionRepairs).where(inArray(t.subscriptionRepairs.orgId, orgIds))).filter((r) => !r.finishedAt).length;
    for (const ms of [12_000, 15_000]) {
      expect((await run(ms)).code).toBeNull();
      console.log(`killed after ${ms} ms, ${await unfinished()} of 20 still open`);
    }
    const last = await run(null);
    // Other runs may have left doubles of their own in this sandbox, so only these customers count.
    for (const line of last.output.split("\n").filter((l) => l.includes("NEEDS A PERSON"))) expect(orgIds).not.toContain(line.split(":")[0]);
    expect(await unfinished()).toBe(0);
    for (const { first, second } of customers) {
      expect((await stripe.subscriptions.retrieve(first.id)).status === "active" ? await refundsOf(second.id) : await refundsOf(first.id)).toEqual([4900]);
    }
    const live = new Map<string, number>();
    for await (const s of stripe.subscriptions.list({ limit: 100 })) live.set(s.metadata.org_id ?? "", (live.get(s.metadata.org_id ?? "") ?? 0) + 1);
    expect(orgIds.map((id) => live.get(id))).toEqual(orgIds.map(() => 1));
  });
});
