// The connector catalog as an Excel round-trip: download the catalog plus Microsoft's connectors, set policies in Excel,
// then upload to add and update catalog entries. Pure rules; the page does the file handling and the Dataverse writes.
import { BASE } from './assessmentModel.ts';
import { connectorApprovalDescriptions, connectorApprovalLabels, connectorApprovals, type ConnectorApproval, type PolicyConnector } from './connectorPolicy.ts';
import type { SheetRows } from './xlsxReader.ts';
import type { Sheet } from './xlsxWriter.ts';

export interface ReferenceConnector { apiName: string; name: string; tier: string; preview: boolean; description: string; documentation: string }
export interface CatalogRow { row: number; name: string; apiName: string; publisher: string; approval: ConnectorApproval | null; requirements: string[] | null; description: string; documentation: string }
export interface CatalogUpdate { connector: PolicyConnector; row: CatalogRow; changes: string[] }
export interface CatalogImport { adds: CatalogRow[]; blank: CatalogRow[]; updates: CatalogUpdate[]; unchanged: number; errors: string[] }

export const CATALOG_SHEET = 'Connectors';
const HEADERS = ['Connector', 'API name', 'Publisher', 'Tier', 'In catalog', 'Policy', 'Approval criteria', 'Description', 'Documentation'];
const WIDTHS = [34, 30, 12, 18, 11, 32, 50, 60, 48];
const key = (value: string) => value.trim().toLowerCase();
const docsFor = (apiName: string) => `https://learn.microsoft.com/connectors/${apiName.replace(/^shared_/i, '').toLowerCase()}/`;

export function catalogFileName(now = new Date()) {
  return `Connector catalog - ${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.xlsx`;
}

/** The workbook to download: your operational catalog first, then every Microsoft connector not yet in it. */
export function catalogSheets(catalog: PolicyConnector[], reference: ReferenceConnector[]): Sheet[] {
  const operational = catalog.filter(row => !row.illustrativeOnly).sort((a, b) => a.name.localeCompare(b.name));
  const byApi = new Map(reference.map(row => [key(row.apiName), row]));
  const listed = (row: ReferenceConnector) => catalog.some(item => (item.apiName && key(item.apiName) === key(row.apiName)) || key(item.name) === key(row.name));
  const tier = (row: ReferenceConnector | undefined) => row ? `${row.tier}${row.preview ? ' (preview)' : ''}` : '';
  const current = operational.map(row => {
    const known = byApi.get(key(row.apiName));
    return [row.name, row.apiName, row.kind === 'custom' ? 'Custom' : known ? 'Microsoft' : '', tier(known), 'Yes', connectorApprovalLabels[row.approval], row.approvalRequirements.join('\n'), row.description, row.documentation];
  });
  const more = reference.filter(row => !listed(row)).map(row => [row.name, row.apiName, 'Microsoft', tier(row), 'No', '', '', row.description, row.documentation]);
  const guide = [
    'Rows with In catalog = Yes are already in your catalog. Change their Policy, Approval criteria or Description to update them.',
    'Rows with In catalog = No are Microsoft connectors that are not in your catalog yet. Choose a Policy to add one. Leave Policy blank to skip it; when you upload you can still add the blank rows as Not Approved (pending catalog review) so Solutioning can pick them for a case.',
    ...connectorApprovals.map(approval => `${connectorApprovalLabels[approval]}: ${connectorApprovalDescriptions[approval]}`),
    'Approval criteria: one per line (Alt+Enter starts a new line in a cell). Security confirms each one when it approves the connector for a case.',
    'To add a connector that is not listed, add a row with its name, API name (for example shared_sharepointonline) and a Policy. Create custom connectors in the app.',
    'Deleting a row does not remove a connector, and illustrative examples are not included. Change those in Connector catalog.',
    'Upload the file in Connector catalog > Upload Excel. You see a summary and confirm it before anything changes.',
  ];
  return [
    { name: CATALOG_SHEET, columns: HEADERS.map((header, index) => ({ header, width: WIDTHS[index], format: index >= 6 && index <= 7 ? 'wrap' as const : 'text' as const })), rows: [...current, ...more], validations: [{ column: HEADERS.indexOf('Policy'), values: connectorApprovals.map(approval => connectorApprovalLabels[approval]) }] },
    { name: 'How to use', columns: [{ header: 'Step', width: 6 }, { header: 'What to do', width: 120, format: 'wrap' }], rows: guide.map((line, index) => [index + 1, line]), filter: false },
  ];
}

