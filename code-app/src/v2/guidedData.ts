import { TOOL_OPTIONS, creditBandFor, type UseCaseRecord } from '../domain';
import type { DomainAccess } from './access';
import { BASE, decisionLocked, reviewStates, type AssessmentSnapshot } from './assessmentModel';
import { connectorApprovals, connectorReviewRequired, guidedEditable, type CaseConnector, type ConnectorOutcome, type PolicyConnector } from './connectorPolicy';
import { revisedCreditDrivers, type CreditOverride } from './creditDefaults';
import { createRow, financialCases, GUID, loadFinance, readRows, saveBenefitDecisions, saveFinancialCase as saveEstimate, saveReviewFields, updateRow, type FinanceData } from './data';
import { isAmount, reviewInputProblems, usableHours, type ActualsReview, type BusinessOutcome, type FinancialCase, type OrganizationRates } from './finance';
import { loadAssessment, loadAssessmentWorkspace, loadDomainReviews, loadProductConfiguration, loadWorkspaceReviews } from './productData';
import type { SecurityReview } from './security';
import { current, installWorkspace, publishCasePlans, updateWorkspace } from './workspaceStore';
import { endConnectorWork, startConnectorWork } from './connectorSync';
import { newCatalogFields, updatedCatalogFields, type CatalogImport } from './catalogWorkbook';
import { priorityFor, quadrantFor, quadrantValue, scoreChangeProblem } from './redesign/quadrant';
import { recordCaseActivity } from './redesign/caseData';
import { actualsReviewActivity, forecastActivity, hoursActivity, scoreActivity, type ActivityEntry } from './redesign/caseEvents';
import { SaveBlocked } from './redesign/saveProblem';

type Field = string | number | boolean | null | undefined;
interface RawConnector extends Record<string, Field> { sams_connectorid: string; sams_name: string }
interface RawPlan extends Record<string, Field> { sams_connectorassessmentid: string; _sams_usecaseid_assessment_value: string; _sams_connectorid_assessment_value: string }
interface RawCore extends Record<string, Field> { sams_securityreviewid: string; _sams_usecaseid_review_value: string }
const text = (value: Field) => typeof value === 'string' ? value : '';
const number = (value: Field) => typeof value === 'number' ? value : null;
const catalogColumns = ['sams_connectorid', 'sams_name', 'sams_apiname', 'sams_iscustom', 'sams_approvalpolicy', 'sams_catalogdescription', 'sams_catalogaliases', 'sams_approvalrequirements', 'sams_catalogreviewpending', 'sams_documentationurl', 'sams_illustrativeonly', 'versionnumber'];
const planColumns = [
  'sams_connectorassessmentid', '_sams_usecaseid_assessment_value', '_sams_connectorid_assessment_value',
  'sams_planprotocol', 'sams_plancycle', 'sams_plantarget', 'sams_planrationale', 'sams_planincluded', 'sams_planchangereason', 'sams_planinputrevision',
  'sams_planappliedrevision', 'sams_planprocessedrevision', 'sams_planprocessingmessage', 'sams_authoritativecase', 'sams_authoritativecycle', 'sams_authoritativeconnector',
  'sams_appliedincluded', 'sams_appliedtarget', 'sams_appliedrationale', 'sams_appliedchangereason', 'sams_planorigin',
  'sams_casedecision', 'sams_casedecisioncycle', 'sams_casepolicyversion', 'sams_casedecisionconditions', 'sams_caseacknowledgedcriteria', 'sams_casedecisionreviewer', 'sams_casedecisionon',
];

