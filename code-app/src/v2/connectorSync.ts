// Connector changes are confirmed by a flow in the background, usually within a few seconds. This records what is still
// in flight so reviewers can carry on to the next step, see which connectors are confirming, and so completing a review
// waits for them instead of failing.
export interface ConnectorWork { planId: string; useCaseId: string; kind: 'plan' | 'decision'; started: number }

const work = new Map<string, ConnectorWork>();
const failures = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
function emit() { version++; for (const listener of listeners) listener(); }

export const connectorWorkVersion = () => version;
export const subscribeConnectorWork = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const connectorWork = (useCaseId: string) => [...work.values()].filter(row => row.useCaseId === useCaseId);
export const connectorWorkFor = (planId: string, kind: ConnectorWork['kind']) => work.get(`${planId}|${kind}`) ?? null;
/** Why the last background change on a connector did not go through (a decision that was not accepted, or a timeout). */
export const connectorFailure = (planId: string) => failures.get(planId) ?? '';

export function startConnectorWork(planId: string, useCaseId: string, kind: ConnectorWork['kind']) {
  failures.delete(planId);
  work.set(`${planId}|${kind}`, { planId, useCaseId, kind, started: Date.now() });
  emit();
}
export function endConnectorWork(planId: string, kind: ConnectorWork['kind'], failure = '') {
  work.delete(`${planId}|${kind}`);
  if (failure) failures.set(planId, failure);
  emit();
}

/** Waits until this case has no connector changes in flight. Resolves with how many are still running at the timeout. */
export async function waitForConnectorWork(useCaseId: string, timeoutMs = 90000, intervalMs = 500) {
  const until = Date.now() + timeoutMs;
  while (connectorWork(useCaseId).length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, intervalMs));
  return connectorWork(useCaseId).length;
}

export function connectorWorkNotice(count: number, completing: boolean) {
  if (!count) return '';
  const what = count === 1 ? '1 connector change is' : `${count} connector changes are`;
  return `${what} still being confirmed in the background. This usually takes a few seconds. You can keep working; ${completing ? 'completing this review waits for it to finish.' : 'it will be finished before you complete the review.'}`;
}
