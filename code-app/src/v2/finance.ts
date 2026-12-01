export type Scenario = 'conservative' | 'base' | 'ambitious';
export type BenefitFocus = 'efficiency' | 'outcomes' | 'mixed';
export type Template = 'agent' | 'workflow';

export interface OrganizationRates {
  id: string;
  currency: string;
  currencyId: string;
  hourlyRate: number | null;
  agentLicensing: number | null;
  workflowLicensing: number | null;
  creditCostPer1000: number | null;
  workingWeeks: number;
  conservativeReduction: number;
  ambitiousIncrease: number;
  reviewed: boolean;
  /** Months after go-live when Finance's post-go-live review is due; blank means DEFAULT_REVIEW_MONTHS. */
  reviewMonths?: number | null;
}

/** Finance's single post-go-live review: what a typical month looks like once the case is live. Realized value is these
 * figures times 12, compared with the first-year forecast. */
export interface ActualsReview {
  hours: number | null;
  cash: number | null;
  licensing: number | null;
  consumption: number | null;
  other: number | null;
  hourlyRate: number | null;
  evidence: string;
  /** When the review was recorded; null until Finance records it. */
  reviewedOn: string | null;
}

export interface MonthlyActual {
  id: string;
  useCaseId: string;
  month: string;
  hours: number | null;
  cash: number | null;
  licensing: number | null;
  consumption: number | null;
  other: number | null;
  hourlyRate: number | null;
  validated: boolean;
  evidence: string;
  currencyId: string | null;
}

export type BenefitStatus = '' | 'approved' | 'declined';

/** A qualitative benefit (outside ROI). From the intake chat or added by Finance; Finance approves (the default), declines or edits it. */
export interface BusinessOutcome {
  id: string;
  useCaseId: string;
  name: string;
  baselineTarget: string;
  latest: string;
  ownerEvidence: string;
  status?: BenefitStatus;
  origin?: string;
}

/** Benefits that count for the business case: everything Finance has not declined. */
export const acceptedOutcomes = (outcomes: BusinessOutcome[]) => outcomes.filter(row => row.status !== 'declined');

export const DEFAULT_MEASURE = 'Agree the baseline, target and measurement with Finance during the pilot.';
export const DEFAULT_EVIDENCE = 'Added by Finance during the review. Owner and evidence to be confirmed.';

/** The writes that save Finance's benefit decisions: new and edited benefits, and every benefit not yet decided, which
 * Finance approves by saving. Text is trimmed and blank measures get the standard wording. */
export function benefitWrites(original: BusinessOutcome[], draft: BusinessOutcome[]): BusinessOutcome[] {
  return draft.map(row => ({
    ...row, name: row.name.trim(), baselineTarget: row.baselineTarget.trim() || DEFAULT_MEASURE,
    ownerEvidence: row.ownerEvidence.trim() || DEFAULT_EVIDENCE, status: row.status === 'declined' ? 'declined' as const : 'approved' as const,
  })).filter(row => {
    const before = original.find(item => item.id && item.id === row.id);
    return !before || before.status !== row.status || before.name.trim() !== row.name || before.baselineTarget.trim() !== row.baselineTarget || before.ownerEvidence.trim() !== row.ownerEvidence;
  });
}

/** Benefit focus follows what Finance accepted: time and cash only, qualitative only, or both. */
export function benefitFocus(item: Pick<FinancialCase, 'hoursMonthly' | 'cashMonthly' | 'hoursOverride'>, outcomes: BusinessOutcome[]): BenefitFocus {
  const monetary = (usableHours(item) ?? 0) > 0 || (item.cashMonthly ?? 0) > 0;
  if (!acceptedOutcomes(outcomes).length) return 'efficiency';
  return monetary ? 'mixed' : 'outcomes';
}

/** Usable hours a month in the business case: Finance's adjusted figure when set, else Solutioning's estimate. */
export function usableHours(item: Pick<FinancialCase, 'hoursMonthly' | 'hoursOverride'>): number | null {
  return item.hoursOverride ?? item.hoursMonthly;
}

