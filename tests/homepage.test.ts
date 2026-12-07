import { describe, expect, it } from 'vitest';
import { uniqueHomepageIds } from '../src/homepage';

describe('homepage listing uniqueness', () => {
  it('excludes every featured id from the new-this-week collection', () => {
    expect(uniqueHomepageIds(['a', 'b'], ['b', 'c', 'c', 'd'])).toEqual(['c', 'd']);
  });

  it('does not remove any collection item when none are featured', () => {
    expect(uniqueHomepageIds(['a'], ['b', 'c'])).toEqual(['b', 'c']);
  });
});
