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

export const SCORE_OPTIONS = [1, 2, 3, 4, 5] as const;
export const VALUE_SCORE_LABELS: Record<number, string> = { 1: 'Very low', 2: 'Low', 3: 'Medium', 4: 'High', 5: 'Very high' };
export const FEASIBILITY_SCORE_LABELS: Record<number, string> = { 1: 'Very hard', 2: 'Hard', 3: 'Moderate', 4: 'Easy', 5: 'Very easy' };

/** Priority is value × feasibility (1–25); unknown when either score is missing. */
export function priorityFor(valueScore: number | null | undefined, feasibilityScore: number | null | undefined): number | null {
  return score(valueScore) && score(feasibilityScore) && Number.isInteger(valueScore) && Number.isInteger(feasibilityScore) ? (valueScore as number) * (feasibilityScore as number) : null;
}

/** A manual score change needs whole scores from 1 to 5 and the reason, which is shown in the case Activity. */
export function scoreChangeProblem(valueScore: number | null, feasibilityScore: number | null, reason: string): string {
  if (priorityFor(valueScore, feasibilityScore) === null) return 'Choose a value score and a feasibility score from 1 to 5.';
  return reason.trim() ? '' : 'Give the reason for changing the scores.';
}
