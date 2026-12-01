// The solution reports in the organization's (tenant's) base currency. Dataverse fixes the base currency's exchange rate at 1.

export interface CurrencyOption { transactioncurrencyid: string; isocurrencycode: string; exchangerate?: number | null }

/** Planning price per 1,000 Copilot Credits: $0.01 a credit, slightly higher in Canadian dollars. Same values as scripts/configure_v2.py. */
export const CREDIT_PRICE_DEFAULTS: Record<string, number> = { USD: 10, CAD: 13.8 };

export const defaultCreditPrice = (code: string | null | undefined): number | null => code ? CREDIT_PRICE_DEFAULTS[code.toUpperCase()] ?? null : null;

/** The organization base currency, or null when it cannot be told apart (no currency is guessed). */
export function baseCurrency<T extends CurrencyOption>(currencies: T[]): T | null {
  const base = currencies.filter(currency => currency.exchangerate === 1);
  if (base.length === 1) return base[0];
  return currencies.length === 1 ? currencies[0] : null;
}