/** Finance's hours adjustment is a whole number of hours with its reason; blank keeps Solutioning's estimate. */
export function hoursAdjustmentProblem(hours: number | null | undefined, reason: string | null | undefined): string {
  if (hours === null || hours === undefined) return '';
  if (!Number.isInteger(hours) || hours < 0 || hours > 1000000) return 'Enter whole usable hours a month from 0 to 1,000,000.';
  return reason?.trim() ? '' : 'Give the reason for Finance\'s hours adjustment.';
}

export interface FinancialCase {
  id: string;
  number: string;
  title: string;
  department: string;
  cohort?: string | null;
  status: string;
  template: Template;
  focus: BenefitFocus;
  focusConfirmed?: boolean;
  /** Solutioning's usable hours a month (the case field). */
  hoursMonthly: number | null;
  /** Finance's adjusted usable hours for the business case; null keeps Solutioning's estimate. */
  hoursOverride?: number | null;
  hoursOverrideReason?: string;
  cashMonthly: number | null;
  hourlyOverride: number | null;
  licensingOverride: number | null;
  creditsMonthly: number | null;
  consumptionOverride: number | null;
  consumptionReviewed: boolean;
  otherMonthly: number | null;
  investment: number | null;
  actualInvestment: number | null;
  actualInvestmentMonth: string | null;
  goLiveMonth: string | null;
  currencyId: string | null;
  estimateId?: string | null;
  /** Monthly check-ins recorded before the single post-go-live review replaced them; kept as history. */
  actuals: MonthlyActual[];
  review?: ActualsReview | null;
  outcomes: BusinessOutcome[];
}

export const isAmount = (value: number | null): value is number =>
  value !== null && Number.isFinite(value) && value >= 0;

const product = (a: number | null, b: number | null) => a === null || b === null ? null : a * b;
const sum = (values: (number | null)[]) => values.every(isAmount) ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null;
const roi = (benefit: number | null, cost: number | null) => benefit !== null && cost !== null && cost > 0 ? (benefit - cost) / cost : null;

export function monthIndex(month: string): number {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Use a valid reporting month.');
  const [year, period] = month.split('-').map(Number);
  return year * 12 + period - 1;
}

export function monthString(index: number): string {
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
}

export const currentMonth = () => new Date().toISOString().slice(0, 7);
export const lastClosedMonth = () => monthString(monthIndex(currentMonth()) - 1);

export function scenarioFactor(rates: OrganizationRates, scenario: Scenario): number {
  if (scenario === 'base') return 1;
  if (scenario === 'conservative') return 1 - rates.conservativeReduction / 100;
  return 1 + rates.ambitiousIncrease / 100;
}

export function forecast(item: FinancialCase, rates: OrganizationRates, scenario: Scenario = 'base') {
  const currencyValid = !item.currencyId || item.currencyId === rates.currencyId;
  const hourlyRate = item.hourlyOverride ?? rates.hourlyRate;
  const licensing = item.licensingOverride ?? (item.template === 'workflow' ? rates.workflowLicensing : rates.agentLicensing);
  const consumption = item.consumptionOverride ?? product(item.creditsMonthly, rates.creditCostPer1000 === null ? null : rates.creditCostPer1000 / 1000);
  const usable = usableHours(item);
  const hours = usable === null ? null : usable * 12 * scenarioFactor(rates, scenario);
  const capacity = product(hours, hourlyRate);
  const cash = product(item.cashMonthly, 12);
  const benefit = currencyValid ? sum([capacity, cash]) : null;
  const operating = currencyValid ? product(sum([licensing, consumption, item.otherMonthly]), 12) : null;
  const project = currencyValid ? item.investment : null;
  const cost = sum([project, operating]);
  const net = benefit === null || cost === null ? null : benefit - cost;
  const monthlyNet = benefit === null || operating === null ? null : (benefit - operating) / 12;
  return {
    hours, capacity: currencyValid ? capacity : null, cash: currencyValid ? cash : null, hourlyRate,
    licensing, consumption, benefit, operating, project, cost, net,
    roi: roi(benefit, cost), cashRoi: cash !== null && cash > 0 ? roi(cash, cost) : null,
    payback: project !== null && monthlyNet !== null && monthlyNet > 0 ? project / monthlyNet : null,
    complete: benefit !== null && cost !== null, currencyValid,
  };
}

