import type { ListingType } from './types';

export function propertyCategoryHref(typeId: string, listing: ListingType | 'all'): string {
  const params = new URLSearchParams({ type: typeId, page: '1' });
  params.set('listing', listing);
  return `/properties.html?${params.toString()}#properties`;
}
