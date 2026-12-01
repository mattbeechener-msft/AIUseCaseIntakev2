import assert from 'node:assert/strict';
import test from 'node:test';
import { portfolioFixture } from '../src/v2/portfolio.fixture.ts';
import { forecast, portfolio, realizedPortfolio, years, type FinancialCase } from '../src/v2/finance.ts';

const { items, rates, cutoff } = portfolioFixture;
const close = (value: number | null, expected: number) => assert.ok(value !== null && Math.abs(value - expected) < 1e-8, `${value} != ${expected}`);

test('Programme headline reconciles all 13 complete business cases exactly', () => {
  const total = portfolio(items, rates);
  assert.equal(total.modeled, 13);
  assert.equal(total.hours, 9744);
  assert.equal(total.capacity, 765840);
  assert.equal(total.cash, 29400);
  assert.equal(total.benefit, 795240);
  assert.equal(total.project, 276000);
  assert.equal(total.operating, 102600);
  assert.equal(total.cost, 378600);
  assert.equal(total.net, 416640);
  close(total.roi, 416640 / 378600);
});
test('Conservative and ambitious shift only hours/capacity, not cash, costs or actuals', () => {
  const base = portfolio(items, rates); const low = portfolio(items, rates, 'conservative'); const high = portfolio(items, rates, 'ambitious');
  assert.equal(low.hours, 7308); assert.equal(high.hours, 12180);
  assert.equal(low.capacity, 574380); assert.equal(high.capacity, 957300);
  assert.equal(low.cost, base.cost); assert.equal(high.cost, base.cost);
  assert.equal(low.cash, base.cash); assert.equal(high.cash, base.cash);
  assert.equal(realizedPortfolio(items, rates, cutoff).reported, 14);
});
test('High-volume invoice processing leads ROI; complex legacy and accessibility cases are not artificially boosted', () => {
  const rows = items.map(item => ({ item, value: forecast(item, rates) })).sort((a, b) => (b.value.roi ?? -Infinity) - (a.value.roi ?? -Infinity));
  assert.equal(rows[0].item.title, 'Invoice exception triage and coding');
  assert.ok((forecast(items.find(item => item.title === 'Legacy casework cross-system assistance')!, rates).roi ?? 0) < 0);
  assert.ok((forecast(items.find(item => item.title === 'Accessible and plain-language guidance')!, rates).roi ?? 0) < 0);
});
test('Finance leads department ROI and the calculation is based on money totals', () => {
  const departments = [...new Set(items.map(item => item.department))].map(department => ({
    department, value: portfolio(items.filter(item => item.department === department), rates),
  })).sort((a, b) => (b.value.roi ?? -Infinity) - (a.value.roi ?? -Infinity));
  assert.equal(departments[0].department, 'Finance');
  const service = departments.find(row => row.department === 'Service delivery')!;
  assert.equal(service.value.benefit, 168600); assert.equal(service.value.cost, 65100);
  close(service.value.roi, 103500 / 65100);
});
test('One unvalidated service-desk month blocks overall realized ROI without treating it as zero performance', () => {
  const actual = realizedPortfolio(items, rates, cutoff);
  assert.equal(actual.rows.length, 5); assert.equal(actual.expected, 15); assert.equal(actual.reported, 14);
  assert.equal(actual.complete, false); assert.equal(actual.roi, null); assert.equal(actual.attainment, null);
  assert.equal(actual.benefit, 82810); assert.equal(actual.cost, 82080);
  assert.equal(actual.rows.filter(row => !row.value.complete)[0].item.title, 'Service desk request classification');
});
test('Completing that report yields the exact cumulative benefit/cost/net and current-Base realization', () => {
  const completed: FinancialCase[] = structuredClone(items);
  completed.find(item => item.title === 'Service desk request classification')!.actuals[2].validated = true;
  const actual = realizedPortfolio(completed, rates, cutoff);
  assert.equal(actual.complete, true); assert.equal(actual.reported, 15);
  assert.equal(actual.benefit, 90010); assert.equal(actual.cost, 82840); assert.equal(actual.net, 7170);
  assert.equal(actual.target, 111540); close(actual.roi, 7170 / 82840); close(actual.attainment, 90010 / 111540);
});
test('Unknown and zero-cost UAT inputs remain honest; original snapshot is not mutated', () => {
  const unknown: FinancialCase[] = structuredClone(items); unknown[0].investment = null;
  assert.equal(portfolio(unknown, rates).roi, null);
  const zero = { ...items[0], investment: 0, licensingOverride: 0, consumptionOverride: 0, otherMonthly: 0 };
  assert.equal(forecast(zero, rates).roi, null);
  assert.equal(portfolio(items, rates).net, 416640);
});
test('One-time project costs appear once, while nonmonetary outcome wording never changes returns', () => {
  const item: FinancialCase = structuredClone(items[0]);
  const before = forecast(item, rates).roi;
  item.outcomes[0].baselineTarget = 'NSAT 62 to 90; broader service outcomes, not automatic dollar value.';
  assert.equal(forecast(item, rates).roi, before);
  assert.deepEqual(years(item, rates).map(row => row.cost), [31000, 9000, 9000]);
});