/** Plain-language list of the inputs that stop the forecast from being complete, so reviewers know what to fill in. */
export function missingInputs(item: FinancialCase, rates: OrganizationRates): string[] {
  const missing: string[] = [];
  if (item.currencyId && item.currencyId !== rates.currencyId) missing.push('a currency that matches the reporting currency');
  if (usableHours(item) === null) missing.push('usable hours saved a month (Solutioning › Benefit baseline, or Finance › Benefits)');
  if ((item.hourlyOverride ?? rates.hourlyRate) === null) missing.push('employee cost per hour (Configuration › Finance defaults)');
  if (item.cashMonthly === null) missing.push('cash benefit a month (Finance › Benefits; enter 0 if there is none)');
  const defaultLicensing = item.template === 'workflow' ? rates.workflowLicensing : rates.agentLicensing;
  if (item.licensingOverride === null && defaultLicensing === null) missing.push(`monthly licensing cost (no organization default is set for ${item.template === 'workflow' ? 'workflows' : 'agents'})`);
  if (item.consumptionOverride === null && (item.creditsMonthly === null || rates.creditCostPer1000 === null)) missing.push(item.creditsMonthly === null ? 'monthly credit forecast (Solutioning › Tool & credit forecast)' : 'price per 1,000 credits (Configuration › Finance defaults)');
  if (item.otherMonthly === null) missing.push('other monthly costs (Finance › Running costs; enter 0 if there are none)');
  if (item.investment === null) missing.push('one-time project investment (Finance › Investment & recommendation)');
  return missing;
}

export function portfolio(items: FinancialCase[], rates: OrganizationRates, scenario: Scenario = 'base') {
  const rows = items.map(item => ({ item, value: forecast(item, rates, scenario) }));
  const total = (key: 'benefit' | 'cash' | 'project' | 'operating' | 'cost') => sum(rows.map(row => row.value[key]));
  const hours = rows.reduce((value, row) => value + (row.value.hours ?? 0), 0);
  const valued = rows.filter(row => row.value.capacity !== null);
  const capacity = valued.length ? valued.reduce((total, row) => total + (row.value.capacity ?? 0), 0) : null;
  const valuedHours = valued.reduce((total, row) => total + (row.value.hours ?? 0), 0);
  const benefit = total('benefit'); const cost = total('cost'); const operating = total('operating');
  const project = total('project'); const cash = total('cash');
  const monthlyNet = benefit !== null && operating !== null ? (benefit - operating) / 12 : null;
  return {
    rows, hours, capacity, benefit, cost, operating, project, cash,
    net: benefit === null || cost === null ? null : benefit - cost,
    roi: roi(benefit, cost), cashRoi: cash !== null && cash > 0 ? roi(cash, cost) : null,
    payback: project !== null && monthlyNet !== null && monthlyNet > 0 ? project / monthlyNet : null,
    weightedHourlyRate: valuedHours > 0 && capacity !== null ? capacity / valuedHours : null,
    modeled: rows.filter(row => row.value.complete).length,
    hoursCovered: rows.filter(row => row.value.hours !== null).length,
    capacityCovered: rows.filter(row => row.value.capacity !== null).length,
  };
}

