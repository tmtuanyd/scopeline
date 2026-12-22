import { describe, expect, it } from "vitest";
import { assessScope, emptyEstimates, type ScopeUsage } from "./forecast";
import { AGREED_AT, explainForecast, laneOf, verdictOf } from "./lanes";

const hours = (budget: number, logged: number, estimates: Partial<ScopeUsage["estimateByStatus"]>): ScopeUsage => ({
  budgetMinutes: budget * 60, loggedMinutes: logged * 60,
  estimateByStatus: { ...emptyEstimates(), ...Object.fromEntries(Object.entries(estimates).map(([status, h]) => [status, h * 60])) },
});
const lane = (usage: ScopeUsage) => laneOf(usage, assessScope(usage));

describe("lanes", () => {
  it.each([
    ["untouched", hours(10, 0, { todo: 10 })],
    ["heading over", hours(80, 71, { done: 42, doing: 20, todo: 18 })],
    ["over", hours(30, 32.5, { done: 12, doing: 12, todo: 6 })],
    ["far over", hours(10, 90, { done: 5, todo: 5 })],
    ["finished", hours(24, 22, { done: 24 })],
    ["no tasks", hours(10, 4, {})],
  ])("keeps the segments of an item that is %s in order and inside the track", (_name, usage) => {
    const { logged, forecast, loggedOver, forecastOver } = lane(usage);
    for (const { from, to } of [logged, forecast, loggedOver, forecastOver]) {
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeGreaterThanOrEqual(from);
      expect(to).toBeLessThanOrEqual(100);
    }
    expect(logged.to).toBe(forecast.from);
    expect(forecast.to).toBeLessThanOrEqual(AGREED_AT);
    expect(loggedOver.from).toBe(AGREED_AT);
    expect(loggedOver.to).toBe(forecastOver.from);
  });

  it("crosses the agreed line only when the numbers do", () => {
    expect(lane(hours(24, 22, { done: 24 })).forecastOver).toEqual({ from: AGREED_AT, to: AGREED_AT });
    expect(lane(hours(80, 71, { done: 42, doing: 20, todo: 18 })).forecastOver.to).toBeGreaterThan(AGREED_AT);
    expect(lane(hours(10, 90, { done: 5, todo: 5 })).isCut).toBe(true);
  });

  it("explains the forecast with the item's own numbers", () => {
    const usage = hours(80, 71, { done: 42, doing: 20, todo: 18 });
    const outlook = assessScope(usage);
    expect(explainForecast(usage, outlook)).toBe("71h went into 65% of the work. At that pace the whole item takes 71h ÷ 65% = 109h, 29h more than the 80h agreed.");
    expect(verdictOf(usage, outlook)).toBe("Heading 29h over");
  });
});
