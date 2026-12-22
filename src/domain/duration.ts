/** Time is an integer number of minutes. */

export function formatHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return `${hours}h`;
  return hours === 0 ? `${rest}m` : `${hours}h ${rest}m`;
}

/** For forecasts and totals, where minutes would suggest a precision the number does not have. */
export function formatHoursRounded(minutes: number): string {
  return `${Math.round(minutes / 60).toLocaleString("en-US")}h`;
}

/** Accepts "1h 30m", "90m", "1:30", "1.5" and "2". A bare number means hours. */
export function parseDuration(text: string): number | null {
  const value = text.trim().toLowerCase();
  const clock = /^(\d{1,3}):([0-5]\d)$/.exec(value);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const decimal = /^(\d{1,4}(?:\.\d{1,2})?)\s*h?$/.exec(value);
  if (decimal) return Math.round(Number(decimal[1]) * 60);
  const units = /^(?:(\d{1,4})\s*h)?\s*(?:(\d{1,4})\s*m)?$/.exec(value);
  if (units && value !== "") return Number(units[1] ?? 0) * 60 + Number(units[2] ?? 0);
  return null;
}
