import test from 'node:test';
import assert from 'node:assert/strict';
import { accessFromPrivileges } from '../src/v2/access.ts';
import { BASE, checklistCount, completeAssessment, domainDecision, domainState, finalDecisionBlockers, reviewForDisplay, reviewProblems, reviewsResolved, stageChecklists, updateChecklist, validateDomainReview, type AssessmentSnapshot, type DomainReview } from '../src/v2/assessmentModel.ts';

const snapshot = (patch: Partial<AssessmentSnapshot> = {}): AssessmentSnapshot => ({
  cycle: 'current', requestKey: 'current', lifecycleStatus: BASE + 1, journeyVersion: 2, platform: 'completed', platformDecision: 'accepted', finance: 'not-pursued', financeDecision: null,
  security: null, securityRequired: false, financeRequired: false, securityChecklist: 'not-pursued',
  decision: 'ready', finalDecision: null, decisionSummary: '', decisionOn: null, decisionBy: '',
  counts: { platform: 4, security: 0, finance: 0, decision: 0 }, state: BASE + 6, completedOn: null, error: '', ...patch,
});
const review = (patch: Partial<DomainReview> = {}): DomainReview => ({
  id: 'row', useCaseId: 'case', cycle: 'current', domain: 'platform', state: 'completed', decision: 'accepted',
  notes: 'Evidence reviewed with the owner.', conditions: '', reviewer: '', reviewedOn: null, processing: '',
  appliedNotes: '', appliedConditions: '', checklist: [true, true, true, true], appliedChecklist: [false, false, false, false],
  requesterResponse: '', appliedRequesterResponse: '', appliedRevision: '', processedRevision: '', ...patch,
});

test('finance and executives do not acquire platform or security editing from parent read', () => {
  const reader = accessFromPrivileges('user', ['prvReadsams_usecase', 'prvReadsams_financeestimate']);
  assert.equal(reader.financeRead, true);
  for (const capability of [reader.financeEdit, reader.platformEdit, reader.platformRead, reader.securityRead, reader.securityEdit, reader.productAdmin]) assert.equal(capability, false);
  const finance = accessFromPrivileges('user', ['prvReadsams_financeestimate', 'prvWritesams_financeestimate']);
  assert.equal(finance.financeEdit, true); assert.equal(finance.platformEdit, false);
});

test('Executive Reader sees the portfolio without gaining platform access; submitters do not', () => {
  const executive = accessFromPrivileges('user', ['prvReadsams_usecase', 'prvReadsams_productconfiguration', 'prvReadsams_financeestimate']);
  assert.equal(executive.portfolioRead, true);
  for (const capability of [executive.platformRead, executive.platformEdit, executive.productAdmin]) assert.equal(capability, false);
  const submitter = accessFromPrivileges('user', ['prvReadsams_usecase', 'prvCreatesams_usecase']);
  assert.equal(submitter.portfolioRead, false);
  assert.equal(accessFromPrivileges('user', ['prvWritesams_usecase']).portfolioRead, true);
});

test('effective privileges, not translated role names, drive capabilities', () => {
  const access = accessFromPrivileges('user', ['PRVREADSAMS_SECURITYREVIEW', 'prvCreatesams_securitydecisionrequest', 'prvCreatesams_connector']);
  assert.equal(access.securityRead, true); assert.equal(access.securityEdit, true);
  assert.equal(access.registryPropose, true); assert.equal(access.registryEdit, false);
  assert.equal(access.financeRead, false); assert.equal(accessFromPrivileges('user', []).platformRead, false);
});

test('unknown state or decision codes are explicit errors, not approvals', () => {
  assert.equal(domainState(undefined), 'not-started'); assert.equal(domainDecision(undefined), null);
  assert.throws(() => domainState(BASE + 99), /Unknown domain/);
  assert.throws(() => domainDecision(BASE + 99), /Unknown domain/);
});

test('each team has exactly four meaningful checklist items', () => {
  assert.deepEqual(Object.keys(stageChecklists).sort(), ['decision', 'finance', 'platform', 'security']);
  for (const steps of Object.values(stageChecklists)) {
    assert.equal(steps.length, 4);
    assert.equal(new Set(steps.map(step => step.title)).size, 4);
    assert.ok(steps.every(step => step.title.length > 10 && step.description.length > 30));
  }
});

test('checking one step creates a new checklist without mutating recorded progress', () => {
  const original: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  const updated = updateChecklist(original, 2, true);
  assert.deepEqual(updated, [false, false, true, false]); assert.equal(checklistCount(updated), 1);
  assert.deepEqual(original, [false, false, false, false]);
  assert.throws(() => updateChecklist(original, 4, true), /Unknown checklist/);
});

test('saved partial progress is allowed but stage completion requires every checklist item', () => {
  assert.doesNotThrow(() => validateDomainReview(review({ state: 'in-progress', checklist: [true, false, false, false], notes: '', decision: null })));
  assert.throws(() => validateDomainReview(review({ checklist: [true, true, true, false] })), /all four checklist/);
  assert.throws(() => validateDomainReview(review({ notes: '' })), /notes/);
});

test('every missing item is reported at once, outcome first, so one dialog lists them all', () => {
  assert.deepEqual(reviewProblems(review({ domain: 'decision', decision: null, notes: ' ', requesterResponse: '' })), [
    'Choose an outcome before completing this stage.', 'Provide accountable review notes.', 'Provide the requester-facing decision summary and next steps.',
  ]);
  assert.deepEqual(reviewProblems(review({ state: 'in-progress', notes: '', decision: null })), []);
});

