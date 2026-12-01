import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { CREDIT_LABELS, CREDIT_OPTIONS, TOOL_LABELS, TOOL_OPTIONS, type AppConfig, type UseCaseRecord } from '../domain';
import { Detail } from '../components/Detail';
import { Empty, Filter, Info, UseCaseList } from '../components/Shared';
import type { FilterValue } from '../components/viewUtils';
import type { DomainAccess } from './access';
import { BASE, decisionLabels, decisionLocked, reviewStateLabels } from './assessmentModel';
import { inReviewQueue, newestCaseFirst, reviewQueueSummary, reviewQueueViews, type ReviewQueueView, type ReviewTone } from './caseViews';
import { Glyph } from './Icons';
import { Numeric } from './ValueWorkspace';
import { savePlatformBaseline, savePlatformForecast, savePlatformScores, saveSecurityControls } from './guidedData';
import { FEASIBILITY_SCORE_LABELS, priorityFor, QUADRANT_HINTS, QUADRANT_LABELS, quadrantFor, SCORE_OPTIONS, scoreChangeProblem, VALUE_SCORE_LABELS } from './redesign/quadrant';
import { connectorChecks } from './connectorPolicy';
import { current, revision, subscribe } from './workspaceStore';
import { CaseWorkspace } from './redesign/CaseWorkspace';
import { useDirtyReport, useStepSaver } from './redesign/stepSave';
const LegacyAssessmentJourney = lazy(() => import('./LegacyAssessmentJourney').then(module => ({ default: module.AssessmentJourney })));
const LegacyValueWorkspace = lazy(() => import('./LegacyValueWorkspace').then(module => ({ default: module.ValueWorkspace })));
const LegacySecurityWorkspace = lazy(() => import('./SecurityWorkspace').then(module => ({ default: module.SecurityWorkspace })));

export type ReviewDomain = 'platform' | 'security' | 'finance';
const domainNames: Record<ReviewDomain, string> = { platform: 'Solutioning review', security: 'Security review', finance: 'Finance review' };

export function PlatformInputs({ record, baseline, disabled, dirtyChanged, refreshed }: { record: UseCaseRecord; baseline: boolean; disabled: boolean; dirtyChanged: (value: boolean) => void; refreshed: () => Promise<void> }) {
  const [amount, setAmount] = useState(baseline ? record.hoursSavedPerMonth : record.estimatedMonthlyCredits);
  const [tool, setTool] = useState(record.recommendedTool);
  const [notes, setNotes] = useState((baseline ? record.assumptions : record.rationale) ?? '');
  const values = JSON.stringify([amount, tool, notes]);
  const [saved, setSaved] = useState(values);
  const changed = values !== saved;
  useDirtyReport(changed, dirtyChanged);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  function mark() { setError(''); }
  async function persist() {
    if (!notes.trim()) throw new Error(baseline ? 'Add the benefit assumptions and evidence.' : 'Add the tool recommendation and credit assumptions.');
    if (baseline) await savePlatformBaseline(record.id, amount, notes);
    else await savePlatformForecast(record.id, amount, tool, notes, { credits: record.estimatedMonthlyCredits, drivers: record.creditDrivers });
    setSaved(values); await refreshed();
  }
  const embedded = useStepSaver(baseline ? 'platform-baseline' : 'platform-forecast', changed && !disabled, persist);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await persist(); }
    catch (error) { setError(error instanceof Error ? error.message : 'The Solutioning assumptions could not be saved.'); }
    finally { setBusy(false); }
  }
  return <form className="guided-context" onSubmit={event => void submit(event)} aria-label={baseline ? 'Solutioning benefit baseline' : 'Solutioning tool and credit analysis'}>
    <h3><Glyph name={baseline ? 'clock' : 'platform'} />{baseline ? 'Usable-hours baseline' : 'Proposed tool & credit forecast'}</h3>
    <fieldset disabled={disabled || busy}><div className="guided-fields">
      {!baseline && <label>Recommended Microsoft tool<select value={tool ?? ''} onChange={event => { setTool(TOOL_OPTIONS.find(value => String(value) === event.target.value) ?? null); mark(); }}><option value="">Not yet confirmed</option>{TOOL_OPTIONS.map(value => <option key={value} value={value}>{TOOL_LABELS[value]}</option>)}</select></label>}
      <Numeric label={baseline ? 'Usable team hours per month' : 'Forecast monthly credits'} value={amount} change={value => { setAmount(value); mark(); }} hint={baseline ? 'Net usable hours across the team. Finance values these once; they are not automatically cash savings.' : 'This becomes the Finance default unless Finance explicitly overrides it. Zero is a valid estimate; blank means unknown.'} />
      <label className="guided-wide">{baseline ? 'Benefit assumptions and evidence' : 'Tool recommendation and credit assumptions'}<textarea required rows={3} value={notes} onChange={event => { setNotes(event.target.value); mark(); }} /></label>
    </div>{!disabled && !embedded && <button className="btn primary" type="submit"><Glyph name={baseline ? 'clock' : 'platform'} />{busy ? 'Saving...' : baseline ? 'Save benefit baseline' : 'Save Solutioning analysis'}</button>}</fieldset>
    {error && <p className="guided-error" role="alert">{error}</p>}
  </form>;
}

