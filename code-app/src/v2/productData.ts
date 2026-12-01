import { createRow, GUID, readRows, updateRow, V } from './data';
import { getContext } from '@microsoft/power-apps/app';
import { agentLinkProblem, playUrl, recommendedSettings, type SetupState } from './setupModel';
import { domainDecision, domainNumbers, domainState, reviewDecisions, reviewStates, validateDomainReview, type AssessmentDomain, type AssessmentSnapshot, type DomainReview } from './assessmentModel';
import { recipientList, reviewTeamCandidates, validateDecisionTemplate, type RoutingDomain } from './productModel';
import { publishAssessment, publishReviews } from './workspaceStore';

export type ReviewDomain = RoutingDomain;
export interface DomainRouting { teamId: string; enabled: boolean; recipients: string; destination: number; teamsTeam: string; teamsChannel: string; teamsChat: string }
export interface ProductConfiguration {
  id: string; revision: number; security: boolean; finance: boolean;
  appUrl: string; testOnly: boolean; testRecipient: string; completionEmail: boolean;
  emailSubject: string; emailBody: string;
  routing: Record<ReviewDomain, DomainRouting>;
}
interface ProductRow {
  sams_productconfigurationid: string;
  sams_revision?: number; sams_securityenabled?: boolean; sams_financeenabled?: boolean;
  sams_appurl?: string; sams_testonly?: boolean; sams_testrecipient?: string;
  sams_completionemailenabled?: boolean; sams_emailsubject?: string; sams_emailbody?: string;
  _sams_platformteamid_value?: string; _sams_securityteamid_value?: string; _sams_financeteamid_value?: string;
  sams_platformteamsenabled?: boolean; sams_platformrecipients?: string; sams_platformdestination?: number;
  sams_platformteamsteam?: string; sams_platformteamschannel?: string; sams_platformteamschat?: string;
  sams_securityteamsenabled?: boolean; sams_securityrecipients?: string; sams_securitydestination?: number;
  sams_securityteamsteam?: string; sams_securityteamschannel?: string; sams_securityteamschat?: string;
  sams_financeteamsenabled?: boolean; sams_financerecipients?: string; sams_financedestination?: number;
  sams_financeteamsteam?: string; sams_financeteamschannel?: string; sams_financeteamschat?: string;
}
export interface OwnerTeam { teamid: string; name: string }
interface SnapshotRow {
  sams_usecaseid: string; sams_assessmentcycle?: string; sams_assessmentconfigrevision?: number;
  sams_assessmentrequestedon?: string; sams_status?: number;
  sams_assessmentsecurityrequired?: boolean; sams_assessmentfinancerequired?: boolean;
  sams_assessmentstate?: number; sams_platformreviewstate?: number; sams_financereviewstate?: number;
  sams_platformreviewdecision?: number; sams_financereviewdecision?: number;
  sams_securitystatus?: number; sams_assessmentcompletedon?: string; sams_assessmenterror?: string;
  sams_assessmentjourneyversion?: number; sams_securitycheckliststate?: number; sams_decisionreviewstate?: number;
  sams_finaldecision?: number; sams_decisionsummary?: string; sams_decisionrecordedon?: string; sams_decisionrecordedby?: string;
  sams_platformchecklistcount?: number; sams_securitychecklistcount?: number; sams_financechecklistcount?: number; sams_decisionchecklistcount?: number;
  sams_illustrativeonly?: boolean; sams_publicreviewconditions?: string;
}
interface ReviewRow {
  sams_domainreviewid: string; _sams_usecaseid_value: string; sams_domain: number; sams_cycle: string;
  sams_reviewstate?: number; sams_reviewdecision?: number; sams_notes?: string; sams_conditions?: string;
  sams_reviewedby?: string; sams_reviewedon?: string; sams_processingmessage?: string;
  sams_authoritativecase: string; sams_authoritativecycle: string; sams_authoritativedomain: number;
  sams_appliednotes?: string; sams_appliedconditions?: string;
  sams_requesterresponse?: string; sams_appliedrequesterresponse?: string; sams_appliedrevision?: string; sams_processedrevision?: string;
  sams_step1?: boolean; sams_step2?: boolean; sams_step3?: boolean; sams_step4?: boolean;
  sams_appliedstep1?: boolean; sams_appliedstep2?: boolean; sams_appliedstep3?: boolean; sams_appliedstep4?: boolean;
  sams_reviewprotocol?: number; sams_reviewbasis?: string; sams_securitycontrols?: string; sams_appliedsecuritycontrols?: string;
  sams_connectorappliedrevision?: string; sams_connectorprocessedrevision?: string; sams_connectorprocessingmessage?: string;
}
export interface DeliveryRow {
  sams_notificationdeliveryid: string; sams_name: string; sams_domain?: number; sams_channel?: number;
  sams_recipient?: string; sams_deliverystate?: number; sams_istest?: boolean; sams_error?: string;
  sams_deliveredon?: string; createdon?: string;
  sams_event?: string;
}
const productColumns = [
  'sams_productconfigurationid', 'sams_revision', 'sams_securityenabled', 'sams_financeenabled', 'sams_appurl', 'sams_testonly', 'sams_testrecipient', 'sams_completionemailenabled', 'sams_emailsubject', 'sams_emailbody',
  ...(['platform', 'security', 'finance'] as const).flatMap(domain => [`_sams_${domain}teamid_value`, `sams_${domain}teamsenabled`, `sams_${domain}recipients`, `sams_${domain}destination`, `sams_${domain}teamsteam`, `sams_${domain}teamschannel`, `sams_${domain}teamschat`]),
];

