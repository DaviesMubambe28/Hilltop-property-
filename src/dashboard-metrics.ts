export type DashboardMetric = { state: 'available'; value: number } | { state: 'unavailable' };

export function dashboardMetric(result: { count: number | null; error: unknown }): DashboardMetric {
  return result.error || result.count === null || !Number.isFinite(result.count)
    ? { state: 'unavailable' }
    : { state: 'available', value: result.count };
}

/** Use proposed time when present, otherwise the original requested time. */
export function upcomingViewingTimeFilter(now: string): string {
  return `proposed_start.gte.${now},and(proposed_start.is.null,preferred_start.gte.${now})`;
}

/** Compare timestamps by instant, not by PostgreSQL's serialization format. */
export function sameViewingTime(actual: unknown, expected: string | null): boolean {
  if (expected === null) return actual === null;
  if (typeof actual !== 'string') return false;
  const timestamp = Date.parse(expected);
  // The RPC and input carry seconds or fractional seconds; compare the instant.
  return Number.isFinite(timestamp) && Date.parse(actual) === timestamp;
}
