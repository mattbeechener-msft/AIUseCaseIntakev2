import assert from 'node:assert/strict';
import test from 'node:test';
import { domainBucket, reviewTeams, workFor } from '../src/v2/redesign/workQueue.ts';
import { applyList, buildColumns, choiceOptions, describeFilter, toListRow, type ListRow } from '../src/v2/redesign/listModel.ts';
import type { AssessmentSnapshot } from '../src/v2/assessmentModel.ts';
import { outcomeList, type UseCaseRecord } from '../src/domain.ts';
import { intakeValue } from '../src/v2/redesign/value.ts';
import { estimateValueType, valueType } from '../src/v2/redesign/valueType.ts';
import type { FinancialCase } from '../src/v2/finance.ts';

const snapshot = (values: Partial<AssessmentSnapshot>): AssessmentSnapshot => ({
  cycle: 'c', requestKey: null, lifecycleStatus: null, journeyVersion: 3, platform: 'completed', platformDecision: 'accepted', finance: 'not-started', financeDecision: null,
  security: null, securityRequired: true, financeRequired: true, securityChecklist: 'not-started', decision: 'not-started', finalDecision: null, decisionSummary: '',
  decisionOn: null, decisionBy: '', counts: { platform: 4, security: 0, finance: 0, decision: 0 }, state: null, completedOn: null, error: '', ...values,
});

test('review teams come from edit rights only', () => {
  assert.deepEqual(reviewTeams({ platformEdit: false, securityEdit: true, financeEdit: true }), ['security', 'finance']);
  assert.deepEqual(reviewTeams({ platformEdit: false, securityEdit: false, financeEdit: false }), []);
});

test('specialist reviews wait for Solutioning, then become ready for their team', () => {
  const waiting = snapshot({ platform: 'in-progress', securityChecklist: 'ready', finance: 'ready' });
  assert.equal(domainBucket(waiting, 'security'), 'waiting');
  assert.equal(workFor(waiting, ['platform']).bucket, 'progress');
  const ready = snapshot({ securityChecklist: 'ready', finance: 'in-progress', counts: { platform: 4, security: 0, finance: 2, decision: 0 } });
  assert.deepEqual(workFor(ready, ['security']), { bucket: 'action', domains: ['security'], primary: 'security', completed: 0 });
  assert.deepEqual(workFor(ready, ['finance']), { bucket: 'progress', domains: ['finance'], primary: 'finance', completed: 2 });
});

test('a multi-team user sees their most urgent work and every active stage at that level', () => {
  const both = snapshot({ securityChecklist: 'ready', finance: 'ready' });
  assert.deepEqual(workFor(both, ['security', 'finance']).domains, ['security', 'finance']);
  assert.equal(workFor(both, ['platform', 'security', 'finance']).bucket, 'action');
});

test('not-required reviews are done, and Solutioning owns the final decision', () => {
  const decision = snapshot({ securityRequired: false, finance: 'completed', decision: 'ready' });
  assert.equal(workFor(decision, ['security']).bucket, 'done');
  assert.deepEqual(workFor(decision, ['platform']).domains, ['decision']);
  assert.equal(workFor(undefined, ['platform']).bucket, 'action');
  assert.equal(workFor(snapshot({}), []).bucket, 'done');
});

test('decided cases are done even without new-style review history', () => {
  assert.equal(workFor(undefined, ['platform'], 726410006).bucket, 'done');
  assert.equal(workFor(snapshot({ platform: 'not-started' }), ['platform'], 726410004).bucket, 'done');
  assert.equal(workFor(snapshot({ securityChecklist: 'ready', decisionOn: '2026-10-01', decision: 'completed' }), ['security']).bucket, 'done');
  assert.equal(workFor(undefined, ['platform'], 726410001).bucket, 'action');
});

test('a decided case with a reopened review is back in the owning team queue', () => {
  const reopened = snapshot({ securityChecklist: 'needs-reassessment', finance: 'completed', decisionOn: '2026-10-01', decision: 'needs-reassessment' });
  assert.deepEqual(workFor(reopened, ['security'], 726410004).domains, ['security']);
  assert.equal(workFor(reopened, ['security'], 726410004).bucket, 'action');
  assert.equal(workFor(reopened, ['finance'], 726410004).bucket, 'done');
});

