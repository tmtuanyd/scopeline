"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { FormError } from "@/components/field";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { formatMoney } from "@/domain/money";
import type { Plan, PlanId } from "@/domain/plans";
import type { PlanChange } from "@/server/billing/provider";
import { changePlan } from "./actions";

export function PlanPicker({ slug, currentPlan, plans }: { slug: string; currentPlan: PlanId; plans: Plan[] }) {
  const toast = useToast();
  const [target, setTarget] = useState<PlanId | null>(null);
  const { run, isPending, error } = useAction<PlanChange>((change) => {
    if (change.outcome === "redirect") window.location.assign(change.url);
    else toast({ tone: "info", message: "Plan changed" });
  });
  return (
    <section aria-labelledby="plans" className="mt-8">
      <h2 id="plans" className="mb-3 text-xl">Plans</h2>
      <FormError message={error?.message ?? null} />
      <ul className="mt-3 overflow-hidden rounded-xl bg-surface ring-1 ring-line">
        {plans.map((plan) => {
          const isCurrent = plan.id === currentPlan;
          return (
            <li key={plan.id} className={`grid items-center gap-x-6 gap-y-2 border-b border-line px-4 py-4 last:border-b-0 sm:grid-cols-[8rem_1fr_auto] sm:px-5 ${isCurrent ? "bg-hover" : ""}`}>
              <div>
                <h3 className="text-lg">{plan.name}</h3>
                <p className="text-ink-2">{plan.priceMinor === 0 ? "Free" : `${formatMoney(plan.priceMinor, "USD")} a month`}</p>
              </div>
              <div>
                <p>{plan.summary}</p>
                <p className="text-sm text-ink-3">
                  {plan.activeProjects === null ? "Unlimited projects" : `${plan.activeProjects} active projects`}, {plan.seats === null ? "unlimited seats" : `${plan.seats} team seats`}, unlimited client contacts
                </p>
              </div>
              {isCurrent ? (
                <p className="font-medium sm:text-right">Your plan</p>
              ) : (
                <Button
                  aria-busy={isPending && target === plan.id}
                  disabled={isPending}
                  onClick={() => {
                    setTarget(plan.id);
                    run(() => changePlan(slug, { plan: plan.id }));
                  }}
                >
                  Switch to {plan.name}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
