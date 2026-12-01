// Case page side panes: Case (request + Platform solution), Value, team Notes and the Activity timeline.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AUDIENCE_LABELS, CHANNEL_LABELS, LEVEL_LABELS, SENSITIVITY_LABELS, TOOL_LABELS, URGENCY_LABELS, creditBandFor, CREDIT_LABELS, labelFor, type UseCaseRecord } from '../../domain';
import type { DomainAccess } from '../access';
import { formatMoney as money } from '../../components/viewUtils';
import { creditAnalysis } from '../creditDefaults';
import { acceptedOutcomes, forecast, missingInputs, reviewAfter, type BusinessOutcome, type FinancialCase } from '../finance';
import { currentConnectorDecision } from '../connectorPolicy';
import { Glyph, type GlyphName } from '../Icons';
import { current, financeSkipped } from '../workspaceStore';
import { activitySource, CASE_EVENT_ICONS } from './caseEvents';
import { addCaseNote, loadCaseActivity, loadCaseNotes, onCaseActivity, timeline, type CaseActivity, type CaseNote, type NoteTeam } from './caseData';
import { relativeAge } from './dates';
import { QUADRANT_LABELS, quadrantFor, quadrantFromValue } from './quadrant';
import { DEFAULT_CURRENCY, intakeValue } from './value';
import { refreshFinanceWorkspace } from '../guidedData';
import { saveProjectActual } from '../data';
import { PostGoLiveReview } from '../ValueWorkspace';
import { MoneyValue, NotAvailable } from '../NotAvailable';
import { CASH_TIP, CREDITS_TIP, FINANCE_OFF_TIP, HOURS_TIP, INVESTMENT_TIP, LICENSING_HELP, caseTip, intakeBenefitTip, paybackTip } from '../unavailableTips';

export type PaneId = 'case' | 'value' | 'notes' | 'activity' | 'actuals';
const LIVE = 726410006, IN_BUILD = 726410005;
const TEAM_LABELS: Record<NoteTeam, string> = { platform: 'Solutioning', security: 'Security', finance: 'Finance' };
const TEAM_ICONS: Record<NoteTeam, GlyphName> = { platform: 'platform', security: 'security', finance: 'value' };
const count = (value: number | null) => value === null ? 'Unknown' : new Intl.NumberFormat('en-US').format(value);
const when = (iso: string) => iso ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '';
const bandTone = (credits: number | null) => { const band = creditBandFor(credits); return band === null ? 'none' : (CREDIT_LABELS[band] ?? 'none').toLowerCase(); };

function Fact({ icon, label, children }: { icon: GlyphName; label: string; children: ReactNode }) {
  return <div className="cw-fact"><span className="cw-fact__icon"><Glyph name={icon} /></span><div><dt>{label}</dt><dd>{children}</dd></div></div>;
}
const orNone = (value: string | null | undefined) => value?.trim() ? value : <span className="cw-muted">Not provided</span>;

