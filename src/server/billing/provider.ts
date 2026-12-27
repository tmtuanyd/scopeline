import { eq } from "drizzle-orm";
import { AppError } from "@/domain/errors";
import { addMonths, type PauseMonths } from "@/domain/pause";
import { PLANS, type PlanId } from "@/domain/plans";
import type { Tx } from "@/server/db/client";
import { subscriptions } from "@/server/db/schema";

export type BillingAccount = {
  orgId: string;
  slug: string;
  email: string;
  customerId: string | null;
  billingCustomers: string[];
  subscriptionId: string | null;
  saveCustomer: (customerId: string) => Promise<void>;
};

export type PlanChange =
  /** The provider confirmed the change on the spot. */
  | { outcome: "applied" }
  /** The visitor finishes on the provider's page. The plan changes when its webhook arrives, not before. */
  | { outcome: "redirect"; url: string };

/** The whole surface the app knows about billing. */
export interface BillingProvider {
  readonly kind: "demo" | "stripe";
  /** Called while holding the workspace's checkout lock, so two calls for one workspace never overlap. */
  changePlan(account: BillingAccount, plan: PlanId): Promise<PlanChange>;
  /** Both hold the same lock, write the result to the workspace's row, and do nothing if it is already so. */
  pause(tx: Tx, account: BillingAccount, months: PauseMonths): Promise<void>;
  resume(tx: Tx, account: BillingAccount): Promise<void>;
}

export const nothingToPause = () => new AppError("conflict", "There is no paid plan to pause.");

/** No card, no charge: the plan changes at once. The billing page labels it as a demo. */
export const demoBilling: BillingProvider = {
  kind: "demo",
  changePlan: async () => ({ outcome: "applied" }),
  async pause(tx, { orgId }, months) {
    const [row] = await tx.select({ plan: subscriptions.plan, pausedUntil: subscriptions.pausedUntil }).from(subscriptions).where(eq(subscriptions.orgId, orgId));
    if (!row || row.plan === PLANS.solo.id) throw nothingToPause();
    const now = new Date();
    if (row.pausedUntil && row.pausedUntil > now) return;
    await tx.update(subscriptions).set({ pausedUntil: addMonths(now, months) }).where(eq(subscriptions.orgId, orgId));
  },
  async resume(tx, { orgId }) {
    await tx.update(subscriptions).set({ pausedUntil: null }).where(eq(subscriptions.orgId, orgId));
  },
};