function strings(value: Field, field: string): string[] {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value !== 'string') throw new Error(`${field} is not a JSON list.`);
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || !parsed.every(item => typeof item === 'string')) throw new Error(`${field} must contain only text items.`);
  return parsed;
}
function rowVersion(value: Field) {
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  throw new Error('The connector row version is unavailable. Reload before making a policy decision.');
}
function connectorFromRow(row: RawConnector): PolicyConnector {
  const policy = number(row.sams_approvalpolicy);
  const approval = policy === null ? undefined : connectorApprovals[policy - BASE];
  if (!approval) throw new Error(`${row.sams_name}: approval policy is inaccessible or not migrated. Check column profiles and the guided-model upgrade.`);
  return { id: row.sams_connectorid, name: row.sams_name, apiName: text(row.sams_apiname), description: text(row.sams_catalogdescription), kind: row.sams_iscustom === true ? 'custom' : 'standard', approval, documentation: text(row.sams_documentationurl), aliases: strings(row.sams_catalogaliases, 'Catalog aliases'), approvalRequirements: strings(row.sams_approvalrequirements, 'Approval criteria'), revision: rowVersion(row.versionnumber), pendingCatalogReview: row.sams_catalogreviewpending === true, illustrativeOnly: row.sams_illustrativeonly === true };
}
function planFromRow(row: RawPlan): CaseConnector {
  const pending = !row.sams_planinputrevision || row.sams_planinputrevision !== row.sams_planappliedrevision;
  const rejected = pending && !!row.sams_planinputrevision && row.sams_planprocessedrevision === row.sams_planinputrevision;
  const id = text(row.sams_authoritativecase) || row._sams_usecaseid_assessment_value;
  const connectorId = text(row.sams_authoritativeconnector) || row._sams_connectorid_assessment_value;
  if (!GUID.test(id) || !GUID.test(connectorId)) throw new Error('A connector plan has an invalid or inaccessible case/catalog binding.');
  const cycle = text(row.sams_authoritativecycle) || text(row.sams_plancycle);
  const value = number(row.sams_casedecision);
  const outcome: ConnectorOutcome | null = value === BASE ? 'approved' : value === BASE + 1 ? 'conditional' : value === BASE + 2 ? 'declined' : null;
  return {
    id: row.sams_connectorassessmentid, useCaseId: id, connectorId, cycle, pending, inputRevision: text(row.sams_planinputrevision), processing: text(row.sams_planprocessingmessage),
    rejection: rejected ? text(row.sams_planprocessingmessage) || 'The connector change was not accepted.' : '',
    targetSystem: text(pending ? row.sams_plantarget : row.sams_appliedtarget), rationale: text(pending ? row.sams_planrationale : row.sams_appliedrationale),
    included: (pending ? row.sams_planincluded : row.sams_appliedincluded) === true, removalReason: text(pending ? row.sams_planchangereason : row.sams_appliedchangereason),
    source: row.sams_planorigin === 'intake' ? 'suggestion' : 'platform',
    decision: outcome ? { outcome, cycle: text(row.sams_casedecisioncycle), catalogRevision: text(row.sams_casepolicyversion), conditions: text(row.sams_casedecisionconditions), reviewer: text(row.sams_casedecisionreviewer), reviewedOn: text(row.sams_casedecisionon), acknowledgedRequirements: strings(row.sams_caseacknowledgedcriteria, 'Acknowledged criteria') } : null,
  };
}
async function catalog() {
  return (await readRows<RawConnector>('sams_connectors', catalogColumns, { orderBy: ['sams_name asc'] })).map(connectorFromRow);
}
async function plans() {
  return (await readRows<RawPlan>('sams_connectorassessments', planColumns, { filter: 'sams_planprotocol eq 3' })).map(planFromRow);
}
async function coreReviews(): Promise<SecurityReview[]> {
  return (await readRows<RawCore>('sams_securityreviews', ['sams_securityreviewid', '_sams_usecaseid_review_value', 'sams_reviewnumber', 'sams_status', 'sams_blocked', 'sams_requiresreview', 'sams_summary', 'sams_guardrails', 'sams_conditions', 'sams_reviewer', 'sams_decisiondate', 'createdon'])).map(row => ({
    id: row.sams_securityreviewid, number: text(row.sams_reviewnumber), useCaseId: row._sams_usecaseid_review_value, status: number(row.sams_status), blocked: row.sams_blocked === true, requiresReview: row.sams_requiresreview === true,
    summary: text(row.sams_summary), guardrails: text(row.sams_guardrails), conditions: text(row.sams_conditions), rules: '', reviewer: text(row.sams_reviewer), decisionDate: text(row.sams_decisiondate), createdOn: text(row.createdon),
  }));
}
function overrides(data: FinanceData): Record<string, CreditOverride> {
  return Object.fromEntries(data.estimates.filter(row => row.sams_useplatformcredits === false).map(row => {
    const credits = row.sams_creditsmonthlyoverride ?? null;
    if (!isAmount(credits) || !row.sams_creditoverridereason?.trim()) throw new Error('A Finance credit override is missing its forecast or reason.');
    return [row._sams_usecaseid_value, { credits, reason: row.sams_creditoverridereason }];
  }));
}
export async function primeGuidedWorkspace(access: DomainAccess, records: UseCaseRecord[]) {
  const [config, snapshots, connectors, connectorPlans, reviews, finance, security] = await Promise.all([
    loadProductConfiguration(), loadAssessmentWorkspace(), catalog(), plans(),
    access.platformEdit || access.securityEdit || access.financeEdit ? loadWorkspaceReviews() : Promise.resolve([]),
    access.financeRead ? loadFinance() : Promise.resolve(null),
    access.securityRead ? coreReviews() : Promise.resolve([]),
  ]);
  if (!config) throw new Error('Organization review settings have not been installed.');
  installWorkspace({
    access, records, configuration: config, catalog: connectors,
    snapshots: Object.fromEntries(snapshots.map(row => [row.id, row.snapshot])),
    connectorPlans: connectorPlans.filter(plan => snapshots.some(row => row.id === plan.useCaseId && row.snapshot.cycle === plan.cycle)),
    reviews, rates: finance?.configuration ?? null, financial: finance ? financialCases(records, finance, true) : [],
    creditOverrides: finance ? overrides(finance) : {}, security: { reviews: security },
    illustrativeCases: new Set(snapshots.filter(row => row.illustrative).map(row => row.id)),
    publicConditions: Object.fromEntries(snapshots.map(row => [row.id, row.publicConditions])),
  });
}
function permission(key: keyof Omit<DomainAccess, 'userId'>) {
  if (!current().access[key]) throw new Error('Your authenticated privileges do not permit this operation.');
}
async function editablePlan(id: string): Promise<AssessmentSnapshot> {
  permission('platformEdit');
  const snapshot = await loadAssessment(id);
  if (!guidedEditable(snapshot) || snapshot.platform === 'completed') throw new Error('This plan is locked or uses a preserved earlier assessment. Reassess before changing it.');
  return snapshot;
}
async function reloadPlans() {
  const next = await plans();
  updateWorkspace(value => { value.connectorPlans = next.filter(plan => value.snapshots[plan.useCaseId]?.cycle === plan.cycle); });
}
/** Re-reads one case's connector plans and how many target systems were submitted. The coordinator writes the intake
 * suggestions about a minute after submission, usually after the page opened, so the case page keeps them current. */
