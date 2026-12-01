import assert from 'node:assert/strict';
import test from 'node:test';
import { canReopen, canWork, defaultFocus, defaultView, deliveryOpen, handoffMessage, handoffStages, ownsStage, preparing, stageStatus, STEP_TITLES, STEP_TODO, viewOptions } from '../src/v2/redesign/caseModel.ts';
import { STEP_GROUPS } from '../src/v2/redesign/stepGroups.ts';
import { describeSaveProblem, rejectedProblem, SaveBlocked } from '../src/v2/redesign/saveProblem.ts';
import { activitySource, actualsReviewActivity, forecastActivity, hoursActivity, scoreActivity, timeline, type CaseActivity, type CaseNote } from '../src/v2/redesign/caseEvents.ts';
import { revisedCreditDrivers } from '../src/v2/creditDefaults.ts';
import { reviewTeamCandidates } from '../src/v2/productModel.ts';
import { rejectedRequest, type AssessmentSnapshot } from '../src/v2/assessmentModel.ts';

const snapshot = (values: Partial<AssessmentSnapshot> = {}): AssessmentSnapshot => ({
  cycle: 'c', requestKey: null, lifecycleStatus: null, journeyVersion: 3, platform: 'completed', platformDecision: 'accepted', finance: 'not-started', financeDecision: null,
  security: null, securityRequired: true, financeRequired: true, securityChecklist: 'not-started', decision: 'not-started', finalDecision: null, decisionSummary: '',
  decisionOn: null, decisionBy: '', counts: { platform: 4, security: 0, finance: 0, decision: 0 }, state: null, completedOn: null, error: '', ...values,
});
const all = { platformEdit: true, securityEdit: true, financeEdit: true };
const security = { platformEdit: false, securityEdit: true, financeEdit: false };

test('every stage has one step title per UI step group', () => {
  for (const domain of ['platform', 'security', 'finance', 'decision'] as const) {
    assert.equal(STEP_TITLES[domain].length, STEP_GROUPS[domain].length, domain);
    assert.equal(STEP_TODO[domain].length, STEP_GROUPS[domain].length, domain);
    assert.ok(STEP_TODO[domain].every(items => items.length > 0), domain);
  }
});

test('multi-team users start in All teams; single-team users see their team (D6)', () => {
  assert.equal(defaultView(all), 'all');
  assert.equal(defaultView(security), 'security');
  assert.deepEqual(viewOptions(all), ['all', 'platform', 'security', 'finance']);
  assert.deepEqual(viewOptions(security), ['security']);
  assert.deepEqual(viewOptions({ platformEdit: false, securityEdit: false, financeEdit: false }), ['all']);
  assert.ok(ownsStage('platform', 'decision'));
  assert.ok(!ownsStage('security', 'finance'));
});

test('specialist stages open only after Solutioning accepts, and close once complete', () => {
  assert.ok(!canWork(snapshot({ platform: 'in-progress', platformDecision: null }), all, 'security'));
  assert.ok(canWork(snapshot(), all, 'security'));
  assert.ok(!canWork(snapshot({ platformDecision: 'declined' }), all, 'finance'));
  assert.ok(!canWork(snapshot({ securityChecklist: 'completed' }), all, 'security'));
  assert.ok(!canWork(snapshot(), security, 'finance'), 'no Finance edit rights');
  assert.ok(!canWork(snapshot({ financeRequired: false }), all, 'finance'), 'not required');
});

test('the final decision waits for the required reviews and locks once recorded', () => {
  assert.ok(!canWork(snapshot(), all, 'decision'));
  const resolved = snapshot({ securityChecklist: 'completed', security: 726410005, finance: 'completed', financeDecision: 'accepted', counts: { platform: 4, security: 4, finance: 4, decision: 0 } });
  assert.ok(canWork(resolved, all, 'decision'));
  const recorded = { ...resolved, decisionOn: '2026-11-02T00:00:00Z', decision: 'completed' as const, finalDecision: 'accepted' as const };
  for (const domain of ['platform', 'security', 'finance', 'decision'] as const) assert.ok(!canWork(recorded, all, domain), domain);
  assert.equal(stageStatus(resolved, 'decision').label, 'Ready');
});

