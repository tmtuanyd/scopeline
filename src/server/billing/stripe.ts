import "server-only";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { z } from "zod";
import { AppError } from "@/domain/errors";
import { formatDay } from "@/domain/dates";
import { addMonths } from "@/domain/pause";
import { PLAN_IDS, PLANS, type PlanId } from "@/domain/plans";
import { ownerDb, whileStripeAnswers, type Tx } from "@/server/db/client";
import { lockFor, tryLockFor } from "@/server/db/locks";
import { organizations, subscriptions, webhookEvents } from "@/server/db/schema";
import { env, stripeConfig, type StripeConfig } from "@/server/env";
import { log } from "@/server/log";
import { nothingToPause, type BillingAccount, type BillingProvider } from "./provider";

export function stripeClient(config: Pick<StripeConfig, "secretKey" | "apiBase">, options: { retries: number }): Stripe {
  const base = config.apiBase ? new URL(config.apiBase) : null;
  return new Stripe(config.secretKey, {
    timeout: 8_000,
    maxNetworkRetries: options.retries,
    ...(base && { protocol: "http" as const, host: base.hostname, port: base.port }),
  });
}

export function stripeBilling(config: StripeConfig): BillingProvider {
  // Retries are safe: the SDK sends the same idempotency key again.
  const stripe = stripeClient(config, { retries: 1 });
  const fetchSubscription: FetchSubscription = async (id) => snapshotOf(await stripe.subscriptions.retrieve(id));
  return {
    kind: "stripe",
    async changePlan(account, plan) {
      const returnUrl = `${env().APP_URL}/w/${account.slug}/billing`;
      const openPortal = async (subscription: Pick<SubscriptionSnapshot, "customerId" | "status" | "periodEnd">) => {
        const onPaidDays = subscription.status === "trialing";
        if (onPaidDays && plan !== "solo") {
          throw new AppError("conflict", `You are using the days you paid for before your pause. You can change the plan after your next payment, on ${formatDay(at(subscription.periodEnd))}.`);
        }
        await protectPauses(stripe);
        // Existing subscribers change or cancel in Stripe's own portal, which handles proration.
        const portal = await stripe.billingPortal.sessions.create({
          customer: subscription.customerId, return_url: returnUrl,
          ...(onPaidDays && { configuration: await portalWithoutPlans(stripe) }),
        });
        return { outcome: "redirect" as const, url: portal.url };
      };
      return orUnavailable("Your plan has not changed.", async () => {
        const known = account.subscriptionId ? await fetchSubscription(account.subscriptionId) : null;
        if (known && isLive(known.status)) return openPortal(known);
        if (account.customerId || account.billingCustomers.length) {
          const { subscription } = await findOnly(account, "expire");
          if (subscription) return openPortal(subscription);
        }
        if (plan === "solo") return { outcome: "applied" };

        const customer = account.customerId ?? (await createCustomer(stripe, account));
        const checkout = await stripe.checkout.sessions.create({
          mode: "subscription", metadata: { org_id: account.orgId },
          line_items: [{ price: config.prices[plan], quantity: 1 }],
          customer,
          subscription_data: { metadata: { org_id: account.orgId } },
          success_url: `${returnUrl}?checkout=done`,
          cancel_url: returnUrl,
        });
        if (!checkout.url) throw new Error("Stripe returned a checkout session without a URL");
        return { outcome: "redirect", url: checkout.url };
      });
    },

    /**
     * Moves the next charge to the end of the pause plus the days that are already paid. Stripe calls such a stretch
     * without charges a trial. It ends by itself, so a pause that runs out needs no job on our side. The pause is
     * written to the subscription in the same request, which makes Stripe the one place that knows about it.
     */
    async pause(tx, account, months) {
      const until = addMonths(new Date(), months);
      const id = await orUnavailable("Reload this page to see whether your plan was paused.", async () => {
        // In this order for the same reason as above: a page that is paid during the pause would charge.
        const { subscription, customers } = await findOnly(account, "expire");
        if (!subscription) throw nothingToPause();
        if (isPaused(subscription)) return subscription.id;
        await assertMayPause(stripe, subscription, customers);
        await protectPauses(stripe);
        await markPending(account.orgId, subscription.id);
        const unused = subscription.periodEnd - secondsNow();
        await stripe.subscriptions.update(subscription.id, {
          trial_end: seconds(until) + unused, proration_behavior: "none", metadata: { [PAUSED_UNTIL]: seconds(until), [UNUSED_SECONDS]: unused, [PAID_PRICE]: subscription.priceId },
        });
        return subscription.id;
      });
      await syncSubscription(tx, config, fetchSubscription, account.orgId, id);
    },

    async resume(tx, account) {
      const id = await orUnavailable("Reload this page to see whether your plan is back.", async () => {
        const { subscription } = await findOnly(account, "keep");
        if (subscription && isPaused(subscription)) {
          await markPending(account.orgId, subscription.id, subscription.unusedSeconds);
          await stripe.subscriptions.update(subscription.id, {
            trial_end: secondsNow() + subscription.unusedSeconds, proration_behavior: "none", metadata: { [PAUSED_UNTIL]: "", [UNUSED_SECONDS]: "" },
          });
        }
        // A cancellation can reach Stripe before its webhook reaches us.
        const currentId = subscription?.id ?? account.subscriptionId;
        if (!currentId) throw nothingToPause();
        return currentId;
      });
      await syncSubscription(tx, config, fetchSubscription, account.orgId, id);
    },
  };

  /**
   * The live subscription, and every customer the workspace has had. Asks Stripe and not our own table: the list is
   * always up to date but knows one customer, and the search knows them all but can be a minute behind.
   */
  async function findOnly(account: BillingAccount, checkouts: "expire" | "keep") {
    const known = account.customerId ? [...account.billingCustomers, account.customerId] : account.billingCustomers;
    const seen = new Set(known);
    if (checkouts === "expire") for (const customer of seen) await closeOpenPages(stripe, customer, account);
    const customers = await workspaceCustomers(stripe, account.orgId, known);
    if (checkouts === "expire") for (const customer of customers) {
      if (!seen.has(customer)) await closeOpenPages(stripe, customer, account);
    }
    const live = await listLive(stripe, account.orgId, customers);
    if (live.length > 1) throw new AppError("conflict", "This workspace has two subscriptions. Contact us so we can resolve the duplicate payment.");
    return { subscription: live[0] ?? null, customers };
  }
}

