import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorApprovalBlockers, connectorChecks, currentConnectorDecision, suggestionsLoading, type CaseConnector, type PolicyConnector } from '../src/v2/connectorPolicy.ts';
import { creditAnalysis } from '../src/v2/creditDefaults.ts';
import { portfolioFixture } from '../src/v2/portfolio.fixture.ts';
import type { UseCaseRecord } from '../src/domain.ts';

const catalog = (approval: PolicyConnector['approval'] = 'approved-review'): PolicyConnector => ({ id: 'connector', name: 'Governed API', description: 'Bounded source scope.', apiName: 'governed_api', kind: 'custom', approval, documentation: '', aliases: [], approvalRequirements: ['Confirm a contained environment.'], pendingCatalogReview: false, illustrativeOnly: false, revision: '17590000' });
const plan = (): CaseConnector => ({ id: 'plan', useCaseId: 'case', connectorId: 'connector', cycle: 'cycle', targetSystem: 'Named source', rationale: 'Required read access.', included: true, removalReason: '', source: 'suggestion', pending: false, processing: '', inputRevision: 'input', decision: null });

test('a case decision survives catalog edits that it still satisfies, but not new criteria', () => {
  const row = plan();
  row.decision = { cycle: 'cycle', catalogRevision: '17589999', outcome: 'approved', conditions: '', acknowledgedRequirements: ['Confirm a contained environment.'], reviewer: 'reviewer@example.com', reviewedOn: '2026-10-17' };
  assert.equal(currentConnectorDecision(row, catalog(), 'cycle'), row.decision, 'a newer catalog version alone keeps the decision');
  assert.equal(connectorChecks([row], [catalog()], 'cycle').pending.length, 0);
  const tightened = { ...catalog(), approvalRequirements: ['Confirm a contained environment.', 'Apply a retention label.'] };
  assert.equal(currentConnectorDecision(row, tightened, 'cycle'), null);
  assert.equal(connectorChecks([row], [tightened], 'cycle').pending.length, 1);
});

test('neither a green catalog row nor a case decision hides unconfirmed plan processing', () => {
  const row = { ...plan(), pending: true };
  assert.equal(connectorChecks([row], [catalog('approved-no-review')], 'cycle').pending.length, 1);
  assert.match(connectorApprovalBlockers([row], [catalog('approved-no-review')], 'cycle', true).join(' '), /processing/);
});

test('connector suggestions show as loading until one arrives for the submitted systems, never on a finished review', () => {
  const open = { platform: 'ready' as const };
  assert.equal(suggestionsLoading(open, false, 3, []), true, 'systems submitted, nothing written yet');
  assert.equal(suggestionsLoading(open, false, 3, [{ source: 'platform' }]), true, 'a connector Solutioning added is not a suggestion');
  assert.equal(suggestionsLoading(open, false, 3, [{ source: 'suggestion' }]), false);
  assert.equal(suggestionsLoading(open, false, 0, []), false, 'no systems submitted means no suggestions to wait for');
  assert.equal(suggestionsLoading(open, true, 0, []), true, 'the case is still being set up');
  assert.equal(suggestionsLoading({ platform: 'completed' }, true, 3, []), false);
});

test('always-blocked policy wins over any case approval', () => {
  const row = plan();
  row.decision = { cycle: 'cycle', catalogRevision: '17590000', outcome: 'approved', conditions: '', acknowledgedRequirements: ['Confirm a contained environment.'], reviewer: 'reviewer@example.com', reviewedOn: '2026-10-17' };
  assert.equal(connectorChecks([row], [catalog('always-blocked')], 'cycle').blocked.length, 1);
  assert.match(connectorApprovalBlockers([row], [catalog('always-blocked')], 'cycle', true).join(' '), /always blocked/);
});

test('a conditional case decision must carry unacknowledged criteria verbatim', () => {
  const row = plan();
  row.decision = { cycle: 'cycle', catalogRevision: '17590000', outcome: 'conditional', conditions: 'Pilot first.', acknowledgedRequirements: [], reviewer: 'reviewer@example.com', reviewedOn: '2026-10-17' };
  assert.equal(currentConnectorDecision(row, catalog(), 'cycle'), null);
  row.decision.conditions += ' Confirm a contained environment.';
  assert.equal(currentConnectorDecision(row, catalog(), 'cycle')?.outcome, 'conditional');
});

test('native Finance inherits the Solutioning count and preserves an explicit consumption override', () => {
  const item = { ...portfolioFixture.items[0], consumptionOverride: 125 };
  const record = { estimatedMonthlyCredits: 75000 } satisfies Pick<UseCaseRecord, 'estimatedMonthlyCredits'>;
  const result = creditAnalysis(record, item, { ...portfolioFixture.rates, creditCostPer1000: 10 });
  assert.equal(result.monthlyForecastCost, 750); assert.equal(result.annualForecastCost, 9000);
  assert.equal(result.appliedConsumptionCost, 125); assert.equal(result.inherited, true);
});