test('requesting information needs notes and pauses rather than completes the process', () => {
  assert.throws(() => validateDomainReview(review({ state: 'needs-information', notes: '' })), /notes/);
  assert.equal(completeAssessment(snapshot({ decision: 'needs-information' })), BASE + 3);
});

test('platform-only assessment waits for an explicit final decision', () => {
  assert.equal(reviewsResolved(snapshot()), true);
  assert.equal(completeAssessment(snapshot()), BASE + 6);
  assert.equal(completeAssessment(snapshot({ decision: 'completed', finalDecision: 'accepted', counts: { platform: 4, security: 0, finance: 0, decision: 4 } })), BASE + 4);
});

test('all four mode combinations require exactly their applicable reviews before Decision', () => {
  for (const securityRequired of [false, true]) for (const financeRequired of [false, true]) {
    const row = snapshot({ securityRequired, financeRequired, security: BASE + 5, securityChecklist: 'completed', finance: 'completed', financeDecision: 'accepted', counts: { platform: 4, security: securityRequired ? 4 : 0, finance: financeRequired ? 4 : 0, decision: 0 } });
    assert.equal(completeAssessment(row), BASE + 6);
    assert.equal(completeAssessment({ ...row, finance: 'in-progress', security: BASE + 2 }), securityRequired || financeRequired ? BASE + 2 : BASE + 6);
  }
});

test('platform completion and its checklist precede specialist reviews', () => {
  assert.equal(completeAssessment(snapshot({ platform: 'in-progress' })), BASE + 1);
  assert.equal(reviewsResolved(snapshot({ counts: { platform: 3, security: 0, finance: 0, decision: 0 } })), false);
});

test('a security outcome alone does not bypass the security checklist', () => {
  const row = snapshot({ securityRequired: true, security: BASE + 5, securityChecklist: 'in-progress', counts: { platform: 4, security: 2, finance: 0, decision: 0 } });
  assert.equal(completeAssessment(row), BASE + 2);
});

test('a platform decline still requires the solutioning team to issue the final decline', () => {
  const row = snapshot({ platformDecision: 'declined', securityRequired: true, financeRequired: true });
  assert.equal(completeAssessment(row), BASE + 6);
  assert.ok(finalDecisionBlockers(row, 'accepted').some(message => /declined review/.test(message)));
  assert.equal(completeAssessment({ ...row, decision: 'completed', finalDecision: 'declined', counts: { ...row.counts, decision: 4 } }), BASE + 4);
});

test('finance/security declines cannot be overridden by final approval', () => {
  for (const row of [
    snapshot({ financeRequired: true, finance: 'completed', financeDecision: 'declined', counts: { platform: 4, security: 0, finance: 4, decision: 0 } }),
    snapshot({ securityRequired: true, security: BASE + 7, securityChecklist: 'completed', counts: { platform: 4, security: 4, finance: 0, decision: 0 } }),
  ]) {
    assert.ok(finalDecisionBlockers(row, 'conditional').some(message => /declined review/.test(message)));
    assert.deepEqual(finalDecisionBlockers(row, 'declined'), []);
  }
});

test('applicable conditions must be carried forward as a conditional final outcome', () => {
  const row = snapshot({ financeRequired: true, finance: 'completed', financeDecision: 'conditional', counts: { platform: 4, security: 0, finance: 4, decision: 0 } });
  assert.ok(finalDecisionBlockers(row, 'accepted').some(message => /conditions/.test(message)));
  assert.deepEqual(finalDecisionBlockers(row, 'conditional'), []);
});

test('final decision requires a requester-facing response, not just internal notes', () => {
  assert.throws(() => validateDomainReview(review({ domain: 'decision' })), /requester-facing/);
  assert.doesNotThrow(() => validateDomainReview(review({ domain: 'decision', requesterResponse: 'Proceed with the solutioning team discovery workshop. The business owner will agree next steps.' })));
  assert.throws(() => validateDomainReview(review({ domain: 'decision', requesterResponse: 'Next steps', decision: 'not-applicable' })), /cannot be not applicable/);
});

test('security checklist completion does not invent an independent security decision', () => {
  assert.doesNotThrow(() => validateDomainReview(review({ domain: 'security', decision: null })));
  assert.throws(() => validateDomainReview(review({ domain: 'security', checklist: [true, false, true, true] })), /all four/);
});

test('a rejected change cannot appear as the recorded decision in a locked stage form', () => {
  const draft = review({ domain: 'decision', decision: 'declined', notes: 'Unapplied request', requesterResponse: 'Unapplied response', appliedNotes: 'Recorded internal evidence', appliedRequesterResponse: 'Recorded public next steps', appliedChecklist: [true, true, true, true] });
  const recorded = reviewForDisplay(draft, snapshot({ decision: 'completed', decisionOn: '2026-10-16T10:00:00Z', finalDecision: 'accepted' }));
  assert.equal(recorded.decision, 'accepted');
  assert.equal(recorded.requesterResponse, 'Recorded public next steps');
  assert.equal(recorded.notes, 'Recorded internal evidence');
  assert.equal(draft.decision, 'declined');
  assert.equal(reviewForDisplay(draft, snapshot()), draft);
});