async function orUnavailable<T>(consequence: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("unavailable", `Stripe is not answering. ${consequence} Try again in a minute.`, {}, { cause: error });
  }
}

const PAUSED_UNTIL = "paused_until";
const UNUSED_SECONDS = "unused_seconds";
const PAID_PRICE = "paid_price";
/** Close to a renewal the new month's invoice could appear between our look and our change. */
const RENEWAL_MARGIN_SECONDS = 3_600;
const UNPAID_INVOICES = ["open", "uncollectible", "draft"] as const;

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const secondsNow = () => seconds(new Date());
const at = (unixSeconds: number) => new Date(unixSeconds * 1000);
const isPaused = (subscription: SubscriptionSnapshot) => subscription.pausedUntil !== null && subscription.pausedUntil > secondsNow();

async function assertMayPause(stripe: Stripe, subscription: SubscriptionSnapshot, customers: string[]): Promise<void> {
  const refuse = (message: string) => new AppError("conflict", message);
  // Otherwise pausing every evening and returning every morning would halve the price.
  if (subscription.status === "trialing") throw refuse(`You can pause once per paid month. The next time is after your payment on ${formatDay(at(subscription.periodEnd))}.`);
  if (subscription.status !== "active") throw refuse("Your last payment failed. Pay the open invoice first, then you can pause.");
  if (subscription.isEnding) throw refuse("Your plan is already set to end. Undo that first if you would rather pause.");
  if (subscription.periodEnd - secondsNow() < RENEWAL_MARGIN_SECONDS) throw refuse("Your plan is renewing right now. Try again in two hours, and the new month is kept for you.");
  const owes = async (customer: string, status: (typeof UNPAID_INVOICES)[number]) => {
    for await (const invoice of stripe.invoices.list({ customer, status, limit: 100 })) if (invoice.amount_remaining > 0) return status;
    return null;
  };
  // Every customer and not only this subscription's: what is owed from an earlier one counts too.
  const owed = await Promise.all(customers.flatMap((customer) => UNPAID_INVOICES.map((status) => owes(customer, status))));
  if (owed.includes("open") || owed.includes("uncollectible")) throw refuse("You have an unpaid invoice. Pay it first, then you can pause.");
  if (owed.includes("draft")) throw refuse("Your latest payment is still being processed. Try again in two hours.");
  let unbilled = 0;
  for await (const item of stripe.invoiceItems.list({ customer: subscription.customerId, pending: true, limit: 100 })) unbilled += item.amount;
  // Pausing makes an invoice for nothing, and Stripe would add these to it: a charge on the day charges stop.
  if (unbilled > 0) throw refuse(`Your last change of plan has not been billed yet. You can pause after your payment on ${formatDay(at(subscription.periodEnd))}.`);
}

