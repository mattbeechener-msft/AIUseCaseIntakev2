import assert from 'node:assert/strict';
import test from 'node:test';
import { costSummary, creditCost, lineAmount, linesTotal, withContingency, type CostLine } from '../src/v2/redesign/costLines.ts';
import { firstOpenStep, setUiStep, uiStepsDone } from '../src/v2/redesign/stepGroups.ts';
import { presetRange, relativeAge } from '../src/v2/redesign/dates.ts';
import { buildFilter, buildOrderBy, connectorClause, filterClause } from '../src/v2/redesign/caseQuery.ts';
import { caseEventKind, caseEventValue, teamKey, TEAM_VALUES } from '../src/v2/redesign/caseEvents.ts';
import { QUADRANTS, QUADRANT_LABELS, priorityFor, quadrantFor, quadrantFromValue, quadrantValue, scoreChangeProblem } from '../src/v2/redesign/quadrant.ts';
import { caseHours } from '../src/v2/redesign/value.ts';

const line = (kind: CostLine['kind'], quantity: number | null, unitCost: number | null): CostLine => ({ id: `${kind}-${quantity}-${unitCost}`, kind, name: kind, quantity, unitCost, sortOrder: 0 });

test('cost lines total licensing monthly and implementation with contingency', () => {
  const lines = [line('licensing', 1, 450), line('licensing', 10, 30), line('implementation', 41, 800), line('implementation', 18, 800)];
  const summary = costSummary(lines, 10);
  assert.equal(summary.licensingMonthly, 750);
  assert.equal(summary.implementationSubtotal, 47200);
  assert.equal(Math.round(summary.implementationTotal ?? 0), 51920);
});
test('an unknown line amount keeps the total unknown instead of treating it as zero', () => {
  assert.equal(lineAmount({ quantity: 3, unitCost: null }), null);
  assert.equal(linesTotal([{ quantity: 1, unitCost: 100 }, { quantity: null, unitCost: 5 }]), null);
  assert.equal(costSummary([], 10).implementationTotal, null);
  assert.equal(withContingency(1000, -5), null);
});
test('credit cost uses the per-1,000 price and keeps zero credits as a real zero', () => {
  assert.equal(creditCost(30000, 12), 360);
  assert.equal(creditCost(0, 10), 0);
  assert.equal(creditCost(30000, null), null);
});

test('security and finance UI steps cover all four stored checklist items', () => {
  assert.deepEqual(uiStepsDone('security', [true, true, false, false]), [true, false]);
  assert.deepEqual(setUiStep('security', [false, false, false, false], 1, true), [false, false, true, true]);
  assert.deepEqual(setUiStep('finance', [true, true, false, false], 2, true), [true, true, true, true]);
  assert.deepEqual(setUiStep('decision', [false, false, false, false], 0, true), [true, true, true, true]);
  assert.equal(firstOpenStep('finance', [true, false, false, false]), 1);
  assert.equal(firstOpenStep('platform', [true, true, true, true]), 3);
  assert.throws(() => setUiStep('security', [false, false, false, false], 2, true));
  assert.throws(() => uiStepsDone('platform', [true, true]));
});

test('date presets are inclusive calendar ranges', () => {
  const now = new Date(2026, 10, 2, 15, 0);
  const [from, to] = presetRange('last30', now);
  assert.equal(from?.getDate(), 4); assert.equal(from?.getMonth(), 9); assert.equal(to?.getDate(), 2);
  const [lastFrom, lastTo] = presetRange('lastMonth', now);
  assert.equal(lastFrom?.getDate(), 1); assert.equal(lastTo?.getDate(), 31); assert.equal(lastTo?.getMonth(), 9);
  assert.equal(relativeAge(new Date(2026, 10, 1), now), 'Yesterday');
  assert.equal(relativeAge(new Date(2026, 9, 2), now), '1 month ago');
});

