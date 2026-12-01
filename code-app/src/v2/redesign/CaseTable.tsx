import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Glyph } from '../Icons';
import { CreditBand, creditBandFor } from '../../domain';
import { formatMoney } from '../../components/viewUtils';
import { current, financeSkipped } from '../workspaceStore';
import { DEFAULT_CURRENCY } from './value';
import { DATE_PRESETS, formatDay, relativeAge, type DatePreset } from './dates';
import { QUADRANT_HINTS } from './quadrant';
import { VALUE_TYPE_HINTS } from './valueType';
import { URGENCY_SHORT, applyList, buildColumns, choiceOptions, describeFilter, quadrantLabel, type Column, type ColumnFilter, type ColumnKey, type FilterKey, type ListRow } from './listModel';
import { exportFileName, listSheets } from './listExport';
import { downloadWorkbook, workbook } from '../xlsxWriter';
import { NotAvailable } from '../NotAvailable';
import { CREDITS_TIP, HOURS_TIP, NO_CASH_TIP, caseTip, intakeBenefitTip } from '../unavailableTips';
import './caseTable.css';

const count = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('en-US').format(value);
const compactMoney = (value: number) => formatMoney(value, current().rates?.currency ?? DEFAULT_CURRENCY, true);
// A blank figure in a row explains itself on hover; the row is the button, so the tip is not a separate focus stop.
const blank = (tip: string) => <span className="cs-muted"><NotAvailable label="—" tip={tip} focusable={false} /></span>;
const financial = (id: string) => current().financial.find(item => item.id === id);
const bandClass = (credits: number | null) => { const band = creditBandFor(credits); return band === CreditBand.High ? 'high' : band === CreditBand.Medium ? 'medium' : band === CreditBand.Low ? 'low' : band === CreditBand.Included ? 'included' : 'none'; };

function sortLabels(column: Column): [string, string] {
  if (column.type === 'date') return ['Oldest to newest', 'Newest to oldest'];
  if (column.type === 'number') return ['Smallest to largest', 'Largest to smallest'];
  if (column.order) return ['First to last', 'Last to first'];
  return ['A to Z', 'Z to A'];
}

