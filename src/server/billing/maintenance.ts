import "server-only";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { ownerDb } from "@/server/db/client";
import { tryLockFor } from "@/server/db/locks";
import { memberships, organizations, subscriptions, user } from "@/server/db/schema";
import { env } from "@/server/env";
import { log } from "@/server/log";
import { recoverPause } from "./stripe";

type Message = { to: string; subject: string; text: string; key: string };
type Send = (message: Message) => Promise<void>;

function configuredMailer(): Send | undefined {
  const { RESEND_API_KEY: token, BILLING_EMAIL_FROM: from } = env();
  if (!token || !from) return;
  return async ({ key, ...message }) => {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ from, ...message }),
    });
    if (!response.ok) throw new Error(`Email provider returned ${response.status}`);
  };
}

export async function maintainBilling(send: Send | undefined = configuredMailer(), onlyOrg?: string) {
  const db = ownerDb();
  const scope = onlyOrg ? eq(subscriptions.orgId, onlyOrg) : undefined;
  const pending = await db.select({ orgId: subscriptions.orgId }).from(subscriptions).where(and(scope, isNotNull(subscriptions.pendingPauseId)));
  let recovered = 0, reminded = 0, failed = 0;
  for (const { orgId } of pending) {
    try {
      await recoverPause(orgId);
      recovered++;
    } catch {
      log.warn("pause recovery deferred", { orgId });
      failed++;
    }
  }
  if (!send) return { recovered, reminded, failed };
  const due = and(scope, eq(subscriptions.provider, "stripe"), isNull(subscriptions.pendingPauseId),
    sql`${subscriptions.pausedUntil} > now() and ${subscriptions.pausedUntil} <= now() + interval '48 hours'
        and ${subscriptions.reminderFor} is distinct from ${subscriptions.pausedUntil}`);
  const rows = await db.select({ orgId: subscriptions.orgId }).from(subscriptions).where(due);
  for (const { orgId } of rows) {
    try {
      const sent = await db.transaction(async (tx) => {
        if (!(await tryLockFor(tx, `checkout:${orgId}`))) return false;
        const owners = await tx.select({ id: user.id, email: user.email, slug: organizations.slug, until: subscriptions.pausedUntil })
          .from(subscriptions).innerJoin(organizations, eq(organizations.id, subscriptions.orgId))
          .innerJoin(memberships, eq(memberships.orgId, subscriptions.orgId)).innerJoin(user, eq(user.id, memberships.userId))
          .where(and(due, eq(subscriptions.orgId, orgId), eq(organizations.isDemo, false),
            eq(memberships.role, "owner"), isNull(memberships.deactivatedAt), eq(user.emailVerified, true)));
        const until = owners[0]?.until;
        if (!until) return false;
        for (const owner of owners) {
          await send({ to: owner.email, key: `pause-${orgId}-${owner.id}-${until.getTime()}`,
            subject: "Your Scopeline workspace reopens soon",
            text: `Editing resumes on ${until.toUTCString()}. Your remaining paid time starts then. Review billing at ${env().APP_URL}/w/${owner.slug}/billing` });
        }
        await tx.update(subscriptions).set({ reminderFor: until }).where(and(eq(subscriptions.orgId, orgId), eq(subscriptions.pausedUntil, until)));
        return true;
      });
      if (sent) reminded++;
    } catch {
      log.warn("pause reminder deferred", { orgId });
      failed++;
    }
  }
  return { recovered, reminded, failed };
}
