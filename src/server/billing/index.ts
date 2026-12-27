import "server-only";
import { eq, sql } from "drizzle-orm";
import { AppError } from "@/domain/errors";
import { fitsPlan, PLANS, type Plan, type PlanId, type Usage } from "@/domain/plans";
import type { PauseMonths } from "@/domain/pause";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { whileStripeAnswers, withActor, type Tx } from "@/server/db/client";
import { lockFor, tryLockFor } from "@/server/db/locks";
import { subscriptions, user } from "@/server/db/schema";
import { stripeConfig } from "@/server/env";
import { currentPlan, currentUsage } from "@/server/services/plan-limits";
import type { Workspace } from "@/server/session";
import { demoBilling, type BillingAccount, type BillingProvider, type PlanChange } from "./provider";
import { stripeBilling } from "./stripe";

/** Demo workspaces never reach Stripe, so visitors cannot fill a Stripe account with customers. */
export function billingFor(workspace: Pick<Workspace, "isDemo">): BillingProvider {
  const config = workspace.isDemo ? null : stripeConfig();
  return config ? stripeBilling(config) : demoBilling;
}

const billingIdentity = {
  provider: subscriptions.provider, customerId: subscriptions.stripeCustomerId,
  subscriptionId: subscriptions.stripeSubscriptionId, billingCustomers: subscriptions.billingCustomers,
};

function requiresStripe(account: Pick<BillingAccount, "customerId" | "subscriptionId" | "billingCustomers"> & { provider: BillingProvider["kind"] }) {
  return account.provider === "stripe" || !!account.subscriptionId || !!account.customerId || account.billingCustomers.length > 0;
}

export type BillingOverview = { requiresStripe: boolean; plan: Plan; usage: Usage; status: string; pausedUntil: Date | null; nextChargeAt: Date | null };

export async function getBilling(actor: StaffActor): Promise<BillingOverview> {
  authorize(actor, "billing:manage");
  return withActor(actor, async (tx) => {
    const [subscription] = await tx.select({ ...billingIdentity, status: subscriptions.status, pausedUntil: subscriptions.pausedUntil, nextChargeAt: subscriptions.nextChargeAt }).from(subscriptions).where(eq(subscriptions.orgId, actor.orgId));
    return {
      requiresStripe: subscription ? requiresStripe(subscription) : false,
      plan: await currentPlan(tx, actor.orgId), usage: await currentUsage(tx, actor.orgId), status: subscription?.status ?? "active",
      pausedUntil: ifAhead(subscription?.pausedUntil), nextChargeAt: ifAhead(subscription?.nextChargeAt),
    };
  });
}

const ifAhead = (date: Date | null | undefined) => (date && date > new Date() ? date : null);

export async function changePlan(actor: StaffActor, workspace: Workspace, planId: PlanId): Promise<PlanChange> {
  authorize(actor, "billing:manage");
  const provider = billingFor(workspace);
  return holdingCheckout(actor, workspace, async (tx, account) => {
    // Solo stays possible: whoever wants to leave must not have to come back first.
    if (ifAhead(account.pausedUntil) && planId !== "solo") throw new AppError("conflict", "This workspace is paused. Come back first, then change the plan.");
    const change = await provider.changePlan(account, planId);
    if (change.outcome === "applied") await applyPlan(tx, actor.orgId, planId, provider.kind);
    return change;
  });
}

export async function pausePlan(actor: StaffActor, workspace: Workspace, months: PauseMonths): Promise<void> {
  authorize(actor, "billing:manage");
  await holdingCheckout(actor, workspace, (tx, account) => billingFor(workspace).pause(tx, account, months));
}

export async function resumePlan(actor: StaffActor, workspace: Workspace): Promise<void> {
  authorize(actor, "billing:manage");
  await holdingCheckout(actor, workspace, (tx, account) => billingFor(workspace).resume(tx, account));
}

type LockedAccount = BillingAccount & { pausedUntil: Date | null };

/** One change of plan, pause or return at a time per workspace. A second one is refused at once. */
function holdingCheckout<T>(actor: StaffActor, workspace: Workspace, work: (tx: Tx, account: LockedAccount) => Promise<T>): Promise<T> {
  // The app roles can read a subscription but not write one, so this runs as the owner.
  return whileStripeAnswers("checkout", async (tx) => {
    // The provider makes several requests while the lock is held. If the connection is lost anyway, the commit
    // fails and the visitor never receives the checkout address, so nobody can pay on it.
    await tx.execute(sql`select set_config('idle_in_transaction_session_timeout', '60s', true)`);
    if (!(await tryLockFor(tx, `checkout:${actor.orgId}`))) {
      throw new AppError("conflict", "This workspace's plan is already being changed. Try again in a moment.");
    }
    const ofWorkspace = eq(subscriptions.orgId, actor.orgId);
    const [account] = await tx
      .select({ ...billingIdentity, email: user.email, pendingResume: subscriptions.pendingResumeSeconds, pausedUntil: subscriptions.pausedUntil })
      .from(subscriptions)
      .innerJoin(user, eq(user.id, actor.userId))
      .where(ofWorkspace);
    if (!account) throw new AppError("not_found", "This workspace has no billing record.");
    if (account.pendingResume) throw new AppError("unavailable", "Your previous return is still being verified. Reload billing before trying again.");
    if (requiresStripe(account) && (workspace.isDemo || !stripeConfig())) {
      throw new AppError("unavailable", "Stripe billing is unavailable. Your plan has not changed.");
    }
    const saveCustomer = async (stripeCustomerId: string) => {
      await tx.update(subscriptions).set({ stripeCustomerId }).where(ofWorkspace);
    };
    return work(tx, { ...account, orgId: actor.orgId, slug: workspace.slug, saveCustomer });
  });
}

async function applyPlan(tx: Tx, orgId: string, planId: PlanId, provider: BillingProvider["kind"]): Promise<void> {
  await lockFor(tx, `plan:${orgId}`);
  const plan = PLANS[planId];
  if (!fitsPlan(plan, await currentUsage(tx, orgId))) {
    throw new AppError("plan_limit", `The ${plan.name} plan allows ${plan.activeProjects} active projects and ${plan.seats} seats. Archive projects or remove people first.`);
  }
  await tx.update(subscriptions).set({ plan: planId, provider, status: "active", pausedUntil: null, nextChargeAt: null, updatedAt: sql`now()` }).where(eq(subscriptions.orgId, orgId));
}
