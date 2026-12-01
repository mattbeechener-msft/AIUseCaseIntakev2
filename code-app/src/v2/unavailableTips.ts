// Explains why a figure shows "Not available": the exact inputs still missing, and where to set them up.
import { forecast, missingInputs, type FinancialCase, type OrganizationRates } from './finance.ts';

export const LICENSING_HELP = 'Set up the monthly licensing cost in Configuration › Finance defaults (agent and workflow defaults), or for one case in Finance › Running costs. Enter 0 if licensing is already covered.';
const NEVER_ZERO = 'Unknown values are never treated as zero.';
const ACTUALS_WHERE = 'Record them on the case page › Actuals tab (or Value & ROI › Update actuals).';
const mentionsLicensing = (items: string[]) => items.some(item => /licensing/i.test(item));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Tooltip for one figure from the list of missing inputs (finance.ts missingInputs wording). */
export function whyNotAvailable(missing: string[]): string {
  if (!missing.length) return `Not available yet: an input this figure depends on is missing. ${NEVER_ZERO}`;
  return `Not available yet. Still needed: ${missing.join('; ')}.${mentionsLicensing(missing) ? ` ${LICENSING_HELP}` : ''} ${NEVER_ZERO}`;
}

export function caseTip(item: FinancialCase | null | undefined, rates: OrganizationRates | null | undefined, financeSkipped = false): string {
  if (!item || !rates) return `Not available yet: Finance has not completed this business case. ROI needs every cost, including the monthly licensing cost. ${LICENSING_HELP} ${NEVER_ZERO}`;
  const missing = missingInputs(item, rates);
  if (!missing.length && forecast(item, rates).cost === 0) return 'Not available: the first-year cost is 0, so a return on it cannot be calculated. Check the project investment and running costs, including the monthly licensing cost.';
  if (financeSkipped && missing.length) return `Not available: Finance review is not required for this case, so its costs and cash benefit are not collected in a review. Missing: ${missing.map(row => row.replace(/Finance › [^;)]+(; )?/, '').replace(' ()', '')).join('; ')}.${mentionsLicensing(missing) ? ` ${LICENSING_HELP}` : ''} ${NEVER_ZERO}`;
  return whyNotAvailable(missing);
}

/** Cash ROI only applies to a case with a direct cash saving; otherwise say why it is blank. */
export const NO_CASH_TIP = 'No cash benefit entered. Cash ROI applies only to cases with a direct cash saving (Finance › Benefits); time savings are in ROI.';
export function cashRoiTip(item: FinancialCase | null | undefined, rates: OrganizationRates | null | undefined, financeSkipped = false): string {
  if (item && item.cashMonthly !== null && item.cashMonthly <= 0) return NO_CASH_TIP;
  return caseTip(item, rates, financeSkipped);
}

export const PAYBACK_NOT_REACHED = 'Not reached: the monthly benefit does not exceed the monthly running costs, so the project investment is not paid back on these assumptions.';

export function paybackTip(item: FinancialCase | null | undefined, rates: OrganizationRates | null | undefined, financeSkipped = false): string {
  if (item && rates && forecast(item, rates).complete && item.investment !== null) return PAYBACK_NOT_REACHED;
  return caseTip(item, rates, financeSkipped);
}

/** Totals and ROI across several cases need every case complete; name how many are not, and the usual gap. */
export function portfolioTip(items: FinancialCase[], rates: OrganizationRates | null | undefined): string {
  if (!items.length) return 'Not available: no business cases match the current filters.';
  if (!rates) return caseTip(null, rates);
  const gaps = items.map(item => missingInputs(item, rates)).filter(list => list.length);
  if (!gaps.length) return items.length === 1 ? caseTip(items[0], rates) : 'Not available: the combined first-year cost is 0, so a return on it cannot be calculated.';
  const licensing = gaps.filter(mentionsLicensing).length;
  return `Not available yet: ${gaps.length} of ${plural(items.length, 'business case')} in this view still ${gaps.length === 1 ? 'has' : 'have'} missing inputs, so the total cannot be calculated.${licensing ? ` ${licensing} ${licensing === 1 ? 'is' : 'are'} missing the monthly licensing cost. ${LICENSING_HELP}` : ''} Open a case to see what it needs. ${NEVER_ZERO}`;
}