// Settings change rarely but are read on every case poll and page visit; a short cache keeps those reads instant.
let configurationCache: { at: number; value: Promise<ProductConfiguration | null> } | null = null;
let teamCache: { at: number; value: Promise<OwnerTeam[]> } | null = null;
const CONFIGURATION_TTL_MS = 60000;
function cached<T>(entry: { at: number; value: Promise<T> } | null, maxAgeMs: number, load: () => Promise<T>, keep: (entry: { at: number; value: Promise<T> } | null) => void) {
  if (entry && Date.now() - entry.at < maxAgeMs) return entry.value;
  const next = { at: Date.now(), value: load() };
  keep(next);
  next.value.catch(() => keep(null));
  return next.value;
}

export function loadProductConfiguration(maxAgeMs = CONFIGURATION_TTL_MS): Promise<ProductConfiguration | null> {
  return cached(configurationCache, maxAgeMs, readProductConfiguration, entry => { configurationCache = entry; });
}

async function readProductConfiguration(): Promise<ProductConfiguration | null> {
  const rows = await readRows<ProductRow>('sams_productconfigurations', productColumns, { filter: "sams_code eq 'default'" });
  if (rows.length > 1) throw new Error('Multiple default product configurations exist; process modes cannot be guessed.');
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.sams_productconfigurationid, revision: row.sams_revision ?? 1,
    security: row.sams_securityenabled === true, finance: row.sams_financeenabled === true,
    appUrl: row.sams_appurl ?? '', testOnly: row.sams_testonly !== false, testRecipient: row.sams_testrecipient ?? '',
    completionEmail: row.sams_completionemailenabled === true, emailSubject: row.sams_emailsubject ?? '', emailBody: row.sams_emailbody ?? '',
    routing: {
      platform: { teamId: row._sams_platformteamid_value ?? '', enabled: row.sams_platformteamsenabled === true, recipients: row.sams_platformrecipients ?? '', destination: row.sams_platformdestination ?? V, teamsTeam: row.sams_platformteamsteam ?? '', teamsChannel: row.sams_platformteamschannel ?? '', teamsChat: row.sams_platformteamschat ?? '' },
      security: { teamId: row._sams_securityteamid_value ?? '', enabled: row.sams_securityteamsenabled === true, recipients: row.sams_securityrecipients ?? '', destination: row.sams_securitydestination ?? V, teamsTeam: row.sams_securityteamsteam ?? '', teamsChannel: row.sams_securityteamschannel ?? '', teamsChat: row.sams_securityteamschat ?? '' },
      finance: { teamId: row._sams_financeteamid_value ?? '', enabled: row.sams_financeteamsenabled === true, recipients: row.sams_financerecipients ?? '', destination: row.sams_financedestination ?? V, teamsTeam: row.sams_financeteamsteam ?? '', teamsChannel: row.sams_financeteamschannel ?? '', teamsChat: row.sams_financeteamschat ?? '' },
    },
  };
}

