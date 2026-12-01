import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { applyList, buildColumns, type ListRow } from '../src/v2/redesign/listModel.ts';
import { exportFileName, listSheets } from '../src/v2/redesign/listExport.ts';
import { columnName, crc32, excelDate, sheetName, workbook } from '../src/v2/xlsxWriter.ts';

const row = (values: Partial<ListRow>): ListRow => ({
  id: 'id', number: 'AUC-1', title: 'Case', department: 'Finance', solution: 'Agent Builder', solutionFull: 'Microsoft 365 Copilot Agent Builder', connectors: [], status: 'Approved', statusValue: 726410004,
  urgency: null, urgencyValue: null, quadrant: null, valueScore: null, feasibilityScore: null, hours: null, credits: null, band: 'No forecast', roi: null, benefit: null,
  submitted: '2026-10-05T10:00:00Z', cashRoi: null, cashBenefit: null, valueType: 'Not valued', alsoOutcomes: false, stepLabels: [], stepProgress: '', stepOrder: null, ...values,
});

/** Reads a stored (or deflated) ZIP: file name -> text, checking each entry's CRC. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, string>();
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034B50) {
    const method = view.getUint16(offset + 8, true); const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 18, true); const nameLength = view.getUint16(offset + 26, true); const extra = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const raw = bytes.subarray(offset + 30 + nameLength + extra, offset + 30 + nameLength + extra + size);
    const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
    assert.equal(crc32(data), crc, `CRC of ${name}`);
    files.set(name, new TextDecoder().decode(data));
    offset += 30 + nameLength + extra + size;
  }
  assert.equal(view.getUint32(offset, true), 0x02014B50, 'central directory follows the entries');
  return files;
}

test('the export holds exactly the rows on screen, in their order, with the visible columns', () => {
  const rows = [
    row({ id: 'a', number: 'AUC-1', title: 'Invoices', roi: 125, cashRoi: 40, cashBenefit: 96000, benefit: 150000, valueType: 'Cash-led', hours: 120, credits: 60000, band: 'High' }),
    row({ id: 'b', number: 'AUC-2', title: 'Onboarding', roi: 300, benefit: 90000, valueType: 'Time savings', hours: 200 }),
    row({ id: 'c', number: 'AUC-3', title: 'Survey insights', valueType: 'Other outcomes' }),
  ];
  const columns = buildColumns(false);
  const shown = applyList(rows, columns, { valueType: { kind: 'set', values: ['Cash-led', 'Time savings'] } }, '', { key: 'roi', dir: -1 });
  const visible = columns.filter(column => ['title', 'valueType', 'roi', 'cashRoi', 'submitted'].includes(column.key));
  const [data, details] = listSheets(shown, visible, { view: 'All use cases', filters: ['Value type: Cash-led, Time savings'], search: '', sort: 'ROI – largest to smallest', total: rows.length, currency: 'USD' });
  assert.deepEqual(data.columns.map(column => column.header), ['ID', 'Use case', 'Department', 'Submitted', 'Value type', 'Cash benefit / year (USD)', 'First-year ROI', 'Cash ROI']);
  assert.deepEqual(data.rows.map(values => values[0]), ['AUC-2', 'AUC-1']);
  const invoices = data.rows[1];
  assert.ok(invoices[3] instanceof Date);
  assert.equal(invoices[5], 96000);
  assert.equal(invoices[6], 1.25);
  assert.equal(invoices[7], 0.4);
  assert.equal(data.rows[0][7], null, 'unknown cash ROI stays blank, never 0');
  const settings = new Map(details.rows.map(([key, value]) => [key, value]));
  assert.equal(settings.get('Use cases exported'), 2);
  assert.equal(settings.get('Use cases in the view before filters'), 3);
  assert.equal(settings.get('Filters'), 'Value type: Cash-led, Time savings');
  assert.equal(settings.get('Sort'), 'ROI – largest to smallest');
});

test('the workbook is a valid xlsx package with a frozen, filterable header and typed cells', () => {
  const bytes = workbook([
    { name: 'Use cases', columns: [{ header: 'ID' }, { header: 'Benefit', format: 'money' }, { header: 'ROI', format: 'percent' }, { header: 'Submitted', format: 'date' }], rows: [['AUC-1 <&> "x"\u0007', 1500.5, 1.25, new Date(2026, 9, 5)], ['AUC-2', null, null, null]] },
    { name: 'Export details', filter: false, columns: [{ header: 'Setting' }, { header: 'Value', format: 'wrap' }], rows: [['View', 'All']] },
  ], new Date(2026, 9, 21, 9, 30));
  const files = unzip(bytes);
  assert.deepEqual([...files.keys()], ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
  const sheet = files.get('xl/worksheets/sheet1.xml') ?? '';
  assert.match(sheet, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(sheet, /<autoFilter ref="A1:D3"\/>/);
  assert.match(sheet, /AUC-1 &lt;&amp;&gt; &quot;x&quot;<\/t>/, 'text is escaped and control characters removed');
  assert.match(sheet, /<c r="B2" s="3"><v>1500.5<\/v><\/c>/);
  assert.match(sheet, /<c r="D2" s="5"><v>46300<\/v><\/c>/);
  assert.doesNotMatch(sheet, /r="B3"/, 'unknown values are left empty');
  assert.match(files.get('xl/workbook.xml') ?? '', /_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'Use cases'!\$A\$1:\$D\$3</);
  assert.doesNotMatch(files.get('xl/worksheets/sheet2.xml') ?? '', /autoFilter/);
  assert.match(files.get('xl/styles.xml') ?? '', /<name val="Arial"\/>/);
});

test('names, dates and checksums follow the Excel and ZIP rules', () => {
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(columnName), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  assert.equal(excelDate(new Date(2026, 9, 5, 23, 59)), 46300);
  assert.equal(sheetName('My reviews: Security / Done [x]?'), 'My reviews  Security   Done  x');
  assert.equal(sheetName('x'.repeat(40)).length, 31);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  assert.equal(exportFileName('My reviews - Solutioning - Needs action', new Date(2026, 9, 21)), 'Use cases - My reviews - Solutioning - Needs action - 2026-10-21.xlsx');
  assert.equal(exportFileName('a/b:c', new Date(2026, 0, 2)), 'Use cases - a-b-c - 2026-01-02.xlsx');
});
