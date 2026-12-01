import type { UseCaseRecord } from '../domain';
import { isAmount, type FinancialCase, type OrganizationRates } from './finance.ts';

export interface CreditOverride { credits: number; reason: string }
export function creditAnalysis(record: Pick<UseCaseRecord, 'estimatedMonthlyCredits'>, item: FinancialCase, rates: OrganizationRates, override?: CreditOverride) {
  const credits = override ? override.credits : record.estimatedMonthlyCredits;
  if (credits !== null && !isAmount(credits)) throw new Error('The credit forecast is not a nonnegative number.');
  const cost = credits === null || rates.creditCostPer1000 === null ? null : credits * rates.creditCostPer1000 / 1000;
  return { platform: record.estimatedMonthlyCredits, credits, inherited: !override, reason: override?.reason ?? '', monthlyForecastCost: cost, annualForecastCost: cost === null ? null : cost * 12, appliedConsumptionCost: item.consumptionOverride ?? cost, usesCostOverride: item.consumptionOverride !== null };
}

const AGENT_DRIVERS = '\n\nIntake agent estimate: ';
const creditText = (value: number | null) => value === null ? 'unknown' : new Intl.NumberFormat('en-US').format(value);
/** When Platform changes the credit forecast, the drivers say so and keep the intake agent's original reasoning below. */
export function revisedCreditDrivers(drivers: string | null, previous: number | null, next: number | null, rationale: string, on = new Date()): string | null {
  if (previous === next) return drivers;
  const original = (drivers ?? '').includes(AGENT_DRIVERS) ? (drivers ?? '').slice((drivers ?? '').indexOf(AGENT_DRIVERS) + AGENT_DRIVERS.length) : (drivers ?? '');
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(on);
  const header = `Solutioning forecast: ${creditText(next)} credits / month (revised ${date} from ${creditText(previous)}). ${rationale.trim().slice(0, 600)}`;
  return (original.trim() ? `${header}${AGENT_DRIVERS}${original.trim()}` : header).slice(0, 4000);
}
