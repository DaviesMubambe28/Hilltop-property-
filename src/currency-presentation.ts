export type DisplayCurrency = 'ZMW' | 'USD';

export interface ExchangeRateConfig {
  exchangeRateZmwPerUsd: number | null;
  rateLastUpdated: string | null;
  rateSource: string | null;
  rateMaxAgeHours?: number;
}

export interface FreshExchangeRate {
  value: number;
  updatedAt: Date;
  source: string;
}

export interface DisplayedPrice {
  label: string;
  note: string;
}

export function freshExchangeRate(
  config: ExchangeRateConfig,
  now = new Date(),
): FreshExchangeRate | null {
  const { exchangeRateZmwPerUsd, rateLastUpdated, rateSource } = config;
  if (!Number.isFinite(exchangeRateZmwPerUsd) || !exchangeRateZmwPerUsd || !rateLastUpdated || !rateSource?.trim()) {
    return null;
  }
  const updatedAt = new Date(rateLastUpdated);
  const age = now.getTime() - updatedAt.getTime();
  const maxAge = (config.rateMaxAgeHours ?? 24) * 60 * 60 * 1000;
  if (!Number.isFinite(updatedAt.getTime()) || age < 0 || age > maxAge) return null;
  return { value: exchangeRateZmwPerUsd, updatedAt, source: rateSource.trim() };
}

export function explicitPriceCurrency(label: string): string {
  return label.replace(/\bK(?=\d)/g, 'ZMW ').replace(/US\$(?=\d)/g, 'USD ');
}

export function formatDisplayedPrice(
  amount: number,
  originalCurrency: string,
  period: string | null,
  displayCurrency: DisplayCurrency,
  exchangeRate: FreshExchangeRate | null,
): DisplayedPrice {
  const formatAmount = (value: number, currency: string) => {
    const formatted = new Intl.NumberFormat('en-ZM', { maximumFractionDigits: 2 }).format(value);
    if (currency === 'ZMW') return `K${formatted}`;
    if (currency === 'USD') return `US$${formatted}`;
    return `${currency} ${formatted}`;
  };
  const suffix = period && period !== 'once' ? ` / ${period}` : '';
  const canConvert = exchangeRate && (originalCurrency === 'ZMW' || originalCurrency === 'USD');
  if (!canConvert || originalCurrency === displayCurrency) {
    return { label: `${formatAmount(amount, originalCurrency)}${suffix}`, note: '' };
  }

  const converted = originalCurrency === 'ZMW'
    ? amount / exchangeRate.value
    : amount * exchangeRate.value;
  const updated = new Intl.DateTimeFormat('en-ZM', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lusaka',
  }).format(exchangeRate.updatedAt);
  return {
    label: `Approx. ${formatAmount(converted, displayCurrency)}${suffix}`,
    note: `Converted from ${formatAmount(amount, originalCurrency)} at K${exchangeRate.value} per US$1. Source: ${exchangeRate.source}. Updated: ${updated}.`,
  };
}