function CasePane({ record }: { record: UseCaseRecord }) {
  const state = current(); const snapshot = state.snapshots[record.id];
  const tool = record.finalTool ?? record.recommendedTool;
  // Finance's own estimate updates as soon as it saves; the case mirror follows when the coordinator next runs.
  const estimate = state.financial.find(row => row.id === record.id);
  const businessHours = estimate ? estimate.hoursOverride ?? record.hoursSavedPerMonth : record.forecastHoursPerMonth ?? null;
  const plans = state.connectorPlans.filter(plan => plan.useCaseId === record.id && plan.included);
  const connectorTone = (planId: string) => {
    const plan = plans.find(row => row.id === planId); const connector = plan && state.catalog.find(row => row.id === plan.connectorId);
    if (!plan || !connector) return { tone: 'review', icon: 'help' as GlyphName, label: 'Unknown' };
    if (connector.approval === 'always-blocked') return { tone: 'blocked', icon: 'decline' as GlyphName, label: 'Always blocked' };
    const decision = currentConnectorDecision(plan, connector, snapshot?.cycle ?? '');
    if (decision?.outcome === 'declined') return { tone: 'blocked', icon: 'decline' as GlyphName, label: 'Declined for this case' };
    if (decision?.outcome === 'conditional') return { tone: 'conditional', icon: 'alert' as GlyphName, label: `Approved with conditions: ${decision.conditions}` };
    if (decision?.outcome === 'approved' || connector.approval === 'approved-no-review') return { tone: 'approved', icon: 'check' as GlyphName, label: 'Approved' };
    return { tone: 'review', icon: 'help' as GlyphName, label: 'Needs a Security decision' };
  };
  return <div className="cw-pane">
    <h4 className="cw-pane__title"><Glyph name="people" />Request</h4>
    <dl className="cw-factlist">
      <Fact icon="alert" label="Problem">{orNone(record.problemStatement)}</Fact>
      <Fact icon="flag" label="Desired outcome">{orNone(record.desiredOutcome)}</Fact>
      <Fact icon="clock" label="How it works today">{orNone(record.currentProcess)}</Fact>
      <Fact icon="people" label="Audience">{labelFor(AUDIENCE_LABELS, record.audience)}</Fact>
      <Fact icon="lock" label="Data sensitivity">{labelFor(SENSITIVITY_LABELS, record.sensitivity)}</Fact>
      <Fact icon="mail" label="Requester">{orNone(record.submitterEmail)}</Fact>
    </dl>
    <h4 className="cw-pane__title"><Glyph name="platform" />Solution <small>from Solutioning</small></h4>
    <dl className="cw-factlist">
      <Fact icon="platform" label="Proposed solution"><b>{tool === null ? 'Not yet confirmed' : TOOL_LABELS[tool] ?? 'Unknown'}</b>{record.alternativeTool !== null && <small className="cw-sub">Alternative considered: {TOOL_LABELS[record.alternativeTool] ?? 'Unknown'}</small>}</Fact>
      <Fact icon="book" label="Why this tool">{orNone(record.rationale)}</Fact>
      <Fact icon="teams" label="Channel">{labelFor(CHANNEL_LABELS, record.usageChannel)}</Fact>
      <Fact icon="matrix" label="Build complexity">{labelFor(LEVEL_LABELS, record.complexity)}</Fact>
      <Fact icon="cash" label="Credit forecast"><span className="cw-inline">{record.estimatedMonthlyCredits === null ? <NotAvailable label="Unknown" tip={CREDITS_TIP} /> : count(record.estimatedMonthlyCredits)} / month{record.estimatedMonthlyCredits !== null && <span className={`cw-band cw-band--${bandTone(record.estimatedMonthlyCredits)}`}>{CREDIT_LABELS[creditBandFor(record.estimatedMonthlyCredits) ?? -1] ?? ''}</span>}</span>{record.creditDrivers && <small className="cw-sub">{record.creditDrivers}</small>}</Fact>
      <Fact icon="clock" label="Usable hours saved">{record.hoursSavedPerMonth === null ? <NotAvailable label="Unknown" tip={HOURS_TIP} /> : `${count(record.hoursSavedPerMonth)} hours / month`}{businessHours !== null && businessHours !== record.hoursSavedPerMonth && <small className="cw-sub">Finance uses {count(businessHours)} hours / month in the business case.</small>}</Fact>
      <Fact icon="connector" label="Connectors">{plans.length ? <ul className="cw-connlist">{plans.map(plan => { const tone = connectorTone(plan.id); return <li key={plan.id} className={`cw-conn cw-conn--${tone.tone}`} title={tone.label}><Glyph name={tone.icon} /><span>{state.catalog.find(row => row.id === plan.connectorId)?.name ?? plan.targetSystem}</span></li>; })}</ul> : <span className="cw-muted">None selected</span>}</Fact>
    </dl>
  </div>;
}

