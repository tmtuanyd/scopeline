import type { PlanId } from "@/domain/plans";

export type BillingAccount = {
  orgId: string;
  slug: string;
  email: string;
  customerId: string | null;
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
}

/** No card, no charge: the plan changes at once. The billing page labels it as a demo. */
export const demoBilling: BillingProvider = {
  kind: "demo",
  changePlan: async () => ({ outcome: "applied" }),
};
