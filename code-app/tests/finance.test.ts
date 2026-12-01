import assert from 'node:assert/strict';
import test from 'node:test';
import { forecast, portfolio, measured, realizedPortfolio, validateActual, years, lastClosedMonth, currentMonth, acceptedOutcomes, benefitFocus, benefitWrites, DEFAULT_EVIDENCE, DEFAULT_MEASURE, hoursAdjustmentProblem, usableHours, type BusinessOutcome, type FinancialCase, type OrganizationRates } from '../src/v2/finance.ts';
import { LICENSING_HELP, NO_CASH_TIP, PAYBACK_NOT_REACHED, actualsTip, caseTip, cashRoiTip, paybackTip, portfolioTip, realizedTip } from '../src/v2/unavailableTips.ts';
import { baseCurrency, defaultCreditPrice } from '../src/v2/currencyDefaults.ts';

const rates = (): OrganizationRates => ({ id: 'config', currency: 'USD', currencyId: 'usd', hourlyRate: 75, agentLicensing: 250, workflowLicensing: 100, creditCostPer1000: 10, workingWeeks: 46, conservativeReduction: 25, ambitiousIncrease: 25, reviewed: true });
const sample = (): FinancialCase => ({
  id: 'permit', number: 'AUC-001', title: 'Permit intake', department: 'Service delivery', status: 'Live',
  template: 'agent', focus: 'mixed', hoursMonthly: 80, cashMonthly: 100, hourlyOverride: null, licensingOverride: null,
  creditsMonthly: 15000, consumptionOverride: null, consumptionReviewed: true, otherMonthly: 0,
  investment: 15000, actualInvestment: 15000, actualInvestmentMonth: '2026-06', goLiveMonth: '2026-07', currencyId: 'usd',
  actuals: [55, 60, 65].map((hours, i) => ({ id: `month-${i}`, useCaseId: 'permit', month: `2026-0${7 + i}`, hours, cash: 100, licensing: 250, consumption: [180, 190, 170][i], other: 0, hourlyRate: 75, validated: true, evidence: 'Verified sample', currencyId: 'usd' })), outcomes: [],
});
const close = (actual: number | null, expected: number) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('Base preserves entered usable hours and separates annual capacity from cashable benefit', () => {
  const result = forecast(sample(), rates());
  assert.equal(result.hours, 960); assert.equal(result.capacity, 72000); assert.equal(result.cash, 1200);
  assert.equal(result.benefit, 73200); assert.equal(result.project, 15000); assert.equal(result.operating, 4800);
  assert.equal(result.cost, 19800); assert.equal(result.net, 53400); close(result.roi, 53400 / 19800);
  close(result.payback, 15000 / 5700);
});
test('Finance adjusted hours drive the business case; blank keeps the Solutioning estimate', () => {
  const adjusted = { ...sample(), hoursOverride: 40, hoursOverrideReason: 'Pilot timings' };
  assert.equal(usableHours(adjusted), 40);
  assert.equal(usableHours({ ...adjusted, hoursOverride: 0 }), 0, 'zero is a real adjustment, not blank');
  assert.equal(usableHours({ ...adjusted, hoursOverride: null }), 80);
  assert.equal(usableHours(sample()), 80);
  const result = forecast(adjusted, rates());
  assert.equal(result.hours, 480); assert.equal(result.benefit, 37200); close(result.roi, (37200 - 19800) / 19800);
  assert.equal(benefitFocus({ hoursMonthly: 0, cashMonthly: 0, hoursOverride: 10 }, [{ id: '1', useCaseId: 'permit', name: 'Faster', baselineTarget: '', latest: '', ownerEvidence: '', status: 'approved', origin: 'intake' }]), 'mixed');
});
test('A Finance hours adjustment needs whole hours and a reason', () => {
  assert.equal(hoursAdjustmentProblem(null, ''), '');
  assert.equal(hoursAdjustmentProblem(undefined, undefined), '');
  assert.equal(hoursAdjustmentProblem(120, 'Pilot timings'), '');
  assert.match(hoursAdjustmentProblem(120, '  '), /reason/);
  assert.match(hoursAdjustmentProblem(12.5, 'Pilot timings'), /whole/);
  assert.match(hoursAdjustmentProblem(-1, 'Pilot timings'), /whole/);
});
test('Cash ROI applies only when there is a cash benefit: a time-only case has none, not -100%', () => {
  close(forecast(sample(), rates()).cashRoi, (1200 - 19800) / 19800);
  assert.equal(forecast({ ...sample(), cashMonthly: 0 }, rates()).cashRoi, null);
  assert.equal(forecast({ ...sample(), cashMonthly: null }, rates()).cashRoi, null);
});
test('Consumption comes from the existing credit forecast, unless explicitly overridden', () => {
  const item = sample(); assert.equal(forecast(item, rates()).consumption, 150);
  item.consumptionOverride = 200; assert.equal(forecast(item, rates()).consumption, 200);
});
test('An unknown credit price is not silently a zero-cost licence or free consumption', () => {
  const config = rates(); config.creditCostPer1000 = null;
  const result = forecast(sample(), config);
  assert.equal(result.consumption, null); assert.equal(result.cost, null); assert.equal(result.net, null); assert.equal(result.roi, null);
});
test('Time-only sensitivity never changes costs, cashable benefits or actual observations', () => {
  const low = forecast(sample(), rates(), 'conservative'); const high = forecast(sample(), rates(), 'ambitious');
  assert.equal(low.hours, 720); assert.equal(high.hours, 1200); assert.equal(low.cash, high.cash); assert.equal(low.cost, high.cost);
  assert.equal(measured(sample(), rates(), '2026-09').benefit, 13800);
});
test('Portfolio hours and capacity use a saved-hours weighted employee valuation', () => {
  const other = sample(); other.id = 'second'; other.hourlyOverride = 100;
  const result = portfolio([sample(), other], rates());
  assert.equal(result.hours, 1920); assert.equal(result.capacity, 168000); assert.equal(result.weightedHourlyRate, 87.5);
});
test('Unknown implementation costs preserve known capacity but withhold whole-portfolio net and ROI', () => {
  const item = sample(); item.investment = null;
  const result = portfolio([item], rates());
  assert.equal(result.hours, 960); assert.equal(result.capacity, 72000); assert.equal(result.cost, null); assert.equal(result.roi, null);
});
test('Unknown staff valuation is not a falsely low weighted hourly rate or zero capacity value', () => {
  const config = rates(); config.hourlyRate = null;
  const item = sample();
  const result = portfolio([item], config);
  assert.equal(result.hours, 960); assert.equal(result.capacity, null); assert.equal(result.weightedHourlyRate, null);
});
test('Known hours retain their capacity subtotal when another initiative has no time estimate', () => {
  const unknown = sample(); unknown.hoursMonthly = null;
  const result = portfolio([sample(), unknown], rates());
  assert.equal(result.hours, 960); assert.equal(result.capacity, 72000); assert.equal(result.capacityCovered, 1);
  assert.equal(result.weightedHourlyRate, 75); assert.equal(result.benefit, null); assert.equal(result.roi, null);
});
test('Future actual cutoffs are rejected even if there are no live cases', () => {
  assert.throws(() => realizedPortfolio([], rates(), currentMonth()), /completed/);
});
test('ROI is a ratio of summed dollars, not a mean of individual percentages', () => {
  const other = sample(); other.investment = 1000; other.hoursMonthly = 40;
  const result = portfolio([sample(), other], rates());
  close(result.roi, ((73200 + 37200) - (19800 + 5800)) / (19800 + 5800));
});
test('Zero cost denominators yield no infinity; nonpositive monthly net has no modeled payback', () => {
  const item = sample(); item.investment = 0; item.licensingOverride = 0; item.consumptionOverride = 0;
  assert.equal(forecast(item, rates()).roi, null);
  item.hoursMonthly = 0; item.cashMonthly = 0;
  assert.equal(forecast(item, rates()).payback, null);
});
test('Other business outcomes do not change financial ROI', () => {
  const item = sample(); const before = forecast(item, rates());
  item.outcomes.push({ id: 'nsat', useCaseId: item.id, name: 'Revenue / satisfaction', baselineTarget: '$1m or NSAT 80', latest: 'Reported', ownerEvidence: 'Finance review' });
  assert.equal(forecast(item, rates()).roi, before.roi);
});
test('Actual costs include initial project investment once and historical month rates', () => {
  const item = sample(); const result = measured(item, rates(), '2026-09');
  assert.equal(result.hours, 180); assert.equal(result.cash, 300); assert.equal(result.capacity, 13500);
  assert.equal(result.project, 15000); assert.equal(result.operating, 1290); assert.equal(result.cost, 16290);
  close(result.roi, (13800 - 16290) / 16290);
  const config = rates(); config.hourlyRate = 200; assert.equal(measured(item, config, '2026-09').capacity, 13500);
});
test('A missing, foreign-currency or unvalidated month prevents overall ROI', () => {
  const item = sample(); item.actuals[1].validated = false;
  assert.equal(measured(item, rates(), '2026-09').roi, null);
  item.actuals[1].validated = true; item.actuals[1].currencyId = 'cad';
  assert.equal(measured(item, rates(), '2026-09').missingMonths.join(','), '2026-08');
});
test('Duplicate monthly evidence is an explicit data error, not double-counted savings', () => {
  const item = sample(); item.actuals.push({ ...item.actuals[0], id: 'duplicate' });
  assert.throws(() => measured(item, rates(), '2026-09'), /Duplicate/);
});
test('Same-period realization compares matching current Base months, not annual benefit to partial actuals', () => {
  const result = realizedPortfolio([sample()], rates(), '2026-09');
  assert.equal(result.target, 18300); close(result.attainment, 13800 / 18300);
});
test('Unknown project investment can withhold financial ROI without hiding validated benefit realization', () => {
  const item = sample(); item.actualInvestment = null;
  const result = realizedPortfolio([item], rates(), '2026-09');
  assert.equal(result.roi, null); close(result.attainment, 13800 / 18300);
});
test('Year 1 includes implementation; Years 2 and 3 repeat only annual operating costs', () => {
  assert.deepEqual(years(sample(), rates()).map(row => row.cost), [19800, 4800, 4800]);
});
test('Foreign currency forecast amounts are not relabelled as reporting currency', () => {
  const item = sample(); item.currencyId = 'cad';
  assert.equal(forecast(item, rates()).currencyValid, false); assert.equal(forecast(item, rates()).roi, null);
});
test('Only completed months with evidence can be validated as actuals', () => {
  const item = sample(); const actual = { ...item.actuals[0] };
  assert.doesNotThrow(() => validateActual(actual, item, rates()));
  actual.month = currentMonth(); assert.throws(() => validateActual(actual, item, rates()), /completed/);
  actual.month = lastClosedMonth(); actual.evidence = ''; assert.throws(() => validateActual(actual, item, rates()), /evidence/);
});