function IntakeValue({ record, currency, hero, reviewed }: { record: UseCaseRecord; currency: string; hero: boolean; reviewed?: BusinessOutcome[] }) {
  const value = intakeValue(record);
  const roi = record.forecastRoiPercent;
  const quadrant = quadrantFor(record.valueScore, record.feasibilityScore) ?? quadrantFromValue(record.valueQuadrant);
  const benefits = record.intakeOutcomes.length ? record.intakeOutcomes : record.desiredOutcome?.trim() ? [record.desiredOutcome.trim()] : [];
  const metric = (icon: GlyphName, label: string, shown: ReactNode) => <div className="cw-metric"><span className="cw-fact__icon"><Glyph name={icon} /></span><span>{label}</span><strong>{shown}</strong></div>;
  const benefitTip = intakeBenefitTip(value.hoursMonth);
  return <>
    {hero && <div className="cw-hero"><span>Economic benefit a year</span><strong><MoneyValue value={value.benefitYear} currency={currency} tip={benefitTip} /></strong><small>{value.benefitYear === null ? 'Shown once the redeployable hours are known.' : `${money(value.benefitMonth, currency)} a month, from ${count(value.hoursMonth)} redeployable hours a month at the standard hourly cost, plus any cash benefit Finance confirms.`}</small></div>}
    <h4 className="cw-pane__title"><Glyph name="value" />Value from intake</h4>
    {metric('clock', 'Redeployable hours', value.hoursMonth === null ? <NotAvailable label="Not provided" tip={intakeBenefitTip(null)} /> : `${count(value.hoursMonth)} / mo · ${count(value.hoursYear)} / yr`)}
    {metric('cash', 'Economic benefit', value.benefitYear === null ? <NotAvailable tip={benefitTip} /> : `${money(value.benefitMonth, currency)} / mo · ${money(value.benefitYear, currency)} / yr`)}
    {metric('value', 'First-year ROI', roi === null ? <span className="cw-muted">{financeSkipped(record.id) ? <NotAvailable tip={FINANCE_OFF_TIP} /> : <NotAvailable label="After Finance confirms costs" tip={caseTip(null, null)} />}</span> : `${Math.round(roi)}%`)}
    {(record.urgency !== null || quadrant) && metric('flag', 'Priority', `${record.urgency === null ? 'Urgency not set' : URGENCY_LABELS[record.urgency] ?? 'Urgency not set'}${quadrant ? ` · ${QUADRANT_LABELS[quadrant]}${record.valueScore !== null ? ` (value ${record.valueScore}/5)` : ''}` : ''}`)}
    {reviewed?.length ? <>
      <h4 className="cw-pane__title"><Glyph name="outcome" />Qualitative benefits <small>{reviewed.some(row => row.status) ? 'reviewed by Finance' : 'from the intake chat, awaiting Finance'}</small></h4>
      {acceptedOutcomes(reviewed).length ? <ul className="cw-benefits">{acceptedOutcomes(reviewed).map(row => <li key={row.id}><Glyph name="check" />{row.name}</li>)}</ul> : <p className="cw-muted">Finance declined every qualitative benefit.</p>}
      {reviewed.length > acceptedOutcomes(reviewed).length && <small className="cw-sub">{reviewed.length - acceptedOutcomes(reviewed).length} declined by Finance.</small>}
    </> : <>
      <h4 className="cw-pane__title"><Glyph name="outcome" />Other benefits <small>from the intake chat</small></h4>
      {benefits.length ? <ul className="cw-benefits">{benefits.map(item => <li key={item}><Glyph name="check" />{item}</li>)}</ul> : <p className="cw-muted">None described yet.</p>}
    </>}
    {record.assumptions?.trim() && <p className="cw-sub">How the estimate was made: {record.assumptions}</p>}
  </>;
}

