import "server-only";
import { eq, sql } from "drizzle-orm";
import { AppError } from "@/domain/errors";
import { fitsPlan, PLANS, type Plan, type PlanId, type Usage } from "@/domain/plans";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { ownerDb, withActor, type Tx } from "@/server/db/client";
import { lockFor, tryLockFor } from "@/server/db/locks";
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
  // The app roles can read a subscription but not write one, so this runs as the owner.
  return ownerDb().transaction(async (tx) => {
    // The provider makes several requests while the lock is held. If the connection is lost anyway, the commit
    // fails and the visitor never receives the checkout address, so nobody can pay on it.
    await tx.execute(sql`select set_config('idle_in_transaction_session_timeout', '60s', true)`);
    if (!(await tryLockFor(tx, `checkout:${actor.orgId}`))) {
      throw new AppError("conflict", "This workspace's plan is already being changed. Try again in a moment.");
    }
    const ofWorkspace = eq(subscriptions.orgId, actor.orgId);
    const [account] = await tx
      .select({ email: user.email, customerId: subscriptions.stripeCustomerId, subscriptionId: subscriptions.stripeSubscriptionId })
      .from(subscriptions)
      .innerJoin(user, eq(user.id, actor.userId))
      .where(ofWorkspace);
    if (!account) throw new AppError("not_found", "This workspace has no billing record.");
    const saveCustomer = async (stripeCustomerId: string) => {
      await tx.update(subscriptions).set({ stripeCustomerId }).where(ofWorkspace);
    };
    const change = await provider.changePlan({ ...account, orgId: actor.orgId, slug: workspace.slug, saveCustomer }, planId);
    if (change.outcome === "applied") await applyPlan(tx, actor.orgId, planId, provider.kind);
    return change;
  });
}

async function applyPlan(tx: Tx, orgId: string, planId: PlanId, provider: BillingProvider["kind"]): Promise<void> {
  await lockFor(tx, `plan:${orgId}`);
  const plan = PLANS[planId];
  if (!fitsPlan(plan, await currentUsage(tx, orgId))) {
    throw new AppError("plan_limit", `The ${plan.name} plan allows ${plan.activeProjects} active projects and ${plan.seats} seats. Archive projects or remove people first.`);
  }
  await tx.update(subscriptions).set({ plan: planId, provider, status: "active", updatedAt: sql`now()` }).where(eq(subscriptions.orgId, orgId));
}