test('a decided case opens only the reopened review, then the decision for re-recording', () => {
  const decided = snapshot({ securityChecklist: 'completed', security: 726410005, finance: 'completed', financeDecision: 'accepted', counts: { platform: 4, security: 4, finance: 4, decision: 4 }, decisionOn: '2026-11-02T00:00:00Z', decision: 'completed', finalDecision: 'accepted' });
  assert.ok(canReopen(decided, all, 'finance'));
  assert.ok(canReopen(decided, all, 'decision'));
  assert.ok(!canReopen(decided, security, 'finance'), 'only the owning team reopens its review');
  const financeReopened = { ...decided, finance: 'needs-reassessment' as const, decision: 'needs-reassessment' as const, counts: { ...decided.counts, finance: 0 } };
  assert.ok(canWork(financeReopened, all, 'finance'));
  assert.ok(!canWork(financeReopened, all, 'security'));
  assert.ok(!canWork(financeReopened, all, 'decision'));
  assert.equal(stageStatus(financeReopened, 'decision').label, 'Update pending');
  const reconfirmed = { ...decided, decision: 'ready' as const };
  assert.ok(canWork(reconfirmed, all, 'decision'));
  assert.equal(stageStatus(reconfirmed, 'decision').label, 'Ready to re-record');
  assert.ok(deliveryOpen(decided, 726410004) && deliveryOpen(financeReopened, 726410005), 'delivery continues while an update is pending');
  assert.ok(!deliveryOpen(decided, 726410002), 'a status left at In review waits for the decision to be re-recorded');
  assert.ok(!deliveryOpen({ ...decided, finalDecision: 'declined' }, 726410004));
});

test('stage status explains waiting, not-required and recorded outcomes', () => {
  assert.deepEqual(stageStatus(snapshot({ platform: 'in-progress' }), 'finance'), { tone: 'waiting', label: 'Waiting for Solutioning' });
  assert.deepEqual(stageStatus(snapshot({ financeRequired: false }), 'finance'), { tone: 'not-required', label: 'Not required' });
  assert.deepEqual(stageStatus(snapshot({ securityChecklist: 'completed', security: 726410006 }), 'security'), { tone: 'completed', label: 'Approved with conditions' });
  assert.deepEqual(stageStatus(snapshot({ platformDecision: 'declined' }), 'platform'), { tone: 'declined', label: 'Declined' });
  assert.deepEqual(stageStatus(snapshot({ finance: 'needs-information' }), 'finance'), { tone: 'attention', label: 'Needs information' });
});

test('while a case is being set up, its stages say Preparing rather than Not required', () => {
  // Enrollment has requested the assessment; the coordinator has not yet recorded the cycle or the required reviews.
  const setup = snapshot({ cycle: null, requestKey: 'r', platform: 'not-started', securityRequired: false, financeRequired: false });
  assert.equal(preparing(setup), true);
  for (const domain of ['platform', 'security', 'finance'] as const) assert.deepEqual(stageStatus(setup, domain), { tone: 'waiting', label: 'Preparing…' }, domain);
  assert.equal(stageStatus(setup, 'decision').label, 'Waiting for reviews');
  assert.equal(preparing({ ...setup, error: 'The coordinator could not start the assessment.' }), false, 'a setup error is shown, not a spinner');
  assert.equal(preparing(snapshot({ securityRequired: false })), false);
  assert.equal(stageStatus(snapshot({ securityRequired: false }), 'security').label, 'Not required');
});

test('the case opens on the requested stage, else the first stage the user can work', () => {
  assert.equal(defaultFocus(snapshot(), all, 'all', 'finance'), 'finance');
  assert.equal(defaultFocus(snapshot(), all, 'all', null), 'security');
  assert.equal(defaultFocus(snapshot({ platform: 'in-progress', platformDecision: null }), all, 'all', null), 'platform');
  assert.equal(defaultFocus(snapshot({ securityChecklist: 'completed' }), security, 'security', null), 'security');
});

test('activity merges notes into the timeline, newest first', () => {
  const events: CaseActivity[] = [{ id: 'e1', kind: 'stage', title: 'Solutioning review complete', detail: '', team: 'platform', at: '2026-10-19T03:55:49Z', author: '' }];
  const notes: CaseNote[] = [{ id: 'n1', team: 'security', text: 'Check mailbox scope', author: 'Chris', at: '2026-10-20T10:00:00Z' }];
  const merged = timeline(events, notes);
  assert.deepEqual(merged.map(entry => entry.id), ['note-n1', 'e1']);
  assert.equal(merged[0].title, 'Security note');
  assert.equal(merged[0].kind, 'note');
});

