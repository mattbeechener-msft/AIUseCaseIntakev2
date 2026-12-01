import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { UseCaseRecord } from '../domain';
import { Glyph, type GlyphName } from './Icons';
import { financialCases, loadFinance, saveFinancialCase, saveOutcome, saveRates, type FinanceData } from './data';
import { DEFAULT_REVIEW_MONTHS, acceptedOutcomes, currentMonth, forecast, monthlyAverage, portfolio, realizedCase, realizedSummary, reviewAfter, reviewStatus, usableHours, years, type ActualsReview, type BusinessOutcome, type FinancialCase, type OrganizationRates, type RealizedCase, type Scenario } from './finance';
import { saveActualsReview } from './guidedData';
import { describeSaveProblem, type SaveProblem } from './redesign/saveProblem';
import { SaveProblemDialog } from './redesign/SaveProblemDialog';
import './v2.css';
import { inDataset, isDemo, type PortfolioDataset } from './demoScope';
import type { DomainAccess } from './access';
import { AssessmentJourney } from './AssessmentJourney';
import { formatMoney as money, formatFinancialCount as count, formatUnitPrice } from '../components/viewUtils';
import { VALUE_TYPES, VALUE_TYPE_HINTS, estimateValueType, type ValueType } from './redesign/valueType';
import { baseCurrency, defaultCreditPrice } from './currencyDefaults';
import { MoneyValue, NotAvailable, PercentValue } from './NotAvailable';
import { CAPACITY_TIP, CASH_TIP, HOURS_TIP, INVESTMENT_TIP, LICENSING_HELP, NO_CASH_TIP, PAYBACK_NOT_REACHED, PROJECT_ACTUAL_TIP, actualsTip, attainmentTip, caseTip, cashRoiTip, paybackTip, portfolioCashRoiTip, portfolioTip, realizedTip } from './unavailableTips';
import { financeSkipped } from './workspaceStore';

