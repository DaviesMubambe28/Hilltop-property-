import type { SearchFilters } from './types';
export class SearchAlertAccessError extends Error {
  constructor(readonly reason: 'unauthenticated'|'inactive') {
    super(reason === 'unauthenticated'
      ? 'Sign in with an active account to create a property alert.'
      : 'An active account is required to create a property alert.');
    this.name = 'SearchAlertAccessError';
  }
}

export function savedSearchName(value:string):string{const name=value.trim();if(name.length<2||name.length>120)throw new Error('Search name must be between 2 and 120 characters.');return name;}
export function persistedSearchFilters(filters:SearchFilters):Omit<SearchFilters,'page'|'pageSize'>{const persistent={...filters} as Partial<SearchFilters>;delete persistent.page;delete persistent.pageSize;return persistent;}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

export function samePersistedSearch(left: unknown, right: unknown): boolean {
  return JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right));
}
