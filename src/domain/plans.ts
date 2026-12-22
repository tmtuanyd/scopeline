export const PLAN_IDS = ["solo", "studio", "agency"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export type Plan = {
  id: PlanId;
  name: string;
  /** Per month, in US cents. */
  priceMinor: number;
  /** Null means no limit. */
  activeProjects: number | null;
  seats: number | null;
  summary: string;
};

export const PLANS: Record<PlanId, Plan> = {
  solo: { id: "solo", name: "Solo", priceMinor: 0, activeProjects: 3, seats: 5, summary: "For a small team with a few clients." },
  studio: { id: "studio", name: "Studio", priceMinor: 4900, activeProjects: 15, seats: 12, summary: "For a studio running several projects at once." },
  agency: { id: "agency", name: "Agency", priceMinor: 14900, activeProjects: null, seats: null, summary: "For agencies that have stopped counting." },
};

export type Usage = { activeProjects: number; seats: number };

export function hasRoom(plan: Plan, resource: keyof Usage, used: number): boolean {
  const limit = plan[resource];
  return limit === null || used < limit;
}

/** A downgrade is refused while the workspace uses more than the smaller plan allows. */
export function fitsPlan(plan: Plan, usage: Usage): boolean {
  return (["activeProjects", "seats"] as const).every((resource) => {
    const limit = plan[resource];
    return limit === null || usage[resource] <= limit;
  });
}
