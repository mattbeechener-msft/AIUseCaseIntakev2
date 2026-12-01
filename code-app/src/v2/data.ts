import { getClient, type IOperationResult, type IOperationOptions } from '@microsoft/power-apps/data';
import { dataSourcesInfo } from '../../.power/schemas/appschemas/dataSourcesInfo';
import { Status, STATUS_LABELS, type UseCaseRecord } from '../domain';
import type { ActualsReview, BusinessOutcome, FinancialCase, MonthlyActual, OrganizationRates } from './finance';
import { benefitWrites, currentMonth, hoursAdjustmentProblem, isAmount, monthIndex, reviewInputProblems, validateActual } from './finance';
import type { CreditOverride } from './creditDefaults';

const client = getClient(dataSourcesInfo);
export const V = 726410000;
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function readPages<T>(
  reader: (options: IOperationOptions) => Promise<IOperationResult<T[]>>,
  options: IOperationOptions = {},
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let skipToken: string | undefined;
  do {
    const result = await reader({ ...options, maxPageSize: 1000, skipToken });
    if (!result.success) throw new Error(result.error?.message ?? 'Dataverse could not read this workspace. Check table permissions and v2 installation.');
    if (!Array.isArray(result.data)) throw new Error('Dataverse returned an invalid collection response.');
    rows.push(...result.data);
    skipToken = result.skipToken;
    if (skipToken && seen.has(skipToken)) throw new Error('Dataverse repeated a paging token; reporting stopped to avoid incomplete or duplicated totals.');
    if (skipToken) seen.add(skipToken);
  } while (skipToken);
  return rows;
}

export function readRows<T>(table: string, select: string[], options: IOperationOptions = {}) {
  return readPages<T>(query => client.retrieveMultipleRecordsAsync<T>(table, query), { ...options, select });
}

export async function updateRow<T extends object>(table: string, id: string, changes: T): Promise<void> {
  if (!GUID.test(id)) throw new Error('The target record identifier is invalid.');
  const result = await client.updateRecordAsync<T, object>(table, id, changes);
  if (!result.success) throw new Error(result.error?.message ?? 'Dataverse rejected the change. Check permissions and refresh before retrying an uncertain write.');
}

export async function createRow<T extends object>(table: string, record: T): Promise<void> {
  const result = await client.createRecordAsync<T, object>(table, record);
  if (!result.success) throw new Error(result.error?.message ?? 'Dataverse did not confirm creation. Refresh and check the record before retrying.');
}

export interface FinanceRow {
  sams_usecaseid: string;
  sams_portfoliocohort?: string | null;
  sams_department?: string;
  sams_cashsavedpermonth?: number | null;
  sams_hourlycostoverride?: number | null;
  sams_monthlylicensingcost?: number | null;
  sams_consumptioncostoverride?: number | null;
  sams_consumptionreviewed?: boolean;
  sams_projectcostforecast?: number | null;
  sams_projectcostactual?: number | null;
  sams_projectcostactualmonth?: string | null;
  sams_othermonthlycost?: number | null;
  sams_benefitfocus?: number | null;
  sams_costtemplate?: number | null;
  sams_golivemonth?: string | null;
  _transactioncurrencyid_value?: string | null;
}

