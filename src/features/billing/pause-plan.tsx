"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, SelectField } from "@/components/field";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { formatDay } from "@/domain/dates";
import { PAUSE_MONTHS, type PauseMonths } from "@/domain/pause";
import type { PlanChange } from "@/server/billing/provider";
import { changePlan, pausePlan, resumePlan } from "./actions";

export function PausePlan({ slug }: { slug: string }) {
  const toast = useToast();
  const [months, setMonths] = useState<PauseMonths>(1);
  const { run, isPending, error } = useAction<void>(() => toast({ tone: "info", message: "Your plan is paused" }));
  return (
    <section aria-labelledby="pause" className="mt-8">
      <h2 id="pause" className="text-xl">Take a break</h2>
      <p className="mt-1 max-w-[65ch] text-ink-2">
        While your plan is paused you pay nothing. Your team and clients can read everything, but nobody can change anything. The days you have already paid for are kept for when you are back, and you can come back any day.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(() => pausePlan(slug, { months }));
        }}
      >
        <div className="w-36">
          <SelectField label="Pause for" value={months} onChange={(event) => setMonths(PAUSE_MONTHS.find((m) => String(m) === event.target.value) ?? 1)}>
            {PAUSE_MONTHS.map((m) => (
              <option key={m} value={m}>
                {m === 1 ? "1 month" : `${m} months`}
              </option>
            ))}
          </SelectField>
        </div>
        <Button type="submit" disabled={isPending} aria-busy={isPending}>Pause plan</Button>
      </form>
      <div className="mt-3 max-w-xl">
        <FormError message={error?.message ?? null} />
      </div>
    </section>
  );
}

type PausedProps = { slug: string; planName: string; until: Date; /** Null in the demo, and when the plan ends instead of renewing. */ nextChargeAt: Date | null; isDemo: boolean };

export function PausedPlan({ slug, planName, until, nextChargeAt, isDemo }: PausedProps) {
  const toast = useToast();
  const back = useAction<void>(() => toast({ tone: "info", message: "Welcome back" }));
  const leave = useAction<PlanChange>((change) => {
    if (change.outcome === "redirect") window.location.assign(change.url);
    else toast({ tone: "info", message: "Plan changed" });
  });
  const isBusy = back.isPending || leave.isPending;
  return (
    <section aria-labelledby="paused" className="mt-8 rounded-xl bg-surface p-5 ring-1 ring-line">
      <h2 id="paused" className="text-xl">{planName} is paused until {formatDay(until)}</h2>
      <p className="mt-1 max-w-[65ch] text-ink-2">
        {nextChargeAt
          ? `Nothing is charged until ${formatDay(nextChargeAt)}. That is the end of the pause and then the days you had already paid for. If you come back early, those days start at once and the next charge moves forward with them.`
          : "Nothing is charged while it is paused. Everything opens again by itself on that day, or as soon as you come back."}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" disabled={isBusy} aria-busy={back.isPending} onClick={() => back.run(() => resumePlan(slug, {}))}>Come back now</Button>
        <Button disabled={isBusy} aria-busy={leave.isPending} onClick={() => leave.run(() => changePlan(slug, { plan: "solo" }))}>{isDemo ? "Switch to Solo" : "Card, invoices or cancel"}</Button>
      </div>
      <div className="mt-3 max-w-xl">
        <FormError message={back.error?.message ?? leave.error?.message ?? null} />
      </div>
    </section>
  );
}