/** Solutioning's value and feasibility scores (proposed by the intake agent). Priority = value × feasibility. */
export function ScoreInputs({ record, stage, disabled, dirtyChanged, refreshed }: { record: UseCaseRecord; stage: 'platform' | 'decision'; disabled: boolean; dirtyChanged: (value: boolean) => void; refreshed: () => Promise<void> }) {
  const [value, setValue] = useState(record.valueScore);
  const [feasibility, setFeasibility] = useState(record.feasibilityScore);
  const [reason, setReason] = useState('');
  const changed = value !== record.valueScore || feasibility !== record.feasibilityScore;
  useDirtyReport(changed, dirtyChanged);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function persist() {
    if (!changed) return;
    const problem = scoreChangeProblem(value, feasibility, reason);
    if (problem) throw new Error(problem);
    await savePlatformScores(record.id, value, feasibility, reason, stage);
    setReason(''); await refreshed();
  }
  const embedded = useStepSaver(`${stage}-scores`, changed && !disabled, persist);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await persist(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The scores could not be saved.'); }
    finally { setBusy(false); }
  }
  const priority = priorityFor(value, feasibility);
  const quadrant = quadrantFor(value, feasibility);
  const pick = (label: string, current: number | null, labels: Record<number, string>, set: (next: number | null) => void, hint: string) => <label>{label}<select value={current ?? ''} onChange={event => { set(event.target.value ? Number(event.target.value) : null); setError(''); }}><option value="">Not scored</option>{SCORE_OPTIONS.map(option => <option key={option} value={option}>{option} – {labels[option]}</option>)}</select><small>{hint}</small></label>;
  return <form className="guided-context" onSubmit={event => void submit(event)} aria-label="Value and feasibility scores">
    <h3><Glyph name="matrix" />Value and feasibility scores</h3>
    <p className="guided-hint">The intake agent proposes these. Change them if your review shows otherwise: they place the case on the value × feasibility matrix and set its priority.</p>
    <fieldset disabled={disabled || busy}>
      <div className="guided-fields">
        {pick('Value score', value, VALUE_SCORE_LABELS, setValue, 'How much the idea is worth to the organization.')}
        {pick('Feasibility score', feasibility, FEASIBILITY_SCORE_LABELS, setFeasibility, 'How easy it is to build and run safely.')}
      </div>
      <div className="guided-metrics compact"><span><strong>{priority ?? '—'}</strong> priority (value × feasibility, out of 25)</span><span title={quadrant ? QUADRANT_HINTS[quadrant] : undefined}><strong>{quadrant ? QUADRANT_LABELS[quadrant] : 'Not scored'}</strong> on the matrix</span></div>
      {changed && <label className="guided-wide">Reason for changing the scores<textarea required rows={2} maxLength={2000} value={reason} placeholder="e.g. Needs a new integration with the claims system, so feasibility is lower" onChange={event => { setReason(event.target.value); setError(''); }} /></label>}
      {!changed && record.scoreReason && <p className="guided-hint">Last changed because: {record.scoreReason}</p>}
      {!disabled && !embedded && changed && <button className="btn primary" type="submit"><Glyph name="check" />{busy ? 'Saving...' : 'Save scores'}</button>}
    </fieldset>
    {error && <p className="guided-error" role="alert">{error}</p>}
  </form>;
}