interface ConfigurationRow {
  sams_roiconfigurationid: string;
  sams_reportingcurrency: string;
  sams_hourlycost?: number | null;
  sams_agentlicensingcost?: number | null;
  sams_workflowlicensingcost?: number | null;
  sams_creditcostper1000?: number | null;
  sams_workingweeks?: number | null;
  sams_conservativereduction?: number | null;
  sams_ambitiousincrease?: number | null;
  sams_financereviewed?: boolean;
  sams_actualsreviewmonths?: number | null;
  _transactioncurrencyid_value: string;
}
interface ActualRow {
  sams_roiactualid: string;
  _sams_usecaseid_value: string;
  sams_period: string;
  sams_hourssaved?: number | null;
  sams_cashsaved?: number | null;
  sams_licensingcost?: number | null;
  sams_consumptioncost?: number | null;
  sams_othercost?: number | null;
  sams_hourlycost?: number | null;
  sams_validated?: boolean;
  sams_evidence?: string;
  _transactioncurrencyid_value?: string | null;
}
interface OutcomeRow {
  sams_businessoutcomeid: string;
  _sams_usecaseid_value: string;
  sams_name: string;
  sams_baselinetarget: string;
  sams_latestresult?: string;
  sams_ownerevidence: string;
  sams_financestatus?: string | null;
  sams_origin?: string | null;
}
export interface Currency {
  transactioncurrencyid: string;
  isocurrencycode: string;
  currencyname: string;
  exchangerate?: number | null;
}
export interface FinanceData {
  configuration: OrganizationRates | null;
  extensions: FinanceRow[];
  estimates: FinanceEstimateRow[];
  actuals: MonthlyActual[];
  outcomes: BusinessOutcome[];
  currencies: Currency[];
}
export interface FinanceEstimateRow extends Omit<FinanceRow, 'sams_usecaseid'> {
  sams_financeestimateid: string;
  _sams_usecaseid_value: string;
  sams_authoritativecase: string;
  sams_useplatformcredits?: boolean;
  sams_creditsmonthlyoverride?: number | null;
  sams_creditoverridereason?: string | null;
  sams_hoursoverride?: number | null;
  sams_hoursoverridereason?: string | null;
  sams_actualhourspermonth?: number | null;
  sams_actualcashpermonth?: number | null;
  sams_actuallicensingpermonth?: number | null;
  sams_actualconsumptionpermonth?: number | null;
  sams_actualotherpermonth?: number | null;
  sams_actualhourlycost?: number | null;
  sams_actualsevidence?: string | null;
  sams_actualsreviewedon?: string | null;
}
export const financeFields = ['sams_usecaseid', 'sams_portfoliocohort', 'sams_department'];
const reviewFields = ['sams_actualhourspermonth', 'sams_actualcashpermonth', 'sams_actuallicensingpermonth', 'sams_actualconsumptionpermonth', 'sams_actualotherpermonth', 'sams_actualhourlycost', 'sams_actualsevidence', 'sams_actualsreviewedon'];
const estimateFields = ['sams_financeestimateid', '_sams_usecaseid_value', 'sams_authoritativecase', 'sams_cashsavedpermonth', 'sams_hourlycostoverride', 'sams_monthlylicensingcost', 'sams_consumptioncostoverride', 'sams_consumptionreviewed', 'sams_projectcostforecast', 'sams_projectcostactual', 'sams_projectcostactualmonth', 'sams_othermonthlycost', 'sams_benefitfocus', 'sams_costtemplate', 'sams_golivemonth', '_transactioncurrencyid_value', 'sams_useplatformcredits', 'sams_creditsmonthlyoverride', 'sams_creditoverridereason', 'sams_hoursoverride', 'sams_hoursoverridereason', ...reviewFields];

function amount(value: number | null | undefined): number | null {
  if (value === undefined || value === null) return null;
  if (!isAmount(value)) throw new Error('Dataverse contains an invalid financial amount; correct it before using the portfolio totals.');
  return value;
}
const month = (value: string | null | undefined) => value ? value.slice(0, 7) : null;