export const loadOwnerTeams = (maxAgeMs = 5 * CONFIGURATION_TTL_MS) => cached(teamCache, maxAgeMs, async () => reviewTeamCandidates(await readRows<OwnerTeam & { isdefault?: boolean; systemmanaged?: boolean }>('teams', ['teamid', 'name', 'isdefault', 'systemmanaged'], { filter: 'teamtype eq 0 or teamtype eq 2 or teamtype eq 3', orderBy: ['name asc'] })), entry => { teamCache = entry; });
export const loadDeliveries = () => readRows<DeliveryRow>('sams_notificationdeliveries', ['sams_notificationdeliveryid', 'sams_name', 'sams_event', 'sams_domain', 'sams_channel', 'sams_recipient', 'sams_deliverystate', 'sams_istest', 'sams_error', 'sams_deliveredon', 'createdon'], { orderBy: ['createdon desc'], top: 50 });

export async function saveProductConfiguration(config: ProductConfiguration) {
  const body: Record<string, string | number | boolean | null> = {
    sams_name: 'Organization product settings', sams_code: 'default', sams_revision: config.revision + 1,
    sams_securityenabled: config.security, sams_financeenabled: config.finance,
    sams_appurl: config.appUrl.trim(), sams_testonly: config.testOnly, sams_testrecipient: config.testRecipient.trim().toLowerCase(),
    sams_completionemailenabled: config.completionEmail, sams_emailsubject: config.emailSubject, sams_emailbody: config.emailBody,
  };
  if (config.appUrl) {
    const url = new URL(config.appUrl);
    if (url.protocol !== 'https:' || (url.hostname !== 'apps.powerapps.com' && !url.hostname.endsWith('.powerapps.com')) || url.username || url.password) throw new Error('Use the HTTPS Power Apps Code App Play URL.');
  }
  validateDecisionTemplate(config.emailSubject, config.emailBody, config.completionEmail);
  if (config.testOnly && recipientList(config.testRecipient).length !== 1) throw new Error('Designated-recipient delivery requires one authorized email address.');
  for (const domain of ['platform', 'security', 'finance'] as const) {
    const route = config.routing[domain];
    if (!GUID.test(route.teamId)) throw new Error(`Choose the ${domain} Dataverse owner team.`);
    body[`sams_${domain[0].toUpperCase() + domain.slice(1)}TeamId@odata.bind`] = `/teams(${route.teamId})`;
    body[`sams_${domain}teamsenabled`] = route.enabled;
    body[`sams_${domain}recipients`] = recipientList(route.recipients).join(';');
    body[`sams_${domain}destination`] = route.destination;
    body[`sams_${domain}teamsteam`] = route.teamsTeam.trim();
    body[`sams_${domain}teamschannel`] = route.teamsChannel.trim();
    body[`sams_${domain}teamschat`] = route.teamsChat.trim();
    if ((domain === 'platform' || config[domain]) && route.enabled && !config.testOnly) {
      if (route.destination === V && !recipientList(route.recipients).length) throw new Error(`Choose individual recipients for ${domain}.`);
      if (route.destination === V + 1 && (!route.teamsTeam || !route.teamsChannel)) throw new Error(`Configure both Team and Channel IDs for ${domain}.`);
      if (route.destination === V + 2 && !route.teamsChat) throw new Error(`Configure the existing group-chat ID for ${domain}.`);
    }
  }
  if (config.id) await updateRow('sams_productconfigurations', config.id, body);
  else await createRow('sams_productconfigurations', { ...body, sams_productconfigurationid: crypto.randomUUID() });
  configurationCache = null;
}