test('A blank ROI explains what is missing and, for licensing, where to set up the monthly cost', () => {
  const noDefault = { ...rates(), agentLicensing: null };
  const tip = caseTip(sample(), noDefault);
  assert.match(tip, /monthly licensing cost \(no organization default is set for agents\)/);
  assert.ok(tip.includes(LICENSING_HELP), 'guides the user to Configuration › Finance defaults');
  assert.ok(!caseTip({ ...sample(), investment: null }, rates()).includes(LICENSING_HELP), 'no licensing help when licensing is set');
  assert.match(caseTip({ ...sample(), investment: null }, rates()), /one-time project investment \(Finance › Investment & recommendation\)/);
  assert.match(caseTip({ ...sample(), investment: 0, otherMonthly: 0, creditsMonthly: 0, licensingOverride: 0 }, rates()), /first-year cost is 0/);
  assert.match(caseTip(null, rates()), /Finance has not completed this business case/);
  const off = caseTip({ ...sample(), investment: null, cashMonthly: null }, rates(), true);
  assert.match(off, /Finance review is not required for this case.*Missing: cash benefit a month \(enter 0 if there is none\); one-time project investment\./);
  assert.ok(!off.includes('Finance ›'), 'no pointer to a Finance step the case does not have');
});
test('Cash ROI and payback say why they are blank rather than naming an input that is present', () => {
  assert.equal(cashRoiTip({ ...sample(), cashMonthly: 0 }, rates()), NO_CASH_TIP);
  assert.match(cashRoiTip({ ...sample(), cashMonthly: null }, rates()), /cash benefit a month/);
  assert.equal(paybackTip({ ...sample(), hoursMonthly: 1, cashMonthly: 0 }, rates()), PAYBACK_NOT_REACHED);
  assert.match(paybackTip({ ...sample(), investment: null }, rates()), /one-time project investment/);
});
test('Portfolio and realized tips count the incomplete cases and the missing check-ins', () => {
  const noDefault = { ...rates(), agentLicensing: null };
  const tip = portfolioTip([sample(), { ...sample(), id: 'b', template: 'workflow' }], noDefault);
  assert.match(tip, /1 of 2 business cases in this view still has missing inputs/);
  assert.match(tip, /1 is missing the monthly licensing cost/);
  assert.match(portfolioTip([], rates()), /no business cases match/);
  const gap = measured({ ...sample(), actuals: sample().actuals.slice(0, 1), actualInvestment: null }, rates(), '2026-09');
  assert.match(actualsTip(gap, '2026-07'), /2026-08, 2026-09; the actual project cost/);
  assert.match(actualsTip(gap, null), /no go-live month/);
  assert.match(realizedTip([], '2026-09'), /no live use cases/);
});
test('Realized cash ROI is blank for a time-only case instead of -100%', () => {
  const timeOnly = { ...sample(), actuals: sample().actuals.map(row => ({ ...row, cash: 0 })) };
  assert.equal(measured(timeOnly, rates(), '2026-09').cashRoi, null);
  assert.equal(realizedPortfolio([timeOnly], rates(), '2026-09').cashRoi, null);
  assert.ok(measured(sample(), rates(), '2026-09').cashRoi !== null);
});
test('Reporting inherits the organization base currency and defaults credits to about a cent each', () => {
  const usd = { transactioncurrencyid: 'usd', isocurrencycode: 'USD', exchangerate: 1.428 };
  const cad = { transactioncurrencyid: 'cad', isocurrencycode: 'CAD', exchangerate: 1 };
  assert.equal(baseCurrency([usd, cad])?.isocurrencycode, 'CAD');
  assert.equal(baseCurrency([{ ...usd, exchangerate: null }])?.isocurrencycode, 'USD', 'a single currency is the base');
  assert.equal(baseCurrency([{ ...usd, exchangerate: 1 }, cad]), null, 'no currency is guessed when two claim the base rate');
  assert.equal(defaultCreditPrice('CAD'), 13.8); assert.equal(defaultCreditPrice('usd'), 10); assert.equal(defaultCreditPrice('EUR'), null);
});