export async function loadFinance(): Promise<FinanceData> {
  const [configurations, extensions, estimates, actuals, outcomes, currencies] = await Promise.all([
    readRows<ConfigurationRow>('sams_roiconfigurations', ['sams_roiconfigurationid', 'sams_reportingcurrency', 'sams_hourlycost', 'sams_agentlicensingcost', 'sams_workflowlicensingcost', 'sams_creditcostper1000', 'sams_workingweeks', 'sams_conservativereduction', 'sams_ambitiousincrease', 'sams_financereviewed', 'sams_actualsreviewmonths', '_transactioncurrencyid_value'], { filter: "sams_code eq 'default'" }),
    readRows<FinanceRow>('sams_usecases', financeFields),
    readRows<FinanceEstimateRow>('sams_financeestimates', estimateFields),
    readRows<ActualRow>('sams_roiactuals', ['sams_roiactualid', '_sams_usecaseid_value', 'sams_period', 'sams_hourssaved', 'sams_cashsaved', 'sams_licensingcost', 'sams_consumptioncost', 'sams_othercost', 'sams_hourlycost', 'sams_validated', 'sams_evidence', '_transactioncurrencyid_value']),
    readRows<OutcomeRow>('sams_businessoutcomes', ['sams_businessoutcomeid', '_sams_usecaseid_value', 'sams_name', 'sams_baselinetarget', 'sams_latestresult', 'sams_ownerevidence', 'sams_financestatus', 'sams_origin'], { orderBy: ['createdon asc'] }),
    readRows<Currency>('transactioncurrencies', ['transactioncurrencyid', 'isocurrencycode', 'currencyname', 'exchangerate'], { filter: 'statecode eq 0' }),
  ]);
  if (configurations.length > 1) throw new Error('More than one default ROI configuration exists. Resolve it before reporting.');
  const estimateCases = new Set<string>();
  for (const estimate of estimates) {
    if (!GUID.test(estimate.sams_authoritativecase ?? '') || estimate.sams_authoritativecase !== estimate._sams_usecaseid_value || estimateCases.has(estimate.sams_authoritativecase)) throw new Error('A financial estimate has an inaccessible, invalid, duplicate or changed protected initiative binding. Check your domain column-profile assignment or ask an administrator to repair it before reporting; amounts were not reassigned.');
    estimateCases.add(estimate.sams_authoritativecase);
  }
  const config = configurations[0];
  return {
    configuration: config ? {
      id: config.sams_roiconfigurationid, currency: config.sams_reportingcurrency, currencyId: config._transactioncurrencyid_value,
      hourlyRate: amount(config.sams_hourlycost), agentLicensing: amount(config.sams_agentlicensingcost),
      workflowLicensing: amount(config.sams_workflowlicensingcost), creditCostPer1000: amount(config.sams_creditcostper1000),
      workingWeeks: config.sams_workingweeks ?? 46, conservativeReduction: config.sams_conservativereduction ?? 25,
      ambitiousIncrease: config.sams_ambitiousincrease ?? 25, reviewed: config.sams_financereviewed === true,
      reviewMonths: config.sams_actualsreviewmonths ?? null,
    } : null,
    extensions,
    estimates,
    actuals: actuals.map(row => ({
      id: row.sams_roiactualid, useCaseId: row._sams_usecaseid_value, month: row.sams_period.slice(0, 7),
      hours: amount(row.sams_hourssaved), cash: amount(row.sams_cashsaved), licensing: amount(row.sams_licensingcost),
      consumption: amount(row.sams_consumptioncost), other: amount(row.sams_othercost), hourlyRate: amount(row.sams_hourlycost),
      validated: row.sams_validated === true, evidence: row.sams_evidence ?? '', currencyId: row._transactioncurrencyid_value ?? null,
    })),
    outcomes: outcomes.map(row => ({ id: row.sams_businessoutcomeid, useCaseId: row._sams_usecaseid_value, name: row.sams_name, baselineTarget: row.sams_baselinetarget ?? '', latest: row.sams_latestresult ?? '', ownerEvidence: row.sams_ownerevidence ?? '', status: row.sams_financestatus === 'approved' || row.sams_financestatus === 'declined' ? row.sams_financestatus : '', origin: row.sams_origin ?? '' })),
    currencies,
  };
}