test('a rejected save is shown only until a later save is accepted', () => {
  const review = { processing: 'Not applied. Reload changed inputs.', processedRevision: 'r2', appliedRevision: 'r1' };
  assert.equal(rejectedRequest(review), review.processing);
  assert.equal(rejectedRequest({ ...review, appliedRevision: 'r2' }), '');
  assert.equal(rejectedRequest({ ...review, processing: 'Reopened by a@b.com on 1 Dec 2026: hours changed' }), '');
  assert.equal(rejectedRequest(null), '');
});

test('a completed review that is still being handed on says so, with the next teams and the usual wait', () => {
  const none = () => null;
  assert.equal(handoffMessage(snapshot(), none), '');
  const platformDone = (domain: string) => domain === 'platform' ? { decision: 'accepted' } : null;
  const waiting = snapshot({ platform: 'in-progress', counts: { platform: 3, security: 0, finance: 0, decision: 0 } });
  assert.match(handoffMessage(waiting, platformDone), /^Solutioning review recorded\. Handing off to Security and Finance… .*about a minute/);
  assert.deepEqual(handoffStages(waiting, platformDone), ['platform'], 'the tracker shows the stage as recorded, not still in progress');
  assert.match(handoffMessage({ ...waiting, financeRequired: false }, platformDone), /Handing off to Security…/);
  assert.match(handoffMessage(waiting, () => ({ decision: 'declined' })), /Handing off to the final decision/);
  // Once the case summary shows the stage complete, the banner goes away.
  assert.equal(handoffMessage(snapshot(), platformDone), '');
  const decided = (domain: string) => domain === 'decision' ? { decision: 'accepted' } : null;
  assert.match(handoffMessage(snapshot({ decision: 'in-progress' }), decided), /^Final decision recorded\. Handing off to the case status and notifications/);
  // While another review is reopened, the decision already on the case is not a new decision waiting for hand-off.
  const reopened = snapshot({ decision: 'needs-reassessment', finalDecision: 'accepted', decisionOn: '2026-11-30T15:50:10Z', finance: 'needs-reassessment' });
  assert.deepEqual(handoffStages(reopened, domain => domain === 'decision' ? { decision: 'accepted', reviewedOn: '2026-11-30T15:50:05Z' } : null), []);
  assert.deepEqual(handoffStages(reopened, domain => domain === 'decision' ? { decision: 'accepted', reviewedOn: '2026-11-30T16:05:00Z' } : null), ['decision'], 'a re-recorded decision is handed off');
});

test('activity names the intake agent and the requester instead of the flow account', () => {
  assert.equal(activitySource({ kind: 'submitted', title: 'Submitted through the intake agent' }), 'Intake agent');
  assert.equal(activitySource({ kind: 'forecast', title: 'Intake agent forecast 60,000 credits / month' }), 'Intake agent');
  assert.equal(activitySource({ kind: 'forecast', title: 'Agent forecast 60,000 credits / month' }), 'Intake agent');
  assert.equal(activitySource({ kind: 'forecast', title: 'Solutioning revised the credit forecast to 75,000 credits / month' }), null);
  assert.equal(activitySource({ kind: 'response', title: 'Requester updated the idea' }), 'Requester');
  assert.equal(activitySource({ kind: 'stage', title: 'Security review complete' }), null);
});

test('a Solutioning credit change heads the drivers and keeps the agent reasoning once', () => {
  const on = new Date(2026, 9, 21);
  assert.equal(revisedCreditDrivers('25 users x 20 runs', 60000, 60000, 'same'), '25 users x 20 runs');
  const first = revisedCreditDrivers('25 users x 20 runs', 60000, 75000, 'Adds approvals.', on);
  assert.equal(first, 'Solutioning forecast: 75,000 credits / month (revised 21 Oct 2026 from 60,000). Adds approvals.\n\nIntake agent estimate: 25 users x 20 runs');
  const second = revisedCreditDrivers(first, 75000, null, 'Unknown until pilot.', on);
  assert.equal(second, 'Solutioning forecast: unknown credits / month (revised 21 Oct 2026 from 75,000). Unknown until pilot.\n\nIntake agent estimate: 25 users x 20 runs');
  assert.equal(revisedCreditDrivers(null, null, 500, 'Small.', on), 'Solutioning forecast: 500 credits / month (revised 21 Oct 2026 from unknown). Small.');
});

test('owner-team choices leave out default, system and bot teams', () => {
  const teams = reviewTeamCandidates([
    { teamid: '1', name: 'contosoorg', isdefault: true },
    { teamid: '2', name: 'a1b2c3d4e5f60718293a4b5c6d7e8f90_1' },
    { teamid: '3', name: 'a1b2c3d4-e5f6-0718-293a-4b5c6d7e8f90' },
    { teamid: '4', name: 'Hidden', systemmanaged: true },
    { teamid: '5', name: 'Use Case Studio Solutioning Owners' },
  ]);
  assert.deepEqual(teams, [{ teamid: '5', name: 'Use Case Studio Solutioning Owners' }]);
});

