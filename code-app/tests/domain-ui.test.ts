import assert from 'node:assert/strict';
import test from 'node:test';
import { Status } from '../src/domain.ts';
import { caseViews, inCaseView } from '../src/v2/caseViews.ts';
import { colorCategories, categoryColor } from '../src/v2/chartPalette.ts';
import { securitySummary, inRegistryScope, inReviewQueue } from '../src/v2/securitySummary.ts';
import { SECURITY_BASE as B, type SecurityData, type SecurityReview } from '../src/v2/security.ts';

const review = (id: string, status: number, createdOn = '2026-10-01'): SecurityReview => ({ id, number: id, useCaseId: 'case', status, blocked: false, requiresReview: true, summary: '', guardrails: '', conditions: '', rules: '', reviewer: '', decisionDate: '', createdOn });
function data(): SecurityData {
  return {
    classes: [], assessments: [], rules: [], requests: [],
    reviews: [review('current', B + 6, '2026-10-15'), review('old', B + 7, '2026-10-01')],
    connectors: [
      { id: 'verified', name: 'Verified', apiName: 'api', status: B, floorId: null, type: null, verified: true, documentation: '', source: '', rationale: '' },
      { id: 'seed', name: 'Seed', apiName: 'api2', status: B, floorId: null, type: null, verified: false, documentation: '', source: 'Seed', rationale: '' },
      { id: 'proposed', name: 'Proposed', apiName: 'api3', status: B + 1, floorId: null, type: null, verified: false, documentation: '', source: '', rationale: '' },
    ],
  };
}

test('Use-case quick views retain exact existing lifecycle semantics', () => {
  assert.equal(caseViews.length, 5);
  assert.equal(inCaseView(Status.Draft, 'new'), false);
  assert.equal(inCaseView(Status.Submitted, 'new'), true);
  for (const status of [Status.InReview, Status.NeedsInfo, Status.InBuild]) assert.equal(inCaseView(status, 'progress'), true);
  assert.equal(inCaseView(Status.InBuild, 'approved'), false);
  assert.equal(inCaseView(Status.Live, 'approved'), true);
  assert.equal(inCaseView(Status.Declined, 'declined'), true);
});
test('Category colors are stable across chart reordering and share declared overrides', () => {
  const a = colorCategories([{ label: 'SAP' }, { label: 'SharePoint' }]);
  const b = colorCategories([{ label: 'SharePoint' }, { label: 'SAP' }]);
  assert.equal(a[0].color, b[1].color);
  assert.equal(categoryColor('sap'), categoryColor('SAP'));
  assert.equal(colorCategories([{ label: 'Tool' }], { Tool: 'var(--chart-green)' })[0].color, 'var(--chart-green)');
});
test('Security dashboard uses one current review per case, not historical decision totals', () => {
  const result = securitySummary(data(), ['case', 'unassessed']);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.conditional, 1);
  assert.equal(result.rejected, 0);
  assert.equal(result.unassessed, 1);
});
test('Registry approvals require both Approved status and customer human verification', () => {
  const result = securitySummary(data(), ['case']);
  assert.equal(result.verifiedConnectors, 1);
  assert.equal(result.proposedConnectors, 1);
  assert.equal(result.unverifiedConnectors, 2);
  assert.equal(inRegistryScope(data().connectors[1], 'verified'), false);
});
test('Dashboard drilldowns do not count unassessed cases as pending review or blocked as approved', () => {
  assert.equal(inReviewQueue(undefined, 'pending'), false);
  const blocked = { ...review('blocked', B + 5), blocked: true };
  assert.equal(inReviewQueue(blocked, 'approved'), false);
  assert.equal(inReviewQueue(blocked, 'blocked'), true);
});
