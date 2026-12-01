// Pure rules for the case page: stage status, who can work a stage, default view and focus.
import { BASE, decisionLocked, finalDecisionLabels, decisionLabels, reviewsResolved, updatePending, type AssessmentDomain, type AssessmentSnapshot } from '../assessmentModel.ts';
import type { DomainAccess } from '../access.ts';
import { isPreparingJourney } from '../journeySync.ts';
import { reviewTeams, type ReviewTeam } from './workQueue.ts';

export type CaseView = 'all' | ReviewTeam;
export type StageTone = 'completed' | 'in-progress' | 'ready' | 'waiting' | 'not-required' | 'attention' | 'declined';
export const STAGES: AssessmentDomain[] = ['platform', 'security', 'finance', 'decision'];
export const STAGE_LABELS: Record<AssessmentDomain, string> = { platform: 'Solutioning', security: 'Security', finance: 'Finance', decision: 'Decision' };

/** UI steps per stage, matching STEP_GROUPS (stepGroups.ts) over the four stored checklist items. */
export const STEP_TITLES: Record<AssessmentDomain, { title: string; hint: string }[]> = {
  platform: [
    { title: 'Problem & owner', hint: 'Agree the business problem, desired outcome and accountable owner.' },
    { title: 'Systems & connectors', hint: 'Confirm what the solution touches and flag anything that needs a Security decision.' },
    { title: 'Tool & credit forecast', hint: 'Confirm the recommended tool and the monthly credit forecast.' },
    { title: 'Benefit baseline & hand-off', hint: 'Confirm usable team hours and the value and feasibility scores, then record the Solutioning outcome to send the case on.' },
  ],
  security: [
    { title: 'Data & connectors', hint: 'Check the data involved and decide each connector that needs review.' },
    { title: 'Controls & outcome', hint: 'Record the required controls and the Security outcome.' },
  ],
  finance: [
    { title: 'Benefits', hint: 'Confirm hours (or adjust them for the business case), employee cost and any cash benefit, and the qualitative benefits beside them.' },
    { title: 'Running costs', hint: 'Confirm the credit forecast and price, licensing and other monthly costs.' },
    { title: 'Investment & recommendation', hint: 'Confirm the one-time investment, review the business case and record the Finance recommendation.' },
  ],
  decision: [{ title: 'Final decision', hint: 'Review every outcome, then record the decision and the message to the requester.' }],
};

/** What the reviewer must do on each UI step, shown at the top of the step while it can be worked. */
export const STEP_TODO: Record<AssessmentDomain, string[][]> = {
  platform: [
    ['Read the problem, desired outcome and current process.', 'Confirm the accountable business owner with the requester.'],
    ['Check each connector the case needs; add any that are missing and remove any that are not needed.', 'Where Security is Off, decide each highlighted connector yourself.'],
    ['Confirm the recommended Microsoft tool.', 'Confirm or correct the monthly credit forecast and explain the assumptions.'],
    ['Confirm usable team hours per month and the evidence behind them.', 'Check the value and feasibility scores; change them, with a reason, if the review shows otherwise.', 'Choose the Solutioning outcome and add your review notes.', 'Select Complete & send to reviews.'],
  ],
  security: [
    ['Check the audience, sensitivity and data sources.', 'Decide every connector marked Action needed (Decide for this case).'],
    ['Record the required controls.', 'Choose the Security outcome and add your review notes.', 'Select Complete Security review.'],
  ],
  finance: [
    ['Confirm the usable hours, or adjust them for the business case with a reason.', 'Confirm the employee cost per hour and any separate cash benefit.', 'Approve, decline, edit or add the qualitative benefits. Each is approved unless you decline it.'],
    ['Confirm the credit forecast, or override it with a reason.', 'Confirm licensing and other monthly costs, then tick that the consumption basis is reviewed.'],
    ['Confirm the one-time project investment.', 'Review the business case, choose the Finance recommendation and add your notes.', 'Select Complete Finance review.'],
  ],
  decision: [['Check every review outcome, condition and blocker.', 'Confirm the value and feasibility scores; change them, with a reason, if needed.', 'Choose the final decision and write the message to the requester.', 'Select Record decision.']],
};

