// What kind of return a use case is for. Redeployable time (hours × hourly cost) is one kind of value; cash savings and
// other outcomes are the others. Shared by the case lists (coordinator-maintained case fields) and Insights (estimates).
import { forecast, type FinancialCase, type OrganizationRates } from '../finance.ts';

export type ValueType = 'Cash-led' | 'Time + cash' | 'Time savings' | 'Other outcomes' | 'Not valued';
export const VALUE_TYPES: ValueType[] = ['Cash-led', 'Time + cash', 'Time savings', 'Other outcomes', 'Not valued'];
export const VALUE_TYPE_HINTS: Record<ValueType, string> = {
  'Cash-led': 'Cash savings are at least half of the annual economic benefit.',
  'Time + cash': 'Mostly redeployable time, with some cash savings.',
  'Time savings': 'The economic benefit is redeployable time only (hours × hourly cost).',
  'Other outcomes': 'Finance classed the value as mainly outside time and cost, for example service, revenue or risk.',
  'Not valued': 'No benefit figures yet.',
};

// sams_benefitfocus choice values (estimate and case): time and cost savings, other outcomes, mixed value.
const OUTCOMES = 726410001;
const MIXED = 726410002;
type Focus = number | 'efficiency' | 'outcomes' | 'mixed' | null;

/** Classifies a case from Finance's benefit focus and the cash share of its annual economic benefit. */
export function valueType(input: { focus: Focus; total: number | null; cash: number | null }): ValueType {
  if (input.focus === OUTCOMES || input.focus === 'outcomes') return 'Other outcomes';
  const cash = input.cash !== null && input.cash > 0 ? input.cash : 0;
  const total = Math.max(input.total ?? 0, cash);
  if (total <= 0) return 'Not valued';
  if (cash === 0) return 'Time savings';
  return cash * 2 >= total ? 'Cash-led' : 'Time + cash';
}

/** Mixed-value cases also aim at outcomes that are not in the financial ROI. */
export const alsoOutcomes = (focus: Focus) => focus === MIXED || focus === 'mixed';

/** Value type of a Finance estimate (base forecast); unconfirmed benefit focus counts as not classified. */
export function estimateValueType(item: FinancialCase, rates: OrganizationRates): ValueType {
  const value = forecast(item, rates);
  const total = value.capacity === null && value.cash === null ? null : (value.capacity ?? 0) + (value.cash ?? 0);
  return valueType({ focus: item.focusConfirmed === false ? null : item.focus, total, cash: value.cash });
}