function ColumnMenu({ column, rows, filter, bandFilter, sort, anchor, close, applySort, applyFilter, applyBand }: {
  column: Column; rows: ListRow[]; filter?: ColumnFilter; bandFilter?: ColumnFilter; sort: { key: ColumnKey; dir: 1 | -1 }; anchor: DOMRect; close: () => void;
  applySort: (dir: 1 | -1) => void; applyFilter: (filter: ColumnFilter | null) => void; applyBand: (filter: ColumnFilter | null) => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>(filter?.kind === 'set' ? filter.values : []);
  const [bands, setBands] = useState<string[]>(bandFilter?.kind === 'set' ? bandFilter.values : []);
  const [text, setText] = useState(filter?.kind === 'text' ? filter.text : '');
  const [op, setOp] = useState<'gte' | 'lte' | 'between'>(filter?.kind === 'number' ? filter.op : 'gte');
  const [min, setMin] = useState<number | null>(filter?.kind === 'number' ? filter.min : null);
  const [max, setMax] = useState<number | null>(filter?.kind === 'number' ? filter.max : null);
  const [preset, setPreset] = useState<DatePreset>(filter?.kind === 'date' ? filter.preset : 'last30');
  const [from, setFrom] = useState(filter?.kind === 'date' ? filter.from : '');
  const [to, setTo] = useState(filter?.kind === 'date' ? filter.to : '');
  const [ascending, descending] = sortLabels(column);
  const checklist = (list: { key: string; count: number }[], chosen: string[], set: (next: string[]) => void, withSearch: boolean) => {
    const visible = list.filter(option => !search || option.key.toLowerCase().includes(search.toLowerCase()));
    return <>
      {withSearch && <input type="search" className="cs-menu__search" aria-label={`Search ${column.label}`} placeholder={`Search ${column.label.toLowerCase()}`} value={search} onChange={event => setSearch(event.target.value)} autoFocus />}
      <label className="cs-menu__option cs-menu__all"><input type="checkbox" checked={visible.length > 0 && visible.every(option => chosen.includes(option.key))} onChange={event => set(event.target.checked ? [...new Set([...chosen, ...visible.map(option => option.key)])] : chosen.filter(value => !visible.some(option => option.key === value)))} />Select all</label>
      <div className="cs-menu__list">{visible.map(option => <label key={option.key} className="cs-menu__option"><input type="checkbox" checked={chosen.includes(option.key)} onChange={event => set(event.target.checked ? [...chosen, option.key] : chosen.filter(value => value !== option.key))} /><span>{option.key}</span><small>{option.count}</small></label>)}{!visible.length && <p className="muted">No matches</p>}</div>
    </>;
  };
  function apply() {
    if (column.type === 'choice') applyFilter(selected.length ? { kind: 'set', values: selected } : null);
    if (column.type === 'text') applyFilter(text.trim() ? { kind: 'text', text: text.trim() } : null);
    if (column.type === 'number') { applyFilter(min === null && max === null ? null : { kind: 'number', op, min, max }); if (column.key === 'credits') applyBand(bands.length ? { kind: 'set', values: bands } : null); }
    if (column.type === 'date') applyFilter(preset === 'custom' && !from && !to ? null : { kind: 'date', preset, from, to });
    close();
  }
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 300));
  const unit = column.key === 'roi' || column.key === 'cashRoi' ? ' %' : column.key === 'hours' ? ' hours' : '';
  return <>
    <div className="cs-menu__scrim" onClick={close} aria-hidden="true" />
    <div className="cs-menu" role="dialog" aria-label={`${column.label} column options`} style={{ top: anchor.bottom + 4, left, maxHeight: `calc(100vh - ${Math.round(anchor.bottom) + 16}px)` }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <button type="button" className={`cs-menu__item ${sort.key === column.key && sort.dir === 1 ? 'is-on' : ''}`} onClick={() => { applySort(1); close(); }}>↑ {ascending}</button>
      <button type="button" className={`cs-menu__item ${sort.key === column.key && sort.dir === -1 ? 'is-on' : ''}`} onClick={() => { applySort(-1); close(); }}>↓ {descending}</button>
      <hr />
      <p className="cs-menu__title"><Glyph name="list" />Filter by</p>
      {column.type === 'choice' && column.values && checklist(choiceOptions(rows, column.values, column.order), selected, setSelected, true)}
      {column.type === 'text' && <input type="search" className="cs-menu__search" aria-label={`${column.label} contains`} placeholder="Contains…" value={text} onChange={event => setText(event.target.value)} autoFocus />}
      {column.type === 'number' && <>
        {column.key === 'credits' && column.values && <><p className="cs-menu__sub">Credit band</p>{checklist(choiceOptions(rows, column.values, column.order), bands, setBands, false)}<p className="cs-menu__sub">Credits / month</p></>}
        <select aria-label="Comparison" value={op} onChange={event => setOp(event.target.value as typeof op)}><option value="gte">Greater than or equal to</option><option value="lte">Less than or equal to</option><option value="between">Between</option></select>
        <div className="cs-menu__pair">{op !== 'lte' && <input type="number" aria-label={`Minimum${unit}`} placeholder={`Min${unit}`} value={min ?? ''} onChange={event => setMin(event.target.value === '' ? null : Number(event.target.value))} />}{op !== 'gte' && <input type="number" aria-label={`Maximum${unit}`} placeholder={`Max${unit}`} value={max ?? ''} onChange={event => setMax(event.target.value === '' ? null : Number(event.target.value))} />}</div>
      </>}
      {column.type === 'date' && <>
        <select aria-label="Date range" value={preset} onChange={event => setPreset(event.target.value as DatePreset)}>{DATE_PRESETS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
        {preset === 'custom' && <div className="cs-menu__pair"><label>From<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label><label>To<input type="date" value={to} onChange={event => setTo(event.target.value)} /></label></div>}
      </>}
      <div className="cs-menu__actions"><button type="button" className="btn" onClick={() => { applyFilter(null); if (column.key === 'credits') applyBand(null); close(); }}>Clear filter</button><button type="button" className="btn primary" onClick={apply}>Apply</button></div>
    </div>
  </>;
}

const HIDDEN_KEY = 'aucs-hidden-columns';
// Column widths in px; the use case column takes the remaining space.
const WIDTHS: Record<ColumnKey, string> = { title: 'minmax(240px, 1fr)', step: '132px', solution: '136px', connectors: '150px', status: '108px', urgency: '100px', quadrant: '104px', hours: '100px', benefit: '96px', valueType: '112px', credits: '112px', roi: '64px', cashRoi: '80px', submitted: '100px' };
const STATUS_TONE: Record<string, string> = { 'Needs info': 'warn', 'Declined': 'danger', 'Approved': 'ok', 'In build': 'ok', 'Live': 'ok' };

function readHidden(): ColumnKey[] { try { return JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? '[]') as ColumnKey[]; } catch { return []; } }

