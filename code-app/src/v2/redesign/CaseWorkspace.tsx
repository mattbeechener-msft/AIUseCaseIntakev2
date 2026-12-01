// The redesigned case page: stage tracker, step rail with one Save, and Case / Value / Notes / Activity panes.
import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { connectorWork, connectorWorkNotice, connectorWorkVersion, subscribeConnectorWork, waitForConnectorWork } from '../connectorSync';
import { CREDIT_LABELS, STATUS_LABELS, TOOL_LABELS, URGENCY_LABELS, AUDIENCE_LABELS, CHANNEL_LABELS, DATA_SOURCE_LABELS, SENSITIVITY_LABELS, creditBandFor, labelFor, labelsFor, type UseCaseRecord } from '../../domain';
import type { DomainAccess } from '../access';
import { decisionLabels, decisionLocked, finalDecisionBlockers, finalDecisionLabels, rejectedRequest, reviewDecisions, reviewForDisplay, reviewProblems, updatePending, type AssessmentDomain, type AssessmentSnapshot, type DomainReview, type ReviewState } from '../assessmentModel';
import { CaseConnectors } from '../ConnectorWorkspace';
import { FinanceReviewStep } from '../FinanceReview';
import { PlatformInputs, ScoreInputs, SecurityControls } from '../GuidedReview';
import { connectorChecks } from '../connectorPolicy';
import { DELIVERY, setDeliveryStatus } from '../guidedData';
import { Glyph, type GlyphName } from '../Icons';
import { requestAssessment, type ProductConfiguration } from '../productData';
import { current, revision, subscribe } from '../workspaceStore';
import { Info, Tags } from '../../components/Shared';
import { CasePanes, type PaneId } from './CasePanes';
import { STAGES, STAGE_LABELS, STEP_TITLES, STEP_TODO, canReopen, canWork, defaultFocus, defaultView, deliveryOpen, handoffMessage, handoffStages, ownsStage, preparing, stageStatus, viewOptions, type CaseView } from './caseModel';
import { takeRequestedPane } from './deepLink';
import { firstOpenStep, setUiStep, uiStepsDone } from './stepGroups';
import { StepSaveContext } from './stepSave';
import { useCaseReview } from './useCaseReview';
import { describeSaveProblem, rejectedProblem, SaveBlocked, type SaveProblem } from './saveProblem';
import { SaveProblemDialog } from './SaveProblemDialog';
import './caseWorkspace.css';

