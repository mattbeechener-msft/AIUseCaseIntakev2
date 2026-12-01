import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogSheets, newCatalogFields, parsePolicy, planCatalogImport, readCatalogRows, updatedCatalogFields, type ReferenceConnector } from '../src/v2/catalogWorkbook.ts';
import type { PolicyConnector } from '../src/v2/connectorPolicy.ts';
import { readWorkbook, sheetRows } from '../src/v2/xlsxReader.ts';
import { crc32, workbook } from '../src/v2/xlsxWriter.ts';

const BASE = 726410000;
const entry = (patch: Partial<PolicyConnector>): PolicyConnector => ({ id: 'id', name: 'x', description: 'd', apiName: 'shared_x', kind: 'standard', approval: 'not-approved', documentation: '', aliases: [], revision: '1', approvalRequirements: [], pendingCatalogReview: false, illustrativeOnly: false, ...patch });
const catalog = [
  entry({ id: 'sp', name: 'SharePoint', apiName: 'shared_sharepointonline', approval: 'approved-review', approvalRequirements: ['Read-only sites'], documentation: 'https://learn.microsoft.com/connectors/sharepointonline/' }),
  entry({ id: 'cu', name: 'Claims gateway', apiName: 'custom_abc', kind: 'custom', approval: 'not-approved' }),
  entry({ id: 'demo', name: 'Demo workspace', apiName: 'shared_demo', illustrativeOnly: true }),
];
const reference: ReferenceConnector[] = [
  { apiName: 'shared_sharepointonline', name: 'SharePoint', tier: 'Standard', preview: false, description: 'Lists and libraries.', documentation: 'https://learn.microsoft.com/connectors/sharepointonline/' },
  { apiName: 'shared_teams', name: 'Microsoft Teams', tier: 'Standard', preview: false, description: 'Chats and channels.', documentation: 'https://learn.microsoft.com/connectors/teams/' },
  { apiName: 'shared_excelonlinebusiness', name: 'Excel Online (Business)', tier: 'Standard', preview: false, description: 'Workbooks.', documentation: 'https://learn.microsoft.com/connectors/excelonlinebusiness/' },
];

test('the catalog workbook round-trips: download, set policies in Excel, upload a plan of adds and updates', async () => {
  const sheets = catalogSheets(catalog, reference);
  assert.equal(sheets[0].rows.length, 4, 'two operational entries plus the two Microsoft connectors not in the catalog; illustrative examples are left out');
  const [read] = await readWorkbook(workbook(sheets));
  assert.equal(read.name, 'Connectors');
  const row = (name: string) => read.rows.find(line => line.cells[0] === name)!;
  assert.equal(row('Microsoft Teams').cells[4], 'No');
  assert.equal(row('SharePoint').cells[6], 'Read-only sites');
  row('Microsoft Teams').cells[5] = 'Approved - No Review Required';
  row('SharePoint').cells[5] = 'not approved';
  const { rows, errors } = readCatalogRows([read]);
  assert.deepEqual(errors, []);
  const plan = planCatalogImport(catalog, rows, reference);
  assert.deepEqual(plan.adds.map(item => item.name), ['Microsoft Teams']);
  assert.deepEqual(plan.blank.map(item => item.name), ['Excel Online (Business)']);
  assert.deepEqual(plan.updates.map(item => [item.connector.name, item.changes]), [['SharePoint', ['Policy: Approved - Review Required → Not Approved']]]);
  assert.equal(plan.unchanged, 1, 'the custom connector is untouched');
  const added = newCatalogFields(plan.adds[0], true);
  assert.equal(added.sams_approvalpolicy, BASE); assert.equal(added.sams_catalogreviewpending, false); assert.equal(added.sams_documentationurl, 'https://learn.microsoft.com/connectors/teams/');
  assert.deepEqual(JSON.parse(added.sams_catalogaliases), ['microsoft teams', 'teams']);
  const blank = newCatalogFields(plan.blank[0], false);
  assert.equal(blank.sams_approvalpolicy, BASE + 2); assert.equal(blank.sams_catalogreviewpending, true, 'a connector added without a policy waits for a catalog decision');
  assert.deepEqual(updatedCatalogFields(plan.updates[0]), { sams_approvalpolicy: BASE + 2, sams_catalogreviewpending: false, sams_registrystatus: BASE + 2 });
});