const ALIASES: Record<string, ConnectorApproval> = {
  'approved': 'approved-no-review', 'approved no review': 'approved-no-review', 'pre approved': 'approved-no-review', 'preapproved': 'approved-no-review',
  'review required': 'approved-review', 'approved review': 'approved-review', 'approved with review': 'approved-review',
  'not approved': 'not-approved', 'unapproved': 'not-approved', 'blocked': 'always-blocked', 'always blocked': 'always-blocked',
};
const normal = (value: string) => key(value).replace(/[\s_–—-]+/g, ' ');
/** The policy named in a cell: null when blank, undefined when it is not a known policy. */
export function parsePolicy(value: string): ConnectorApproval | null | undefined {
  const text = normal(value);
  if (!text) return null;
  return connectorApprovals.find(approval => normal(connectorApprovalLabels[approval]) === text || normal(approval) === text) ?? ALIASES[text];
}

/** Reads the Connectors sheet (or the first sheet) by its column headings, so reordered columns still work. */
export function readCatalogRows(sheets: SheetRows[]): { rows: CatalogRow[]; errors: string[] } {
  const sheet = sheets.find(item => key(item.name) === key(CATALOG_SHEET)) ?? sheets[0];
  const headerAt = sheet?.rows.findIndex(row => row.cells.some(cell => key(cell) === 'api name') && row.cells.some(cell => key(cell) === 'policy')) ?? -1;
  if (!sheet || headerAt < 0) return { rows: [], errors: ['The workbook needs a Connectors sheet with the columns Connector, API name and Policy. Start from Download Excel.'] };
  const header = sheet.rows[headerAt].cells.map(key);
  const at = (name: string) => header.indexOf(name);
  const column = { name: at('connector'), api: at('api name'), publisher: at('publisher'), policy: at('policy'), criteria: at('approval criteria'), description: at('description'), documentation: at('documentation') };
  const rows: CatalogRow[] = []; const errors: string[] = [];
  for (const line of sheet.rows.slice(headerAt + 1)) {
    const cell = (index: number) => index < 0 ? '' : (line.cells[index] ?? '').trim();
    if (!line.cells.some(value => value.trim())) continue;
    const approval = parsePolicy(cell(column.policy));
    if (approval === undefined) { errors.push(`Row ${line.row}: "${cell(column.policy)}" is not a policy. Use one of: ${connectorApprovals.map(value => connectorApprovalLabels[value]).join(', ')}.`); continue; }
    rows.push({
      row: line.row, name: cell(column.name), apiName: cell(column.api), publisher: cell(column.publisher), approval,
      requirements: column.criteria < 0 ? null : cell(column.criteria).split(/\r?\n|;/).map(value => value.trim()).filter(Boolean),
      description: cell(column.description), documentation: cell(column.documentation),
    });
  }
  return { rows, errors };
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/** What an upload would change: new entries (with or without a policy), updates to existing ones, and row problems. */
export function planCatalogImport(catalog: PolicyConnector[], rows: CatalogRow[], reference: ReferenceConnector[]): CatalogImport {
  const result: CatalogImport = { adds: [], blank: [], updates: [], unchanged: 0, errors: [] };
  const byApi = new Map(reference.map(row => [key(row.apiName), row]));
  const seen = new Set<string>();
  for (const source of rows) {
    const known = source.apiName ? byApi.get(key(source.apiName)) : undefined;
    const row = { ...source, name: source.name || known?.name || '' };
    const label = row.name || row.apiName;
    if (!label) continue;
    const identity = key(row.apiName || row.name);
    if (seen.has(identity)) { result.errors.push(`Row ${row.row}: ${label} appears more than once; only the first row is used.`); continue; }
    seen.add(identity);
    if (row.documentation && !/^https:\/\/[^\s@]+$/i.test(row.documentation)) { result.errors.push(`Row ${row.row}: the documentation link for ${label} must start with https://.`); continue; }
    const existing = catalog.find(item => (row.apiName && item.apiName && key(item.apiName) === key(row.apiName)) || (row.name && key(item.name) === key(row.name)));
    if (existing) {
      if (existing.illustrativeOnly) { result.errors.push(`Row ${row.row}: ${existing.name} is an illustrative example; change it in Connector catalog.`); continue; }
      const changes = [
        ...(row.approval && row.approval !== existing.approval ? [`Policy: ${connectorApprovalLabels[existing.approval]} → ${connectorApprovalLabels[row.approval]}`] : []),
        ...(row.requirements && !sameList(row.requirements, existing.approvalRequirements) ? [`Approval criteria: ${row.requirements.length} item${row.requirements.length === 1 ? '' : 's'}`] : []),
        ...(row.description && row.description !== existing.description ? ['Description'] : []),
        ...(row.documentation && row.documentation !== existing.documentation ? ['Documentation link'] : []),
      ];
      if (changes.length) result.updates.push({ connector: existing, row, changes }); else result.unchanged++;
      continue;
    }
    if (!row.name) { result.errors.push(`Row ${row.row}: add the connector name for ${row.apiName}.`); continue; }
    if (!/^[A-Za-z][\w.-]*$/.test(row.apiName)) { result.errors.push(`Row ${row.row}: add the API name for ${row.name} (for example shared_sharepointonline), or create custom connectors in the app.`); continue; }
    const complete = { ...row, publisher: row.publisher || (known ? 'Microsoft' : ''), description: row.description || known?.description || `Organization catalog entry for ${row.name}.`, documentation: row.documentation || known?.documentation || docsFor(row.apiName), requirements: row.requirements ?? [] };
    (row.approval ? result.adds : result.blank).push(complete);
  }
  return result;
}

const REGISTRY = { approved: BASE, unclassified: BASE + 2, blocked: BASE + 3 };
const registryStatus = (approval: ConnectorApproval) => approval === 'always-blocked' ? REGISTRY.blocked : approval === 'not-approved' ? REGISTRY.unclassified : REGISTRY.approved;

/** Dataverse fields for a new catalog entry. An explicit policy is a catalog decision; a blank row stays pending review. */
export function newCatalogFields(row: CatalogRow, decided: boolean) {
  const approval = row.approval ?? 'not-approved';
  const aliases = [...new Set([key(row.name), row.apiName.replace(/^shared_/i, '').toLowerCase()])];
  return {
    sams_name: row.name.slice(0, 200), sams_apiname: row.apiName, sams_catalogdescription: row.description.slice(0, 4000), sams_documentationurl: row.documentation,
    sams_iscustom: false, sams_illustrativeonly: false, sams_catalogaliases: JSON.stringify(aliases),
    sams_approvalpolicy: BASE + connectorApprovals.indexOf(approval), sams_approvalrequirements: JSON.stringify(row.requirements ?? []),
    sams_catalogreviewpending: !decided && approval === 'not-approved', sams_registrystatus: registryStatus(approval),
    sams_publisher: row.publisher.slice(0, 100), sams_source: decided ? 'Excel import' : 'Excel import (no policy set)',
  };
}

/** Dataverse fields for an update: only what changed; setting a policy records the catalog decision. */
export function updatedCatalogFields(update: CatalogUpdate) {
  const { row, connector } = update;
  return {
    ...(row.approval && row.approval !== connector.approval ? { sams_approvalpolicy: BASE + connectorApprovals.indexOf(row.approval), sams_catalogreviewpending: false, sams_registrystatus: registryStatus(row.approval) } : {}),
    ...(row.requirements && !sameList(row.requirements, connector.approvalRequirements) ? { sams_approvalrequirements: JSON.stringify(row.requirements) } : {}),
    ...(row.description && row.description !== connector.description ? { sams_catalogdescription: row.description.slice(0, 4000) } : {}),
    ...(row.documentation && row.documentation !== connector.documentation ? { sams_documentationurl: row.documentation } : {}),
  };
}
