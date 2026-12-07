import { getPropertyBySlug } from './services/properties';
import { hydratePropertyImages, renderPropertyCard } from './property-presentation';
import { readShortlist, refreshShortlistUi, setShortlistedProperty } from './shortlist';
import { safeText } from './validation';

const grid = document.querySelector<HTMLElement>('#saved-grid');
const status = document.querySelector<HTMLElement>('#saved-status');
let generation = 0;

async function renderSaved(): Promise<void> {
  if (!grid || !status) return;
  const current = ++generation;
  const saved = readShortlist();
  if (!saved.length) {
    status.textContent = '';
    grid.innerHTML = '<div class="saved-empty"><h2>No saved properties yet.</h2><p>Tap the heart on a listing to keep it here while you explore.</p><a class="button button-yellow" href="/properties.html">Explore properties</a></div>';
    return;
  }
  status.textContent = `${saved.length} saved propert${saved.length === 1 ? 'y' : 'ies'} on this device.`;
  grid.innerHTML = '<p class="saved-loading">Checking current availability…</p>';
  try {
    const listings = await Promise.all(saved.map(item => getPropertyBySlug(item.slug)));
    if (generation !== current) return;
    grid.innerHTML = listings.map((property, index) => property
      ? renderPropertyCard(property, false, false, false, true)
      : `<article class="saved-unavailable"><p class="eyebrow">Unavailable listing</p><h2>${safeText(saved[index].title)}</h2><p>This property is no longer available to browse. Remove it from your saved list or contact Hilltop about similar places.</p><button type="button" data-remove-shortlist="${safeText(saved[index].id)}">Remove from saved</button><a href="/contact.html">Ask Hilltop for alternatives →</a></article>`).join('');
    refreshShortlistUi(grid, false);
    void hydratePropertyImages(grid);
  } catch {
    if (generation !== current) return;
    grid.innerHTML = '<div class="saved-unavailable"><h2>Could not check saved listings.</h2><p>Your saved selection is still on this device. Try again when the property service is available.</p><button type="button" data-retry-saved>Retry</button></div>';
  }
}

document.addEventListener('click', event => {
  const target = event.target as Element;
  if (target.closest('[data-retry-saved]')) { void renderSaved(); return; }
  const remove = target.closest<HTMLElement>('[data-remove-shortlist]');
  if (!remove) return;
  const item = readShortlist().find(saved => saved.id === remove.dataset.removeShortlist);
  if (!item) return;
  try { setShortlistedProperty(item, false); refreshShortlistUi(); }
  catch { status!.textContent = 'This browser could not update your saved properties.'; }
});
window.addEventListener('hilltop:shortlist-change', () => { void renderSaved(); });
void renderSaved();