/** Creates the recommended settings; the First-run Setup flow then creates and assigns the review teams. */
export async function startFirstRunSetup() {
  const existing = await readRows<ProductRow>('sams_productconfigurations', ['sams_productconfigurationid'], { filter: "sams_code eq 'default'" });
  if (existing.length) throw new Error('Organization settings already exist. Reload Configuration.');
  const context = await getContext();
  const body = recommendedSettings(context.user.userPrincipalName ?? '', playUrl(context.app.environmentId, context.app.appId, context.user.tenantId));
  await createRow('sams_productconfigurations', { ...body, sams_productconfigurationid: crypto.randomUUID() });
  configurationCache = null; teamCache = null;
}

interface VariableDefinition { environmentvariabledefinitionid: string }
interface VariableValue { environmentvariablevalueid: string; value?: string }
async function agentLinkRows() {
  const definitions = await readRows<VariableDefinition>('environmentvariabledefinitions', ['environmentvariabledefinitionid'], { filter: "schemaname eq 'sams_IntakeAgentUrl'" });
  if (definitions.length !== 1) throw new Error('The sams_IntakeAgentUrl environment variable is missing. Reimport the solution.');
  const values = await readRows<VariableValue>('environmentvariablevalues', ['environmentvariablevalueid', 'value'], { filter: `statecode eq 0 and _environmentvariabledefinitionid_value eq ${definitions[0].environmentvariabledefinitionid}` });
  return { definition: definitions[0].environmentvariabledefinitionid, values };
}

export async function loadSetupState(config: ProductConfiguration | null): Promise<SetupState> {
  const [rates, connectors, link] = await Promise.all([
    readRows<{ sams_roiconfigurationid: string }>('sams_roiconfigurations', ['sams_roiconfigurationid'], { filter: "sams_code eq 'default'" }),
    readRows<{ sams_connectorid: string }>('sams_connectors', ['sams_connectorid']),
    agentLinkRows(),
  ]);
  return {
    settings: !!config, rates: rates.length > 0, connectors: connectors.length, agentLink: link.values[0]?.value ?? '',
    teams: config ? { platform: config.routing.platform.teamId, security: config.routing.security.teamId, finance: config.routing.finance.teamId } : null,
  };
}

/** Sets the Submit an idea link to the published intake agent (the sams_IntakeAgentUrl environment variable). */
export async function saveAgentLink(url: string) {
  const problem = agentLinkProblem(url);
  if (problem) throw new Error(problem);
  const { definition, values } = await agentLinkRows();
  if (values.length > 1) throw new Error('More than one value is set for the intake agent link. Remove the extra value in the solution\'s environment variables.');
  if (values.length) await updateRow('environmentvariablevalues', values[0].environmentvariablevalueid, { value: url.trim() });
  else await createRow('environmentvariablevalues', { schemaname: 'sams_IntakeAgentUrl', value: url.trim(), 'EnvironmentVariableDefinitionId@odata.bind': `/environmentvariabledefinitions(${definition})` });
}

export async function queueDeliveryCheck(config: ProductConfiguration, channel: 'teams' | 'email', signedInEmail: string) {
  if (!config.testOnly || config.testRecipient.trim().toLowerCase() !== signedInEmail.trim().toLowerCase()) throw new Error('Delivery checks are restricted to the signed-in account with designated-recipient delivery selected.');
  const id = crypto.randomUUID();
  await createRow('sams_notificationdeliveries', {
    sams_notificationdeliveryid: id, sams_name: `Delivery check / ${channel}`,
    sams_eventkey: `delivery-check-${id}`, sams_event: 'delivery-check', sams_domain: V,
    sams_channel: channel === 'teams' ? V : V + 1, sams_recipient: config.testRecipient.trim().toLowerCase(),
    sams_destination: V, sams_subject: 'Use Case Studio - delivery check',
    sams_message: 'This message confirms that the configured Use Case Studio connection can send to the designated recipient. It does not change a use-case decision or notify a requester.',
    sams_deliverystate: V, sams_istest: true,
  });
}