export function financialCases(records: UseCaseRecord[], data: FinanceData, includeDeclined = false): FinancialCase[] {
  return records.filter(record => includeDeclined || record.status !== Status.Declined).map(record => {
    const parent = data.extensions.find(row => row.sams_usecaseid === record.id);
    if (!parent) throw new Error(`Initiative context could not be loaded for ${record.number ?? record.id}. Refresh the workspace.`);
    const estimate = data.estimates.find(row => row._sams_usecaseid_value === record.id);
    const row = { ...parent, ...estimate };
    if (estimate?.sams_useplatformcredits === false && (!isAmount(estimate.sams_creditsmonthlyoverride ?? null) || !estimate.sams_creditoverridereason?.trim())) throw new Error(`The Finance credit override for ${record.number ?? record.id} needs a valid amount and its reason.`);
    return {
      id: record.id, number: record.number ?? record.id, title: record.title, department: row.sams_department?.trim() || 'Not assigned',
      cohort: row.sams_portfoliocohort ?? null,
      status: record.status === null ? 'Not set' : STATUS_LABELS[record.status] ?? 'Not set',
      template: row.sams_costtemplate === V + 1 || (row.sams_costtemplate == null && (record.finalTool ?? record.recommendedTool) === V + 6) ? 'workflow' : 'agent',
      focus: row.sams_benefitfocus === V + 1 ? 'outcomes' : row.sams_benefitfocus === V + 2 ? 'mixed' : 'efficiency',
      focusConfirmed: row.sams_benefitfocus !== undefined && row.sams_benefitfocus !== null,
      hoursMonthly: record.hoursSavedPerMonth, cashMonthly: amount(row.sams_cashsavedpermonth),
      hoursOverride: estimate?.sams_hoursoverride ?? null, hoursOverrideReason: estimate?.sams_hoursoverridereason ?? '',
      hourlyOverride: amount(row.sams_hourlycostoverride), licensingOverride: amount(row.sams_monthlylicensingcost),
      creditsMonthly: estimate?.sams_useplatformcredits === false ? amount(estimate.sams_creditsmonthlyoverride) : record.estimatedMonthlyCredits, consumptionOverride: amount(row.sams_consumptioncostoverride),
      consumptionReviewed: row.sams_consumptionreviewed === true, investment: amount(row.sams_projectcostforecast),
      actualInvestment: amount(row.sams_projectcostactual), actualInvestmentMonth: month(row.sams_projectcostactualmonth),
      otherMonthly: amount(row.sams_othermonthlycost), goLiveMonth: month(row.sams_golivemonth),
      currencyId: row._transactioncurrencyid_value ?? null,
      estimateId: estimate?.sams_financeestimateid ?? null,
      actuals: data.actuals.filter(actual => actual.useCaseId === record.id), outcomes: data.outcomes.filter(outcome => outcome.useCaseId === record.id),
      review: estimate?.sams_actualsreviewedon ? {
        hours: amount(estimate.sams_actualhourspermonth), cash: amount(estimate.sams_actualcashpermonth), licensing: amount(estimate.sams_actuallicensingpermonth),
        consumption: amount(estimate.sams_actualconsumptionpermonth), other: amount(estimate.sams_actualotherpermonth), hourlyRate: amount(estimate.sams_actualhourlycost),
        evidence: estimate.sams_actualsevidence ?? '', reviewedOn: estimate.sams_actualsreviewedon,
      } : null,
    };
  });
}

export async function saveFinancialCase(item: FinancialCase, rates: OrganizationRates, originalPlatformInputs?: Pick<FinancialCase, 'hoursMonthly' | 'department'>, creditSource?: { override: CreditOverride | null }): Promise<void> {
  if (!item.estimateId) throw new Error('The financial estimate has not been prepared by the workflow. Refresh after processing or ask the solutioning team to check enrollment; no replacement estimate was created.');
  if (item.hoursMonthly !== null && (!Number.isInteger(item.hoursMonthly) || item.hoursMonthly < 0 || item.hoursMonthly > 1000000)) throw new Error('Use whole team hours from 0 to 1,000,000; this preserves the existing intake field.');
  const amounts = [item.creditsMonthly, item.cashMonthly, item.hourlyOverride, item.licensingOverride, item.consumptionOverride, item.investment, item.actualInvestment, item.otherMonthly];
  if (amounts.some(value => value !== null && !isAmount(value))) throw new Error('Costs and savings must be nonnegative finite amounts, or left unknown.');
  if (creditSource?.override && (!isAmount(creditSource.override.credits) || !creditSource.override.reason.trim())) throw new Error('An explicit Finance credit override requires its forecast and reason.');
  if (item.actualInvestmentMonth && monthIndex(item.actualInvestmentMonth) > monthIndex(currentMonth())) throw new Error('Recorded actual project cost cannot be dated in a future month.');
  if (item.actualInvestment === null && item.actualInvestmentMonth) throw new Error('Enter actual project cost or clear its incurred month.');
  if (item.currencyId && item.currencyId !== rates.currencyId) throw new Error('This initiative uses another currency. A finance-approved migration is required; v2 does not silently relabel money.');
  const hoursProblem = hoursAdjustmentProblem(item.hoursOverride, item.hoursOverrideReason);
  if (hoursProblem) throw new Error(hoursProblem);
  if (originalPlatformInputs) {
    const changes: { sams_department?: string | null; sams_hourssavedpermonth?: number | null } = {};
    if (item.department !== originalPlatformInputs.department) changes.sams_department = item.department.trim() === 'Not assigned' ? null : item.department.trim();
    if (item.hoursMonthly !== originalPlatformInputs.hoursMonthly) changes.sams_hourssavedpermonth = item.hoursMonthly;
    if (Object.keys(changes).length) await updateRow('sams_usecases', item.id, changes);
  }
  const fields = {
    sams_name: `${item.number} / financial estimate`,
    sams_cashsavedpermonth: item.cashMonthly,
    sams_hourlycostoverride: item.hourlyOverride, sams_monthlylicensingcost: item.licensingOverride,
    sams_consumptioncostoverride: item.consumptionOverride, sams_consumptionreviewed: item.consumptionReviewed,
    sams_projectcostforecast: item.investment, sams_projectcostactual: item.actualInvestment,
    sams_projectcostactualmonth: item.actualInvestmentMonth ? `${item.actualInvestmentMonth}-01` : null,
    sams_othermonthlycost: item.otherMonthly, sams_golivemonth: item.goLiveMonth ? `${item.goLiveMonth}-01` : null,
    sams_benefitfocus: item.focus === 'efficiency' ? V : item.focus === 'outcomes' ? V + 1 : V + 2,
    sams_costtemplate: item.template === 'workflow' ? V + 1 : V,
    ...(creditSource ? { sams_useplatformcredits: creditSource.override === null, sams_creditsmonthlyoverride: creditSource.override?.credits ?? null, sams_creditoverridereason: creditSource.override?.reason.trim() ?? null } : {}),
    ...(item.hoursOverride !== undefined ? { sams_hoursoverride: item.hoursOverride, sams_hoursoverridereason: item.hoursOverride === null ? null : item.hoursOverrideReason?.trim() ?? null } : {}),
    'transactioncurrencyid@odata.bind': `/transactioncurrencies(${rates.currencyId})`,
  };
  await updateRow('sams_financeestimates', item.estimateId, fields);
}