export function measured(item: FinancialCase, rates: OrganizationRates, cutoff: string) {
  if (monthIndex(cutoff) > monthIndex(lastClosedMonth())) throw new Error('Actuals require a completed month.');
  const expected = item.goLiveMonth ? Math.max(0, monthIndex(cutoff) - monthIndex(item.goLiveMonth) + 1) : 0;
  const reports = item.actuals.filter(row => row.month <= cutoff && item.goLiveMonth && row.month >= item.goLiveMonth &&
    row.validated && row.currencyId === rates.currencyId && [row.hours, row.cash, row.licensing, row.consumption, row.other, row.hourlyRate].every(isAmount));
  const reportsByMonth = new Map(reports.map(row => [row.month, row]));
  if (reportsByMonth.size !== reports.length) throw new Error(`Duplicate monthly observations for ${item.number}; resolve the data before claiming ROI.`);
  const missingMonths = item.goLiveMonth ? Array.from({ length: expected }, (_, i) => monthString(monthIndex(item.goLiveMonth ?? cutoff) + i)).filter(month => !reportsByMonth.has(month)) : [];
  const investmentKnown = isAmount(item.actualInvestment) && (item.actualInvestment === 0 || !!item.actualInvestmentMonth) && (!item.currencyId || item.currencyId === rates.currencyId);
  const project = investmentKnown && (item.actualInvestment === 0 || (item.actualInvestmentMonth && item.actualInvestmentMonth <= cutoff)) ? item.actualInvestment ?? 0 : 0;
  const totals = reports.reduce((total, row) => ({
    hours: total.hours + (row.hours ?? 0),
    cash: total.cash + (row.cash ?? 0),
    capacity: total.capacity + (row.hours ?? 0) * (row.hourlyRate ?? 0),
    operating: total.operating + (row.licensing ?? 0) + (row.consumption ?? 0) + (row.other ?? 0),
  }), { hours: 0, cash: 0, capacity: 0, operating: 0 });
  const cost = project + totals.operating; const benefit = totals.capacity + totals.cash;
  const complete = expected > 0 && !missingMonths.length && investmentKnown;
  return {
    ...totals, cost, project, benefit, expected, reported: reports.length, complete, missingMonths, investmentKnown,
    net: complete ? benefit - cost : null, roi: complete ? roi(benefit, cost) : null,
    cashRoi: complete && totals.cash > 0 ? roi(totals.cash, cost) : null,
  };
}

export function realizedPortfolio(items: FinancialCase[], rates: OrganizationRates, cutoff: string) {
  if (monthIndex(cutoff) > monthIndex(lastClosedMonth())) throw new Error('Actuals require a completed month.');
  const rows = items.filter(item => item.status === 'Live' && (!item.goLiveMonth || item.goLiveMonth <= cutoff)).map(item => ({ item, value: measured(item, rates, cutoff) }));
  const totals = rows.reduce((total, row) => ({
    hours: total.hours + row.value.hours, cash: total.cash + row.value.cash,
    capacity: total.capacity + row.value.capacity, benefit: total.benefit + row.value.benefit,
    project: total.project + row.value.project, operating: total.operating + row.value.operating, cost: total.cost + row.value.cost,
    expected: total.expected + row.value.expected, reported: total.reported + row.value.reported,
  }), { hours: 0, cash: 0, capacity: 0, benefit: 0, project: 0, operating: 0, cost: 0, expected: 0, reported: 0 });
  const complete = rows.length > 0 && rows.every(row => row.value.complete);
  const targets = rows.map(row => product(forecast(row.item, rates).benefit, row.value.expected / 12));
  const target = rows.length ? sum(targets) : null;
  const benefitsComplete = rows.length > 0 && rows.every(row => row.value.expected > 0 && !row.value.missingMonths.length);
  return {
    ...totals, rows, complete, target,
    net: complete ? totals.benefit - totals.cost : null,
    roi: complete ? roi(totals.benefit, totals.cost) : null,
    cashRoi: complete && totals.cash > 0 ? roi(totals.cash, totals.cost) : null,
    attainment: benefitsComplete && target !== null && target > 0 ? totals.benefit / target : null,
  };
}

export function validateActual(row: MonthlyActual, item: FinancialCase, rates: OrganizationRates): void {
  if (monthIndex(row.month) > monthIndex(lastClosedMonth()) || !item.goLiveMonth || row.month < item.goLiveMonth) throw new Error('Use a completed month on or after the recorded go-live.');
  if (row.currencyId !== rates.currencyId) throw new Error('Actuals must use the configured reporting currency.');
  if (row.validated && ![row.hours, row.cash, row.licensing, row.consumption, row.other, row.hourlyRate].every(isAmount)) throw new Error('Confirm every savings and cost amount before validating this period.');
  if (!row.evidence.trim()) throw new Error('Record the source or evidence for the observation.');
}

export const DEFAULT_REVIEW_MONTHS = 3;
export const reviewAfter = (rates: Pick<OrganizationRates, 'reviewMonths'>) => rates.reviewMonths ?? DEFAULT_REVIEW_MONTHS;
const MONTHLY_FIGURES = ['hours', 'cash', 'licensing', 'consumption', 'other', 'hourlyRate'] as const;

/** The average of the validated monthly check-ins recorded before the single review, used to pre-fill it. Hours are
 * valued at their hours-weighted rate so the capacity value matches the months it came from. */
