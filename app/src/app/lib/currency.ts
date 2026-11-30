export type CurrencyCode = 'USD' | 'VES';

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return value === 'USD' || value === 'VES';
}

export function formatCurrency(amount: number, currency: CurrencyCode): string {
  const formatted = new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);

  return currency === 'VES' ? `Bs. ${formatted}` : `US$ ${formatted}`;
}

export function convertUsdToCurrency(
  amountUsd: number,
  currency: CurrencyCode,
  exchangeRate: number
): number {
  const amount = currency === 'VES' ? amountUsd * exchangeRate : amountUsd;
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}
