"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { coverOverrun } from "@/domain/change-order";
import { assessScope, emptyEstimates, type ScopeUsage } from "@/domain/forecast";
import { formatMoney } from "@/domain/money";
import { ScopeLanes } from "@/features/scope/scope-lanes";

type Item = ScopeUsage & { id: string; title: string; priceMinor: number; isAddition: boolean };

const hours = (value: number) => value * 60;
const item = (id: string, title: string, budget: number, logged: number, done: number, todo: number): Item => ({
  id, title, isAddition: false, budgetMinutes: hours(budget), loggedMinutes: hours(logged), priceMinor: budget * 150_00,
  estimateByStatus: { ...emptyEstimates(), done: hours(done), todo: hours(todo) },
});

const PROJECT = [item("design", "Design", 40, 36, 40, 0), item("shop", "Shop and basket", 70, 38, 38, 28), item("content", "Content", 24, 10, 10, 12), item("launch", "Launch", 16, 0, 0, 14)];
const COST_PER_HOUR = 85_00;

const ASKS = [
  { itemId: "shop", hours: 22, text: "Could customers save a wish list?" },
  { itemId: "content", hours: 12, text: "We also have 60 old blog posts." },
  { itemId: "shop", hours: 20, text: "Our French partners need it in French too." },
  { itemId: "launch", hours: 12, text: "Could you train the Leeds team as well?" },
] as const;

const expectedHours = (i: Item) => {
  const { forecast } = assessScope(i);
  return (forecast.method === "none" ? i.budgetMinutes : forecast.totalMinutes) / 60;
};

/** A four-lane project the visitor can run over budget, using the same forecast code as the app. */
export function ScopeGame() {
  const [items, setItems] = useState(PROJECT);
  const [asked, setAsked] = useState(0);
  const ask = ASKS[asked];

  const price = items.reduce((sum, i) => sum + i.priceMinor, 0);
  const cost = items.reduce((sum, i) => sum + expectedHours(i) * COST_PER_HOUR, 0);
  const margin = Math.round(((price - cost) / price) * 100);

  const answer = (isPaid: boolean) => {
    if (!ask) return;
    setItems((current) =>
      current.map((i) => {
        if (i.id !== ask.itemId) return i;
        const more = { ...i, estimateByStatus: { ...i.estimateByStatus, todo: i.estimateByStatus.todo + hours(ask.hours) } };
        const terms = isPaid ? coverOverrun(i, i.budgetMinutes + hours(ask.hours)) : null;
        return terms ? { ...more, budgetMinutes: i.budgetMinutes + terms.budgetMinutes, priceMinor: i.priceMinor + terms.priceMinor, isAddition: true } : more;
      }),
    );
    setAsked(asked + 1);
  };

  return (
    <div className="grid gap-3">
      <ScopeLanes label="Example project: hours against the agreed budget of four scope items" items={items.map((i) => ({ ...i, detail: null }))} />
      <div className="grid items-center gap-4 rounded-xl bg-[#0f2a2e] p-4 text-white sm:grid-cols-[1fr_auto] sm:p-5" aria-live="polite">
        {ask ? (
          <div>
            <p className="text-sm text-[#a9bfc0]">Your client writes</p>
            <p className="text-lg font-medium">“{ask.text}”</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button className="!bg-white/10 !text-white !ring-white/25 hover:!bg-white/20" onClick={() => answer(false)}>Sure, no problem</Button>
              <Button className="!bg-mark !text-[#0f2a2e] !ring-0 hover:!bg-[#ffe06a]" onClick={() => answer(true)}>Send a change order</Button>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-lg font-medium">{margin >= 40 ? "Same work, and you were paid for it." : "Each one was small. Together they ate the margin."}</p>
            <Button
              className="mt-3 !bg-white/10 !text-white !ring-white/25 hover:!bg-white/20"
              onClick={() => {
                setItems(PROJECT);
                setAsked(0);
              }}
            >
              Play it again
            </Button>
          </div>
        )}
        <p className="sm:text-right">
          <span className="block text-sm text-[#a9bfc0]">Your margin</span>
          <span className={`block text-3xl font-semibold wide transition-colors ${margin < 30 ? "text-[#ff9b79]" : ""}`}>{margin}%</span>
          <span className="block text-sm text-[#a9bfc0]">of {formatMoney(price, "USD")}</span>
        </p>
      </div>
    </div>
  );
}