export function monthlyAverage(item: FinancialCase, rates: OrganizationRates): (ActualsReview & { months: number; from: string; to: string }) | null {
  const rows = item.actuals.filter(row => row.validated && row.currencyId === rates.currencyId && (!item.goLiveMonth || row.month >= item.goLiveMonth)
    && MONTHLY_FIGURES.every(key => isAmount(row[key]))).sort((a, b) => a.month.localeCompare(b.month));
  if (!rows.length) return null;
  const total = (pick: (row: MonthlyActual) => number) => rows.reduce((sum, row) => sum + pick(row), 0);
  const mean = (key: typeof MONTHLY_FIGURES[number]) => Math.round(total(row => row[key] ?? 0) / rows.length * 100) / 100;
  const hours = total(row => row.hours ?? 0);
  return {
    hours: Math.round(hours / rows.length * 10) / 10, cash: mean('cash'), licensing: mean('licensing'), consumption: mean('consumption'), other: mean('other'),
    hourlyRate: hours > 0 ? Math.round(total(row => (row.hours ?? 0) * (row.hourlyRate ?? 0)) / hours * 100) / 100 : mean('hourlyRate'),
    evidence: `Average of ${rows.length} validated monthly check-in${rows.length === 1 ? '' : 's'} (${rows[0].month} to ${rows[rows.length - 1].month}).`,
    reviewedOn: null, months: rows.length, from: rows[0].month, to: rows[rows.length - 1].month,
  };
}

/** The figures realized value uses: the recorded review, else the average of earlier validated monthly check-ins. */
export function reviewBasis(item: FinancialCase, rates: OrganizationRates): { source: 'review' | 'monthly'; month: ActualsReview; months: number } | null {
  if (item.review?.reviewedOn) return { source: 'review', month: item.review, months: 0 };
  const average = monthlyAverage(item, rates);
  return average ? { source: 'monthly', month: average, months: average.months } : null;
}

/** Realized first-year value: a typical month times 12 plus the actual project cost, on the same basis as the forecast. */
export function realizedCase(item: FinancialCase, rates: OrganizationRates) {
  const basis = reviewBasis(item, rates);
  const currencyValid = !item.currencyId || item.currencyId === rates.currencyId;
  const month = basis && currencyValid && MONTHLY_FIGURES.every(key => isAmount(basis.month[key])) ? basis.month : null;
  const hours = month ? (month.hours ?? 0) * 12 : null;
  const capacity = month ? (month.hours ?? 0) * (month.hourlyRate ?? 0) * 12 : null;
  const cash = month ? (month.cash ?? 0) * 12 : null;
  const operating = month ? ((month.licensing ?? 0) + (month.consumption ?? 0) + (month.other ?? 0)) * 12 : null;
  const investmentKnown = isAmount(item.actualInvestment) && currencyValid;
  const project = investmentKnown ? item.actualInvestment : null;
  const benefit = capacity !== null && cash !== null ? capacity + cash : null;
  const cost = project !== null && operating !== null ? project + operating : null;
  const complete = benefit !== null && cost !== null;
  const monthlyNet = benefit !== null && operating !== null ? (benefit - operating) / 12 : null;
  const target = forecast(item, rates).benefit;
  return {
    source: basis?.source ?? null, months: basis?.months ?? 0, recorded: basis?.source === 'review', figures: month !== null,
    hours, capacity, cash, operating, project, benefit, cost, investmentKnown, complete, target,
    net: complete ? (benefit ?? 0) - (cost ?? 0) : null, roi: complete ? roi(benefit, cost) : null,
    cashRoi: complete && (cash ?? 0) > 0 ? roi(cash, cost) : null,
    payback: project !== null && monthlyNet !== null && monthlyNet > 0 ? project / monthlyNet : null,
    attainment: benefit !== null && target !== null && target > 0 ? benefit / target : null,
  };
}
export type RealizedCase = ReturnType<typeof realizedCase>;

/** Realized value for the live use cases in view. Totals and ROI cover the measured cases (figures and actual project
 * cost known), compared with their own Base forecast; cases still awaiting a review are counted, never treated as zero. */
