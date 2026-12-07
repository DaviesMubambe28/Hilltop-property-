import { describe, expect, it } from 'vitest';
import { readShortlist, setShortlistedProperty } from '../src/shortlist';
import { clearSearchMemory, lastSearch, rememberSearch } from '../src/search-memory';

function deviceStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    clear: () => entries.clear(),
    getItem: key => entries.get(key) ?? null,
    key: index => [...entries.keys()][index] ?? null,
    removeItem: key => { entries.delete(key); },
    setItem: (key, value) => { entries.set(key, value); },
  };
}

describe('device-based search continuity', () => {
  it('saves and removes a property without account data, rejecting corrupt storage', () => {
    const storage = deviceStorage();
    const listing = { id:'property-1', slug:'ibex-home', title:'Ibex home' };
    expect(setShortlistedProperty(listing, true, storage)).toHaveLength(1);
    expect(readShortlist(storage)[0]).toMatchObject(listing);
    expect(setShortlistedProperty(listing, false, storage)).toEqual([]);
    storage.setItem('hilltop-guest-shortlist-v1', '{invalid');
    expect(readShortlist(storage)).toEqual([]);
  });

  it('keeps search criteria without preview or comparison state', () => {
    const storage = deviceStorage();
    rememberSearch(new URLSearchParams('listing=rent&q=Lusaka&maxPrice=6500&preview=demo&compare=a'), storage);
    expect(lastSearch(storage)?.toString()).toBe('listing=rent&q=Lusaka&maxPrice=6500');
    clearSearchMemory(storage);
    expect(lastSearch(storage)).toBeNull();
  });
});