export function SecurityControls({ record, disabled, dirtyChanged, valueRef }: { record: UseCaseRecord; disabled: boolean; dirtyChanged: (value: boolean) => void; valueRef?: { current: string | null } }) {
  const review = current().reviews.find(row => row.useCaseId === record.id && row.cycle === current().snapshots[record.id].cycle && row.domain === 'security');
  const locked = decisionLocked(current().snapshots[record.id]) || current().snapshots[record.id].securityChecklist === 'completed';
  const [controls, setControls] = useState((locked ? review?.appliedControls : review?.controls || review?.appliedControls) ?? '');
  const [saved, setSaved] = useState(controls);
  const changed = controls !== saved;
  useDirtyReport(changed, dirtyChanged);
  // The case page checks the controls before Complete, so an empty field is caught before the server rejects it.
  useEffect(() => { if (valueRef) valueRef.current = controls; }, [valueRef, controls]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function persist() {
    if (!controls.trim()) throw new Error('Record the required security controls.');
    await saveSecurityControls(record.id, controls); setSaved(controls);
  }
  const embedded = useStepSaver('security-controls', changed && !disabled, persist);
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await persist(); }
    catch (error) { setError(error instanceof Error ? error.message : 'The controls could not be saved.'); }
    finally { setBusy(false); }
  }
  return <form className="guided-context" onSubmit={event => void save(event)} aria-label="Security controls">
    <h3><Glyph name="lock" />Controls, monitoring & accountability</h3><p>Record the controls that make the proposed use acceptable: least-privilege access, data boundaries, human checks, logging and the accountable owner.</p>
    <fieldset disabled={disabled || busy}><label>Required security controls<textarea required rows={5} value={controls} onChange={event => { setControls(event.target.value); setError(''); }} /></label>{!disabled && !embedded && <button className="btn primary" type="submit"><Glyph name="security" />{busy ? 'Saving...' : 'Save security controls'}</button>}</fieldset>
    {error && <p className="guided-error" role="alert">{error}</p>}
  </form>;
}

export function DecisionContext({ record, index }: { record: UseCaseRecord; index: number }) {
  const state = current(); const snapshot = state.snapshots[record.id];
  const checks = connectorChecks(state.connectorPlans.filter(row => row.useCaseId === record.id), state.catalog, snapshot.cycle ?? '');
  if (index === 0) return <section className="guided-context"><h3><Glyph name="list" />Bring the recommendations together</h3><div className="guided-review-results">{(['platform', 'security', 'finance'] as const).map(domain => {
    const required = domain === 'platform' || (domain === 'security' ? snapshot.securityRequired : snapshot.financeRequired);
    const review = state.reviews.find(row => row.useCaseId === record.id && row.cycle === snapshot.cycle && row.domain === domain);
    const outcome = domain === 'platform' ? snapshot.platformDecision : domain === 'finance' ? snapshot.financeDecision : snapshot.security === BASE + 5 ? 'accepted' : snapshot.security === BASE + 6 ? 'conditional' : snapshot.security === BASE + 7 ? 'declined' : null;
    return <article key={domain}><h4>{domainNames[domain]}</h4><p>{required ? reviewStateLabels[domain === 'platform' ? snapshot.platform : domain === 'finance' ? snapshot.finance : snapshot.securityChecklist] : 'Not required'}</p>{required && outcome && <strong>{decisionLabels[outcome]}</strong>}{review?.appliedConditions && <p>Public conditions: {review.appliedConditions}</p>}</article>;
  })}</div><Info label="Required team conditions" value={state.publicConditions[record.id] || 'No public conditions recorded.'} /><p className="guided-hint">This shows shared outcomes and public conditions, not private specialist notes. A disabled stage is not an approval.</p></section>;
  if (index === 1) return <section className="guided-context"><h3><Glyph name="alert" />Conditions & blockers</h3>{checks.blocked.map(row => <p className="guided-error" key={row.plan.id}>{row.connector.name}: always blocked. Remove or replace it in a new Solutioning assessment.</p>)}{checks.declined.map(row => <p className="guided-error" key={row.plan.id}>{row.connector.name}: declined for this case.</p>)}{checks.pending.map(row => <p className="guided-notice" key={row.plan.id}>{row.connector.name}: case review is still pending.</p>)}{checks.conditional.map(row => <p key={row.plan.id}><strong>{row.connector.name}</strong>: {row.decision?.conditions}</p>)}{!checks.blocked.length && !checks.pending.length && !checks.declined.length && !checks.conditional.length && <p>No unresolved connector blockers or conditions.</p>}<p>Carry applicable Finance and Security conditions forward. A declined recommendation cannot be overridden by final approval.</p></section>;
  return <section className="guided-context"><h3><Glyph name={index === 2 ? 'check' : 'mail'} />{index === 2 ? 'Solutioning owns the final outcome' : 'A response the requester can understand'}</h3><p>{index === 2 ? 'Choose Approved, Approved with conditions, or Declined below. Requesting information pauses the assessment; it is not a final outcome.' : 'Explain the outcome and the next steps. Do not copy internal costing or review notes. Delivery follows the organization email settings and designated-recipient safeguard.'}</p></section>;
}

