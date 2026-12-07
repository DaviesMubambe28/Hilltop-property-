import { describe, expect, it } from 'vitest';
import { parseSearchFilters, searchParamsFromFilters } from '../src/search';

describe('search parameter validation', () => {
  it('accepts supported filters and normalises the query', () => {
    const locationId = crypto.randomUUID();
    const typeId = crypto.randomUUID();
    const filters = parseSearchFilters(new URLSearchParams({
      q: '  family home  ',
      location: locationId,
      type: typeId,
      price: '1000000-5000000',
      page: '3',
    }), 'sale');

    expect(filters).toEqual({
      query: 'family home',
      locationId,
      propertyTypeId: typeId,
      listingType: 'sale',
      currency: 'ZMW',
      minPrice: 1_000_000,
      maxPrice: 5_000_000,
      page: 3,
      pageSize: 8,
    });
  });

  it('ignores malformed identifiers, price ranges, and pages', () => {
    const filters = parseSearchFilters(new URLSearchParams({
      location: 'not-a-uuid',
      type: "' or true --",
      price: '-1-NaN',
      page: 'not-a-number',
    }), 'sale');

    expect(filters).toEqual({ listingType: 'sale', page: 1, pageSize: 8 });
  });

  it('caps excessive pages and rejects overlong queries', () => {
    expect(parseSearchFilters(new URLSearchParams({ page: '999999' }), 'rent').page).toBe(1_000);
    expect(parseSearchFilters(new URLSearchParams({ q: 'x'.repeat(121) }), 'rent').query).toBeUndefined();
  });

  it('parses combined advanced filters and allowlisted amenities', () => {
    const cityId = crypto.randomUUID();
    const neighbourhoodId = crypto.randomUUID();
    const filters = parseSearchFilters(new URLSearchParams({
      listing: 'rent', province: 'Lusaka', city: cityId, neighbourhood: neighbourhoodId, currency: 'ZMW',
      minPrice: '2500', maxPrice: '12000', bedrooms: '3', bathrooms: '2', minLandSize: '400',
      minFloorSize: '120', furnished: 'furnished', condition: 'new', verification: 'verified',
      amenities: 'borehole,solar,not-allowed', sort: 'priceAsc',
    }), 'sale');

    expect(filters).toMatchObject({
      listingType: 'rent', province: 'Lusaka', cityId, neighborhoodId: neighbourhoodId,
      minPrice: 2500, maxPrice: 12000, bedrooms: 3, bathrooms: 2, minLandSize: 400,
      minFloorSize: 120, furnishedStatus: 'furnished', condition: 'new',
      verificationStatus: 'verified', amenities: ['borehole', 'solar'], sort: 'priceAsc',
    });
  });

  it('round-trips shareable search state', () => {
    const filters = parseSearchFilters(new URLSearchParams({ listing: 'sale', province: 'Copperbelt', bedrooms: '4', amenities: 'solar,water-tank', sort: 'newest', page: '2' }), 'rent');
    expect(parseSearchFilters(searchParamsFromFilters(filters), 'rent')).toEqual(filters);
  });

  it('drops invalid ranges instead of sending them to the database', () => {
    const filters = parseSearchFilters(new URLSearchParams({ minPrice: '5000', maxPrice: '1000', bedrooms: '-2', bathrooms: '99', minLandSize: '-1' }), 'sale');
    expect(filters.minPrice).toBeUndefined();
    expect(filters.maxPrice).toBeUndefined();
    expect(filters.bedrooms).toBeUndefined();
    expect(filters.bathrooms).toBeUndefined();
    expect(filters.minLandSize).toBeUndefined();
  });
  it('retains only supported explicit currencies',()=>{
    expect(parseSearchFilters(new URLSearchParams({currency:'USD',minPrice:'100'}),'sale').currency).toBe('USD');
    expect(parseSearchFilters(new URLSearchParams({currency:'GBP',minPrice:'100'}),'sale').currency).toBeUndefined();
    expect(parseSearchFilters(new URLSearchParams({currency:'GBP',minPrice:'100'}),'sale').invalidCurrency).toBe(true);
  });
  it('leaves mixed-currency browse unrestricted without price operations',()=>{
    expect(parseSearchFilters(new URLSearchParams(),'sale').currency).toBeUndefined();
  });
  it('requires currency for canonical numerical bounds and keeps legacy price sorts in ZMW',()=>{
    const range = parseSearchFilters(new URLSearchParams('maxPrice=500000'),'sale');
    expect(range.currency).toBeUndefined();
    expect(range.missingPriceCurrency).toBe(true);
    expect(parseSearchFilters(new URLSearchParams('sort=priceAsc'),'sale').currency).toBe('ZMW');
  });
  it('preserves an explicit USD budget and flags invalid ranges',()=>{
    expect(parseSearchFilters(new URLSearchParams('currency=USD&maxPrice=200000'),'sale').currency).toBe('USD');
    expect(parseSearchFilters(new URLSearchParams('minPrice=5000&maxPrice=1000'),'sale').invalidPriceRange).toBe(true);
  });
});

describe('Zambian rental budget presets', () => {
  it.each([['0-3000', 0, 3000], ['3000-6500', 3000, 6500], ['6500-10000', 6500, 10000], ['0-10000', 0, 10000], ['10000-30000', 10000, 30000]])('applies %s to rent listings', (price, minPrice, maxPrice) => {
    expect(parseSearchFilters(new URLSearchParams({ listing: 'rent', price: String(price) }), 'sale')).toMatchObject({ listingType: 'rent', currency: 'ZMW', minPrice, maxPrice });
  });
  it('preserves the open-ended rental budget', () => {
    expect(parseSearchFilters(new URLSearchParams('listing=rent&price=30000-'), 'sale')).toMatchObject({ minPrice: 30000, currency: 'ZMW' });
  });
  it('does not treat a ZMW preset as a USD budget', () => {
    const result = parseSearchFilters(new URLSearchParams('currency=USD&price=0-1000000&maxPrice=250000'), 'sale');
    expect(result.maxPrice).toBe(250000);
    expect(result.minPrice).toBeUndefined();
    expect(result.currency).toBe('USD');
  });
});