const STAGE_ICONS: Record<AssessmentDomain, GlyphName> = { platform: 'platform', security: 'security', finance: 'value', decision: 'flag' };
const VIEW_LABELS: Record<CaseView, string> = { all: 'All teams', platform: 'Solutioning', security: 'Security', finance: 'Finance' };
const count = (value: number | null) => value === null ? 'Unknown' : new Intl.NumberFormat('en-US').format(value);
const monthLabel = (month: string) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00`));
type SaveKind = 'draft' | 'next' | 'complete' | 'info';
type Submit = (review: DomainReview, state: ReviewState, options?: { background?: boolean }) => Promise<string>;

/** The owning team reopens its own completed review (or Platform its recorded decision) to change it, with a reason. */
function ReopenPanel({ domain, review, decided, submit, notify }: { domain: AssessmentDomain; review: DomainReview; decided: boolean; submit: Submit; notify: (text: string) => void }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const decision = domain === 'decision';
  async function reopen() {
    setBusy(true); setError('');
    try { notify(await submit({ ...review, notes: reason.trim() }, 'needs-reassessment')); setOpen(false); setReason(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The review could not be reopened. Refresh and try again.'); }
    finally { setBusy(false); }
  }
  return <section className="cw-reopen" aria-label="Change this review">
    {!open ? <><p className="cw-muted">{decision ? 'Need to change the recorded decision or the message to the requester?' : 'Information changed? Reopen this review to update it.'} {decided ? 'The current decision stays in place until Solutioning re-records it.' : 'Only this review is confirmed again.'}</p>
      <button type="button" className="btn" onClick={() => setOpen(true)}><Glyph name="progress" />{decision ? 'Reopen the decision' : 'Reopen to update'}</button></>
      : <><label className="cw-field"><span>What changed, and why does this {decision ? 'decision' : 'review'} need updating?</span><textarea rows={3} maxLength={4000} value={reason} onChange={event => setReason(event.target.value)} /><small>Recorded in the case Activity and sent to the team. {decision ? 'The requester receives an Updated decision email when you re-record it.' : 'The final decision is re-recorded after this review is complete again.'}</small></label>
        <div className="cw-reopen__actions"><button type="button" className="btn primary" disabled={busy || !reason.trim()} onClick={() => void reopen()}><Glyph name="progress" />{busy ? 'Reopening…' : 'Reopen'}</button><button type="button" className="btn ghost" disabled={busy} onClick={() => { setOpen(false); setError(''); }}>Cancel</button></div></>}
    {error && <p className="guided-error" role="alert">{error}</p>}
  </section>;
}

/** Delivery after an approval: Platform moves the case to In build and Live (with its go-live month, for actuals). */
function DeliveryPanel({ record, snapshot, access, refreshed, notify }: { record: UseCaseRecord; snapshot: AssessmentSnapshot; access: DomainAccess; refreshed: () => Promise<void>; notify: (text: string) => void }) {
  const thisMonth = new Date().toISOString().slice(0, 7);
  // The case's own go-live month (Platform writes it) shows at once; the estimate copy arrives a moment later.
  const recorded = record.goLiveMonth ?? current().financial.find(row => row.id === record.id)?.goLiveMonth ?? null;
  const [month, setMonth] = useState(recorded ?? thisMonth);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const status = snapshot.lifecycleStatus;
  async function move(next: number) {
    setBusy(true); setError('');
    try {
      await setDeliveryStatus(record.id, next, next === DELIVERY.live ? month : null);
      await refreshed();
      notify(next === DELIVERY.live ? `Marked Live from ${monthLabel(month)}. Finance is reminded each month to record actuals.` : next === DELIVERY.inBuild ? 'Marked In build.' : 'Delivery status set back to Approved.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The delivery status could not be saved.'); }
    finally { setBusy(false); }
  }
  const label = status === DELIVERY.live ? `Live${recorded ? ` since ${monthLabel(recorded)}` : ''}` : status === DELIVERY.inBuild ? 'In build' : 'Approved – delivery not started';
  return <section className="cw-delivery" aria-label="Delivery">
    <div><h4 className="cw-section-title"><Glyph name="platform" />Delivery</h4><p><b>{label}</b></p></div>
    {access.platformEdit ? <div className="cw-delivery__actions">
      {status !== DELIVERY.inBuild && status !== DELIVERY.live && <button type="button" className="btn" disabled={busy} onClick={() => void move(DELIVERY.inBuild)}>Start build</button>}
      {status !== DELIVERY.live && <><label className="cw-field cw-field--inline"><span>Go-live month</span><input type="month" max={thisMonth} value={month} onChange={event => setMonth(event.target.value)} /></label><button type="button" className="btn primary" disabled={busy || !month} onClick={() => void move(DELIVERY.live)}><Glyph name="check" />Mark live</button></>}
      {status === DELIVERY.live && <button type="button" className="btn ghost" disabled={busy} onClick={() => void move(DELIVERY.inBuild)}>Back to In build</button>}
      {status === DELIVERY.inBuild && <button type="button" className="btn ghost" disabled={busy} onClick={() => void move(DELIVERY.approved)}>Not started</button>}
    </div> : <small className="cw-muted">The Solutioning team updates delivery.</small>}
    {error && <p className="guided-error" role="alert">{error}</p>}
  </section>;
}

function Tracker({ snapshot, view, focus, select, handingOff }: { snapshot: AssessmentSnapshot; view: CaseView; focus: AssessmentDomain; select: (domain: AssessmentDomain) => void; handingOff: AssessmentDomain[] }) {
  return <ol className="cw-tracker" aria-label="Review stages">{STAGES.map(domain => {
    // A completed review stays "In progress" on the case summary until the hand-off runs; say what is happening.
    const status = handingOff.includes(domain) ? { tone: 'in-progress' as const, label: 'Recorded · handing off' } : stageStatus(snapshot, domain); const total = STEP_TITLES[domain].length;
    const done = domain === 'decision' ? (snapshot.counts.decision === 4 ? 1 : 0) : Math.round((snapshot.counts[domain] / 4) * total);
    return <li key={domain} className={`cw-stage cw-stage--${status.tone} ${focus === domain ? 'is-focus' : ''}`}>
      <button type="button" aria-current={focus === domain ? 'step' : undefined} onClick={() => select(domain)}>
        <span className="cw-stage__icon"><Glyph name={status.tone === 'completed' ? 'check' : status.tone === 'declined' || status.tone === 'not-required' ? 'decline' : STAGE_ICONS[domain]} /></span>
        <span className="cw-stage__copy"><b>{STAGE_LABELS[domain]}{view !== 'all' && ownsStage(view, domain) && <em>Your team</em>}</b><small>{status.label}{(status.tone === 'in-progress' || status.tone === 'attention') && !handingOff.includes(domain) ? ` · ${done}/${total}` : ''}</small></span>
      </button></li>;
  })}</ol>;
}

function OtherTeam({ record, domain, snapshot }: { record: UseCaseRecord; domain: AssessmentDomain; snapshot: AssessmentSnapshot }) {
  const status = stageStatus(snapshot, domain); const state = current();
  const review = state.reviews.find(row => row.useCaseId === record.id && row.cycle === snapshot.cycle && row.domain === domain);
  return <div className="cw-stepbody cw-readonly"><header><p className="eyebrow">{STAGE_LABELS[domain]} team</p><h3>{STAGE_LABELS[domain]} review: {status.label}</h3></header>
    <p>{status.tone === 'completed' || status.tone === 'declined' ? 'The shared outcome and public conditions are shown here. Private working notes stay with the owning team.' : status.tone === 'not-required' ? 'This review is not required for this case. That is not an approval.' : `${snapshot.counts[domain]} of 4 checklist items complete.`}</p>
    {review?.appliedConditions && <p className="cw-callout"><b>Conditions:</b> {review.appliedConditions}</p>}
    {domain === 'decision' && <DecisionSummary record={record} snapshot={snapshot} />}
  </div>;
}

function OutcomeFields({ draft, change, configuration }: { draft: DomainReview; change: <K extends keyof DomainReview>(key: K, value: DomainReview[K]) => void; configuration: ProductConfiguration | null }) {
  const final = draft.domain === 'decision'; const security = draft.domain === 'security';
  return <section className="cw-outcome" aria-label="Outcome">
    <h4><Glyph name="check" />{final ? 'Final decision' : security ? 'Security outcome' : `${STAGE_LABELS[draft.domain]} recommendation`}</h4>
    <div className="cw-seg" role="radiogroup" aria-label="Outcome">{reviewDecisions.filter(value => draft.domain === 'finance' || value !== 'not-applicable').map(value => <button key={value} type="button" role="radio" aria-checked={draft.decision === value} className={`cw-seg--${value}`} onClick={() => change('decision', value)}>{final || security ? finalDecisionLabels[value] : decisionLabels[value]}</button>)}</div>
    {draft.decision === 'conditional' && <label className="cw-field"><span>Required conditions</span><textarea rows={3} maxLength={4000} value={draft.conditions} onChange={event => change('conditions', event.target.value)} /><small>{final ? 'Starts from the conditions the teams set; edit as needed. One condition per line. Each condition is listed once in the requester email, and connector conditions are added automatically.' : 'Shared with the other teams. One condition per line.'}</small></label>}
    <label className="cw-field"><span>{final ? 'Internal decision notes' : 'Review notes and evidence'}</span><textarea rows={3} maxLength={4000} value={draft.notes} onChange={event => change('notes', event.target.value)} /><small>Required to complete the review. Private to your team; never emailed. To ask the requester something, use Needs information.</small></label>
    {final && <label className="cw-field"><span>Message to the requester – what happens next</span><textarea rows={3} maxLength={2000} placeholder="e.g. The solutioning team will contact you this week to plan a pilot with a small group." value={draft.requesterResponse} onChange={event => change('requesterResponse', event.target.value)} /><small>Shown in the decision email under "What happens next", after the decision itself – no need to repeat it. Give next steps and who will contact them; review conditions are added automatically. Do not copy internal notes.</small></label>}
    {final && <p className="cw-hint"><Glyph name="mail" />{!configuration?.completionEmail ? 'Decision email is Off in Configuration, so recording the decision sends no email.' : configuration.testOnly ? `Decision emails go to the designated test recipient (${configuration.testRecipient}), not the requester.` : 'The requester receives the outcome and next steps by email.'}</p>}
  </section>;
}

function DecisionSummary({ record, snapshot }: { record: UseCaseRecord; snapshot: AssessmentSnapshot }) {
  const state = current();
  let checks: ReturnType<typeof connectorChecks> | null = null;
  try { checks = connectorChecks(state.connectorPlans.filter(row => row.useCaseId === record.id), state.catalog, snapshot.cycle ?? ''); } catch { checks = null; }
  const conditions = (state.publicConditions[record.id] ?? '').trim();
  const issues = checks ? [
    ...checks.blocked.map(row => ({ tone: 'danger', icon: 'decline' as GlyphName, text: `${row.connector.name} is always blocked. Remove or replace it in a new Solutioning assessment.` })),
    ...checks.declined.map(row => ({ tone: 'danger', icon: 'decline' as GlyphName, text: `${row.connector.name} was declined for this case.` })),
    ...checks.pending.map(row => ({ tone: 'warn', icon: 'clock' as GlyphName, text: `${row.connector.name} is still waiting for a case decision.` })),
    ...checks.conditional.map(row => ({ tone: 'warn', icon: 'alert' as GlyphName, text: `${row.connector.name}: ${row.decision?.conditions}` })),
  ] : [];
  return <section className="cw-decision" aria-label="Review outcomes">
    <h4 className="cw-section-title"><Glyph name="list" />Review outcomes</h4>
    <ul className="cw-outcomes">{(['platform', 'security', 'finance'] as const).map(domain => {
      const status = stageStatus(snapshot, domain);
      const review = state.reviews.find(row => row.useCaseId === record.id && row.cycle === snapshot.cycle && row.domain === domain);
      return <li key={domain} className={`cw-outcomes__row cw-outcomes__row--${status.tone}`}>
        <span className="cw-stage__icon"><Glyph name={status.tone === 'completed' ? 'check' : status.tone === 'declined' || status.tone === 'not-required' ? 'decline' : STAGE_ICONS[domain]} /></span>
        <span className="cw-outcomes__name">{STAGE_LABELS[domain]} review</span>
        <span className={`cw-pill cw-pill--${status.tone}`}>{status.label}</span>
        {review?.appliedConditions && <small className="cw-outcomes__note">Conditions: {review.appliedConditions}</small>}
      </li>;
    })}</ul>
    <h4 className="cw-section-title"><Glyph name="alert" />Conditions & blockers</h4>
    {conditions && <p className="cw-callout"><b>Required team conditions:</b> {conditions}</p>}
    {issues.length ? <ul className="cw-issues">{issues.map(issue => <li key={issue.text} className={`cw-issue cw-issue--${issue.tone}`}><Glyph name={issue.icon} /><span>{issue.text}</span></li>)}</ul>
      : !conditions && <p className="cw-ok"><Glyph name="check" />No blockers or conditions to carry forward.</p>}
    <p className="cw-footnote">Shows shared outcomes and public conditions only, not private team notes. A review that is not required is not an approval, and a declined review cannot be approved over.</p>
  </section>;
}

/** Ask the requester from any step: the review pauses as Needs information and the question goes to the requester. */
function AskPanel({ initial, busy, configuration, send, cancel }: { initial: string; busy: boolean; configuration: ProductConfiguration | null; send: (question: string) => void; cancel: () => void }) {
  const [question, setQuestion] = useState(initial);
  const delivery = configuration?.testOnly ? `Emails go to the designated test recipient (${configuration.testRecipient}).` : 'The requester is emailed and the intake agent shows the question when they next ask.';
  return <section className="cw-reopen cw-ask" aria-label="Ask the requester">
    <label className="cw-field"><span>Question for the requester</span><textarea rows={3} maxLength={2000} autoFocus placeholder="e.g. Who is the accountable business owner, and how many people do this work today?" value={question} onChange={event => setQuestion(event.target.value)} /><small>This review pauses as Needs information and your step entries are saved first. {delivery} The question replaces your review notes until you resume.</small></label>
    <div className="cw-reopen__actions"><button type="button" className="btn primary" disabled={busy || !question.trim()} onClick={() => send(question.trim())}><Glyph name="send" />{busy ? 'Sending…' : 'Send question'}</button><button type="button" className="btn ghost" disabled={busy} onClick={cancel}>Cancel</button></div>
  </section>;
}

const sameReview = (a: DomainReview | null, b: DomainReview | null) => !a || !b || (a.decision === b.decision && a.notes === b.notes && a.conditions === b.conditions && a.requesterResponse === b.requesterResponse);

/** Problems the server would reject, found before saving so the reviewer gets a specific, actionable message. */
function stepBlockers(record: UseCaseRecord, snapshot: AssessmentSnapshot, domain: AssessmentDomain, step: number, kind: SaveKind, draft: DomainReview | null, controls: string | null): string[] {
  if (kind === 'draft' || kind === 'info') return [];
  const platformConnectors = domain === 'platform' && (kind === 'complete' || step === 1);
  const securityComplete = domain === 'security' && kind === 'complete';
  if (!platformConnectors && !securityComplete) return [];
  if (kind === 'complete' && draft?.decision === 'declined') return [];
  const state = current();
  let checks: ReturnType<typeof connectorChecks>;
  try { checks = connectorChecks(state.connectorPlans.filter(row => row.useCaseId === record.id), state.catalog, snapshot.cycle ?? ''); }
  catch (failure) { return [failure instanceof Error ? failure.message : 'The connector plan could not be checked.']; }
  const blocked = checks.blocked.map(row => `Remove ${row.connector.name} on Systems & connectors: it is always blocked and cannot be approved.`);
  const declined = checks.declined.map(row => `${row.connector.name} was declined for this case. Remove or replace it.`);
  const processing = checks.active.filter(row => row.plan.pending).map(row => row.plan.rejection ? `${row.connector.name}: its last change was not accepted (${row.plan.rejection}). Remove it from the case or add it again on Systems & connectors.` : `${row.connector.name}: the connector change is still being confirmed. Wait a few seconds and try again.`);
  const undecided = (who: string) => checks.pending.filter(row => !row.plan.pending).map(row => `Decide ${row.connector.name} for this case (${who}).`);
  if (domain === 'platform') {
    if (kind !== 'complete') return blocked;
    return [...blocked, ...processing, ...(snapshot.securityRequired ? [] : [...declined, ...undecided('Security is Off, so Solutioning decides on Systems & connectors')])];
  }
  return [
    ...(controls !== null && !controls.trim() ? ['Record the required security controls in Controls, monitoring & accountability.'] : []),
    ...blocked, ...declined, ...processing, ...undecided('Decide for this case on Data & connectors'),
    ...(checks.conditional.length && draft?.decision !== 'conditional' ? [`${checks.conditional.map(row => row.connector.name).join(', ')} ${checks.conditional.length === 1 ? 'was' : 'were'} approved with conditions, so choose Approved with conditions.`] : []),
  ];
}

function StageWork({ record, domain, review, snapshot, editable, recorded, configuration, access, refreshed, contentChanged, reviewChanged, submit, notify }: {
  record: UseCaseRecord; domain: AssessmentDomain; review: DomainReview | null; snapshot: AssessmentSnapshot; editable: boolean; recorded: boolean; configuration: ProductConfiguration | null; access: DomainAccess;
  refreshed: () => Promise<void>; contentChanged: (value: boolean) => void; reviewChanged: (value: boolean) => void; submit: Submit; notify: (text: string) => void;
}) {
  const stored = review ? reviewForDisplay(review, snapshot).checklist : [false, false, false, false];
  const [step, setStep] = useState(() => firstOpenStep(domain, stored));
  const [draft, setDraft] = useState<DomainReview | null>(() => review ? reviewForDisplay(review, snapshot) : null);
  const [saved, setSaved] = useState<DomainReview | null>(draft);
  const [dirtyContent, setDirtyContent] = useState(false); const [dirtyReview, setDirtyReview] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [busyKind, setBusyKind] = useState<SaveKind | null>(null);
  // A second click before the first save has re-rendered the page is ignored, so one click is one submission.
  const running = useRef(false);
  const [asking, setAsking] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const controls = useRef<string | null>(null);
  useSyncExternalStore(subscribeConnectorWork, connectorWorkVersion);
  const inFlight = connectorWork(record.id).length;
  // Adopt server-side changes (validation, hand-off, reassessment) without remounting, so a save in flight keeps its
  // progress and messages. Unsaved edits are never overwritten.
  const serverVersion = review ? `${review.appliedRevision}|${review.state}|${review.basisRevision ?? ''}` : '';
  const [syncedVersion, setSyncedVersion] = useState(serverVersion);
  if (syncedVersion !== serverVersion && !dirtyReview && !busy) {
    setSyncedVersion(serverVersion);
    const adopted = review ? reviewForDisplay(review, snapshot) : null;
    setDraft(adopted); setSaved(adopted);
  }
  const savers = useRef(new Map<string, () => Promise<void>>());
  const register = useCallback((key: string, save: (() => Promise<void>) | null) => { if (save) savers.current.set(key, save); else savers.current.delete(key); }, []);
  const steps = STEP_TITLES[domain]; const last = step === steps.length - 1;
  const done = uiStepsDone(domain, draft?.checklist ?? stored);
  // Any edit clears the previous error and any earlier "Not applied" message, which no longer describes the page.
  function content(value: boolean) { setDirtyContent(value); contentChanged(value); setError(''); setDismissed(review?.processedRevision ?? ''); }
  function change<K extends keyof DomainReview>(key: K, value: DomainReview[K]) {
    if (!draft) return;
    const next = { ...draft, [key]: value };
    // Approving with conditions starts from the conditions the teams already set, so the approver need not retype them.
    const teamConditions = (current().publicConditions[record.id] ?? '').trim();
    if (domain === 'decision' && key === 'decision' && value === 'conditional' && !draft.conditions.trim() && teamConditions) next.conditions = teamConditions;
    setDraft(next); setError('');
    const dirty = !sameReview(next, saved);
    setDirtyReview(dirty); reviewChanged(dirty);
  }
  function go(index: number) { setStep(index); setError(''); }
  const disabled = !editable || busy;
  const connectors = (target: 'platform' | 'security') => <CaseConnectors record={record} access={access} domain={target} dirtyChanged={content} disabled={disabled} />;
  function body(): ReactNode {
    if (domain === 'platform') {
      if (step === 0) return <section className="guided-context"><div className="guided-fields"><Info label="Problem to solve" value={record.problemStatement} /><Info label="Desired outcome" value={record.desiredOutcome} /><Info label="Business contact" value={record.submitterEmail} /><Info label="Current process" value={record.currentProcess} /></div><p className="guided-hint">Confirm the accountable business owner with the requester. Use Needs information if the problem, owner or outcome is unclear.</p></section>;
      if (step === 1) return connectors('platform');
      const inputs = <PlatformInputs key={`${record.id}-${step}`} record={record} baseline={step === 3} disabled={disabled} dirtyChanged={content} refreshed={refreshed} />;
      return step === 3 ? <>{inputs}<ScoreInputs key={`${record.id}-scores-${record.valueScore}-${record.feasibilityScore}`} record={record} stage="platform" disabled={disabled} dirtyChanged={content} refreshed={refreshed} /></> : inputs;
    }
    if (domain === 'security') return step === 0 ? <>
      <section className="guided-context"><h3><Glyph name="security" />Information handling & access</h3><div className="cw-factrow"><Info label="Audience" value={labelFor(AUDIENCE_LABELS, record.audience)} /><Info label="Sensitivity" value={labelFor(SENSITIVITY_LABELS, record.sensitivity)} /><Info label="Channel" value={labelFor(CHANNEL_LABELS, record.usageChannel)} /></div><Tags title="Submitted data sources" tags={labelsFor(DATA_SOURCE_LABELS, record.dataSources)} /></section>
      {connectors('security')}
    </> : <SecurityControls key={record.id} record={record} disabled={disabled} dirtyChanged={content} valueRef={controls} />;
    if (domain === 'finance') return step < 2 ? <FinanceReviewStep record={record} index={step} canRead={access.financeRead} disabled={disabled} dirtyChanged={content} refreshed={refreshed} />
      : <><FinanceReviewStep record={record} index={2} canRead={access.financeRead} disabled={disabled} dirtyChanged={content} refreshed={refreshed} /><FinanceReviewStep record={record} index={3} canRead={access.financeRead} disabled={disabled} dirtyChanged={content} refreshed={refreshed} /></>;
    return <><DecisionSummary record={record} snapshot={snapshot} /><ScoreInputs key={`${record.id}-scores-${record.valueScore}-${record.feasibilityScore}`} record={record} stage="decision" disabled={disabled} dirtyChanged={content} refreshed={refreshed} /></>;
  }
  async function run(kind: SaveKind, question = '') {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(''); setBusyKind(kind);
    try {
      // Connector changes confirm in the background; completing waits for them so the checks below see the result.
      if (kind === 'complete' && connectorWork(record.id).length) {
        notify(connectorWorkNotice(connectorWork(record.id).length, true));
        const left = await waitForConnectorWork(record.id);
        if (left) throw new Error('Connector changes are still being confirmed after 90 seconds. The confirming flow may be busy; your entries are kept, so try again in a minute.');
        notify('');
      }
      const checklist = !draft ? null : kind === 'complete' ? [true, true, true, true] as DomainReview['checklist'] : kind === 'next' ? setUiStep(domain, draft.checklist, step, true) : draft.checklist;
      const state: ReviewState = kind === 'complete' ? 'completed' : kind === 'info' ? 'needs-information' : 'in-progress';
      const next = draft && checklist ? { ...draft, checklist, ...(kind === 'info' ? { notes: question } : {}) } : null;
      // Everything that would stop this save is checked first and shown together, before anything is written.
      const problems = [
        ...stepBlockers(record, snapshot, domain, step, kind, draft, domain === 'security' && last ? controls.current : null),
        ...(next && (kind === 'complete' || kind === 'info') ? reviewProblems({ ...next, state }) : []),
        ...(next && domain === 'decision' && kind === 'complete' ? finalDecisionBlockers(snapshot, next.decision) : []),
      ];
      if (problems.length) throw new SaveBlocked([...new Set(problems)]);
      for (const save of [...savers.current.values()]) await save();
      content(false);
      if (!next || (kind === 'draft' && !dirtyReview)) { notify('Saved.'); return; }
      if (domain === 'decision' && kind === 'complete' && !window.confirm(updatePending(snapshot) ? 'Record the updated final decision? The requester receives an Updated decision email if email is on.' : 'Record this final decision? To change it later, reopen the decision or the affected review.')) return;
      setDraft(next);
      // Step saves move on straight away and are confirmed in the background; completions wait for validation.
      const message = await submit(next, state, { background: (kind === 'next' && !last) || kind === 'draft' });
      setSaved(next); setDirtyReview(false); reviewChanged(false);
      if (kind === 'info') setAsking(false);
      notify(kind === 'info' ? 'Question sent. This review is paused as Needs information until the requester answers; you can keep working meanwhile.' : kind === 'next' && !last ? `${message} Next step opened.` : message);
      if (kind === 'next' && !last) go(step + 1);
      if (kind === 'complete') await refreshed();
    } catch (failure) {
      const shown = describeSaveProblem(failure, 'The change could not be confirmed. The page keeps checking its recorded status.');
      setError(shown.items.join(' ')); setProblem(shown);
    }
    finally { running.current = false; setBusy(false); }
  }
  const primary = last ? domain === 'decision' ? updatePending(snapshot) ? 'Re-record decision' : 'Record decision' : domain === 'platform' ? 'Complete & send to reviews' : `Complete ${STAGE_LABELS[domain]} review` : 'Save & continue';
  const working = busyKind === 'complete' ? domain === 'decision' ? 'Recording the decision…' : `Completing the ${STAGE_LABELS[domain]} review…` : busyKind === 'info' ? 'Sending the question…' : 'Saving…';
  const rejected = rejectedRequest(review);
  // A background check that rejects a step saved earlier pops up once, when it arrives (not again for an old rejection
  // already on the page when it opened, or after the reviewer has edited since).
  const rejectionKey = rejected && review ? review.processedRevision : '';
  const [announced, setAnnounced] = useState(rejectionKey);
  if (rejectionKey && rejectionKey !== announced) {
    setAnnounced(rejectionKey);
    if (dismissed !== rejectionKey) setProblem(rejectedProblem(rejected));
  }
  const reopened = stageStatus(snapshot, domain).label === 'Needs reassessment' && review?.processing && !rejected && !review.processing.startsWith('Checklist and review validated') ? review.processing : '';
  const reopenable = !editable && !!review && canReopen(snapshot, access, domain);
  return <StepSaveContext.Provider value={register}>
    <nav className="cw-steps" aria-label={`${STAGE_LABELS[domain]} steps`}>
      <p className="eyebrow">{STAGE_LABELS[domain]} review</p>
      {steps.map((row, index) => <button key={row.title} type="button" className={index === step ? 'is-current' : ''} aria-current={index === step ? 'step' : undefined} onClick={() => go(index)}><span className={`cw-stepnum ${done[index] ? 'is-done' : ''}`}>{done[index] ? <Glyph name="check" /> : index + 1}</span><span>{row.title}</span></button>)}
    </nav>
    <div className="cw-stepbody">
      <header><p className="eyebrow">Step {step + 1} of {steps.length}</p><h3>{steps[step].title}</h3><p className="cw-muted">{steps[step].hint}</p></header>
      {reopened && <p className="cw-callout cw-reason"><Glyph name="alert" /><span><b>Why this review reopened:</b> {reopened}</span></p>}
      {domain === 'decision' && editable && updatePending(snapshot) && <p className="cw-callout cw-reason"><Glyph name="progress" /><span><b>Update pending.</b> The recorded decision ({snapshot.finalDecision ? finalDecisionLabels[snapshot.finalDecision] : 'previous'}) stays in place until you re-record it. Check the updated reviews, then record the decision again.</span></p>}
      {editable ? <div className="cw-todo" role="note"><Glyph name="list" /><div><b>What you need to do</b><ol>{STEP_TODO[domain][step].map(item => <li key={item}>{item}</li>)}</ol>{!last && <small>Then select <b>Save &amp; continue</b>.</small>}</div></div>
        : recorded ? <p className="cw-callout cw-working" role="status"><span className="sync-spinner" aria-hidden="true" /><span><b>{domain === 'decision' ? 'Final decision recorded.' : `${STAGE_LABELS[domain]} review recorded.`}</b> The case is being updated. This usually takes about a minute and the page updates by itself; there is nothing more to select.</span></p>
        : <p className="cw-callout">{stageNote(snapshot, domain, access, !!review)}</p>}
      {inFlight > 0 && !(domain === 'platform' && step === 1) && !(domain === 'security' && step === 0) && <p className="cw-callout cw-working" role="status"><span className="sync-spinner" aria-hidden="true" /><span>{connectorWorkNotice(inFlight, last)}</span></p>}
      {reopenable && review && <ReopenPanel domain={domain} review={review} decided={Boolean(snapshot.decisionOn)} submit={submit} notify={notify} />}
      {body()}
      {last && draft && editable && <OutcomeFields draft={draft} change={change} configuration={configuration} />}
      {last && review?.appliedNotes && <details className="journey-evidence"><summary>Recorded review notes</summary><p>{review.appliedNotes}</p>{review.appliedConditions && <p>Conditions: {review.appliedConditions}</p>}{review.reviewer && <small>{review.reviewer}{review.reviewedOn ? ` · ${new Date(review.reviewedOn).toLocaleString()}` : ''}</small>}</details>}
      {error && <p className="guided-error" role="alert">{error}</p>}
      {!error && rejected && dismissed !== review?.processedRevision && <p className="guided-error" role="alert">A saved change was not accepted: {rejected}</p>}
      {problem && <SaveProblemDialog problem={problem} close={() => setProblem(null)} />}
      {editable && asking && draft && <AskPanel initial={review?.state === 'needs-information' ? review.appliedNotes : ''} busy={busy} configuration={configuration} send={question => void run('info', question)} cancel={() => setAsking(false)} />}
      {editable && <footer className={`cw-actionbar${busy ? ' is-busy' : ''}`} aria-busy={busy}>
        <span className={busy ? 'cw-busy' : 'cw-muted'} role="status">{busy ? <><span className="sync-spinner" aria-hidden="true" /><span><b>{working}</b>{busyKind === 'complete' ? ' Checking it usually takes 5–15 seconds. Please wait; there is no need to select the button again.' : ''}</span></> : dirtyContent || dirtyReview ? 'Unsaved changes' : 'All changes saved'}</span>
        <div>
          {draft && !asking && <button type="button" className="btn ghost" disabled={busy} onClick={() => { setAsking(true); setError(''); }} title="Pause this review and ask the requester a question. It is emailed to them and shown by the intake agent."><Glyph name="help" />Needs information</button>}
          <button type="button" className="btn" disabled={busy} onClick={() => void run('draft')}>Save draft</button>
          <button type="button" className="btn primary" disabled={busy || !draft} onClick={() => void run(last ? 'complete' : 'next')}>{busy ? <span className="sync-spinner" aria-hidden="true" /> : <Glyph name="check" />}{busy ? working : primary}</button>
        </div>
      </footer>}
    </div>
  </StepSaveContext.Provider>;
}

function stageNote(snapshot: AssessmentSnapshot, domain: AssessmentDomain, access: DomainAccess, hasReview: boolean) {
  const status = stageStatus(snapshot, domain);
  if (decisionLocked(snapshot)) return 'The final decision is recorded. If information changes, the owning team reopens its review to update it; the decision stays in place until Solutioning re-records it.';
  if (preparing(snapshot)) return 'The review steps open when the case is ready. You can read the case meanwhile.';
  if (status.tone === 'not-required') return 'This review is not required for this case. That is not an approval.';
  if (status.tone === 'completed' || status.tone === 'declined') return `This review is complete: ${status.label}. Its evidence is kept below.`;
  if (status.tone === 'waiting') return domain === 'decision' ? 'The final decision opens when the required reviews are complete.' : 'This review opens when Solutioning completes its review.';
  if (domain === 'decision' && updatePending(snapshot)) return 'Update pending. The recorded decision stays in place until the reopened reviews are complete and Solutioning re-records it.';
  const editAccess = domain === 'security' ? access.securityEdit : domain === 'finance' ? access.financeEdit : access.platformEdit;
  if (!editAccess) return `Read only. The ${STAGE_LABELS[domain]} team works this review.`;
  if (!hasReview) return 'The review steps are still being prepared. This usually takes one to two minutes and the page updates by itself; you can read the case meanwhile.';
  return 'Read only.';
}

export function CaseWorkspace({ record, access, refreshed, dirtyChanged, back, backLabel, requested }: {
  record: UseCaseRecord; access: DomainAccess; refreshed: () => Promise<void>; dirtyChanged: (value: boolean) => void; back: () => void; backLabel: string; requested: AssessmentDomain | null;
}) {
  useSyncExternalStore(subscribe, revision);
  const state = current(); const snapshot = state.snapshots[record.id];
  const options = viewOptions(access);
  const [view, setView] = useState<CaseView>(() => defaultView(access));
  const [focus, setFocus] = useState<AssessmentDomain>(() => snapshot ? defaultFocus(snapshot, access, defaultView(access), requested) : 'platform');
  const [contentDirty, setContentDirty] = useState(false); const [reviewDirty, setReviewDirty] = useState(false);
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const [initialPane] = useState<PaneId>(() => takeRequestedPane() === 'actuals' ? 'actuals' : defaultView(access) === 'finance' ? 'value' : 'case');
  const canReadReviews = access.platformEdit || access.securityEdit || access.financeEdit;
  const { configuration, error, syncing, submit, reviewFor } = useCaseReview(record.id, canReadReviews, contentDirty || reviewDirty);
  function contentChanged(value: boolean) { setContentDirty(value); dirtyChanged(value || reviewDirty); if (value) setMessage(''); }
  function reviewChanged(value: boolean) { setReviewDirty(value); dirtyChanged(value || contentDirty); if (value) setMessage(''); }
  function discard() { setContentDirty(false); setReviewDirty(false); dirtyChanged(false); }
  function select(domain: AssessmentDomain) {
    if (domain === focus) return;
    if ((contentDirty || reviewDirty) && !window.confirm('Discard unsaved changes on this stage?')) return;
    discard(); setMessage(''); setFocus(domain);
  }
  function changeView(next: CaseView) {
    if ((contentDirty || reviewDirty) && !window.confirm('Discard unsaved changes on this stage?')) return;
    discard(); setView(next); if (snapshot) setFocus(defaultFocus(snapshot, access, next, null));
  }
  async function reassess() {
    if (!window.confirm('Reassess this use case? Previous reviews and the final decision stay in history. Current review settings apply to the new assessment.')) return;
    setBusy(true);
    try { await requestAssessment(record.id); setMessage('Reassessment requested. The page updates automatically.'); }
    catch (failure) { setMessage(failure instanceof Error ? failure.message : 'The reassessment request could not be confirmed.'); }
    finally { setBusy(false); }
  }
  if (!snapshot) return <section className="panel" role="status">Loading the case…</section>;
  const tool = record.finalTool ?? record.recommendedTool;
  const band = creditBandFor(record.estimatedMonthlyCredits);
  const review = reviewFor(focus);
  const completedReview = (domain: AssessmentDomain) => { const row = reviewFor(domain); return row && row.state === 'completed' && !rejectedRequest(row) ? row : null; };
  const handoff = handoffMessage(snapshot, completedReview);
  const handingOff = handoffStages(snapshot, completedReview);
  // A review that was just recorded stays locked while the coordinator hands it off, so it can't be submitted twice.
  const editable = ownsStage(view, focus) && canWork(snapshot, access, focus) && !!review && !handingOff.includes(focus);
  const lifecycle = snapshot.lifecycleStatus ?? record.status;
  const pending = updatePending(snapshot);
  const approved = deliveryOpen(snapshot, lifecycle);
  return <section className="cw-case">
    <header className="cw-casehead">
      <button type="button" className="btn ghost" onClick={back}><Glyph name="back" />{backLabel}</button>
      <div className="cw-casehead__title"><p className="eyebrow">{record.number}{record.raw?.sams_department ? ` · ${record.raw.sams_department}` : ''}</p><h2>{record.title}</h2>
        <div className="cw-chips">
          <span className="cw-chip">{lifecycle === null ? 'Not set' : STATUS_LABELS[lifecycle] ?? 'Not set'}</span>
          {pending && <span className="cw-chip cw-chip--pending"><Glyph name="progress" />Update pending</span>}
          <span className="cw-chip"><Glyph name="platform" />{tool === null ? 'Solution not set' : TOOL_LABELS[tool]}</span>
          <span className="cw-chip"><Glyph name="cash" />{count(record.estimatedMonthlyCredits)} credits / month{band !== null && <b className={`cw-band cw-band--${(CREDIT_LABELS[band] ?? '').toLowerCase()}`}>{CREDIT_LABELS[band]}</b>}</span>
          {record.urgency !== null && <span className="cw-chip"><Glyph name="calendar" />{URGENCY_LABELS[record.urgency]}</span>}
          <span className="cw-chip"><Glyph name="mail" />{record.submitterEmail || 'Requester unknown'}</span>
        </div></div>
      <div className="cw-casehead__actions">
        {options.length > 1 && <label className="cw-viewas"><span>View as</span><select value={view} onChange={event => changeView(event.target.value as CaseView)}>{options.map(option => <option key={option} value={option}>{VIEW_LABELS[option]}</option>)}</select></label>}
        {access.platformEdit && (snapshot.cycle || snapshot.error) && <details className="cw-more"><summary className="btn">More</summary><div><button type="button" className="btn" disabled={busy} onClick={() => void reassess()}><Glyph name="progress" />Reassess use case</button></div></details>}
      </div>
    </header>
    {(message || error) && <p className={error ? 'guided-error' : 'cw-toast'} role={error ? 'alert' : 'status'}>{error || message}</p>}
    {preparing(snapshot) && <p className="cw-handoff" role="status"><Glyph name="progress" /><span><b>This case is still being prepared.</b> The review stages are being set up from your organization&apos;s settings, including whether Security and Finance review it. This usually takes one to two minutes and the page updates by itself.</span></p>}
    {snapshot.finalDecision && snapshot.decisionOn && <section className={`cw-decided ${snapshot.finalDecision === 'declined' ? 'is-declined' : snapshot.finalDecision === 'conditional' ? 'is-conditional' : ''} ${pending ? 'is-pending' : ''}`}><Glyph name={snapshot.finalDecision === 'declined' ? 'decline' : 'check'} /><div><b>Final decision: {finalDecisionLabels[snapshot.finalDecision]}{pending ? ' · update pending' : ''}</b>{snapshot.decisionSummary && <p>{snapshot.decisionSummary}</p>}{pending && <p className="cw-muted">Some reviews were reopened for an update. This decision stays in place until they are complete and Solutioning re-records it.</p>}<small>Recorded {new Date(snapshot.decisionOn).toLocaleString()}{snapshot.decisionBy ? ` by ${snapshot.decisionBy}` : ''}</small></div></section>}
    {approved && <DeliveryPanel key={`${lifecycle}`} record={record} snapshot={snapshot} access={access} refreshed={refreshed} notify={setMessage} />}
    {handoff && <p className="cw-handoff" role="status"><Glyph name="progress" /><span>{handoff}</span></p>}
    <Tracker snapshot={snapshot} view={view} focus={focus} select={select} handingOff={handingOff} />
    <div className="cw-casebody">
      <div className="cw-work">
        {ownsStage(view, focus) ? <StageWork key={`${focus}-${review?.id ?? 'none'}`} record={record} domain={focus} review={review} snapshot={snapshot} editable={editable} recorded={handingOff.includes(focus)} configuration={configuration} access={access} refreshed={refreshed} contentChanged={contentChanged} reviewChanged={reviewChanged} submit={submit} notify={setMessage} />
          : <OtherTeam record={record} domain={focus} snapshot={snapshot} />}
      </div>
      <CasePanes record={record} access={access} initial={initialPane} lifecycle={lifecycle} version={`${snapshot.counts.platform}${snapshot.counts.security}${snapshot.counts.finance}${snapshot.counts.decision}${snapshot.decisionOn ?? ''}${snapshot.decision}${lifecycle ?? ''}`} />
    </div>
    <p className="cw-sync" role="status"><Glyph name={syncing ? 'progress' : 'check'} />{contentDirty || reviewDirty ? 'Updates paused while you edit' : syncing ? 'Updating…' : 'Updates automatically'}</p>
  </section>;
}
