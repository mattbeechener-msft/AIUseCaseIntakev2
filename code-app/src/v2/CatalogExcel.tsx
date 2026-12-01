import { useRef, useState } from 'react';
import { Glyph } from './Icons';
import { catalogFileName, catalogSheets, planCatalogImport, readCatalogRows, type CatalogImport, type ReferenceConnector } from './catalogWorkbook';
import { connectorApprovalLabels } from './connectorPolicy';
import { importCatalog } from './guidedData';
import { current } from './workspaceStore';
import { readWorkbook } from './xlsxReader';
import { downloadWorkbook, workbook } from './xlsxWriter';

const reference = async (): Promise<ReferenceConnector[]> => (await import('./microsoftConnectors')).MICROSOFT_CONNECTORS;
const failureText = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback;
const MAX_BYTES = 10 * 1024 * 1024;

/** Connector catalog > Download Excel / Upload Excel: the whole catalog and Microsoft's connectors in one workbook. */
export function CatalogExcel({ canImport, workingChanged }: { canImport: boolean; workingChanged: (working: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState(''); const [error, setError] = useState('');
  const [plan, setPlan] = useState<(CatalogImport & { file: string }) | null>(null);
  const [includeBlank, setIncludeBlank] = useState(true);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [working, setWorking] = useState(false);
  function busy(value: boolean) { setWorking(value); workingChanged(value); }

  async function download() {
    setError(''); busy(true); setStatus('Preparing the workbook…');
    try {
      downloadWorkbook(workbook(catalogSheets(current().catalog, await reference())), catalogFileName());
      setStatus('Downloaded. Set the Policy column in Excel (it has a dropdown), save, then choose Upload Excel.');
    } catch (failure) { setStatus(''); setError(failureText(failure, 'The workbook could not be created.')); }
    finally { busy(false); }
  }
  async function upload(file: File) {
    setError(''); setPlan(null); setStatus(`Reading ${file.name}…`); busy(true);
    try {
      if (file.size > MAX_BYTES) throw new Error('That file is larger than 10 MB. Upload the workbook from Download Excel.');
      const { rows, errors } = readCatalogRows(await readWorkbook(new Uint8Array(await file.arrayBuffer())));
      const result = planCatalogImport(current().catalog, rows, await reference());
      setPlan({ ...result, errors: [...errors, ...result.errors], file: file.name }); setIncludeBlank(true); setStatus('');
    } catch (failure) { setStatus(''); setError(failureText(failure, 'The workbook could not be read. Save it as an Excel Workbook (.xlsx) and try again.')); }
    finally { busy(false); if (input.current) input.current.value = ''; }
  }
  async function apply() {
    if (!plan) return;
    setError(''); busy(true);
    try {
      const result = await importCatalog(plan, includeBlank, (done, total) => setProgress([done, total]));
      setPlan(null);
      setStatus(`${result.saved} catalog ${result.saved === 1 ? 'entry' : 'entries'} saved.${result.failures.length ? ` ${result.failures.length} not saved; see below.` : ''}`);
      if (result.failures.length) setError(result.failures.slice(0, 8).join(' · ') + (result.failures.length > 8 ? ` · and ${result.failures.length - 8} more` : ''));
    } catch (failure) { setError(failureText(failure, 'The catalog changes could not be saved.')); }
    finally { busy(false); setProgress(null); }
  }

  const total = plan ? plan.adds.length + plan.updates.length + (includeBlank ? plan.blank.length : 0) : 0;
  const policyChanges = plan?.updates.filter(update => update.changes.some(change => change.startsWith('Policy'))).length ?? 0;
  return <section className="catalog-excel" aria-label="Catalog in Excel">
    <div className="catalog-excel__bar">
      <div><h3><Glyph name="list" />Work on the catalog in Excel</h3><p className="guided-hint">Download your catalog together with every Microsoft connector, set policies in Excel, then upload it. You see a summary and confirm it before anything changes.</p></div>
      <div className="guided-actions">
        <button type="button" className="btn" disabled={working} onClick={() => void download()} title="Your catalog plus the Microsoft connectors not in it yet, with a Policy dropdown"><Glyph name="download" />Download Excel</button>
        {canImport && <><button type="button" className="btn" disabled={working} onClick={() => input.current?.click()} title="Add and update catalog entries from the workbook. You confirm a summary first."><Glyph name="upload" />Upload Excel</button>
          <input ref={input} type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); }} /></>}
      </div>
    </div>
    {status && <p className="guided-success" role="status">{working && <span className="sync-spinner" aria-hidden="true" />}{status}</p>}
    {error && <p className="guided-error" role="alert">{error}</p>}
    {plan && <div className="catalog-excel__preview" role="region" aria-label="Upload summary">
      <h4><Glyph name="list" />Ready to apply: {plan.file}</h4>
      <ul className="catalog-excel__counts">
        <li><b>{plan.adds.length}</b> new, with a policy</li><li><b>{plan.updates.length}</b> to update</li>
        <li><b>{plan.blank.length}</b> new, without a policy</li><li><b>{plan.unchanged}</b> unchanged</li>
      </ul>
      {plan.blank.length > 0 && <label className="guided-check"><input type="checkbox" checked={includeBlank} disabled={working} onChange={event => setIncludeBlank(event.target.checked)} />Also add the {plan.blank.length} connectors without a policy as Not Approved, pending catalog review, so Solutioning can pick them for a case</label>}
      {plan.updates.length > 0 && <details open={plan.updates.length <= 12}><summary>Updates ({plan.updates.length})</summary><ul>{plan.updates.slice(0, 60).map(update => <li key={update.connector.id}><b>{update.connector.name}</b>: {update.changes.join('; ')}</li>)}</ul></details>}
      {plan.adds.length > 0 && <details open={plan.adds.length <= 12}><summary>New, with a policy ({plan.adds.length})</summary><ul>{plan.adds.slice(0, 60).map(row => <li key={row.apiName}><b>{row.name}</b>: {row.approval ? connectorApprovalLabels[row.approval] : ''}</li>)}</ul></details>}
      {plan.errors.length > 0 && <div className="guided-notice" role="note"><b>{plan.errors.length} {plan.errors.length === 1 ? 'row was' : 'rows were'} skipped</b><ul>{plan.errors.slice(0, 12).map(message => <li key={message}>{message}</li>)}</ul>{plan.errors.length > 12 && <small>and {plan.errors.length - 12} more.</small>}</div>}
      {policyChanges > 0 && <p className="guided-hint"><Glyph name="alert" />Changing a policy re-checks open cases that use the connector. That runs in the background and can take a few minutes.</p>}
      <div className="guided-actions">
        <button type="button" className="btn primary" disabled={working || !total} onClick={() => void apply()}><Glyph name="check" />{progress ? `Saving ${progress[0]} of ${progress[1]}…` : total ? `Apply ${total} change${total === 1 ? '' : 's'}` : 'Nothing to apply'}</button>
        <button type="button" className="btn" disabled={working} onClick={() => setPlan(null)}>Cancel</button>
      </div>
      {progress && <p className="guided-hint" role="status"><span className="sync-spinner" aria-hidden="true" />Saving {progress[0]} of {progress[1]}. A large catalog takes a minute or two; keep this page open.</p>}
    </div>}
  </section>;
}