const record = (values: Partial<UseCaseRecord>): UseCaseRecord => ({
  id: 'id', number: 'AUC-1', title: 'Case', status: 726410002, recommendedTool: 726410003, finalTool: null, urgency: 726410002,
  valueScore: 4, feasibilityScore: 2, valueQuadrant: null, hoursSavedPerMonth: 40, estimatedMonthlyCredits: 30000, creditBand: 726410001,
  forecastRoiPercent: 120.5, createdOn: '2026-10-20T10:00:00Z', connectorSummary: 'SharePoint, Office 365 Outlook', systems: [], raw: { sams_department: 'Finance' },
  ...values,
} as unknown as UseCaseRecord);

test('list rows derive band from the forecast and quadrant from the scores, falling back to the stored quadrant', () => {
  const row = toListRow(record({}));
  assert.equal(row.band, 'Medium');
  assert.equal(row.quadrant, 'strategic');
  assert.deepEqual(row.connectors, ['SharePoint', 'Office 365 Outlook']);
  assert.equal(row.department, 'Finance');
  assert.equal(toListRow(record({ valueQuadrant: 726410000 })).quadrant, 'strategic', 'a manual score change shows before the stored mirror catches up');
  assert.equal(toListRow(record({ valueScore: null, valueQuadrant: 726410000 })).quadrant, 'high-roi');
  assert.equal(toListRow(record({ valueScore: null })).quadrant, null);
});

test('column filters, search and sorting work together', () => {
  const rows: ListRow[] = [
    toListRow(record({ id: 'a', title: 'Alpha', hoursSavedPerMonth: 120, connectorSummary: 'SharePoint', createdOn: '2026-10-30T10:00:00Z' })),
    toListRow(record({ id: 'b', title: 'Beta', hoursSavedPerMonth: 20, valueScore: 4, feasibilityScore: 4, connectorSummary: 'SAP', estimatedMonthlyCredits: 0 })),
    toListRow(record({ id: 'c', title: 'Gamma', hoursSavedPerMonth: null, valueScore: null, createdOn: '2026-08-01T10:00:00Z' })),
  ];
  const columns = buildColumns(false);
  const now = new Date(2026, 10, 2);
  const ids = (list: ListRow[]) => list.map(row => row.id);
  assert.deepEqual(ids(applyList(rows, columns, {}, '', { key: 'hours', dir: -1 }, now)), ['a', 'b', 'c']);
  assert.deepEqual(ids(applyList(rows, columns, { hours: { kind: 'number', op: 'gte', min: 50, max: null } }, '', { key: 'title', dir: 1 }, now)), ['a']);
  assert.deepEqual(ids(applyList(rows, columns, { quadrant: { kind: 'set', values: ['High ROI', 'Not scored'] } }, '', { key: 'title', dir: 1 }, now)), ['b', 'c']);
  assert.deepEqual(ids(applyList(rows, columns, { connectors: { kind: 'set', values: ['SharePoint'] } }, '', { key: 'title', dir: 1 }, now)), ['a', 'c']);
  assert.deepEqual(ids(applyList(rows, columns, { band: { kind: 'set', values: ['Included (about 0)'] } }, '', { key: 'title', dir: 1 }, now)), ['b']);
  assert.deepEqual(ids(applyList(rows, columns, { submitted: { kind: 'date', preset: 'last30', from: '', to: '' } }, '', { key: 'title', dir: 1 }, now)), ['a', 'b']);
  assert.deepEqual(ids(applyList(rows, columns, {}, 'sap', { key: 'title', dir: 1 }, now)), ['b']);
  assert.deepEqual(ids(applyList(rows, columns, {}, '', { key: 'quadrant', dir: 1 }, now)), ['b', 'a', 'c']);
  assert.deepEqual(choiceOptions(rows, columns.find(column => column.key === 'quadrant')!.values!, columns.find(column => column.key === 'quadrant')!.order), [{ key: 'High ROI', count: 1 }, { key: 'Strategic', count: 1 }, { key: 'Not scored', count: 1 }]);
  assert.equal(describeFilter(columns.find(column => column.key === 'hours')!, { kind: 'number', op: 'gte', min: 50, max: null }), '≥ 50 h');
});