const pct = (value: number | null) => value === null ? 'Not available' : `${(value * 100).toFixed(1)}%`;
const sign = (value: number | null) => value === null ? '' : value < 0 ? 'v2-negative' : 'v2-positive';
const focusLabels = { efficiency: 'Time & cost savings', outcomes: 'Other outcomes', mixed: 'Mixed value' };
const focusText = (item: FinancialCase) => item.focusConfirmed === false ? 'Not yet classified' : focusLabels[item.focus];
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The operation could not be confirmed. Refresh before retrying.';
const monthName = (month: string | null | undefined) => month ? new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`)) : '';
function reviewDueText(due: ReturnType<typeof reviewStatus>, value: RealizedCase): string {
  if (due.state === 'no-go-live') return 'Live, but no go-live month is recorded. Ask Solutioning to confirm it.';
  if (due.state === 'recorded') return 'Review recorded; the actual project cost is still needed.';
  return `${due.overdue ? 'Overdue since' : 'Due'} ${monthName(due.dueMonth)}${value.source === 'monthly' ? `. Pre-filled from ${value.months} validated monthly check-in${value.months === 1 ? '' : 's'}` : ''}.`;
}

export function Numeric({ label, value, change, hint, currency, required = false, max = 1e12, step = 0.01, disabled = false }: { label: string; value: number | null; change: (value: number | null) => void; hint?: string; currency?: string; required?: boolean; max?: number; step?: number; disabled?: boolean }) {
  return <label className="v2-field"><span><Glyph name={currency ? 'cash' : 'clock'} />{label}</span><div className={currency ? 'v2-money' : ''}><input type="number" min="0" max={max} step={step} value={value ?? ''} required={required} disabled={disabled} aria-label={`${label}${currency ? ` (${currency})` : ''}`} onChange={event => change(event.target.value === '' ? null : event.target.valueAsNumber)} />{currency && <small>{currency}</small>}</div>{hint && <small>{hint}</small>}</label>;
}
function Head({ icon, title, text }: { icon: GlyphName; title: string; text?: string }) {
  return <div className="v2-section-head"><h3><Glyph name={icon} />{title}</h3>{text && <p>{text}</p>}</div>;
}
function Bars({ cost, benefit, capacity, cash, currency, tip }: { cost: number | null; benefit: number | null; capacity: number | null; cash: number | null; currency: string; tip: string }) {
  if (cost === null || benefit === null) return <p className="muted"><NotAvailable label="Complete cost and benefit inputs to see the comparison." tip={tip} /></p>;
  const max = Math.max(1, cost, benefit);
  return <div className="v2-bars"><div><span>Cost</span><i aria-hidden="true"><b className="v2-bar-cost" style={{ width: `${cost / max * 100}%` }} /></i><strong>{money(cost, currency)}</strong></div><div><span>Benefit</span><i aria-hidden="true"><b style={{ width: `${(capacity ?? 0) / max * 100}%` }} /><b className="v2-bar-cash" style={{ width: `${(cash ?? 0) / max * 100}%` }} /></i><strong>{money(benefit, currency)}</strong></div></div>;
}

export function ValueWorkspace({ records, access, initialId, initialDataset = 'all', settings = false, refreshed, dirtyChanged, openSecurity, openPlatform, openReviewCase }: { records: UseCaseRecord[]; access: DomainAccess; initialId?: string | null; initialDataset?: PortfolioDataset; settings?: boolean; refreshed: () => Promise<void>; dirtyChanged: (value: boolean) => void; openSecurity?: (id: string) => void; openPlatform?: (id: string) => void; openReviewCase?: (id: string) => void }) {
  const [data, setData] = useState<FinanceData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const [dirty, setDirty] = useState(false);
  const [reviewDirty, setReviewDirty] = useState(false);
  const initialized = useRef(false);
  const [revision, setRevision] = useState(0);
  const [recordTab, setRecordTab] = useState<'case' | 'actuals'>('case');
  const [notice, setNotice] = useState('');
  const reload = useCallback(async () => {
    if (!initialized.current) setLoading(true);
    setError('');
    try { setData(await loadFinance()); initialized.current = true; setRevision(value => value + 1); }
    catch (error) { setError(errorMessage(error)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void Promise.resolve().then(reload); }, [reload]);
  function edited(value: boolean) { setDirty(value); dirtyChanged(value || reviewDirty); }
  function reviewEdited(value: boolean) { setReviewDirty(value); dirtyChanged(value || dirty); }
  function navigate(id: string | null, nextTab: 'case' | 'actuals' = 'case') {
    if ((dirty || reviewDirty) && !window.confirm('Discard unsaved financial or review entries?')) return;
    setDirty(false); setReviewDirty(false); dirtyChanged(false);
    if (id && nextTab === 'case' && openReviewCase) { openReviewCase(id); return; }
    setNotice(''); setRecordTab(nextTab); setSelected(id);
  }
  async function saved() { edited(false); await refreshed(); await reload(); setNotice('Changes saved in Dataverse.'); }
  if (loading) return <section className="panel">Loading financial records...</section>;
  if (error || !data) return <section className="panel error"><h2>Value & ROI could not load</h2><p role="alert">{error || 'Financial data is unavailable.'}</p><p>Verify that the v2 extension and table privileges are installed. No sample figures have been substituted.</p><button className="btn" onClick={() => void reload()}>Retry</button></section>;
  if (settings || !data.configuration) return <div className="v2 stack">{notice && <p role="status">{notice}</p>}<Settings key={revision} data={data} records={records} editable={access.financeSettings} saved={saved} edited={edited} /></div>;
  const rates = data.configuration;
  const items = financialCases(records, data);
  const item = items.find(item => item.id === selected);
  const licensingGap = items.filter(row => row.licensingOverride === null && (row.template === 'workflow' ? rates.workflowLicensing : rates.agentLicensing) === null).length;
  return <div className="stack v2">
    {!access.financeEdit && <p className="v2-notice">Read-only finance access. Assumptions, project costs, post-go-live reviews and outcome notes can only be changed by the finance domain.</p>}
    {!rates.reviewed && <div className="v2-notice"><Glyph name="alert" /><span>Finance has not confirmed organization defaults. These are preliminary business cases, not approved product prices or realized savings.</span></div>}
    {!selected && licensingGap > 0 && <div className="v2-notice"><Glyph name="alert" /><span>No organization licensing default is set for {[rates.agentLicensing === null && 'agents', rates.workflowLicensing === null && 'workflows'].filter(Boolean).join(' or ')}, so ROI is <NotAvailable tip={LICENSING_HELP} /> on {licensingGap} business case{licensingGap === 1 ? '' : 's'}. Set the default in Configuration › Finance defaults, or enter licensing on each case in Finance › Running costs (0 if it is already covered).</span></div>}
    {notice && <p role="status">{notice}</p>}
    <div hidden={!!selected}><Dashboard items={items} rates={rates} initialDataset={initialDataset} open={navigate} /></div>
    {selected && item && !openReviewCase && <AssessmentJourney key={item.id} useCaseId={item.id} access={access} reviewDomain="finance" dirtyChanged={reviewEdited} openSecurity={openSecurity ? () => openSecurity(item.id) : undefined} openPlatform={openPlatform ? () => openPlatform(item.id) : undefined} />}
    {selected && (item ? <Estimate key={`${item.id}-${revision}`} access={access} initialTab={recordTab} tabChanged={setRecordTab} item={item} rates={rates} saved={saved} edited={edited} back={() => navigate(null)} /> : <section className="panel"><p role="alert">This initiative is not in the current financial scope. Declined ideas remain in Use cases.</p><button className="btn" onClick={() => navigate(null)}>Back to value overview</button></section>)}
  </div>;
}

function Settings({ data, records, editable, saved, edited }: { data: FinanceData; records: UseCaseRecord[]; editable: boolean; saved: () => Promise<void>; edited: (value: boolean) => void }) {
  const first = baseCurrency(data.currencies);
  const [rates, setRates] = useState<OrganizationRates>(() => data.configuration ?? {
    id: '', currency: first?.isocurrencycode ?? '', currencyId: first?.transactioncurrencyid ?? '',
    hourlyRate: 75, agentLicensing: null, workflowLicensing: null, creditCostPer1000: defaultCreditPrice(first?.isocurrencycode),
    workingWeeks: 46, conservativeReduction: 25, ambitiousIncrease: 25, reviewed: false, reviewMonths: DEFAULT_REVIEW_MONTHS,
  });
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  function change<K extends keyof OrganizationRates>(key: K, value: OrganizationRates[K]) { setRates(previous => ({ ...previous, [key]: value })); edited(true); }
  const items = (() => { try { return financialCases(records, data); } catch { return []; } })();
  const unlicensed = (template: 'agent' | 'workflow') => items.filter(item => item.template === template && item.licensingOverride === null).length;
  const unlicensedText = (template: 'agent' | 'workflow') => { const n = unlicensed(template); return `${n} ${template} case${n === 1 ? '' : 's'}`; };
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try { if (!editable) throw new Error('Your role has read-only access to organization finance assumptions.'); await saveRates(rates, data.configuration); }
    catch (error) { setMessage(errorMessage(error)); setBusy(false); return; }
    setMessage('Organization assumptions saved in Dataverse. Business cases recalculate in the background (about 2 minutes); historical observations are unchanged.');
    // The write is done; refreshing every case takes longer, so it no longer holds the button. A first save waits for its new row id.
    if (!rates.id) { await saved().catch(() => undefined); setBusy(false); return; }
    setBusy(false); edited(false); void saved().catch(() => undefined);
  }
  return <div className="v2 stack"><header className="pageHead"><div><p className="eyebrow">VERSION 2 / FINANCE CONFIGURATION</p><h2>Easy to set up. Easy to maintain.</h2><p className="muted">A finance-approved employee rate and small initiative defaults. Not a licensing engine.</p></div></header><form className="panel" onSubmit={event => void submit(event)}><fieldset className="domain-fieldset" disabled={!editable}>
    <Head icon="settings" title="Organization defaults" text="Configuration is shared in Dataverse. Saving requires finance-configuration privileges." />
    <div className="v2-form-grid">
      <label className="v2-field"><span>Reporting currency</span><select value={rates.currencyId} required disabled={!!data.configuration} onChange={event => { const currency = data.currencies.find(item => item.transactioncurrencyid === event.target.value); if (currency) { if (rates.creditCostPer1000 === defaultCreditPrice(rates.currency)) change('creditCostPer1000', defaultCreditPrice(currency.isocurrencycode)); change('currencyId', currency.transactioncurrencyid); change('currency', currency.isocurrencycode); } }}><option value="">Choose currency</option>{data.currencies.map(currency => <option key={currency.transactioncurrencyid} value={currency.transactioncurrencyid}>{currency.isocurrencycode} / {currency.currencyname}</option>)}</select><small>{data.configuration ? 'Currency changes require a separate approved migration, not relabelling amounts.' : 'Defaults to your organization\'s base currency.'}</small></label>
      <Numeric label="Weighted loaded employee cost / hour" value={rates.hourlyRate} currency={rates.currency} change={value => change('hourlyRate', value)} hint="Illustrative starting point: 75. Finance must validate the blended rate." />
      <Numeric label="Agent initiative monthly licensing default" value={rates.agentLicensing} currency={rates.currency} change={value => change('agentLicensing', value)} hint={`Agreed initiative amount/shared portion, not a Microsoft list price.${rates.agentLicensing === null ? ` While blank, ROI is Not available for ${unlicensedText('agent')} without their own licensing.` : ''}`} />
      <Numeric label="Workflow monthly licensing default" value={rates.workflowLicensing} currency={rates.currency} change={value => change('workflowLicensing', value)} hint={rates.workflowLicensing === null ? `While blank, ROI is Not available for ${unlicensedText('workflow')} without their own licensing.` : undefined} />
      <Numeric label="Price per 1,000 Copilot Credits" value={rates.creditCostPer1000} currency={rates.currency} step={0.01} change={value => change('creditCostPer1000', value)} hint={`Editable planning assumption, not a licensing quote.${rates.creditCostPer1000 === null ? '' : ` Equals ${formatUnitPrice(rates.creditCostPer1000 / 1000, rates.currency)} per credit.`}`} />
      <Numeric label="Effective working weeks / year" value={rates.workingWeeks} max={52} required change={value => change('workingWeeks', value ?? 0)} />
      <Numeric label="Conservative time reduction (%)" value={rates.conservativeReduction} max={100} required change={value => change('conservativeReduction', value ?? 0)} />
      <Numeric label="Ambitious time increase (%)" value={rates.ambitiousIncrease} max={100} required change={value => change('ambitiousIncrease', value ?? 0)} />
      <Numeric label="Post-go-live review after (months)" value={rates.reviewMonths ?? DEFAULT_REVIEW_MONTHS} max={24} step={1} required change={value => change('reviewMonths', value)} hint="Finance records one review of the real figures this many months after a case goes live, and gets one reminder then." />
    </div><label className="v2-check"><input type="checkbox" checked={rates.reviewed} onChange={event => change('reviewed', event.target.checked)} />Finance has reviewed these assumptions. They are not product entitlements.</label>
    <p className="v2-notice">No shared-pool calculator, support packages, gross-revenue valuation or forecasting automation is required.</p>
    {message && <p role="status">{message}</p>}<button className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save organization defaults'}</button>
  </fieldset></form></div>;
}

function Dashboard({ items, rates, open, initialDataset }: { items: FinancialCase[]; rates: OrganizationRates; open: (id: string | null, tab?: 'case' | 'actuals') => void; initialDataset: PortfolioDataset }) {
  const [dataset, setDataset] = useState<PortfolioDataset>(initialDataset);
  const [department, setDepartment] = useState('all'); const [scope, setScope] = useState('all');
  const [scenario, setScenario] = useState<Scenario>('base'); const [actualMode, setActualMode] = useState(false);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('roi'); const [page, setPage] = useState(1);
  const [kind, setKind] = useState<'all' | ValueType>('all');
  const cohort = items.filter(item => inDataset(item.cohort, dataset));
  const selected = cohort.filter(item => (department === 'all' || item.department === department) && (scope === 'all' || item.status === scope) && (kind === 'all' || estimateValueType(item, rates) === kind));
  const projected = portfolio(selected, rates, scenario);
  const actual = realizedSummary(selected, rates);
  const value = actualMode ? actual : projected;
  const rows = actualMode ? actual.rows : projected.rows;
  // Cash ranks leave out redeployable-time value: they show the hard-dollar return.
  const rank = (value: { roi: number | null; net: number | null; cash: number | null; cashRoi: number | null }) => sort === 'roi' ? value.roi : sort === 'cashRoi' ? value.cashRoi : sort === 'cash' ? value.cash : value.net;
  const cashRanked = sort === 'cashRoi' || sort === 'cash';
  const ranked = [...rows].sort((a, b) => {
    const av = rank(a.value); const bv = rank(b.value);
    return av === null ? bv === null ? a.item.title.localeCompare(b.item.title) : 1 : bv === null ? -1 : bv - av;
  });
  const dueRows = actual.rows.map(row => ({ ...row, due: reviewStatus(row.item, rates) })).filter(row => row.due.state === 'due' || row.due.state === 'no-go-live' || (row.due.state === 'recorded' && !row.value.investmentKnown));
  const departments = [...new Set(selected.map(item => item.department))].map(name => {
    const group = selected.filter(item => item.department === name);
    if (actualMode) { const value = realizedSummary(group, rates); return { name, value, tip: realizedTip(value) }; }
    return { name, value: portfolio(group, rates, scenario), tip: portfolioTip(group, rates) };
  }).sort((a, b) => (b.value.roi ?? -Infinity) - (a.value.roi ?? -Infinity));
  const list = selected.filter(item => [item.title, item.number, item.department].join(' ').toLowerCase().includes(search.toLowerCase()));
  const pages = Math.max(1, Math.ceil(list.length / 10)); const selectedPage = Math.min(page, pages);
  const focusCounts = [...Object.entries(focusLabels).map(([key, label]) => ({ key, label, count: selected.filter(item => item.focusConfirmed !== false && item.focus === key).length })), { key: 'unknown', label: 'Not yet classified', count: selected.filter(item => item.focusConfirmed === false).length }];
  const denominator = Math.max(1, ...departments.map(row => Math.abs(row.value.roi ?? 0)));
  const hasRows = rows.length > 0;
  const cur = rates.currency;
  // Every blank figure says why: the inputs a forecast still needs, or the review a realized figure still needs.
  const viewTip = actualMode ? realizedTip(actual) : portfolioTip(selected, rates);
  const cashViewTip = value.cash !== null && value.cash <= 0 ? portfolioCashRoiTip(selected, rates, value.cash) : viewTip;
  const viewPaybackTip = projected.project !== null && projected.benefit !== null && projected.operating !== null ? PAYBACK_NOT_REACHED : viewTip;
  const realizedRowTip = (item: FinancialCase, row: RealizedCase) => actualsTip(row, item.goLiveMonth, reviewStatus(item, rates));
  const rowTip = (item: FinancialCase, row: typeof rows[number]['value']) => 'source' in row ? realizedRowTip(item, row) : caseTip(item, rates, financeSkipped(item.id));
  const rowCashTip = (item: FinancialCase, row: typeof rows[number]['value']) => 'source' in row ? (row.complete && (row.cash ?? 0) <= 0 ? NO_CASH_TIP : realizedRowTip(item, row)) : cashRoiTip(item, rates, financeSkipped(item.id));
  const investmentTip = (item: FinancialCase) => financeSkipped(item.id) ? caseTip(item, rates, true) : INVESTMENT_TIP;
  const amount = (shown: number | null, tip: string, compact = false) => <MoneyValue value={shown} currency={cur} tip={tip} compact={compact} />;
  const metric = (icon: GlyphName, label: string, shown: number | null, note: string, net = false) => <article className={`panel v2-kpi ${net ? 'v2-net' : ''}`}><h3><Glyph name={icon} />{label}</h3><strong className={net ? sign(shown) : ''}>{hasRows ? amount(shown, viewTip, true) : '--'}</strong><p>{note}</p></article>;
  return <><header className="pageHead"><div><p className="eyebrow">VERSION 2 / VALUE & ROI</p><h2>Value promised. Value demonstrated.</h2><p className="muted">{dataset === 'demo' ? 'Programme portfolio' : 'All initiatives'} / {rates.currency}. Planning assumptions and post-go-live reviews.</p></div></header>
    <section className="panel v2-controls"><div className="v2-toolbar">
      {items.some(item => isDemo(item.cohort)) && <label className="v2-field"><span>Portfolio</span><select aria-label="Reporting portfolio" value={dataset} onChange={event => { setDataset(event.target.value === 'demo' ? 'demo' : 'all'); setDepartment('all'); setScope('all'); setSearch(''); setPage(1); }}><option value="all">All initiatives</option><option value="demo">Programme portfolio</option></select></label>}
      <label className="v2-field"><span>Department</span><select value={department} onChange={event => { setDepartment(event.target.value); setPage(1); }}><option value="all">All departments</option>{[...new Set(cohort.map(item => item.department))].sort().map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="v2-field"><span>Scope</span><select value={scope} onChange={event => { setScope(event.target.value); setPage(1); }}><option value="all">All active requests</option><option>Live</option><option>Approved</option><option>In build</option></select></label>
      <label className="v2-field"><span>Value type</span><select aria-label="Value type" value={kind} title={kind === 'all' ? 'Every kind of return' : VALUE_TYPE_HINTS[kind]} onChange={event => { setKind(event.target.value as 'all' | ValueType); setPage(1); }}><option value="all">All value types</option>{VALUE_TYPES.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
      <div className="v2-segment" role="group" aria-label="Financial reporting basis"><button type="button" aria-pressed={!actualMode} onClick={() => setActualMode(false)}><Glyph name="value" />Forecasted</button>      <button type="button" aria-pressed={actualMode} onClick={() => setActualMode(true)}><Glyph name="check" />Realized</button></div></div>
      <div className="v2-scenario"><strong>Planning scenario</strong><div><input type="range" min="0" max="2" step="1" value={['conservative', 'base', 'ambitious'].indexOf(scenario)} disabled={actualMode} aria-label="Planning scenario" aria-valuetext={scenario} onChange={event => setScenario(event.target.value === '0' ? 'conservative' : event.target.value === '2' ? 'ambitious' : 'base')} /><div className="v2-scenario-labels"><span>Conservative</span><b>Base</b><span>Ambitious</span></div></div><small>Time-only sensitivity. Base uses entered usable hours. Costs, cash savings and actuals never change.</small></div>
    </section>
    <p className="muted">{actualMode ? `${actual.measured}/${actual.live} live use cases measured (${actual.recorded} post-go-live review${actual.recorded === 1 ? '' : 's'} recorded): a typical month × 12, against the first-year forecast.` : `${projected.modeled}/${selected.length} complete first-year business cases. Unknown budgets prevent a full portfolio ROI.`}</p>
    <div className="v2-kpis">{metric('value', actualMode ? 'Realized annual economic benefit' : 'Estimated annual economic benefit', value.benefit, actualMode ? 'Capacity value + cashable benefits from the post-go-live reviews.' : 'Capacity value + cashable benefits. Forecasts are not realized savings.')}{metric('cost', actualMode ? 'First-year actual cost' : 'First-year total cost', value.cost, actualMode ? 'Actual project cost + a year of running costs.' : 'One-time project cost + operating costs; missing observations stay missing.')}{metric('value', actualMode ? 'Realized first-year net value' : 'Estimated first-year net value', value.net, 'Economic benefit minus project and operating costs.', true)}<article className="panel v2-kpi"><h3><Glyph name="matrix" />{actualMode ? 'Realized first-year' : 'First-year'} economic ROI</h3><strong className={sign(value.roi)}>{hasRows ? <PercentValue value={value.roi} tip={viewTip} /> : '--'}</strong><p>Cash-only ROI: <PercentValue value={value.cashRoi} tip={cashViewTip} />. Percentages are not averaged.</p></article></div>
    <div className="v2-context">
      <div><strong>{hasRows ? `${count(value.hours)} h` : '--'}</strong><span>{actualMode ? 'Realized annual staff capacity / measured cases' : 'Annual redeployable staff capacity'}</span>{!actualMode && <small>{projected.hoursCovered}/{selected.length} initiatives have time estimates.</small>}</div>
      <div><strong>{hasRows ? amount(value.capacity, actualMode ? viewTip : CAPACITY_TIP, true) : '--'}</strong><span>{actualMode ? 'Realized annual' : 'Known annual'} staff-capacity value</span><small>Hours x {actualMode ? 'the employee cost per hour in each review' : <>finance rates / weighted {amount(projected.weightedHourlyRate, CAPACITY_TIP)}/hour</>}.</small>{!actualMode && <small>{projected.capacityCovered}/{selected.length} initiatives valued; missing time/rates are excluded, not assumed zero.</small>}</div>
      <div><strong>{hasRows ? amount(value.cash, viewTip, true) : '--'}</strong><span>{actualMode ? 'Realized annual' : 'Annual'} cashable benefit</span></div>
      <div><strong>{actualMode ? `${actual.recorded}/${actual.live}` : projected.payback === null ? <NotAvailable label="Not established" tip={viewPaybackTip} /> : `${projected.payback.toFixed(1)} months`}</strong><span>{actualMode ? 'Post-go-live reviews recorded' : 'Economic payback / steady-state model'}</span></div>
    </div>
    <div className="v2-notice"><Glyph name={value.cashRoi === null || value.cashRoi < 0 ? 'alert' : 'check'} /><span><b>{value.cashRoi !== null && value.cashRoi < 0 && (value.net ?? 0) > 0 ? 'Capacity-led business case.' : 'Capacity is not cash.'}</b> Cashable savings and redeployable time are separate. Other outcomes are not automatically monetized. Positive ROI is not security or funding approval.</span></div>
    <section className="panel"><Head icon="cost" title="How the net value is calculated" /><div className="v2-equation">{[['Economic benefit', value.benefit], ['Minus one-time project cost', value.project], ['Minus operating cost', value.operating], ['Equals net economic value', value.net]].map(([label, figure]) => <div key={String(label)}><span>{label}</span><strong>{amount(typeof figure === 'number' ? figure : null, viewTip)}</strong></div>)}</div></section>
    <div className="v2-two"><section className="panel"><Head icon="value" title={actualMode ? 'Measured use-case ROI' : 'Highest proposed ROI'} text="Cost versus benefit, with the net benefit clearly separated." /><select aria-label="Rank use cases" value={sort} onChange={event => setSort(event.target.value)}><option value="roi">Highest ROI %</option><option value="net">Highest net benefit</option><option value="cashRoi">Highest cash ROI % (excludes redeployable hours)</option><option value="cash">Highest cash benefit</option></select><p className="v2-legend">Grey: cost / Blue: capacity value / Green: cashable benefit</p>{ranked.slice(0, 6).map(({ item, value }) => { const tip = rowTip(item, value); const cashTip = rowCashTip(item, value); return <article key={item.id} className="v2-ranked"><div className="v2-toolbar"><button className="v2-link" onClick={() => open(item.id)}>{item.title}</button><strong className={sign(cashRanked ? value.cashRoi : value.roi)}>{cashRanked ? <>Cash <PercentValue value={value.cashRoi} tip={cashTip} /></> : <PercentValue value={value.roi} tip={tip} />}</strong></div><small>{item.department} / {estimateValueType(item, rates)} / {cashRanked ? <>cash {amount(value.cash, financeSkipped(item.id) ? tip : CASH_TIP, true)}, total ROI <PercentValue value={value.roi} tip={tip} /></> : focusText(item)}</small><Bars cost={value.complete ? value.cost : null} benefit={value.complete ? value.benefit : null} capacity={value.capacity} cash={value.cash} currency={cur} tip={tip} /><strong className={`v2-net-number ${sign(value.net)}`}>{amount(value.net, tip)}</strong><small>Net {actualMode ? 'realized' : 'first-year'} benefit / project cost {amount(value.project, item.investment === null ? investmentTip(item) : tip)}</small></article>; })}</section>
      <section className="panel"><Head icon="people" title="Department ROI" text="Ratio of department totals; never averaged percentages." />{departments.map(row => <article className="v2-ranked" key={row.name}><div className="v2-toolbar"><b>{row.name}</b><strong className={sign(row.value.roi)}><PercentValue value={row.value.roi} tip={row.tip} /></strong></div><div className="v2-track"><span className={row.value.roi !== null && row.value.roi < 0 ? 'v2-fill-negative' : ''} style={{ width: `${Math.abs(row.value.roi ?? 0) / denominator * 100}%` }} /></div><small>Net economic benefit {amount(row.value.net, row.tip)}</small></article>)}<p className="muted">Realized ROI covers live cases with a post-go-live review and the actual project cost, and includes that cost.</p></section></div>
    <div className="v2-two"><CostMatrix items={selected} rates={rates} scenario={actualMode ? 'base' : scenario} open={open} /><section className="panel"><Head icon="cost" title="One-time project investment" text="One project-cost amount per initiative, forecast and recorded actual." /><div className="v2-table"><table><thead><tr><th>Initiative</th><th>Forecast</th><th>Recorded actual</th></tr></thead><tbody>{selected.map(item => <tr key={item.id}><td><button className="v2-link" onClick={() => open(item.id)}>{item.title}</button></td><td>{amount(item.investment, investmentTip(item))}</td><td>{item.actualInvestment === null ? <NotAvailable label="Not reported" tip={PROJECT_ACTUAL_TIP} /> : money(item.actualInvestment, cur)}<small>{item.actualInvestmentMonth || (item.actualInvestment === 0 ? 'Confirmed zero' : 'Incurred month not recorded')}</small></td></tr>)}</tbody></table></div><p className="muted">Realized ROI uses the recorded actual. Unreported costs are not assumed zero.</p></section></div>
    <div className="v2-two"><section className="panel"><Head icon="value" title="The value pipeline" text="Annual forecast targets, not amounts added to realized benefits." /><div className="v2-stages">{[['In review', ['Draft', 'Submitted', 'In review', 'Needs info']], ['Approved / in build', ['Approved', 'In build']], ['Live', ['Live']]].map(([label, statuses]) => { const group = selected.filter(item => typeof statuses !== 'string' && statuses.includes(item.status)); const p = portfolio(group, rates, actualMode ? 'base' : scenario); return <div key={String(label)}><strong>{group.length}</strong><h4>{label}</h4><b>{amount(p.benefit, group.length ? portfolioTip(group, rates) : 'No use cases at this stage in the current view.', true)}</b><small>Annual economic benefit target</small></div>; })}</div></section>
      <section className="panel"><Head icon="check" title="Is the value showing up?" text="Realized annual benefit from the post-go-live reviews versus the Base forecast for the same use cases." /><div className="v2-context"><div><strong>{actual.measured ? money(actual.benefit, rates.currency, true) : '--'}</strong><span>Realized annual economic benefit</span></div><div><strong>{actual.attainment === null ? <NotAvailable label="Not yet assessable" tip={attainmentTip(actual)} /> : pct(actual.attainment)}</strong><span>Benefit realization against current Base</span></div></div><p>Base forecast for the measured use cases: {amount(actual.target, actual.measured ? portfolioTip(actual.rows.filter(row => row.value.complete).map(row => row.item), rates) : attainmentTip(actual))} / {actual.measured}/{actual.live} live use cases measured.</p><p className="muted">A case still waiting for its review is not zero performance. This is not a locked approval baseline.</p></section></div>
    <div className="v2-two"><section className="panel"><Head icon="outcome" title="What are we investing for?" /><div className="v2-focus-chart" role="img" aria-label={focusCounts.map(row => `${row.label}: ${row.count}`).join(', ')}>{focusCounts.map(row => <div key={row.key}><span>{row.label}</span><div className="v2-track"><span style={{ width: `${row.count / Math.max(1, selected.length) * 100}%` }} /></div><b>{row.count}</b></div>)}</div><p className="muted">An outcome-led case may still release capacity. Its service/NSAT/revenue goals stay outside financial ROI.</p></section><section className="panel"><Head icon="outcome" title="Beyond time and cost" text="Optional business outcomes / outside ROI" />{selected.flatMap(item => acceptedOutcomes(item.outcomes).map(outcome => <article className="v2-ranked" key={outcome.id}><button className="v2-link" onClick={() => open(item.id)}>{item.title}</button><h4>{outcome.name}</h4><p>{outcome.baselineTarget}</p><p>{outcome.latest || 'Not yet measured'}</p><small>{outcome.ownerEvidence}</small></article>))}</section></div>
    <section className="panel v2-action"><Head icon="alert" title="Post-go-live reviews due" text={`Finance records one review per live use case, ${reviewAfter(rates)} months after go-live: a typical month's real figures.`} />{dueRows.length ? dueRows.map(({ item, value, due }) => <article className="v2-toolbar v2-ranked" key={item.id}><div><b>{item.title}</b><p>{item.department} / {reviewDueText(due, value)}</p></div><button className="btn" onClick={() => open(item.id, 'actuals')}>{due.state === 'recorded' ? 'Add project cost' : 'Record review'}</button></article>) : <p>No post-go-live reviews are due in this scope.</p>}</section>
    <section className="panel"><Head icon="value" title="Initiative business-case inbox" /><input type="search" placeholder="Search title, ID or department" aria-label="Search financial initiatives" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /><InitiativeTable items={list} rates={rates} scenario={actualMode ? 'base' : scenario} page={selectedPage} open={open} /><div className="v2-toolbar"><span>Page {selectedPage} of {pages} / {list.length} cases</span><button className="btn" disabled={selectedPage === 1} onClick={() => setPage(selectedPage - 1)}>Previous</button><button className="btn" disabled={selectedPage === pages} onClick={() => setPage(selectedPage + 1)}>Next</button></div></section>
  </>;
}

