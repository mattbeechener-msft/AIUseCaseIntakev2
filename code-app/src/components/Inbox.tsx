import { useMemo } from 'react';
import { Empty, Filter, UseCaseList } from './Shared';
import { AUDIENCE_LABELS, AUDIENCE_OPTIONS, CREDIT_LABELS, CREDIT_OPTIONS, STATUS_LABELS, STATUS_OPTIONS, TOOL_LABELS, TOOL_OPTIONS, type UseCaseRecord } from '../domain';
import { Glyph } from '../v2/Icons';
import { caseViews, defaultCaseFilters, filterUseCases, inCaseView, type CaseFilters } from '../v2/caseViews';

export function Inbox({ records, open, filters, change }: { records: UseCaseRecord[]; open: (record: UseCaseRecord) => void; filters: CaseFilters; change: (filters: CaseFilters) => void }) {
  const filtered = useMemo(() => filterUseCases(records, filters), [records, filters]);
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const page = Math.min(filters.page, pages);
  function update(patch: Partial<CaseFilters>) { change({ ...filters, ...patch, page: 1 }); }
  const active = filters.query.trim() || filters.status !== 'all' || filters.tool !== 'all' || filters.credit !== 'all' || filters.audience !== 'all' || filters.view !== 'all';
  return <section className="panel use-cases-workspace">
    <p className="eyebrow">Workspace / Initiative records</p>
    <h2 className="page-title"><Glyph name="cases" />Use cases</h2>
    <p className="muted">Find an idea, inspect its assessments and work the pipeline.</p>
    <div className="workspace-tabs" role="group" aria-label="Use case view">
      {caseViews.map(view => <button key={view.id} type="button" aria-pressed={filters.view === view.id} onClick={() => update({ view: view.id, status: 'all' })}><Glyph name={view.icon} />{view.label}<span className="tab-count">{records.filter(record => inCaseView(record.status, view.id)).length}</span></button>)}
    </div>
    <div className="filters">
      <label><span>Search</span><input value={filters.query} onChange={event => update({ query: event.target.value })} placeholder="Title, ID, submitter or keyword" /></label>
      <Filter label="Status" value={filters.status} options={STATUS_OPTIONS} labels={STATUS_LABELS} change={status => update({ status })} />
      <Filter label="Tool" value={filters.tool} options={TOOL_OPTIONS} labels={TOOL_LABELS} change={tool => update({ tool })} />
      <Filter label="Credit" value={filters.credit} options={CREDIT_OPTIONS} labels={CREDIT_LABELS} change={credit => update({ credit })} />
      <Filter label="Audience" value={filters.audience} options={AUDIENCE_OPTIONS} labels={AUDIENCE_LABELS} change={audience => update({ audience })} />
    </div>
    <div className="listToolbar"><span className="muted">Showing <b>{filtered.length}</b> of {records.length} use cases</span>{active && <button type="button" className="btn ghost" onClick={() => change({ ...defaultCaseFilters })}>Clear filters</button>}</div>
    {filtered.length ? <UseCaseList records={filtered.slice((page - 1) * 10, page * 10)} open={open} /> : <Empty title="No matching use cases" hint="Try clearing a filter or choosing another view." />}
    <div className="listToolbar"><span className="muted">Page {page} of {pages}</span><div className="page-buttons"><button className="btn" type="button" disabled={page === 1} onClick={() => change({ ...filters, page: page - 1 })}><Glyph name="back" />Previous</button><button className="btn" type="button" disabled={page === pages} onClick={() => change({ ...filters, page: page + 1 })}>Next<Glyph name="send" /></button></div></div>
  </section>;
}
