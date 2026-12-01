import { getContext } from '@microsoft/power-apps/app';
import { Sams_usecasesService } from './generated/services/Sams_usecasesService';
import { Sams_usecasesystemsService } from './generated/services/Sams_usecasesystemsService';
import type { Sams_usecases } from './generated/models/Sams_usecasesModel';
import type { Sams_usecasesystems } from './generated/models/Sams_usecasesystemsModel';
import { Status, type AppConfig, type UseCaseRecord, toTargetSystem, toUseCase } from './domain';
import { readPages, readRows } from './v2/data';
import type { DomainAccess } from './v2/access';

const USECASE_SELECT = [
  'sams_usecaseid',
  'sams_portfoliocohort',
  'sams_name',
  'sams_usecasenumber',
  'sams_submitteremail',
  '_createdby_value',
  'sams_problemstatement',
  'sams_desiredoutcome',
  'sams_currentprocess',
  'sams_examplerequest',
  'sams_hourssavedpermonth',
  'sams_forecasthourspermonth',
  'sams_audience',
  'sams_usersband',
  'sams_usagefrequency',
  'sams_datasources',
  'sams_capabilities',
  'sams_predictability',
  'sams_documentheavy',
  'sams_usagechannel',
  'sams_copilotlicence',
  'sams_sensitivity',
  'sams_urgency',
  'sams_recommendedtool',
  'sams_alternativetool',
  'sams_rationale',
  'sams_creditband',
  'sams_estimatedmonthlycredits',
  'sams_creditdrivers',
  'sams_complexity',
  'sams_confidence',
  'sams_assumptions',
  'sams_valuescore',
  'sams_feasibilityscore',
  'sams_priorityscore',
  'sams_scorereason',
  'sams_connectorsummary',
  'sams_forecastroipercent',
  'sams_forecastannualbenefit',
  'sams_forecastcashroipercent',
  'sams_forecastcashannualbenefit',
  'sams_forecastbenefitfocus',
  'sams_golivemonth',
  'sams_intakeoutcomes',
  'sams_valuequadrant',
  'sams_department',
  'sams_rubricversion',
  'sams_status',
  'sams_reviewedby',
  'sams_finaltool',
  'sams_reviewernotes',
  'sams_infoneeded',
  'sams_decisiondate',
  'sams_conversationsummary',
  'sams_conversationid',
  'createdon',
];

const SYSTEM_SELECT = [
  'sams_usecasesystemid',
  'sams_name',
  'sams_systemtype',
  'sams_access',
  'sams_connectoravailable',
  '_sams_usecaseid_value',
];

export async function loadWorkspace(access: DomainAccess): Promise<UseCaseRecord[]> {
  const platformDetails = new Set(['sams_reviewernotes', 'sams_reviewedby', 'sams_decisiondate', 'sams_conversationsummary', 'sams_conversationid']);
  const [useCasesResult, systemsResult] = await Promise.all([
    readPages<Sams_usecases>(options => Sams_usecasesService.getAll(options), { select: access.platformRead ? USECASE_SELECT : USECASE_SELECT.filter(column => !platformDetails.has(column)), orderBy: ['createdon desc', 'sams_usecaseid asc'] }),
    readPages<Sams_usecasesystems>(options => Sams_usecasesystemsService.getAll(options), { select: SYSTEM_SELECT, orderBy: ['sams_name asc', 'sams_usecasesystemid asc'] }),
  ]);
  const systems = systemsResult.map(toTargetSystem);
  return useCasesResult.map(row => toUseCase(row, systems));
}

export interface ReviewUpdate {
  status: number;
  finalTool?: number;
  reviewerNotes?: string;
  infoNeeded?: string;
  reviewerEmail: string;
}

function localDateOnly(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function saveReview(useCase: UseCaseRecord, update: ReviewUpdate): Promise<void> {
  const decisionStatuses = [Status.Approved, Status.Declined];
  const fields: Record<string, unknown> = {
    sams_status: update.status,
    sams_reviewedby: update.reviewerEmail,
    sams_finaltool: update.finalTool,
    sams_reviewernotes: update.reviewerNotes ?? '',
    sams_infoneeded: update.infoNeeded ?? '',
  };

  if (update.status !== useCase.status && decisionStatuses.includes(update.status as never)) {
    fields.sams_decisiondate = localDateOnly();
  }

  const result = await Sams_usecasesService.update(useCase.id, fields as never);
  if (!result.success) {
    throw new Error(result.error?.message ?? 'Dataverse rejected the review update.');
  }
}

export async function getSignedInEmail(): Promise<string> {
  const context = await getContext();
  if (!context.user.userPrincipalName) throw new Error('Power Apps did not provide a signed-in identity. Reopen the app in the correct tenant.');
  return context.user.userPrincipalName;
}

export async function loadAppConfig(): Promise<AppConfig> {
  interface Definition { environmentvariabledefinitionid: string; schemaname: string; defaultvalue?: string }
  interface Value { _environmentvariabledefinitionid_value: string; value?: string }
  const names = ['sams_IntakeAgentUrl', 'sams_ToolGuideUrl', 'sams_CreditsGuideUrl'];
  const definitions = await readRows<Definition>('environmentvariabledefinitions', ['environmentvariabledefinitionid', 'schemaname', 'defaultvalue'], { filter: names.map(name => `schemaname eq '${name}'`).join(' or ') });
  const values = definitions.length ? await readRows<Value>('environmentvariablevalues', ['_environmentvariabledefinitionid_value', 'value'], { filter: `statecode eq 0 and (${definitions.map(row => `_environmentvariabledefinitionid_value eq ${row.environmentvariabledefinitionid}`).join(' or ')})` }) : [];
  function value(name: string) {
    const definition = definitions.find(row => row.schemaname === name);
    if (!definition) return '';
    const current = values.filter(row => row._environmentvariabledefinitionid_value === definition.environmentvariabledefinitionid);
    if (current.length > 1) throw new Error(`Multiple active values exist for ${name}; resolve the environment configuration.`);
    return current.length ? current[0].value ?? '' : definition.defaultvalue ?? '';
  }
  return { intakeAgentUrl: value(names[0]), toolGuideUrl: value(names[1]), creditsGuideUrl: value(names[2]) };
}
