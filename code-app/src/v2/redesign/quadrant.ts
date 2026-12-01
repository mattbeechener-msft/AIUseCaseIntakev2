// Value × feasibility quadrant (scores 1–5). A score at or above the cut-off counts as "high".
// Matches the Overview matrix: value rises upward, feasibility increases to the right.
export const QUADRANT_CUTOFF = 3;
export const QUADRANTS = ['high-roi', 'strategic', 'tactical', 'low-value'] as const;
export type Quadrant = (typeof QUADRANTS)[number];

export const QUADRANT_LABELS: Record<Quadrant, string> = {
  'high-roi': 'High ROI', strategic: 'Strategic', tactical: 'Tactical', 'low-value': 'Low value',
};
export const QUADRANT_HINTS: Record<Quadrant, string> = {
  'high-roi': 'High value, high feasibility: do first',
  strategic: 'High value, harder to build: plan and invest',
  tactical: 'Easier to build, lower value: fill-in work',
  'low-value': 'Lower value and harder to build: deprioritise',
};

const BASE = 726410000;
/** sams_valuequadrant option values, in sort order (High ROI first). */
export const quadrantValue = (quadrant: Quadrant) => BASE + QUADRANTS.indexOf(quadrant);
export function quadrantFromValue(value: number | null | undefined): Quadrant | null {
  if (value === null || value === undefined) return null;
  return QUADRANTS[value - BASE] ?? null;
}

const score = (value: number | null | undefined) => value !== null && value !== undefined && Number.isFinite(value) && value >= 1 && value <= 5;

export function quadrantFor(valueScore: number | null | undefined, feasibilityScore: number | null | undefined, cutoff = QUADRANT_CUTOFF): Quadrant | null {
  if (!score(valueScore) || !score(feasibilityScore)) return null;
  const highValue = (valueScore as number) >= cutoff;
  const feasible = (feasibilityScore as number) >= cutoff;
  if (highValue) return feasible ? 'high-roi' : 'strategic';
  return feasible ? 'tactical' : 'low-value';
}
