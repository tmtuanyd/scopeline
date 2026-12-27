import { AppError, ERROR_STATUS } from "@/domain/errors";
import { applyStripeEvent, fetchSubscriptionFrom, findLiveFrom, verifyWebhook } from "@/server/billing/stripe";
import { stripeConfig } from "@/server/env";
import { log } from "@/server/log";

export async function POST(request: Request): Promise<Response> {
  const requestId = request.headers.get("x-request-id") ?? "none";
  const config = stripeConfig();
  if (!config) return Response.json({ error: "Stripe is not configured" }, { status: 404 });
  try {
    // The signature covers the exact bytes, so the body is read as text and never re-serialised.
    const event = verifyWebhook(config, await request.text(), request.headers.get("stripe-signature") ?? "");
    const outcome = await applyStripeEvent(event, config, fetchSubscriptionFrom(config), findLiveFrom(config));
    log.info("stripe webhook", { requestId, eventId: event.id, type: event.type, outcome });
    return Response.json({ outcome });
  } catch (error) {
    const status = error instanceof AppError ? ERROR_STATUS[error.code] : 500;
    log.error("stripe webhook failed", { requestId, error });
    // Anything but a 2xx makes Stripe send the event again later.
    return Response.json({ error: "Not processed" }, { status });
  }
}
