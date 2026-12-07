import { describe, expect, it } from 'vitest';
import { formatDisplayedPrice, freshExchangeRate } from '../src/currency-presentation';

const now = new Date('2026-03-01T10:00:00.000Z');

describe('configured currency conversion', () => {
  it('disables conversion when the rate or its provenance is absent', () => {
    expect(freshExchangeRate({
      exchangeRateZmwPerUsd: null,
      rateLastUpdated: null,
      rateSource: null,
    }, now)).toBeNull();
    expect(freshExchangeRate({
      exchangeRateZmwPerUsd: 20,
      rateLastUpdated: '2026-03-01T09:00:00.000Z',
      rateSource: null,
    }, now)).toBeNull();
  });

  it('rejects stale, future-dated and non-positive rates', () => {
    const base = {
      exchangeRateZmwPerUsd: 20,
      rateSource: 'Configured finance feed',
    };
    expect(freshExchangeRate({ ...base, rateLastUpdated: '2026-02-28T09:00:00.000Z' }, now)).toBeNull();
    expect(freshExchangeRate({ ...base, rateLastUpdated: '2026-03-01T11:00:00.000Z' }, now)).toBeNull();
    expect(freshExchangeRate({ ...base, exchangeRateZmwPerUsd: 0, rateLastUpdated: '2026-03-01T09:00:00.000Z' }, now)).toBeNull();
  });

  it('converts amounts, retains the payment period and explains the source and date', () => {
    const rate = freshExchangeRate({
      exchangeRateZmwPerUsd: 20,
      rateLastUpdated: '2026-03-01T09:00:00.000Z',
      rateSource: 'Configured finance feed',
    }, now);
    expect(rate).not.toBeNull();
    const converted = formatDisplayedPrice(1_000_000, 'ZMW', 'month', 'USD', rate);
    expect(converted.label).toBe('Approx. US$50,000 / month');
    expect(converted.note).toContain('K1,000,000');
    expect(converted.note).toContain('Configured finance feed');
    expect(converted.note).toContain('Updated:');
  });

  it('converts USD to kwacha and leaves matching-currency prices exact', () => {
    const rate = freshExchangeRate({
      exchangeRateZmwPerUsd: 19.25,
      rateLastUpdated: '2026-03-01T09:00:00.000Z',
      rateSource: 'Configured finance feed',
    }, now);
    expect(formatDisplayedPrice(1_200, 'USD', null, 'ZMW', rate).label).toBe('Approx. K23,100');
    expect(formatDisplayedPrice(1_200, 'USD', null, 'USD', rate)).toEqual({ label: 'US$1,200', note: '' });
    expect(formatDisplayedPrice(1_200, 'USD', null, 'ZMW', null)).toEqual({ label: 'US$1,200', note: '' });
  });
});