type TableKey = 'title' | 'valueType' | 'hours' | 'cash' | 'roi' | 'cashRoi';
const TABLE_COLUMNS: { key: TableKey; label: string; hint?: string }[] = [
  { key: 'title', label: 'Initiative' }, { key: 'valueType', label: 'Value type', hint: 'What kind of return the case is for' },
  { key: 'hours', label: 'Hours / month' }, { key: 'cash', label: 'Cash / yr', hint: 'Cash savings a year, not redeployable time' },
  { key: 'roi', label: 'ROI' }, { key: 'cashRoi', label: 'Cash ROI', hint: 'First-year ROI from cash savings alone, excluding redeployable hours' },
];

/** Business cases with sortable value columns; empty values always sort last. */
function InitiativeTable({ items, rates, scenario, page, open }: { items: FinancialCase[]; rates: OrganizationRates; scenario: Scenario; page: number; open: (id: string) => void }) {
  const [order, setOrder] = useState<{ key: TableKey; dir: 1 | -1 }>({ key: 'roi', dir: -1 });
  const rows = items.map(item => ({ item, value: forecast(item, rates, scenario), type: estimateValueType(item, rates) }));
  const key = (row: typeof rows[number]): string | number | null => order.key === 'title' ? row.item.title.toLowerCase() : order.key === 'valueType' ? VALUE_TYPES.indexOf(row.type) : order.key === 'hours' ? usableHours(row.item) : order.key === 'cash' ? row.value.cash : order.key === 'roi' ? row.value.roi : row.value.cashRoi;
  const sorted = [...rows].sort((a, b) => { const left = key(a); const right = key(b); if (left === right) return a.item.title.localeCompare(b.item.title); if (left === null) return 1; if (right === null) return -1; return (left < right ? -1 : 1) * order.dir; });
  const toggle = (next: TableKey) => setOrder(previous => ({ key: next, dir: previous.key === next ? (previous.dir === 1 ? -1 : 1) : next === 'title' || next === 'valueType' ? 1 : -1 }));
  return <div className="v2-table"><table><thead><tr>{TABLE_COLUMNS.map(column => <th key={column.key} aria-sort={order.key === column.key ? (order.dir === 1 ? 'ascending' : 'descending') : 'none'}><button type="button" className="v2-sort" title={column.hint ?? `Sort by ${column.label}`} onClick={() => toggle(column.key)}>{column.label}<i aria-hidden="true">{order.key === column.key ? (order.dir === 1 ? ' ↑' : ' ↓') : ''}</i></button></th>)}</tr></thead>
    <tbody>{sorted.slice((page - 1) * 10, page * 10).map(({ item, value, type }) => <tr key={item.id}><td><button className="v2-link" onClick={() => open(item.id)}>{item.title}</button><small>{item.number} / {item.department} / {item.status}</small></td><td title={VALUE_TYPE_HINTS[type]}>{type}<small>{focusText(item)}</small></td><td>{usableHours(item) === null ? <NotAvailable label="--" tip={HOURS_TIP} /> : count(usableHours(item))}</td><td><MoneyValue value={value.cash} currency={rates.currency} tip={financeSkipped(item.id) ? caseTip(item, rates, true) : CASH_TIP} compact /></td><td className={sign(value.roi)}><PercentValue value={value.roi} tip={caseTip(item, rates, financeSkipped(item.id))} /></td><td className={sign(value.cashRoi)}><PercentValue value={value.cashRoi} tip={cashRoiTip(item, rates, financeSkipped(item.id))} /></td></tr>)}</tbody></table></div>;
}

