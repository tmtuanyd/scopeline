/**
 * Where a scope item is heading, from three facts: hours agreed, hours logged, and which tasks are finished.
 *
 *   earned    = estimates of finished tasks + half the estimates of tasks in progress or in review
 *   progress  = earned / all estimates
 *   forecast  = logged / progress                 once progress reaches TREND_FROM
 *             = logged + estimates still to earn  before that, when one task would swing the trend
 */

export type TaskStatus = "todo" | "doing" | "review" | "done";
export const TASK_STATUSES = ["todo", "doing", "review", "done"] as const satisfies readonly TaskStatus[];

const CREDIT: Record<TaskStatus, number> = { todo: 0, doing: 0.5, review: 0.5, done: 1 };

/** Below this share of work done, the pace so far is too noisy to project. */
export const TREND_FROM = 0.2;
/** A forecast this far past the budget is flagged. Estimates are not precise enough to flag less. */
export const TOLERANCE = 0.05;

export type EstimateByStatus = Record<TaskStatus, number>;

export type ScopeUsage = {
  budgetMinutes: number;
  loggedMinutes: number;
  estimateByStatus: EstimateByStatus;
};

export type Forecast =
  /** No tasks yet, so there is nothing to measure progress against. */
  | { method: "none" }
  | { method: "estimates" | "trend"; progress: number; totalMinutes: number };

export type ScopeHealth = "unplanned" | "on_track" | "heading_over" | "over" | "finished";

export type ScopeOutlook = { forecast: Forecast; health: ScopeHealth };

export function emptyEstimates(): EstimateByStatus {
  return { todo: 0, doing: 0, review: 0, done: 0 };
}

export function forecastScope({ loggedMinutes, estimateByStatus }: ScopeUsage): Forecast {
  const planned = TASK_STATUSES.reduce((sum, status) => sum + estimateByStatus[status], 0);
  if (planned === 0) return { method: "none" };
  const earned = TASK_STATUSES.reduce((sum, status) => sum + estimateByStatus[status] * CREDIT[status], 0);
  const progress = earned / planned;
  if (progress < TREND_FROM || loggedMinutes === 0) {
    return { method: "estimates", progress, totalMinutes: Math.round(loggedMinutes + planned - earned) };
  }
  return { method: "trend", progress, totalMinutes: Math.round(loggedMinutes / progress) };
}

export function assessScope(usage: ScopeUsage): ScopeOutlook {
  const forecast = forecastScope(usage);
  return { forecast, health: healthOf(usage, forecast) };
}

function healthOf({ budgetMinutes, loggedMinutes }: ScopeUsage, forecast: Forecast): ScopeHealth {
  if (loggedMinutes > budgetMinutes) return "over";
  if (forecast.method === "none") return "unplanned";
  if (forecast.progress === 1) return "finished";
  return forecast.totalMinutes > budgetMinutes * (1 + TOLERANCE) ? "heading_over" : "on_track";
}

export function needsAttention(health: ScopeHealth): boolean {
  return health === "over" || health === "heading_over";
}

/** Hours this item is expected to use. With no tasks to go on, assume the budget (or what is already logged). */
export function expectedMinutes(usage: ScopeUsage, forecast: Forecast): number {
  return forecast.method === "none" ? Math.max(usage.budgetMinutes, usage.loggedMinutes) : forecast.totalMinutes;
}

export type ProjectOutlook = {
  budgetMinutes: number;
  loggedMinutes: number;
  expectedMinutes: number;
  /** Weighted by budget, so a two-hour item does not count as much as an eighty-hour one. */
  progress: number;
  health: ScopeHealth;
  flagged: number;
};

export function summariseProject(items: ScopeUsage[]): ProjectOutlook {
  const outlooks = items.map((usage) => ({ usage, ...assessScope(usage) }));
  const sum = (pick: (o: (typeof outlooks)[number]) => number) => outlooks.reduce((total, o) => total + pick(o), 0);
  const budgetMinutes = sum((o) => o.usage.budgetMinutes);
  const loggedMinutes = sum((o) => o.usage.loggedMinutes);
  const expected = sum((o) => expectedMinutes(o.usage, o.forecast));
  const earnedBudget = sum((o) => (o.forecast.method === "none" ? 0 : o.forecast.progress * o.usage.budgetMinutes));
  const progress = budgetMinutes === 0 ? 0 : earnedBudget / budgetMinutes;
  return {
    budgetMinutes,
    loggedMinutes,
    expectedMinutes: expected,
    progress,
    health: projectHealth({ budgetMinutes, loggedMinutes, expected, progress }),
    flagged: outlooks.filter((o) => needsAttention(o.health)).length,
  };
}

function projectHealth(p: { budgetMinutes: number; loggedMinutes: number; expected: number; progress: number }): ScopeHealth {
  if (p.budgetMinutes === 0) return "unplanned";
  if (p.loggedMinutes > p.budgetMinutes) return "over";
  if (p.progress === 1) return "finished";
  return p.expected > p.budgetMinutes * (1 + TOLERANCE) ? "heading_over" : "on_track";
}

export type Margin = { priceMinor: number; costSoFarMinor: number; expectedCostMinor: number; expectedMarginMinor: number };

/** Projects the cost of the remaining hours at the average cost of the hours logged so far. */
export function forecastMargin(input: {
  priceMinor: number;
  costSoFarMinor: number;
  loggedMinutes: number;
  expectedMinutes: number;
  /** Used while nothing is logged yet. */
  fallbackHourlyMinor: number;
}): Margin {
  const perMinute = input.loggedMinutes > 0 ? input.costSoFarMinor / input.loggedMinutes : input.fallbackHourlyMinor / 60;
  const expectedCostMinor = Math.round(perMinute * input.expectedMinutes);
  return {
    priceMinor: input.priceMinor,
    costSoFarMinor: input.costSoFarMinor,
    expectedCostMinor,
    expectedMarginMinor: input.priceMinor - expectedCostMinor,
  };
}
