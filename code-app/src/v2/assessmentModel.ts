export type ReviewState = 'not-started' | 'ready' | 'in-progress' | 'needs-information' | 'completed' | 'not-pursued' | 'needs-reassessment';
export type ReviewDecision = 'accepted' | 'conditional' | 'declined' | 'not-applicable';
export type AssessmentDomain = 'platform' | 'security' | 'finance' | 'decision';
export type Checklist = [boolean, boolean, boolean, boolean];
export const BASE = 726410000;
export const JOURNEY_VERSION = 3;
export const domainNumbers: Record<AssessmentDomain, number> = { platform: BASE, finance: BASE + 1, decision: BASE + 2, security: BASE + 3 };
export const reviewStateLabels: Record<ReviewState, string> = {
  'not-started': 'Not started', ready: 'Ready', 'in-progress': 'In progress',
  'needs-information': 'Needs information', completed: 'Completed', 'not-pursued': 'Not pursued', 'needs-reassessment': 'Needs reassessment',
};
export const reviewStates = Object.keys(reviewStateLabels) as ReviewState[];
export const decisionLabels: Record<ReviewDecision, string> = { accepted: 'Accepted', conditional: 'Accepted with conditions', declined: 'Declined', 'not-applicable': 'Not applicable' };
export const reviewDecisions = Object.keys(decisionLabels) as ReviewDecision[];
export const finalDecisionLabels: Record<ReviewDecision, string> = { accepted: 'Approved', conditional: 'Approved with conditions', declined: 'Declined', 'not-applicable': 'Not applicable' };
export const overallLabels = ['Not started', 'Solutioning review', 'Specialist reviews', 'Needs information', 'Decision recorded', 'Blocked', 'Decision'];
export const stageChecklists: Record<AssessmentDomain, readonly { title: string; description: string }[]> = {
  platform: [
    { title: 'Confirm the problem and owner', description: 'Agree the business problem, desired outcome and accountable business owner.' },
    { title: 'Review scope and target systems', description: 'Confirm the audience, required systems, access and boundaries of the proposed solution.' },
    { title: 'Confirm the proposed tool', description: 'Review technical feasibility and the recommended Microsoft tool or workflow.' },
    { title: 'Validate the benefit baseline', description: 'Confirm usable team hours and the assumptions behind the expected benefit.' },
  ],
  security: [
    { title: 'Review data and access', description: 'Check sensitivity, audience, permissions and the intended handling of information.' },
    { title: 'Review the connector plan', description: 'Review the selected connectors against the organization catalog; approve their case-specific use or record blockers.' },
    { title: 'Document the controls', description: 'Record the required guardrails, monitoring and any approval conditions.' },
    { title: 'Record the review evidence', description: 'Confirm that the security outcome is supported by accountable notes and evidence.' },
  ],
  finance: [
    { title: 'Validate hours and employee rates', description: 'Review usable hours and the agreed loaded employee cost; avoid double-counting cash savings.' },
    { title: 'Confirm recurring costs', description: 'Check initiative licensing, consumption and other operating costs, or explain why they do not apply.' },
    { title: 'Confirm the project investment', description: 'Review the forecast one-time project cost and the basis for the estimate.' },
    { title: 'Review value and evidence', description: 'Check ROI, assumptions and nonfinancial outcomes before recording the finance recommendation.' },
  ],
  decision: [
    { title: 'Resolve the required reviews', description: 'Confirm that all applicable reviews are complete. Disabled stages are not approvals.' },
    { title: 'Acknowledge conditions and blockers', description: 'Carry forward required conditions. Security blocks or declined recommendations cannot be approved over.' },
    { title: 'Agree the final outcome', description: 'The solutioning team records Approved, Approved with conditions or Declined.' },
    { title: 'Prepare the requester response', description: 'Write a clear, requester-facing summary and next steps. Internal review notes are not emailed.' },
  ],
};

