// Client-side list model for My reviews and All use cases: rows, Dynamics-style column filters and sorting.
import { CREDIT_LABELS, CREDIT_OPTIONS, STATUS_LABELS, TOOL_LABELS, TOOL_OPTIONS, URGENCY_LABELS, creditBandFor, type UseCaseRecord } from '../../domain.ts';
import { QUADRANTS, QUADRANT_LABELS, quadrantFor, quadrantFromValue, type Quadrant } from './quadrant.ts';
import { DATE_PRESETS, dayStart, formatDay, presetRange, type DatePreset } from './dates.ts';
import { VALUE_TYPES, alsoOutcomes, valueType, type ValueType } from './valueType.ts';
import { caseHours } from './value.ts';

export interface ListRow {
  id: string; number: string; title: string; department: string;
  solution: string | null; solutionFull: string | null; connectors: string[]; status: string; statusValue: number | null;
  urgency: string | null; urgencyValue: number | null; quadrant: Quadrant | null; valueScore: number | null; feasibilityScore: number | null;
  hours: number | null; credits: number | null; band: string; roi: number | null; benefit: number | null; submitted: string | null;
  cashRoi: number | null; cashBenefit: number | null; valueType: ValueType; alsoOutcomes: boolean;
  stepLabels: string[]; stepProgress: string; stepOrder: number | null;
}

export type ColumnKey = 'title' | 'step' | 'solution' | 'connectors' | 'status' | 'urgency' | 'quadrant' | 'hours' | 'benefit' | 'valueType' | 'credits' | 'roi' | 'cashRoi' | 'submitted';
export type ColumnType = 'text' | 'choice' | 'number' | 'date';
export type ColumnFilter =
  | { kind: 'set'; values: string[] }
  | { kind: 'text'; text: string }
  | { kind: 'number'; op: 'gte' | 'lte' | 'between'; min: number | null; max: number | null }
  | { kind: 'date'; preset: DatePreset; from: string; to: string };
export type FilterKey = ColumnKey | 'band';
export interface Column { key: ColumnKey; label: string; type: ColumnType; numeric?: boolean; values?: (row: ListRow) => string[]; order?: string[]; number?: (row: ListRow) => number | null; sort: (row: ListRow) => string | number | null }

const NOT_SCORED = 'Not scored';
// Compact solution names; text after " · " is shown as a second line. The full name is shown on hover.
export const TOOL_SHORT: Record<number, string> = {
  726410000: 'M365 Copilot', 726410001: 'Copilot Cowork', 726410002: 'Agent Builder', 726410003: 'Copilot Studio · Standard',
  726410004: 'Copilot Studio · Microsoft Copilot harness', 726410005: 'Microsoft Foundry', 726410006: 'Power Automate',
};
export const URGENCY_SHORT: Record<number, string> = { 726410000: 'Exploring', 726410001: '6 months', 726410002: '3 months', 726410003: 'ASAP' };
const NO_FORECAST = 'No forecast';
export const BAND_ORDER = [...CREDIT_OPTIONS.map(option => CREDIT_LABELS[option]), NO_FORECAST];
const STATUS_ORDER = Object.keys(STATUS_LABELS).map(Number).sort((a, b) => a - b).map(value => STATUS_LABELS[value]);
const URGENCY_ORDER = Object.keys(URGENCY_LABELS).map(Number).sort((a, b) => a - b).map(value => URGENCY_LABELS[value]);

export const quadrantLabel = (row: Pick<ListRow, 'quadrant'>) => row.quadrant ? QUADRANT_LABELS[row.quadrant] : NOT_SCORED;

