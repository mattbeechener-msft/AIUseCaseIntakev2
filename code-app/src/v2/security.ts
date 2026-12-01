export const SECURITY_BASE = 726410000;
const B = SECURITY_BASE;
export const reviewStatuses: Record<number, string> = {
  [B]: 'Not required', [B + 1]: 'Triage', [B + 2]: 'Connector assessment', [B + 3]: 'Guardrails',
  [B + 4]: 'Decision', [B + 5]: 'Approved', [B + 6]: 'Approved with conditions', [B + 7]: 'Rejected', [B + 8]: 'Monitor',
};
export const registryStatuses: Record<number, string> = { [B]: 'Approved', [B + 1]: 'Proposed', [B + 2]: 'Unclassified', [B + 3]: 'Blocked', [B + 4]: 'Retired' };
export const conditionLabels = ['Connector floor at or above class', 'Connector not approved in registry', 'Specific connector', 'Connector type', 'Externally facing audience', 'Data sensitivity', 'Write access to system', 'Low AI confidence'];
export const actionLabels = ['Require security review', 'Flag for solutioning review', 'Block', 'Allow without review'];

export interface GovernanceClass { id: string; name: string; code: string; rank: number; description: string }
export interface Connector { id: string; name: string; apiName: string; status: number | null; floorId: string | null; type: number | null; verified: boolean; documentation: string; source: string; rationale: string }
export interface Assessment { id: string; useCaseId: string; connectorId: string | null; requestedClassId: string | null; floorId: string | null; reviewId: string | null; requiresReview: boolean; reason: string; rules: string; error: string; confidence: number | null; evidence: string }
export interface SecurityReview { id: string; number: string; useCaseId: string; status: number | null; blocked: boolean; requiresReview: boolean; summary: string; guardrails: string; conditions: string; rules: string; reviewer: string; decisionDate: string; createdOn?: string; dueDate?: string }
export interface GovernanceRule { id: string; name: string; active: boolean; priority: number; condition: number; value: string; action: number; reason: string; classId: string | null; connectorId: string | null }
export interface DecisionRequest { id: string; reviewId: string; stage: number | null; status: number; message: string; createdOn: string }
export interface SecurityData { classes: GovernanceClass[]; connectors: Connector[]; assessments: Assessment[]; reviews: SecurityReview[]; rules: GovernanceRule[]; requests: DecisionRequest[] }

export function assessPlacement(connector: Connector | null, requestedId: string | null, classes: GovernanceClass[]) {
  const floor = classes.find(item => item.id === connector?.floorId);
  const requested = classes.find(item => item.id === requestedId);
  const reasons: string[] = [];
  let blocked = false;
  if (!connector) reasons.push('No connector registry entry selected.');
  if (connector && (!connector.verified || connector.status !== B)) reasons.push('Customer governance has not verified and approved this connector.');
  if (connector?.status === B + 3 || connector?.status === B + 4) { reasons.push('Connector is blocked or retired in the registry.'); blocked = true; }
  if (!floor) reasons.push('Minimum connector floor is unknown; customer classification is required.');
  if (!requested) reasons.push('Requested environment class is unknown.');
  if (floor && requested && requested.rank < floor.rank) { reasons.push('Requested placement is below the minimum connector floor. Business urgency cannot lower it.'); blocked = true; }
  return { reasons, blocked, valid: !reasons.length, floor, requested };
}

export function decisionBlockers(review: SecurityReview, assessments: Assessment[], data: SecurityData): string[] {
  const rows = assessments.filter(row => row.useCaseId === review.useCaseId);
  const reasons = review.blocked ? ['The review is blocked by an active governance rule.'] : [];
  if (!rows.length) reasons.push('At least one connector assessment is required before approval.');
  for (const row of rows) {
    const connector = data.connectors.find(item => item.id === row.connectorId) ?? null;
    reasons.push(...assessPlacement(connector, row.requestedClassId, data.classes).reasons.map(reason => `${connector?.name ?? 'Unknown connector'}: ${reason}`));
    if (row.error) reasons.push(`Triage failed: ${row.error}`);
  }
  return [...new Set(reasons)];
}