/** Records the one-time project cost actually spent, from the case Actuals tab. Writes only the two actual fields, so the
 * forecast (and the reviewed business case) is never touched. Realized ROI needs this amount and its month. */
export async function saveProjectActual(item: FinancialCase, amount: number | null, month: string | null): Promise<void> {
  if (!item.estimateId) throw new Error('The financial estimate has not been prepared by the workflow. Refresh after processing or ask the solutioning team to check enrollment.');
  if (amount !== null && !isAmount(amount)) throw new Error('Enter a nonnegative amount, or leave it blank while it is unknown.');
  if (amount !== null && amount > 0 && !month) throw new Error('Choose the month the project cost was incurred.');
  if (month && monthIndex(month) > monthIndex(currentMonth())) throw new Error('Recorded actual project cost cannot be dated in a future month.');
  await updateRow('sams_financeestimates', item.estimateId, { sams_projectcostactual: amount, sams_projectcostactualmonth: amount === null || !month ? null : `${month}-01` });
}

/** Writes Finance's post-go-live review (a typical month) and the actual project cost to the financial estimate. The
 * forecast fields are not touched, so the reviewed business case stays as it was. Returns when it was recorded. */
export async function saveReviewFields(item: FinancialCase, review: ActualsReview, project: { amount: number | null; month: string | null }, rates: OrganizationRates): Promise<string> {
  if (!item.estimateId) throw new Error('The financial estimate has not been prepared by the workflow. Refresh after processing or ask the solutioning team to check enrollment.');
  if (item.currencyId && item.currencyId !== rates.currencyId) throw new Error('This initiative uses another currency. A finance-approved migration is required; v2 does not silently relabel money.');
  const problems = reviewInputProblems(review, project, item);
  if (problems.length) throw new Error(problems.join(' '));
  const reviewedOn = new Date().toISOString();
  await updateRow('sams_financeestimates', item.estimateId, {
    sams_actualhourspermonth: review.hours, sams_actualcashpermonth: review.cash, sams_actuallicensingpermonth: review.licensing,
    sams_actualconsumptionpermonth: review.consumption, sams_actualotherpermonth: review.other, sams_actualhourlycost: review.hourlyRate,
    sams_actualsevidence: review.evidence.trim().slice(0, 4000), sams_actualsreviewedon: reviewedOn,
    sams_projectcostactual: project.amount, sams_projectcostactualmonth: project.amount && project.month ? `${project.month}-01` : null,
    'transactioncurrencyid@odata.bind': `/transactioncurrencies(${rates.currencyId})`,
  });
  return reviewedOn;
}

