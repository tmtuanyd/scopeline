import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeStripe } from "../fake-stripe";
import { changePlan } from "@/server/billing";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { createTenant, type Tenant } from "./helpers";

const stripe = new FakeStripe();
let a: Tenant;

beforeAll(async () => {
  Object.assign(process.env, {
    STRIPE_API_BASE: await stripe.listen(), STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x",
    STRIPE_PRICE_STUDIO: "price_studio", STRIPE_PRICE_AGENCY: "price_agency",
  });
});
afterAll(() => stripe.close());

beforeEach(async () => {
  stripe.delayMs = 0;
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

/** Each of these states what should be true. `it.fails` means it is not true yet: the bug is there. */
describe("a workspace that is on its way to paying", () => {
  it.fails("cannot pay in two tabs that were both open at checkout", async () => {
    const [first, second] = [await choose("studio"), await choose("studio")];
    for (const url of [first, second]) {
      try {
        stripe.pay(url);
      } catch {
        // The page has been closed, which is the point.
      }
    }
    expect(live()).toHaveLength(1);
  });

  it.fails("cannot start again after paying, before the webhook has arrived", async () => {
    stripe.pay(await choose("studio"));
    const again = await choose("agency");
    if (again.includes("checkout")) stripe.pay(again);
    expect(live()).toHaveLength(1);
  });
});