test('saving Finance Benefits approves undecided benefits and writes only declines, edits and additions', () => {
  const intake = (id: string, name: string, status: BusinessOutcome['status']): BusinessOutcome => ({ id, useCaseId: 'case', name, baselineTarget: DEFAULT_MEASURE, latest: '', ownerEvidence: 'From intake.', status, origin: 'intake' });
  const before = [intake('a', 'Faster referrals', ''), intake('b', 'Fewer errors', 'approved'), intake('c', 'Audit trail', 'approved')];
  const draft = [before[0], before[1], { ...before[2], status: 'declined' as const }, { id: '', useCaseId: 'case', name: '  Better staff experience ', baselineTarget: '', latest: '', ownerEvidence: '', status: 'approved' as const, origin: 'finance' }];
  const writes = benefitWrites(before, draft);
  assert.deepEqual(writes.map(row => [row.id, row.status]), [['a', 'approved'], ['c', 'declined'], ['', 'approved']], 'the unchanged approved benefit is not rewritten');
  assert.equal(writes[2].name, 'Better staff experience');
  assert.equal(writes[2].baselineTarget, DEFAULT_MEASURE); assert.equal(writes[2].ownerEvidence, DEFAULT_EVIDENCE);
  assert.deepEqual(benefitWrites(before, [{ ...before[1], name: 'Fewer data-entry errors' }]).map(row => row.name), ['Fewer data-entry errors']);
  assert.deepEqual(acceptedOutcomes(draft).map(row => row.id), ['a', 'b', '']);
});

test('benefit focus follows what Finance accepted instead of a separate selection', () => {
  const benefit: BusinessOutcome = { id: 'a', useCaseId: 'case', name: 'Faster service', baselineTarget: 'x', latest: '', ownerEvidence: 'y', status: 'approved' };
  assert.equal(benefitFocus({ hoursMonthly: 80, cashMonthly: null }, []), 'efficiency');
  assert.equal(benefitFocus({ hoursMonthly: 80, cashMonthly: null }, [benefit]), 'mixed');
  assert.equal(benefitFocus({ hoursMonthly: null, cashMonthly: 0 }, [benefit]), 'outcomes');
  assert.equal(benefitFocus({ hoursMonthly: 80, cashMonthly: null }, [{ ...benefit, status: 'declined' }]), 'efficiency', 'a declined benefit does not count');
});