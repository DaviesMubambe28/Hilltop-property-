import { describe, expect, it } from 'vitest';
import { parseNaturalSearch } from '../src/natural-language-search';

describe('natural-language property search', () => {
  it.each([
    ['3 bedroom house in Roma under K2M with borehole', [['bedrooms','3'],['propertyType','house'],['neighbourhood','roma'],['maxPrice','2000000'],['amenity','borehole']]],
    ['plot in Livingstone below 300k USD', [['propertyType','plot'],['city','livingstone'],['maxPrice','300000'],['currency','USD']]],
    ['2-bed flat to rent Kabulonga', [['bedrooms','2'],['propertyType','apartment'],['listing','rent'],['neighbourhood','kabulonga']]],
    ['farm near Lusaka 5 hectares', [['propertyType','farm'],['city','lusaka'],['landSize','5 ha']]],
    ['furnished apartment Woodlands K15,000 per month', [['propertyType','apartment'],['neighbourhood','woodlands'],['furnished','furnished']]],
    ['house with title deed and solar in Chamba Valley', [['propertyType','house'],['neighbourhood','chamba valley'],['amenity','title-deeds'],['amenity','solar']]],
  ])('parses %s into editable constraints', (prompt, expected) => {
    const result = parseNaturalSearch(prompt);
    for (const [key, value] of expected) {
      expect(result.chips).toContainEqual(expect.objectContaining({ key, value }));
    }
  });
});
