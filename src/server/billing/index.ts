import "server-only";
import { eq, sql } from "drizzle-orm";
import { AppError } from "@/domain/errors";
import { fitsPlan, PLANS, type Plan, type PlanId, type Usage } from "@/domain/plans";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { ownerDb, withActor } from "@/server/db/client";
import { lockFor } from "@/server/db/locks";
import { subscriptions, user } from "@/server/db/schema";
import { stripeConfig } from "@/server/env";
import { currentPlan, currentUsage } from "@/server/services/plan-limits";
import type { Workspace } from "@/server/session";
import { demoBilling, type BillingProvider, type PlanChange } from "./provider";
import { stripeBilling } from "./stripe";

/** Demo workspaces never reach Stripe, so visitors cannot fill a Stripe account with customers. */
export function billingFor(workspace: Pick<Workspace, "isDemo">): BillingProvider {
  const config = workspace.isDemo ? null : stripeConfig();
  return config ? stripeBilling(config) : demoBilling;
}

export type BillingOverview = { plan: Plan; usage: Usage; status: string };

export async function getBilling(actor: StaffActor): Promise<BillingOverview> {
  authorize(actor, "billing:manage");
  return withActor(actor, async (tx) => {
    const [subscription] = await tx.select({ status: subscriptions.status }).from(subscriptions).where(eq(subscriptions.orgId, actor.orgId));
    return { plan: await currentPlan(tx, actor.orgId), usage: await currentUsage(tx, actor.orgId), status: subscription?.status ?? "active" };
  });
}

export async function changePlan(actor: StaffActor, workspace: Workspace, planId: PlanId): Promise<PlanChange> {
  authorize(actor, "billing:manage");
  const provider = billingFor(workspace);
  const [account] = await ownerDb()
    .select({ email: user.email, customerId: subscriptions.stripeCustomerId, subscriptionId: subscriptions.stripeSubscriptionId })
    .from(subscriptions)
    .innerJoin(user, eq(user.id, actor.userId))
    .where(eq(subscriptions.orgId, actor.orgId));
  if (!account) throw new AppError("not_found", "This workspace has no billing record.");
  const change = await provider.changePlan({ ...account, orgId: actor.orgId, slug: workspace.slug }, planId);
  if (change.outcome === "applied") await applyPlan(actor.orgId, planId, provider.kind);
  return change;
}

/** The app roles can read a subscription but not write one, so this runs as the owner. */
async function applyPlan(orgId: string, planId: PlanId, provider: BillingProvider["kind"]): Promise<void> {
  await ownerDb().transaction(async (tx) => {
    await lockFor(tx, `plan:${orgId}`);
    const plan = PLANS[planId];
    if (!fitsPlan(plan, await currentUsage(tx, orgId))) {
      throw new AppError("plan_limit", `The ${plan.name} plan allows ${plan.activeProjects} active projects and ${plan.seats} seats. Archive projects or remove people first.`);
    }
    await tx.update(subscriptions).set({ plan: planId, provider, status: "active", updatedAt: sql`now()` }).where(eq(subscriptions.orgId, orgId));
  });
}