export async function saveMonthlyActual(row: MonthlyActual, item: FinancialCase, rates: OrganizationRates): Promise<void> {
  validateActual(row, item, rates);
  const fields = {
    sams_name: `${item.number} / ${row.month}`, sams_period: `${row.month}-01`, sams_hourssaved: row.hours,
    sams_cashsaved: row.cash, sams_licensingcost: row.licensing, sams_consumptioncost: row.consumption,
    sams_othercost: row.other, sams_hourlycost: row.hourlyRate, sams_validated: row.validated, sams_evidence: row.evidence.trim(),
    'sams_UseCaseId@odata.bind': `/sams_usecases(${item.id})`,
    'transactioncurrencyid@odata.bind': `/transactioncurrencies(${rates.currencyId})`,
  };
  if (row.id) await updateRow('sams_roiactuals', row.id, fields);
  else await createRow('sams_roiactuals', { ...fields, sams_roiactualid: crypto.randomUUID() });
}

export async function saveOutcome(row: BusinessOutcome): Promise<void> {
  if (!row.name.trim() || !row.baselineTarget.trim() || !row.ownerEvidence.trim()) throw new Error('An outcome needs its metric, baseline/target, and accountable evidence owner.');
  const fields = {
    sams_name: row.name.trim().slice(0, 200), sams_baselinetarget: row.baselineTarget.trim(), sams_latestresult: row.latest.trim(), sams_ownerevidence: row.ownerEvidence.trim(), 'sams_UseCaseId@odata.bind': `/sams_usecases(${row.useCaseId})`,
    ...(row.status ? { sams_financestatus: row.status } : {}),
  };
  if (row.id) await updateRow('sams_businessoutcomes', row.id, fields);
  else await createRow('sams_businessoutcomes', { ...fields, sams_origin: row.origin || 'finance', sams_businessoutcomeid: crypto.randomUUID() });
}

/** Saves Finance's qualitative-benefit decisions from the Benefits step: approvals, declines, edits and additions. */
export async function saveBenefitDecisions(original: BusinessOutcome[], draft: BusinessOutcome[]): Promise<void> {
  const writes = benefitWrites(original, draft);
  if (writes.some(row => !row.name)) throw new Error('Give every qualitative benefit a short description, or remove the empty one.');
  for (const row of writes) await saveOutcome(row);
}

export async function saveRates(rates: OrganizationRates, original: OrganizationRates | null): Promise<void> {
  if (!/^[A-Z]{3}$/.test(rates.currency) || !GUID.test(rates.currencyId)) throw new Error('Choose a valid reporting currency.');
  if (original && (original.currency !== rates.currency || original.currencyId !== rates.currencyId)) throw new Error('Changing reporting currency requires a separate finance-approved migration.');
  for (const value of [rates.hourlyRate, rates.agentLicensing, rates.workflowLicensing, rates.creditCostPer1000]) if (value !== null && !isAmount(value)) throw new Error('Default amounts must be nonnegative or unknown.');
  if (rates.workingWeeks < 0 || rates.workingWeeks > 52 || rates.conservativeReduction < 0 || rates.conservativeReduction > 100 || rates.ambitiousIncrease < 0 || rates.ambitiousIncrease > 100) throw new Error('Working weeks must be 0-52 and time sensitivity 0-100%.');
  if (rates.reviewMonths !== null && rates.reviewMonths !== undefined && (!Number.isInteger(rates.reviewMonths) || rates.reviewMonths < 1 || rates.reviewMonths > 24)) throw new Error('The post-go-live review is due 1 to 24 whole months after go-live.');
  const fields = {
    sams_name: 'Organization ROI defaults', sams_code: 'default', sams_reportingcurrency: rates.currency,
    sams_hourlycost: rates.hourlyRate, sams_agentlicensingcost: rates.agentLicensing, sams_workflowlicensingcost: rates.workflowLicensing,
    sams_creditcostper1000: rates.creditCostPer1000, sams_workingweeks: rates.workingWeeks,
    sams_conservativereduction: rates.conservativeReduction, sams_ambitiousincrease: rates.ambitiousIncrease, sams_financereviewed: rates.reviewed,
    sams_actualsreviewmonths: rates.reviewMonths ?? null,
    'transactioncurrencyid@odata.bind': `/transactioncurrencies(${rates.currencyId})`,
  };
  if (rates.id) await updateRow('sams_roiconfigurations', rates.id, fields);
  else await createRow('sams_roiconfigurations', { ...fields, sams_roiconfigurationid: crypto.randomUUID() });
}
