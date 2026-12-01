import { SECURITY_BASE as B, type Connector, type SecurityData, type SecurityReview } from './security.ts';

export type SecurityQueue = 'all' | 'pending' | 'blocked' | 'approved' | 'conditional' | 'rejected' | 'monitor';
export type RegistryScope = 'all' | 'verified' | 'proposed' | 'unverified';
export type SecuritySection = 'reviews' | 'registry' | 'rules';

export function inReviewQueue(review: SecurityReview | undefined, queue: SecurityQueue) {
  if (queue === 'all') return true;
  if (!review) return false;
  if (queue === 'blocked') return review.blocked;
  if (queue === 'pending') return review.requiresReview && review.status !== null && review.status >= B + 1 && review.status <= B + 4;
  if (queue === 'approved') return review.status === B + 5 && !review.blocked;
  if (queue === 'conditional') return review.status === B + 6 && !review.blocked;
  if (queue === 'rejected') return review.status === B + 7;
  return review.status === B + 8 && !review.blocked;
}

export function inRegistryScope(connector: Connector, scope: RegistryScope) {
  if (scope === 'all') return true;
  if (scope === 'verified') return connector.status === B && connector.verified;
  if (scope === 'proposed') return connector.status === B + 1 || connector.status === B + 2;
  return !connector.verified && connector.status !== B + 3 && connector.status !== B + 4;
}

export function securitySummary(data: SecurityData, useCaseIds: string[]) {
  const visible = new Set(useCaseIds);
  const latest = new Map<string, SecurityReview>();
  for (const row of [...data.reviews].sort((a, b) => (b.createdOn ?? '').localeCompare(a.createdOn ?? ''))) {
    if (visible.has(row.useCaseId) && !latest.has(row.useCaseId)) latest.set(row.useCaseId, row);
  }
  const reviews = [...latest.values()];
  const assessments = data.assessments.filter(row => visible.has(row.useCaseId));
  const reviewIds = new Set(reviews.map(row => row.id));
  return {
    reviews, assessments,
    unassessed: useCaseIds.filter(id => !latest.has(id)).length,
    pending: reviews.filter(row => inReviewQueue(row, 'pending')).length,
    blocked: reviews.filter(row => row.blocked).length,
    approved: reviews.filter(row => inReviewQueue(row, 'approved')).length,
    conditional: reviews.filter(row => inReviewQueue(row, 'conditional')).length,
    rejected: reviews.filter(row => inReviewQueue(row, 'rejected')).length,
    monitoring: reviews.filter(row => inReviewQueue(row, 'monitor')).length,
    triageErrors: assessments.filter(row => row.error).length,
    verifiedConnectors: data.connectors.filter(row => inRegistryScope(row, 'verified')).length,
    proposedConnectors: data.connectors.filter(row => inRegistryScope(row, 'proposed')).length,
    unverifiedConnectors: data.connectors.filter(row => inRegistryScope(row, 'unverified')).length,
    pendingRequests: data.requests.filter(row => reviewIds.has(row.reviewId) && row.status === B).length,
    failedRequests: data.requests.filter(row => reviewIds.has(row.reviewId) && row.status === B + 3).length,
  };
}
