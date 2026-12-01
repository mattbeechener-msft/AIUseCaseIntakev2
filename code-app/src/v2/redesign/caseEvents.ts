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