export function realizedSummary(items: FinancialCase[], rates: OrganizationRates) {
  const rows = items.filter(item => item.status === 'Live').map(item => ({ item, value: realizedCase(item, rates) }));
  const measured = rows.filter(row => row.value.complete);
  const total = (pick: (value: RealizedCase) => number | null) => measured.length ? measured.reduce((sum, row) => sum + (pick(row.value) ?? 0), 0) : null;
  const benefit = total(value => value.benefit); const cost = total(value => value.cost);
  const cash = total(value => value.cash); const project = total(value => value.project); const operating = total(value => value.operating);
  const targets = measured.map(row => row.value.target);
  const target = measured.length && targets.every(value => value !== null) ? targets.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
  const monthlyNet = benefit !== null && operating !== null ? (benefit - operating) / 12 : null;
  return {
    rows, live: rows.length, measured: measured.length, recorded: rows.filter(row => row.value.recorded).length,
    hours: measured.reduce((sum, row) => sum + (row.value.hours ?? 0), 0), capacity: total(value => value.capacity),
    benefit, cost, cash, project, operating, target,
    net: benefit !== null && cost !== null ? benefit - cost : null, roi: roi(benefit, cost),
    cashRoi: cash !== null && cash > 0 ? roi(cash, cost) : null,
    payback: project !== null && monthlyNet !== null && monthlyNet > 0 ? project / monthlyNet : null,
    attainment: benefit !== null && target !== null && target > 0 ? benefit / target : null,
  };
}

/** Whether the post-go-live review is recorded, due (from go-live + N months) or still to come. */
export function reviewStatus(item: Pick<FinancialCase, 'goLiveMonth' | 'review'>, rates: Pick<OrganizationRates, 'reviewMonths'>, today = currentMonth()): { state: 'recorded' | 'due' | 'upcoming' | 'no-go-live'; dueMonth: string | null; overdue: boolean } {
  const dueMonth = item.goLiveMonth ? monthString(monthIndex(item.goLiveMonth) + reviewAfter(rates)) : null;
  if (item.review?.reviewedOn) return { state: 'recorded', dueMonth, overdue: false };
  if (!dueMonth) return { state: 'no-go-live', dueMonth, overdue: false };
  const due = monthIndex(today) >= monthIndex(dueMonth);
  return { state: due ? 'due' : 'upcoming', dueMonth, overdue: due && monthIndex(today) > monthIndex(dueMonth) };
}

const REVIEW_LABELS: Record<typeof MONTHLY_FIGURES[number], string> = {
  hours: 'usable hours saved in a typical month', cash: 'cash benefit in a typical month (0 if none)', licensing: 'licensing cost a month',
  consumption: 'consumption cost a month (0 if none)', other: 'other running cost a month (0 if none)', hourlyRate: 'employee cost per hour',
};
/** Everything that stops the review from being recorded, listed together. */
export function reviewInputProblems(review: ActualsReview, project: { amount: number | null; month: string | null }, item: Pick<FinancialCase, 'goLiveMonth'>): string[] {
  const problems: string[] = [];
  if (!item.goLiveMonth) problems.push('Record the review once the case is live: Solutioning records the go-live month when it marks the case Live.');
  const missing = MONTHLY_FIGURES.filter(key => !isAmount(review[key]));
  if (missing.length) problems.push(`Enter the ${missing.map(key => REVIEW_LABELS[key]).join(', ')}.`);
  if (review.hours !== null && review.hours > 1000000) problems.push('Usable hours a month must be 1,000,000 or less.');
  if (!isAmount(project.amount)) problems.push('Enter the actual one-time project cost (0 if there was none).');
  else if (project.amount > 0 && !project.month) problems.push('Choose the month the project cost was incurred.');
  if (project.month && monthIndex(project.month) > monthIndex(currentMonth())) problems.push('The project cost cannot be dated in a future month.');
  if (!review.evidence.trim()) problems.push('Describe the evidence: where the figures come from.');
  return problems;
}

export function years(item: FinancialCase, rates: OrganizationRates) {
  const value = forecast(item, rates);
  return [1, 2, 3].map(year => {
    const cost = year === 1 ? value.cost : value.operating;
    return { year, cost, benefit: value.benefit, net: value.benefit !== null && cost !== null ? value.benefit - cost : null, roi: roi(value.benefit, cost) };
  });
}
