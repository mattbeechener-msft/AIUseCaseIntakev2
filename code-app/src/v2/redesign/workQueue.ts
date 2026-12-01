// "My reviews" buckets: what needs the signed-in user's review teams, derived from the assessment snapshot.
import { decisionLocked, type AssessmentDomain, type AssessmentSnapshot, type ReviewState } from '../assessmentModel.ts';
import type { DomainAccess } from '../access.ts';

export type ReviewTeam = 'platform' | 'security' | 'finance';
export type WorkBucket = 'action' | 'progress' | 'waiting' | 'done';
export const WORK_BUCKETS: { id: WorkBucket; label: string }[] = [
  { id: 'action', label: 'Ready for me' }, { id: 'progress', label: 'In progress' },
  { id: 'waiting', label: 'Waiting on others' }, { id: 'done', label: 'Done' },
];
export const DOMAIN_LABELS: Record<AssessmentDomain, string> = { platform: 'Solutioning', security: 'Security', finance: 'Finance', decision: 'Final decision' };
const TEAM_DOMAINS: Record<ReviewTeam, AssessmentDomain[]> = { platform: ['platform', 'decision'], security: ['security'], finance: ['finance'] };
const ORDER: WorkBucket[] = ['action', 'progress', 'waiting', 'done'];

/** Teams the user can review for (edit rights), never more than their privileges allow. */
export function reviewTeams(access: Pick<DomainAccess, 'platformEdit' | 'securityEdit' | 'financeEdit'>): ReviewTeam[] {
  return ([['platform', access.platformEdit], ['security', access.securityEdit], ['finance', access.financeEdit]] as [ReviewTeam, boolean][])
    .filter(([, allowed]) => allowed).map(([team]) => team);
}

export function domainState(snapshot: AssessmentSnapshot | undefined, domain: AssessmentDomain): ReviewState {
  if (!snapshot) return domain === 'platform' ? 'not-started' : 'not-pursued';
  if (domain === 'platform') return snapshot.platform;
  if (domain === 'security') return snapshot.securityRequired ? snapshot.securityChecklist : 'not-pursued';
  if (domain === 'finance') return snapshot.financeRequired ? snapshot.finance : 'not-pursued';
  return snapshot.decision;
}

export function domainBucket(snapshot: AssessmentSnapshot | undefined, domain: AssessmentDomain): WorkBucket {
  const state = domainState(snapshot, domain);
  if (state === 'completed' || state === 'not-pursued') return 'done';
  if (state === 'in-progress' || state === 'needs-information') return 'progress';
  if (state === 'ready' || state === 'needs-reassessment') return domain === 'platform' || snapshot?.platform === 'completed' ? 'action' : 'waiting';
  // Platform starts new submissions; other stages wait until they are prepared.
  return domain === 'platform' ? 'action' : 'waiting';
}

export interface WorkItem { bucket: WorkBucket; domains: AssessmentDomain[]; primary: AssessmentDomain | null; completed: number | null }

// Approved, In build, Live and Declined cases are decided; they need review work only while an update is pending
// (a review or the decision was reopened in the same assessment).
const DECIDED_STATUSES = new Set([726410004, 726410005, 726410006, 726410007]);

/** The user's most urgent work on a case across the teams they belong to. */
export function workFor(snapshot: AssessmentSnapshot | undefined, teams: ReviewTeam[], status: number | null = null): WorkItem {
  const owned = teams.flatMap(team => TEAM_DOMAINS[team]);
  if (!owned.length) return { bucket: 'done', domains: [], primary: null, completed: null };
  const decided = (status !== null && DECIDED_STATUSES.has(status)) || Boolean(snapshot?.decisionOn);
  if (decided && (!snapshot || decisionLocked(snapshot) || !snapshot.decisionOn)) return { bucket: 'done', domains: [], primary: owned[0], completed: null };
  const buckets = owned.map(domain => ({ domain, bucket: domainBucket(snapshot, domain) }));
  const bucket = ORDER.find(candidate => buckets.some(row => row.bucket === candidate)) ?? 'done';
  const domains = buckets.filter(row => row.bucket === bucket && (bucket === 'action' || bucket === 'progress')).map(row => row.domain);
  const primary = domains[0] ?? buckets.find(row => row.bucket === bucket)?.domain ?? null;
  return { bucket, domains, primary, completed: primary && snapshot ? snapshot.counts[primary] ?? null : null };
}
