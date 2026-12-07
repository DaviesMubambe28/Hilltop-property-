import { describe, expect, it } from 'vitest';
import { propertyCategoryHref } from '../src/category-links';
import { parseSearchFilters, searchParamsFromFilters } from '../src/search';

describe('property category destinations', () => {
  it('builds a typed, sale-intent catalogue URL from the resolved lookup ID', () => {
    const id = crypto.randomUUID();
    const href = propertyCategoryHref(id, 'sale');
    const url = new URL(href, 'https://hilltop.test');
    const filters = parseSearchFilters(url.searchParams, 'sale');

    expect(url.pathname).toBe('/properties.html');
    expect(filters.propertyTypeId).toBe(id);
    expect(filters.listingType).toBe('sale');
    expect(filters.page).toBe(1);
  });

  it('keeps farm and estate categories open across their relevant listing intents', () => {
    const id = crypto.randomUUID();
    const url = new URL(propertyCategoryHref(id, 'all'), 'https://hilltop.test');
    const filters = parseSearchFilters(url.searchParams, 'sale');

    expect(filters.propertyTypeId).toBe(id);
    expect(filters.listingType).toBeUndefined();
    expect(filters.allListingTypes).toBe(true);
    const normalized = searchParamsFromFilters(filters);
    expect(normalized.get('listing')).toBe('all');
    expect(parseSearchFilters(normalized, 'sale').allListingTypes).toBe(true);
  });

  it('supports shareable slug destinations before the lookup resolves', () => {
    const filters = parseSearchFilters(new URLSearchParams('category=farm&listing=sale'), 'sale');
    expect(filters.propertyTypeSlug).toBe('farm');
    expect(filters.listingType).toBe('sale');
    expect(searchParamsFromFilters(filters).get('category')).toBe('farm');
  });
});
