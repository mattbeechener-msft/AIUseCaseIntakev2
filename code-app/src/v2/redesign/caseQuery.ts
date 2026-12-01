// Translates list column filters and sorting into Dataverse OData for sams_usecases (server-side filtering and paging).
import { presetRange, type DatePreset } from './dates.ts';

export type ListColumn = 'title' | 'solution' | 'connectors' | 'status' | 'urgency' | 'quadrant' | 'band' | 'hours' | 'benefit' | 'credits' | 'roi' | 'cashRoi' | 'submitted';
export type ListFilter =
  | { kind: 'set'; values: number[] }
  | { kind: 'text'; text: string }
  | { kind: 'number'; op: 'gte' | 'lte' | 'between'; min: number | null; max: number | null }
  | { kind: 'date'; preset: DatePreset; from: string; to: string };

export const LIST_FIELDS: Record<ListColumn, string> = {
  title: 'sams_name',
  solution: 'sams_recommendedtool',
  connectors: 'sams_connectorsummary',
  status: 'sams_status',
  urgency: 'sams_urgency',
  quadrant: 'sams_valuequadrant',
  band: 'sams_creditband',
  // The hours the business case uses (Finance's adjusted figure, else Solutioning's), kept on the case by the coordinator.
  hours: 'sams_forecasthourspermonth',
  credits: 'sams_estimatedmonthlycredits',
  roi: 'sams_forecastroipercent',
  cashRoi: 'sams_forecastcashroipercent',
  benefit: 'sams_forecastannualbenefit',
  submitted: 'createdon',
};

export const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
const finite = (value: number | null): value is number => value !== null && Number.isFinite(value);
const localMidnightUtc = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate()).toISOString();

export function filterClause(column: ListColumn, filter: ListFilter, now = new Date()): string | null {
  const field = LIST_FIELDS[column];
  switch (filter.kind) {
    case 'set': {
      const values = [...new Set(filter.values.filter(value => Number.isInteger(value)))];
      if (!values.length) return null;
      return values.length === 1 ? `${field} eq ${values[0]}` : `(${values.map(value => `${field} eq ${value}`).join(' or ')})`;
    }
    case 'text': {
      const text = filter.text.trim();
      if (!text) return null;
      if (column === 'title') return `(contains(sams_name,${quote(text)}) or contains(sams_usecasenumber,${quote(text)}))`;
      return `contains(${field},${quote(text)})`;
    }
    case 'number': {
      const parts: string[] = [];
      if (filter.op !== 'lte' && finite(filter.min)) parts.push(`${field} ge ${filter.min}`);
      if (filter.op !== 'gte' && finite(filter.max)) parts.push(`${field} le ${filter.max}`);
      return parts.length ? parts.join(' and ') : null;
    }
    case 'date': {
      const [from, to] = presetRange(filter.preset, now, filter.from, filter.to);
      const parts: string[] = [];
      if (from) parts.push(`${field} ge ${localMidnightUtc(from)}`);
      if (to) parts.push(`${field} lt ${localMidnightUtc(new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1))}`);
      return parts.length ? parts.join(' and ') : null;
    }
  }
}

/** Connector filters match any of the selected names in the flow-maintained summary. */
export function connectorClause(names: string[]): string | null {
  const unique = [...new Set(names.map(name => name.trim()).filter(Boolean))];
  if (!unique.length) return null;
  const clauses = unique.map(name => `contains(${LIST_FIELDS.connectors},${quote(name)})`);
  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' or ')})`;
}

export function buildFilter(filters: Partial<Record<ListColumn, ListFilter>>, extra: string[] = [], now = new Date()): string | undefined {
  const clauses = [...extra];
  for (const [column, filter] of Object.entries(filters) as [ListColumn, ListFilter][]) {
    const clause = filter ? filterClause(column, filter, now) : null;
    if (clause) clauses.push(clause);
  }
  return clauses.length ? clauses.join(' and ') : undefined;
}

export function buildOrderBy(column: ListColumn, direction: 1 | -1): string[] {
  const primary = `${LIST_FIELDS[column]} ${direction === 1 ? 'asc' : 'desc'}`;
  return column === 'submitted' ? [primary] : [primary, 'createdon desc'];
}
