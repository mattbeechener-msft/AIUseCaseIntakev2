import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { UseCaseRecord } from '../domain';
import type { DomainAccess } from './access';
import { Glyph } from './Icons';
import { addCaseConnector, reviewCaseConnector, saveCatalogConnector, setCaseConnectorIncluded } from './guidedData';
import { connectorApprovalDescriptions, connectorApprovalLabels, connectorApprovals, connectorChecks, connectorReviewRequired, currentConnectorDecision, suggestionsLoading, type CaseConnector, type ConnectorOutcome, type PolicyConnector } from './connectorPolicy';
import { decisionLocked } from './assessmentModel';
import { isPreparingJourney, JOURNEY_SETUP_WINDOW_MS } from './journeySync';
import { current, revision, subscribe } from './workspaceStore';
import { connectorFailure, connectorWorkFor, connectorWorkVersion, subscribeConnectorWork } from './connectorSync';
import { securityReporting } from './securityReporting';
import { CatalogExcel } from './CatalogExcel';

const CONFIRMING_NOTICE = 'Saved. The connector change is being confirmed in the background, usually a few seconds. You can carry on with the next step.';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The Dataverse change could not be confirmed.';

export function ApprovalBadge({ connector }: { connector: Pick<PolicyConnector, 'approval'> }) {
  return <span className={`connector-approval approval-${connector.approval}`} title={connectorApprovalDescriptions[connector.approval]}>
    <Glyph name={connector.approval === 'always-blocked' ? 'decline' : connector.approval === 'approved-no-review' ? 'check' : 'alert'} />
    {connectorApprovalLabels[connector.approval]}
  </span>;
}

