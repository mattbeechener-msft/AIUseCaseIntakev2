import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { DomainAccess } from './access';
import { BASE, JOURNEY_VERSION, checklistCount, decisionLabels, finalDecisionBlockers, finalDecisionLabels, reviewForDisplay, reviewsResolved, reviewDecisions, reviewStateLabels, stageChecklists, updateChecklist, type AssessmentDomain, type AssessmentSnapshot, type Checklist, type DomainReview, type ReviewState } from './assessmentModel';
import { loadAssessment, loadDomainReviews, loadProductConfiguration, requestAssessment, saveDomainReview, type ProductConfiguration } from './productData';
import { reviewStatuses } from './security';
import { Glyph, type GlyphName } from './Icons';
import { canApplyJourneyRead, canSynchronizeJourney, isHistoricalJourney, isPreparingJourney, JOURNEY_SETUP_SYNC_MS, JOURNEY_SETUP_WINDOW_MS, JOURNEY_SYNC_MS, type JourneyActivity } from './journeySync';

const stages: Record<AssessmentDomain, { title: string; owner: string; icon: GlyphName; purpose: string }> = {
  platform: { title: 'Solutioning review', owner: 'Solutioning team', icon: 'platform', purpose: 'Confirm the idea is clearly scoped, technically appropriate and ready for the required specialist reviews.' },
  security: { title: 'Security review', owner: 'Security team', icon: 'security', purpose: 'Check information handling, access, connectors and controls, then record the security outcome.' },
  finance: { title: 'Finance review', owner: 'Finance team', icon: 'value', purpose: 'Validate the investment and value assumptions, then record the finance recommendation.' },
  decision: { title: 'Decision', owner: 'Solutioning team', icon: 'check', purpose: 'Bring the required reviews together, record the final outcome and explain the next steps to the requester.' },
};
const stepIcons: Record<AssessmentDomain, readonly GlyphName[]> = {
  platform: ['people', 'connector', 'platform', 'clock'],
  security: ['lock', 'connector', 'security', 'check'],
  finance: ['clock', 'cash', 'cost', 'value'],
  decision: ['list', 'alert', 'check', 'mail'],
};
const securityTerminal = (value: number | null) => [BASE, BASE + 5, BASE + 6, BASE + 7, BASE + 8].includes(value ?? -1);
type ReviewWorkspace = 'platform' | 'finance' | 'security';

export interface GuidedJourneyContent {
  summary: ReactNode;
  step: (domain: AssessmentDomain, index: number) => ReactNode;
  labels: Record<AssessmentDomain, readonly string[]>;
  dirty: boolean;
  discard: () => void;
  revision: number;
}