/**
 * Two of the portal's settings would get around a pause: Stripe's own pause button, which keeps no paid days, and a
 * change of plan that ends the trial and charges at once. The settings are corrected and not our session's, because
 * a portal opened in another tab before the pause uses them too.
 */
async function protectPauses(stripe: Stripe): Promise<void> {
  const [settings] = (await stripe.billingPortal.configurations.list({ is_default: true, limit: 1 })).data;
  if (!settings) return;
  const { subscription_pause: pause, subscription_update: update } = settings.features;
  const endsTrial = update.enabled && update.trial_update_behavior !== "continue_trial";
  if (!pause?.enabled && !endsTrial) return;
  await stripe.billingPortal.configurations.update(settings.id, {
    features: { ...(pause?.enabled && { subscription_pause: { enabled: false } }), ...(endsTrial && { subscription_update: { trial_update_behavior: "continue_trial" } }) },
  });
}

/** Card, invoices and cancelling. A higher plan during days paid for at the lower price would be free. */
async function portalWithoutPlans(stripe: Stripe): Promise<string> {
  const metadata = { purpose: "scopeline-paid-days" };
  for await (const settings of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (settings.metadata?.purpose === metadata.purpose) return settings.id;
  }
  const created = await stripe.billingPortal.configurations.create({
    metadata,
    features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, subscription_cancel: { enabled: true, mode: "at_period_end" } },
  });
  return created.id;
}

async function closeOpenPages(stripe: Stripe, customer: string, account: BillingAccount): Promise<void> {
  const legacyUrl = `${env().APP_URL}/w/${account.slug}/billing?checkout=done`;
  for await (const session of stripe.checkout.sessions.list({ customer, status: "open", limit: 100 })) {
    if (session.mode !== "subscription") continue;
    const orgId = session.metadata?.org_id;
    if (orgId ? orgId === account.orgId : session.success_url === legacyUrl) await closePage(stripe, session.id);
  }
}

/** Stripe refuses to close a page that is being paid or has just been paid. No new page may be made then. */
async function closePage(stripe: Stripe, sessionId: string): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(sessionId);
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) throw error;
    throw new AppError("conflict", "A payment for this workspace is being processed. Reload this page in a minute to see your plan.", {}, { cause: error });
  }
}

/** One customer per workspace, made before the first checkout. Without it, each checkout makes its own and they cannot be found together. */
async function createCustomer(stripe: Stripe, account: BillingAccount): Promise<string> {
  const customer = await stripe.customers.create({ email: account.email, metadata: { org_id: account.orgId } });
  await account.saveCustomer(customer.id);
  return customer.id;
}

/** The part of a subscription the app stores or decides by. */
export type SubscriptionSnapshot = {
  id: string;
  customerId: string;
  orgId: string;
  status: string;
  /** What the current days were paid at. The price on Stripe can already be another one, for the next payment. */
  priceId: string | null;
  /** Unix seconds */
  startedAt: number;
  /** Someone has already asked for it to stop at the end of the period. */
  isEnding: boolean;
  /** Unix seconds. The next charge, unless it is ending. */
  periodEnd: number;
  /** Unix seconds */
  pausedUntil: number | null;
  /** Paid for and not used when the pause began. */
  unusedSeconds: number;
};
export type FetchSubscription = (id: string) => Promise<SubscriptionSnapshot | null>;
export type FindLive = (orgId: string, known?: string[]) => Promise<SubscriptionSnapshot[]>;