function CatalogEditor({ initial, canClassify, saved, cancel, dirtyChanged }: { initial?: PolicyConnector; canClassify: boolean; saved: (row: PolicyConnector) => void; cancel: () => void; dirtyChanged: (value: boolean) => void }) {
  const [draft, setDraft] = useState<PolicyConnector>(() => initial ?? { id: '', name: '', description: '', apiName: '', kind: 'custom', approval: 'not-approved', documentation: '', aliases: [], revision: '', pendingCatalogReview: true, approvalRequirements: [], illustrativeOnly: false });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  function change<K extends keyof PolicyConnector>(key: K, value: PolicyConnector[K]) { setDraft(row => ({ ...row, [key]: value })); dirtyChanged(true); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { const row = await saveCatalogConnector(draft); dirtyChanged(false); saved(row); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <section className="guided-editor" aria-label={initial ? 'Edit connector' : 'Create connector'}>
    <div className="guided-section-head"><h3><Glyph name="connector" />{initial ? 'Edit catalog connector' : 'Create a catalog connector'}</h3><button type="button" className="btn" onClick={cancel}>Cancel</button></div>
    <p>Catalog policy is separate from an approval for one use case. New Solutioning entries start as Not Approved.</p>
    <form onSubmit={event => void submit(event)}>
      <fieldset disabled={busy}>
        <div className="guided-fields">
          <label>Connector name<input value={draft.name} required maxLength={160} onChange={event => change('name', event.target.value)} /></label>
          <label>Connector type<select value={draft.kind} onChange={event => change('kind', event.target.value === 'standard' ? 'standard' : 'custom')}><option value="standard">Documented connector</option><option value="custom">Custom connector</option></select></label>
          <label className="guided-wide">Description and target-system scope<textarea value={draft.description} required maxLength={2000} rows={3} onChange={event => change('description', event.target.value)} /></label>
          <label>API identifier<input value={draft.apiName} required={draft.kind === 'standard'} onChange={event => change('apiName', event.target.value)} /></label>
          <label>Documentation link<input type="url" value={draft.documentation} required={draft.kind === 'standard'} placeholder="https://learn.microsoft.com/..." onChange={event => change('documentation', event.target.value)} /></label>
          <label>Approval classification<select value={draft.approval} disabled={!canClassify} onChange={event => { const approval = connectorApprovals.find(value => value === event.target.value); if (approval) change('approval', approval); }}>{connectorApprovals.map(value => <option key={value} value={value}>{connectorApprovalLabels[value]}</option>)}</select></label>
          <label>Target-system aliases<input value={draft.aliases.join(', ')} disabled={!canClassify} placeholder="Security maintains matching aliases" onChange={event => change('aliases', event.target.value.split(',').map(value => value.trim()))} /></label>
          <label className="guided-wide">Approval criteria (one per line)<textarea value={(draft.approvalRequirements ?? []).join('\n')} disabled={!canClassify} rows={3} onChange={event => change('approvalRequirements', event.target.value.split('\n'))} /></label>
        </div>
        <p className="guided-hint">{connectorApprovalDescriptions[draft.approval]}</p>
        {draft.approval === 'not-approved' && <label className="guided-check"><input type="checkbox" checked={draft.pendingCatalogReview === true} disabled={!canClassify} onChange={event => change('pendingCatalogReview', event.target.checked)} />Catalog review is still pending</label>}
        {!canClassify && <p className="guided-hint"><Glyph name="lock" />Security owns approval classifications. This entry will be pending its catalog review.</p>}
        <button className="btn primary" type="submit"><Glyph name="check" />{busy ? 'Saving...' : 'Save catalog connector'}</button>
      </fieldset>
      {error && <p role="alert" className="guided-error">{error}</p>}
    </form>
  </section>;
}

export function ConnectorCatalog({ access, dirtyChanged, initialPendingOnly = false, initialScope = 'all' }: { access: DomainAccess; dirtyChanged: (value: boolean) => void; initialPendingOnly?: boolean; initialScope?: 'all' | 'operational' | 'illustrative' }) {
  useSyncExternalStore(subscribe, revision);
  const state = current();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(initialPendingOnly ? 'pending' : 'all');
  const [scope, setScope] = useState(initialScope);
  const [editor, setEditor] = useState<PolicyConnector | 'new' | null>(null);
  const [message, setMessage] = useState('');
  const canClassify = access.securityEdit || access.productAdmin;
  const canCreate = canClassify || access.platformEdit;
  const rows = state.catalog.filter(row => (scope === 'all' || row.illustrativeOnly === (scope === 'illustrative')) && (filter === 'all' || (filter === 'pending' ? row.pendingCatalogReview === true && row.approval === 'not-approved' : row.approval === filter)) && `${row.name} ${row.description} ${row.apiName}`.toLowerCase().includes(search.toLowerCase()));
  function cancel() { if (!window.confirm('Discard unsaved catalog entries?')) return; setEditor(null); dirtyChanged(false); }
  return <div className="guided-workspace">
    <header className="guided-page-head"><div><p className="eyebrow">ORGANIZATION POLICY</p><h2><Glyph name="connector" />Connector catalog</h2><p>One clear approval status per connector. Security manages policy; Solutioning selects the connectors needed by a case.</p></div>{canCreate && <button className="btn primary" disabled={!!editor} onClick={() => { setEditor('new'); setMessage(''); }}> <Glyph name="new" />New connector</button>}</header>
    <div className="connector-legend">{connectorApprovals.map(approval => <div key={approval}><ApprovalBadge connector={{ approval }} /><p>{connectorApprovalDescriptions[approval]}</p></div>)}</div>
    <CatalogExcel canImport={access.registryEdit || access.productAdmin} workingChanged={dirtyChanged} />
    {message && <p role="status" className="guided-success">{message}</p>}
    {editor && <CatalogEditor key={editor === 'new' ? 'new' : `${editor.id}-${editor.revision}`} initial={editor === 'new' ? undefined : editor} canClassify={canClassify} dirtyChanged={dirtyChanged} cancel={cancel} saved={() => { setEditor(null); setMessage('Connector catalog saved in Dataverse. Case approvals are checked against the current policy version.'); }} />}
    <div className="guided-toolbar"><label>Find a connector<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label><label>Approval status<select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All classifications</option><option value="pending">Pending catalog review</option>{connectorApprovals.map(value => <option key={value} value={value}>{connectorApprovalLabels[value]}</option>)}</select></label><label>Data scope<select value={scope} onChange={event => { const value = event.target.value; if (value === 'all' || value === 'operational' || value === 'illustrative') setScope(value); }}><option value="all">All catalog entries</option><option value="operational">Operational only</option><option value="illustrative">Illustrative examples</option></select></label><span>{rows.length} connectors</span></div>
    <div className="connector-catalog-grid">{rows.map(row => <article key={row.id} className="connector-card">
      <div className="guided-section-head"><h3><Glyph name="connector" />{row.name}</h3><span className="guided-kicker">{row.kind === 'custom' ? 'Custom integration' : 'Documented connector'}</span></div>
      <ApprovalBadge connector={row} />{row.illustrativeOnly && <p className="guided-hint"><Glyph name="lock" />Restricted to illustrative reporting cases; no operational connection is approved.</p>}{row.pendingCatalogReview && <p className="guided-hint"><Glyph name="clock" />Awaiting an organization catalog decision</p>}<p>{row.description}</p>
      <div className="guided-actions">{row.documentation && <a href={row.documentation} target="_blank" rel="noreferrer"><Glyph name="book" />Connector documentation</a>}{canClassify && <button className="btn" disabled={!!editor} onClick={() => setEditor(row)}>Edit {row.name}</button>}</div>
    </article>)}</div>
    {!rows.length && <p className="guided-empty">No connectors match this search. Solutioning can create a pending catalog entry when an integration is missing.</p>}
  </div>;
}

function ConnectorDecisionEditor({ plan, connector, saved }: { plan: CaseConnector; connector: PolicyConnector; saved: () => void }) {
  const [outcome, setOutcome] = useState<ConnectorOutcome>('approved');
  const [notes, setNotes] = useState('');
  const [conditions, setConditions] = useState('');
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await reviewCaseConnector(plan.id, { cycle: current().snapshots[plan.useCaseId].cycle ?? '', catalogRevision: connector.revision, outcome, notes, conditions, acknowledgedRequirements: acknowledged }); saved();
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <form className="connector-case-decision" aria-label={`Review ${connector.name} for this case`} onSubmit={event => void submit(event)}>
    <fieldset disabled={busy}>
      <p><strong>This case only.</strong> Recording this outcome does not change the organization catalog.</p>
      <label>Case connector outcome<select value={outcome} onChange={event => { const value = ['approved', 'conditional', 'declined'].find(value => value === event.target.value); if (value === 'approved' || value === 'conditional' || value === 'declined') setOutcome(value); }}><option value="approved">Approve for this case</option><option value="conditional">Approve with conditions</option><option value="declined">Decline for this case</option></select></label>
      <label>Connector review notes<textarea required rows={2} value={notes} onChange={event => setNotes(event.target.value)} /></label>
      {!!connector.approvalRequirements?.length && <div className="connector-policy-criteria"><strong>Confirm the documented approval criteria</strong><p className="guided-hint">Confirm only what the proposed design supports. A conditional outcome carries unchecked criteria forward as requirements before use; it does not claim a live environment has been built.</p>{connector.approvalRequirements.map(value => <label className="guided-check" key={value}><input type="checkbox" checked={acknowledged.includes(value)} required={outcome === 'approved'} disabled={outcome === 'declined'} onChange={event => setAcknowledged(previous => event.target.checked ? [...previous, value] : previous.filter(item => item !== value))} />{value}</label>)}</div>}
      {outcome === 'conditional' && <label>Connector conditions<textarea required rows={2} value={conditions} onChange={event => setConditions(event.target.value)} /></label>}
      <button className="btn primary" type="submit"><Glyph name="security" />{busy ? 'Recording…' : 'Record connector outcome'}</button>
      <p className="guided-hint">Saving takes a moment; the decision is then confirmed in the background (usually a few seconds) and you can carry on.</p>
    </fieldset>
    {error && <p role="alert" className="guided-error">{error}</p>}
  </form>;
}

export function CaseConnectors({ record, access, domain, dirtyChanged, disabled = false }: { record: UseCaseRecord; access: DomainAccess; domain: 'platform' | 'security' | 'finance' | 'decision'; dirtyChanged: (value: boolean) => void; disabled?: boolean }) {
  useSyncExternalStore(subscribe, revision);
  useSyncExternalStore(subscribeConnectorWork, connectorWorkVersion);
  const state = current(); const snapshot = state.snapshots[record.id];
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [connectorId, setConnectorId] = useState('');
  const [target, setTarget] = useState(record.systems[0]?.name ?? '');
  const [reason, setReason] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [removalNote, setRemovalNote] = useState('');
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const plans = state.connectorPlans.filter(row => row.useCaseId === record.id);
  const checks = connectorChecks(plans, state.catalog, snapshot.cycle ?? '');
  const submitted = state.submittedSystems?.[record.id] ?? record.systems.length;
  const loading = suggestionsLoading(snapshot, isPreparingJourney(snapshot) && !snapshot.error, submitted, plans);
  // Suggestions normally arrive within a minute or two; after the setup window the note says what to do instead.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => setSlow(true), JOURNEY_SETUP_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [loading]);
  const systemNames = record.systems.length === submitted ? record.systems.map(row => row.name).join(', ') : '';
  const forSystems = submitted ? `the ${submitted === 1 ? 'submitted system' : `${submitted} submitted systems`}${systemNames ? ` (${systemNames})` : ''}` : 'this case';
  const canEdit = domain === 'platform' && access.platformEdit && snapshot.platform !== 'completed' && !decisionLocked(snapshot) && !disabled;
  const canReview = !disabled && !decisionLocked(snapshot) && (snapshot.securityRequired ? domain === 'security' && access.securityEdit && snapshot.platform === 'completed' && snapshot.securityChecklist !== 'completed' : domain === 'platform' && canEdit);
  const editorOpen = adding || creating || removing !== null || reviewing !== null;
  async function add(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await addCaseConnector(record.id, connectorId, target, reason); setAdding(false); setReason(''); dirtyChanged(false); setNotice(CONFIRMING_NOTICE); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  async function remove(plan: CaseConnector, included: boolean) {
    setBusy(true); setError('');
    try { await setCaseConnectorIncluded(plan.id, included, removalNote); setRemoving(null); setRemovalNote(''); dirtyChanged(false); setNotice(CONFIRMING_NOTICE); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  function cancel() {
    if (!window.confirm('Discard unsaved connector entries?')) return;
    setAdding(false); setCreating(false); setRemoving(null); setReviewing(null); setError(''); dirtyChanged(false);
  }
  function card(plan: CaseConnector) {
    const connector = state.catalog.find(row => row.id === plan.connectorId);
    if (!connector) return <p role="alert" key={plan.id}>A catalog entry is missing. Reopen the connector plan before proceeding.</p>;
    const decision = currentConnectorDecision(plan, connector, snapshot.cycle ?? '');
    const confirming = plan.pending && !plan.rejection; const deciding = connectorWorkFor(plan.id, 'decision') !== null; const failure = connectorFailure(plan.id);
    const needsAction = plan.included && canReview && connectorReviewRequired(connector) && !decision && connector.approval !== 'always-blocked' && !confirming && !deciding;
    return <article key={plan.id} className={`connector-card ${!plan.included ? 'is-removed' : ''} ${needsAction ? 'needs-action' : ''}`} data-approval={connector.approval}>
      {needsAction && <p className="connector-action-flag"><Glyph name="alert" />Action needed: decide whether this connector can be used for this case</p>}
      <div className="guided-section-head"><div><h4><Glyph name="connector" />{connector.name}</h4><p className="guided-hint">Target system: {plan.targetSystem}</p></div><span className="guided-kicker">{plan.source === 'suggestion' ? 'Submission suggestion' : 'Added by Solutioning'}</span></div>
      <ApprovalBadge connector={connector} /><p>{plan.rationale}</p>
      {confirming && <p className="connector-confirming" role="status"><span className="sync-spinner" aria-hidden="true" />Confirming this change. It usually takes a few seconds and updates here by itself; you can carry on meanwhile.</p>}
      {deciding && <p className="connector-confirming" role="status"><span className="sync-spinner" aria-hidden="true" />Recording your decision. It usually takes a few seconds and updates here by itself.</p>}
      {plan.rejection && <p className="guided-error" role="alert"><Glyph name="alert" />The last change was not accepted: {plan.rejection} {plan.included ? 'Remove it from the case, or add it again.' : 'Restore it, or leave it removed.'}</p>}
      {failure && !deciding && <p className="guided-error" role="alert"><Glyph name="alert" />{failure}</p>}
      {!!connector.approvalRequirements?.length && <div className="connector-policy-criteria"><strong>Approval criteria</strong><ul>{connector.approvalRequirements.map(value => <li key={value}>{value}</li>)}</ul></div>}
      {connector.kind === 'custom' && <p className="guided-hint">{connector.description}</p>}
      {connector.documentation && <a href={connector.documentation} target="_blank" rel="noreferrer"><Glyph name="book" />Official connector documentation</a>}
      {!plan.included ? <p className="guided-hint">Removed from this case: {plan.removalReason}</p> : connector.approval === 'always-blocked' ? <p className="guided-error"><Glyph name="lock" />Cannot be overridden. Remove or replace this connector.</p> : decision ? <p className={`connector-case-result ${decision.outcome === 'declined' ? 'guided-error' : 'guided-hint'}`}><Glyph name={decision.outcome === 'declined' ? 'decline' : 'check'} />Case outcome: {decision.outcome === 'conditional' ? `Approved with conditions: ${decision.conditions}` : decision.outcome === 'approved' ? 'Approved' : 'Declined'}</p> : connectorReviewRequired(connector) ? <p className="guided-hint">An accountable {snapshot.securityRequired ? 'Security' : 'Solutioning'} review is required for this case.</p> : <p className="guided-hint"><Glyph name="check" />Pre-approved; no individual connector decision needed.</p>}
      <div className="guided-actions">
        {canEdit && <button className="btn" type="button" disabled={editorOpen || busy} aria-label={`${plan.included ? 'Remove' : 'Restore'} ${connector.name}`} onClick={() => { setRemoving(plan.id); dirtyChanged(true); }}>{plan.included ? 'Remove from case' : 'Restore to case'}</button>}
        {plan.included && canReview && connectorReviewRequired(connector) && !confirming && !deciding && <button className={`btn ${decision ? '' : 'primary'}`} type="button" disabled={editorOpen || busy} onClick={() => { setReviewing(plan.id); dirtyChanged(true); }}><Glyph name={decision ? 'progress' : 'security'} />{decision ? 'Change case decision' : 'Decide for this case'}</button>}
      </div>
      {removing === plan.id && <div className="guided-inline-editor"><label>Reason for this connector change<textarea value={removalNote} required onChange={event => setRemovalNote(event.target.value)} /></label><div className="guided-actions"><button type="button" className="btn primary" disabled={busy || !removalNote.trim()} onClick={() => void remove(plan, !plan.included)}>{plan.included ? 'Confirm removal' : 'Confirm restore'}</button><button className="btn" type="button" onClick={cancel}>Cancel</button></div></div>}
      {reviewing === plan.id && <><ConnectorDecisionEditor plan={plan} connector={connector} saved={() => { setReviewing(null); dirtyChanged(false); setNotice('Decision saved. It is being confirmed in the background, usually a few seconds. You can carry on.'); }} /><button className="btn" type="button" onClick={cancel}>Cancel connector review</button></>}
    </article>;
  }
  return <section className="guided-context" aria-label="Target systems and recommended connectors">
    <div className="guided-section-head"><div><h3><Glyph name="connector" />Target systems & recommended connectors</h3><p>Confirm the integrations needed by this use case, not just the system names.</p></div>{canEdit && <button className="btn" type="button" disabled={editorOpen || busy} onClick={() => { setAdding(true); dirtyChanged(true); }}><Glyph name="new" />Add connector</button>}</div>
    <p className="guided-hint">Suggestions come from the submitted systems and catalog matches. Confirm the integration, access and scope; a suggestion never grants approval.</p>
    <div className="guided-metrics compact"><span><strong>{checks.active.length}</strong> selected</span><span><strong>{checks.pending.length}</strong> need case review</span><span><strong>{checks.blocked.length}</strong> always blocked</span></div>
    {canReview && checks.pending.length > 0 && <p className="connector-action-summary" role="status"><Glyph name="alert" /><span><b>{checks.pending.length === 1 ? '1 connector needs your decision' : `${checks.pending.length} connectors need your decision`}</b> Use <b>Decide for this case</b> on each highlighted connector below.</span></p>}
    {canReview && checks.active.length > 0 && checks.pending.length === 0 && <p className="connector-action-done"><Glyph name="check" />Every connector that needs a decision has one.</p>}
    {!snapshot.securityRequired && <p className="guided-notice"><Glyph name="platform" />Security mode is Off. Solutioning owns any connector decisions required for this case.</p>}
    {adding && <form className="guided-editor" onSubmit={event => void add(event)}>
      <h4>Add an existing catalog connector</h4><fieldset disabled={busy || creating}><div className="guided-fields">
        <label>Catalog connector<select value={connectorId} required onChange={event => setConnectorId(event.target.value)}><option value="">Choose a connector</option>{state.catalog.filter(row => !row.illustrativeOnly || state.illustrativeCases.has(record.id)).map(row => <option key={row.id} value={row.id}>{row.name} - {connectorApprovalLabels[row.approval]}</option>)}</select></label>
        <label>Target system<input value={target} required onChange={event => setTarget(event.target.value)} /></label>
        <label className="guided-wide">Why this connector is needed<textarea value={reason} required onChange={event => setReason(event.target.value)} /></label>
      </div><div className="guided-actions"><button className="btn primary" type="submit">Add to case</button><button className="btn" type="button" onClick={() => setCreating(true)}>Create missing catalog connector</button><button className="btn" type="button" onClick={cancel}>Cancel</button></div></fieldset>
    </form>}
    {creating && <CatalogEditor canClassify={access.securityEdit || access.productAdmin} dirtyChanged={dirtyChanged} cancel={() => { setCreating(false); dirtyChanged(true); }} saved={row => { setConnectorId(row.id); setCreating(false); dirtyChanged(true); }} />}
    {error && <p role="alert" className="guided-error">{error}</p>}
    {notice && !error && <p role="status" className="guided-success">{notice}</p>}
    <div className="connector-case-list">{plans.filter(row => row.included).map(card)}</div>
    {loading && (slow
      ? <p className="guided-notice" role="status"><Glyph name="alert" />Connector suggestions for {forSystems} haven't arrived yet. Setup may still be running, or it ran into a problem. Select Refresh in the side menu, or add the connectors yourself with Add connector.</p>
      : <p className="connector-confirming" role="status"><span className="sync-spinner" aria-hidden="true" />Loading connector suggestions for {forSystems}… They usually appear within a minute or two of the idea being submitted and show here by themselves. Check them before you select Save &amp; continue.</p>)}
    {!loading && !checks.active.length && <p className="guided-empty">No connectors are selected. {submitted === 0 ? 'No target systems were submitted with this idea, so there are no suggestions. ' : plans.some(row => row.source === 'suggestion') ? 'The suggested connectors were removed from this case. ' : ''}Confirm that the use case needs no system integration, or add the missing connectors before completing the scope review.</p>}
    {plans.some(row => !row.included) && <details><summary>Removed from this case ({plans.filter(row => !row.included).length})</summary><div className="connector-case-list">{plans.filter(row => !row.included).map(card)}</div></details>}
  </section>;
}

export function SecurityDashboard({ records, openCase, openCatalog }: { records: UseCaseRecord[]; openCase: (id: string) => void; openCatalog: (pendingOnly?: boolean, scope?: 'all' | 'operational' | 'illustrative') => void }) {
  useSyncExternalStore(subscribe, revision);
  const state = current();
  const [scope, setScope] = useState<'all' | 'operational' | 'illustrative'>('all');
  const visibleRecords = records.filter(row => scope === 'all' || state.illustrativeCases.has(row.id) === (scope === 'illustrative'));
  const visibleCatalog = state.catalog.filter(row => scope === 'all' || row.illustrativeOnly === (scope === 'illustrative'));
  const report = securityReporting(visibleRecords, state.snapshots, state.connectorPlans, state.catalog, state.security.reviews);
  report.pendingCatalog = report.pendingCatalog.filter(row => visibleCatalog.some(visible => visible.id === row.id));
  const [queue, setQueue] = useState<'pending' | 'without' | 'after'>('pending');
  const queues = {
    pending: { title: 'Awaiting Security review', rows: report.pendingCases },
    without: { title: 'Approved without Security review', rows: report.approvedWithoutReview },
    after: { title: 'Approved after Security review', rows: report.approvedAfterReview },
  };
  return <div className="guided-workspace"><header className="guided-page-head"><div><p className="eyebrow">SECURITY TEAM</p><h2><Glyph name="security" />Security dashboard</h2><p>Separate catalog decisions, open case reviews and the paths by which cases were approved.</p></div><div className="guided-actions"><label>Data scope<select value={scope} onChange={event => { const value = event.target.value; if (value === 'all' || value === 'operational' || value === 'illustrative') setScope(value); }}><option value="all">All accessible cases</option><option value="operational">Operational only</option><option value="illustrative">Illustrative examples</option></select></label><button className="btn primary" onClick={() => openCatalog()}><Glyph name="connector" />Manage connector catalog</button></div></header>
    <div className="security-report-metrics">
      <button className="security-report-card report-pending" data-metric="pending-cases" onClick={() => setQueue('pending')}><Glyph name="clock" /><span>Cases awaiting Security</span><strong>{report.pendingCases.length}</strong><small>Ready or in progress after Solutioning handoff</small></button>
      <button className="security-report-card report-proposals" data-metric="pending-catalog" onClick={() => openCatalog(true, scope)}><Glyph name="new" /><span>Catalog decisions pending</span><strong>{report.pendingCatalog.length}</strong><small>New or previously unverified entries awaiting an organization decision</small></button>
      <button className="security-report-card report-cleared" data-metric="approved-without-review" onClick={() => setQueue('without')}><Glyph name="check" /><span>Approved - no Security review required</span><strong>{report.approvedWithoutReview.length}</strong><small>Final-approved cases using only green connectors</small></button>
      <button className="security-report-card report-reviewed" data-metric="approved-after-review" onClick={() => setQueue('after')}><Glyph name="security" /><span>Approved after Security review</span><strong>{report.approvedAfterReview.length}</strong><small>Completed case and accountable Security outcome</small></button>
    </div>
    <div className="security-report-grid">
      <section className="guided-context"><h3><Glyph name="cases" />Case approval paths</h3><div className="report-queue-tabs" role="group" aria-label="Security reporting queue">{(['pending', 'without', 'after'] as const).map(value => <button className="btn" key={value} aria-pressed={queue === value} onClick={() => setQueue(value)}>{queues[value].title} ({queues[value].rows.length})</button>)}</div>
        {queues[queue].rows.map(record => <button className="guided-queue-row" key={record.id} onClick={() => openCase(record.id)}><span><strong>{record.title}</strong><small>{record.number}</small></span><span>{queue === 'pending' ? reviewStatus(record.id) : queue === 'without' ? 'Security not required' : 'Security reviewed'}</span><Glyph name={queue === 'pending' ? 'progress' : 'check'} /></button>)}
        {!queues[queue].rows.length && <p>No cases in this reporting queue.</p>}
      </section>
      <section className="guided-context"><h3><Glyph name="connector" />Pending catalog proposals</h3>{report.pendingCatalog.map(connector => <div className="pending-catalog-row" key={connector.id}><Glyph name="new" /><div><strong>{connector.name}</strong><small>Integration classification decision pending</small></div></div>)}{!report.pendingCatalog.length && <p>No new catalog decisions are pending.</p>}<button className="btn" onClick={() => openCatalog(true, scope)}><Glyph name="list" />Open pending catalog queue</button></section>
    </div>
    <section className="guided-context"><h3><Glyph name="overview" />Catalog policy coverage</h3><div className="security-catalog-counts">{connectorApprovals.map(approval => <div key={approval}><ApprovalBadge connector={{ approval }} /><strong>{visibleCatalog.filter(row => row.approval === approval).length}</strong></div>)}</div></section>
    <p className="guided-hint">Counts come from accessible Dataverse cases and catalog policy. “Approved without Security review” requires a final approval, a captured no-review requirement and only pre-approved connectors. Pending cases, unknown plans and Security mode Off by itself are not approvals.</p>
    <section className="guided-context"><h3><Glyph name="book" />Connector guidance</h3><p>Use the official documentation attached to each catalog entry to check supported operations, permissions, limits and authentication. Documentation is not organization approval.</p><button className="btn" onClick={() => openCatalog()}>Browse catalog documentation</button></section>
  </div>;
  function reviewStatus(id: string) { return state.snapshots[id].securityChecklist === 'in-progress' ? 'In progress' : 'Ready for review'; }
}
