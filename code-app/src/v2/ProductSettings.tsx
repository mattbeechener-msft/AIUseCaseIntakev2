import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { UseCaseRecord } from '../domain';
import type { DomainAccess } from './access';
import { V } from './data';
import { Glyph } from './Icons';
import { loadDeliveries, loadOwnerTeams, loadProductConfiguration, queueDeliveryCheck, saveProductConfiguration, type DeliveryRow, type DomainRouting, type OwnerTeam, type ProductConfiguration, type ReviewDomain } from './productData';
import { deliveryAudienceHelp, deliveryEventLabel, modeDescriptions, visibleRoutingDomains } from './productModel';
import { ValueWorkspace } from './ValueWorkspace';
import { FirstRunSetup } from './FirstRunSetup';
import { teamsAssigned } from './setupModel';

const domainLabels = { platform: 'Solutioning team', security: 'Security team', finance: 'Finance team' };
const deliveryLabels = ['Queued', 'Sending', 'Sent', 'Could not send', 'Delivery unconfirmed', 'Not sent'];

export function ProductSettings({ access, records, email, refreshed, dirtyChanged }: { access: DomainAccess; records: UseCaseRecord[]; email: string; refreshed: () => Promise<void>; dirtyChanged: (value: boolean) => void }) {
  const [config, setConfig] = useState<ProductConfiguration | null>(null);
  const [teams, setTeams] = useState<OwnerTeam[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [financeDirty, setFinanceDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'product' | 'finance'>(access.productAdmin ? 'product' : 'finance');
  const reload = useCallback(async (fresh = false) => {
    setError('');
    // Settings and teams come from a short cache so the page opens at once; the delivery log loads behind them.
    try {
      const [next, owners] = await Promise.all([loadProductConfiguration(fresh ? 0 : undefined), access.productAdmin ? loadOwnerTeams() : Promise.resolve([])]);
      setConfig(next); setTeams(owners);
    } catch (error) { setError(error instanceof Error ? error.message : 'Configuration could not be loaded.'); }
    finally { setLoading(false); }
    if (access.productAdmin) await loadDeliveries().then(setDeliveries, (error: unknown) => setError(error instanceof Error ? error.message : 'The delivery log could not be loaded.'));
  }, [access.productAdmin]);
  useEffect(() => { void Promise.resolve().then(() => reload()); }, [reload]);
  const reloadFresh = useCallback(() => reload(true), [reload]);
  const setupDone = !!config && teamsAssigned({ platform: config.routing.platform.teamId, security: config.routing.security.teamId, finance: config.routing.finance.teamId });
  function change<K extends keyof ProductConfiguration>(key: K, value: ProductConfiguration[K]) { if (config) { setConfig({ ...config, [key]: value }); setDirty(true); dirtyChanged(true); } }
  function route(domain: ReviewDomain, key: keyof DomainRouting, value: string | number | boolean) {
    if (config) change('routing', { ...config.routing, [domain]: { ...config.routing[domain], [key]: value } });
  }
  function switchTab(next: 'product' | 'finance') {
    if (next === tab) return;
    if ((dirty || financeDirty) && !window.confirm('Discard unsaved configuration entries?')) return;
    setDirty(false); setFinanceDirty(false); dirtyChanged(false); setTab(next);
    if (next === 'product') void reload();
  }
  function financeEdited(value: boolean) { setFinanceDirty(value); dirtyChanged(value || dirty); }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!config) return;
    setBusy(true); setError(''); setMessage('');
    try { await saveProductConfiguration(config); setDirty(false); dirtyChanged(false); await reload(true); setMessage('Organization settings saved. New assessments use these review settings; existing assessments keep their required stages.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Settings could not be saved.'); }
    finally { setBusy(false); }
  }
  async function checkDelivery(channel: 'teams' | 'email') {
    if (!config || !window.confirm(`Send one delivery check to ${config.testRecipient} using ${channel}? This will not notify a requester or change an assessment.`)) return;
    setBusy(true); setError(''); setMessage('');
    try { await queueDeliveryCheck(config, channel, email); await reload(); setMessage('Delivery check queued for your account. Refresh the delivery log to confirm the result.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Delivery could not be confirmed. Check the log before sending again.'); }
    finally { setBusy(false); }
  }
  if (loading) return <section className="panel">Loading organization settings...</section>;
  const notificationDomains = config ? visibleRoutingDomains(config) : [];
  const anySending = config && (config.completionEmail || notificationDomains.some(domain => config.routing[domain].enabled));
  return <div className="v2 stack product-settings"><header className="dashboard-header"><div><p className="eyebrow">ORGANIZATION SETTINGS</p><h2 className="page-title"><Glyph name="settings" />Configuration</h2><p className="muted">Choose the reviews your organization requires, assign the owning teams and decide who receives notifications.</p></div></header>
    <div className="workspace-tabs" role="group" aria-label="Configuration section">{access.productAdmin && <button type="button" aria-pressed={tab === 'product'} onClick={() => switchTab('product')}><Glyph name="settings" />Review process & notifications</button>}{access.financeRead && <button type="button" aria-pressed={tab === 'finance'} onClick={() => switchTab('finance')}><Glyph name="value" />Finance defaults</button>}</div>
    {error && <p className="v2-negative" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {tab === 'finance' ? <ValueWorkspace records={records} access={access} settings refreshed={refreshed} dirtyChanged={financeEdited} /> : !config || !setupDone ? <FirstRunSetup config={config} admin={access.productAdmin} reloadConfig={reloadFresh} /> : <>
      <FirstRunSetup config={config} admin={access.productAdmin} reloadConfig={reloadFresh} />
      <form className="stack" onSubmit={event => void save(event)}><fieldset className="domain-fieldset stack" disabled={busy || !access.productAdmin}>
        <section className="panel"><h3 className="section-title"><Glyph name="list" />Review process</h3><p>Every use case starts with solutioning review and ends with the solutioning team's final decision. Add specialist reviews where your organization needs them.</p>
          <div className="mode-cards"><article className="mode-card"><div className="panelHead"><h4><Glyph name="platform" />{modeDescriptions.platform.title}</h4><span className="mode-state">Always on</span></div><p>{modeDescriptions.platform.purpose}</p><small>{modeDescriptions.platform.on}</small></article>
            {(['security', 'finance'] as const).map(domain => <article className={`mode-card ${config[domain] ? 'is-enabled' : ''}`} key={domain}><div className="panelHead"><h4><Glyph name={domain === 'security' ? 'security' : 'value'} />{modeDescriptions[domain].title}</h4><label className="mode-switch"><input type="checkbox" role="switch" checked={config[domain]} onChange={event => change(domain, event.target.checked)} /><span>{domain === 'security' ? 'Security' : 'Finance'} review</span><b className="mode-switch__state" aria-hidden="true">{config[domain] ? 'On' : 'Off'}</b></label></div><p>{modeDescriptions[domain].purpose}</p><small>{config[domain] ? modeDescriptions[domain].on : modeDescriptions[domain].off}</small></article>)}
          </div><p className="settings-help"><Glyph name="book" />Changes apply to new assessments. Existing assessments keep their original required reviews. When both specialist reviews are On, they can run in parallel after solutioning review.</p>
        </section>
        <section className="panel"><div className="panelHead"><h3 className="section-title"><Glyph name="send" />Team notifications</h3><span className="mode-state">{anySending ? 'Some notifications enabled' : 'All notifications Off'}</span></div><p>Notify the owning team when their work is ready. Turning a notification Off does not remove the review requirement.</p>
          <div className="routing-cards">{notificationDomains.map(domain => {
            const routing = config.routing[domain];
            return <article className="routing-card" key={domain} data-notification-domain={domain}><h4 className="section-title"><Glyph name={domain === 'platform' ? 'platform' : domain === 'security' ? 'security' : 'value'} />{domainLabels[domain]}</h4><p className="muted">{domain === 'platform' ? 'Receives prompts for the initial solutioning review and the final Decision stage.' : `Receives a prompt when the ${domain} review is ready after solutioning review.`}</p><div className="v2-form-grid">
              <label className="v2-field"><span>Review owner team</span><select required value={routing.teamId} onChange={event => route(domain, 'teamId', event.target.value)}><option value="">Choose an owner team</option>{teams.map(team => <option key={team.teamid} value={team.teamid}>{team.name}</option>)}</select><small>Team membership and permissions are managed in the Power Platform admin center. This setting does not add people.</small></label>
              <label className="v2-check"><input type="checkbox" checked={routing.enabled} onChange={event => route(domain, 'enabled', event.target.checked)} />Send Teams prompts for this team</label>
            </div>{routing.enabled && <div className="v2-form-grid"><label className="v2-field"><span>Teams destination</span><select value={routing.destination} onChange={event => route(domain, 'destination', Number(event.target.value))}><option value={V}>Individual messages</option><option value={V + 1}>Existing channel</option><option value={V + 2}>Existing group chat</option></select></label>
              {routing.destination === V ? <label className="v2-field"><span>Individual recipients</span><textarea value={routing.recipients} onChange={event => route(domain, 'recipients', event.target.value)} maxLength={2000} placeholder="person@example.com; other@example.com" /><small>Use up to 20 individual email addresses, separated by semicolons.</small></label> : routing.destination === V + 1 ? <><label className="v2-field"><span>Teams team ID</span><input value={routing.teamsTeam} onChange={event => route(domain, 'teamsTeam', event.target.value)} maxLength={200} /></label><label className="v2-field"><span>Channel ID</span><input value={routing.teamsChannel} onChange={event => route(domain, 'teamsChannel', event.target.value)} maxLength={300} /></label></> : <label className="v2-field"><span>Group-chat ID</span><input value={routing.teamsChat} onChange={event => route(domain, 'teamsChat', event.target.value)} maxLength={300} /><small>Use an existing Teams conversation, not a security-group ID. No new group or chat is created.</small></label>}
            </div>}</article>;
          })}</div>{(!config.security || !config.finance) && <p className="muted">Notification settings for a specialist team appear when its review mode is On. Saved recipients are retained while a mode is Off; its prompts are paused.</p>}
        </section>
        <section className="panel"><h3 className="section-title"><Glyph name="mail" />Requester decision email</h3><p>Send the requester the final outcome and the solutioning team's next steps. Completing the specialist reviews alone does not send this email.</p><label className="v2-check"><input type="checkbox" checked={config.completionEmail} onChange={event => change('completionEmail', event.target.checked)} />Send an email when the solutioning team records the final decision</label><p className="muted">{config.completionEmail ? 'On: one decision email is sent per assessment, using the delivery audience selected below.' : 'Off: the decision remains available in the app, but no requester email is sent.'}</p>
          <details className="settings-disclosure"><summary>Customize the decision email</summary><div className="v2-form-grid"><label className="v2-field"><span>Email subject</span><input value={config.emailSubject} onChange={event => change('emailSubject', event.target.value)} maxLength={225} /></label><label className="v2-field"><span>Email message</span><textarea value={config.emailBody} onChange={event => change('emailBody', event.target.value)} maxLength={4000} /></label></div><p className="muted">Include {'{decision}'} for the outcome and {'{nextSteps}'} for the solutioning team's requester-facing response. You can also use {'{greeting}'} (for example "Hello Jane,"), {'{useCaseNumber}'}, {'{useCaseTitle}'} and {'{statusLink}'}. Internal review notes are never copied into this email.</p></details>
        </section>
        <section className="panel"><h3 className="section-title"><Glyph name="settings" />Delivery settings</h3><p>Choose who receives enabled messages. These controls help you review the setup before rolling notifications out to teams and requesters.</p><details className="settings-disclosure"><summary>Delivery audience & app link</summary>
          <label className="v2-field"><span>Delivery audience</span><select value={config.testOnly ? 'designated' : 'configured'} onChange={event => change('testOnly', event.target.value === 'designated')}><option value="designated">Designated recipient</option><option value="configured">Configured teams and requesters</option></select></label><p className="delivery-audience-help">{config.testOnly ? deliveryAudienceHelp.designated : deliveryAudienceHelp.configured}</p>
          {config.testOnly && <label className="v2-field"><span>Designated recipient email</span><input type="email" value={config.testRecipient} onChange={event => change('testRecipient', event.target.value)} maxLength={320} /></label>}
          <label className="v2-field"><span>Use-case app link</span><input type="url" value={config.appUrl} onChange={event => change('appUrl', event.target.value)} maxLength={1000} /><small>Used for the Open assessment link in messages. Paste the HTTPS Power Apps Play link for this app.</small></label>
        </details><p className="settings-help"><Glyph name={config.testOnly ? 'people' : 'send'} />{config.testOnly ? `Current audience: designated recipient ${config.testRecipient || '(not configured)'}. Requesters and review teams will not receive messages.` : 'Current audience: the configured review recipients and the requester.'}</p></section>
        <button className="btn primary"><Glyph name="check" />{busy ? 'Saving...' : 'Save organization settings'}</button>
      </fieldset></form>
      <section className="panel"><div className="panelHead"><h3 className="section-title"><Glyph name="mail" />Delivery log</h3><button className="btn" disabled={busy || dirty} onClick={() => void reload()}><Glyph name="refresh" />Refresh delivery log</button></div><p className="muted">See what was queued, sent or could not be confirmed. Sent means the messaging service accepted the message, not that the recipient has read it. Investigate an unconfirmed delivery before sending again.</p>
        <details className="settings-disclosure"><summary>Check message delivery</summary><p className="muted">Send a delivery check only to your signed-in account. Save designated-recipient delivery with your email selected before using these controls. A delivery check does not notify a requester or change a decision.</p><div className="links"><button className="btn" disabled={busy || dirty || !config.testOnly || config.testRecipient.toLowerCase() !== email.toLowerCase()} onClick={() => void checkDelivery('teams')}><Glyph name="teams" />Check Teams delivery</button><button className="btn" disabled={busy || dirty || !config.testOnly || config.testRecipient.toLowerCase() !== email.toLowerCase()} onClick={() => void checkDelivery('email')}><Glyph name="mail" />Check email delivery</button></div></details>
        <div className="v2-table"><table><thead><tr><th>Notification</th><th>Recipient</th><th>Status</th><th>Delivery details</th></tr></thead><tbody>{deliveries.map(row => <tr key={row.sams_notificationdeliveryid}><td>{deliveryEventLabel(row.sams_event)}<small>{row.sams_istest ? 'Designated-recipient delivery' : 'Configured recipients'}</small></td><td>{row.sams_recipient || 'Configured chat or channel'}</td><td>{deliveryLabels[(row.sams_deliverystate ?? V) - V] ?? 'Unknown delivery state'}</td><td>{row.sams_error || (row.sams_deliveredon ? new Date(row.sams_deliveredon).toLocaleString() : 'Awaiting delivery confirmation')}</td></tr>)}</tbody></table>{!deliveries.length && <p>No messages have been recorded. Enable the notifications your organization needs when you are ready.</p>}</div>
      </section>
    </>}
  </div>;
}