export function included(snapshot: AssessmentSnapshot, domain: AssessmentDomain) {
  if (domain === 'security') return snapshot.securityRequired;
  if (domain === 'finance') return snapshot.financeRequired;
  return true;
}

/** The coordinator is still setting up the assessment (new case or reassessment): which reviews are required, and their
 * steps, aren't known yet. A setup error is shown instead, so it never reads as still preparing. */
export function preparing(snapshot: AssessmentSnapshot) {
  return isPreparingJourney(snapshot) && !snapshot.error;
}

export function stageStatus(snapshot: AssessmentSnapshot, domain: AssessmentDomain): { tone: StageTone; label: string } {
  if (preparing(snapshot)) return domain === 'decision' ? { tone: 'waiting', label: 'Waiting for reviews' } : { tone: 'waiting', label: 'Preparing…' };
  if (!included(snapshot, domain)) return { tone: 'not-required', label: 'Not required' };
  if ((domain === 'security' || domain === 'finance') && snapshot.platformDecision === 'declined') return { tone: 'not-required', label: 'Not pursued' };
  if (domain === 'decision') {
    if (snapshot.decision === 'completed' && snapshot.finalDecision) return { tone: snapshot.finalDecision === 'declined' ? 'declined' : 'completed', label: finalDecisionLabels[snapshot.finalDecision] };
    if (reviewsResolved(snapshot)) return { tone: snapshot.decision === 'in-progress' ? 'in-progress' : 'ready', label: snapshot.decision === 'in-progress' ? 'In progress' : updatePending(snapshot) ? 'Ready to re-record' : 'Ready' };
    if (updatePending(snapshot)) return { tone: 'attention', label: 'Update pending' };
    return { tone: 'waiting', label: 'Waiting for reviews' };
  }
  if (domain !== 'platform' && snapshot.platform !== 'completed') return { tone: 'waiting', label: 'Waiting for Solutioning' };
  const state = domain === 'platform' ? snapshot.platform : domain === 'finance' ? snapshot.finance : snapshot.securityChecklist;
  if (state === 'completed') {
    if (domain === 'security') {
      const outcome = snapshot.security === BASE + 7 ? 'Declined' : snapshot.security === BASE + 6 ? 'Approved with conditions' : snapshot.security === BASE + 5 ? 'Approved' : 'Complete';
      return { tone: snapshot.security === BASE + 7 ? 'declined' : 'completed', label: outcome };
    }
    const decision = domain === 'platform' ? snapshot.platformDecision : snapshot.financeDecision;
    return { tone: decision === 'declined' ? 'declined' : 'completed', label: decision ? decisionLabels[decision] : 'Complete' };
  }
  if (state === 'needs-information') return { tone: 'attention', label: 'Needs information' };
  if (state === 'needs-reassessment') return { tone: 'attention', label: 'Needs reassessment' };
  if (state === 'in-progress') return { tone: 'in-progress', label: 'In progress' };
  return { tone: 'ready', label: 'Ready' };
}

export function canWork(snapshot: AssessmentSnapshot, access: Pick<DomainAccess, 'platformEdit' | 'securityEdit' | 'financeEdit'>, domain: AssessmentDomain) {
  if (decisionLocked(snapshot) || !snapshot.cycle) return false;
  const platformAccepted = snapshot.platform === 'completed' && (snapshot.platformDecision === 'accepted' || snapshot.platformDecision === 'conditional');
  if (domain === 'platform') return access.platformEdit && snapshot.platform !== 'completed';
  if (domain === 'decision') return access.platformEdit && snapshot.decision !== 'completed' && reviewsResolved(snapshot);
  if (domain === 'security') return access.securityEdit && snapshot.securityRequired && platformAccepted && snapshot.securityChecklist !== 'completed';
  return access.financeEdit && snapshot.financeRequired && platformAccepted && snapshot.finance !== 'completed';
}

/** The owning team may reopen its own completed review to change it (Platform may also reopen a recorded decision).
 * Only that review and the final decision are confirmed again; a recorded decision stays in place meanwhile. */
