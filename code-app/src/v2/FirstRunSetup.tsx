import { useEffect, useRef, useState } from 'react';
import { Glyph } from './Icons';
import { loadSetupState, saveAgentLink, startFirstRunSetup, type ProductConfiguration } from './productData';
import { REVIEW_TEAMS, setupChecklist, teamsAssigned, type SetupState } from './setupModel';
import './setup.css';

const POLL_MS = 5000;
const SLOW_AFTER_MS = 8 * 60000;

/**
 * Configuration's first-run setup and setup checklist. Before setup it offers the recommended defaults; while the
 * First-run Setup flow runs it waits for the review teams; afterwards it lists what is left, such as the agent link.
 */
export function FirstRunSetup({ config, admin, reloadConfig }: { config: ProductConfiguration | null; admin: boolean; reloadConfig: () => Promise<void> }) {
  const [state, setState] = useState<SetupState | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const started = useRef<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const finished = !!config && teamsAssigned({ platform: config.routing.platform.teamId, security: config.routing.security.teamId, finance: config.routing.finance.teamId });
  const running = !!config && !finished;

  useEffect(() => {
    let live = true;
    loadSetupState(config).then(next => { if (live) setState(next); }, failure => { if (live) setError(failure instanceof Error ? failure.message : 'The setup state could not be read.'); });
    return () => { live = false; };
  }, [config]);

  // While the flow works, check every few seconds until it assigns the review teams.
  useEffect(() => {
    if (!running) { started.current = null; return undefined; }
    started.current ??= Date.now();
    const timer = setInterval(() => { setElapsed(Date.now() - (started.current ?? Date.now())); void reloadConfig(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, reloadConfig]);

  async function begin() {
    setBusy(true); setError(''); setMessage('');
    try { await startFirstRunSetup(); await reloadConfig(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Setup could not start.'); }
    finally { setBusy(false); }
  }
  async function saveLink() {
    setBusy(true); setError(''); setMessage('');
    try { await saveAgentLink(link); setLink(''); setState(await loadSetupState(config)); setMessage('Agent link saved. Submit an idea now opens your agent (reopen the app to pick it up).'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The agent link could not be saved.'); }
    finally { setBusy(false); }
  }

  const items = state ? setupChecklist(state) : [];
  const open = items.filter(item => !item.done);
  if (!config) {
    return <section className="panel setup-panel"><h3 className="section-title"><Glyph name="settings" />Set up Use Case Studio</h3>
      <p>The solution is installed. One step creates everything it needs to start reviewing ideas:</p>
      <ul className="setup-list">
        <li><Glyph name="people" /><span><b>Five review teams</b> with their security roles and column access: {REVIEW_TEAMS.join(', ')}. You add people to them afterwards.</span></li>
        <li><Glyph name="list" /><span><b>Recommended review settings:</b> Solutioning, Security and Finance reviews on, and <b>test mode on</b>, so every email and Teams alert goes to you, not to requesters, until you switch it off.</span></li>
        <li><Glyph name="value" /><span><b>Finance defaults</b> in your organization's currency ($75 an hour; the credit price is set for USD and CAD). Licensing costs are left for you to enter.</span></li>
        <li><Glyph name="connector" /><span><b>A starter connector catalog</b> of 55 Microsoft connectors. Outlook is approved; most need a Security decision per case until you change their policy.</span></li>
      </ul>
      {error && <p className="v2-negative" role="alert">{error}</p>}
      <button type="button" className="btn primary" disabled={busy || !admin} onClick={() => void begin()}><Glyph name="check" />{busy ? 'Starting…' : 'Set up with recommended defaults'}</button>
      {!admin && <p className="muted">Only a product administrator or System Administrator can run setup.</p>}
    </section>;
  }
  if (running) {
    return <section className="panel setup-panel" aria-live="polite"><h3 className="section-title"><span className="setup-spinner" aria-hidden="true" />Setting up…</h3>
      <p>Creating the review teams, Finance defaults and connector catalog. This usually takes 2–3 minutes; you can leave this page and come back.</p>
      <p className="muted">{Math.round(elapsed / 1000)} s</p>
      {elapsed > SLOW_AFTER_MS && <p className="v2-negative" role="alert">Setup is taking longer than expected. In Power Automate, open <b>Use Case Studio - First-run Setup</b> and check its latest run. The most common cause is a flow that is turned off because its Dataverse connection wasn't set during import.</p>}
    </section>;
  }
  if (!state || !open.length) return error ? <p className="v2-negative" role="alert">{error}</p> : null;
  return <section className="panel setup-panel"><h3 className="section-title"><Glyph name="list" />Setup checklist <small className="muted">{items.length - open.length} of {items.length} done</small></h3>
    <ul className="setup-list">{items.map(item => <li key={item.id} className={item.done ? 'is-done' : ''}><Glyph name={item.done ? 'check' : 'alert'} /><span><b>{item.label}.</b> {item.detail}</span></li>)}</ul>
    {!state.agentLink && admin && <div className="setup-link"><label className="v2-field"><span>Intake agent link</span><input type="url" value={link} onChange={event => setLink(event.target.value)} placeholder="https://…" maxLength={1000} /><small>In Copilot Studio, open <b>Agentic Use Case Intake</b> › Channels › Teams and Microsoft 365 Copilot, and copy the agent's link.</small></label><button type="button" className="btn" disabled={busy || !link.trim()} onClick={() => void saveLink()}><Glyph name="check" />Save link</button></div>}
    {error && <p className="v2-negative" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
  </section>;
}
