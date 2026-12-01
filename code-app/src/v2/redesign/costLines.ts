// Finance cost lines (licensing, implementation). Unknown inputs stay unknown; they are never treated as zero.
export type CostLineKind = 'licensing' | 'implementation';
export interface CostLine { id: string; kind: CostLineKind; name: string; quantity: number | null; unitCost: number | null; sortOrder: number }

const known = (value: number | null): value is number => value !== null && Number.isFinite(value) && value >= 0;

export function lineAmount(line: Pick<CostLine, 'quantity' | 'unitCost'>): number | null {
  return known(line.quantity) && known(line.unitCost) ? line.quantity * line.unitCost : null;
}

export function linesTotal(lines: Pick<CostLine, 'quantity' | 'unitCost'>[]): number | null {
  let total = 0;
  for (const line of lines) {
    const amount = lineAmount(line);
    if (amount === null) return null;
    total += amount;
  }
  return total;
}

export function withContingency(subtotal: number | null, contingencyPercent: number | null): number | null {
  if (subtotal === null) return null;
  if (contingencyPercent !== null && (!Number.isFinite(contingencyPercent) || contingencyPercent < 0)) return null;
  return subtotal * (1 + (contingencyPercent ?? 0) / 100);
}

export function costSummary(lines: CostLine[], contingencyPercent: number | null) {
  const licensing = lines.filter(line => line.kind === 'licensing');
  const implementation = lines.filter(line => line.kind === 'implementation');
  const implementationSubtotal = linesTotal(implementation);
  return {
    licensingMonthly: licensing.length ? linesTotal(licensing) : null,
    implementationSubtotal: implementation.length ? implementationSubtotal : null,
    implementationTotal: implementation.length ? withContingency(implementationSubtotal, contingencyPercent) : null,
  };
}

export function creditCost(credits: number | null, pricePer1000: number | null): number | null {
  return known(credits) && known(pricePer1000) ? credits * pricePer1000 / 1000 : null;
}