test('reviewer changes become Activity entries only when the value changed', () => {
  assert.equal(hoursActivity(120, 120, 160, 'same'), null);
  assert.equal(hoursActivity(undefined, null, 160, ''), null, 'no adjustment before or after');
  const adjusted = hoursActivity(null, 1200, 1600, 'Pilot timings show 6 minutes, not 8.');
  assert.deepEqual([adjusted?.kind, adjusted?.team, adjusted?.title], ['override', 'finance', 'Finance adjusted the usable hours to 1,200 / month']);
  assert.equal(adjusted?.detail, 'Was the Solutioning estimate. Solutioning estimate: 1,600 hours / month. Pilot timings show 6 minutes, not 8.');
  const removed = hoursActivity(110, null, 160, 'stale reason');
  assert.match(removed?.title ?? '', /removed its hours adjustment/);
  assert.doesNotMatch(removed?.detail ?? '', /stale reason/);

  assert.equal(scoreActivity({ value: 4, feasibility: 3 }, { value: 4, feasibility: 3 }, 'x', 'platform'), null);
  const scores = scoreActivity({ value: 4, feasibility: null }, { value: 4, feasibility: 2 }, 'Needs a custom connector.', 'decision');
  assert.deepEqual([scores?.kind, scores?.team, scores?.title, scores?.detail], ['scores', 'decision', 'Solutioning set the scores to value 4 and feasibility 2', 'Was value 4 and feasibility not set. Needs a custom connector.']);

  assert.equal(forecastActivity(75000, 75000, 'x'), null);
  const forecast = forecastActivity(null, 30000, ' 200 invoices x 150 credits ');
  assert.deepEqual([forecast?.kind, forecast?.team, forecast?.title, forecast?.detail], ['forecast', 'platform', 'Solutioning revised the credit forecast to 30,000 credits / month', 'Was unknown credits / month. 200 invoices x 150 credits']);
  assert.equal(activitySource({ kind: 'forecast', title: forecast?.title ?? '' }), null, 'named for the reviewer who saved it, not the intake agent');
});

test('the post-go-live review is logged without money: once when recorded, then only what changed', () => {
  const review = { hours: 70, cash: 650, licensing: 250, consumption: 150, other: 0, hourlyRate: 80, evidence: 'March report' };
  const project = { amount: 15000, month: '2026-06' };
  const first = actualsReviewActivity(null, review, project, project, 80);
  assert.deepEqual([first?.kind, first?.team, first?.title], ['actuals', 'finance', 'Finance recorded the post-go-live review: 70 usable hours in a typical month']);
  const saved = { ...review, reviewedOn: '2026-11-02T10:00:00Z' };
  assert.equal(actualsReviewActivity(saved, { ...review }, project, project, 80), null, 'saving the same figures again adds no entry');
  const update = actualsReviewActivity(saved, { ...review, hours: 75, cash: 700 }, project, { amount: 16000, month: '2026-06' }, 80);
  assert.equal(update?.title, 'Finance updated the post-go-live review (usable hours, cash benefit, actual project cost)');
  assert.equal(update?.detail, 'Usable hours: 70 → 75 / month. Forecast: 80 usable hours / month.');
  assert.doesNotMatch(`${first?.title} ${first?.detail} ${update?.detail}`, /650|700|15,000|16,000/, 'Activity is shared with every team');
});

test('a save problem lists what to fix, or says plainly that nothing was saved', () => {
  const blocked = describeSaveProblem(new SaveBlocked(['Choose an outcome.', 'Add your review notes.']), 'fallback');
  assert.equal(blocked.title, 'Fix this before you continue');
  assert.deepEqual(blocked.items, ['Choose an outcome.', 'Add your review notes.']);
  assert.match(blocked.hint, /nothing is lost.*Fix these/);
  const failed = describeSaveProblem(new Error(' Dataverse did not confirm the update. '), 'fallback');
  assert.deepEqual([failed.title, failed.items], ['This wasn’t saved', ['Dataverse did not confirm the update.']]);
  assert.deepEqual(describeSaveProblem('boom', 'The change could not be confirmed.').items, ['The change could not be confirmed.']);
  assert.match(rejectedProblem('Not applied. The checklist is incomplete.').hint, /was saved/);
});
