const key = 'hilltop-last-property-search-v1';

export function rememberSearch(params: URLSearchParams, storage?: Storage): void {
  try {
    const saved = new URLSearchParams(params);
    for (const parameter of ['preview', 'compare', 'view', 'page']) saved.delete(parameter);
    (storage ?? window.localStorage).setItem(key, saved.toString());
  } catch { /* Optional device continuity. */ }
}

export function lastSearch(storage?: Storage): URLSearchParams | null {
  try {
    const value = (storage ?? window.localStorage).getItem(key);
    return value ? new URLSearchParams(value) : null;
  } catch { return null; }
}

export function clearSearchMemory(storage?: Storage): void {
  try { (storage ?? window.localStorage).removeItem(key); } catch { /* Optional device continuity. */ }
}