export interface AssessmentSnapshot {
  cycle: string | null;
  requestKey: string | null;
  lifecycleStatus: number | null;
  journeyVersion: number | null;
  platform: ReviewState;
  platformDecision: ReviewDecision | null;
  finance: ReviewState;
  financeDecision: ReviewDecision | null;
  security: number | null;
  securityRequired: boolean;
  financeRequired: boolean;
  securityChecklist: ReviewState;
  decision: ReviewState;
  finalDecision: ReviewDecision | null;
  decisionSummary: string;
  decisionOn: string | null;
  decisionBy: string;
  counts: Record<AssessmentDomain, number>;
  state: number | null;
  completedOn: string | null;
  error: string;
}
export interface DomainReview {
  id: string;
  useCaseId: string;
  domain: AssessmentDomain;
  cycle: string;
  state: ReviewState;
  decision: ReviewDecision | null;
  notes: string;
  conditions: string;
  reviewer: string;
  reviewedOn: string | null;
  processing: string;
  appliedNotes: string;
  appliedConditions: string;
  checklist: Checklist;
  appliedChecklist: Checklist;
  requesterResponse: string;
  appliedRequesterResponse: string;
  appliedRevision: string;
  processedRevision: string;
  protocol?: number;
  basisRevision?: string;
  controls?: string;
  appliedControls?: string;
  connectorAppliedRevision?: string;
  connectorProcessedRevision?: string;
  connectorProcessing?: string;
}

export function checklistCount(checklist: Checklist) { return checklist.filter(Boolean).length; }
export function updateChecklist(checklist: Checklist, index: number, value: boolean): Checklist {
  if (!Number.isInteger(index) || index < 0 || index > 3) throw new Error('Unknown checklist item.');
  return [index === 0 ? value : checklist[0], index === 1 ? value : checklist[1], index === 2 ? value : checklist[2], index === 3 ? value : checklist[3]];
}

export function domainState(value: number | null | undefined): ReviewState {
  if (value === null || value === undefined) return 'not-started';
  const state = reviewStates[value - BASE];
  if (!state) throw new Error('Unknown domain-review state. Refresh or check the installed solution version.');
  return state;
}
export function domainDecision(value: number | null | undefined): ReviewDecision | null {
  if (value === null || value === undefined) return null;
  const decision = reviewDecisions[value - BASE];
  if (!decision) throw new Error('Unknown domain-review decision.');
  return decision;
}
/** A recorded decision stands and nothing is reopened: the case is read-only until someone reopens a review. */
export function decisionLocked(snapshot: Pick<AssessmentSnapshot, 'decisionOn' | 'decision'>) {
  return Boolean(snapshot.decisionOn) && snapshot.decision === 'completed';
}
/** A recorded decision stands while one or more reviews (or the decision itself) are being updated. */
export function updatePending(snapshot: Pick<AssessmentSnapshot, 'decisionOn' | 'decision'>) {
  return Boolean(snapshot.decisionOn) && snapshot.decision !== 'completed';
}
/** The latest request on a review was rejected. An older rejection followed by an accepted save is not shown again. */
export function rejectedRequest(review: Pick<DomainReview, 'processing' | 'processedRevision' | 'appliedRevision'> | null) {
  if (!review?.processing || !review.processedRevision || review.processedRevision === review.appliedRevision) return '';
  return ['Not applied.', 'Domain processing failed.', 'Guided review processing failed.'].some(prefix => review.processing.startsWith(prefix)) ? review.processing : '';
}

