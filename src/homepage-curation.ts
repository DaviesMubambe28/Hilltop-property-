import type { Property } from './types';

export function selectHomepageProperties(properties: Property[], limit = 3): Property[] {
  const chosen: Property[] = [];
  const add = (property?: Property) => { if (property && !chosen.some(item => item.id === property.id)) chosen.push(property); };
  add(properties.find(item => item.listing_type === 'sale' && !['plot', 'land', 'farm', 'estate'].includes(item.property_type?.slug ?? '')));
  add(properties.find(item => item.listing_type === 'rent'));
  add(properties.find(item => item.price === null));
  if (chosen.length < limit) add(properties.find(item => ['plot', 'land', 'farm', 'estate'].includes(item.property_type?.slug ?? '')));
  properties.forEach(item => { if (chosen.length < limit) add(item); });
  return chosen.slice(0, limit);
}

/**
 * Keep homepage sections deterministic: the search service supplies the canonical
 * ordering, then we deduplicate by listing id and cap each section at three cards.
 */
export function selectHomepageSectionProperties(properties: Property[], listingType: 'sale' | 'rent', limit = 3): Property[] {
  const unique = new Map<string, Property>();
  properties
    .filter(property => property.listing_type === listingType && property.is_available)
    .forEach(property => unique.set(property.id, property));
  return [...unique.values()].slice(0, limit);
}
