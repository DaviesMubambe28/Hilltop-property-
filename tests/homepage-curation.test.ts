import { expect, it } from 'vitest';
import { demoProperties } from '../src/demo-catalogue';
import { selectHomepageProperties } from '../src/homepage-curation';
import { presentationTitle } from '../src/property-presentation';

it('selects three distinct real candidates across sale, rent and an enquiry-priced property', () => {
  const available = demoProperties.filter(property => property.is_available);
  const chosen = selectHomepageProperties(available);
  expect(chosen).toHaveLength(3);
  expect(new Set(chosen.map(property => property.id)).size).toBe(3);
  expect(chosen[0].listing_type).toBe('sale');
  expect(chosen[1].listing_type).toBe('rent');
  expect(chosen[2].price).toBeNull();
});

it('uses a readable card title without changing the stored listing title', () => {
  const property = { title:'4-BEDROOM STANDALONE IN LUSAKA', location:{ name:'Lusaka', slug:'lusaka' } };
  expect(presentationTitle(property)).toBe('4-bedroom standalone in Lusaka');
  expect(property.title).toBe('4-BEDROOM STANDALONE IN LUSAKA');
});