test('column filters translate to escaped OData', () => {
  assert.equal(filterClause('status', { kind: 'set', values: [726410001] }), 'sams_status eq 726410001');
  assert.equal(filterClause('urgency', { kind: 'set', values: [726410002, 726410003, 726410002] }), '(sams_urgency eq 726410002 or sams_urgency eq 726410003)');
  assert.equal(filterClause('hours', { kind: 'number', op: 'gte', min: 50, max: 999 }), 'sams_forecasthourspermonth ge 50');
  assert.equal(filterClause('roi', { kind: 'number', op: 'between', min: -20, max: 100 }), 'sams_forecastroipercent ge -20 and sams_forecastroipercent le 100');
  assert.equal(filterClause('cashRoi', { kind: 'number', op: 'gte', min: 0, max: null }), 'sams_forecastcashroipercent ge 0');
  assert.deepEqual(buildOrderBy('cashRoi', -1), ['sams_forecastcashroipercent desc', 'createdon desc']);
  assert.equal(filterClause('title', { kind: 'text', text: "O'Brien" }), "(contains(sams_name,'O''Brien') or contains(sams_usecasenumber,'O''Brien'))");
  assert.equal(connectorClause(['SharePoint', 'Office 365 Outlook', 'SharePoint']), "(contains(sams_connectorsummary,'SharePoint') or contains(sams_connectorsummary,'Office 365 Outlook'))");
  assert.equal(filterClause('status', { kind: 'set', values: [] }), null);
  assert.equal(filterClause('credits', { kind: 'number', op: 'gte', min: null, max: null }), null);
});
test('date filters become a half-open createdon range and filters combine with and', () => {
  const now = new Date(2026, 10, 2, 15, 0);
  const clause = filterClause('submitted', { kind: 'date', preset: 'today', from: '', to: '' }, now) ?? '';
  assert.match(clause, /^createdon ge \S+Z and createdon lt \S+Z$/);
  const [start, end] = clause.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g) ?? [];
  assert.equal(new Date(end).getTime() - new Date(start).getTime(), 86400000);
  assert.equal(buildFilter({ status: { kind: 'set', values: [1] }, hours: { kind: 'number', op: 'lte', min: null, max: 10 } }, ['statecode eq 0']), 'statecode eq 0 and sams_status eq 1 and sams_forecasthourspermonth le 10');
  assert.equal(buildFilter({}), undefined);
  assert.deepEqual(buildOrderBy('hours', -1), ['sams_forecasthourspermonth desc', 'createdon desc']);
  assert.deepEqual(buildOrderBy('submitted', 1), ['createdon asc']);
});

test('activity kinds and team choices round-trip to Dataverse option values', () => {
  assert.equal(caseEventKind(caseEventValue('request')), 'request');
  assert.equal(caseEventKind(726410099), null);
  assert.equal(teamKey(TEAM_VALUES.security), 'security');
  assert.equal(teamKey(1), null);
});

test('quadrants follow value and feasibility with 3 or more counting as high', () => {
  assert.equal(quadrantFor(4, 4), 'high-roi');
  assert.equal(quadrantFor(3, 3), 'high-roi');
  assert.equal(quadrantFor(4, 2), 'strategic');
  assert.equal(quadrantFor(3, 2), 'strategic');
  assert.equal(quadrantFor(2, 4), 'tactical');
  assert.equal(quadrantFor(1, 1), 'low-value');
  assert.equal(quadrantFor(null, 4), null);
  assert.equal(quadrantFor(4, 0), null);
  assert.equal(quadrantFor(4, 4, 5), 'low-value');
});
test('manual scores: priority is value x feasibility and a change needs both scores and a reason', () => {
  assert.equal(priorityFor(4, 3), 12);
  assert.equal(priorityFor(5, 5), 25);
  assert.equal(priorityFor(null, 3), null);
  assert.equal(priorityFor(6, 3), null);
  assert.equal(priorityFor(2.5, 3), null);
  assert.equal(scoreChangeProblem(4, 3, 'Needs a new claims integration'), '');
  assert.match(scoreChangeProblem(4, null, 'reason'), /value score and a feasibility score/);
  assert.match(scoreChangeProblem(4, 3, '  '), /reason/);
  assert.equal(caseEventValue('scores'), 726410010);
  assert.equal(caseEventKind(726410010), 'scores');
});
test('lists and the Value pane use the hours the business case uses', () => {
  assert.equal(caseHours({ hoursSavedPerMonth: 160, forecastHoursPerMonth: 120 }), 120);
  assert.equal(caseHours({ hoursSavedPerMonth: 160, forecastHoursPerMonth: null }), 160);
  assert.equal(caseHours({ hoursSavedPerMonth: 160 }), 160);
  assert.equal(filterClause('hours', { kind: 'number', op: 'gte', min: 100, max: null }), 'sams_forecasthourspermonth ge 100');
});
test('stored quadrant values sort High ROI first and filter as a choice', () => {
  assert.deepEqual(QUADRANTS.map(quadrantValue), [726410000, 726410001, 726410002, 726410003]);
  assert.equal(quadrantFromValue(726410001), 'strategic');
  assert.equal(quadrantFromValue(null), null);
  assert.equal(QUADRANT_LABELS['high-roi'], 'High ROI');
  assert.equal(filterClause('quadrant', { kind: 'set', values: [quadrantValue('strategic')] }), 'sams_valuequadrant eq 726410001');
  assert.deepEqual(buildOrderBy('quadrant', 1), ['sams_valuequadrant asc', 'createdon desc']);
});
