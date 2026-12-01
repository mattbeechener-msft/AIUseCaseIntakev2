import { createRow, readRows, updateRow, V } from './data';
import { loadAssessment } from './productData';
import type { Assessment, DecisionRequest, GovernanceClass, GovernanceRule, SecurityData, SecurityReview, Connector } from './security';

type TextFields = Record<string, string | number | boolean | null | undefined>;
interface RawClass extends TextFields { sams_governanceclassid: string; sams_name: string; sams_code: string; sams_rank: number }
interface RawConnector extends TextFields { sams_connectorid: string; sams_name: string }
interface RawAssessment extends TextFields { sams_connectorassessmentid: string; _sams_usecaseid_assessment_value: string }
interface RawReview extends TextFields { sams_securityreviewid: string; _sams_usecaseid_review_value: string }
interface RawRule extends TextFields { sams_governanceruleid: string; sams_name: string }
interface RawRequest extends TextFields { sams_securitydecisionrequestid: string; _sams_securityreviewid_value: string }
const text = (value: TextFields[string]) => typeof value === 'string' ? value : '';
const number = (value: TextFields[string]) => typeof value === 'number' ? value : null;
const lookup = (value: TextFields[string]) => typeof value === 'string' && value ? value : null;

export async function loadSecurity(): Promise<SecurityData> {
  const [classes, connectors, assessments, reviews, rules, requests] = await Promise.all([
    readRows<RawClass>('sams_governanceclasses', ['sams_governanceclassid', 'sams_name', 'sams_code', 'sams_rank', 'sams_description'], { orderBy: ['sams_rank asc'] }),
    readRows<RawConnector>('sams_connectors', ['sams_connectorid', 'sams_name', 'sams_apiname', 'sams_registrystatus', '_sams_minimumfloorid_value', 'sams_connectortype', 'sams_humanverified', 'sams_documentationurl', 'sams_source', 'sams_rationale'], { filter: 'sams_illustrativeonly ne true', orderBy: ['sams_name asc'] }),
    readRows<RawAssessment>('sams_connectorassessments', ['sams_connectorassessmentid', '_sams_usecaseid_assessment_value', '_sams_connectorid_assessment_value', '_sams_requestedclassid_value', '_sams_recommendedfloorid_value', '_sams_securityreviewid_value', 'sams_requiresreview', 'sams_requestreason', 'sams_triggeredrules', 'sams_triageerror', 'sams_aiconfidence', 'sams_evidencesourcenotes']),
    readRows<RawReview>('sams_securityreviews', ['sams_securityreviewid', 'sams_reviewnumber', '_sams_usecaseid_review_value', 'sams_status', 'sams_blocked', 'sams_requiresreview', 'sams_summary', 'sams_guardrails', 'sams_conditions', 'sams_triggeredrules', 'sams_reviewer', 'sams_decisiondate', 'createdon', 'sams_duedate'], { orderBy: ['createdon desc', 'sams_securityreviewid asc'] }),
    readRows<RawRule>('sams_governancerules', ['sams_governanceruleid', 'sams_name', 'sams_active', 'sams_priority', 'sams_conditiontype', 'sams_conditionvalue', 'sams_ruleaction', 'sams_reason', '_sams_classthresholdid_value', '_sams_connectorid_rule_value'], { orderBy: ['sams_priority asc'] }),
    readRows<RawRequest>('sams_securitydecisionrequests', ['sams_securitydecisionrequestid', '_sams_securityreviewid_value', 'sams_requestedstage', 'sams_processingstatus', 'sams_processingmessage', 'createdon'], { orderBy: ['createdon desc'] }),
  ]);
  return {
    classes: classes.map((row): GovernanceClass => ({ id: row.sams_governanceclassid, name: row.sams_name, code: row.sams_code, rank: row.sams_rank, description: text(row.sams_description) })),
    connectors: connectors.map((row): Connector => ({ id: row.sams_connectorid, name: row.sams_name, apiName: text(row.sams_apiname), status: number(row.sams_registrystatus), floorId: lookup(row._sams_minimumfloorid_value), type: number(row.sams_connectortype), verified: row.sams_humanverified === true, documentation: text(row.sams_documentationurl), source: text(row.sams_source), rationale: text(row.sams_rationale) })),
    assessments: assessments.map((row): Assessment => ({ id: row.sams_connectorassessmentid, useCaseId: row._sams_usecaseid_assessment_value, connectorId: lookup(row._sams_connectorid_assessment_value), requestedClassId: lookup(row._sams_requestedclassid_value), floorId: lookup(row._sams_recommendedfloorid_value), reviewId: lookup(row._sams_securityreviewid_value), requiresReview: row.sams_requiresreview === true, reason: text(row.sams_requestreason), rules: text(row.sams_triggeredrules), error: text(row.sams_triageerror), confidence: number(row.sams_aiconfidence), evidence: text(row.sams_evidencesourcenotes) })),
    reviews: reviews.map((row): SecurityReview => ({ id: row.sams_securityreviewid, number: text(row.sams_reviewnumber), useCaseId: row._sams_usecaseid_review_value, status: number(row.sams_status), blocked: row.sams_blocked === true, requiresReview: row.sams_requiresreview === true, summary: text(row.sams_summary), guardrails: text(row.sams_guardrails), conditions: text(row.sams_conditions), rules: text(row.sams_triggeredrules), reviewer: text(row.sams_reviewer), decisionDate: text(row.sams_decisiondate), createdOn: text(row.createdon), dueDate: text(row.sams_duedate) })),
    rules: rules.map((row): GovernanceRule => ({ id: row.sams_governanceruleid, name: row.sams_name, active: row.sams_active === true, priority: number(row.sams_priority) ?? 1000, condition: number(row.sams_conditiontype) ?? -1, value: text(row.sams_conditionvalue), action: number(row.sams_ruleaction) ?? -1, reason: text(row.sams_reason), classId: lookup(row._sams_classthresholdid_value), connectorId: lookup(row._sams_connectorid_rule_value) })),
    requests: requests.map((row): DecisionRequest => ({ id: row.sams_securitydecisionrequestid, reviewId: row._sams_securityreviewid_value, stage: number(row.sams_requestedstage), status: number(row.sams_processingstatus) ?? V, message: text(row.sams_processingmessage), createdOn: text(row.createdon) })),
  };
}

