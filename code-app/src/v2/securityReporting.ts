import type { UseCaseRecord } from '../domain.ts';
import { BASE, decisionLocked, type AssessmentSnapshot } from './assessmentModel';
import type { SecurityReview } from './security';
import { connectorChecks, type CaseConnector, type PolicyConnector } from './connectorPolicy';

export function securityReporting(records: UseCaseRecord[], snapshots: Record<string, AssessmentSnapshot>, plans: CaseConnector[], catalog: PolicyConnector[], reviews: SecurityReview[]) {
  const pendingCatalog = catalog.filter(row => row.approval === 'not-approved' && row.pendingCatalogReview === true);
  const pendingCases = records.filter(record => {
    const snapshot = snapshots[record.id];
    return snapshot?.securityRequired && snapshot.platform === 'completed' && snapshot.platformDecision !== 'declined' && snapshot.securityChecklist !== 'completed' && snapshot.securityChecklist !== 'not-pursued' && !decisionLocked(snapshot);
  });
  const finalApproved = records.filter(record => {
    const snapshot = snapshots[record.id];
    return snapshot?.decision === 'completed' && snapshot.counts.decision === 4 && (snapshot.finalDecision === 'accepted' || snapshot.finalDecision === 'conditional');
  });
  const approvedWithoutReview = finalApproved.filter(record => {
    const snapshot = snapshots[record.id];
    const checks = connectorChecks(plans.filter(row => row.useCaseId === record.id), catalog, snapshot.cycle ?? '');
    return !snapshot.securityRequired && checks.active.length > 0 && checks.active.every(row => row.connector.approval === 'approved-no-review');
  });
  const approvedAfterReview = finalApproved.filter(record => {
    const snapshot = snapshots[record.id];
    const review = reviews.find(row => row.useCaseId === record.id);
    return snapshot.securityRequired && snapshot.securityChecklist === 'completed' && snapshot.counts.security === 4 && (review?.status === BASE + 5 || review?.status === BASE + 6);
  });
  return { pendingCatalog, pendingCases, approvedWithoutReview, approvedAfterReview };
}
