import { clearRecentlyViewed, readRecentlyViewed } from './recently-viewed';
import { clearSearchMemory, lastSearch } from './search-memory';
import { safeText } from './validation';

export function installReturningVisitor(): void {
  const section = document.querySelector<HTMLElement>('#continue-search');
  const target = document.querySelector<HTMLElement>('#continue-search-links');
  if (!section || !target) return;
  const render = () => {
    const recent = readRecentlyViewed().slice(0, 2);
    const search = lastSearch();
    section.hidden = !recent.length && !search;
    target.innerHTML = [
      ...(search ? [`<a href="/properties.html?${safeText(search.toString())}#properties"><span>Last search</span><strong>See your search results</strong><span aria-hidden="true">→</span></a>`] : []),
      ...recent.map(item => `<a href="/property/${encodeURIComponent(item.slug)}"><span>Recently viewed</span><strong>${safeText(item.title)}</strong><span aria-hidden="true">→</span></a>`),
    ].join('');
  };
  document.querySelector('#clear-search-history')?.addEventListener('click', () => {
    clearRecentlyViewed();
    clearSearchMemory();
    render();
  });
  render();
}