export function toListRow(record: UseCaseRecord, step?: { labels: string[]; progress: string; order: number | null }): ListRow {
  const tool = record.finalTool ?? record.recommendedTool;
  const band = creditBandFor(record.estimatedMonthlyCredits) ?? record.creditBand;
  // Scores are the source of truth (Solutioning can change them); the stored quadrant mirrors them a run later.
  const quadrant = quadrantFor(record.valueScore, record.feasibilityScore) ?? quadrantFromValue(record.valueQuadrant);
  return {
    id: record.id, number: record.number ?? '', title: record.title, department: record.raw?.sams_department?.trim() || '',
    solution: tool === null ? null : TOOL_SHORT[tool] ?? TOOL_LABELS[tool] ?? null, solutionFull: tool === null ? null : TOOL_LABELS[tool] ?? null,
    connectors: (record.connectorSummary ?? record.systems.map(system => system.name).join(', ')).split(',').map(name => name.trim()).filter(Boolean),
    status: record.status === null ? 'Not set' : STATUS_LABELS[record.status] ?? 'Not set', statusValue: record.status,
    urgency: record.urgency === null ? null : URGENCY_LABELS[record.urgency] ?? null, urgencyValue: record.urgency,
    quadrant, valueScore: record.valueScore, feasibilityScore: record.feasibilityScore,
    hours: caseHours(record), credits: record.estimatedMonthlyCredits, band: band === null ? NO_FORECAST : CREDIT_LABELS[band] ?? NO_FORECAST,
    roi: record.forecastRoiPercent, benefit: record.forecastAnnualBenefit, submitted: record.createdOn,
    cashRoi: record.forecastCashAnnualBenefit ? record.forecastCashRoiPercent : null, cashBenefit: record.forecastCashAnnualBenefit,
    valueType: valueType({ focus: record.benefitFocus, total: record.forecastAnnualBenefit, cash: record.forecastCashAnnualBenefit }), alsoOutcomes: alsoOutcomes(record.benefitFocus),
    stepLabels: step?.labels ?? [], stepProgress: step?.progress ?? '', stepOrder: step?.order ?? null,
  };
}

export function buildColumns(showStep: boolean, stepLabel = 'Your step'): Column[] {
  return [
    { key: 'title', label: 'Use case', type: 'text', sort: row => row.title.toLowerCase() },
    ...(showStep ? [{ key: 'step' as ColumnKey, label: stepLabel, type: 'choice' as ColumnType, values: (row: ListRow) => row.stepLabels, order: ['Solutioning', 'Security', 'Finance', 'Final decision'], sort: (row: ListRow) => row.stepOrder }] : []),
    { key: 'solution', label: 'Solution', type: 'choice', values: row => [row.solution ?? 'Not set'], order: [...TOOL_OPTIONS.map(option => TOOL_SHORT[option] ?? TOOL_LABELS[option]), 'Not set'], sort: row => row.solution },
    { key: 'connectors', label: 'Connectors', type: 'choice', values: row => row.connectors, sort: row => row.connectors.join(', ').toLowerCase() || null },
    { key: 'status', label: 'Status', type: 'choice', values: row => [row.status], order: [...STATUS_ORDER, 'Not set'], sort: row => row.statusValue },
    { key: 'submitted', label: 'Submitted', type: 'date', sort: row => row.submitted },
    { key: 'urgency', label: 'Urgency', type: 'choice', values: row => [row.urgency ?? 'Not set'], order: [...URGENCY_ORDER, 'Not set'], sort: row => row.urgencyValue },
    { key: 'quadrant', label: 'Quadrant', type: 'choice', values: row => [quadrantLabel(row)], order: [...QUADRANTS.map(key => QUADRANT_LABELS[key]), NOT_SCORED], sort: row => row.quadrant ? QUADRANTS.indexOf(row.quadrant) : null },
    { key: 'hours', label: 'Hours / mo', type: 'number', numeric: true, number: row => row.hours, sort: row => row.hours },
    { key: 'benefit', label: 'Benefit / yr', type: 'number', numeric: true, number: row => row.benefit, sort: row => row.benefit },
    // Value that is not redeployable time: what kind of return the case is for, and the ROI of its cash savings alone.
    { key: 'valueType', label: 'Value type', type: 'choice', values: row => [row.valueType], order: VALUE_TYPES, sort: row => VALUE_TYPES.indexOf(row.valueType) },
    { key: 'credits', label: 'Credits / mo', type: 'number', numeric: true, values: row => [row.band], order: BAND_ORDER, number: row => row.credits, sort: row => row.credits },
    { key: 'roi', label: 'ROI', type: 'number', numeric: true, number: row => row.roi === null ? null : Math.round(row.roi), sort: row => row.roi },
    { key: 'cashRoi', label: 'Cash ROI', type: 'number', numeric: true, number: row => row.cashRoi === null ? null : Math.round(row.cashRoi), sort: row => row.cashRoi },
  ];
}