async function deflatedZip(files: [string, string][]) {
  const encoder = new TextEncoder(); const chunks: Uint8Array[] = []; const directory: Uint8Array[] = []; let offset = 0;
  for (const [name, content] of files) {
    const data = encoder.encode(content); const label = encoder.encode(name);
    const packed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const local = new Uint8Array(30 + label.length); const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034B50, true); lv.setUint16(8, 8, true); lv.setUint32(14, crc32(data), true); lv.setUint32(18, packed.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, label.length, true); local.set(label, 30);
    const central = new Uint8Array(46 + label.length); const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014B50, true); cv.setUint16(10, 8, true); cv.setUint32(16, crc32(data), true); cv.setUint32(20, packed.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, label.length, true); cv.setUint32(42, offset, true); central.set(label, 46);
    chunks.push(local, packed); directory.push(central); offset += local.length + packed.length;
  }
  const size = directory.reduce((total, item) => total + item.length, 0);
  const end = new Uint8Array(22); const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054B50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, size, true); ev.setUint32(16, offset, true);
  const all = [...chunks, ...directory, end]; const out = new Uint8Array(all.reduce((total, item) => total + item.length, 0));
  let at = 0; for (const item of all) { out.set(item, at); at += item.length; }
  return out;
}

test('workbooks saved by Excel (compressed, shared and rich-text strings, sparse cells) are read', async () => {
  const file = await deflatedZip([
    ['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="How to use" sheetId="2" r:id="rId2"/><sheet name="Connectors" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'],
    ['xl/sharedStrings.xml', '<sst><si><t>Connector</t></si><si><t>API name</t></si><si><t>Policy</t></si><si><r><t>Fabrikam </t></r><r><t>CRM</t></r></si><si><t>Approved</t></si><si><t xml:space="preserve">Line one_x000D_\nLine two &amp; more</t></si></sst>'],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" t="inlineStr"><is><t>shared_fabrikamcrm</t></is></c><c r="D3" t="s"><v>4</v></c><c r="E3" t="s"><v>5</v></c></row></sheetData></worksheet>'],
    ['xl/worksheets/sheet2.xml', '<worksheet><sheetData/></worksheet>'],
  ]);
  const sheets = await readWorkbook(file);
  assert.deepEqual(sheets.map(sheet => sheet.name), ['How to use', 'Connectors']);
  const connectors = sheets[1];
  assert.deepEqual(connectors.rows[1], { row: 3, cells: ['Fabrikam CRM', 'shared_fabrikamcrm', '', 'Approved', 'Line one\r\nLine two & more'] });
  const { rows } = readCatalogRows(sheets);
  assert.equal(rows[0].approval, 'approved-no-review');
  assert.equal(rows[0].requirements, null, 'no criteria column means criteria are left as they are');
  assert.deepEqual(sheetRows('<row><c><v>1</v></c><c t="b"><v>1</v></c></row>', []), [{ row: 1, cells: ['1', 'TRUE'] }]);
});

test('policies accept short forms, and unusable rows are reported with their row number instead of guessed', () => {
  assert.equal(parsePolicy('Approved – Review Required'), 'approved-review');
  assert.equal(parsePolicy(' blocked '), 'always-blocked');
  assert.equal(parsePolicy('pre-approved'), 'approved-no-review');
  assert.equal(parsePolicy(''), null);
  assert.equal(parsePolicy('maybe'), undefined);
  const sheet = { name: 'Connectors', rows: [
    { row: 1, cells: ['Connector', 'API name', 'Policy', 'Documentation'] },
    { row: 2, cells: ['Contoso ERP', 'shared_contosoerp', 'maybe', ''] },
    { row: 3, cells: ['Teams again', 'shared_teams', 'Approved', ''] },
    { row: 4, cells: ['Microsoft Teams', 'shared_teams', 'Approved', ''] },
    { row: 5, cells: ['Line system', '', 'Not approved', ''] },
    { row: 6, cells: ['Demo workspace', 'shared_demo', 'Approved', ''] },
    { row: 7, cells: ['Unsafe', 'shared_unsafe', 'Approved', 'http://example.com'] },
  ] };
  const { rows, errors } = readCatalogRows([sheet]);
  assert.match(errors[0], /^Row 2: "maybe" is not a policy/);
  const plan = planCatalogImport(catalog, rows, reference);
  assert.deepEqual(plan.adds.map(row => row.name), ['Teams again']);
  assert.deepEqual(plan.errors.map(message => message.slice(0, 6)), ['Row 4:', 'Row 5:', 'Row 6:', 'Row 7:']);
  assert.match(plan.errors[1], /API name/); assert.match(plan.errors[2], /illustrative/); assert.match(plan.errors[3], /https/);
  assert.deepEqual(readCatalogRows([{ name: 'Sheet1', rows: [{ row: 1, cells: ['Name'] }] }]).errors.length, 1);
});
