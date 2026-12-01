// Reads the cell text of an .xlsx workbook in the browser: ZIP central directory, deflate via DecompressionStream, and
// just enough SpreadsheetML (shared strings, inline strings, values) for a filled-in table. No formulas are evaluated.
export interface SheetRows { name: string; rows: { row: number; cells: string[] }[] }

const ENTITY: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const decodeXml = (text: string) => text
  .replace(/&(lt|gt|amp|quot|apos);|&#(\d+);|&#x([0-9a-f]+);/gi, (_, name: string | undefined, dec: string | undefined, hex: string | undefined) => name ? ENTITY[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex ?? '0', 16)))
  .replace(/_x([0-9A-F]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) result[match[1]] = decodeXml(match[2]);
  return result;
}

/** All <t> text inside a fragment, skipping phonetic hints, joined (rich-text runs become one string). */
const text = (fragment: string) => [...fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(match => decodeXml(match[1])).join('');

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files in a ZIP archive (stored or deflated entries). */
export async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65535); at--) if (view.getUint32(at, true) === 0x06054B50) { end = at; break; }
  if (end < 0) throw new Error('This file is not an Excel workbook (.xlsx). Save it as an Excel Workbook and try again.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  for (let index = 0; index < count; index++) {
    if (view.getUint32(at, true) !== 0x02014B50) throw new Error('The workbook is damaged (its file list could not be read).');
    const method = view.getUint16(at + 10, true); const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true); const extra = view.getUint16(at + 30, true); const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, await inflate(data));
    else throw new Error('The workbook uses an unsupported compression. Save it again from Excel and try again.');
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

function columnIndex(reference: string) {
  let index = 0;
  for (const letter of reference.replace(/\d+$/, '').toUpperCase()) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

export function sheetRows(xml: string, shared: string[]): SheetRows['rows'] {
  const rows: SheetRows['rows'] = [];
  let next = 1;
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const number = Number(attributes(rowMatch[1]).r) || next; next = number + 1;
    const cells: string[] = []; let column = 0;
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = attributes(cellMatch[1]); const body = cellMatch[2] ?? '';
      column = attrs.r ? columnIndex(attrs.r) : column;
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const value = attrs.t === 's' ? shared[Number(raw)] ?? ''
        : attrs.t === 'inlineStr' ? text(body)
        : attrs.t === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE')
        : raw === undefined ? '' : decodeXml(raw);
      cells[column] = value; column++;
    }
    rows.push({ row: number, cells: Array.from(cells, value => value ?? '') });
  }
  return rows;
}

/** Every worksheet of an .xlsx file as rows of cell text, in workbook order. */
export async function readWorkbook(bytes: Uint8Array): Promise<SheetRows[]> {
  const files = await unzip(bytes);
  const read = (name: string) => { const data = files.get(name); return data ? new TextDecoder().decode(data) : ''; };
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new Error('This file is not an Excel workbook (.xlsx). Save it as an Excel Workbook and try again.');
  const targets = new Map([...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map(match => { const attrs = attributes(match[0]); return [attrs.Id, attrs.Target] as const; }));
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(match => text(match[1]));
  return [...workbook.matchAll(/<sheet\b[^>]*>/g)].map(match => {
    const attrs = attributes(match[0]);
    const target = targets.get(attrs['r:id']) ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    return { name: attrs.name ?? '', rows: sheetRows(read(path), shared) };
  });
}
