import { useCallback, useEffect, useState } from 'react';
import { Bars, Donut } from '../components/Charts';
import { Glyph } from './Icons';
import type { UseCaseRecord } from '../domain';
import { inDataset, isDemo, type PortfolioDataset } from './demoScope';
import { loadSecurity } from './securityData';
import { reviewStatuses, type SecurityData } from './security';
import { reviewPresentation } from './securityAppearance';
import { categoryColor } from './chartPalette';
import { securitySummary, type RegistryScope, type SecurityQueue } from './securitySummary';
import { SecurityReviewPill } from './SecurityInbox';

export function SecurityDashboard({ records, openRecord, openReviews, openRegistry }: { records: UseCaseRecord[]; openRecord: (id: string) => void; openReviews: (queue: SecurityQueue) => void; openRegistry: (scope: RegistryScope) => void }) {
  const [data, setData] = useState<SecurityData | null>(null);
  const [error, setError] = useState('');
  const [dataset, setDataset] = useState<PortfolioDataset>('all');
  const reload = useCallback(async () => {
    setError('');
    try { setData(await loadSecurity()); }
    catch (error) { setError(error instanceof Error ? error.message : 'Security data could not be read.'); }
  }, []);
  useEffect(() => { void Promise.resolve().then(reload); }, [reload]);
  if (error) return <section className="panel error"><h2>Security dashboard unavailable</h2><p role="alert">{error}</p><button className="btn" onClick={() => void reload()}><Glyph name="progress" />Retry</button></section>;
  if (!data) return <section className="panel">Loading security dashboard...</section>;
  const visible = records.filter(row => inDataset(row.portfolioCohort, dataset));
  const summary = securitySummary(data, visible.map(row => row.id));
  const stageData = Object.entries(reviewStatuses).map(([key, label]) => ({
    label, count: summary.reviews.filter(row => row.status === Number(key)).length,
    color: reviewPresentation(Number(key)).color,
  }));
  const actionRows = summary.reviews.filter(row => row.blocked || (row.status !== null && row.status >= 726410001 && row.status <= 726410004));
  return <div className="stack security-dashboard">
    <header className="dashboard-header"><div><p className="eyebrow">Security team / Governance and assurance</p><h2 className="page-title"><Glyph name="security" />Security dashboard</h2><p className="muted">Assessment workload, connector classifications and the next accountable action.</p></div><button className="btn" type="button" onClick={() => void reload()}><Glyph name="progress" />Refresh summary</button></header>
    <div className="dashboard-toolbar">
      {records.some(row => isDemo(row.portfolioCohort)) && <label><span>Portfolio</span><select value={dataset} onChange={event => setDataset(event.target.value === 'demo' ? 'demo' : 'all')}><option value="all">All initiatives</option><option value="demo">Programme portfolio</option></select></label>}
      <p className="muted">Use-case metrics follow this portfolio. Connector registry metrics are organization-wide.</p>
    </div>
    <div className="security-kpis">
      {[
        { label: 'Reviews awaiting action', value: summary.pending, icon: 'progress', action: () => openReviews('pending'), hint: `${summary.unassessed} use cases not yet assessed` },
        { label: 'Approved use-case reviews', value: summary.approved, icon: 'check', action: () => openReviews('approved'), hint: `${summary.conditional} conditional / ${summary.monitoring} monitoring` },
        { label: 'Blocked placements', value: summary.blocked, icon: 'alert', action: () => openReviews('blocked'), hint: 'Minimum floors and blocking rules cannot be waived' },
        { label: 'Verified approved connectors', value: summary.verifiedConnectors, icon: 'connector', action: () => openRegistry('verified'), hint: 'Approved registry state AND human verification' },
        { label: 'New connector requests', value: summary.proposedConnectors, icon: 'new', action: () => openRegistry('proposed'), hint: 'Proposed or unclassified entries, not recent approvals' },
        { label: 'Awaiting verification', value: summary.unverifiedConnectors, icon: 'book', action: () => openRegistry('unverified'), hint: 'Catalog evidence still needs customer validation' },
      ].map(item => <button key={item.label} className="kpi kpi-button" type="button" onClick={item.action}><p className="section-title"><Glyph name={item.icon === 'progress' ? 'progress' : item.icon === 'check' ? 'check' : item.icon === 'alert' ? 'alert' : item.icon === 'connector' ? 'connector' : item.icon === 'new' ? 'new' : 'book'} />{item.label}</p><strong>{item.value}</strong><span>{item.hint}</span></button>)}
    </div>
    <div className="grid"><Donut title="Use-case reviews by stage" icon="security" data={stageData} />
      <Bars title="Connector minimum classes" icon="connector" data={data.classes.map(row => ({ label: `${row.code} / ${row.name}`, count: data.connectors.filter(connector => connector.floorId === row.id).length, color: categoryColor(row.code) }))} />
    </div>
    <section className="panel"><div className="panelHead"><h3 className="section-title"><Glyph name="alert" />Assessment actions</h3><button type="button" className="btn" onClick={() => openReviews('all')}><Glyph name="list" />Security reviews</button></div>
      <div className="summary-notes"><span>{summary.assessments.length} connector assessments</span><span>{summary.pendingRequests} human requests pending</span><span>{summary.failedRequests} requests failed</span><span>{summary.triageErrors} triage errors</span></div>
      {actionRows.length ? actionRows.slice(0, 8).map(row => <button className="summary-action" type="button" key={row.id} onClick={() => openRecord(row.useCaseId)}><span><strong>{visible.find(item => item.id === row.useCaseId)?.title ?? row.number}</strong><small>{row.blocked ? 'Resolve connector placement or blocking rules.' : 'Review evidence and advance the accountable stage.'}</small></span><SecurityReviewPill status={row.status} blocked={row.blocked} /></button>) : <p className="muted">No active review actions in this selection. Unassessed initiatives are not assumed approved.</p>}
    </section>
    <section className="panel"><h3 className="section-title"><Glyph name="book" />Connector documentation and guidance</h3><p className="muted">Documentation helps establish capabilities; it does not establish customer entitlement or DLP approval.</p>
      <div className="guidance-grid">
        <a href="https://learn.microsoft.com/en-us/connectors/connector-reference/" target="_blank" rel="noreferrer"><Glyph name="connector" /><strong>Find a connector</strong><span>Official catalog, operations and limitations.</span></a>
        <a href="https://learn.microsoft.com/en-us/power-platform/admin/wp-data-loss-prevention" target="_blank" rel="noreferrer"><Glyph name="security" /><strong>Data policies</strong><span>Understand connector classification and controls.</span></a>
        <button className="guidance-link" type="button" onClick={() => openRegistry('all')}><Glyph name="book" /><strong>Customer registry</strong><span>Open an entry for its evidence and stored documentation link.</span></button>
      </div>
    </section>
  </div>;
}
