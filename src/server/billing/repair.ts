import "server-only";
import { eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type Stripe from "stripe";
import { ownerDb } from "@/server/db/client";
import { lockFor, tryLockFor } from "@/server/db/locks";
import { organizations, subscriptionRepairs, subscriptions } from "@/server/db/schema";
import { env, type StripeConfig } from "@/server/env";
import { byWorthKeeping, isLive, isPaidUp, planOf, saveSubscription, snapshotOf, stripeClient, type SubscriptionSnapshot } from "./stripe";

type Repair = typeof subscriptionRepairs.$inferSelect;
type Decision = { orgId: string; keep: SubscriptionSnapshot; surplus: SubscriptionSnapshot[] };
type Refund = { paymentIntent: string; amountMinor: number; currency: string };

export type Settlement = { orgId: string; kept: string; cancelled: string; refunds: Refund[] };
export type Problem = { orgId: string; reason: string };
export type RepairReport = { restored?: string[]; settlements: Settlement[]; problems: Problem[] };

/** What applyRepairs would do. Changes nothing. */
export async function previewRepairs(config: StripeConfig): Promise<RepairReport> {
  const stripe = stripeClient(config, { retries: 2 });
  const { decisions, problems, missing } = await decide(stripe, config);
  const restored = missing.map((s) => s.orgId);
  const started = await unfinishedRepairs();
  const isStarted = new Set(started.map((repair) => repair.subscriptionId));
  const fresh = decisions.flatMap(repairsOf).filter((repair) => !isStarted.has(repair.subscriptionId));
  const settlements = await collect([...started, ...fresh], problems, async (repair) => settlementOf(repair, await owed(stripe, repair)));
  return { settlements, problems, ...(restored.length && { restored }) };
}

/**
 * For each workspace with more than one subscription: keeps one, cancels the rest and returns what they cost.
 *
 * It can be stopped at any point and run again. The decision is stored before anything is cancelled, and every
 * step first looks at Stripe to see whether it has been done. A refund returns what is left of a payment, so a
 * second one finds nothing, even after Stripe has forgotten the idempotency key.
 */
export async function applyRepairs(config: StripeConfig): Promise<RepairReport> {
  const stripe = stripeClient(config, { retries: 2 });
  await closeCheckoutsWithoutCustomer(stripe);
  const { decisions, problems, missing } = await decide(stripe, config);
  const restored = await collect(missing, problems, (candidate) => restoreSingle(stripe, config, candidate));
  await collect(decisions, problems, (decision) => record(stripe, config, decision));
  // Read back from the table, so this run also finishes what an earlier one started.
  const settlements = await collect(await unfinishedRepairs(), problems, async (repair) => settlementOf(repair, await settle(stripe, config, repair)));
  return { settlements, problems, ...(restored.length && { restored }) };
}

/** One customer's problem must not hold up the others, so failures are gathered instead of thrown. */
async function collect<T extends { orgId: string }, R>(items: T[], problems: Problem[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (const item of items) {
    try {
      results.push(await work(item));
    } catch (error) {
      problems.push({ orgId: item.orgId, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}

async function decide(stripe: Stripe, config: StripeConfig): Promise<{ decisions: Decision[]; problems: Problem[]; missing: SubscriptionSnapshot[] }> {
  const decisions: Decision[] = [];
  const problems: Problem[] = [];
  const reviews = await ownerDb().select({ orgId: subscriptions.orgId, reason: subscriptions.resumeReview })
    .from(subscriptions).where(isNotNull(subscriptions.resumeReview));
  for (const { orgId, reason } of reviews) if (reason) problems.push({ orgId, reason });
  const groups = await liveByWorkspace(stripe);
  const doubled = [...groups].filter(([, group]) => group.length > 1);
  const existing = await ownerDb().select({ id: organizations.id }).from(organizations).where(inArray(organizations.id, doubled.map(([orgId]) => orgId)));
  const exists = new Set(existing.map((org) => org.id));
  for (const [orgId, group] of doubled) {
    const [keep, ...surplus] = group.toSorted(byWorthKeeping(config));
    if (!exists.has(orgId)) problems.push({ orgId, reason: `The workspace is gone, but ${group.length} subscriptions still charge its customer. Decide by hand whether to end them all.` });
    else if (keep && boughtCheaperLater(config, keep, surplus)) problems.push({ orgId, reason: "The customer may have bought the cheaper plan last, including purchases timestamped in the same second. Ask which one they want, then end and refund the other in Stripe." });
    else if (surplus.some((s) => s.status === "trialing")) problems.push({ orgId, reason: "The subscription to end still has paid days from a pause, which a refund by invoice would miss. Settle it by hand." });
    else if (keep && isPaidUp(keep.status)) decisions.push({ orgId, keep, surplus });
    else problems.push({ orgId, reason: "None of the subscriptions is paid up. Decide by hand which one to keep." });
  }
  const missing: SubscriptionSnapshot[] = [];
  const singles = [...groups].filter(([, group]) => group.length === 1).map(([orgId]) => orgId);
  if (singles.length) {
    const rows = await ownerDb().select().from(subscriptions).where(inArray(subscriptions.orgId, singles));
    for (const row of rows) {
      const candidate = groups.get(row.orgId)?.[0];
      if (candidate && row.provider === "stripe" && row.plan === "solo" && !row.stripeSubscriptionId &&
          !row.pendingPauseId && planOf(config, candidate) !== "solo") missing.push(candidate);
    }
  }
  return { decisions, problems, missing };
}

// Round 1 could drop to Solo on cancellation even though one paid subscription survived.
async function restoreSingle(stripe: Stripe, config: StripeConfig, candidate: SubscriptionSnapshot) {
  return ownerDb().transaction(async (tx) => {
    const { orgId } = candidate;
    if (!(await tryLockFor(tx, `checkout:${orgId}`))) throw new Error("Checkout in progress. Retry repair.");
    await lockFor(tx, `plan:${orgId}`);
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.orgId, orgId));
    const current = snapshotOf(await stripe.subscriptions.retrieve(candidate.id));
    if (!row || row.provider !== "stripe" || row.plan !== "solo" || row.stripeSubscriptionId || row.pendingPauseId ||
        current?.orgId !== orgId || planOf(config, current) === "solo") throw new Error("Subscription changed. Retry repair.");
    await saveSubscription(tx, config, current);
    return orgId;
  });
}

/** The same two purchases as an upgrade by accident, but in the order of someone who wants a smaller plan. */
function boughtCheaperLater(config: StripeConfig, keep: SubscriptionSnapshot, surplus: SubscriptionSnapshot[]): boolean {
  return surplus.some((s) => isPaidUp(s.status) && !s.isEnding && s.startedAt >= keep.startedAt && planOf(config, s) !== planOf(config, keep));
}

const unfinishedRepairs = (): Promise<Repair[]> => ownerDb().select().from(subscriptionRepairs).where(isNull(subscriptionRepairs.finishedAt));

const settlementOf = (repair: Repair, refunds: Refund[]): Settlement => ({ orgId: repair.orgId, kept: repair.keptSubscriptionId, cancelled: repair.subscriptionId, refunds });

/** Reads every subscription in the account. Search would be shorter, but its index can be a minute behind. */
async function liveByWorkspace(stripe: Stripe): Promise<Map<string, SubscriptionSnapshot[]>> {
  const groups = new Map<string, SubscriptionSnapshot[]>();
  for await (const subscription of stripe.subscriptions.list({ limit: 100 })) {
    const snapshot = snapshotOf(subscription);
    if (!snapshot || !isLive(snapshot.status)) continue;
    groups.set(snapshot.orgId, [...(groups.get(snapshot.orgId) ?? []), snapshot]);
  }
  return groups;
}

const repairsOf = ({ orgId, keep, surplus }: Decision): Repair[] =>
  surplus.map(({ id }) => ({ subscriptionId: id, orgId, keptSubscriptionId: keep.id, overlapFrom: new Date(keep.startedAt * 1000), createdAt: new Date(), finishedAt: null }));

/** Also points the workspace at the kept subscription, so the webhook of the cancellation does not end its plan. */
async function record(stripe: Stripe, config: StripeConfig, decision: Decision): Promise<void> {
  await ownerDb().transaction(async (tx) => {
    await lockFor(tx, `plan:${decision.orgId}`);
    // Read again under the lock: another run may have settled this workspace since, and the customer may have paused.
    const kept = snapshotOf(await stripe.subscriptions.retrieve(decision.keep.id));
    if (!kept || !isPaidUp(kept.status)) throw new Error(`${decision.keep.id} was to be kept but is ${kept?.status ?? "gone"} now. Nothing was cancelled.`);
    await saveSubscription(tx, config, kept);
    await tx.insert(subscriptionRepairs).values(repairsOf(decision)).onConflictDoNothing();
  });
}

async function settle(stripe: Stripe, config: StripeConfig, repair: Repair): Promise<Refund[]> {
  const surplus = await stripe.subscriptions.retrieve(repair.subscriptionId);
  if (isLive(surplus.status)) {
    // A stored decision can predate the pause checks or a change of plan.
    if (surplus.status === "trialing") throw new Error(`${surplus.id} still has paid days. Settle it by hand.`);
    // Days may have passed since the decision, and the customer may have cancelled the other one themselves.
    const kept = await stripe.subscriptions.retrieve(repair.keptSubscriptionId);
    if (!isPaidUp(kept.status)) {
      await ownerDb().delete(subscriptionRepairs).where(eq(subscriptionRepairs.subscriptionId, repair.subscriptionId));
      throw new Error(`${kept.id} was to be kept but is ${kept.status} now. Nothing was cancelled.`);
    }
    const keep = snapshotOf(kept);
    const drop = snapshotOf(surplus);
    if (keep?.orgId !== repair.orgId || drop?.orgId !== repair.orgId ||
        byWorthKeeping(config)(keep, drop) > 0 || boughtCheaperLater(config, keep, [drop])) {
      throw new Error(`The decision to cancel ${surplus.id} needs review. Nothing was cancelled.`);
    }
    await stripe.subscriptions.cancel(surplus.id, { prorate: false, invoice_now: false });
  }
  // Cancelled first, refunded second: a renewal in between would otherwise be charged after the last look.
  for await (const invoice of invoicesPaidTwice(stripe, repair)) {
    if (invoice.status === "open") await stripe.invoices.voidInvoice(invoice.id);
  }
  const refunds = await owed(stripe, repair);
  for (const { paymentIntent, amountMinor } of refunds) {
    const refund = await stripe.refunds.create(
      // No amount: Stripe returns what is left, and refuses if that is nothing.
      { payment_intent: paymentIntent, reason: "duplicate", metadata: { org_id: repair.orgId, kept_subscription: repair.keptSubscriptionId } },
      { idempotencyKey: `repair:${paymentIntent}:${amountMinor}` },
    );
    if (refund.status === "failed" || refund.status === "canceled") throw new Error(`The refund of ${paymentIntent} is ${refund.status}.`);
  }
  await ownerDb().update(subscriptionRepairs).set({ finishedAt: new Date() }).where(eq(subscriptionRepairs.subscriptionId, repair.subscriptionId));
  return refunds;
}

/** What has been paid for the same time twice and not yet returned. */
async function owed(stripe: Stripe, repair: Repair): Promise<Refund[]> {
  const refunds: Refund[] = [];
  for await (const invoice of invoicesPaidTwice(stripe, repair)) {
    for await (const { payment } of stripe.invoicePayments.list({ invoice: invoice.id, status: "paid", limit: 100 })) {
      if (typeof payment.payment_intent !== "string") throw new Error(`${invoice.id} was not paid through Stripe. Refund it by hand.`);
      const intent = await stripe.paymentIntents.retrieve(payment.payment_intent, { expand: ["latest_charge"] });
      const charge = intent.latest_charge;
      if (!charge || typeof charge === "string") throw new Error(`${intent.id} has no charge.`);
      // The bank may already have returned this money. A refund on top would pay it back twice.
      if (charge.disputed) throw new Error(`${intent.id} is disputed. Settle it by hand, then set finished_at in subscription_repairs.`);
      const amountMinor = charge.amount_captured - charge.amount_refunded;
      if (amountMinor > 0) refunds.push({ paymentIntent: intent.id, amountMinor, currency: intent.currency });
    }
  }
  return refunds;
}

/** Judged by the lines: the period on the invoice itself is the one before the period it charges for. */
async function* invoicesPaidTwice(stripe: Stripe, repair: Repair): AsyncGenerator<Stripe.Invoice & { id: string }> {
  for await (const invoice of stripe.invoices.list({ subscription: repair.subscriptionId, limit: 100 })) {
    if (!invoice.id) continue;
    const overlaps = (line: Stripe.InvoiceLineItem) => line.period.end * 1000 > repair.overlapFrom.getTime();
    if (invoice.lines.data.some(overlaps)) {
      yield { ...invoice, id: invoice.id };
    } else if (invoice.lines.has_more) {
      for await (const line of stripe.invoices.listLineItems(invoice.id, { limit: 100 })) {
        if (!overlaps(line)) continue;
        yield { ...invoice, id: invoice.id };
        break;
      }
    }
  }
}

/** Checkout pages from before every workspace had its own customer. They stay payable for a day after the fix is live. */
async function closeCheckoutsWithoutCustomer(stripe: Stripe): Promise<void> {
  for await (const session of stripe.checkout.sessions.list({ status: "open", limit: 100 })) {
    if (!session.customer && session.mode === "subscription" && session.success_url?.startsWith(`${env().APP_URL}/w/`)) {
      await stripe.checkout.sessions.expire(session.id);
    }
  }
}