export function GuidedReviewCase({ record, domain, access, config, refreshed, dirtyChanged, back, backLabel, openDomain }: { record: UseCaseRecord; domain: ReviewDomain; access: DomainAccess; config: AppConfig; refreshed: () => Promise<void>; dirtyChanged: (value: boolean) => void; back: () => void; backLabel: string; openDomain: (domain: ReviewDomain, id: string) => void }) {
  useSyncExternalStore(subscribe, revision);
  const state = current(); const snapshot = state.snapshots[record.id];
  // Cycles started under the previous protocol keep their original screens until they are reassessed.
  if (snapshot?.cycle && snapshot.journeyVersion === 2) return <Suspense fallback={<section className="panel" role="status">Loading the preserved assessment...</section>}><div className="guided-workspace">
    <section className="guided-context"><button className="btn" onClick={back}><Glyph name="back" />{backLabel}</button><h2>{record.title}</h2><p className="guided-notice">This assessment began under the previous review protocol. Its checklist, evidence and decisions are preserved. Continue the existing cycle below, or ask Solutioning to use Reassess for a new guided connector review. No recorded progress has been replaced.</p></section>
    {domain === 'finance' ? <LegacyValueWorkspace records={state.records} access={access} initialId={record.id} refreshed={refreshed} dirtyChanged={dirtyChanged} openSecurity={id => openDomain('security', id)} openPlatform={id => openDomain('platform', id)} /> : domain === 'security' ? <LegacySecurityWorkspace records={state.records} access={access} initialId={record.id} dirtyChanged={dirtyChanged} openFinance={id => openDomain('finance', id)} openPlatform={id => openDomain('platform', id)} /> : <><LegacyAssessmentJourney useCaseId={record.id} access={access} reviewDomain="platform" dirtyChanged={dirtyChanged} openFinance={access.financeRead ? () => openDomain('finance', record.id) : undefined} openSecurity={access.securityRead ? () => openDomain('security', record.id) : undefined} /><Detail record={record} config={config} reviewerEmail="" canReview={false} back={back} saved={refreshed} dirtyChanged={dirtyChanged} /></>}
  </div></Suspense>;
  return <CaseWorkspace key={record.id} record={record} access={access} refreshed={refreshed} dirtyChanged={dirtyChanged} back={back} backLabel={backLabel} requested={domain === 'platform' ? null : domain} />;
}

