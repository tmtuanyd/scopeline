import "server-only";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { z } from "zod";
import { AppError } from "@/domain/errors";
import { PLANS, type PlanId } from "@/domain/plans";
import { ownerDb } from "@/server/db/client";
import { lockFor } from "@/server/db/locks";
import { organizations, subscriptions, webhookEvents } from "@/server/db/schema";
import { env, type StripeConfig } from "@/server/env";
import type { BillingProvider } from "./provider";

export function stripeClient(config: Pick<StripeConfig, "secretKey" | "apiBase">, options: { retries: number }): Stripe {
  const base = config.apiBase ? new URL(config.apiBase) : null;
  return new Stripe(config.secretKey, {
    timeout: 8_000,
    maxNetworkRetries: options.retries,
    ...(base && { protocol: "http" as const, host: base.hostname, port: base.port }),
  });
}

export function stripeBilling(config: StripeConfig): BillingProvider {
  const stripe = stripeClient(config, { retries: 2 });
  return {
    kind: "stripe",
    async changePlan(account, plan) {
      const returnUrl = `${env().APP_URL}/w/${account.slug}/billing`;
      try {
        if (account.customerId && account.subscriptionId) {
          // Existing subscribers change or cancel in Stripe's own portal, which handles proration.
          const portal = await stripe.billingPortal.sessions.create({ customer: account.customerId, return_url: returnUrl });
          return { outcome: "redirect", url: portal.url };
        }
        if (plan === "solo") return { outcome: "applied" };
        const checkout = await stripe.checkout.sessions.create({
          mode: "subscription",
          line_items: [{ price: config.prices[plan], quantity: 1 }],
          ...(account.customerId ? { customer: account.customerId } : { customer_email: account.email }),
          subscription_data: { metadata: { org_id: account.orgId } },
          success_url: `${returnUrl}?checkout=done`,
          cancel_url: returnUrl,
        });
        if (!checkout.url) throw new Error("Stripe returned a checkout session without a URL");
        return { outcome: "redirect", url: checkout.url };
      } catch (error) {
        throw new AppError("unavailable", "Stripe is not answering. Your plan has not changed. Try again in a minute.", {}, { cause: error });
      }
    },
  };
}

/** The part of a subscription the app stores. */
export type SubscriptionSnapshot = { id: string; customerId: string; orgId: string; status: string; priceId: string | null };
export type FetchSubscription = (id: string) => Promise<SubscriptionSnapshot | null>;

export function fetchSubscriptionFrom(config: StripeConfig): FetchSubscription {
  // No retry here: this runs inside a transaction, and Stripe redelivers the webhook if it fails.
  const stripe = stripeClient(config, { retries: 0 });
  return async (id) => {
    const subscription = await stripe.subscriptions.retrieve(id);
    const orgId = z.uuid().safeParse(subscription.metadata.org_id);
    if (!orgId.success) return null; // made in the dashboard, not by this app
    return {
      id: subscription.id,
      customerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id,
      orgId: orgId.data,
      status: subscription.status,
      priceId: subscription.items.data[0]?.price.id ?? null,
    };
  };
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
  const subscriptionId = subscriptionIn(event);
  if (!subscriptionId) return "ignored";
  return ownerDb().transaction(async (tx) => {
    const [recorded] = await tx.insert(webhookEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: webhookEvents.id });
    if (!recorded) return "duplicate";
    await lockFor(tx, `plan:${subscriptionId}`);
    const snapshot = await fetchSubscription(subscriptionId);
    if (!snapshot) return "ignored";
    const [org] = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, snapshot.orgId));
    if (!org) return "ignored";
    const isOver = snapshot.status === "canceled" || snapshot.status === "incomplete_expired";
    const values = {
      plan: planOf(config, snapshot), provider: "stripe" as const, status: snapshot.status, stripeCustomerId: snapshot.customerId,
      stripeSubscriptionId: isOver ? null : snapshot.id, updatedAt: new Date(),
    };
    await tx.insert(subscriptions).values({ orgId: org.id, ...values }).onConflictDoUpdate({ target: subscriptions.orgId, set: values });
    return "applied";
  });
}

function subscriptionIn(event: Stripe.Event): string | null {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return event.data.object.id;
    default:
      return null;
  }
}