function CostMatrix({ items, rates, scenario, open }: { items: FinancialCase[]; rates: OrganizationRates; scenario: Scenario; open: (id: string) => void }) {
  const rows = items.map(item => ({ item, value: forecast(item, rates, scenario) })).filter(row => row.value.project !== null && row.value.roi !== null);
  const maxCost = Math.max(1, ...rows.map(row => row.value.project ?? 0)) * 1.1;
  const minRoi = Math.min(0, ...rows.map(row => row.value.roi ?? 0)) - 0.1;
  const maxRoi = Math.max(0.1, ...rows.map(row => row.value.roi ?? 0)) + 0.1;
  return <section className="panel"><Head icon="matrix" title="Project cost vs proposed ROI" text="Forecast project cost is a rough effort proxy, not technical complexity." /><p className="muted">Higher proposed first-year ROI ↑</p><div className="v2-matrix" role="group" aria-label="Forecast project cost versus proposed ROI">{rows.map(({ item, value }, index) => <button key={item.id} type="button" style={{ left: `${5 + (value.project ?? 0) / maxCost * 90}%`, top: `${95 - ((value.roi ?? 0) - minRoi) / (maxRoi - minRoi) * 90}%` }} title={`${item.title}: project cost ${money(value.project, rates.currency)}, ROI ${pct(value.roi)}, net ${money(value.net, rates.currency)}`} aria-label={`Open ${item.title}: project cost ${money(value.project, rates.currency)}; ROI ${pct(value.roi)}`} onClick={() => open(item.id)}>{index + 1}</button>)}</div><p className="muted">One-time project cost / {rates.currency} →</p><details><summary>Browse all plotted use cases ({rows.length}/{items.length})</summary>{rows.map(({ item, value }, index) => <p key={item.id}><button className="v2-link" onClick={() => open(item.id)}>{index + 1}. {item.title}</button> / {money(value.project, rates.currency)} / {pct(value.roi)}</p>)}</details><p className="muted">Missing cost or zero cost denominators are excluded. Open the list when points overlap. Forecast-only / {scenario} time scenario / not an approval rule.</p></section>;
}