const periodEndOf = (subscription: Stripe.Subscription) => subscription.items.data[0]?.current_period_end ?? subscription.start_date;

/** Null for a subscription made in the dashboard and not by this app. */
export function snapshotOf(subscription: Stripe.Subscription): SubscriptionSnapshot | null {
  const orgId = z.uuid().safeParse(subscription.metadata.org_id);
  if (!orgId.success) return null;
  // Without a trial Stripe is charging again, whatever the note says, and then the workspace must be usable.
  const pausedUntil = subscription.status === "trialing" ? Number(subscription.metadata[PAUSED_UNTIL]) || null : null;
  return {
    id: subscription.id,
    customerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id,
    orgId: orgId.data,
    status: subscription.status,
    // A portal opened before the pause can still change the price, and nothing is charged for that until the kept days are used.
    priceId: (subscription.status === "trialing" && subscription.metadata[PAID_PRICE]) || (subscription.items.data[0]?.price.id ?? null),
    startedAt: subscription.start_date,
    isEnding: subscription.cancel_at_period_end || subscription.cancel_at !== null,
    periodEnd: periodEndOf(subscription),
    pausedUntil,
    unusedSeconds: Number(subscription.metadata[UNUSED_SECONDS]) || 0,
  };
}

export function fetchSubscriptionFrom(config: StripeConfig): FetchSubscription {
  // No retry here: this runs inside a transaction, and Stripe redelivers the webhook if it fails.
  const stripe = stripeClient(config, { retries: 0 });
  return async (id) => snapshotOf(await stripe.subscriptions.retrieve(id));
}

/** Every live subscription that names the workspace, whichever customer it belongs to. */
export const findLiveFrom = (config: StripeConfig): FindLive => findLiveWith(stripeClient(config, { retries: 0 }));

function findLiveWith(stripe: Stripe): FindLive {
  return async (orgId, known = []) => listLive(stripe, orgId, await workspaceCustomers(stripe, orgId, known));
}

// Search discovers legacy customers. Never depend on the search index for current status.
async function workspaceCustomers(stripe: Stripe, orgId: string, known: string[]) {
  const customers = new Set(known);
  for await (const sub of stripe.subscriptions.search({ query: `metadata['org_id']:'${orgId}'`, limit: 100 })) {
    customers.add(typeof sub.customer === "string" ? sub.customer : sub.customer.id);
  }
  return [...customers];
}

async function listLive(stripe: Stripe, orgId: string, customers: string[]) {
  const live: SubscriptionSnapshot[] = [];
  for (const customer of customers) {
    for await (const sub of stripe.subscriptions.list({ customer, limit: 100 })) {
      const snapshot = snapshotOf(sub);
      if (snapshot?.orgId === orgId && isLive(snapshot.status)) live.push(snapshot);
    }
  }
  return live;
}

/** Throws unless the body was signed by Stripe with our secret within the last five minutes. */
export function verifyWebhook(config: Pick<StripeConfig, "secretKey" | "webhookSecret">, body: string, signature: string): Stripe.Event {
  try {
    return new Stripe(config.secretKey).webhooks.constructEvent(body, signature, config.webhookSecret);
  } catch (error) {
    throw new AppError("invalid", "The webhook signature is not valid.", {}, { cause: error });
  }
}

const PAID_STATUSES = new Set(["active", "trialing", "past_due"]);

/** Can still charge the customer, now or after they fix their card. */
export const isLive = (status: string): boolean => status !== "canceled" && status !== "incomplete_expired";

/** Nothing is owed on it. The app starts no free trials: one that is "trialing" is paused or on days paid for earlier. */
export const isPaidUp = (status: string): boolean => status === "active" || status === "trialing";

/**
 * Sorts the subscription to keep first: one that is paid, that nobody asked to end, on the higher plan, and then
 * the older one. The higher plan, so that a workspace never loses something it is paying for.
 */
export function byWorthKeeping(config: Pick<StripeConfig, "prices">) {
  const rank = (s: SubscriptionSnapshot) => [Number(isLive(s.status)), Number(isPaidUp(s.status)), Number(PAID_STATUSES.has(s.status)), Number(!s.isEnding), PLAN_IDS.indexOf(planOf(config, s)), -s.startedAt];
  return (x: SubscriptionSnapshot, y: SubscriptionSnapshot): number => {
    const [ofX, ofY] = [rank(x), rank(y)];
    const differs = ofX.findIndex((value, i) => value !== ofY[i]);
    return differs === -1 ? x.id.localeCompare(y.id) : (ofY[differs] ?? 0) - (ofX[differs] ?? 0);
  };
}