function ValuePane({ record, access }: { record: UseCaseRecord; access: DomainAccess }) {
  const state = current(); const item = state.financial.find(row => row.id === record.id);
  if (!access.financeRead || !item || !state.rates) {
    return <div className="cw-pane"><IntakeValue record={record} currency={state.rates?.currency ?? DEFAULT_CURRENCY} hero /><small className="cw-sub">Costing inputs stay with the Finance team.</small></div>;
  }
  const rates = state.rates;
  const credits = creditAnalysis(record, item, rates, state.creditOverrides[item.id]);
  const adjusted = { ...item, creditsMonthly: credits.credits };
  const skipped = financeSkipped(record.id);
  const value = forecast(adjusted, rates);
  const tip = caseTip(adjusted, rates, skipped); const currency = rates.currency;
  const amount = (shown: number | null, why = tip) => <MoneyValue value={shown} currency={currency} tip={why} />;
  // Time value is known from hours alone; show it even while the cash benefit is still blank.
  const shownBenefit = value.benefit ?? value.capacity;
  const max = Math.max(shownBenefit ?? 0, value.cost ?? 0, 1);
  const metric = (icon: GlyphName, label: string, shown: ReactNode) => <div className="cw-metric"><span className="cw-fact__icon"><Glyph name={icon} /></span><span>{label}</span><strong>{shown}</strong></div>;
  return <div className="cw-pane">
    <div className={`cw-hero ${value.net !== null && value.net < 0 ? 'is-neg' : ''}`}><span>First-year net value</span><strong>{amount(value.net)}</strong><small>ROI {value.roi === null ? <NotAvailable label="not available until costs are complete" tip={tip} /> : `${(value.roi * 100).toFixed(0)}%`} · {value.payback === null ? <NotAvailable label="no payback" tip={paybackTip(adjusted, rates, skipped)} /> : `payback ${value.payback.toFixed(1)} months`}</small></div>
    <div className="cw-bars" aria-label="Benefit compared with cost">
      <div><span>Benefit</span><i className="is-benefit" style={{ width: `${((shownBenefit ?? 0) / max) * 100}%` }} /><b>{amount(shownBenefit)}</b></div>
      <div><span>Cost</span><i className="is-cost" style={{ width: `${((value.cost ?? 0) / max) * 100}%` }} /><b>{amount(value.cost)}</b></div>
    </div>
    {metric('clock', 'Time value / yr', amount(value.capacity))}
    {metric('cash', 'Cash benefit / yr', value.cash === null ? <NotAvailable label="Not entered" tip={skipped ? tip : CASH_TIP} /> : money(value.cash, currency))}
    {metric('value', 'Annual benefit', value.benefit === null ? <>{amount(value.capacity)} (time value only)</> : money(value.benefit, currency))}
    {metric('cost', 'First-year cost', amount(value.cost))}
    {metric('calendar', 'One-time investment', amount(item.investment, skipped ? tip : INVESTMENT_TIP))}
    {metric('cash', 'Credits / month', credits.credits === null ? <NotAvailable label="Unknown" tip={CREDITS_TIP} /> : count(credits.credits))}
    {!value.complete && <p className="cw-callout">Net value and ROI need: {missingInputs(adjusted, rates).join('; ')}. Unknowns are never treated as zero.{missingInputs(adjusted, rates).some(row => /licensing/i.test(row)) ? ` ${LICENSING_HELP}` : ''}</p>}
    <IntakeValue record={record} currency={rates.currency} hero={false} reviewed={item.outcomes} />
  </div>;
}

