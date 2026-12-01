// Minimal Excel (.xlsx) writer with no dependencies: inline strings, a few number formats, a frozen header row and an
// AutoFilter, packaged as an uncompressed ZIP. Enough for list exports that open cleanly in Excel.
export type CellFormat = 'text' | 'integer' | 'money' | 'percent' | 'date' | 'wrap';
export type CellValue = string | number | Date | null;
export interface SheetColumn { header: string; format?: CellFormat; width?: number }
export interface Sheet { name: string; columns: SheetColumn[]; rows: CellValue[][]; filter?: boolean; validations?: { column: number; values: string[] }[] }

const STYLE: Record<CellFormat | 'header', number> = { text: 0, header: 1, integer: 2, money: 3, percent: 4, date: 5, wrap: 6 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0;(#,##0);&quot;-&quot;"/><numFmt numFmtId="165" formatCode="0.0%;(0.0%);&quot;-&quot;"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd"/></numFmts>
<fonts count="2"><font><sz val="10"/><name val="Arial"/><family val="2"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// XML 1.0 forbids most control characters (and lone surrogates); Excel refuses a file that contains them.
const allowed = (code: number) => code === 0x09 || code === 0x0A || code === 0x0D || (code >= 0x20 && code <= 0xD7FF) || (code >= 0xE000 && code <= 0xFFFD) || code >= 0x10000;
const xml = (value: string) => Array.from(value).filter(character => allowed(character.codePointAt(0) ?? 0)).join('')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function columnName(index: number): string {
  let name = ''; let value = index + 1;
  while (value > 0) { const remainder = (value - 1) % 26; name = String.fromCharCode(65 + remainder) + name; value = Math.floor((value - 1) / 26); }
  return name;
}

/** Excel's date serial for the calendar day of `date` in local time (Excel stores days since 1899-12-30). */
export function excelDate(date: Date): number {
  return (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(1899, 11, 30)) / 86400000;
}

// Sheet names: 31 characters, none of : \ / ? * [ ].
export const sheetName = (name: string) => name.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';

function cell(reference: string, value: CellValue, format: CellFormat = 'text'): string {
  if (value === null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : `<c r="${reference}" s="${STYLE.date}"><v>${excelDate(value)}</v></c>`;
  if (typeof value === 'number') return `<c r="${reference}" s="${STYLE[format === 'text' || format === 'wrap' ? 'text' : format]}"><v>${value}</v></c>`;
  return `<c r="${reference}" t="inlineStr" s="${STYLE[format === 'wrap' ? 'wrap' : 'text']}"><is><t xml:space="preserve">${xml(value.slice(0, 32767))}</t></is></c>`;
}

function worksheet(sheet: Sheet): string {
  const last = columnName(Math.max(sheet.columns.length, 1) - 1);
  const header = `<row r="1">${sheet.columns.map((column, index) => `<c r="${columnName(index)}1" t="inlineStr" s="${STYLE.header}"><is><t xml:space="preserve">${xml(column.header)}</t></is></c>`).join('')}</row>`;
  const body = sheet.rows.map((row, rowIndex) => `<row r="${rowIndex + 2}">${sheet.columns.map((column, index) => cell(`${columnName(index)}${rowIndex + 2}`, row[index] ?? null, column.format)).join('')}</row>`).join('');
  const widths = `<cols>${sheet.columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column.width ?? Math.min(60, Math.max(10, column.header.length + 4))}" customWidth="1"/>`).join('')}</cols>`;
  const filter = sheet.filter !== false && sheet.rows.length ? `<autoFilter ref="A1:${last}${sheet.rows.length + 1}"/>` : '';
  // In-cell dropdowns; they cover added rows too. Excel limits a typed list to 255 characters without commas.
  const lastRow = Math.max(sheet.rows.length + 1, 2000);
  const lists = (sheet.validations ?? []).map(rule => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${columnName(rule.column)}2:${columnName(rule.column)}${lastRow}"><formula1>${xml(`"${rule.values.join(',')}"`)}</formula1></dataValidation>`).join('');
  const validations = lists ? `<dataValidations count="${sheet.validations?.length}">${lists}</dataValidations>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="13"/>${widths}<sheetData>${header}${body}</sheetData>${filter}${validations}</worksheet>`;
}

