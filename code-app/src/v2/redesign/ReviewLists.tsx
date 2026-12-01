import { useMemo, useState, useSyncExternalStore } from 'react';
import type { UseCaseRecord } from '../../domain';
import type { DomainAccess } from '../access';
import type { AssessmentDomain } from '../assessmentModel';
import { current, revision, subscribe } from '../workspaceStore';
import { CaseTable } from './CaseTable';
import { toListRow } from './listModel';
import { DOMAIN_LABELS, WORK_BUCKETS, reviewTeams, workFor, type ReviewTeam, type WorkBucket } from './workQueue';

const TEAM_LABELS: Record<ReviewTeam, string> = { platform: 'Solutioning', security: 'Security', finance: 'Finance' };

export function MyReviews({ records, access, open }: { records: UseCaseRecord[]; access: DomainAccess; open: (id: string, domain: AssessmentDomain | null) => void }) {
  useSyncExternalStore(subscribe, revision);
  const teams = reviewTeams(access);
  const [team, setTeam] = useState<ReviewTeam | 'all'>('all');
  const [bucket, setBucket] = useState<WorkBucket>('action');
  const selected = team === 'all' ? teams : [team];
  const snapshots = current().snapshots;
  const work = records.map(record => ({ record, work: workFor(snapshots[record.id], selected, record.status) }));
  const rows = work.filter(row => row.work.bucket === bucket).map(({ record, work: item }) => {
    const domains = item.domains.length ? item.domains : item.primary ? [item.primary] : [];
    return toListRow(record, { labels: domains.map(domain => DOMAIN_LABELS[domain]), progress: domains.length === 1 && item.completed !== null ? `${item.completed} of 4 checks` : '', order: item.completed });
  });
  const primaryFor = new Map(work.map(row => [row.record.id, row.work.primary]));
  if (!teams.length) return <section className="panel"><h2>My reviews</h2><p>You don’t have a review role. Use <b>All use cases</b> or <b>Insights</b> to follow progress.</p></section>;
  return <section className="cs-page">
    <header className="cs-pagehead"><p className="eyebrow">{team === 'all' ? (teams.length > 1 ? 'All my teams' : `${TEAM_LABELS[teams[0]]} team`) : `${TEAM_LABELS[team]} team`}</p><h2>My reviews</h2><p className="muted">Everything that needs your team{teams.length > 1 ? 's' : ''}, in one list. Open a case to work through your steps.</p>
      {teams.length > 1 && <div className="cs-teamfilter" role="group" aria-label="Show work for">{(['all', ...teams] as (ReviewTeam | 'all')[]).map(key => <button key={key} type="button" aria-pressed={team === key} onClick={() => setTeam(key)}>{key === 'all' ? 'All my teams' : TEAM_LABELS[key]}</button>)}</div>}
    </header>
    <div className="cs-tabs" role="tablist" aria-label="Review status">{WORK_BUCKETS.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={bucket === tab.id} onClick={() => setBucket(tab.id)}>{tab.label}<span className="tab-count">{work.filter(row => row.work.bucket === tab.id).length}</span></button>)}</div>
    <CaseTable key={`${team}-${bucket}`} rows={rows} open={id => open(id, primaryFor.get(id) ?? null)} showStep stepLabel={selected.length > 1 ? 'Active stages' : 'Your step'} emptyHint={bucket === 'action' ? 'Nothing is waiting for you right now.' : 'Try another tab or remove a filter.'}
      view={`My reviews - ${team === 'all' ? (teams.length > 1 ? 'All my teams' : TEAM_LABELS[teams[0]]) : TEAM_LABELS[team]} - ${WORK_BUCKETS.find(tab => tab.id === bucket)?.label ?? bucket}`} />
  </section>;
}

export function AllUseCases({ records, open }: { records: UseCaseRecord[]; open: (id: string) => void }) {
  const rows = useMemo(() => records.map(record => toListRow(record)), [records]);
  return <section className="cs-page">
    <header className="cs-pagehead"><h2>All use cases</h2><p className="muted">Every use case you can see, across all stages. Select a column heading to sort or filter.</p></header>
    <CaseTable rows={rows} open={open} />
  </section>;
}
