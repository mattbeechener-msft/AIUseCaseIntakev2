// The redesigned UI groups each team's 4 stored checklist items (sams_step1..4) into fewer, fuller steps.
// Flows still validate exactly four items per domain, so storage and flow gates are unchanged.
export type ReviewDomainKey = 'platform' | 'security' | 'finance' | 'decision';

export const STEP_GROUPS: Record<ReviewDomainKey, number[][]> = {
  platform: [[0], [1], [2], [3]],
  security: [[0, 1], [2, 3]],
  finance: [[0], [1], [2, 3]],
  decision: [[0, 1, 2, 3]],
};

export type StoredSteps = [boolean, boolean, boolean, boolean];

export function uiStepCount(domain: ReviewDomainKey): number {
  return STEP_GROUPS[domain].length;
}

export function uiStepsDone(domain: ReviewDomainKey, stored: readonly boolean[]): boolean[] {
  if (stored.length !== 4) throw new Error('A review always stores four checklist items.');
  return STEP_GROUPS[domain].map(group => group.every(index => stored[index] === true));
}

export function firstOpenStep(domain: ReviewDomainKey, stored: readonly boolean[]): number {
  const index = uiStepsDone(domain, stored).findIndex(done => !done);
  return index === -1 ? uiStepCount(domain) - 1 : index;
}

/** Marks one UI step complete (or incomplete) by setting every stored item it covers. */
export function setUiStep(domain: ReviewDomainKey, stored: readonly boolean[], uiStep: number, done: boolean): StoredSteps {
  const group = STEP_GROUPS[domain][uiStep];
  if (!group) throw new Error(`Step ${uiStep + 1} does not exist for the ${domain} review.`);
  const next = [...stored] as StoredSteps;
  for (const index of group) next[index] = done;
  return next;
}
