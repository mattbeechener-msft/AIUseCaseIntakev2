import { useState, type FormEvent } from 'react';
import type { UseCaseRecord } from '../domain';
import { Glyph } from './Icons';
import { Numeric } from './ValueWorkspace';
import { formatMoney as money, formatFinancialCount as count, formatUnitPrice } from '../components/viewUtils';
import { acceptedOutcomes, benefitFocus, DEFAULT_MEASURE, forecast, hoursAdjustmentProblem, missingInputs, type BusinessOutcome, type FinancialCase } from './finance';
import { saveFinancialCase } from './guidedData';
import { creditAnalysis } from './creditDefaults';
import { current } from './workspaceStore';
import { useDirtyReport, useStepSaver } from './redesign/stepSave';
import { MoneyValue, NotAvailable, PercentValue } from './NotAvailable';
import { caseTip, LICENSING_HELP, paybackTip } from './unavailableTips';

const HOURLY_TIP = 'Not available yet: no organization employee cost per hour is set. Set it in Configuration › Finance defaults, or enter an override for this case.';
const PRICE_TIP = 'Not available yet: no price per 1,000 Copilot Credits is set. Set it in Configuration › Finance defaults.';

export function FinancialSummary({ record }: { record: UseCaseRecord }) {
  const state = current(); const item = state.financial.find(row => row.id === record.id);
  if (!item) return <p role="alert">The financial case could not be found. Reopen this record.</p>;
  if (!state.rates) return <p role="alert">Finance defaults are not accessible. Check the Finance role and configuration.</p>;
  const credits = creditAnalysis(record, item, state.rates, state.creditOverrides[item.id]);
  const adjusted = { ...item, creditsMonthly: credits.credits };
  const value = forecast(adjusted, state.rates);
  const missing = missingInputs(adjusted, state.rates);
  const tip = caseTip(adjusted, state.rates); const currency = state.rates.currency;
  return <section className="guided-context"><h3><Glyph name="value" />Forecast business case</h3>
    <div className="guided-metrics">
      <div><span>Annual economic benefit</span><strong><MoneyValue value={value.benefit ?? value.capacity} currency={currency} tip={tip} /></strong><small>{value.benefit === null && value.capacity !== null ? 'Time value of usable hours; no cash benefit entered yet' : 'Capacity value plus separately declared cash benefit'}</small></div>
      <div><span>First-year cost</span><strong><MoneyValue value={value.cost} currency={currency} tip={tip} /></strong><small>Project investment plus recurring costs</small></div>
      <div><span>First-year net value</span><strong><MoneyValue value={value.net} currency={currency} tip={tip} /></strong><small>Forecast, not realized savings</small></div>
      <div><span>First-year ROI</span><strong><PercentValue value={value.roi} tip={tip} /></strong><small>{value.payback === null ? <NotAvailable label="Payback not available" tip={paybackTip(adjusted, state.rates)} /> : `${value.payback.toFixed(1)} months payback`}</small></div>
    </div>
    {!value.complete && <p className="guided-notice">Cost, net value and ROI need: {missing.join('; ')}. Missing inputs are never treated as zero.</p>}
    {item.hoursOverride !== null && item.hoursOverride !== undefined && <p className="guided-hint">Uses Finance's {count(item.hoursOverride)} usable hours a month (Solutioning estimated {count(item.hoursMonthly)}). {item.hoursOverrideReason}</p>}
    <p className="guided-hint">Usable hours are valued once. Capacity value is not a payroll saving. Customer satisfaction, accessibility and other outcomes are not automatically converted into money.</p>
    <h4 className="section-title"><Glyph name="outcome" />Qualitative benefits</h4>
    <p className="guided-hint">Benefits outside the financial ROI, as Finance accepted them on the Benefits step. They are tracked but never monetized.</p>
    {acceptedOutcomes(item.outcomes).length ? <ul className="guided-outcomes-list">{acceptedOutcomes(item.outcomes).map(outcome => <li className="guided-outcome-note" key={outcome.id}><Glyph name="outcome" /><div><strong>{outcome.name}</strong><p>{outcome.baselineTarget}</p>{outcome.latest && <p>{outcome.latest}</p>}<small>{outcome.status === 'approved' ? 'Approved by Finance. ' : 'Not yet reviewed by Finance. '}{outcome.ownerEvidence}</small></div></li>)}</ul> : <p>No qualitative benefits are accepted for this case. Finance can add them on the Benefits step.</p>}
    {item.outcomes.length > acceptedOutcomes(item.outcomes).length && <details className="journey-evidence"><summary>Declined by Finance ({item.outcomes.length - acceptedOutcomes(item.outcomes).length})</summary><ul>{item.outcomes.filter(row => row.status === 'declined').map(row => <li key={row.id}>{row.name}</li>)}</ul></details>}
  </section>;
}

/** Finance's qualitative benefits on the Benefits step: each is approved unless declined, and can be edited or added. */
function QualitativeBenefits({ useCaseId, rows, change }: { useCaseId: string; rows: BusinessOutcome[]; change: (rows: BusinessOutcome[]) => void }) {
  const [editing, setEditing] = useState<number | null>(null);
  const update = (index: number, patch: Partial<BusinessOutcome>) => change(rows.map((row, position) => position === index ? { ...row, ...patch } : row));
  const accepted = acceptedOutcomes(rows).length;
  function add() {
    change([...rows, { id: '', useCaseId, name: '', baselineTarget: '', latest: '', ownerEvidence: '', status: 'approved', origin: 'finance' }]);
    setEditing(rows.length);
  }
  return <section className="fin-benefits" aria-label="Qualitative benefits">
    <h3><Glyph name="outcome" />Qualitative benefits</h3>
    <p className="guided-hint">Benefits that are not counted in ROI, such as faster service, fewer errors, compliance or a better experience. Each is approved unless you decline it. Edit the wording or how it will be measured, or add your own.</p>
    {rows.length ? <ul className="fin-benefits__list">{rows.map((row, index) => {
      const declined = row.status === 'declined'; const open = editing === index; const label = row.name.trim() || 'New benefit';
      return <li key={row.id || `new-${index}`} className={declined ? 'is-declined' : ''}>
        <div className="fin-benefits__head">
          <div><strong>{label}</strong><small className="guided-kicker">{row.origin === 'intake' ? 'From the intake chat' : row.id ? 'Added by Finance' : 'New, saved with this step'}{row.status === '' ? ' · not yet reviewed' : ''}</small></div>
          <div className="cw-seg" role="radiogroup" aria-label={`Finance decision: ${label}`}>
            <button type="button" role="radio" aria-checked={!declined} className="cw-seg--accepted" onClick={() => update(index, { status: 'approved' })}>Approve</button>
            <button type="button" role="radio" aria-checked={declined} className="cw-seg--declined" onClick={() => update(index, { status: 'declined' })}>Decline</button>
          </div>
        </div>
        {open ? <div className="guided-fields">
          <label className="guided-wide">Benefit<input value={row.name} maxLength={200} required placeholder="e.g. Faster referral turnaround so patients start care sooner" onChange={event => update(index, { name: event.target.value })} /></label>
          <label>How it will be measured (baseline and target)<textarea rows={2} maxLength={2000} value={row.baselineTarget} placeholder={DEFAULT_MEASURE} onChange={event => update(index, { baselineTarget: event.target.value })} /></label>
          <label>Owner and evidence<textarea rows={2} maxLength={2000} value={row.ownerEvidence} placeholder="Who is accountable, and what evidence will show it" onChange={event => update(index, { ownerEvidence: event.target.value })} /></label>
        </div> : <p>{row.baselineTarget.trim() || DEFAULT_MEASURE}</p>}
        {declined && <p className="guided-hint">Declined: kept on record but not part of the business case.</p>}
        <div className="guided-actions">
          <button type="button" className="btn ghost" onClick={() => setEditing(open ? null : index)}><Glyph name={open ? 'check' : 'progress'} />{open ? 'Done' : 'Edit'}</button>
          {!row.id && <button type="button" className="btn ghost" onClick={() => { change(rows.filter((_, position) => position !== index)); setEditing(null); }}><Glyph name="decline" />Remove</button>}
        </div>
      </li>;
    })}</ul> : <p className="guided-hint">No qualitative benefits were captured at intake.</p>}
    <div className="fin-benefits__foot"><button type="button" className="btn" onClick={add}><Glyph name="new" />Add a benefit</button><small>{accepted} of {rows.length} accepted. They are tracked outside the financial ROI.</small></div>
  </section>;
}

function FinanceInputs({ record, index, disabled, dirtyChanged, refreshed }: { record: UseCaseRecord; index: number; disabled: boolean; dirtyChanged: (value: boolean) => void; refreshed: () => Promise<void> }) {
  const state = current(); const initial = state.financial.find(row => row.id === record.id);
  const [draft, setDraft] = useState<FinancialCase | null>(() => initial ? structuredClone(initial) : null);
  const [manualCredits, setManualCredits] = useState(!!state.creditOverrides[record.id]);
  const [creditValue, setCreditValue] = useState<number | null>(state.creditOverrides[record.id]?.credits ?? record.estimatedMonthlyCredits);
  const [creditReason, setCreditReason] = useState(state.creditOverrides[record.id]?.reason ?? '');
  const [manualHours, setManualHours] = useState(initial?.hoursOverride !== null && initial?.hoursOverride !== undefined);
  const [hoursValue, setHoursValue] = useState<number | null>(initial?.hoursOverride ?? record.hoursSavedPerMonth);
  const [hoursReason, setHoursReason] = useState(initial?.hoursOverrideReason ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // Unsaved state is the difference from the last saved values, so undoing an edit clears it.
  const values = JSON.stringify([draft, manualCredits, creditValue, creditReason, manualHours, hoursValue, hoursReason]);
  const [saved, setSaved] = useState(values);
  const changed = values !== saved;
  useDirtyReport(changed, dirtyChanged);
  const embedded = useStepSaver(`finance-${index}`, changed && !disabled, persist);
  async function persist() {
    const rates = state.rates;
    if (!draft || !rates) throw new Error('The financial assumptions are unavailable.');
    const credits = manualCredits ? creditValue : record.estimatedMonthlyCredits;
    if (index === 1 && manualCredits && creditValue === null) throw new Error('Enter a Finance credit forecast or choose the Solutioning default.');
    if (index === 1 && manualCredits && !creditReason.trim()) throw new Error('Give the reason for the Finance credit override.');
    const override = manualCredits && creditValue !== null ? { credits: creditValue, reason: creditReason } : null;
    const hours = { hoursOverride: manualHours ? hoursValue : null, hoursOverrideReason: manualHours ? hoursReason : '' };
    if (index === 0) {
      if (manualHours && hoursValue === null) throw new Error('Enter Finance\'s usable hours a month, or choose the Solutioning estimate.');
      const problem = hoursAdjustmentProblem(hours.hoursOverride, hours.hoursOverrideReason);
      if (problem) throw new Error(problem);
    }
    // On Benefits, saving approves every benefit Finance did not decline, and the benefit focus follows what was accepted.
    const next = index === 0 ? { ...draft, ...hours, focus: benefitFocus({ ...draft, ...hours }, draft.outcomes), focusConfirmed: true } : draft;
    await saveFinancialCase({ ...next, creditsMonthly: index === 1 ? credits : draft.creditsMonthly }, rates, undefined, index === 1 ? { override } : undefined, index === 0 ? initial?.outcomes ?? [] : undefined);
    setSaved(values); await refreshed(); setMessage('Finance assumptions saved in Dataverse.');
  }
  if (!draft || !state.rates) return <p role="alert">The financial assumptions or Finance defaults are unavailable. Reopen the record or check domain access.</p>;
  const rates = state.rates;
  const effectiveCredits = manualCredits ? creditValue : record.estimatedMonthlyCredits;
  const unitPrice = rates.creditCostPer1000 === null ? null : rates.creditCostPer1000 / 1000;
  const projectedConsumption = effectiveCredits === null || unitPrice === null ? null : effectiveCredits * unitPrice;
  const licensingDefault = draft.template === 'workflow' ? rates.workflowLicensing : rates.agentLicensing;
  const creditTip = effectiveCredits === null ? 'Not available yet: Solutioning has not provided a monthly credit forecast (Solutioning › Tool & credit forecast). Ask Solutioning to complete it, or enter a Finance override with its reason.' : PRICE_TIP;
  // The $ consumption override is retired (cost follows the credit forecast); cases that still carry one can clear it.
  const legacyConsumption = initial?.consumptionOverride !== null && initial?.consumptionOverride !== undefined;
  function change<K extends keyof FinancialCase>(key: K, value: FinancialCase[K]) { setDraft(previous => previous && ({ ...previous, [key]: value })); setMessage(''); setError(''); }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await persist();
    } catch (error) { setError(error instanceof Error ? error.message : 'The Finance change could not be confirmed.'); }
    finally { setBusy(false); }
  }
  return <form className="guided-context guided-finance-inputs" onSubmit={event => void save(event)} aria-label="Finance step assumptions">
    <fieldset disabled={disabled || busy}>
      {index === 0 ? <>
        <h3><Glyph name="clock" />Time and cash benefits</h3>
        <div className="guided-metrics compact"><span><strong>{count(record.hoursSavedPerMonth)}</strong> usable team hours / month from Solutioning</span>{manualHours && <span><strong>{count(hoursValue)}</strong> usable hours / month in the business case (Finance)</span>}        <span><strong><MoneyValue value={draft.hourlyOverride ?? rates.hourlyRate} currency={rates.currency} tip={HOURLY_TIP} /></strong> effective employee cost / hour</span></div>
        <label className="guided-check"><input type="checkbox" checked={!manualHours} onChange={event => { setManualHours(!event.target.checked); if (!event.target.checked && hoursValue === null) setHoursValue(record.hoursSavedPerMonth); setMessage(''); setError(''); }} />Use the Solutioning hours estimate</label>
        {manualHours && <div className="guided-fields"><Numeric label="Finance usable hours per month" value={hoursValue} required change={value => { setHoursValue(value); setMessage(''); setError(''); }} hint="Whole hours across the team. The business case and ROI use this figure; Solutioning's estimate stays on the case." /><label>Reason for the hours adjustment<textarea value={hoursReason} required rows={2} maxLength={2000} placeholder="e.g. Pilot timings show about 6 minutes saved per request, not 10" onChange={event => { setHoursReason(event.target.value); setMessage(''); setError(''); }} /></label></div>}
                <div className="guided-fields"><Numeric label="Employee cost per hour override" value={draft.hourlyOverride} currency={rates.currency} change={value => change('hourlyOverride', value)} hint={rates.hourlyRate === null ? 'No organization default is set (Configuration › Finance defaults): enter this case\'s employee cost per hour.' : `Blank uses the organization default: ${money(rates.hourlyRate, rates.currency)}.`} /><Numeric label="Direct cashable benefit per month" value={draft.cashMonthly} currency={rates.currency} change={value => change('cashMonthly', value)} hint="Only a separate, defensible cash benefit. Do not count the same hours as both capacity and cash." />
        </div>
        {draft.hourlyOverride === 0 && <p className="guided-notice" role="alert"><Glyph name="alert" />A {money(0, rates.currency)} hourly cost values every usable hour at nothing, so this case shows no time value. {rates.hourlyRate === null ? 'No organization default is set, so set one in Configuration › Finance defaults or enter this case\'s real hourly cost.' : `Clear the field to use the organization default (${money(rates.hourlyRate, rates.currency)}), or keep 0 only if the hours really have no cost.`}</p>}
        <QualitativeBenefits useCaseId={record.id} rows={draft.outcomes} change={rows => change('outcomes', rows)} />
      </> : index === 1 ? <>
        <h3><Glyph name="platform" />Credits from Solutioning, costs confirmed by Finance</h3>
        <div className="guided-metrics compact"><div><span>Solutioning forecast / month</span><strong>{count(record.estimatedMonthlyCredits)}</strong></div><div><span>Finance forecast / month</span><strong>{count(effectiveCredits)}</strong></div><div><span>Planning cost / credit</span><strong>{unitPrice === null ? <NotAvailable label="Not configured" tip={PRICE_TIP} /> : formatUnitPrice(unitPrice, rates.currency)}</strong><small>{rates.creditCostPer1000 === null ? 'No price per 1,000 credits' : `${money(rates.creditCostPer1000, rates.currency)} per 1,000 credits`}</small></div><div><span>Credit-based cost / month</span><strong><MoneyValue value={projectedConsumption} currency={rates.currency} tip={creditTip} /></strong></div><div><span>Credit-based cost / year</span><strong><MoneyValue value={projectedConsumption === null ? null : projectedConsumption * 12} currency={rates.currency} tip={creditTip} /></strong></div></div>
        <p className="guided-hint">The configured price is an editable planning assumption, not a licensing quote. Other unknown costs and benefits still need Finance confirmation.</p>
        <label className="guided-check"><input type="checkbox" checked={!manualCredits} onChange={event => setManualCredits(!event.target.checked)} />Use the Solutioning credit forecast by default</label>
        {manualCredits && <div className="guided-fields"><Numeric label="Finance monthly credit override" value={creditValue} required change={value => setCreditValue(value)} /><label>Reason for the credit override<textarea value={creditReason} required rows={2} onChange={event => setCreditReason(event.target.value)} /></label></div>}
        <p className="guided-hint">{manualCredits ? 'Finance owns this explicit override; later Solutioning estimates will not overwrite it.' : 'This forecast follows the Solutioning analysis, including a valid zero-credit estimate.'}</p>
        {!manualCredits && record.estimatedMonthlyCredits === null && <p className="guided-notice">Solutioning has not provided a monthly credit forecast yet, so credit-based cost is unknown. Ask Solutioning to complete Tool & credits, or enter a Finance override with its reason.</p>}
        {rates.creditCostPer1000 === null && <p className="guided-notice">No credit price is configured. Set the price per 1,000 Copilot Credits in Configuration › Finance defaults. A price will not be invented.</p>}
        {draft.licensingOverride === null && licensingDefault === null && <p className="guided-notice" role="note"><Glyph name="alert" />No organization licensing default is set for {draft.template === 'workflow' ? 'workflows' : 'agents'}, so ROI stays <NotAvailable tip={LICENSING_HELP} />. Enter this case's monthly licensing below (0 if it is already covered), or set the default in Configuration › Finance defaults.</p>}
        <div className="guided-fields">
          <Numeric label="Monthly licensing override" value={draft.licensingOverride} currency={rates.currency} change={value => change('licensingOverride', value)} hint={licensingDefault === null ? 'No organization default is set: enter the monthly licensing for this case.' : `Blank uses the organization default: ${money(licensingDefault, rates.currency)} / month.`} />
          <Numeric label="Other operating cost per month" value={draft.otherMonthly} currency={rates.currency} change={value => change('otherMonthly', value)} />
        </div>
        {legacyConsumption && draft.consumptionOverride !== null && <div className="guided-notice"><p><Glyph name="cost" />This case still uses a retired manual consumption cost of {money(draft.consumptionOverride, rates.currency)} / month instead of the credit-based cost. Later credit changes will not change it.</p>
          {projectedConsumption !== null && Math.abs(draft.consumptionOverride - projectedConsumption) > Math.max(1, projectedConsumption * 0.05) && <p><strong>This differs from the credit-based cost of {money(projectedConsumption, rates.currency)} / month.</strong></p>}
          <button type="button" className="btn" onClick={() => change('consumptionOverride', null)}>Use the credit-based cost</button></div>}
        {legacyConsumption && draft.consumptionOverride === null && <p className="guided-hint"><Glyph name="check" />The retired manual consumption cost is cleared on save; cost now follows the credit forecast.</p>}
        <label className="guided-check"><input type="checkbox" checked={draft.consumptionReviewed} onChange={event => change('consumptionReviewed', event.target.checked)} />Finance has reviewed the consumption-cost basis</label>
      </> : <>
        <h3><Glyph name="cost" />One-time project investment</h3>
        <p>Confirm the cost of delivering this initiative. Keep one-time investment separate from monthly operation.</p>
        <div className="guided-fields"><Numeric label="Forecast project investment" value={draft.investment} currency={rates.currency} change={value => change('investment', value)} /></div>
        <p className="guided-hint">Project actuals and monthly realized results remain in Value & ROI reporting; they do not silently replace this assessment forecast.</p>
      </>}
      {!disabled && !embedded && <button type="submit" className="btn primary"><Glyph name="value" />{busy ? 'Saving...' : 'Save Finance assumptions'}</button>}
    </fieldset>
    {message && <p role="status" className="guided-success">{message}</p>}{error && <p role="alert" className="guided-error">{error}</p>}
  </form>;
}

export function FinanceReviewStep(props: { record: UseCaseRecord; index: number; canRead: boolean; disabled: boolean; dirtyChanged: (value: boolean) => void; refreshed: () => Promise<void> }) {
  if (!props.canRead) return <section className="guided-context"><h3><Glyph name="lock" />Finance analysis</h3><p>The Finance team owns its private costing inputs. The journey shares its progress and recommendation without exposing those inputs in this workspace.</p></section>;
  return props.index === 3 ? <FinancialSummary record={props.record} /> : <FinanceInputs key={`${props.record.id}-${props.index}-${current().revision}`} {...props} />;
}
