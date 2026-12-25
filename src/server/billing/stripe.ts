import "server-only";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { z } from "zod";
import { AppError } from "@/domain/errors";
import { PLAN_IDS, PLANS, type PlanId } from "@/domain/plans";
import { ownerDb, type Tx } from "@/server/db/client";
import { lockFor } from "@/server/db/locks";
import { organizations, subscriptions, webhookEvents } from "@/server/db/schema";
import { env, type StripeConfig } from "@/server/env";
import { log } from "@/server/log";
import type { BillingAccount, BillingProvider } from "./provider";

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
  return {
    kind: "stripe",
    async changePlan(account, plan) {
      const returnUrl = `${env().APP_URL}/w/${account.slug}/billing`;
      const openPortal = async (customer: string) => {
        // Existing subscribers change or cancel in Stripe's own portal, which handles proration.
        const portal = await stripe.billingPortal.sessions.create({ customer, return_url: returnUrl });
        return { outcome: "redirect" as const, url: portal.url };
      };
      try {
        if (account.customerId && account.subscriptionId) return await openPortal(account.customerId);
        if (!account.customerId && plan === "solo") return { outcome: "applied" };
        const customer = account.customerId ?? (await createCustomer(stripe, account));

        // A checkout page stays payable for a day. Close the open ones first, then look for a subscription: in the
        // other order, a payment between the two steps would go unseen.
        for await (const session of stripe.checkout.sessions.list({ customer, status: "open", limit: 100 })) {
          await closePage(stripe, session.id);
        }
        // Ask Stripe, not our own table, which only knows about a payment once its webhook has arrived.
        for await (const subscription of stripe.subscriptions.list({ customer, limit: 100 })) {
          if (isLive(subscription.status)) return await openPortal(customer);
        }
        if (plan === "solo") return { outcome: "applied" };

        const checkout = await stripe.checkout.sessions.create({
          mode: "subscription",
          line_items: [{ price: config.prices[plan], quantity: 1 }],
          customer,
          subscription_data: { metadata: { org_id: account.orgId } },
          success_url: `${returnUrl}?checkout=done`,
          cancel_url: returnUrl,
        });
        if (!checkout.url) throw new Error("Stripe returned a checkout session without a URL");
        return { outcome: "redirect", url: checkout.url };
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError("unavailable", "Stripe is not answering. Your plan has not changed. Try again in a minute.", {}, { cause: error });
      }
    },
  };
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
  priceId: string | null;
  /** Unix seconds */
  startedAt: number;
  /** Someone has already asked for it to stop at the end of the period. */
  isEnding: boolean;
};
export type FetchSubscription = (id: string) => Promise<SubscriptionSnapshot | null>;

/** Null for a subscription made in the dashboard and not by this app. */
export function snapshotOf(subscription: Stripe.Subscription): SubscriptionSnapshot | null {
  const orgId = z.uuid().safeParse(subscription.metadata.org_id);
  if (!orgId.success) return null;
  return {
    id: subscription.id,
    customerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id,
    orgId: orgId.data,
    status: subscription.status,
    priceId: subscription.items.data[0]?.price.id ?? null,
    startedAt: subscription.start_date,
    isEnding: subscription.cancel_at_period_end || subscription.cancel_at !== null,
  };
}

export function fetchSubscriptionFrom(config: StripeConfig): FetchSubscription {
  // No retry here: this runs inside a transaction, and Stripe redelivers the webhook if it fails.
  const stripe = stripeClient(config, { retries: 0 });
  return async (id) => snapshotOf(await stripe.subscriptions.retrieve(id));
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

/**
 * Sorts the subscription to keep first: one that is paid, that nobody asked to end, on the higher plan, and then
 * the older one. The higher plan, so that a workspace never loses something it is paying for.
 */
export function byWorthKeeping(config: Pick<StripeConfig, "prices">) {
  const rank = (s: SubscriptionSnapshot) => [Number(isLive(s.status)), Number(s.status === "active"), Number(PAID_STATUSES.has(s.status)), Number(!s.isEnding), PLAN_IDS.indexOf(planOf(config, s)), -s.startedAt];
  return (x: SubscriptionSnapshot, y: SubscriptionSnapshot): number => {
    const [ofX, ofY] = [rank(x), rank(y)];
    const differs = ofX.findIndex((value, i) => value !== ofY[i]);
    return differs === -1 ? x.id.localeCompare(y.id) : (ofY[differs] ?? 0) - (ofX[differs] ?? 0);
  };
}

function planOf(config: Pick<StripeConfig, "prices">, snapshot: SubscriptionSnapshot): PlanId {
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
export async function applyStripeEvent(event: Stripe.Event, config: Pick<StripeConfig, "prices">, fetchSubscription: FetchSubscription): Promise<WebhookOutcome> {
  const signal = subscriptionIn(event);
  if (!signal) return "ignored";
  return ownerDb().transaction(async (tx) => {
    const [recorded] = await tx.insert(webhookEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: webhookEvents.id });
    if (!recorded) return "duplicate";
    await lockFor(tx, `plan:${signal.orgId}`);
    const [org] = await tx
      .select({ id: organizations.id, currentId: subscriptions.stripeSubscriptionId })
      .from(organizations)
      .leftJoin(subscriptions, eq(subscriptions.orgId, organizations.id))
      .where(eq(organizations.id, signal.orgId));
    if (!org) return "ignored";
    const changed = await fetchSubscription(signal.id);
    if (changed?.orgId !== org.id) return "ignored";
    // The end of one subscription must not switch off a workspace that still pays for another.
    const current = org.currentId && org.currentId !== changed.id ? await fetchSubscription(org.currentId) : null;
    const candidates = current ? [changed, current] : [changed];
    if (candidates.filter((s) => isLive(s.status)).length > 1) {
      log.error("workspace has two live subscriptions, run billing:repair", { orgId: org.id, subscriptionIds: candidates.map((s) => s.id) });
    }
    const [kept = changed] = candidates.toSorted(byWorthKeeping(config));
    await saveSubscription(tx, config, kept);
    return "applied";
  });
}

export async function saveSubscription(tx: Tx, config: Pick<StripeConfig, "prices">, snapshot: SubscriptionSnapshot): Promise<void> {
  const values = {
    plan: planOf(config, snapshot), provider: "stripe" as const, status: snapshot.status, stripeCustomerId: snapshot.customerId,
    stripeSubscriptionId: isLive(snapshot.status) ? snapshot.id : null, updatedAt: new Date(),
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
