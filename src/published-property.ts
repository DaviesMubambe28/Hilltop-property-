export interface PublishedPropertyResult {
  id: string;
  status: 'published';
  review_status: 'published';
  is_available: boolean;
  is_featured: boolean;
  show_on_homepage: boolean;
  published_at: string;
  updated_at: string;
}

export function isConfirmedPublishedUpdate(
  value: unknown, propertyId: string, changes: Record<string, unknown>,
): value is PublishedPropertyResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return row.id === propertyId && row.status === 'published' && row.review_status === 'published' &&
    row.is_available === true && typeof changes.is_featured === 'boolean' &&
    typeof changes.show_on_homepage === 'boolean' && row.is_featured === changes.is_featured &&
    row.show_on_homepage === changes.show_on_homepage && typeof row.updated_at === 'string' &&
    Number.isFinite(Date.parse(row.updated_at)) && typeof row.published_at === 'string' &&
    Number.isFinite(Date.parse(row.published_at));
}