export function planOf(config: Pick<StripeConfig, "prices">, snapshot: SubscriptionSnapshot): PlanId {
  if (!PAID_STATUSES.has(snapshot.status)) return PLANS.solo.id;
  if (snapshot.priceId === config.prices.agency) return PLANS.agency.id;
  return snapshot.priceId === config.prices.studio ? PLANS.studio.id : PLANS.solo.id;
}

export type WebhookOutcome = "applied" | "duplicate" | "ignored";

/**
 * Stripe delivers events at least once and in any order. Recording the event id in the same transaction as
 * its effect makes a repeat harmless. The event is only used as a signal: the state is read from Stripe
 * while holding the workspace's lock, so an old event cannot overwrite a newer state.
 */
export async function applyStripeEvent(event: Stripe.Event, config: Pick<StripeConfig, "prices">, fetchSubscription: FetchSubscription, findLive: FindLive = async () => []): Promise<WebhookOutcome> {
  const signal = subscriptionIn(event);
  if (!signal) return "ignored";
  return whileStripeAnswers("webhook", async (tx) => {
    const [recorded] = await tx.insert(webhookEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: webhookEvents.id });
    if (!recorded) return "duplicate";
    await lockFor(tx, `plan:${signal.orgId}`);
    const [org] = await tx
      .select({ id: organizations.id, currentId: subscriptions.stripeSubscriptionId, pending: subscriptions.pendingPauseId, resume: subscriptions.pendingResumeSeconds, customer: subscriptions.stripeCustomerId, customers: subscriptions.billingCustomers })
      .from(organizations)
      .leftJoin(subscriptions, eq(subscriptions.orgId, organizations.id))
      .where(eq(organizations.id, signal.orgId));
    if (!org) return "ignored";
    const changed = await fetchSubscription(signal.id);
    if (changed?.orgId !== org.id) return "ignored";
    // The end of one subscription must not switch off a workspace that still pays for another.
    const current = org.currentId && org.currentId !== changed.id ? await fetchSubscription(org.currentId) : null;
    const known = current ? [changed, current] : [changed];
    // The one we followed has ended. Another may still charge this customer, and we have to follow that one now.
    const customers = [...new Set([...(org.customers ?? []), ...(org.customer ? [org.customer] : []), ...known.map((s) => s.customerId)])];
    const candidates = known.some((s) => isLive(s.status)) ? known : [...known, ...(await findLive(org.id, customers))];
    if (candidates.filter((s) => isLive(s.status)).length > 1) {
      log.error("workspace has two live subscriptions, run billing:repair", { orgId: org.id, subscriptionIds: candidates.map((s) => s.id) });
    }
    const [kept = changed] = candidates.toSorted(byWorthKeeping(config));
    // A late deletion for an old customer must not move the next checkout to that customer.
    await saveSubscription(tx, config, !isLive(kept.status) && org.customer ? { ...kept, customerId: org.customer } : kept);
    const recovered = org.resume === null && org.pending === changed.id && await tryLockFor(tx, `checkout:${org.id}`);
    await tx.update(subscriptions).set({ billingCustomers: customers, ...(recovered && { pendingPauseId: null }) }).where(eq(subscriptions.orgId, org.id));
    return "applied";
  });
}

// Commit independently of checkout so a lost Stripe response cannot leave writes enabled.
async function markPending(orgId: string, id: string, pendingResumeSeconds: number | null = null) {
  await ownerDb().transaction(async (tx) => {
    await lockFor(tx, `pause:${orgId}`);
    await tx.update(subscriptions).set({ pendingPauseId: id, pendingResumeSeconds }).where(eq(subscriptions.orgId, orgId));
  });
}