export function matches(column: Column, filter: ColumnFilter, row: ListRow, now = new Date()): boolean {
  switch (filter.kind) {
    case 'set': return (column.values?.(row) ?? []).some(value => filter.values.includes(value));
    case 'text': return `${row.title} ${row.number} ${row.department}`.toLowerCase().includes(filter.text.toLowerCase());
    case 'number': {
      const value = column.number?.(row) ?? null;
      if (value === null) return false;
      return (filter.op === 'lte' || filter.min === null || value >= filter.min) && (filter.op === 'gte' || filter.max === null || value <= filter.max);
    }
    case 'date': {
      if (!row.submitted) return false;
      const [from, to] = presetRange(filter.preset, now, filter.from, filter.to);
      const value = dayStart(new Date(row.submitted));
      return (!from || value >= from) && (!to || value <= to);
    }
  }
}

export function bandMatches(filter: ColumnFilter, row: ListRow) {
  return filter.kind !== 'set' || filter.values.includes(row.band);
}

export function describeFilter(column: Column, filter: ColumnFilter): string {
  switch (filter.kind) {
    case 'set': return filter.values.length <= 2 ? filter.values.join(', ') : `${filter.values.length} selected`;
    case 'text': return `contains “${filter.text}”`;
    case 'number': {
      const fmt = (value: number | null) => value === null ? '?' : column.key === 'roi' || column.key === 'cashRoi' ? `${value}%` : column.key === 'hours' ? `${value.toLocaleString('en-US')} h` : value.toLocaleString('en-US');
      return filter.op === 'gte' ? `≥ ${fmt(filter.min)}` : filter.op === 'lte' ? `≤ ${fmt(filter.max)}` : `${fmt(filter.min)} – ${fmt(filter.max)}`;
    }
    case 'date': return filter.preset === 'custom' ? `${filter.from ? formatDay(`${filter.from}T12:00:00`) : 'any'} – ${filter.to ? formatDay(`${filter.to}T12:00:00`) : 'any'}` : DATE_PRESETS.find(preset => preset.id === filter.preset)?.label ?? '';
  }
}

export function applyList(rows: ListRow[], columns: Column[], filters: Partial<Record<FilterKey, ColumnFilter>>, query: string, sort: { key: ColumnKey; dir: 1 | -1 }, now = new Date()): ListRow[] {
  const text = query.trim().toLowerCase();
  const sortColumn = columns.find(column => column.key === sort.key);
  return rows
    .filter(row => !text || `${row.number} ${row.title} ${row.department} ${row.connectors.join(' ')}`.toLowerCase().includes(text))
    .filter(row => columns.every(column => { const filter = filters[column.key]; return !filter || matches(column, filter, row, now); }))
    .filter(row => !filters.band || bandMatches(filters.band, row))
    .sort((a, b) => {
      if (!sortColumn) return 0;
      const left = sortColumn.sort(a); const right = sortColumn.sort(b);
      if (left === right) return (b.submitted ?? '').localeCompare(a.submitted ?? '');
      if (left === null) return 1;
      if (right === null) return -1;
      return (left < right ? -1 : 1) * sort.dir;
    });
}

export function choiceOptions(rows: ListRow[], values: (row: ListRow) => string[], order?: string[]) {
  const counts = new Map<string, number>();
  rows.forEach(row => new Set(values(row)).forEach(option => counts.set(option, (counts.get(option) ?? 0) + 1)));
  const rank = (key: string) => { const index = order?.indexOf(key) ?? -1; return index === -1 ? Number.MAX_SAFE_INTEGER : index; };
  return [...counts.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map(key => ({ key, count: counts.get(key) ?? 0 }));
}