function Estimate({ item, access, rates, saved, edited, back, initialTab, tabChanged }: { item: FinancialCase; access: DomainAccess; rates: OrganizationRates; saved: () => Promise<void>; edited: (value: boolean) => void; back: () => void; initialTab: 'case' | 'actuals'; tabChanged: (value: 'case' | 'actuals') => void }) {
  const [draft, setDraft] = useState(item); const [tab, setTab] = useState<'case' | 'actuals'>(initialTab);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const [helperPeople, setHelperPeople] = useState<number | null>(10); const [helperWeekly, setHelperWeekly] = useState<number | null>(2);
  const result = forecast(item, rates); const [outcome, setOutcome] = useState<BusinessOutcome | null>(null);
  const tip = caseTip(item, rates);
  const amount = (shown: number | null, why = tip) => <MoneyValue value={shown} currency={rates.currency} tip={why} />;
  function change<K extends keyof FinancialCase>(key: K, value: FinancialCase[K]) { setDraft(previous => ({ ...previous, [key]: value })); setChanged(true); edited(true); }
  function switchTab(next: 'case' | 'actuals') {
    if (next === tab) return;
    if (changed && !window.confirm('Discard unsaved entries before switching section?')) return;
    setDraft(item); setOutcome(null); setChanged(false); edited(false); setTab(next); tabChanged(next);
  }
  async function run(operation: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { if (!access.financeEdit) throw new Error('Your role has read-only finance access.'); await operation(); await saved(); setMessage('Saved in Dataverse.'); }
    catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <><button type="button" className="btn" onClick={back}><Glyph name="back" />Back to value overview</button><header className="pageHead"><div><p className="eyebrow">{item.number} / {item.department}</p><h2>{item.title}</h2><p className="muted">{item.status} / {focusText(item)}</p></div></header><div className="v2-segment" role="group" aria-label="Financial record section"><button type="button" aria-pressed={tab === 'case'} onClick={() => switchTab('case')}><Glyph name="cost" />Business case</button><button type="button" aria-pressed={tab === 'actuals'} onClick={() => switchTab('actuals')}><Glyph name="check" />Post-go-live actuals</button></div>
    {message && <p role="status" className="v2-notice">{message}</p>}
    {tab === 'case' ? <><div className="v2-two"><form className="panel" onSubmit={event => { event.preventDefault(); void run(() => saveFinancialCase(draft, rates, access.platformEdit ? item : undefined)); }}><fieldset className="domain-fieldset" disabled={!access.financeEdit}><Head icon="people" title="A small initiative business case" text="Results show saved assumptions. Save the form to recalculate." /><div className="v2-form-grid">
      <label className="v2-field"><span>Department</span><input disabled={!access.platformEdit} value={draft.department === 'Not assigned' ? '' : draft.department} onChange={event => change('department', event.target.value)} maxLength={200} /></label>
      <label className="v2-field"><span>Primary benefit focus</span><select value={draft.focus} onChange={event => change('focus', event.target.value === 'mixed' ? 'mixed' : event.target.value === 'outcomes' ? 'outcomes' : 'efficiency')}>{Object.entries(focusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><small>{draft.focusConfirmed === false ? 'Suggested starting category only. Saving confirms the selected primary intent.' : 'Describes intent; does not add financial value.'}</small></label>
      <Numeric label="Expected usable team hours saved / month" value={draft.hoursMonthly} step={1} max={1000000} change={value => change('hoursMonthly', value)} disabled={!access.platformEdit} hint={item.hoursOverride !== null && item.hoursOverride !== undefined ? `Finance uses ${count(item.hoursOverride)} hours / month in the business case (Finance review › Benefits).` : !access.platformEdit ? 'Solutioning-owned input. Finance can adjust the hours used in the business case on the Finance review Benefits step.' : undefined} required />
      <Numeric label="Direct cashable benefit / month" value={draft.cashMonthly} currency={rates.currency} change={value => change('cashMonthly', value)} required hint="Enter zero explicitly when no direct saving is evidenced. Do not duplicate time value." />
      <Numeric label="Employee cost / hour override" value={draft.hourlyOverride} currency={rates.currency} change={value => change('hourlyOverride', value)} hint={rates.hourlyRate === null ? 'No organization default is set (Configuration › Finance defaults): enter this case\'s employee cost per hour.' : draft.hourlyOverride === 0 ? `Warning: ${money(0, rates.currency)} values every usable hour at nothing. Clear it to inherit ${money(rates.hourlyRate, rates.currency)}/hour.` : `Blank inherits ${money(rates.hourlyRate, rates.currency)}/hour.`} />
      <label className="v2-field"><span>Cost template</span><select value={draft.template} onChange={event => { change('template', event.target.value === 'workflow' ? 'workflow' : 'agent'); change('consumptionReviewed', false); }}><option value="agent">Agent initiative</option><option value="workflow">Workflow / automation</option></select></label>
      <Numeric label="Monthly licensing cost override" value={draft.licensingOverride} currency={rates.currency} change={value => change('licensingOverride', value)} hint={(draft.template === 'workflow' ? rates.workflowLicensing : rates.agentLicensing) === null ? 'No organization default is set: enter this case\'s monthly licensing (0 if already covered) or ROI stays Not available.' : `Blank inherits template: ${money(draft.template === 'workflow' ? rates.workflowLicensing : rates.agentLicensing, rates.currency)}.`} />
      {item.consumptionOverride !== null && <Numeric label="Retired manual consumption cost / month" value={draft.consumptionOverride} currency={rates.currency} change={value => { change('consumptionOverride', value); change('consumptionReviewed', false); }} hint={(() => { const creditCost = forecast({ ...item, consumptionOverride: null }, rates).consumption; return creditCost === null ? 'Retired: clear it to use the credit-based cost once Solutioning\'s credit forecast and the price per 1,000 credits (Configuration › Finance defaults) are set.' : `Retired: clear it to use the credit forecast (${count(item.creditsMonthly)} credits = ${money(creditCost, rates.currency)}/month).`; })()} />}
      <Numeric label="Other monthly operating costs" value={draft.otherMonthly} currency={rates.currency} change={value => change('otherMonthly', value)} hint="One aggregate amount; enter zero if none." />
      <label className="v2-field"><span>Go-live month</span><input type="month" value={draft.goLiveMonth ?? ''} onChange={event => change('goLiveMonth', event.target.value || null)} /></label>
    </div><label className="v2-check"><input type="checkbox" checked={draft.consumptionReviewed} onChange={event => change('consumptionReviewed', event.target.checked)} />Solutioning reviewed the consumption forecast. This does not claim actual consumption.</label>
    <section className="v2-project"><Head icon="cost" title="One-time project cost" text="Implementation / build + setup. One amount, not a full effort model." /><div className="v2-form-grid"><Numeric label="Forecast project cost" value={draft.investment} currency={rates.currency} change={value => change('investment', value)} /><Numeric label="Recorded actual project cost" value={draft.actualInvestment} currency={rates.currency} change={value => change('actualInvestment', value)} /><label className="v2-field"><span>Month actual project cost incurred</span><input type="month" max={currentMonth()} value={draft.actualInvestmentMonth ?? ''} onChange={event => change('actualInvestmentMonth', event.target.value || null)} /><small>Can be recorded before go-live; excluded from earlier period ROI.</small></label></div></section>
    <details><summary>Per-person time-saving helper</summary><div className="v2-form-grid"><Numeric label="People benefiting" value={helperPeople} step={1} max={1000000} change={setHelperPeople} /><Numeric label="Hours / person / week" value={helperWeekly} max={168} change={setHelperWeekly} /></div><button className="btn" type="button" disabled={!access.platformEdit} onClick={() => { if (helperPeople === null || helperWeekly === null || !Number.isInteger(helperPeople) || helperWeekly > 168) { setMessage('Use whole people and a realistic weekly saving.'); return; } change('hoursMonthly', Math.round(helperPeople * helperWeekly * rates.workingWeeks / 12)); }}>Use rounded monthly team hours</button><p className="muted">Uses {rates.workingWeeks} effective weeks/year; rounds to preserve the original whole-hour intake column. Applying hours requires platform authority.</p></details>
    <button className="btn primary" disabled={busy}>Save business case and project costs</button></fieldset></form>
    <section className="panel"><Head icon="value" title="The business case" text={`Base forecast / ${rates.currency}`} /><Bars cost={result.cost} benefit={result.benefit} capacity={result.capacity} cash={result.cash} currency={rates.currency} tip={tip} /><div className="v2-net-card"><span>Estimated first-year net value</span><strong className={sign(result.net)}>{amount(result.net)}</strong><p>Economic benefit minus one-time project and operating cost.</p></div><dl className="v2-breakdown">{([['Annual redeployable staff capacity', usableHours(item) === null ? <NotAvailable label="-- h" tip={HOURS_TIP} /> : `${count(result.hours)} h`], ['Annual staff-capacity value', amount(result.capacity)], ['Annual cashable benefit', amount(result.cash, CASH_TIP)], ['Annual economic benefit', amount(result.benefit)], ['One-time project cost', amount(result.project, item.investment === null ? INVESTMENT_TIP : tip)], ['Annual operating cost', amount(result.operating)], ['First-year total cost', amount(result.cost)], ['First-year economic ROI', <PercentValue value={result.roi} tip={tip} />], ['Economic payback', result.payback === null ? <NotAvailable label="Not established" tip={paybackTip(item, rates)} /> : `${result.payback.toFixed(1)} months`]] as [string, ReactNode][]).map(([label, shown]) => <div key={label}><dt>{label}</dt><dd>{shown}</dd></div>)}</dl><p>Cash-only ROI: <PercentValue value={result.cashRoi} tip={cashRoiTip(item, rates)} />. Capacity value is not automatically a budget saving.</p><details><summary>Simple Year 1–3 forecast</summary>{years(item, rates).map(row => <p key={row.year}>Year {row.year}: cost {amount(row.cost)} / net {amount(row.net)} / ROI <PercentValue value={row.roi} tip={tip} /></p>)}<p className="muted">Year 1 includes setup once. Later years repeat current operating assumptions.</p></details></section></div>
    <section className="panel"><Head icon="outcome" title="Qualitative benefits" text="Benefits outside the financial ROI, such as service, risk or experience. Finance approves or declines them on the Benefits step." />{item.outcomes.map(row => <article className="v2-ranked" key={row.id}><h4>{row.name}{row.status === 'declined' && <small className="muted"> · Declined by Finance</small>}</h4><p>{row.baselineTarget}</p><p>{row.latest || 'Not yet measured'}</p><p className="muted">{row.ownerEvidence}</p><button className="btn" type="button" disabled={!access.financeEdit} onClick={() => setOutcome({ ...row })}>Edit outcome</button></article>)}<button className="btn" type="button" disabled={!access.financeEdit} onClick={() => setOutcome({ id: '', useCaseId: item.id, name: '', baselineTarget: '', latest: '', ownerEvidence: '', status: 'approved', origin: 'finance' })}>Add benefit</button>
    {outcome && <form className="v2-project" onSubmit={event => { event.preventDefault(); void run(async () => { await saveOutcome(outcome); setOutcome(null); }); }}><div className="v2-form-grid">{(['name', 'baselineTarget', 'latest', 'ownerEvidence'] as const).map(key => <label className="v2-field" key={key}><span>{{ name: 'Metric / outcome', baselineTarget: 'Baseline and target', latest: 'Latest observation', ownerEvidence: 'Accountable owner and evidence' }[key]}</span><textarea required={key !== 'latest'} value={outcome[key]} onChange={event => { setOutcome({ ...outcome, [key]: event.target.value }); setChanged(true); edited(true); }} /></label>)}</div><button className="btn primary" disabled={busy}>Save benefit outside ROI</button><button className="btn" type="button" onClick={() => setOutcome(null)}>Close</button></form>}</section></> :
    <PostGoLiveReview item={item} access={access} rates={rates} saved={async () => { await saved(); }} edited={value => { setChanged(value); edited(value); }} />}
  </>;
}

/** Finance's single post-go-live review for one case: a typical month's real figures, compared with the forecast over a
 * year. Shared by the case page Actuals tab and Insights > Value & ROI. Earlier monthly check-ins stay as history. */
export function PostGoLiveReview({ item, access, rates, saved, edited }: { item: FinancialCase; access: DomainAccess; rates: OrganizationRates; saved: (text: string) => Promise<void>; edited: (value: boolean) => void }) {
  const plan = forecast(item, rates);
  const status = reviewStatus(item, rates);
  const average = monthlyAverage(item, rates);
  const recorded = status.state === 'recorded';
  const [draft, setDraft] = useState<ActualsReview>(() => item.review ?? average ?? { hours: null, cash: null, licensing: plan.licensing, consumption: null, other: 0, hourlyRate: plan.hourlyRate, evidence: '', reviewedOn: null });
  const [project, setProject] = useState<{ amount: number | null; month: string }>({ amount: item.actualInvestment, month: item.actualInvestmentMonth ?? item.goLiveMonth ?? '' });
  const [changed, setChanged] = useState(false); const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  function touch() { setChanged(true); edited(true); }
  function set<K extends keyof ActualsReview>(key: K, value: ActualsReview[K]) { setDraft(previous => ({ ...previous, [key]: value })); touch(); }
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await saveActualsReview(item, draft, { amount: project.amount, month: project.month || null }, rates);
      setChanged(false); edited(false);
      await saved(recorded ? 'Post-go-live review updated. Activity records what changed.' : 'Post-go-live review recorded. Realized value now uses it.');
    } catch (failure) { setProblem(describeSaveProblem(failure, 'The review could not be saved. Try again in a moment.')); }
    finally { setBusy(false); }
  }
  // The comparison follows the entries as they are typed, so Finance sees the effect before saving.
  const real = realizedCase({ ...item, review: { ...draft, reviewedOn: draft.reviewedOn ?? 'draft' }, actualInvestment: project.amount, actualInvestmentMonth: project.month || null }, rates);
  const tip = actualsTip(real, item.goLiveMonth, status);
  const running = [draft.licensing, draft.consumption, draft.other].every(value => value !== null) ? (draft.licensing ?? 0) + (draft.consumption ?? 0) + (draft.other ?? 0) : null;
  const cur = rates.currency;
  const shown = (value: number | null, kind: 'money' | 'hours' | 'pct', why: string) => kind === 'pct' ? <PercentValue value={value} tip={why} /> : kind === 'hours' ? value === null ? <NotAvailable label="--" tip={why} /> : count(value) : <MoneyValue value={value} currency={cur} tip={why} />;
  const difference = (actual: number | null, expected: number | null, kind: 'money' | 'hours') => actual === null || expected === null ? '' : `${actual - expected >= 0 ? '+' : '−'}${kind === 'hours' ? count(Math.abs(actual - expected)) : money(Math.abs(actual - expected), cur)}`;
  const forecastTip = caseTip(item, rates, financeSkipped(item.id));
  const rows: [string, number | null, number | null, 'money' | 'hours' | 'pct'][] = [
    ['Usable hours a month', usableHours(item), draft.hours, 'hours'],
    ['Cash benefit a month', item.cashMonthly, draft.cash, 'money'],
    ['Running cost a month', plan.operating === null ? null : plan.operating / 12, running, 'money'],
    ['Economic benefit a year', plan.benefit, real.benefit, 'money'],
    ['First-year cost (project + a year of running costs)', plan.cost, real.cost, 'money'],
    ['First-year net value', plan.net, real.net, 'money'],
    ['First-year economic ROI', plan.roi, real.roi, 'pct'],
  ];
  const dueText = status.state === 'recorded' ? `Recorded ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(new Date(item.review?.reviewedOn ?? ''))}. Update it if the figures change; Activity records each change.`
    : status.state === 'due' ? `${status.overdue ? 'Overdue: it was due in' : 'Due this month:'} ${monthName(status.dueMonth)}, ${reviewAfter(rates)} months after go-live.`
    : status.state === 'upcoming' ? `Due in ${monthName(status.dueMonth)}, ${reviewAfter(rates)} months after go-live. You can record it earlier if the figures are already known.`
    : 'No go-live month is recorded yet. Solutioning records it when it marks the case Live.';
  return <>{problem && <SaveProblemDialog problem={problem} close={() => setProblem(null)} />}
    <fieldset className="domain-fieldset" disabled={!access.financeEdit || busy}><div className="v2-two"><form className="panel" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      <Head icon="check" title="Post-go-live review" text="One review of the real figures once the case is live: what a typical month looks like now." />
      <p className={status.state === 'due' ? 'v2-notice' : 'muted'}>{dueText}</p>
      {!recorded && average && <p className="v2-notice"><Glyph name="alert" /><span>Pre-filled from the average of {average.months} validated monthly check-in{average.months === 1 ? '' : 's'} ({monthName(average.from)} to {monthName(average.to)}). Check the figures, then record the review.</span></p>}
      <div className="v2-form-grid">
        <Numeric label="Usable team hours saved in a typical month" value={draft.hours} step={0.5} max={1000000} change={value => set('hours', value)} hint={`Forecast: ${usableHours(item) === null ? 'not set' : `${count(usableHours(item))} hours`}.`} />
        <Numeric label="Cash benefit in a typical month" value={draft.cash} currency={cur} change={value => set('cash', value)} hint="Enter 0 if there is none; time savings are counted separately." />
        <Numeric label="Licensing cost a month" value={draft.licensing} currency={cur} change={value => set('licensing', value)} />
        <Numeric label="Consumption (credits) cost a month" value={draft.consumption} currency={cur} change={value => set('consumption', value)} hint="From billing for a typical month." />
        <Numeric label="Other running cost a month" value={draft.other} currency={cur} change={value => set('other', value)} hint="Enter 0 if there is none." />
        <Numeric label="Employee cost per hour used to value the hours" value={draft.hourlyRate} currency={cur} change={value => set('hourlyRate', value)} hint={`Business case uses ${money(plan.hourlyRate, cur)}.`} />
        <Numeric label="Actual one-time project cost" value={project.amount} currency={cur} change={value => { setProject(previous => ({ ...previous, amount: value })); touch(); }} hint={`Forecast: ${item.investment === null ? 'not entered' : money(item.investment, cur)}. Enter 0 if there was none.`} />
        <label className="v2-field"><span>Month the project cost was incurred</span><input type="month" max={currentMonth()} value={project.month} onChange={event => { setProject(previous => ({ ...previous, month: event.target.value })); touch(); }} /></label>
      </div>
      <label className="v2-field"><span>Evidence: where these figures come from</span><textarea maxLength={4000} value={draft.evidence} placeholder="e.g. Service desk report for March; licence invoice; Copilot Studio billing for March." onChange={event => set('evidence', event.target.value)} /></label>
      <button className="btn primary" disabled={busy || (recorded && !changed)}>{busy ? <><span className="sync-spinner" aria-hidden="true" />Saving…</> : recorded ? 'Update review' : 'Record review'}</button>
    </form>
    <section className="panel"><Head icon="value" title="Forecast and actual over a year" text={`A typical month × 12, on the same basis as the first-year forecast / ${cur}`} />
      <div className="v2-table"><table><thead><tr><th>Figure</th><th>Forecast</th><th>Actual</th><th>Difference</th></tr></thead><tbody>{rows.map(([label, expected, actual, kind]) => <tr key={label}><td>{label}</td><td>{shown(expected, kind, forecastTip)}</td><td>{shown(actual, kind, tip)}</td><td>{kind === 'pct' ? '' : difference(actual, expected, kind)}</td></tr>)}</tbody></table></div>
      <p>Benefit realized against the forecast: <b>{real.attainment === null ? <NotAvailable label="Not yet assessable" tip={real.figures ? forecastTip : tip} /> : pct(real.attainment)}</b></p>
      <p className="muted">{changed ? 'Shows your entries; save to record them.' : recorded ? 'Shows the recorded review.' : 'Shows the figures above; nothing is recorded until you save.'} Missing figures are never filled from the forecast.</p>
    </section></div></fieldset>
    {item.actuals.length > 0 && <details className="panel"><summary>Earlier monthly check-ins ({item.actuals.length}), kept for reference</summary><div className="v2-table"><table><thead><tr><th>Month</th><th>Usable hours</th><th>Cash benefit</th><th>Running cost</th><th>Validated</th></tr></thead><tbody>{[...item.actuals].sort((a, b) => a.month.localeCompare(b.month)).map(row => <tr key={row.id}><td>{monthName(row.month)}</td><td>{count(row.hours)}</td><td>{money(row.cash, cur)}</td><td>{money([row.licensing, row.consumption, row.other].some(value => value === null) ? null : (row.licensing ?? 0) + (row.consumption ?? 0) + (row.other ?? 0), cur)}</td><td>{row.validated ? 'Yes' : 'No'}</td></tr>)}</tbody></table></div></details>}
  </>;
}