// A request after a crash can recover without waiting for the webhook. Never race an in-flight checkout.
export async function recoverPause(orgId: string): Promise<Date | null> {
  const config = stripeConfig();
  if (!config) throw new AppError("unavailable", "Billing is unavailable.");
  return whileStripeAnswers("recovery", async (tx) => {
    if (!(await tryLockFor(tx, `checkout:${orgId}`))) throw new AppError("conflict", "Billing is being updated.");
    const where = eq(subscriptions.orgId, orgId);
    await lockFor(tx, `plan:${orgId}`);
    const [row] = await tx.select().from(subscriptions).where(where);
    if (row?.pendingPauseId) {
      const fetch = fetchSubscriptionFrom(config);
      const id = row.stripeSubscriptionId ?? row.pendingPauseId;
      if (row.pendingResumeSeconds && id !== row.pendingPauseId) {
        const reason = `${row.pendingPauseId} was replaced by ${id} during recovery. Check the original ${row.pendingResumeSeconds} unused seconds before adjusting either subscription.`;
        await tx.update(subscriptions).set({ resumeReview: reason }).where(where);
      } else if (row.pendingResumeSeconds) {
        const current = await fetch(id);
        // A lost return response can consume paid seconds while the workspace is locked.
        // Restore the remaining duration once, only while the same trial is still running.
        const target = secondsNow() + row.pendingResumeSeconds;
        if (current?.orgId !== orgId) throw new AppError("unavailable", "Unable to verify the return.");
        if (current.status !== "trialing" || current.periodEnd <= secondsNow()) {
          // Do not rewrite a cycle Stripe has already invoiced. Restore access and retain the evidence.
          const reason = `${id} changed billing periods during recovery. Check invoices and restore the ${row.pendingResumeSeconds} unused seconds from the return.`;
          await tx.update(subscriptions).set({ resumeReview: reason }).where(where);
          log.warn("return needs an invoice review", { orgId, id });
        } else if (current.pausedUntil === null && target > current.periodEnd) {
          await stripeClient(config, { retries: 0 }).subscriptions.update(id, { trial_end: target, proration_behavior: "none" });
        }
      }
      await refreshPause(tx, config, fetch, orgId, id);
    }
    const [fresh] = await tx.select().from(subscriptions).where(where);
    return fresh?.pausedUntil && fresh.pausedUntil > new Date() ? fresh.pausedUntil : null;
  });
}

/** Reads while holding the lock the webhooks take, so that whichever is last has also seen the latest state. */
async function syncSubscription(tx: Tx, config: Pick<StripeConfig, "prices">, fetchSubscription: FetchSubscription, orgId: string, id: string): Promise<void> {
  await lockFor(tx, `plan:${orgId}`);
  await refreshPause(tx, config, fetchSubscription, orgId, id);
}

async function refreshPause(tx: Tx, config: Pick<StripeConfig, "prices">, fetchSubscription: FetchSubscription, orgId: string, id: string): Promise<void> {
  const snapshot = await fetchSubscription(id);
  if (snapshot?.orgId !== orgId) throw new AppError("unavailable", "Could not verify the workspace subscription.");
  await saveSubscription(tx, config, snapshot);
  await tx.update(subscriptions).set({ pendingPauseId: null, pendingResumeSeconds: null }).where(eq(subscriptions.orgId, orgId));
}

export async function saveSubscription(tx: Tx, config: Pick<StripeConfig, "prices">, snapshot: SubscriptionSnapshot): Promise<void> {
  const values = {
    plan: planOf(config, snapshot), provider: "stripe" as const, status: snapshot.status, stripeCustomerId: snapshot.customerId,
    stripeSubscriptionId: isLive(snapshot.status) ? snapshot.id : null,
    pausedUntil: snapshot.pausedUntil === null ? null : at(snapshot.pausedUntil),
    nextChargeAt: isLive(snapshot.status) && !snapshot.isEnding ? at(snapshot.periodEnd) : null,
    updatedAt: new Date(),
  };
  await tx.insert(subscriptions).values({ orgId: snapshot.orgId, ...values }).onConflictDoUpdate({ target: subscriptions.orgId, set: values });
}

function subscriptionIn(event: Stripe.Event): { id: string; orgId: string } | null {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const { id, metadata } = event.data.object;
      const orgId = z.uuid().safeParse(metadata.org_id);
      return orgId.success ? { id, orgId: orgId.data } : null;
    }
    default:
      return null;
  }
}
