// Activity timeline kinds; option values match the sams_caseeventkind choice (scripts/v24_schema_def.py).
const BASE = 726410000;
export const CASE_EVENT_KINDS = ['submitted', 'forecast', 'stage', 'note', 'request', 'response', 'override', 'connector', 'decision', 'reminder', 'scores'] as const;
export type CaseEventKind = (typeof CASE_EVENT_KINDS)[number];

export const CASE_EVENT_LABELS: Record<CaseEventKind, string> = {
  submitted: 'Submitted', forecast: 'Credit forecast', stage: 'Stage completed', note: 'Note', request: 'Information requested',
  response: 'Response received', override: 'Finance override', connector: 'Connector decision', decision: 'Final decision', reminder: 'Reminder sent', scores: 'Scores updated',
};

export const CASE_EVENT_ICONS: Record<CaseEventKind, string> = {
  submitted: 'send', forecast: 'cash', stage: 'check', note: 'outcome', request: 'mail',
  response: 'mail', override: 'value', connector: 'connector', decision: 'flag', reminder: 'clock', scores: 'matrix',
};

export const caseEventValue = (kind: CaseEventKind) => BASE + CASE_EVENT_KINDS.indexOf(kind);

export function caseEventKind(value: number | null | undefined): CaseEventKind | null {
  if (value === null || value === undefined) return null;
  return CASE_EVENT_KINDS[value - BASE] ?? null;
}

/** Team choice (sams_assessmentdomain): Platform, Finance, Decision, Security. */
export const TEAM_VALUES = { platform: BASE, finance: BASE + 1, decision: BASE + 2, security: BASE + 3 } as const;
export type TeamKey = keyof typeof TEAM_VALUES;
export function teamKey(value: number | null | undefined): TeamKey | null {
  const match = (Object.entries(TEAM_VALUES) as [TeamKey, number][]).find(([, option]) => option === value);
  return match ? match[0] : null;
}

export type NoteTeam = Exclude<TeamKey, 'decision'>;
export interface CaseNote { id: string; team: NoteTeam; text: string; author: string; at: string }
export interface CaseActivity { id: string; kind: CaseEventKind; title: string; detail: string; team: TeamKey | null; at: string; author: string }

/** Timeline = recorded events plus shared notes, newest first. Notes are not duplicated as events. */
export function timeline(events: CaseActivity[], notes: CaseNote[]): CaseActivity[] {
  const fromNotes: CaseActivity[] = notes.map(note => ({ id: `note-${note.id}`, kind: 'note', title: `${note.team[0].toUpperCase()}${note.team.slice(1)} note`, detail: note.text, team: note.team, at: note.at, author: note.author }));
  return [...events, ...fromNotes].sort((a, b) => b.at.localeCompare(a.at));
}

/** Who an entry came from. Flows write entries under their service account, so the intake agent's submission and
 * forecast, and the requester's own updates, are named for their real source rather than that account or a team. */
export function activitySource(entry: Pick<CaseActivity, 'kind' | 'title'>): string | null {
  if (entry.kind === 'submitted' || (entry.kind === 'forecast' && /^(agent|intake agent) forecast/i.test(entry.title))) return 'Intake agent';
  if (entry.kind === 'response') return 'Requester';
  return null;
}

/** An Activity entry the app records as it saves a reviewer's change, so it shows at once and names who made it. */
export interface ActivityEntry { kind: CaseEventKind; team: TeamKey; title: string; detail: string }
const amount = (value: number | null | undefined) => value === null || value === undefined ? 'unknown' : new Intl.NumberFormat('en-US').format(value);
const detail = (...parts: (string | null | undefined)[]) => parts.map(part => part?.trim()).filter(Boolean).join(' ').slice(0, 4000);

/** Finance's usable-hours figure for the business case; null when it uses the Solutioning estimate. */
export function hoursActivity(before: number | null | undefined, after: number | null | undefined, solutioningHours: number | null, reason: string | null | undefined): ActivityEntry | null {
  const was = before ?? null, now = after ?? null;
  if (was === now) return null;
  return {
    kind: 'override', team: 'finance',
    title: now === null ? 'Finance removed its hours adjustment; the business case uses the Solutioning estimate' : `Finance adjusted the usable hours to ${amount(now)} / month`,
    detail: detail(`Was ${was === null ? 'the Solutioning estimate' : `${amount(was)} hours / month`}.`, `Solutioning estimate: ${amount(solutioningHours)} hours / month.`, now === null ? null : reason),
  };
}

type Scores = { value: number | null; feasibility: number | null };
const scoreText = (scores: Scores) => `value ${scores.value ?? 'not set'} and feasibility ${scores.feasibility ?? 'not set'}`;
export function scoreActivity(before: Scores, after: Scores, reason: string, stage: 'platform' | 'decision'): ActivityEntry | null {
  if (before.value === after.value && before.feasibility === after.feasibility) return null;
  return { kind: 'scores', team: stage, title: `Solutioning set the scores to ${scoreText(after)}`, detail: detail(`Was ${scoreText(before)}.`, reason) };
}

export function forecastActivity(before: number | null, after: number | null, rationale: string): ActivityEntry | null {
  if (before === after) return null;
  return { kind: 'forecast', team: 'platform', title: `Solutioning revised the credit forecast to ${amount(after)} credits / month`, detail: detail(`Was ${amount(before)} credits / month.`, rationale) };
}
