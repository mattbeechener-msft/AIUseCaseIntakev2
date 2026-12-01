import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE, JOURNEY_VERSION, type AssessmentSnapshot } from '../src/v2/assessmentModel.ts';
import { isHistoricalJourney as isLegacyHistorical, isPreparingJourney as isLegacyPreparing } from '../src/v2/legacyJourneySync.ts';
import { canApplyJourneyRead, canSynchronizeJourney, isHistoricalJourney, isPreparingJourney, JOURNEY_SETUP_SYNC_MS, JOURNEY_SETUP_WINDOW_MS, JOURNEY_SYNC_MS, type JourneyActivity } from '../src/v2/journeySync.ts';

const snapshot = (changes: Partial<AssessmentSnapshot> = {}): AssessmentSnapshot => ({
  cycle: null, requestKey: null, lifecycleStatus: BASE + 1, journeyVersion: null, platform: 'ready', platformDecision: null,
  finance: 'not-started', financeDecision: null, security: null, securityRequired: true, financeRequired: true,
  securityChecklist: 'not-started', decision: 'not-started', finalDecision: null, decisionSummary: '', decisionOn: null,
  decisionBy: '', counts: { platform: 0, security: 0, finance: 0, decision: 0 }, state: BASE + 1, completedOn: null, error: '', ...changes,
});
const activity = (changes: Partial<JourneyActivity> = {}): JourneyActivity => ({ readVersion: 1, editVersion: 0, dirty: false, saving: false, ...changes });

test('new cases display preparation automatically until their creation-triggered checklist exists', () => {
  assert.equal(isPreparingJourney(snapshot()), true);
  assert.equal(isHistoricalJourney(snapshot()), false);
  assert.equal(isPreparingJourney(snapshot({ requestKey: 'record-id' })), true);
  assert.equal(isPreparingJourney(snapshot({ requestKey: 'record-id', cycle: 'record-id', journeyVersion: JOURNEY_VERSION })), false);
});

test('opening a completed current assessment does not put it back into preparation', () => {
  assert.equal(isPreparingJourney(snapshot({ cycle: 'finished', requestKey: 'finished', journeyVersion: JOURNEY_VERSION, state: BASE + 4, decision: 'completed', decisionOn: '2026-10-16T12:00:00Z' })), false);
});

test('historical approved/live/declined records remain historical, not implicit reassessments', () => {
  for (const lifecycleStatus of [BASE + 4, BASE + 5, BASE + 6, BASE + 7]) {
    const old = snapshot({ lifecycleStatus, state: null });
    assert.equal(isHistoricalJourney(old), true);
    assert.equal(isPreparingJourney(old), false);
  }
  assert.equal(isHistoricalJourney(snapshot({ cycle: 'legacy', journeyVersion: null })), true);
  assert.equal(isHistoricalJourney(snapshot({ state: BASE + 4 })), true);
  assert.equal(isPreparingJourney(snapshot({ decisionOn: '2026-10-16T12:00:00Z' })), false);
});

test('a newly created record remains a new assessment even if its delivery status was supplied', () => {
  assert.equal(isHistoricalJourney(snapshot({ lifecycleStatus: BASE + 6 })), false);
  assert.equal(isPreparingJourney(snapshot({ lifecycleStatus: BASE + 6 })), true);
});

test('only an explicit different request key indicates reassessment preparation', () => {
  assert.equal(isPreparingJourney(snapshot({ cycle: 'current', requestKey: 'new-request', journeyVersion: JOURNEY_VERSION })), true);
  assert.equal(isPreparingJourney(snapshot({ cycle: 'current', requestKey: 'current', journeyVersion: JOURNEY_VERSION })), false);
});

test('preserved v2 cycles stay supported only by the explicit legacy controller', () => {
  const old = snapshot({ cycle: 'legacy', requestKey: 'legacy', journeyVersion: 2 });
  assert.equal(isHistoricalJourney(old), true);
  assert.equal(isLegacyHistorical(old), false);
  assert.equal(isLegacyPreparing(old), false);
  assert.equal(isLegacyPreparing({ ...old, requestKey: 'new-legacy-request' }), true);
});

test('an automatic read cannot overwrite edits made while its request was in flight', () => {
  const read = { readVersion: 1, editVersion: 0 };
  assert.equal(canApplyJourneyRead(read, activity()), true);
  assert.equal(canApplyJourneyRead(read, activity({ dirty: true, editVersion: 1 })), false);
  assert.equal(canApplyJourneyRead(read, activity({ dirty: false, editVersion: 2 })), false);
});

test('saving and newer reads invalidate older background results', () => {
  const read = { readVersion: 1, editVersion: 0 };
  assert.equal(canApplyJourneyRead(read, activity({ saving: true })), false);
  assert.equal(canApplyJourneyRead(read, activity({ readVersion: 2 })), false);
});

test('setup checks are faster but bounded; ordinary selected-record sync is not rapid polling', () => {
  assert.equal(JOURNEY_SETUP_SYNC_MS, 2000);
  assert.equal(JOURNEY_SETUP_WINDOW_MS, 180000);
  assert.equal(JOURNEY_SYNC_MS, 15000);
});

test('the initial Power Apps iframe read is not blocked by hidden visibility, while later hidden polling pauses', () => {
  assert.equal(canSynchronizeJourney(null, 'hidden'), true);
  assert.equal(canSynchronizeJourney(null, 'visible'), true);
  assert.equal(canSynchronizeJourney(snapshot(), 'hidden'), false);
  assert.equal(canSynchronizeJourney(snapshot(), 'visible'), true);
});