export async function refreshCaseConnectors(useCaseId: string, cycle: string) {
  if (!GUID.test(useCaseId)) return;
  const [rows, systems] = await Promise.all([
    readRows<RawPlan>('sams_connectorassessments', planColumns, { filter: `sams_planprotocol eq 3 and _sams_usecaseid_assessment_value eq ${useCaseId}`, orderBy: ['createdon asc'] }),
    readRows<{ sams_usecasesystemid: string }>('sams_usecasesystems', ['sams_usecasesystemid'], { filter: `_sams_usecaseid_value eq ${useCaseId}` }),
  ]);
  publishCasePlans(useCaseId, rows.map(planFromRow).filter(plan => plan.cycle === cycle), systems.length);
}
async function reloadFinance() {
  const next = await loadFinance();
  updateWorkspace(value => { value.rates = next.configuration; value.financial = financialCases(value.records, next, true); value.creditOverrides = overrides(next); });
}
/** Reloads financial estimates and post-go-live actuals into the shared workspace after a save outside Insights. */
export const refreshFinanceWorkspace = reloadFinance;

export const DELIVERY = { approved: BASE + 4, inBuild: BASE + 5, live: BASE + 6 } as const;
/** Platform moves an approved case into delivery. Live records the go-live month (a completed month or the current one);
 * the Delivery Status Changes flow copies it to the financial estimate for actuals and reverts unapproved changes. */
