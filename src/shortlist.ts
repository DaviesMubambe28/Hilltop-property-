export interface ShortlistedProperty {
  id: string;
  slug: string;
  title: string;
  savedAt: number;
}

const key = 'hilltop-guest-shortlist-v1';

export function readShortlist(storage?: Storage): ShortlistedProperty[] {
  try {
    const value: unknown = JSON.parse((storage ?? window.localStorage).getItem(key) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is ShortlistedProperty =>
      item !== null && typeof item === 'object' &&
      typeof item.id === 'string' && typeof item.slug === 'string' &&
      typeof item.title === 'string' && Number.isFinite(item.savedAt));
  } catch { return []; }
}

export function setShortlistedProperty(property: Omit<ShortlistedProperty, 'savedAt'>, saved: boolean, storage?: Storage): ShortlistedProperty[] {
  const current = readShortlist(storage);
  const next = saved
    ? [{ ...property, savedAt: Date.now() }, ...current.filter(item => item.id !== property.id)]
    : current.filter(item => item.id !== property.id);
  (storage ?? window.localStorage).setItem(key, JSON.stringify(next.slice(0, 100)));
  return next;
}

export function refreshShortlistUi(root: ParentNode = document, announce = true): void {
  const ids = new Set(readShortlist().map(item => item.id));
  root.querySelectorAll<HTMLButtonElement>('[data-save]').forEach(button => {
    const saved = ids.has(button.dataset.save ?? '');
    const title = button.dataset.saveTitle || button.closest('article')?.querySelector('h1,h2,h3')?.textContent?.trim() || 'property';
    button.setAttribute('aria-pressed', String(saved));
    button.setAttribute('aria-label', `${saved ? 'Remove' : 'Save'} ${title} ${saved ? 'from' : 'to'} saved properties`);
    button.textContent = saved ? '♥' : '♡';
  });
  document.querySelectorAll<HTMLElement>('[data-shortlist-count]').forEach(node => { node.textContent = String(ids.size); });
  if (announce) window.dispatchEvent(new Event('hilltop:shortlist-change'));
}

export function installShortlist(): void {
  refreshShortlistUi();
  document.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-save]');
    if (!button || button.disabled) return;
    event.preventDefault();
    if (new URLSearchParams(location.search).get('preview') === 'demo') {
      const status = document.querySelector<HTMLElement>('.toast');
      if (status) { status.textContent = 'Demonstration listings cannot be saved.'; status.classList.add('visible'); }
      return;
    }
    const id = button.dataset.save;
    const slug = button.dataset.saveSlug;
    const title = button.dataset.saveTitle;
    if (!id || !slug || !title) return;
    const desired = button.getAttribute('aria-pressed') !== 'true';
    try {
      setShortlistedProperty({ id, slug, title }, desired);
      refreshShortlistUi();
      const status = document.querySelector<HTMLElement>('.toast');
      if (status) {
        status.textContent = desired ? 'Saved on this device.' : 'Removed from saved properties.';
        status.classList.add('visible');
        window.setTimeout(() => status.classList.remove('visible'), 3000);
      }
    } catch {
      const status = document.querySelector<HTMLElement>('.toast');
      if (status) {
        status.textContent = 'This browser could not save your selection. Please try again.';
        status.classList.add('visible');
      }
    }
  }, true);
  window.addEventListener('storage', () => refreshShortlistUi());
}