export function canReopen(snapshot: AssessmentSnapshot, access: Pick<DomainAccess, 'platformEdit' | 'securityEdit' | 'financeEdit'>, domain: AssessmentDomain) {
  if (!snapshot.cycle || snapshot.journeyVersion !== 3) return false;
  if (domain === 'decision') return access.platformEdit && Boolean(snapshot.decisionOn) && snapshot.decision === 'completed';
  if (domain === 'platform') return access.platformEdit && snapshot.platform === 'completed';
  if (domain === 'security') return access.securityEdit && snapshot.securityRequired && snapshot.securityChecklist === 'completed';
  return access.financeEdit && snapshot.financeRequired && snapshot.finance === 'completed';
}

/** Stages whose completion is recorded on the review but not yet handed on by the coordinator (usually about a minute).
 * A decision review completed no later than the recorded decision is that decision, not a new one waiting for hand-off
 * (it stays completed while another review is reopened for an update). */
export function handoffStages(snapshot: AssessmentSnapshot, completed: (domain: AssessmentDomain) => { decision: string | null; reviewedOn?: string | null } | null): AssessmentDomain[] {
  return STAGES.filter(domain => {
    const row = completed(domain);
    if (!row || ['completed', 'declined', 'not-required'].includes(stageStatus(snapshot, domain).tone)) return false;
    return !(domain === 'decision' && snapshot.decisionOn && row.reviewedOn && Date.parse(row.reviewedOn) <= Date.parse(snapshot.decisionOn));
  });
}

/** A completed review is handed on by the coordinator in the background (usually about a minute). Until the case
 * summary shows it, the page says what is happening instead of leaving the next stage looking stuck. */
export function handoffMessage(snapshot: AssessmentSnapshot, completed: (domain: AssessmentDomain) => { decision: string | null; reviewedOn?: string | null } | null): string {
  const pending = handoffStages(snapshot, completed);
  if (!pending.length) return '';
  const domain = pending[0];
  const next = domain === 'decision' ? 'the case status and notifications'
    : domain === 'platform' && completed('platform')?.decision !== 'declined' ? [snapshot.securityRequired && 'Security', snapshot.financeRequired && 'Finance'].filter(Boolean).join(' and ') || 'the final decision'
    : domain === 'platform' ? 'the final decision'
    : 'the final decision once the other reviews are complete';
  return `${domain === 'decision' ? 'Final decision' : `${STAGE_LABELS[domain]} review`} recorded. Handing off to ${next}… This usually takes about a minute (up to 4 when several cases are moving) and the page updates by itself.`;
}

/** Delivery (In build / Live) is offered while an approval is in force: the recorded decision approves the case and its
 * status is Approved, In build or Live. A status left at In review by an earlier reassessment waits for re-recording. */
export function deliveryOpen(snapshot: AssessmentSnapshot, lifecycle: number | null) {
  return Boolean(snapshot.decisionOn) && (snapshot.finalDecision === 'accepted' || snapshot.finalDecision === 'conditional')
    && lifecycle !== null && lifecycle >= BASE + 4 && lifecycle <= BASE + 6;
}

/** D6: users in more than one review team start in All teams; others see their own team. */
export function defaultView(access: Pick<DomainAccess, 'platformEdit' | 'securityEdit' | 'financeEdit'>): CaseView {
  const teams = reviewTeams(access);
  return teams.length === 1 ? teams[0] : 'all';
}

export function viewOptions(access: Pick<DomainAccess, 'platformEdit' | 'securityEdit' | 'financeEdit'>): CaseView[] {
  const teams = reviewTeams(access);
  return teams.length > 1 ? ['all', ...teams] : teams.length ? teams : ['all'];
}

export function ownsStage(view: CaseView, domain: AssessmentDomain) {
  return view === 'all' || view === domain || (view === 'platform' && domain === 'decision');
}

/** The stage to open first: the requested one, else the first workable stage in view, else Platform. */
export function defaultFocus(snapshot: AssessmentSnapshot, access: Pick<DomainAccess, 'platformEdit' | 'securityEdit' | 'financeEdit'>, view: CaseView, requested: AssessmentDomain | null): AssessmentDomain {
  if (requested) return requested;
  const workable = STAGES.find(domain => ownsStage(view, domain) && canWork(snapshot, access, domain));
  if (workable) return workable;
  if (view !== 'all') return view === 'platform' && snapshot.platform === 'completed' ? 'decision' : view;
  return 'platform';
}