function two(main: ReactNode, sub?: ReactNode, className = '') {
  return <span className={`cs-two ${className}`}>{main}{sub ? <small>{sub}</small> : null}</span>;
}

function cell(column: ColumnKey, row: ListRow) {
  switch (column) {
    case 'title': return <span key={column} className="cs-title" title={row.title}>{two(<b>{row.title}</b>, <><span className="cs-id">{row.number}</span>{row.department ? ` · ${row.department}` : ''}</>)}</span>;
    case 'step': {
      const label = row.stepLabels.join(' + ');
      const sub = row.stepProgress || (row.stepLabels.length > 1 ? 'In parallel' : '');
      return <span key={column} title={label || undefined}>{label ? two(<b className={row.stepLabels.includes('Final decision') ? 'cs-decision-tag' : ''}>{label}</b>, sub) : <span className="cs-muted">—</span>}</span>;
    }
    case 'solution': {
      if (!row.solution) return <span key={column}><span className="cs-muted">Not set</span></span>;
      const [main, variant] = row.solution.split(' · ');
      return <span key={column} title={row.solutionFull ?? undefined}>{two(<span>{main}</span>, variant)}</span>;
    }
    case 'connectors': return <span key={column} className="cs-conns" title={row.connectors.join(', ') || undefined}>{row.connectors.length ? <><span className="cs-chip">{row.connectors[0]}</span>{row.connectors.length > 1 && <span className="cs-more">+{row.connectors.length - 1}</span>}</> : <span className="cs-muted">—</span>}</span>;
    case 'status': return <span key={column}><span className={`cs-status cs-status--${STATUS_TONE[row.status] ?? 'neutral'}`} title={row.status}>{row.status}</span></span>;
    case 'urgency': return <span key={column}><span className={`cs-urgency cs-urgency--${row.urgencyValue === null ? 'none' : row.urgencyValue % 10}`} title={row.urgency ?? 'Not set'}>{row.urgencyValue === null ? 'Not set' : URGENCY_SHORT[row.urgencyValue] ?? row.urgency}</span></span>;
    case 'quadrant': return <span key={column} title={row.quadrant ? QUADRANT_HINTS[row.quadrant] : 'No value or feasibility score yet'}>{two(<span className={`cs-quadrant cs-quadrant--${row.quadrant ?? 'none'}`}>{quadrantLabel(row)}</span>, row.quadrant ? `V${row.valueScore} · F${row.feasibilityScore}` : '')}</span>;
    case 'hours': return <span key={column} className="is-num">{row.hours === null ? blank(HOURS_TIP) : <b>{count(row.hours)}</b>}</span>;
    case 'benefit': return <span key={column} className="is-num" title={row.benefit === null ? undefined : 'Economic benefit a year: redeployable hours × standard hourly cost, plus any cash benefit'}>{row.benefit === null ? blank(intakeBenefitTip(row.hours)) : <b>{compactMoney(row.benefit)}</b>}</span>;
    case 'valueType': return <span key={column} title={VALUE_TYPE_HINTS[row.valueType]}>{two(<span className={`cs-valuetype cs-valuetype--${row.valueType === 'Not valued' ? 'none' : row.valueType === 'Other outcomes' ? 'outcomes' : row.valueType === 'Time savings' ? 'time' : 'cash'}`}>{row.valueType}</span>, row.alsoOutcomes && row.valueType !== 'Other outcomes' ? '+ other outcomes' : row.cashBenefit ? `${compactMoney(row.cashBenefit)} cash / yr` : '')}</span>;
    case 'credits': return <span key={column} className="is-num" title={row.credits === null ? undefined : row.band}>{two(row.credits === null ? blank(CREDITS_TIP) : <b>{count(row.credits)}</b>, <span className={`cs-band cs-band--${bandClass(row.credits)}`}>{row.band}</span>, 'is-end')}</span>;
    case 'roi': return <span key={column} className="is-num">{row.roi === null ? blank(caseTip(financial(row.id), current().rates, financeSkipped(row.id))) : <b className={`cs-roi ${row.roi < 0 ? 'is-neg' : ''}`}>{Math.round(row.roi)}%</b>}</span>;
    case 'cashRoi': return <span key={column} className="is-num" title={row.cashRoi === null ? undefined : 'First-year ROI from cash savings alone, excluding redeployable-hours value'}>{row.cashRoi === null ? blank(row.cashBenefit ? caseTip(financial(row.id), current().rates, financeSkipped(row.id)) : NO_CASH_TIP) : <b className={`cs-roi ${row.cashRoi < 0 ? 'is-neg' : ''}`}>{Math.round(row.cashRoi)}%</b>}</span>;
    case 'submitted': return <span key={column}>{row.submitted ? two(<time dateTime={row.submitted}>{formatDay(row.submitted)}</time>, relativeAge(row.submitted)) : <span className="cs-muted">—</span>}</span>;
  }
}

