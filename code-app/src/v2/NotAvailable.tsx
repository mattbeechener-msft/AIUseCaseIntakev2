import { Glyph } from './Icons';
import { formatMoney } from '../components/viewUtils';
import './notAvailable.css';

/** "Not available" with a tooltip that says what is missing and where to set it (also read out by screen readers). Inside a clickable row, use focusable={false}. */
export function NotAvailable({ tip, label = 'Not available', focusable = true }: { tip: string; label?: string; focusable?: boolean }) {
  return <span className="na-tip" tabIndex={focusable ? 0 : undefined} data-tip={tip}>{label}<Glyph name="help" />{focusable && <span className="na-tip__sr">. {tip}</span>}</span>;
}

export function MoneyValue({ value, currency, tip, compact = false }: { value: number | null; currency: string; tip: string; compact?: boolean }) {
  return value === null ? <NotAvailable tip={tip} /> : <>{formatMoney(value, currency, compact)}</>;
}

export function PercentValue({ value, tip, digits = 1 }: { value: number | null; tip: string; digits?: number }) {
  return value === null ? <NotAvailable tip={tip} /> : <>{(value * 100).toFixed(digits)}%</>;
}