test('cases can be sorted and filtered by value that is not redeployable time', () => {
  const rows = [
    toListRow(record({ id: 'time', title: 'Time', forecastAnnualBenefit: 72000, forecastCashAnnualBenefit: 0, forecastCashRoiPercent: -100, benefitFocus: 726410000 })),
    toListRow(record({ id: 'cash', title: 'Cash', forecastAnnualBenefit: 60000, forecastCashAnnualBenefit: 36000, forecastCashRoiPercent: 81.8, benefitFocus: 726410000 })),
    toListRow(record({ id: 'blend', title: 'Blend', forecastAnnualBenefit: 80000, forecastCashAnnualBenefit: 12000, forecastCashRoiPercent: -40, benefitFocus: 726410002 })),
    toListRow(record({ id: 'nsat', title: 'NSAT', forecastAnnualBenefit: 20000, forecastCashAnnualBenefit: 0, forecastCashRoiPercent: null, benefitFocus: 726410001 })),
    toListRow(record({ id: 'none', title: 'None', forecastAnnualBenefit: null, forecastCashAnnualBenefit: null, forecastCashRoiPercent: null, benefitFocus: null })),
  ];
  assert.deepEqual(rows.map(row => row.valueType), ['Time savings', 'Cash-led', 'Time + cash', 'Other outcomes', 'Not valued']);
  assert.ok(rows[2].alsoOutcomes && !rows[1].alsoOutcomes);
  const columns = buildColumns(false);
  const ids = (list: ListRow[]) => list.map(row => row.id);
  assert.deepEqual(ids(applyList(rows, columns, {}, '', { key: 'cashRoi', dir: -1 })), ['cash', 'blend', 'time', 'nsat', 'none'], 'unknown cash ROI sorts last');
  assert.deepEqual(ids(applyList(rows, columns, { valueType: { kind: 'set', values: ['Cash-led', 'Time + cash'] } }, '', { key: 'title', dir: 1 })), ['blend', 'cash']);
  assert.deepEqual(ids(applyList(rows, columns, { cashRoi: { kind: 'number', op: 'gte', min: 0, max: null } }, '', { key: 'title', dir: 1 })), ['cash']);
  assert.equal(describeFilter(columns.find(column => column.key === 'cashRoi')!, { kind: 'number', op: 'gte', min: 0, max: null }), '≥ 0%');
  assert.equal(valueType({ focus: null, total: null, cash: 5000 }), 'Cash-led', 'cash with no time value is cash-led');
  assert.equal(valueType({ focus: 'outcomes', total: 90000, cash: 90000 }), 'Other outcomes', "Finance's outcome focus wins");
});

test('Insights classifies estimates the same way from their base forecast', () => {
  const rates = { id: 'r', currency: 'USD', currencyId: 'usd', hourlyRate: 75, agentLicensing: 200, workflowLicensing: 100, creditCostPer1000: 10, workingWeeks: 48, conservativeReduction: 25, ambitiousIncrease: 25, reviewed: true };
  const item = { focus: 'efficiency', focusConfirmed: true, hoursMonthly: 10, cashMonthly: 1000, hourlyOverride: null, currencyId: 'usd', template: 'agent', licensingOverride: null, creditsMonthly: null, consumptionOverride: null, otherMonthly: 0, investment: 1000, actuals: [], outcomes: [] } as unknown as FinancialCase;
  assert.equal(estimateValueType(item, rates), 'Cash-led', '12,000 cash vs 9,000 of time');
  assert.equal(estimateValueType({ ...item, cashMonthly: 100 }, rates), 'Time + cash');
  assert.equal(estimateValueType({ ...item, focusConfirmed: false, cashMonthly: 0 }, rates), 'Time savings', 'unconfirmed focus is not treated as outcomes');
  assert.equal(estimateValueType({ ...item, focus: 'outcomes' }, rates), 'Other outcomes');
});

test('intake value shows redeployable hours and economic benefit before any cost figures', () => {
  assert.deepEqual(intakeValue({ hoursSavedPerMonth: 160, forecastAnnualBenefit: 144000 }), { hoursMonth: 160, hoursYear: 1920, benefitMonth: 12000, benefitYear: 144000 });
  assert.deepEqual(intakeValue({ hoursSavedPerMonth: null, forecastAnnualBenefit: null }), { hoursMonth: null, hoursYear: null, benefitMonth: null, benefitYear: null });
  const row = toListRow(record({ forecastAnnualBenefit: 144000, forecastRoiPercent: null }));
  assert.equal(row.benefit, 144000);
  assert.equal(row.roi, null);
});

test('benefits captured in the chat are read safely from their JSON list, or from prose', () => {
  assert.deepEqual(outcomeList('["Fewer keying errors", "  Faster supplier payments ", 3, ""]'), ['Fewer keying errors', 'Faster supplier payments']);
  assert.deepEqual(outcomeList('About 25 hours a month saved; roughly $8,000 a month of duplicate payments avoided.\nNeeded within 3 months'), ['About 25 hours a month saved', 'roughly $8,000 a month of duplicate payments avoided.', 'Needed within 3 months']);
  assert.deepEqual(outcomeList('[not json'), []);
  assert.deepEqual(outcomeList(undefined), []);
});
