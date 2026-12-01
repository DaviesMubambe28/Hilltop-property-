import { describe, it, expect } from 'vitest';
import { dashboardMetric, upcomingViewingTimeFilter, sameViewingTime } from '../src/dashboard-metrics';

describe('dashboard metrics', () => {
  it('preserves legitimate zero', () => expect(dashboardMetric({ count: 0, error: null })).toEqual({ state: 'available', value: 0 }));
  it('distinguishes failed data', () => expect(dashboardMetric({ count: null, error: new Error('denied') })).toEqual({ state: 'unavailable' }));
  it('does not report count when query failed', () => expect(dashboardMetric({ count: 3, error: new Error('offline') })).toEqual({ state: 'unavailable' }));
});

describe('administrator viewing metrics and persistence', () => {
  it('uses the proposed time or the requested time only when no proposal exists', () => {
    expect(upcomingViewingTimeFilter('2026-11-29T12:00:00.000Z')).toBe(
      'proposed_start.gte.2026-11-29T12:00:00.000Z,and(proposed_start.is.null,preferred_start.gte.2026-11-29T12:00:00.000Z)',
    );
  });
  it('matches equivalent timestamps across offsets', () => {
    expect(sameViewingTime('2026-12-21T14:00:00+02:00', '2026-12-21T12:00:00Z')).toBe(true);
  });
  it('rejects a different persisted time', () => {
    expect(sameViewingTime('2026-12-21T13:00:00Z', '2026-12-21T12:00:00Z')).toBe(false);
  });
  it('requires an explicit null when no proposal was requested', () => {
    expect(sameViewingTime(null, null)).toBe(true);
    expect(sameViewingTime(undefined, null)).toBe(false);
    expect(sameViewingTime('2026-12-21T12:00:00Z', null)).toBe(false);
  });
  it('rejects malformed or missing timestamps', () => {
    expect(sameViewingTime('invalid', 'invalid')).toBe(false);
    expect(sameViewingTime(null, '2026-12-21T12:00:00Z')).toBe(false);
  });
});
