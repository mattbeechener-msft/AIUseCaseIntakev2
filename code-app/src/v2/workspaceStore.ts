import type { UseCaseRecord } from '../domain';
import type { DomainAccess } from './access';
import type { AssessmentSnapshot, DomainReview } from './assessmentModel';
import type { CaseConnector, PolicyConnector } from './connectorPolicy';
import type { CreditOverride } from './creditDefaults';
import type { FinancialCase, OrganizationRates } from './finance';
import type { ProductConfiguration } from './productData';
import type { SecurityReview } from './security';

export interface WorkspaceState {
  revision: number;
  access: DomainAccess;
  records: UseCaseRecord[];
  catalog: PolicyConnector[];
  connectorPlans: CaseConnector[];
  snapshots: Record<string, AssessmentSnapshot>;
  reviews: DomainReview[];
  financial: FinancialCase[];
  rates: OrganizationRates | null;
  configuration: ProductConfiguration;
  security: { reviews: SecurityReview[] };
  creditOverrides: Record<string, CreditOverride>;
  illustrativeCases: Set<string>;
  publicConditions: Record<string, string>;
  /** How many target systems each case page has seen submitted; one connector suggestion is expected for each. */
  submittedSystems?: Record<string, number>;
}
let state: WorkspaceState | null = null;
const listeners = new Set<() => void>();
export const revision = () => state?.revision ?? 0;
/** Finance review is off for this case's assessment, so no review step collects its costs. */
export const financeSkipped = (id: string) => { const snapshot = state?.snapshots[id]; return !!snapshot?.cycle && !snapshot.financeRequired; };
export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function current(): WorkspaceState {
  if (!state) throw new Error('The authenticated workspace has not finished loading.');
  return state;
}
export function installWorkspace(next: Omit<WorkspaceState, 'revision'>) {
  state = { ...next, revision: revision() + 1 };
  for (const listener of listeners) listener();
}
export function updateWorkspace(change: (value: WorkspaceState) => void) {
  if (!state) return;
  change(state); state.revision++;
  for (const listener of listeners) listener();
}
export function publishAssessment(id: string, snapshot: AssessmentSnapshot, conditions?: string) {
  if (!state || JSON.stringify(state.snapshots[id]) === JSON.stringify(snapshot) && (conditions === undefined || state.publicConditions[id] === conditions)) return;
  updateWorkspace(value => { value.snapshots[id] = snapshot; if (conditions !== undefined) value.publicConditions[id] = conditions; });
}
export function publishReviews(id: string, cycle: string, reviews: DomainReview[]) {
  if (!state) return;
  const previous = state.reviews.filter(row => row.useCaseId === id && row.cycle === cycle);
  if (JSON.stringify(previous) === JSON.stringify(reviews)) return;
  updateWorkspace(value => { value.reviews = [...value.reviews.filter(row => row.useCaseId !== id || row.cycle !== cycle), ...reviews]; });
}
/** Replaces one case's connector plans (its current cycle only) and its submitted-system count; unchanged reads
 * don't re-render. */
export function publishCasePlans(id: string, plans: CaseConnector[], systems: number) {
  if (!state) return;
  const key = (rows: CaseConnector[]) => JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id)));
  if (key(state.connectorPlans.filter(row => row.useCaseId === id)) === key(plans) && state.submittedSystems?.[id] === systems) return;
  updateWorkspace(value => {
    value.connectorPlans = [...value.connectorPlans.filter(row => row.useCaseId !== id), ...plans];
    value.submittedSystems = { ...value.submittedSystems, [id]: systems };
  });
}
