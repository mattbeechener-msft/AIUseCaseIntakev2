import { CreditBand } from '../domain';

export type FilterValue = number | 'all';

export function formatDate(value: string | null): string {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : '—';
}

export function formatNumber(value: number | null): string {
  return typeof value === 'number' ? value.toLocaleString() : '—';
}

// narrowSymbol shows the local sign without a country prefix: "$" for both CAD and USD, never "CA$" or "US$".
export const formatMoney = (value: number | null, currency: string, compact = false) => value === null ? 'Not available' : new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: compact ? 1 : 0, notation: compact ? 'compact' : 'standard' }).format(value);
export const formatFinancialCount = (value: number | null) => value === null ? '--' : new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(value);
export const formatUnitPrice = (value: number | null, currency: string) => value === null ? 'Not configured' : new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value);

export function creditWidth(credit: number | null) {
  if (credit === CreditBand.Included) return '18%';
  if (credit === CreditBand.Low) return '42%';
  if (credit === CreditBand.Medium) return '68%';
  if (credit === CreditBand.High) return '100%';
  return '8%';
}
