import type { Metadata } from "next";
import { can } from "@/domain/permissions";
import { formatDay } from "@/domain/dates";
import { PLAN_IDS, PLANS } from "@/domain/plans";
import { PausedPlan, PausePlan } from "@/features/billing/pause-plan";
import { PlanPicker } from "@/features/billing/plan-picker";
import { billingFor, getBilling } from "@/server/billing";
import { requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Billing" };

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ checkout?: string }> };

export default async function BillingPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { checkout } = await searchParams;
  const { actor, workspace } = await requireStaffPage(slug);
  if (!can(actor.role, "billing:manage")) {
    return <p className="text-ink-2">Only an owner of this workspace can see billing.</p>;
  }
  const { plan, usage, status, pausedUntil, nextChargeAt, requiresStripe } = await getBilling(actor);
  const isDemoBilling = billingFor(workspace).kind === "demo";
  const unavailable = requiresStripe && isDemoBilling;
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl">Billing</h1>
      <p className="mt-3 rounded-lg bg-mark-soft px-3.5 py-2.5 text-mark-text">
        {unavailable
          ? "Stripe is unavailable. Your existing billing schedule still applies. Plan changes are disabled until the connection is restored."
          : isDemoBilling
          ? "Demo billing. Changing the plan is free and instant, no card is asked for and nobody is charged. The limits are real."
          : "Stripe test mode. Pay with the card 4242 4242 4242 4242, any future date and any code. No money moves."}
      </p>
      {checkout === "done" && <p role="status" className="mt-3 text-ink-2">Thank you. Your new plan appears here as soon as Stripe confirms the payment, usually within seconds. Reload the page to check.</p>}
      {status === "past_due" && <p role="alert" className="mt-3 text-over-text">Your last payment failed. Update your card to keep this plan.</p>}
      <div className="mt-6 grid max-w-md gap-3">
        <Meter label="Active projects" used={usage.activeProjects} limit={plan.activeProjects} />
        <Meter label="Team seats, with open invites" used={usage.seats} limit={plan.seats} />
      </div>
      {unavailable ? (
        <p role="alert" className="mt-4">{plan.name}{pausedUntil ? ` is paused until ${formatDay(pausedUntil)}` : " is your current plan"}.</p>
      ) : pausedUntil ? (
        <PausedPlan slug={slug} planName={plan.name} until={pausedUntil} nextChargeAt={nextChargeAt} isDemo={isDemoBilling} />
      ) : (
        <>
          {nextChargeAt && <p className="mt-4 text-ink-2">Your next payment is on {formatDay(nextChargeAt)}.</p>}
          <PlanPicker slug={slug} currentPlan={plan.id} plans={PLAN_IDS.map((id) => PLANS[id])} />
          {plan.id !== "solo" && <PausePlan slug={slug} />}
        </>
      )}
    </div>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  return (
    <div>
      <p className="flex justify-between">
        <span className="text-ink-2">{label}</span>
        <span className="font-medium">{limit === null ? `${used}, no limit` : `${used} of ${limit}`}</span>
      </p>
      {limit !== null && (
        <div className="mt-1 h-2 overflow-hidden rounded-[3px] bg-logged-soft" aria-hidden="true">
          <div className={`h-full ${used >= limit ? "bg-ink" : "bg-logged"}`} style={{ width: `${Math.min((used / limit) * 100, 100)}%` }} />
        </div>
      )}
    </div>
  );
}