export async function setDeliveryStatus(id: string, status: number, goLiveMonth: string | null) {
  permission('platformEdit');
  const snapshot = await loadAssessment(id);
  if (!snapshot.decisionOn || (snapshot.finalDecision !== 'accepted' && snapshot.finalDecision !== 'conditional')) throw new Error('Delivery can start only after the final decision approves the case.');
  if (![DELIVERY.approved, DELIVERY.inBuild, DELIVERY.live].includes(status as never)) throw new Error('Choose Approved, In build or Live.');
  if (status === DELIVERY.live && !(goLiveMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(goLiveMonth))) throw new Error('Choose the go-live month.');
  const thisMonth = new Date().toISOString().slice(0, 7);
  if (status === DELIVERY.live && goLiveMonth && goLiveMonth > thisMonth) throw new Error('The go-live month cannot be in the future. Mark the case Live when it goes live.');
  await updateRow('sams_usecases', id, { sams_status: status, ...(status === DELIVERY.live ? { sams_golivemonth: `${goLiveMonth}-01` } : {}) });
  // The flow copies the go-live month to the estimate a moment later; show it in Delivery and Actuals straight away.
  if (status === DELIVERY.live) updateWorkspace(value => { value.financial = value.financial.map(row => row.id === id ? { ...row, goLiveMonth } : row); });
}
const delay = () => new Promise(resolve => setTimeout(resolve, 2000));
type Receipt = { state: 'applied' | 'pending' | 'rejected' | 'error'; message?: string };
const CONFIRM_ATTEMPTS = 90;
async function planReceipt(id: string, revision: string): Promise<Receipt> {
  const row = (await readRows<RawPlan>('sams_connectorassessments', planColumns, { filter: `sams_connectorassessmentid eq ${id}` }))[0];
  if (!row) return { state: 'error', message: 'This connector plan is no longer accessible. Reopen the case before changing it again.' };
  if (row.sams_planappliedrevision === revision) return { state: 'applied' };
  if (row.sams_planprocessedrevision === revision) return { state: 'rejected', message: text(row.sams_planprocessingmessage) || 'The connector change was not accepted.' };
  return { state: 'pending' };
}
/** Confirms a connector change in the background (about 3 minutes at most), so the page never waits on the flow. A plan
 * that is not accepted shows its reason on the connector; a decision or timeout records it for the connector card. */
function confirmInBackground(planId: string, useCaseId: string, kind: 'plan' | 'decision', check: () => Promise<Receipt>) {
  startConnectorWork(planId, useCaseId, kind);
  void (async () => {
    let failure = 'Still not confirmed after 3 minutes. The confirming flow may be busy or turned off. Reopen the case later before changing this connector again.';
    try {
      for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt++) {
        await delay();
        const receipt = await check();
        if (receipt.state === 'pending') continue;
        await reloadPlans();
        failure = receipt.state === 'applied' || (receipt.state === 'rejected' && kind === 'plan') ? '' : receipt.message ?? 'The connector change was not accepted.';
        break;
      }
    } catch (error) { failure = error instanceof Error ? error.message : 'The connector change could not be confirmed. Reopen the case to check it.'; }
    finally { endConnectorWork(planId, kind, failure); }
  })();
}
export async function saveCatalogConnector(input: PolicyConnector) {
  const access = current().access; const canClassify = access.registryEdit || access.productAdmin;
  const existing = input.id ? (await readRows<RawConnector>('sams_connectors', catalogColumns, { filter: `sams_connectorid eq ${input.id}` }))[0] : null;
  if (!canClassify && (!access.platformEdit || existing || input.approval !== 'not-approved')) throw new Error('Only Security or Product Admin can classify catalog entries. Solutioning can create a pending proposal.');
  if (input.id && !existing) throw new Error('The catalog entry no longer exists.');
  if (existing && rowVersion(existing.versionnumber) !== input.revision) throw new Error('The catalog changed while you edited it. Reopen before saving.');
  if (!input.name.trim() || !input.description.trim()) throw new Error('Provide a connector name and target-system description.');
  if (input.kind === 'standard' && (!input.apiName.trim() || !input.documentation.trim())) throw new Error('Documented connectors need their API identifier and official documentation link.');
  if (input.documentation) {
    const url = new URL(input.documentation);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS documentation link without credentials.');
  }
  const duplicate = current().catalog.some(row => row.id !== input.id && (row.name.toLowerCase() === input.name.trim().toLowerCase() || input.apiName.trim() && row.apiName === input.apiName.trim()));
  if (duplicate) throw new Error('A matching catalog entry exists. Select it instead of creating a duplicate.');
  const id = input.id || crypto.randomUUID();
  const body = {
    sams_name: input.name.trim(), sams_catalogdescription: input.description.trim(), sams_iscustom: input.kind === 'custom',
    sams_apiname: input.apiName.trim() || `custom_${id.replaceAll('-', '')}`, sams_documentationurl: input.documentation.trim(),
    ...(canClassify ? { sams_catalogaliases: JSON.stringify(input.aliases.map(value => value.trim().toLowerCase()).filter(Boolean)), sams_approvalpolicy: BASE + connectorApprovals.indexOf(input.approval), sams_approvalrequirements: JSON.stringify(input.approvalRequirements.map(value => value.trim()).filter(Boolean)), sams_catalogreviewpending: input.approval === 'not-approved' && input.pendingCatalogReview } : {}),
  };
  if (input.id) await updateRow('sams_connectors', id, body);
  else await createRow('sams_connectors', { ...body, sams_connectorid: id });
  const fresh = await catalog();
  updateWorkspace(value => { value.catalog = fresh; });
  const saved = fresh.find(row => row.id === id);
  if (!saved) throw new Error('The write was accepted but the catalog entry is not readable. Inspect before repeating it.');
  return saved;
}
/** Applies an uploaded catalog workbook: new entries and policy updates, four writes at a time. An entry someone changed
 * since the upload is skipped (re-upload to apply it). Returns the problems per connector; the rest is saved. */