export function ReviewWorkspace({ records, selectedId, domain, access, config, refreshed, dirtyChanged, openCase, back, backLabel, openDomain }: { records: UseCaseRecord[]; selectedId: string | null; domain: 'finance' | 'security'; access: DomainAccess; config: AppConfig; refreshed: () => Promise<void>; dirtyChanged: (value: boolean) => void; openCase: (id: string) => void; back: () => void; backLabel: string; openDomain: (domain: ReviewDomain, id: string) => void }) {
  useSyncExternalStore(subscribe, revision);
  const [search, setSearch] = useState(''); const [filter, setFilter] = useState<ReviewQueueView>('all');
  const [tool, setTool] = useState<FilterValue>('all'); const [credit, setCredit] = useState<FilterValue>('all');
  const [page, setPage] = useState(1);
  const state = current(); const selected = records.find(row => row.id === selectedId);
  if (selected) return <GuidedReviewCase key={selected.id} record={selected} domain={domain} access={access} config={config} refreshed={refreshed} dirtyChanged={dirtyChanged} back={back} backLabel={backLabel} openDomain={openDomain} />;
  if (selectedId) return <p className="guided-error" role="alert">This case is outside the current workspace. Return to the review queue.</p>;
  const rows = records.map(record => ({ record, summary: reviewQueueSummary(state.snapshots[record.id], domain) })).sort((a, b) => newestCaseFirst(a.record, b.record));
  const query = search.trim().toLowerCase();
  const filtered = rows.filter(({ record, summary }) => inReviewQueue(summary, filter) && (!query || [record.title, record.number ?? '', record.submitterEmail, record.problemStatement ?? ''].join(' ').toLowerCase().includes(query)) && (tool === 'all' || record.recommendedTool === tool) && (credit === 'all' || record.creditBand === credit));
  const pages = Math.max(1, Math.ceil(filtered.length / 10)); const currentPage = Math.min(page, pages);
  const colors: Record<ReviewTone, string> = { neutral: 'var(--cp-text-soft)', ready: 'var(--cp-link)', progress: 'var(--cp-warning)', warning: 'var(--cp-connector-unapproved)', approved: 'var(--cp-success)', declined: 'var(--cp-danger)' };
  const active = query || filter !== 'all' || tool !== 'all' || credit !== 'all';
  function clear() { setSearch(''); setFilter('all'); setTool('all'); setCredit('all'); setPage(1); }
  return <div className="guided-workspace review-queue"><header className="guided-page-head"><div><p className="eyebrow">{domain.toUpperCase()} TEAM / REVIEW QUEUE</p><h2><Glyph name={domain === 'finance' ? 'value' : 'security'} />{domain === 'finance' ? 'Finance reviews' : 'Security reviews'}</h2><p>Review states, recommended tools and credit bands use the same visual language as Use cases. Open a case to work its guided checklist.</p></div></header>
    {!state.configuration[domain] && <p className="guided-notice">{domainNames[domain]} is Off for new assessments. {domain === 'security' ? 'Solutioning handles any required connector reviews.' : 'Finance stages are not treated as approvals when disabled.'} Existing cycles retain their captured process settings.</p>}
    <div className="workspace-tabs" role="group" aria-label={`${domainNames[domain]} queue views`}>{reviewQueueViews.map(view => <button key={view.id} type="button" aria-pressed={filter === view.id} onClick={() => { setFilter(view.id); setPage(1); }}><Glyph name={view.icon} />{view.label}<span className="tab-count">{rows.filter(row => inReviewQueue(row.summary, view.id)).length}</span></button>)}</div>
    <div className="filters"><label><span>Search</span><input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Title, ID, submitter or keyword" /></label><Filter label="Tool" value={tool} options={TOOL_OPTIONS} labels={TOOL_LABELS} change={value => { setTool(value); setPage(1); }} /><Filter label="Credit" value={credit} options={CREDIT_OPTIONS} labels={CREDIT_LABELS} change={value => { setCredit(value); setPage(1); }} /></div>
    <div className="listToolbar"><span className="muted">Showing <b>{filtered.length}</b> of {records.length} {domain} reviews</span>{active && <button className="btn" type="button" onClick={clear}>Clear filters</button>}</div>
    {filtered.length ? <UseCaseList records={filtered.slice((currentPage - 1) * 10, currentPage * 10).map(row => row.record)} open={record => openCase(record.id)} review={{ title: domainNames[domain], summary: record => { const summary = reviewQueueSummary(state.snapshots[record.id], domain); return { label: summary.label, color: colors[summary.tone], icon: summary.icon, completedSteps: summary.completedSteps, inactiveLabel: summary.label }; } }} /> : <Empty title="No matching reviews" hint="Try another queue or clear the search and filters." />}
    <div className="listToolbar"><span className="muted">Page {currentPage} of {pages}</span><div className="page-buttons"><button className="btn" type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><Glyph name="back" />Previous</button><button className="btn" type="button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next<Glyph name="back" style={{ transform: 'rotate(180deg)' }} /></button></div></div>
    <p className="guided-hint"><Glyph name="help" />These badges show this team&apos;s assessment, not the delivery lifecycle. “Not required” is not an approval; a completed review shows its recorded outcome.</p>
  </div>;
}
