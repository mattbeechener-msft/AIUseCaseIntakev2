import { BASE, JOURNEY_VERSION, type AssessmentSnapshot } from './legacyAssessmentModel.ts';
export { canSynchronizeJourney } from './journeySync.ts';

export const JOURNEY_SYNC_MS = 15000;
export const JOURNEY_SETUP_SYNC_MS = 2000;
export const JOURNEY_SETUP_WINDOW_MS = 30000;

export interface JourneyActivity {
  readVersion: number;
  editVersion: number;
  dirty: boolean;
  saving: boolean;
}
export interface JourneyRead {
  readVersion: number;
  editVersion: number;
}

export function canApplyJourneyRead(read: JourneyRead, activity: JourneyActivity) {
  return !activity.dirty && !activity.saving && read.readVersion === activity.readVersion && read.editVersion === activity.editVersion;
}

export function isHistoricalJourney(snapshot: AssessmentSnapshot) {
  return snapshot.cycle ? snapshot.journeyVersion !== JOURNEY_VERSION
    : !snapshot.requestKey && (Boolean(snapshot.decisionOn) || snapshot.state === BASE + 4 || (snapshot.state === null && snapshot.lifecycleStatus !== null && ![BASE, BASE + 1, BASE + 2, BASE + 3].includes(snapshot.lifecycleStatus)));
}

export function isPreparingJourney(snapshot: AssessmentSnapshot) {
  return !isHistoricalJourney(snapshot) && (!snapshot.cycle || Boolean(snapshot.requestKey && snapshot.requestKey !== snapshot.cycle));
}
