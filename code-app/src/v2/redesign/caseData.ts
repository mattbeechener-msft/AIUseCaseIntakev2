// Shared case notes (sams_casenote) and the activity timeline (sams_caseevent) for the case page.
import { createRow, GUID, readRows } from '../data';
import { caseEventKind, caseEventValue, TEAM_VALUES, teamKey, type ActivityEntry, type CaseActivity, type CaseNote, type NoteTeam } from './caseEvents';

export { timeline, type CaseActivity, type CaseNote, type NoteTeam } from './caseEvents';

type Raw = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value : '';
const author = (row: Raw) => text(row['_createdby_value@OData.Community.Display.V1.FormattedValue']) || text(row.createdbyname);

export async function loadCaseNotes(useCaseId: string): Promise<CaseNote[]> {
  if (!GUID.test(useCaseId)) throw new Error('The use case identifier is invalid.');
  const rows = await readRows<Raw>('sams_casenotes', ['sams_casenoteid', 'sams_team', 'sams_text', 'createdon', '_createdby_value'], { filter: `_sams_usecaseid_value eq ${useCaseId} and statecode eq 0`, orderBy: ['createdon asc'] });
  return rows.flatMap(row => {
    const team = teamKey(row.sams_team as number);
    if (!team || team === 'decision') return [];
    return [{ id: text(row.sams_casenoteid), team, text: text(row.sams_text), author: author(row), at: text(row.createdon) }];
  });
}

export async function addCaseNote(useCaseId: string, team: NoteTeam, note: string) {
  const body = note.trim();
  if (!GUID.test(useCaseId)) throw new Error('The use case identifier is invalid.');
  if (!body) throw new Error('Write a note first.');
  if (body.length > 4000) throw new Error('Notes are limited to 4,000 characters.');
  await createRow('sams_casenotes', {
    sams_casenoteid: crypto.randomUUID(), sams_name: `${team[0].toUpperCase()}${team.slice(1)} note`.slice(0, 100),
    sams_team: TEAM_VALUES[team], sams_text: body, 'sams_UseCaseId@odata.bind': `/sams_usecases(${useCaseId})`,
  });
}

export async function loadCaseActivity(useCaseId: string): Promise<CaseActivity[]> {
  if (!GUID.test(useCaseId)) throw new Error('The use case identifier is invalid.');
  const rows = await readRows<Raw>('sams_caseevents', ['sams_caseeventid', 'sams_kind', 'sams_title', 'sams_detail', 'sams_team', 'sams_occurredon', '_createdby_value'], { filter: `_sams_usecaseid_value eq ${useCaseId}`, orderBy: ['sams_occurredon desc'] });
  return rows.flatMap(row => {
    const kind = caseEventKind(row.sams_kind as number);
    if (!kind) return [];
    return [{ id: text(row.sams_caseeventid), kind, title: text(row.sams_title), detail: text(row.sams_detail), team: teamKey(row.sams_team as number), at: text(row.sams_occurredon), author: author(row) }];
  });
}

const activityListeners = new Set<(useCaseId: string) => void>();
/** The case page reloads its Activity pane when the app records an entry for that case. */
export function onCaseActivity(listener: (useCaseId: string) => void) {
  activityListeners.add(listener);
  return () => { activityListeners.delete(listener); };
}

/** Records a reviewer's change in Activity as part of saving it. The change itself is already saved before this runs; the
 * entry is created as the signed-in reviewer, whose role can add entries but not edit or delete them. */
export async function recordCaseActivity(useCaseId: string, caseNumber: string | null | undefined, entry: ActivityEntry | null): Promise<void> {
  if (!entry) return;
  if (!GUID.test(useCaseId)) throw new Error('The use case identifier is invalid.');
  const id = crypto.randomUUID();
  await createRow('sams_caseevents', {
    sams_caseeventid: id, sams_name: `${caseNumber || 'Use case'} / ${entry.kind}`.slice(0, 100),
    sams_eventkey: `${useCaseId}:${entry.kind}:${id}`, sams_kind: caseEventValue(entry.kind), sams_team: TEAM_VALUES[entry.team],
    sams_title: entry.title.slice(0, 300), sams_detail: entry.detail || null, sams_occurredon: new Date().toISOString(),
    sams_sourceid: useCaseId, 'sams_UseCaseId@odata.bind': `/sams_usecases(${useCaseId})`,
  });
  activityListeners.forEach(listener => listener(useCaseId));
}