export function AssessmentJourney({ useCaseId, access, openFinance, openSecurity, openPlatform, reviewDomain, dirtyChanged, guided }: { useCaseId: string; access: DomainAccess; openFinance?: () => void; openSecurity?: () => void; openPlatform?: () => void; reviewDomain?: ReviewWorkspace; dirtyChanged?: (value: boolean) => void; guided?: GuidedJourneyContent }) {
  const [snapshot, setSnapshot] = useState<AssessmentSnapshot | null>(null);
  const [configuration, setConfiguration] = useState<ProductConfiguration | null>(null);
  const [reviews, setReviews] = useState<DomainReview[]>([]);
  const [selected, setSelected] = useState<AssessmentDomain>(reviewDomain ?? 'platform');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [guidedTab, setGuidedTab] = useState(0);
  const cycle = useRef<string | null>(null);
  const currentSnapshot = useRef<AssessmentSnapshot | null>(null);
  const activity = useRef<JourneyActivity>({ readVersion: 0, editVersion: 0, dirty: false, saving: false });
  const lastData = useRef('');
  const canReadReviews = (reviewDomain === 'platform' && access.platformEdit) || (reviewDomain === 'finance' && access.financeEdit) || (reviewDomain === 'security' && access.securityEdit);
  const reload = useCallback(async (active: () => boolean = () => true) => {
    if (activity.current.dirty || activity.current.saving || guided?.dirty) return;
    const read = { readVersion: ++activity.current.readVersion, editVersion: activity.current.editVersion };
    setSyncing(true);
    try {
      const [next, config] = await Promise.all([loadAssessment(useCaseId), loadProductConfiguration()]);
      const rows = next.cycle && next.journeyVersion === JOURNEY_VERSION && canReadReviews ? await loadDomainReviews(useCaseId, next.cycle) : [];
      if (!active() || !canApplyJourneyRead(read, activity.current)) return;
      setError('');
      const data = JSON.stringify({ next, config, rows });
      currentSnapshot.current = next;
      if (data === lastData.current) return;
      lastData.current = data;
      if (cycle.current !== next.cycle) {
        setRequested(false);
        setSelected(reviewDomain === 'platform' && next.platform === 'completed' ? 'decision' : reviewDomain ?? 'platform');
      }
      cycle.current = next.cycle;
      setSnapshot(next); setConfiguration(config); setReviews(rows); setRevision(value => value + 1);
    } catch (error) { if (active() && read.readVersion === activity.current.readVersion) setError(error instanceof Error ? error.message : 'Automatic updates could not be loaded. Your unsaved entries are retained.'); }
    finally { if (active() && read.readVersion === activity.current.readVersion) setSyncing(false); }
  }, [useCaseId, canReadReviews, reviewDomain, guided?.dirty]);
  const sourceRevision = guided?.revision;
  useEffect(() => {
    const currentActivity = activity.current;
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const active = () => !stopped;
    async function synchronize() {
      if (stopped || running) return;
      running = true;
      try { if (canSynchronizeJourney(currentSnapshot.current, document.visibilityState)) await reload(active); }
      finally { running = false; }
      if (stopped) return;
      const preparing = currentSnapshot.current && isPreparingJourney(currentSnapshot.current) && !currentSnapshot.current.error;
      timer = setTimeout(() => void synchronize(), preparing && Date.now() - started < JOURNEY_SETUP_WINDOW_MS ? JOURNEY_SETUP_SYNC_MS : JOURNEY_SYNC_MS);
    }
    function resumed() {
      if (document.visibilityState === 'visible') { clearTimeout(timer); void synchronize(); }
    }
    void synchronize();
    document.addEventListener('visibilitychange', resumed);
    window.addEventListener('online', resumed);
    return () => { stopped = true; clearTimeout(timer); currentActivity.readVersion++; document.removeEventListener('visibilitychange', resumed); window.removeEventListener('online', resumed); };
  }, [reload, sourceRevision]);
  function edited(value: boolean) { activity.current.dirty = value; activity.current.editVersion++; setDirty(value); dirtyChanged?.(value); }
  function choose(stage: AssessmentDomain) {
    if (stage === selected) return;
    if (guided && (stage === 'finance' ? reviewDomain !== 'finance' && openFinance : stage === 'security' ? reviewDomain !== 'security' && openSecurity : reviewDomain !== 'platform' && openPlatform)) {
      const open = stage === 'finance' ? openFinance : stage === 'security' ? openSecurity : openPlatform;
      open?.(); return;
    }
    if ((dirty || guided?.dirty) && !window.confirm('Discard unsaved entries before changing stage?')) return;
    guided?.discard(); edited(false); setSelected(stage); setGuidedTab(0); setMessage('');
  }
  async function reassess() {
    if (dirty && !window.confirm('Discard unsaved entries and reassess this use case?')) return;
    if (!window.confirm('Reassess this use case? Previous reviews and the final decision remain in history. Current organization review settings will apply to the new assessment.')) return;
    setBusy(true); setError('');
    try { await requestAssessment(useCaseId); edited(false); setRequested(true); setMessage('Reassessment requested. The journey will update automatically.'); await reload(); }
    catch (error) { setError(error instanceof Error ? error.message : 'The reassessment request could not be confirmed.'); }
    finally { setBusy(false); }
  }
  async function applied(review: DomainReview, inputRevision: string) {
    activity.current.saving = true;
    activity.current.readVersion++;
    setSyncing(false);
    try {
    for (let attempt = 0; attempt < (guided ? 30 : 8); attempt++) {
      const [next, rows] = await Promise.all([loadAssessment(useCaseId), loadDomainReviews(useCaseId, review.cycle)]);
      const row = rows.find(row => row.id === review.id);
      if (!row) throw new Error('This review is no longer in your current team access. Reopen the record or contact the solutioning team.');
      if (row.appliedRevision === inputRevision && next.counts[review.domain] === checklistCount(row.appliedChecklist) && (review.state !== 'completed' || (review.domain === 'decision' ? next.decision === 'completed' : review.domain === 'platform' ? next.platform === 'completed' : review.domain === 'finance' ? next.finance === 'completed' : next.securityChecklist === 'completed'))) {
        setSnapshot(next); setReviews(rows); setRevision(value => value + 1); edited(false);
        currentSnapshot.current = next;
        lastData.current = JSON.stringify({ next, config: configuration, rows });
        setMessage(review.domain === 'decision' && review.state === 'completed' ? 'Final decision recorded. Email delivery follows the organization notification settings.' : review.state === 'completed' ? 'Stage checklist and review recorded.' : review.state === 'needs-information' ? 'The stage is waiting for more information. No final-decision email has been triggered.' : 'Checklist progress saved.');
        if (review.domain === 'platform' && review.state === 'completed' && reviewsResolved(next)) setSelected('decision');
        return;
      }
      if (row.processedRevision === inputRevision && (row.processing.startsWith('Not applied.') || row.processing.startsWith('Domain processing failed.'))) throw new Error(row.processing);
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    throw new Error('Your update is stored but processing is not yet confirmed. The journey will keep checking automatically; do not submit it again while it is pending.');
    } finally { activity.current.saving = false; }
  }
  if (!snapshot) return <section className="panel assessment-journey"><h3 className="section-title"><Glyph name="list" />Assessment journey</h3><p role={error ? 'alert' : 'status'}>{error || 'Loading assessment stages...'}</p></section>;
  const legacy = isHistoricalJourney(snapshot);
  const included = (stage: AssessmentDomain) => stage === 'platform' || stage === 'decision' || (snapshot.cycle ? stage === 'security' ? snapshot.securityRequired : snapshot.financeRequired : configuration?.[stage] === true);
  const state = (stage: AssessmentDomain): ReviewState => {
    if (!snapshot.cycle) return stage === 'platform' && !legacy ? 'ready' : 'not-started';
    if (!included(stage) || ((stage === 'security' || stage === 'finance') && snapshot.platformDecision === 'declined')) return 'not-pursued';
    if (stage === 'platform') return snapshot.platform;
    if (stage === 'decision') return snapshot.decision;
    if (snapshot.platform !== 'completed') return 'not-started';
    if (stage === 'finance') return snapshot.finance;
    return snapshot.securityChecklist === 'completed' ? securityTerminal(snapshot.security) ? 'completed' : 'in-progress' : snapshot.securityChecklist;
  };
  function status(stage: AssessmentDomain) {
    if (!included(stage)) return 'Not required';
    if (legacy) return 'Earlier assessment';
    if (!snapshot?.cycle) return stage === 'platform' ? 'Solutioning review' : 'Waiting';
    if ((stage === 'security' || stage === 'finance') && snapshot.platformDecision === 'declined') return 'Not pursued';
    const value = state(stage);
    if (stage === 'decision' && value === 'completed' && snapshot.finalDecision) return finalDecisionLabels[snapshot.finalDecision];
    if (stage === 'security' && value === 'completed') return reviewStatuses[snapshot.security ?? -1] ?? 'Completed';
    if ((stage === 'security' || stage === 'finance') && snapshot.platform !== 'completed') return 'Waiting for platform';
    if (stage === 'decision' && value === 'not-started') return 'Waiting for reviews';
    return reviewStateLabels[value];
  }
  function stageButton(stage: AssessmentDomain) {
    const current = state(stage);
    const declined = stage === 'platform' ? snapshot?.platformDecision === 'declined' : stage === 'finance' ? snapshot?.financeDecision === 'declined' : stage === 'decision' ? snapshot?.finalDecision === 'declined' : snapshot?.security === BASE + 7;
    const conditional = stage === 'platform' ? snapshot?.platformDecision === 'conditional' : stage === 'finance' ? snapshot?.financeDecision === 'conditional' : stage === 'decision' ? snapshot?.finalDecision === 'conditional' : snapshot?.security === BASE + 6;
    return <div role="listitem" className={`journey-step ${selected === stage ? 'is-selected' : ''} ${current === 'completed' && declined ? 'is-declined' : current === 'completed' && conditional ? 'is-conditional' : ''} ${!included(stage) || current === 'not-pursued' ? 'is-skipped' : current === 'completed' ? 'is-complete' : current === 'needs-information' || current === 'needs-reassessment' ? 'needs-attention' : ''}`}>
      <button type="button" aria-pressed={selected === stage} aria-controls="journey-stage-detail" onClick={() => choose(stage)}>
        <span className="journey-step-icon"><Glyph name={current === 'completed' ? declined ? 'decline' : 'check' : stages[stage].icon} /></span>
        <span className="journey-step-copy"><strong>{stages[stage].title}</strong><small>{status(stage)}</small>{included(stage) && !legacy && <span>{snapshot?.counts[stage] ?? 0}/4 steps</span>}</span>
      </button>
    </div>;
  }
  const selectedReview = reviews.find(review => review.domain === selected);
  const canEdit = selected === 'platform' || selected === 'decision' ? reviewDomain === 'platform' && access.platformEdit : selected === 'finance' ? reviewDomain === 'finance' && access.financeEdit : reviewDomain === 'security' && access.securityEdit;
  const platformAccepted = snapshot.platform === 'completed' && (snapshot.platformDecision === 'accepted' || snapshot.platformDecision === 'conditional');
  const ready = selected === 'platform' || (selected === 'decision' ? reviewsResolved(snapshot) : platformAccepted && included(selected));
  const locked = Boolean(snapshot.decisionOn);
  const openWorkspace = selected === 'platform' || selected === 'decision' ? access.platformRead ? openPlatform : undefined : selected === 'finance' ? access.financeRead ? openFinance : undefined : access.securityRead ? openSecurity : undefined;
  function tabChanged(next: number) {
    if (guided?.dirty && !window.confirm('Discard unsaved changes in this step? Save its information before marking the step complete.')) return false;
    guided?.discard(); setGuidedTab(next); return true;
  }
  return <section className={`panel assessment-journey ${guided ? 'guided-journey' : ''} ${guided && guidedTab > 0 ? 'has-guided-step' : ''}`} aria-label="Assessment journey">
    <header className="journey-header"><div><p className="eyebrow">USE-CASE REVIEW PROCESS</p><h3 className="section-title"><Glyph name="list" />Assessment journey</h3><p>From the initial review to the solutioning team's final decision.</p></div><span className="journey-processing" role="status"><Glyph name={syncing ? 'progress' : 'check'} />{dirty ? 'Updates paused while you edit' : syncing ? 'Updating...' : 'Updates automatically'}</span></header>
    {error && <p className="v2-negative" role="alert">{error}</p>}{message && <p className="journey-message" role="status">{message}</p>}
    <div className="assessment-stages journey-flow" role="list" aria-label="Review stages">
      {stageButton('platform')}<div className="journey-parallel"><span>Specialist reviews <small>work in parallel when required</small></span><div>{stageButton('security')}{stageButton('finance')}</div></div>{stageButton('decision')}
    </div>
    {legacy ? <p className="v2-notice">This historical record uses the earlier review process. Its decisions are retained. Use Reassess only if the solutioning team needs a new review.</p> : <>{isPreparingJourney(snapshot) && <p className="journey-empty"><Glyph name="progress" /><span>Solutioning review begins automatically. The review steps are being prepared and will appear here without any action from you.</span></p>}<section id="journey-stage-detail" className="journey-stage-detail" aria-label={`${stages[selected].title} checklist`}>
      <div className="panelHead"><div><p className="eyebrow">{stages[selected].owner}</p><h4 className="section-title"><Glyph name={stages[selected].icon} />{stages[selected].title}</h4><p className="muted">{stages[selected].purpose}</p></div><span className="journey-progress">{included(selected) ? `${snapshot.counts[selected]}/4 complete` : 'Not required'}</span></div>
      {guided && (!included(selected) || !canEdit || !selectedReview) ? <><p className="guided-hint">{!included(selected) ? 'This review is not required for this assessment. It is not recorded as an approval.' : 'Read-only view. Checklist progress is shared; private review notes remain in the owning team workspace.'}</p><GuidedTabs domain={selected} tab={guidedTab} changed={tabChanged} labels={guided.labels[selected]} /><div id={`guided-panel-${selected}`} role="tabpanel" aria-labelledby={`guided-tab-${selected}-${guidedTab}`}>{guidedTab === 0 ? guided.summary : guided.step(selected, guidedTab - 1)}</div></> : !included(selected) || state(selected) === 'not-pursued' ? <p className="muted">This review is not required for this assessment. It is not recorded as an approval.</p> : canEdit && selectedReview ? <StageForm key={`${selectedReview.id}-${revision}`} initial={selectedReview} snapshot={snapshot} ready={ready && !locked && (!guided || state(selected) !== 'completed')} configuration={configuration} saved={applied} edited={edited} guided={guided} tab={guidedTab} tabChanged={tabChanged} /> : <><ol className="journey-readonly-checklist">{stageChecklists[selected].map(item => <li key={item.title}><Glyph name={snapshot.counts[selected] === 4 ? 'check' : 'list'} /><div><strong>{item.title}</strong><p>{item.description}</p></div></li>)}</ol><p className="muted">The {stages[selected].owner.toLowerCase()} owns this checklist. Progress is shown above; private review notes are only available in the authorized team workspace.</p>{openWorkspace && <button className="btn" onClick={openWorkspace}><Glyph name={stages[selected].icon} />Open {selected === 'decision' || selected === 'platform' ? 'Solutioning' : selected} workspace</button>}</>}
    </section></>}
    {snapshot.finalDecision && snapshot.decisionOn && <section className={`journey-outcome ${snapshot.decision === 'needs-reassessment' || snapshot.finalDecision === 'conditional' ? 'needs-attention' : snapshot.finalDecision === 'declined' ? 'is-declined' : ''}`}><h4><Glyph name={snapshot.finalDecision === 'declined' ? 'decline' : 'check'} />{snapshot.decision === 'needs-reassessment' ? 'Previous decision - reassessment required' : 'Final decision'}: {finalDecisionLabels[snapshot.finalDecision]}</h4><p>{snapshot.decisionSummary}</p><small>Recorded {new Date(snapshot.decisionOn).toLocaleString()}{snapshot.decisionBy ? ` by ${snapshot.decisionBy}` : ''}</small></section>}
    {snapshot.error && <p role="alert" className="v2-negative">{snapshot.error}</p>}
    <footer className="journey-footer"><p>New use cases begin in Solutioning review automatically. Checklists track each team's work; delivery status is managed separately.</p>{reviewDomain === 'platform' && access.platformEdit && (snapshot.cycle || legacy || snapshot.error) && <details className="journey-more-actions"><summary>More actions</summary><button className="btn" type="button" disabled={busy || requested || !configuration} onClick={() => void reassess()}><Glyph name="progress" />{requested ? 'Preparing reassessment...' : 'Reassess use case'}</button></details>}</footer>
  </section>;
}

function GuidedTabs({ domain, tab, changed, labels, checklist }: { domain: AssessmentDomain; tab: number; changed: (value: number) => boolean; labels: readonly string[]; checklist?: Checklist }) {
  return <div className="guided-tabs" role="tablist" aria-label={`${stages[domain].title} steps`}>{['Summary', ...labels].map((label, index) => <button type="button" key={label} role="tab" id={`guided-tab-${domain}-${index}`} aria-selected={tab === index} aria-controls={`guided-panel-${domain}`} tabIndex={tab === index ? 0 : -1} onClick={() => changed(index)} onKeyDown={event => {
    const next = event.key === 'ArrowRight' ? (index + 1) % 5 : event.key === 'ArrowLeft' ? (index + 4) % 5 : event.key === 'Home' ? 0 : event.key === 'End' ? 4 : null;
    if (next !== null) { event.preventDefault(); if (changed(next)) document.getElementById(`guided-tab-${domain}-${next}`)?.focus(); }
  }}><Glyph name={index === 0 ? 'overview' : stepIcons[domain][index - 1]} /><span>{index ? `${index}. ${label}` : label}</span>{index > 0 && checklist?.[index - 1] && <span className="guided-tab-complete"><Glyph name="check" /><span className="sr-only">Complete</span></span>}</button>)}</div>;
}

function StageForm({ initial, snapshot, ready, configuration, saved, edited, guided, tab = 0, tabChanged = () => true }: { initial: DomainReview; snapshot: AssessmentSnapshot; ready: boolean; configuration: ProductConfiguration | null; saved: (review: DomainReview, revision: string) => Promise<void>; edited: (value: boolean) => void; guided?: GuidedJourneyContent; tab?: number; tabChanged?: (value: number) => boolean }) {
  const [draft, setDraft] = useState(() => reviewForDisplay(initial, snapshot));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function change<K extends keyof DomainReview>(key: K, value: DomainReview[K]) { setDraft(previous => ({ ...previous, [key]: value })); edited(true); }
  async function submit(event: FormEvent, state: ReviewState, checklist?: Checklist) {
    event.preventDefault(); setBusy(true); setError('');
    const next = { ...draft, state, checklist: checklist ?? draft.checklist };
    try {
      if (!ready) throw new Error('This stage is waiting for its prerequisites, is complete, or a final decision has already been recorded.');
      if (guided?.dirty) throw new Error('Save the information in this step before marking its review complete.');
      if (next.domain === 'decision' && state === 'completed') {
        const blockers = finalDecisionBlockers(snapshot, next.decision);
        if (blockers.length) throw new Error(blockers.join(' '));
        if (!window.confirm('Record this final decision? The organization email settings determine whether the requester or a designated recipient is notified. A recorded decision can only be changed in a new assessment.')) return false;
      }
      const revision = await saveDomainReview(next);
      edited(false);
      await saved(next, revision);
      return true;
    } catch (error) { setError(error instanceof Error ? error.message : 'The stage update could not be confirmed. Automatic updates will keep checking its recorded status.'); return false; }
    finally { setBusy(false); }
  }
  const final = draft.domain === 'decision';
  const security = draft.domain === 'security';
  const outcomeVisible = !guided || (final ? tab === 3 : tab === 4);
  const notesVisible = !guided || tab === 4;
  async function next(event: FormEvent) {
    if (await submit(event, 'in-progress', updateChecklist(draft.checklist, tab - 1, true))) tabChanged(Math.min(4, tab + 1));
  }
  return <>
    {guided && <>
      <GuidedTabs domain={draft.domain} tab={tab} changed={tabChanged} labels={guided.labels[draft.domain]} checklist={draft.checklist} />
      <div className="guided-step-panel" id={`guided-panel-${draft.domain}`} role="tabpanel" aria-labelledby={`guided-tab-${draft.domain}-${tab}`}>
        {tab === 0 ? guided.summary : <><div className="guided-step-intro"><p className="eyebrow">STEP {tab} OF 4</p><h3><Glyph name={stepIcons[draft.domain][tab - 1]} />{stageChecklists[draft.domain][tab - 1].title}</h3><p>{stageChecklists[draft.domain][tab - 1].description}</p></div>{guided.step(draft.domain, tab - 1)}</>}
      </div>
    </>}
    {guided && tab === 0 ? <div className="guided-step-footer"><p>Full case context is collected here. Use the guided steps to review the relevant information and record progress.</p><button className="btn primary" type="button" onClick={() => tabChanged(1)}>Go to first review step</button></div> : <form onSubmit={event => void submit(event, 'completed', guided ? updateChecklist(draft.checklist, 3, true) : undefined)} className={`journey-stage-form ${guided && !notesVisible && !outcomeVisible ? 'is-checkpoint-step' : ''}`}>
    {!ready && <p className="v2-notice">{snapshot.decisionOn ? 'The final decision is recorded. Reassess before changing this review.' : initial.state === 'completed' ? 'This review is complete. Its evidence and recorded outcome are retained.' : final ? 'Complete the required reviews before recording the final decision.' : 'Solutioning review must be complete before this team can work its checklist.'}</p>}
    {guided?.dirty && <p className="guided-notice">Save or discard the information you are editing in this step before recording checklist progress.</p>}
    <fieldset className="domain-fieldset" disabled={!ready || busy}>
      <div className="journey-checklist">{stageChecklists[draft.domain].map((item, index) => (!guided || index === tab - 1) && <label key={item.title} className={draft.checklist[index] ? 'is-checked' : ''}><input type="checkbox" disabled={guided?.dirty} checked={draft.checklist[index]} onChange={event => change('checklist', updateChecklist(draft.checklist, index, event.target.checked))} /><span><strong>{guided ? 'I have reviewed this step' : item.title}</strong><small>{guided ? item.title : item.description}</small></span><span className="journey-item-state">{draft.checklist[index] ? 'Done' : 'To do'}</span></label>)}</div>
      <div className="journey-review-fields">
        {outcomeVisible && (!security || guided) && <label className="v2-field"><span>{final ? 'Final decision' : security ? 'Security outcome' : 'Review recommendation'}</span><select value={draft.decision ?? ''} onChange={event => change('decision', reviewDecisions.find(value => value === event.target.value) ?? null)}><option value="">Choose an outcome</option>{reviewDecisions.filter(value => draft.domain === 'finance' || value !== 'not-applicable').map(value => <option key={value} value={value}>{final || security ? finalDecisionLabels[value] : decisionLabels[value]}</option>)}</select></label>}
        {notesVisible && <label className="v2-field"><span>{final ? 'Internal decision notes' : 'Review notes and evidence'}</span><textarea value={draft.notes} maxLength={4000} onChange={event => change('notes', event.target.value)} /><small>Required when completing this stage or requesting information. Not included in requester emails.</small></label>}
        {outcomeVisible && draft.decision === 'conditional' && <label className="v2-field"><span>Required conditions</span><textarea value={draft.conditions} maxLength={4000} onChange={event => change('conditions', event.target.value)} /></label>}
        {final && notesVisible && <label className="v2-field"><span>Requester-facing summary and next steps</span><textarea value={draft.requesterResponse} maxLength={2000} onChange={event => change('requesterResponse', event.target.value)} /><small>This is the response included in the decision email. Include any conditions the requester needs to know; do not copy confidential review notes.</small></label>}
      </div>
      {final && notesVisible && <p className="journey-delivery-hint"><Glyph name="mail" />{!configuration?.completionEmail ? 'Decision email is Off in Configuration. Recording the decision will not send an email.' : configuration.testOnly ? `Decision emails go to the designated recipient: ${configuration.testRecipient}. The requester will not receive this message.` : 'The requester will receive the final outcome and the solutioning team next steps.'}</p>}
      {security && !guided && <p className="muted">Completing this checklist does not grant security clearance. Record the security outcome using the human review action below.</p>}
      <div className="journey-actions"><button className="btn" type="button" disabled={guided?.dirty} onClick={event => void submit(event, 'in-progress')}><Glyph name="list" />Save progress</button>{notesVisible && <button className="btn" type="button" disabled={guided?.dirty} onClick={event => void submit(event, 'needs-information')}><Glyph name="outcome" />Request information</button>}{!guided || tab === 4 ? <button className="btn primary" disabled={busy || guided?.dirty}><Glyph name="check" />{busy ? 'Recording...' : final ? 'Record final decision' : security ? 'Complete security review' : `Complete ${draft.domain} review`}</button> : <button className="btn primary" type="button" disabled={busy || guided.dirty} onClick={event => void next(event)}><Glyph name="check" />Mark complete & next</button>}</div>
    </fieldset>
    {error && <p className="v2-negative" role="alert">{error}</p>}
    {initial.processing && <p className={initial.processing.startsWith('Not applied.') || initial.processing.startsWith('Domain processing failed.') ? 'v2-negative' : 'journey-processing'} role={initial.processing.startsWith('Not applied.') || initial.processing.startsWith('Domain processing failed.') ? 'alert' : 'status'}>{initial.processing}</p>}
    {initial.appliedNotes && notesVisible && <details className="journey-evidence"><summary>Recorded review notes</summary><p>{initial.appliedNotes}</p>{initial.appliedConditions && <p>Conditions: {initial.appliedConditions}</p>}{initial.reviewer && <small>{initial.reviewer}{initial.reviewedOn ? ` / ${new Date(initial.reviewedOn).toLocaleString()}` : ''}</small>}</details>}
  </form>}
  {guided && tab > 0 && <div className="guided-tab-navigation"><button className="btn" type="button" onClick={() => tabChanged(tab - 1)}><Glyph name="back" />{tab === 1 ? 'Summary' : 'Previous step'}</button><span>{checklistCount(draft.checklist)}/4 checklist items selected</span>{tab < 4 && <button className="btn" type="button" onClick={() => tabChanged(tab + 1)}>Next step</button>}</div>}
  </>;
}
