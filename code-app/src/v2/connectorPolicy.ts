import { decisionLocked, type AssessmentSnapshot } from './assessmentModel.ts';

export const connectorApprovals = ['approved-no-review', 'approved-review', 'not-approved', 'always-blocked'] as const;
export type ConnectorApproval = typeof connectorApprovals[number];
export const connectorApprovalLabels: Record<ConnectorApproval, string> = {
  'approved-no-review': 'Approved - No Review Required',
  'approved-review': 'Approved - Review Required',
  'not-approved': 'Not Approved',
  'always-blocked': 'Always blocked',
};
export const connectorApprovalDescriptions: Record<ConnectorApproval, string> = {
  'approved-no-review': 'Pre-approved for use. Other configured case checks still apply.',
  'approved-review': 'The connector is approved, but its access and use need review for this case.',
  'not-approved': 'Security may approve its case-specific use without changing the organization catalog.',
  'always-blocked': 'Cannot be overridden by a case decision. Remove or replace it before recommending approval.',
};
export interface PolicyConnector {
  id: string; name: string; description: string; apiName: string;
  kind: 'standard' | 'custom'; approval: ConnectorApproval; documentation: string;
  aliases: string[]; revision: string; approvalRequirements: string[];
  pendingCatalogReview: boolean; illustrativeOnly: boolean;
}
export type ConnectorOutcome = 'approved' | 'conditional' | 'declined';
export interface ConnectorCaseDecision {
  cycle: string; catalogRevision: string; outcome: ConnectorOutcome;
  conditions: string; reviewer: string; reviewedOn: string;
  acknowledgedRequirements: string[];
}
export interface CaseConnector {
  id: string; useCaseId: string; connectorId: string; cycle: string;
  targetSystem: string; rationale: string; source: 'suggestion' | 'platform';
  included: boolean; removalReason: string; decision: ConnectorCaseDecision | null;
  pending: boolean; processing: string; inputRevision: string;
  /** Why the latest change was not accepted by the confirming flow ('' when accepted or still confirming). */
  rejection?: string;
}
export function connectorReviewRequired(connector: PolicyConnector) {
  return connector.approval === 'approved-review' || connector.approval === 'not-approved';
}
/** The intake suggestions are still on their way. The coordinator writes one per submitted system about a minute after
 * submission, usually after the case page has opened. Once Solutioning has completed its review they were written long
 * ago, so an older case never shows as loading. */
export function suggestionsLoading(snapshot: Pick<AssessmentSnapshot, 'platform'>, preparing: boolean, submittedSystems: number, plans: Pick<CaseConnector, 'source'>[]): boolean {
  if (snapshot.platform === 'completed') return false;
  return preparing || (submittedSystems > 0 && !plans.some(plan => plan.source === 'suggestion'));
}
/** A case decision stays current while it still meets the connector's current policy (mirrors the server plan gate):
 * loosening or re-describing a catalog entry never asks for a new decision; new criteria or a stricter class do. */
export function currentConnectorDecision(plan: CaseConnector, connector: PolicyConnector, cycle: string) {
  const decision = plan.decision?.cycle === cycle ? plan.decision : null;
  const outstanding = connector.approvalRequirements.filter(value => !decision?.acknowledgedRequirements.includes(value));
  if (decision?.outcome === 'approved' && outstanding.length) return null;
  if (decision?.outcome === 'conditional' && outstanding.some(value => !decision.conditions.includes(value))) return null;
  return decision;
}
export function connectorChecks(plans: CaseConnector[], catalog: PolicyConnector[], cycle: string) {
  const active = plans.filter(plan => plan.included).map(plan => {
    const connector = catalog.find(row => row.id === plan.connectorId);
    if (!connector) throw new Error(`The catalog entry for ${plan.targetSystem} is inaccessible or missing.`);
    return { plan, connector, decision: currentConnectorDecision(plan, connector, cycle) };
  });
  return {
    active,
    blocked: active.filter(row => row.connector.approval === 'always-blocked'),
    pending: active.filter(row => row.plan.pending || connectorReviewRequired(row.connector) && !row.decision),
    declined: active.filter(row => row.decision?.outcome === 'declined'),
    conditional: active.filter(row => row.decision?.outcome === 'conditional'),
  };
}
export function connectorApprovalBlockers(plans: CaseConnector[], catalog: PolicyConnector[], cycle: string, requireReviews: boolean) {
  const checks = connectorChecks(plans, catalog, cycle);
  return [
    ...plans.filter(row => row.pending).map(row => `${row.targetSystem}: plan processing is not yet confirmed.`),
    ...checks.blocked.map(row => `${row.connector.name} is always blocked. Remove or replace it.`),
    ...checks.declined.map(row => `${row.connector.name} was declined for this case.`),
    ...(requireReviews ? checks.pending.map(row => `${row.connector.name} needs an accountable case review.`) : []),
  ];
}
export function guidedEditable(snapshot: AssessmentSnapshot) {
  return snapshot.journeyVersion === 3 && !decisionLocked(snapshot);
}