function NotesPane({ notes, canWrite, add }: { notes: CaseNote[]; canWrite: (team: NoteTeam) => boolean; add: (team: NoteTeam, text: string) => Promise<void> }) {
  const [drafts, setDrafts] = useState<Record<NoteTeam, string>>({ platform: '', security: '', finance: '' });
  const [busy, setBusy] = useState<NoteTeam | null>(null); const [error, setError] = useState('');
  async function save(team: NoteTeam) {
    setBusy(team); setError('');
    try { await add(team, drafts[team]); setDrafts(previous => ({ ...previous, [team]: '' })); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The note could not be saved.'); }
    finally { setBusy(null); }
  }
  return <div className="cw-pane">
    <p className="cw-hint">Shared with every reviewer on this case. Private working notes stay in each review.</p>
    {(Object.keys(TEAM_LABELS) as NoteTeam[]).map(team => { const list = notes.filter(note => note.team === team); return <section key={team} className={`cw-notes cw-notes--${team}`}>
      <h4 className="cw-pane__title"><Glyph name={TEAM_ICONS[team]} />{TEAM_LABELS[team]} notes <small>{list.length}</small></h4>
      {list.length ? <ul>{list.map(note => <li key={note.id}><p>{note.text}</p><small>{note.author ? `${note.author} · ` : ''}{when(note.at)}</small></li>)}</ul> : <p className="cw-muted cw-notes__empty">No notes yet.</p>}
      {canWrite(team) && <div className="cw-notes__add"><textarea rows={2} maxLength={4000} aria-label={`New ${TEAM_LABELS[team]} note`} placeholder={`Add a ${TEAM_LABELS[team]} note`} value={drafts[team]} onChange={event => setDrafts({ ...drafts, [team]: event.target.value })} /><button type="button" className="btn" disabled={!drafts[team].trim() || busy !== null} onClick={() => void save(team)}><Glyph name="new" />{busy === team ? 'Saving…' : 'Add note'}</button></div>}
    </section>; })}
    {error && <p className="guided-error" role="alert">{error}</p>}
  </div>;
}

function ActivityPane({ entries }: { entries: CaseActivity[] }) {
  if (!entries.length) return <div className="cw-pane"><p className="cw-muted">No activity recorded yet.</p></div>;
  return <ol className="cw-timeline">{entries.map(entry => <li key={entry.id} className={`cw-timeline__item cw-tl--${entry.kind}`}>
    <span className="cw-timeline__dot"><Glyph name={CASE_EVENT_ICONS[entry.kind] as GlyphName} /></span>
    <div><b>{entry.title}</b>{entry.detail && <p>{entry.detail}</p>}<small title={when(entry.at)}>{activitySource(entry) ? `${activitySource(entry)} · ` : `${entry.team ? `${entry.team === 'decision' ? 'Decision' : TEAM_LABELS[entry.team]} · ` : ''}${entry.author ? `${entry.author} · ` : ''}`}{relativeAge(entry.at)}</small></div>
  </li>)}</ol>;
}

/** The one-time project cost actually spent. Realized ROI needs it (and its month); unknown is never treated as zero. */
function ProjectActual({ item, access, currency, saved }: { item: FinancialCase; access: DomainAccess; currency: string; saved: (text: string) => Promise<void> }) {
  const [amount, setAmount] = useState<number | null>(item.actualInvestment);
  const [month, setMonth] = useState(item.actualInvestmentMonth ?? item.goLiveMonth ?? '');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const thisMonth = new Date().toISOString().slice(0, 7);
  const changed = amount !== item.actualInvestment || (amount !== null && (month || null) !== item.actualInvestmentMonth);
  async function save() {
    setBusy(true); setError('');
    try { await saveProjectActual(item, amount, amount === null ? null : month || null); await saved(amount === null ? 'Actual project cost cleared.' : 'Actual project cost saved in Dataverse.'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The project cost could not be saved.'); }
    finally { setBusy(false); }
  }
  return <section className="cw-projectactual" aria-label="Actual project cost">
    <h4 className="cw-section-title"><Glyph name="cash" />One-time project cost, actual</h4>
    <p className="cw-muted">Forecast {item.investment === null ? <NotAvailable label="not entered" tip={financeSkipped(item.id) ? 'Not entered: Finance review is not required for this case, so no forecast project investment was collected.' : INVESTMENT_TIP} /> : money(item.investment, currency)}. Record what the build actually cost once it is known; realized ROI waits for it.</p>
    <fieldset disabled={!access.financeEdit || busy} className="cw-projectactual__row">
      <label className="cw-field"><span>Actual project cost ({currency})</span><input type="number" min="0" step="0.01" value={amount ?? ''} onChange={event => setAmount(event.target.value === '' ? null : event.target.valueAsNumber)} /></label>
      <label className="cw-field"><span>Month incurred</span><input type="month" max={thisMonth} value={month} onChange={event => setMonth(event.target.value)} /></label>
      <button type="button" className="btn" disabled={!changed} onClick={() => void save()}>{busy ? 'Saving…' : 'Save project cost'}</button>
    </fieldset>
    {error && <p className="guided-error" role="alert">{error}</p>}
  </section>;
}

function ActualsPane({ record, access, lifecycle }: { record: UseCaseRecord; access: DomainAccess; lifecycle: number | null }) {
  const [notice, setNotice] = useState('');
  const state = current(); const item = state.financial.find(row => row.id === record.id);
  // A case that just went live (or was created after the app loaded) is reloaded once so its go-live month and estimate show.
  const stale = lifecycle === LIVE && !item?.goLiveMonth;
  useEffect(() => {
    if (!stale) return undefined;
    void refreshFinanceWorkspace();
    const retry = setTimeout(() => void refreshFinanceWorkspace(), 5000);
    return () => clearTimeout(retry);
  }, [stale, record.id]);
  if (!item || !state.rates) return <div className="cw-pane"><p className="cw-muted">Finance records a post-go-live review once the case is live.</p></div>;
  const goLive = item.goLiveMonth ? new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(`${item.goLiveMonth}-01T00:00:00`)) : null;
  const months = reviewAfter(state.rates);
  return <div className="cw-pane cw-actuals">
    <p className="cw-hint">{lifecycle === LIVE ? `${goLive ? `Live since ${goLive}.` : 'Live; the go-live month is not recorded yet.'} Finance records one review of the real figures, ${months} months after go-live, and gets one reminder then. The figures for a typical month are compared with the forecast over a year.` : `In build. Record the actual project cost when it is known. The post-go-live review opens when Solutioning marks the case Live and is due ${months} months later.`}</p>
    {notice && <p className="cw-toast" role="status">{notice}</p>}
    {lifecycle === LIVE
      ? <PostGoLiveReview key={`${item.id}-${item.review?.reviewedOn ?? ''}-${item.goLiveMonth ?? ''}`} item={item} access={access} rates={state.rates} saved={async text => { await refreshFinanceWorkspace(); setNotice(text); }} edited={value => { if (value) setNotice(''); }} />
      : <ProjectActual key={`${item.id}-${item.actualInvestment ?? ''}-${item.actualInvestmentMonth ?? ''}`} item={item} access={access} currency={state.rates.currency} saved={async text => { await refreshFinanceWorkspace(); setNotice(text); }} />}
  </div>;
}

export function CasePanes({ record, access, version, initial, lifecycle }: { record: UseCaseRecord; access: DomainAccess; version: string; initial: PaneId; lifecycle: number | null }) {
  const showActuals = access.financeRead && (lifecycle === LIVE || lifecycle === IN_BUILD);
  const [pane, setPane] = useState<PaneId>(initial === 'actuals' && !showActuals ? 'value' : initial);
  const [notes, setNotes] = useState<CaseNote[]>([]);
  const [events, setEvents] = useState<CaseActivity[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const [noteRows, eventRows] = await Promise.allSettled([loadCaseNotes(record.id), loadCaseActivity(record.id)]);
    if (noteRows.status === 'fulfilled') setNotes(noteRows.value);
    if (eventRows.status === 'fulfilled') setEvents(eventRows.value);
    setError(noteRows.status === 'rejected' || eventRows.status === 'rejected' ? 'Some notes or activity could not be loaded. Refresh to try again.' : '');
  }, [record.id]);
  useEffect(() => { void Promise.resolve().then(load); }, [load, version]);
  useEffect(() => onCaseActivity(id => { if (id === record.id) void load(); }), [load, record.id]);
  const entries = timeline(events, notes);
  const canWrite = (team: NoteTeam) => team === 'platform' ? access.platformEdit : team === 'security' ? access.securityEdit : access.financeEdit;
  const tabs: { id: PaneId; label: string; icon: GlyphName; badge?: number }[] = [
    { id: 'case', label: 'Case', icon: 'cases' }, { id: 'value', label: 'Value', icon: 'value' },
    ...(showActuals ? [{ id: 'actuals' as const, label: 'Actuals', icon: 'check' as GlyphName }] : []),
    { id: 'notes', label: 'Notes', icon: 'outcome', badge: notes.length }, { id: 'activity', label: 'Activity', icon: 'list', badge: entries.length },
  ];
  return <section className="cw-context" aria-label="Case details">
    <div className="cw-ptabs" role="tablist" aria-label="Case details">{tabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={pane === tab.id} onClick={() => setPane(tab.id)}><Glyph name={tab.icon} /><span>{tab.label}</span>{tab.badge ? <i aria-label={`${tab.badge} items`}>{tab.badge}</i> : null}</button>)}</div>
    {error && <p className="cw-callout" role="status">{error}</p>}
    {pane === 'case' ? <CasePane record={record} /> : pane === 'value' ? <ValuePane record={record} access={access} /> : pane === 'actuals' && showActuals ? <ActualsPane record={record} access={access} lifecycle={lifecycle} /> : pane === 'notes' ? <NotesPane notes={notes} canWrite={canWrite} add={async (team, text) => { await addCaseNote(record.id, team, text); await load(); }} /> : <ActivityPane entries={entries} />}
  </section>;
}
