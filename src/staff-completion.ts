export const performanceFields = ['portfolio','published','enquiries','qualified','closed','spam','viewings','completed_viewings','follow_ups','completed_follow_ups'] as const;
export type PerformanceReport = Record<typeof performanceFields[number], number>;
export function parsePerformance(value: unknown, days: number): PerformanceReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Report unavailable.');
  const row = value as Record<string, unknown>;
  if (row.days !== days) throw new Error('Report period could not be confirmed.');
  const report = {} as PerformanceReport;
  for (const key of performanceFields) {
    const count = row[key];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid report count.');
    report[key] = count;
  }
  if (report.published > report.portfolio || report.qualified + report.closed + report.spam > report.enquiries || report.completed_viewings > report.viewings || report.completed_follow_ups > report.follow_ups) throw new Error('Inconsistent report counts.');
  return report;
}
export function rate(numerator: number, denominator: number): string {
  return denominator === 0 ? 'Not applicable' : `${(100*numerator/denominator).toFixed(1)}%`;
}
export function validDraftSlug(value: string): boolean {
  return value.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}
export function moveImage(ids: string[], index: number, direction: -1 | 1): string[] {
  const copy = [...ids], destination = index + direction;
  if (!Number.isInteger(index) || index < 0 || index >= ids.length || destination < 0 || destination >= ids.length) return copy;
  [copy[index],copy[destination]] = [copy[destination],copy[index]];
  return copy;
}
export function matchesImageOrder(value: unknown, property: string, ids: string[]): boolean {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  const order = row.order;
  return row.property_id === property && Array.isArray(order) && order.length === ids.length && ids.every((id,i)=>order[i] === id);
}

export type ContentDraft = {
  id: string; title: string; slug: string; body: string; excerpt: string;
  meta_title: string | null; meta_description: string | null;
  is_published: false; updated_at: string;
};

export function requireContentDraft(value: unknown, kind: 'pages' | 'articles', expectedId: string): ContentDraft {
  const unavailable = 'Content draft could not be verified. Only unpublished drafts can be edited.';
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(unavailable);
  const row = value as Record<string, unknown>;
  if (!expectedId || row.id !== expectedId || row.is_published !== false ||
      typeof row.title !== 'string' || typeof row.slug !== 'string' || !row.slug ||
      typeof row.body !== 'string' ||
      (kind === 'articles' && typeof row.excerpt !== 'string') ||
      (row.meta_title !== null && typeof row.meta_title !== 'string') ||
      (row.meta_description !== null && typeof row.meta_description !== 'string') ||
      typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) {
    throw new Error(unavailable);
  }
  return {
    id: expectedId, title: row.title, slug: row.slug, body: row.body,
    excerpt: typeof row.excerpt === 'string' && kind === 'articles' ? row.excerpt : '',
    meta_title: row.meta_title, meta_description: row.meta_description,
    is_published: false, updated_at: row.updated_at
  };
}