export function portfolioCashRoiTip(items: FinancialCase[], rates: OrganizationRates | null | undefined, cash: number | null): string {
  if (cash !== null && cash <= 0) return 'No cash benefit in this view. Cash ROI applies only to direct cash savings; time savings are in ROI.';
  return portfolioTip(items, rates);
}

export interface ActualsGap { expected: number; missingMonths: string[]; investmentKnown: boolean }

/** The intake benefit is Platform's redeployable hours at the standard hourly cost, refreshed by the server. */
export function intakeBenefitTip(hoursMonth: number | null): string {
  if (hoursMonth === null) return 'Not available yet: Solutioning has not confirmed the redeployable hours a month (Solutioning › Benefit baseline). The benefit is those hours at the standard employee cost per hour.';
  return 'Not available yet: the benefit needs the employee cost per hour (Configuration › Finance defaults). It refreshes about a minute after the hours or defaults change.';
}

export const INVESTMENT_TIP = 'Not entered yet: the one-time project investment (Finance › Investment & recommendation). Enter 0 if there is none.';
export const FINANCE_OFF_TIP = 'Not available: Finance review is not required for this case, so its costs are not collected and ROI is not calculated.';
export const CASH_TIP = 'Not entered yet: the direct cash benefit a month (Finance › Benefits). Enter 0 if there is none; time savings are counted separately.';
export const CREDITS_TIP = 'Not provided yet: Solutioning has not entered the monthly credit forecast (Solutioning › Tool & credit forecast).';
export const HOURS_TIP = 'Not provided yet: Solutioning has not confirmed the usable team hours saved a month (Solutioning › Benefit baseline).';

/** Realized figures need a validated check-in for every completed month since go-live plus the actual project cost. */
export function actualsTip(value: ActualsGap, goLiveMonth: string | null): string {
  if (!goLiveMonth) return 'Not available yet: no go-live month is recorded. Solutioning records it when it marks the case Live.';
  if (value.expected <= 0) return 'Not available yet: there is no completed month since go-live to measure. Choose a later reporting month.';
  const needed = [
    value.missingMonths.length ? `a validated monthly check-in for ${value.missingMonths.join(', ')}` : '',
    value.investmentKnown ? '' : 'the actual project cost and the month it was incurred',
  ].filter(Boolean);
  return needed.length ? `Not available yet. Still needed: ${needed.join('; ')}. ${ACTUALS_WHERE} Missing months are never treated as zero.` : 'Not available: the realized cost is 0, so a return on it cannot be calculated.';
}

export function realizedTip(rows: { item: FinancialCase; value: ActualsGap & { complete: boolean } }[], cutoff: string): string {
  if (!rows.length) return `Not available yet: no live use cases in this view went live on or before ${cutoff}.`;
  const open = rows.filter(row => !row.value.complete);
  if (!open.length) return 'Not available: the realized cost is 0, so a return on it cannot be calculated.';
  return `Not available yet: ${open.length} of ${plural(rows.length, 'live use case')} still need validated monthly check-ins or the actual project cost through ${cutoff}. ${ACTUALS_WHERE} Missing months are never treated as zero.`;
}

/** Benefit realization compares validated check-ins with the Base forecast for the same months. */
export function attainmentTip(rows: { item: FinancialCase; value: ActualsGap }[], cutoff: string): string {
  if (!rows.length) return `Not yet assessable: no live use cases in this view went live on or before ${cutoff}.`;
  const open = rows.filter(row => row.value.expected <= 0 || row.value.missingMonths.length);
  if (open.length) return `Not yet assessable: ${open.length} of ${plural(rows.length, 'live use case')} still need a validated monthly check-in for every completed month through ${cutoff}. ${ACTUALS_WHERE}`;
  return 'Not yet assessable: the live use cases in this view have no complete forecast benefit to compare with (usable hours from Solutioning and benefits from Finance).';
}

export const CAPACITY_TIP = 'Not available yet: no business case in this view has both usable hours saved (Solutioning › Benefit baseline) and an employee cost per hour (Configuration › Finance defaults).';
export const PROJECT_ACTUAL_TIP = 'Not reported yet: the actual project cost and the month it was incurred (case page › Actuals tab › One-time project cost, actual). Realized ROI waits for it.';