const snapshotColumns = ['sams_usecaseid', 'sams_status', 'sams_assessmentcycle', 'sams_assessmentrequestedon', 'sams_assessmentjourneyversion', 'sams_assessmentsecurityrequired', 'sams_assessmentfinancerequired', 'sams_assessmentstate', 'sams_platformreviewstate', 'sams_platformreviewdecision', 'sams_financereviewstate', 'sams_financereviewdecision', 'sams_securitystatus', 'sams_securitycheckliststate', 'sams_decisionreviewstate', 'sams_finaldecision', 'sams_decisionsummary', 'sams_decisionrecordedon', 'sams_decisionrecordedby', 'sams_platformchecklistcount', 'sams_securitychecklistcount', 'sams_financechecklistcount', 'sams_decisionchecklistcount', 'sams_assessmentcompletedon', 'sams_assessmenterror', 'sams_illustrativeonly', 'sams_publicreviewconditions'];

function snapshotFromRow(row: SnapshotRow): AssessmentSnapshot {
  return {
    cycle: row.sams_assessmentcycle ?? null, platform: domainState(row.sams_platformreviewstate), finance: domainState(row.sams_financereviewstate),
    requestKey: row.sams_assessmentrequestedon ?? null, lifecycleStatus: row.sams_status ?? null,
    journeyVersion: row.sams_assessmentjourneyversion ?? null,
    securityChecklist: domainState(row.sams_securitycheckliststate), decision: domainState(row.sams_decisionreviewstate),
    finalDecision: domainDecision(row.sams_finaldecision), decisionSummary: row.sams_decisionsummary ?? '', decisionOn: row.sams_decisionrecordedon ?? null, decisionBy: row.sams_decisionrecordedby ?? '',
    counts: { platform: progressCount(row.sams_platformchecklistcount), security: progressCount(row.sams_securitychecklistcount), finance: progressCount(row.sams_financechecklistcount), decision: progressCount(row.sams_decisionchecklistcount) },
    platformDecision: domainDecision(row.sams_platformreviewdecision), financeDecision: domainDecision(row.sams_financereviewdecision),
    security: row.sams_securitystatus ?? null, securityRequired: row.sams_assessmentsecurityrequired === true, financeRequired: row.sams_assessmentfinancerequired === true,
    state: row.sams_assessmentstate ?? null, completedOn: row.sams_assessmentcompletedon ?? null, error: row.sams_assessmenterror ?? '',
  };
}

export async function loadAssessmentWorkspace() {
  const rows = await readRows<SnapshotRow>('sams_usecases', snapshotColumns);
  return rows.map(row => ({ id: row.sams_usecaseid, snapshot: snapshotFromRow(row), illustrative: row.sams_illustrativeonly === true, publicConditions: row.sams_publicreviewconditions ?? '' }));
}

export async function loadAssessment(useCaseId: string): Promise<AssessmentSnapshot> {
  if (!GUID.test(useCaseId)) throw new Error('Invalid use-case identifier.');
  const rows = await readRows<SnapshotRow>('sams_usecases', snapshotColumns, { filter: `sams_usecaseid eq ${useCaseId}` });
  const row = rows[0]; if (!row) throw new Error('The use case is not accessible.');
  const snapshot = snapshotFromRow(row);
  publishAssessment(useCaseId, snapshot, row.sams_publicreviewconditions ?? '');
  return snapshot;
}

const reviewColumns = ['sams_domainreviewid', '_sams_usecaseid_value', 'sams_domain', 'sams_cycle', 'sams_authoritativecase', 'sams_authoritativecycle', 'sams_authoritativedomain', 'sams_reviewstate', 'sams_reviewdecision', 'sams_notes', 'sams_conditions', 'sams_appliednotes', 'sams_appliedconditions', 'sams_reviewedby', 'sams_reviewedon', 'sams_processingmessage', 'sams_requesterresponse', 'sams_appliedrequesterresponse', 'sams_appliedrevision', 'sams_processedrevision', 'sams_step1', 'sams_step2', 'sams_step3', 'sams_step4', 'sams_appliedstep1', 'sams_appliedstep2', 'sams_appliedstep3', 'sams_appliedstep4', 'sams_reviewprotocol', 'sams_reviewbasis', 'sams_securitycontrols', 'sams_appliedsecuritycontrols', 'sams_connectorappliedrevision', 'sams_connectorprocessedrevision', 'sams_connectorprocessingmessage'];

