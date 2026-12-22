import "server-only";
import { and, count, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { AppError } from "@/domain/errors";
import { hasRoom, PLANS, type Plan, type Usage } from "@/domain/plans";
import type { Tx } from "@/server/db/client";
import { lockFor } from "@/server/db/locks";
import { invites, memberships, projects, subscriptions } from "@/server/db/schema";

export async function currentPlan(tx: Tx, orgId: string): Promise<Plan> {
  const [subscription] = await tx.select({ plan: subscriptions.plan }).from(subscriptions).where(eq(subscriptions.orgId, orgId));
  return PLANS[subscription?.plan ?? "solo"];
}

/** Pending invites hold a seat. Otherwise a workspace could invite past its limit and let everyone accept. */
export async function currentUsage(tx: Tx, orgId: string): Promise<Usage> {
  const [active] = await tx.select({ n: count() }).from(projects).where(and(eq(projects.orgId, orgId), isNull(projects.archivedAt)));
  const [members] = await tx.select({ n: count() }).from(memberships).where(and(eq(memberships.orgId, orgId), ne(memberships.role, "client"), isNull(memberships.deactivatedAt)));
  const [pending] = await tx
    .select({ n: count() })
    .from(invites)
    .where(and(eq(invites.orgId, orgId), ne(invites.role, "client"), isNull(invites.acceptedAt), gt(invites.expiresAt, sql`now()`)));
  return { activeProjects: active?.n ?? 0, seats: (members?.n ?? 0) + (pending?.n ?? 0) };
}

const REASON: Record<keyof Usage, (plan: Plan) => string> = {
  activeProjects: (plan) => `The ${plan.name} plan includes ${plan.activeProjects} active projects. Archive one or choose a larger plan.`,
  seats: (plan) => `The ${plan.name} plan includes ${plan.seats} team seats, counting open invites. Free a seat or choose a larger plan.`,
};

/**
 * Call in the transaction that adds the row. The lock is held until commit, so two requests cannot both
 * see the last free place.
 */
export async function reservePlanRoom(tx: Tx, orgId: string, resource: keyof Usage): Promise<void> {
  await lockFor(tx, `plan:${orgId}`);
  const plan = await currentPlan(tx, orgId);
  const usage = await currentUsage(tx, orgId);
  if (!hasRoom(plan, resource, usage[resource])) throw new AppError("plan_limit", REASON[resource](plan));
}