export async function saveAssessment(row: Assessment): Promise<void> {
  if (!row.connectorId || !row.requestedClassId || !row.reason.trim()) throw new Error('Choose a registry connector and requested class, and explain the request.');
  const changes = {
    sams_name: `Connector review / ${row.useCaseId.slice(0, 8)}`, sams_requestreason: row.reason.trim(),
    sams_evidencesourcenotes: row.evidence.trim(), sams_inputrevision: crypto.randomUUID(),
    'sams_UseCaseId_Assessment@odata.bind': `/sams_usecases(${row.useCaseId})`,
    'sams_ConnectorId_Assessment@odata.bind': `/sams_connectors(${row.connectorId})`,
    'sams_RequestedClassId@odata.bind': `/sams_governanceclasses(${row.requestedClassId})`,
  };
  if (row.id) await updateRow('sams_connectorassessments', row.id, changes);
  else await createRow('sams_connectorassessments', { ...changes, sams_connectorassessmentid: crypto.randomUUID(), sams_source: V });
}

export async function requestDecision(review: SecurityReview, stage: number, guardrails: string, conditions: string, notes: string): Promise<void> {
  if (!notes.trim()) throw new Error('Provide accountable decision notes and evidence.');
  if (stage >= V + 5 && stage !== V + 7 && !guardrails.trim()) throw new Error('Approval or monitoring requires documented guardrails.');
  if (stage === V + 6 && !conditions.trim()) throw new Error('Conditional approval requires explicit conditions.');
  const assessment = await loadAssessment(review.useCaseId);
  if (assessment.cycle && (!assessment.securityRequired || assessment.platform !== 'completed' || (assessment.platformDecision !== 'accepted' && assessment.platformDecision !== 'conditional'))) throw new Error('Security is not ready for this assessment cycle. Complete solutioning review and verify that security is required.');
  if (assessment.cycle && (assessment.journeyVersion !== 2 || assessment.decisionOn)) throw new Error('Ask the solutioning team to start a new assessment before changing this recorded review.');
  if (assessment.cycle && [V + 5, V + 6, V + 7, V + 8].includes(stage) && (assessment.securityChecklist !== 'completed' || assessment.counts.security !== 4)) throw new Error('Complete the four security checklist items before recording the security outcome.');
  await createRow('sams_securitydecisionrequests', {
    sams_securitydecisionrequestid: crypto.randomUUID(), sams_name: `Review ${review.number || review.id.slice(0, 8)} / human request`,
    'sams_SecurityReviewId@odata.bind': `/sams_securityreviews(${review.id})`,
    sams_requestedstage: stage, sams_guardrails: guardrails.trim(), sams_conditions: conditions.trim(), sams_notes: notes.trim(),
    sams_assessmentcycle: assessment.cycle,
    sams_decision: stage === V + 5 ? V : stage === V + 6 ? V + 1 : stage === V + 7 ? V + 2 : null,
  });
}

export async function proposeConnector(name: string, apiName: string, documentation: string): Promise<void> {
  if (!name.trim() || !apiName.trim()) throw new Error('Provide the connector name and API identifier.');
  if (documentation && !/^https:\/\/learn\.microsoft\.com\/[^\s]*$/.test(documentation)) throw new Error('Use a Microsoft Learn HTTPS connector documentation URL, or leave it unknown.');
  await createRow('sams_connectors', { sams_connectorid: crypto.randomUUID(), sams_name: name.trim(), sams_apiname: apiName.trim(), sams_documentationurl: documentation.trim(), sams_source: 'Customer request' });
}

export async function verifyConnector(row: Connector, floorId: string, rationale: string): Promise<void> {
  if (!floorId || !rationale.trim()) throw new Error('Customer verification requires a minimum floor and rationale.');
  await updateRow('sams_connectors', row.id, { sams_humanverified: true, sams_registrystatus: V, sams_rationale: rationale.trim(), 'sams_MinimumFloorId@odata.bind': `/sams_governanceclasses(${floorId})` });
}
