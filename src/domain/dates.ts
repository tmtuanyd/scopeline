/** Days are shown in UTC everywhere, so the server and every browser print the same date. */
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export const formatDay = (value: Date | string): string => DAY.format(typeof value === "string" ? new Date(`${value}T00:00:00Z`) : value);
export const formatWeekday = (day: string): string => WEEKDAY.format(new Date(`${day}T00:00:00Z`));

/** Today where the user is, as the value of a date input. */
export function localToday(now = new Date()): string {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
