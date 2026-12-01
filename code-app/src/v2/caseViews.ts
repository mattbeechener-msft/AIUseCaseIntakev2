import { Status, type UseCaseRecord } from '../domain.ts';
import { BASE, type AssessmentSnapshot, type ReviewState } from './assessmentModel.ts';
import type { GlyphName } from './Icons.tsx';

export const newestCaseFirst = (a: UseCaseRecord, b: UseCaseRecord) => (b.createdOn ?? '').localeCompare(a.createdOn ?? '') || a.id.localeCompare(b.id);

export type CaseView = 'all' | 'new' | 'progress' | 'approved' | 'declined';
export const caseViews = [
  { id: 'all', label: 'All', icon: 'list' },
  { id: 'new', label: 'New', icon: 'new' },
  { id: 'progress', label: 'In progress', icon: 'progress' },
  { id: 'approved', label: 'Approved', icon: 'check' },
  { id: 'declined', label: 'Declined', icon: 'decline' },
] as const;

export function inCaseView(status: number | null, view: CaseView) {
  if (view === 'new') return status === Status.Submitted;
  if (view === 'progress') return status === Status.InReview || status === Status.NeedsInfo || status === Status.InBuild;
  if (view === 'approved') return status === Status.Approved || status === Status.Live;
  if (view === 'declined') return status === Status.Declined;
  return true;
}

export interface CaseFilters {
  query: string;
  view: CaseView;
  status: number | 'all';
  tool: number | 'all';
  credit: number | 'all';
  audience: number | 'all';
  page: number;
}
export const defaultCaseFilters: CaseFilters = { query: '', view: 'all', status: 'all', tool: 'all', credit: 'all', audience: 'all', page: 1 };

export function filterUseCases(records: UseCaseRecord[], filters: CaseFilters) {
  const query = filters.query.trim().toLowerCase();
  return records.filter(record => inCaseView(record.status, filters.view))
    .filter(record => !query || [record.title, record.number ?? '', record.submitterEmail, record.problemStatement ?? ''].join(' ').toLowerCase().includes(query))
    .filter(record => filters.status === 'all' || record.status === filters.status)
    .filter(record => filters.tool === 'all' || record.recommendedTool === filters.tool)
    .filter(record => filters.credit === 'all' || record.creditBand === filters.credit)
    .filter(record => filters.audience === 'all' || record.audience === filters.audience)
    .sort(newestCaseFirst);
}

export type ReviewQueueView = 'all' | 'ready' | 'in-progress' | 'needs-information' | 'completed' | 'waiting' | 'not-required';
export const reviewQueueViews: readonly { id: ReviewQueueView; label: string; icon: GlyphName }[] = [
  { id: 'all', label: 'All', icon: 'list' },
  { id: 'ready', label: 'Ready', icon: 'new' },
  { id: 'in-progress', label: 'In progress', icon: 'progress' },
  { id: 'needs-information', label: 'Needs information', icon: 'help' },
  { id: 'completed', label: 'Completed', icon: 'check' },
  { id: 'waiting', label: 'Waiting for Solutioning', icon: 'clock' },
  { id: 'not-required', label: 'Not required', icon: 'lock' },
];
export type ReviewTone = 'neutral' | 'ready' | 'progress' | 'warning' | 'approved' | 'declined';
export interface ReviewQueueSummary { state: ReviewState; required: boolean; label: string; tone: ReviewTone; icon: GlyphName; completedSteps: number | null }

export function reviewQueueSummary(snapshot: AssessmentSnapshot, domain: 'security' | 'finance'): ReviewQueueSummary {
  const required = domain === 'security' ? snapshot.securityRequired : snapshot.financeRequired;
  const value = domain === 'security' ? snapshot.securityChecklist : snapshot.finance;
  const state: ReviewState = !required || value === 'not-pursued' ? 'not-pursued' : snapshot.platform !== 'completed' ? 'not-started' : value;
  const base = { state, required, completedSteps: required && state !== 'not-pursued' ? snapshot.counts[domain] : null };
  if (!required) return { ...base, label: 'Not required', tone: 'neutral', icon: 'lock' };
  if (state === 'not-pursued') return { ...base, label: 'Not pursued', tone: 'neutral', icon: 'flag' };
  if (state === 'not-started') return { ...base, label: 'Waiting for Solutioning', tone: 'neutral', icon: 'clock' };
  if (state === 'ready') return { ...base, label: 'Ready for review', tone: 'ready', icon: 'new' };
  if (state === 'in-progress') return { ...base, label: 'In progress', tone: 'progress', icon: 'progress' };
  if (state === 'needs-information') return { ...base, label: 'Needs information', tone: 'warning', icon: 'help' };
  if (state === 'needs-reassessment') return { ...base, label: 'Needs reassessment', tone: 'warning', icon: 'alert' };
  if (domain === 'security' && snapshot.security === BASE + 8) return { ...base, label: 'Approved / monitoring', tone: 'approved', icon: 'clock' };
  const outcome = domain === 'finance' ? snapshot.financeDecision : snapshot.security === BASE + 5 ? 'accepted' : snapshot.security === BASE + 6 ? 'conditional' : snapshot.security === BASE + 7 ? 'declined' : snapshot.security === BASE ? 'not-applicable' : null;
  if (outcome === 'accepted') return { ...base, label: 'Approved', tone: 'approved', icon: 'check' };
  if (outcome === 'conditional') return { ...base, label: 'Approved with conditions', tone: 'warning', icon: 'flag' };
  if (outcome === 'declined') return { ...base, label: 'Declined', tone: 'declined', icon: 'decline' };
  if (outcome === 'not-applicable') return { ...base, label: 'Not applicable', tone: 'neutral', icon: 'help' };
  return { ...base, label: 'Outcome unavailable', tone: 'warning', icon: 'alert' };
}

export function inReviewQueue(summary: ReviewQueueSummary, view: ReviewQueueView) {
  if (view === 'all') return true;
  if (view === 'ready') return summary.state === 'ready' || summary.state === 'needs-reassessment';
  if (view === 'waiting') return summary.state === 'not-started';
  if (view === 'not-required') return !summary.required;
  return summary.state === view;
}