function reviewFromRow(row: ReviewRow): DomainReview {
  if (row.sams_authoritativecase !== row._sams_usecaseid_value || row.sams_authoritativecycle !== row.sams_cycle || row.sams_authoritativedomain !== row.sams_domain) throw new Error('The review identity no longer matches its protected domain/cycle binding. Ask the administrator to repair it; no decision can be applied.');
  return { id: row.sams_domainreviewid, useCaseId: row._sams_usecaseid_value, domain: assessmentDomain(row.sams_domain), cycle: row.sams_cycle, state: domainState(row.sams_reviewstate), decision: domainDecision(row.sams_reviewdecision), notes: row.sams_notes ?? '', conditions: row.sams_conditions ?? '', reviewer: row.sams_reviewedby ?? '', reviewedOn: row.sams_reviewedon ?? null, processing: row.sams_processingmessage ?? '', appliedNotes: row.sams_appliednotes ?? '', appliedConditions: row.sams_appliedconditions ?? '', checklist: [row.sams_step1 === true, row.sams_step2 === true, row.sams_step3 === true, row.sams_step4 === true], appliedChecklist: [row.sams_appliedstep1 === true, row.sams_appliedstep2 === true, row.sams_appliedstep3 === true, row.sams_appliedstep4 === true], requesterResponse: row.sams_requesterresponse ?? '', appliedRequesterResponse: row.sams_appliedrequesterresponse ?? '', appliedRevision: row.sams_appliedrevision ?? '', processedRevision: row.sams_processedrevision ?? '', protocol: row.sams_reviewprotocol ?? 2, basisRevision: row.sams_reviewbasis ?? '', controls: row.sams_securitycontrols ?? '', appliedControls: row.sams_appliedsecuritycontrols ?? '', connectorAppliedRevision: row.sams_connectorappliedrevision ?? '', connectorProcessedRevision: row.sams_connectorprocessedrevision ?? '', connectorProcessing: row.sams_connectorprocessingmessage ?? '' };
}

export async function loadWorkspaceReviews() {
  return (await readRows<ReviewRow>('sams_domainreviews', reviewColumns)).map(reviewFromRow);
}

export async function loadDomainReviews(useCaseId: string, cycle: string): Promise<DomainReview[]> {
  if (!GUID.test(useCaseId) || !GUID.test(cycle)) throw new Error('Invalid assessment identity.');
  const rows = await readRows<ReviewRow>('sams_domainreviews', reviewColumns, { filter: `sams_authoritativecase eq '${useCaseId}' and sams_authoritativecycle eq '${cycle}'` });
  const reviews = rows.map(reviewFromRow);
  publishReviews(useCaseId, cycle, reviews);
  return reviews;
}

export async function saveDomainReview(review: DomainReview) {
  validateDomainReview(review);
  const revision = crypto.randomUUID();
  await updateRow('sams_domainreviews', review.id, {
    sams_reviewstate: V + reviewStates.indexOf(review.state),
    sams_reviewdecision: review.decision ? V + reviewDecisions.indexOf(review.decision) : null,
    sams_notes: review.notes.trim(), sams_conditions: review.conditions.trim(), sams_inputrevision: revision,
    ...(review.protocol === 3 ? { sams_requestedbasis: review.basisRevision ?? '' } : {}),
    sams_requesterresponse: review.requesterResponse.trim(),
    sams_step1: review.checklist[0], sams_step2: review.checklist[1], sams_step3: review.checklist[2], sams_step4: review.checklist[3],
  });
  return revision;
}

export async function requestAssessment(useCaseId: string) {
  await updateRow('sams_usecases', useCaseId, { sams_requestedjourneyversion: 3, sams_assessmentrequestedon: crypto.randomUUID() });
}

function progressCount(value: number | undefined) {
  if (value === undefined || value === null) return 0;
  if (!Number.isInteger(value) || value < 0 || value > 4) throw new Error('The saved checklist progress is invalid. Ask the owning team to review it.');
  return value;
}

function assessmentDomain(value: number): AssessmentDomain {
  for (const domain of ['platform', 'finance', 'security', 'decision'] as const) if (domainNumbers[domain] === value) return domain;
  throw new Error('Unknown assessment stage.');
}
