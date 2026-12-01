// Excel export of a case list: exactly the rows and columns on screen (filters, search, sort and visible columns), plus a
// sheet recording the view and filters that produced it.
import type { CellFormat, CellValue, Sheet } from '../xlsxWriter.ts';
import { quadrantLabel, type Column, type ListRow } from './listModel.ts';

interface ExportField { header: string; format?: CellFormat; width?: number; value: (row: ListRow) => CellValue }
export interface ListExportContext { view: string; filters: string[]; search: string; sort: string; total: number; currency: string; now?: Date }

const percent = (value: number | null) => value === null ? null : value / 100;

/** Spreadsheet columns for one list column: raw numbers and dates (not display text), split where the list shows two values. */
function fields(column: Column, currency: string): ExportField[] {
  switch (column.key) {
    case 'title': return [{ header: 'Use case', width: 48, format: 'wrap', value: row => row.title }];
    case 'step': return [{ header: column.label, width: 22, value: row => row.stepLabels.join(', ') }, { header: 'Progress', width: 16, value: row => row.stepProgress }];
    case 'solution': return [{ header: 'Solution', width: 30, value: row => row.solutionFull ?? row.solution ?? 'Not set' }];
    case 'connectors': return [{ header: 'Connectors', width: 36, format: 'wrap', value: row => row.connectors.join(', ') }];
    case 'status': return [{ header: 'Status', width: 14, value: row => row.status }];
    case 'submitted': return [{ header: 'Submitted', width: 12, format: 'date', value: row => row.submitted ? new Date(row.submitted) : null }];
    case 'urgency': return [{ header: 'Urgency', width: 18, value: row => row.urgency ?? 'Not set' }];
    case 'quadrant': return [
      { header: 'Quadrant', width: 16, value: row => quadrantLabel(row) },
      { header: 'Value score', width: 12, format: 'integer', value: row => row.valueScore },
      { header: 'Feasibility score', width: 16, format: 'integer', value: row => row.feasibilityScore },
    ];
    case 'hours': return [{ header: 'Hours saved / month', width: 18, format: 'integer', value: row => row.hours }];
    case 'benefit': return [{ header: `Benefit / year (${currency})`, width: 20, format: 'money', value: row => row.benefit }];
    case 'valueType': return [
      { header: 'Value type', width: 16, value: row => row.valueType },
      { header: `Cash benefit / year (${currency})`, width: 24, format: 'money', value: row => row.cashBenefit },
    ];
    case 'credits': return [{ header: 'Credits / month', width: 15, format: 'integer', value: row => row.credits }, { header: 'Credit band', width: 14, value: row => row.band }];
    case 'roi': return [{ header: 'First-year ROI', width: 14, format: 'percent', value: row => percent(row.roi) }];
    case 'cashRoi': return [{ header: 'Cash ROI', width: 12, format: 'percent', value: row => percent(row.cashRoi) }];
  }
}

export function listSheets(rows: ListRow[], columns: Column[], context: ListExportContext): Sheet[] {
  const title = columns.find(column => column.key === 'title');
  const rest = columns.filter(column => column.key !== 'title');
  const all: ExportField[] = [
    { header: 'ID', width: 12, value: row => row.number },
    ...(title ? fields(title, context.currency) : []),
    { header: 'Department', width: 20, value: row => row.department },
    ...rest.flatMap(column => fields(column, context.currency)),
  ];
  const now = context.now ?? new Date();
  return [
    { name: 'Use cases', columns: all.map(({ header, format, width }) => ({ header, format, width })), rows: rows.map(row => all.map(field => field.value(row))) },
    { name: 'Export details', filter: false, columns: [{ header: 'Setting', width: 24 }, { header: 'Value', width: 90, format: 'wrap' }], rows: [
      ['View', context.view],
      ['Exported', now.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })],
      ['Use cases exported', rows.length],
      ['Use cases in the view before filters', context.total],
      ['Search', context.search.trim() || 'None'],
      ['Filters', context.filters.join('; ') || 'None'],
      ['Sort', context.sort],
      ['Columns', columns.map(column => column.label).join(', ')],
      ['Note', 'Benefit and ROI are forecasts from the latest assessment, not realised savings. ROI is first-year; Cash ROI counts cash savings only, without the value of redeployable hours.'],
    ] },
  ];
}

export function exportFileName(view: string, now = new Date()) {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `Use cases - ${view}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) + ` - ${day}.xlsx`;
}