export async function importCatalog(plan: CatalogImport, includeBlank: boolean, progress: (done: number, total: number) => void) {
  const access = current().access;
  if (!access.registryEdit && !access.productAdmin) throw new Error('Only Security or Product Admin can import catalog policies.');
  const latest = new Map((await catalog()).map(row => [row.id, row.revision]));
  const jobs: { name: string; run: () => Promise<void> }[] = [
    ...plan.adds.map(row => ({ name: row.name, run: () => createRow('sams_connectors', { ...newCatalogFields(row, true), sams_connectorid: crypto.randomUUID() }) })),
    ...(includeBlank ? plan.blank : []).map(row => ({ name: row.name, run: () => createRow('sams_connectors', { ...newCatalogFields(row, false), sams_connectorid: crypto.randomUUID() }) })),
    ...plan.updates.map(update => ({ name: update.connector.name, run: async () => {
      if (latest.get(update.connector.id) !== update.connector.revision) throw new Error('it changed after you uploaded; upload again to apply it');
      await updateRow('sams_connectors', update.connector.id, updatedCatalogFields(update));
    } })),
  ];
  const failures: string[] = []; let done = 0; let next = 0;
  progress(0, jobs.length);
  async function worker() {
    while (next < jobs.length) {
      const job = jobs[next++];
      try { await job.run(); } catch (error) { failures.push(`${job.name}: ${error instanceof Error ? error.message : 'not saved'}`); }
      progress(++done, jobs.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, worker));
  const fresh = await catalog();
  updateWorkspace(value => { value.catalog = fresh; });
  return { saved: jobs.length - failures.length, failures };
}
export async function addCaseConnector(id: string, connectorId: string, targetSystem: string, rationale: string) {
  const snapshot = await editablePlan(id);
  const connector = current().catalog.find(row => row.id === connectorId);
  if (!connector || !targetSystem.trim() || !rationale.trim() || !snapshot.cycle) throw new Error('Select a connector, name its target system and explain the scope.');
  if (connector.illustrativeOnly && !current().illustrativeCases.has(id)) throw new Error('Illustrative connectors cannot be used in operational cases.');
  if (current().connectorPlans.some(row => row.useCaseId === id && row.connectorId === connectorId && row.included && row.targetSystem.toLowerCase() === targetSystem.trim().toLowerCase())) throw new Error('This connector is already included for the target system.');
  const planId = crypto.randomUUID(); const revision = crypto.randomUUID();
  await createRow('sams_connectorassessments', {
    sams_connectorassessmentid: planId, sams_name: `${targetSystem.trim().slice(0, 160)} / connector plan`,
    sams_plankey: `${id}|${snapshot.cycle}|${planId}`, sams_planprotocol: 3, sams_plancycle: snapshot.cycle,
    sams_plantarget: targetSystem.trim(), sams_planrationale: rationale.trim(), sams_planincluded: true, sams_planinputrevision: revision,
    'sams_UseCaseId_Assessment@odata.bind': `/sams_usecases(${id})`, 'sams_ConnectorId_Assessment@odata.bind': `/sams_connectors(${connectorId})`,
  });
  await reloadPlans();
  confirmInBackground(planId, id, 'plan', () => planReceipt(planId, revision));
}
export async function setCaseConnectorIncluded(planId: string, included: boolean, reason: string) {
  const plan = current().connectorPlans.find(row => row.id === planId);
  if (!plan || !reason.trim()) throw new Error('Select the case connector and explain the scope change.');
  await editablePlan(plan.useCaseId);
  const revision = crypto.randomUUID();
  await updateRow('sams_connectorassessments', planId, { sams_planincluded: included, sams_planchangereason: reason.trim(), sams_planinputrevision: revision });
  await reloadPlans();
  confirmInBackground(planId, plan.useCaseId, 'plan', () => planReceipt(planId, revision));
}
export async function reviewCaseConnector(planId: string, input: { cycle: string; catalogRevision: string; outcome: ConnectorOutcome; notes: string; conditions: string; acknowledgedRequirements?: string[] }) {
  const plan = current().connectorPlans.find(row => row.id === planId); const connector = current().catalog.find(row => row.id === plan?.connectorId);
  if (!plan || !connector || !plan.included || plan.pending) throw new Error('Wait for a validated connector plan before reviewing its use.');
  const snapshot = await loadAssessment(plan.useCaseId);
  const domain = snapshot.securityRequired ? 'security' : 'platform';
  permission(domain === 'security' ? 'securityEdit' : 'platformEdit');
  if (!guidedEditable(snapshot) || snapshot.cycle !== input.cycle || input.catalogRevision !== connector.revision) throw new Error('The case or catalog changed. Reload before reviewing.');
  if (snapshot.securityRequired ? snapshot.platform !== 'completed' || snapshot.securityChecklist === 'completed' : snapshot.platform === 'completed') throw new Error('This connector decision is outside the active owning review.');
  if (connector.approval === 'always-blocked' || !connectorReviewRequired(connector)) throw new Error('This connector is always blocked or does not need an individual case decision.');
  if (!input.notes.trim() || input.outcome === 'conditional' && !input.conditions.trim()) throw new Error('Provide accountable notes and any required conditions.');
  const row = (await loadDomainReviews(plan.useCaseId, input.cycle)).find(row => row.domain === domain);
  if (!row || row.protocol !== 3) throw new Error('The owning team review is not accessible under the guided protocol.');
  const revision = crypto.randomUUID();
  await updateRow('sams_domainreviews', row.id, { sams_connectordecisionrevision: revision, sams_connectordecisionrequest: JSON.stringify({ ...input, planId, useCaseId: plan.useCaseId, revision }) });
  confirmInBackground(planId, plan.useCaseId, 'decision', async () => {
    const actual = (await loadDomainReviews(plan.useCaseId, input.cycle)).find(value => value.id === row.id);
    if (actual?.connectorAppliedRevision === revision) return { state: 'applied' };
    if (actual?.connectorProcessedRevision === revision) return { state: 'rejected', message: actual.connectorProcessing || 'The connector decision was not accepted.' };
    return { state: 'pending' };
  });
}
/** Activity for a change the app has just saved. The saved change stands even if the entry can't be written. */
async function logActivity(id: string, entry: ActivityEntry | null) {
  if (!entry) return;
  try { await recordCaseActivity(id, current().records.find(row => row.id === id)?.number, entry); }
  catch (failure) { console.error('The change is saved, but its Activity entry could not be recorded.', failure); }
}
export async function savePlatformForecast(id: string, credits: number | null, tool: number | null, rationale: string, previous?: { credits: number | null; drivers: string | null }) {
  await editablePlan(id);
  if (credits !== null && (!isAmount(credits) || !Number.isInteger(credits)) || tool !== null && !TOOL_OPTIONS.some(value => value === tool) || !rationale.trim()) throw new Error('Provide a valid monthly credit forecast, supported tool and rationale.');
  const drivers = previous && previous.credits !== credits ? { sams_creditdrivers: revisedCreditDrivers(previous.drivers, previous.credits, credits, rationale) } : {};
  await updateRow('sams_usecases', id, { sams_estimatedmonthlycredits: credits, sams_creditband: creditBandFor(credits), sams_recommendedtool: tool, sams_rationale: rationale.trim(), ...drivers });
  if (previous) await logActivity(id, forecastActivity(previous.credits, credits, rationale));
}
export async function savePlatformBaseline(id: string, hours: number | null, assumptions: string) {
  await editablePlan(id);
  if (hours !== null && (!Number.isInteger(hours) || hours < 0 || hours > 1000000) || !assumptions.trim()) throw new Error('Provide whole usable team hours (or unknown) and their evidence.');
  await updateRow('sams_usecases', id, { sams_hourssavedpermonth: hours, sams_assumptions: assumptions.trim() });
}
/** Solutioning's manual value and feasibility scores, from its last step or the final decision. Priority and the quadrant
 * follow them and are saved with them, so the matrix, list filters and sorting update at once. */
export async function savePlatformScores(id: string, value: number | null, feasibility: number | null, reason: string, stage: 'platform' | 'decision' = 'platform') {
  permission('platformEdit');
  const snapshot = await loadAssessment(id);
  if (!guidedEditable(snapshot)) throw new Error('The final decision is recorded. Reopen the decision before changing the scores.');
  const problem = scoreChangeProblem(value, feasibility, reason);
  if (problem) throw new Error(problem);
  const record = current().records.find(row => row.id === id);
  const before = { value: record?.valueScore ?? null, feasibility: record?.feasibilityScore ?? null };
  const quadrant = quadrantFor(value, feasibility);
  await updateRow('sams_usecases', id, { sams_valuescore: value, sams_feasibilityscore: feasibility, sams_priorityscore: priorityFor(value, feasibility), sams_valuequadrant: quadrant ? quadrantValue(quadrant) : null, sams_scorereason: reason.trim() });
  await logActivity(id, scoreActivity(before, { value, feasibility }, reason, stage));
}
export async function saveFinancialCase(item: FinancialCase, rates: OrganizationRates, original?: Pick<FinancialCase, 'hoursMonthly' | 'department'>, creditSource?: { override: CreditOverride | null }, benefitsBefore?: BusinessOutcome[]) {
  permission('financeEdit');
  const snapshot = await loadAssessment(item.id);
  if (decisionLocked(snapshot)) throw new Error('Reopen the Solutioning review before editing a forecast after the final decision. Post-go-live actuals remain separate.');
  const hoursBefore = current().financial.find(row => row.id === item.id)?.hoursOverride ?? null;
  if (benefitsBefore) await saveBenefitDecisions(benefitsBefore, item.outcomes);
  await saveEstimate(item, rates, original, creditSource); await reloadFinance();
  if (item.hoursOverride !== undefined) await logActivity(item.id, hoursActivity(hoursBefore, item.hoursOverride, item.hoursMonthly, item.hoursOverrideReason));
}
/** Records or updates Finance's single post-go-live review. Problems are listed together; Activity names what changed. */
export async function saveActualsReview(item: FinancialCase, review: ActualsReview, project: { amount: number | null; month: string | null }, rates: OrganizationRates) {
  permission('financeEdit');
  const problems = reviewInputProblems(review, project, item);
  if (problems.length) throw new SaveBlocked(problems);
  const before = current().financial.find(row => row.id === item.id) ?? item;
  await saveReviewFields(item, review, project, rates); await reloadFinance();
  await logActivity(item.id, actualsReviewActivity(before.review, review, { amount: before.actualInvestment, month: before.actualInvestmentMonth }, { amount: project.amount, month: project.amount ? project.month : null }, usableHours(item)));
}
export async function saveSecurityControls(id: string, controls: string) {
  permission('securityEdit'); const snapshot = await loadAssessment(id);
  if (!guidedEditable(snapshot) || !snapshot.securityRequired || snapshot.platform !== 'completed' || snapshot.securityChecklist === 'completed' || !controls.trim() || !snapshot.cycle) throw new Error('Document controls in an active Security review after Solutioning handoff.');
  const row = (await loadDomainReviews(id, snapshot.cycle)).find(row => row.domain === 'security');
  if (!row) throw new Error('Your owning Security review is not accessible.');
  const revision = crypto.randomUUID();
  await updateRow('sams_domainreviews', row.id, { sams_securitycontrols: controls.trim(), sams_reviewstate: BASE + reviewStates.indexOf('in-progress'), sams_requestedbasis: row.basisRevision ?? '', sams_inputrevision: revision });
  for (let attempt = 0; attempt < 20; attempt++) {
    const actual = (await loadDomainReviews(id, snapshot.cycle)).find(value => value.id === row.id);
    if (actual?.appliedRevision === revision) return;
    if (actual?.processedRevision === revision) throw new Error(actual.processing || 'The controls were not validated.');
    await delay();
  }
  throw new Error('The controls are stored but processing is not confirmed. Reopen the review before repeating the request.');
}
