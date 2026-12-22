export type ChangeOrderStatus = "draft" | "sent" | "approved" | "declined" | "withdrawn";

const TRANSITIONS: Record<ChangeOrderStatus, readonly ChangeOrderStatus[]> = {
  draft: ["sent"],
  sent: ["approved", "declined", "withdrawn"],
  approved: [],
  declined: [],
  withdrawn: [],
};

export function canTransition(from: ChangeOrderStatus, to: ChangeOrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** A declined or withdrawn version is kept as it was; changing the terms means a new version. */
export function canRevise(status: ChangeOrderStatus): boolean {
  return status === "declined" || status === "withdrawn";
}

export type Amounts = { priceMinor: number; budgetMinutes: number };

export function totalOf(lines: readonly Amounts[]): Amounts {
  return lines.reduce<Amounts>(
    (sum, line) => ({ priceMinor: sum.priceMinor + line.priceMinor, budgetMinutes: sum.budgetMinutes + line.budgetMinutes }),
    { priceMinor: 0, budgetMinutes: 0 },
  );
}

/**
 * The terms that would cover an item's overrun: the hours past the budget, rounded up to whole hours, at the
 * hourly price the item was sold for.
 */
export function coverOverrun(item: Amounts, expectedMinutes: number): Amounts | null {
  const excess = expectedMinutes - item.budgetMinutes;
  if (excess <= 0) return null;
  const budgetMinutes = Math.ceil(excess / 60) * 60;
  return { budgetMinutes, priceMinor: Math.round((item.priceMinor / item.budgetMinutes) * budgetMinutes) };
}