export function CaseTable({ rows, open, showStep = false, stepLabel = 'Your step', emptyHint = 'Try removing a filter.', view = 'All use cases' }: { rows: ListRow[]; open: (id: string) => void; showStep?: boolean; stepLabel?: string; emptyHint?: string; view?: string }) {
  const columns = useMemo(() => buildColumns(showStep, stepLabel), [showStep, stepLabel]);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Partial<Record<FilterKey, ColumnFilter>>>({});
  const [sort, setSort] = useState<{ key: ColumnKey; dir: 1 | -1 }>({ key: 'submitted', dir: -1 });
  const [menu, setMenu] = useState<{ key: ColumnKey; anchor: DOMRect } | null>(null);
  const [hidden, setHiddenState] = useState<ColumnKey[]>(readHidden);
  const [chooser, setChooser] = useState(false);
  const [exported, setExported] = useState('');
  const setHidden = (next: ColumnKey[]) => { setHiddenState(next); try { window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)); } catch { /* storage unavailable: applies to this session only */ } };
  const visible = columns.filter(column => column.key === 'title' || !hidden.includes(column.key));
  const shown = useMemo(() => applyList(rows, columns, filters, query, sort), [rows, columns, filters, query, sort]);
  const creditColumn = columns.find(column => column.key === 'credits');
  const chips = (Object.entries(filters) as [FilterKey, ColumnFilter][]).filter(([, filter]) => filter);
  const filterColumn = (key: FilterKey) => key === 'band' && creditColumn ? { ...creditColumn, label: 'Credit band' } : columns.find(entry => entry.key === key);
  // The export is exactly what is on screen: the filtered, searched and sorted rows, and the visible columns.
  function exportList() {
    const sortColumn = columns.find(column => column.key === sort.key);
    const [up, down] = sortColumn ? sortLabels(sortColumn) : ['', ''];
    try {
      const sheets = listSheets(shown, visible, {
        view, search: query, total: rows.length, currency: current().rates?.currency ?? DEFAULT_CURRENCY,
        filters: chips.flatMap(([key, filter]) => { const column = filterColumn(key); return column ? [`${column.label}: ${describeFilter(column, filter)}`] : []; }),
        sort: sortColumn ? `${sortColumn.label} – ${(sort.dir === 1 ? up : down).toLowerCase()}` : 'None',
      });
      downloadWorkbook(workbook(sheets), exportFileName(view));
      setExported(`Exported ${shown.length} use case${shown.length === 1 ? '' : 's'} to Excel.`);
    } catch (failure) { setExported(failure instanceof Error ? `The export could not be created: ${failure.message}` : 'The export could not be created.'); }
  }
  const setFilter = (key: FilterKey, filter: ColumnFilter | null) => setFilters(previous => { const next = { ...previous }; if (filter) next[key] = filter; else delete next[key]; return next; });
  const menuColumn = menu && columns.find(column => column.key === menu.key);
  const minWidth = visible.reduce((total, column) => total + (column.key === 'title' ? 240 : parseInt(WIDTHS[column.key], 10)), 0);
  const gridStyle = { '--cs-cols': visible.map(column => WIDTHS[column.key]).join(' '), minWidth } as CSSProperties;
  return <>
    <div className="cs-listbar">
      <label className="cs-listbar__search"><span className="sr-only-label">Search use cases</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search title, ID, department or connector" /></label>
      <div className="cs-listbar__right">
        <label className="cs-sortby"><span>Sort by</span><select aria-label="Sort by" value={`${sort.key}:${sort.dir}`} onChange={event => { const [key, dir] = event.target.value.split(':'); setSort({ key: key as ColumnKey, dir: Number(dir) === 1 ? 1 : -1 }); }}>
          {columns.flatMap(column => { const [up, down] = sortLabels(column); return [<option key={`${column.key}:-1`} value={`${column.key}:-1`}>{column.label} – {down.toLowerCase()}</option>, <option key={`${column.key}:1`} value={`${column.key}:1`}>{column.label} – {up.toLowerCase()}</option>]; })}
        </select></label>
        <span className="cs-count">Showing <b>{shown.length}</b> of {rows.length}</span>
        <button type="button" className="btn" disabled={!shown.length} onClick={exportList} title="Download the use cases shown, with the current filters, search, sort and columns, as an Excel workbook"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>Export to Excel</button>
        <div className="cs-chooser">
          <button type="button" className="btn" aria-haspopup="dialog" aria-expanded={chooser} onClick={() => setChooser(!chooser)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16M9 3v4M15 10v4M7 17v4" /></svg>Columns{hidden.length > 0 && <span className="cs-chooser__count">{columns.length - visible.length} hidden</span>}</button>
          {chooser && <><div className="cs-menu__scrim" onClick={() => setChooser(false)} aria-hidden="true" />
            <div className="cs-menu cs-chooser__menu" role="dialog" aria-label="Show or hide columns" onKeyDown={event => { if (event.key === 'Escape') setChooser(false); }}>
              <p className="cs-menu__title">Show columns</p>
              {columns.filter(column => column.key !== 'title').map(column => <label key={column.key} className="cs-menu__option"><input type="checkbox" checked={!hidden.includes(column.key)} onChange={event => setHidden(event.target.checked ? hidden.filter(key => key !== column.key) : [...hidden, column.key])} /><span>{column.label}</span></label>)}
              <div className="cs-menu__actions"><button type="button" className="btn" disabled={!hidden.length} onClick={() => setHidden([])}>Show all</button><button type="button" className="btn primary" onClick={() => setChooser(false)}>Done</button></div>
            </div></>}
        </div>
      </div>
    </div>
    {exported && <p className="cs-exported" role="status">{exported}</p>}
    {chips.length > 0 && <div className="cs-chiprow" aria-label="Active filters">{chips.map(([key, filter]) => { const column = filterColumn(key); if (!column) return null; return <span key={key} className="cs-filterchip"><b>{column.label}:</b> {describeFilter(column, filter)}<button type="button" aria-label={`Remove ${column.label} filter`} onClick={() => setFilter(key, null)}>×</button></span>; })}<button type="button" className="btn ghost" onClick={() => setFilters({})}>Clear all</button></div>}
    <div className="cs-tablewrap"><div className="cs-table" role="table" aria-label="Use cases" style={gridStyle}>
      <div className="cs-row cs-row--head" role="row">{visible.map(column => {
        const current = sort.key === column.key; const filtered = !!filters[column.key] || (column.key === 'credits' && !!filters.band);
        return <span key={column.key} role="columnheader" aria-sort={current ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={column.numeric ? 'is-num' : ''}>
          <button type="button" aria-haspopup="dialog" aria-expanded={menu?.key === column.key} className={filtered ? 'is-filtered' : ''} title={`Sort or filter by ${column.label}`} onClick={event => setMenu({ key: column.key, anchor: event.currentTarget.getBoundingClientRect() })}>
            <span>{column.label}</span>{filtered && <svg className="cs-funnel" viewBox="0 0 24 24" role="img" aria-label="Filtered"><path d="M3 4h18l-7 8v6l-4 2v-8z" /></svg>}<i aria-hidden="true">{current ? (sort.dir === 1 ? '↑' : '↓') : '⌄'}</i>
          </button></span>;
      })}</div>
      {shown.map(row => <button type="button" role="row" className="cs-row" key={row.id} onClick={() => open(row.id)}>{visible.map(column => cell(column.key, row))}</button>)}
      {!shown.length && <p className="cs-empty">No matching use cases. {emptyHint}</p>}
    </div></div>
    {menu && menuColumn && <ColumnMenu key={menu.key} column={menuColumn} rows={rows} filter={filters[menu.key]} bandFilter={filters.band} sort={sort} anchor={menu.anchor} close={() => setMenu(null)}
      applySort={dir => setSort({ key: menu.key, dir })} applyFilter={filter => setFilter(menu.key, filter)} applyBand={filter => setFilter('band', filter)} />}
  </>;
}