function definedNames(sheets: Sheet[], names: string[]): string {
  // Excel expects the AutoFilter range as a hidden defined name as well as on the sheet.
  const entries = sheets.map((sheet, index) => sheet.filter !== false && sheet.rows.length
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${xml(names[index].replace(/'/g, "''"))}'!$A$1:$${columnName(Math.max(sheet.columns.length, 1) - 1)}$${sheet.rows.length + 1}</definedName>` : '').join('');
  return entries ? `<definedNames>${entries}</definedNames>` : '';
}

function parts(sheets: Sheet[]): [string, string][] {
  const names = sheets.map(sheet => sheetName(sheet.name));
  return [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${definedNames(sheets, names)}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((sheet, index): [string, string] => [`xl/worksheets/sheet${index + 1}.xml`, worksheet(sheet)]),
  ];
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function crc32(bytes: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/** A ZIP archive of the given files, stored without compression (valid for every .xlsx reader). */
export function zip(files: [string, Uint8Array][], when = new Date()): Uint8Array<ArrayBuffer> {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2);
  const date = ((Math.max(when.getFullYear(), 1980) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const encoder = new TextEncoder();
  const entries = files.map(([name, data]) => ({ name: encoder.encode(name), data, crc: crc32(data) }));
  const size = entries.reduce((total, entry) => total + 30 + entry.name.length + entry.data.length + 46 + entry.name.length, 22);
  const out = new Uint8Array(new ArrayBuffer(size)); const view = new DataView(out.buffer);
  let offset = 0; const offsets: number[] = [];
  const header = (signature: number, entry: (typeof entries)[number], central: boolean, at: number) => {
    view.setUint32(offset, signature, true); offset += 4;
    if (central) { view.setUint16(offset, 20, true); offset += 2; }
    for (const value of [20, 0x0800, 0, time, date]) { view.setUint16(offset, value, true); offset += 2; }
    view.setUint32(offset, entry.crc, true); view.setUint32(offset + 4, entry.data.length, true); view.setUint32(offset + 8, entry.data.length, true); offset += 12;
    view.setUint16(offset, entry.name.length, true); view.setUint16(offset + 2, 0, true); offset += 4;
    if (central) { for (const value of [0, 0, 0]) { view.setUint16(offset, value, true); offset += 2; } view.setUint32(offset, 0, true); view.setUint32(offset + 4, at, true); offset += 8; }
    out.set(entry.name, offset); offset += entry.name.length;
  };
  for (const entry of entries) { offsets.push(offset); header(0x04034B50, entry, false, 0); out.set(entry.data, offset); offset += entry.data.length; }
  const directory = offset;
  entries.forEach((entry, index) => header(0x02014B50, entry, true, offsets[index]));
  view.setUint32(offset, 0x06054B50, true); view.setUint16(offset + 4, 0, true); view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, entries.length, true); view.setUint16(offset + 10, entries.length, true);
  view.setUint32(offset + 12, offset - directory, true); view.setUint32(offset + 16, directory, true); view.setUint16(offset + 20, 0, true);
  return out;
}

export function workbook(sheets: Sheet[], when = new Date()): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  return zip(parts(sheets).map(([name, content]) => [name, encoder.encode(content)]), when);
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Saves the workbook through the browser's download. */
export function downloadWorkbook(bytes: Uint8Array<ArrayBuffer>, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
  const link = document.createElement('a');
  link.href = url; link.download = fileName; link.rel = 'noopener'; link.style.display = 'none';
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
