import { formatHoursRounded } from "./duration";
import type { ScopeOutlook, ScopeUsage } from "./forecast";

/**
 * Geometry of the lane chart. Every item is drawn relative to its own budget, so the agreed line sits at
 * the same place in every lane and becomes one line down the whole chart. All values are percentages of
 * the track.
 */
export const AGREED_AT = 62;
const FULL_TRACK = 100;

export type Segment = { from: number; to: number };
export type Lane = {
  logged: Segment;
  loggedOver: Segment;
  forecast: Segment;
  forecastOver: Segment;
  /** Where the hours would be if they matched the work done. Null without tasks. */
  workDone: number | null;
  /** The bar runs past the end of the track. The number beside it stays exact. */
  isCut: boolean;
};

const at = (minutes: number, budget: number) => Math.min((minutes / budget) * AGREED_AT, FULL_TRACK);

export function laneOf(usage: ScopeUsage, { forecast }: ScopeOutlook): Lane {
  const logged = at(usage.loggedMinutes, usage.budgetMinutes);
  const total = forecast.method === "none" ? logged : Math.max(at(forecast.totalMinutes, usage.budgetMinutes), logged);
  const totalMinutes = forecast.method === "none" ? usage.loggedMinutes : Math.max(forecast.totalMinutes, usage.loggedMinutes);
  return {
    logged: { from: 0, to: Math.min(logged, AGREED_AT) },
    loggedOver: { from: AGREED_AT, to: Math.max(logged, AGREED_AT) },
    forecast: { from: Math.min(logged, AGREED_AT), to: Math.max(Math.min(total, AGREED_AT), Math.min(logged, AGREED_AT)) },
    forecastOver: { from: Math.max(logged, AGREED_AT), to: Math.max(total, logged, AGREED_AT) },
    workDone: forecast.method === "none" ? null : forecast.progress * AGREED_AT,
    isCut: (totalMinutes / usage.budgetMinutes) * AGREED_AT > FULL_TRACK,
  };
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The verdict in a few words, for the end of a lane. */
export function verdictOf(usage: ScopeUsage, { forecast, health }: ScopeOutlook): string {
  switch (health) {
    case "over": {
      const over = formatHoursRounded(usage.loggedMinutes - usage.budgetMinutes);
      const isGrowing = forecast.method !== "none" && forecast.totalMinutes > usage.loggedMinutes;
      return isGrowing ? `Over, ${formatHoursRounded(forecast.totalMinutes - usage.budgetMinutes)} at finish` : `${over} over budget`;
    }
    case "heading_over":
      return forecast.method === "none" ? "Heading over" : `Heading ${formatHoursRounded(forecast.totalMinutes - usage.budgetMinutes)} over`;
    case "on_track":
      return "On track";
    case "finished":
      return "Finished";
    case "unplanned":
      return "No tasks yet";
    default:
      return health satisfies never;
  }
}

/** The calculation in words, with this item's own numbers. */
export function explainForecast(usage: ScopeUsage, outlook: ScopeOutlook): string {
  const { forecast } = outlook;
  const logged = formatHoursRounded(usage.loggedMinutes);
  const budget = formatHoursRounded(usage.budgetMinutes);
  if (forecast.method === "none") return `Nothing is planned on this item yet, so there is no forecast. ${logged} of ${budget} are used.`;
  const total = formatHoursRounded(forecast.totalMinutes);
  const gap = forecast.totalMinutes - usage.budgetMinutes;
  const verdict = gap > 0 ? `${formatHoursRounded(gap)} more than the ${budget} agreed` : `within the ${budget} agreed`;
  if (forecast.progress === 1) return `All tasks are done. The item took ${logged}, ${verdict}.`;
  if (forecast.method === "trend") {
    return `${logged} went into ${percent(forecast.progress)} of the work. At that pace the whole item takes ${logged} ÷ ${percent(forecast.progress)} = ${total}, ${verdict}.`;
  }
  return `Only ${percent(forecast.progress)} of the work is done, too little to judge the pace. The forecast adds the estimates of the remaining work to the ${logged} logged: ${total}, ${verdict}.`;
}