/** Every reason a review can't be saved in its requested state, in the order a reviewer would fix them. */
export function reviewProblems(review: DomainReview): string[] {
  if (review.state === 'needs-reassessment') return review.notes.trim() ? [] : ['Say why this review is being reopened.'];
  if (!['in-progress', 'needs-information', 'completed'].includes(review.state)) return ['Choose an allowed review action.'];
  const completing = review.state === 'completed';
  return [
    completing && checklistCount(review.checklist) !== 4 && 'Complete all four checklist items before completing this stage.',
    completing && review.domain !== 'security' && !review.decision && 'Choose an outcome before completing this stage.',
    completing && review.decision === 'conditional' && !review.conditions.trim() && 'Conditional approval requires explicit conditions.',
    completing && (review.domain === 'platform' || review.domain === 'decision') && review.decision === 'not-applicable' && 'Solutioning review and the final decision cannot be not applicable.',
    review.state !== 'in-progress' && !review.notes.trim() && 'Provide accountable review notes.',
    completing && review.domain === 'decision' && !review.requesterResponse.trim() && 'Provide the requester-facing decision summary and next steps.',
  ].filter((problem): problem is string => Boolean(problem));
}

export function validateDomainReview(review: DomainReview) {
  const [first] = reviewProblems(review);
  if (first) throw new Error(first);
}

export function reviewsResolved(input: AssessmentSnapshot) {
  if (input.platform !== 'completed' || input.counts.platform !== 4) return false;
  if (input.platformDecision === 'declined') return true;
  const securityTerminal = !input.securityRequired || ([BASE, BASE + 5, BASE + 6, BASE + 7, BASE + 8].includes(input.security ?? -1) && input.securityChecklist === 'completed' && input.counts.security === 4);
  const financeTerminal = !input.financeRequired || (input.finance === 'completed' && input.counts.finance === 4);
  return securityTerminal && financeTerminal;
}

export function finalDecisionBlockers(input: AssessmentSnapshot, outcome: ReviewDecision | null) {
  const blockers: string[] = [];
  if (!reviewsResolved(input)) blockers.push('Complete the applicable reviews and their checklists before the final decision.');
  if (outcome === 'not-applicable' || outcome === null) blockers.push('Choose Approved, Approved with conditions or Declined.');
  if (outcome === 'accepted' || outcome === 'conditional') {
    if (input.platformDecision === 'declined' || (input.financeRequired && input.financeDecision === 'declined') || (input.securityRequired && input.security === BASE + 7)) blockers.push('A declined review cannot be overridden by final approval. Resolve it in a new assessment or record Declined.');
    if (outcome === 'accepted' && (input.platformDecision === 'conditional' || (input.financeRequired && input.financeDecision === 'conditional') || (input.securityRequired && input.security === BASE + 6))) blockers.push('An applicable review has conditions. Record Approved with conditions and carry those conditions forward.');
  }
  return blockers;
}

export function reviewForDisplay(review: DomainReview, snapshot: AssessmentSnapshot): DomainReview {
  const state = review.domain === 'platform' ? snapshot.platform : review.domain === 'finance' ? snapshot.finance : review.domain === 'security' ? snapshot.securityChecklist : snapshot.decision;
  if (!decisionLocked(snapshot) && state !== 'completed') return review;
  const securityDecision = snapshot.security === BASE + 5 ? 'accepted' : snapshot.security === BASE + 6 ? 'conditional' : snapshot.security === BASE + 7 ? 'declined' : null;
  const decision = review.domain === 'platform' ? snapshot.platformDecision : review.domain === 'finance' ? snapshot.financeDecision : review.domain === 'decision' ? snapshot.finalDecision : securityDecision;
  return { ...review, state, decision, checklist: review.appliedChecklist, notes: review.appliedNotes, conditions: review.appliedConditions, requesterResponse: review.appliedRequesterResponse };
}

export function completeAssessment(input: AssessmentSnapshot) {
  if (input.platform === 'needs-information' || (input.financeRequired && input.finance === 'needs-information') || (input.securityRequired && input.securityChecklist === 'needs-information') || input.decision === 'needs-information') return BASE + 3;
  if (input.platform !== 'completed') return BASE + 1;
  if (!reviewsResolved(input)) return BASE + 2;
  return input.decision === 'completed' && input.counts.decision === 4 && !finalDecisionBlockers(input, input.finalDecision).length ? BASE + 4 : BASE + 6;
}
