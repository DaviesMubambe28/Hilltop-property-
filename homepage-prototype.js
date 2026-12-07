const menuButton = document.querySelector('.prototype-menu');
const mobileMenu = document.querySelector('#prototype-mobile-nav');
menuButton?.addEventListener('click', () => {
  const open = menuButton.getAttribute('aria-expanded') !== 'true';
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Close prototype menu' : 'Open prototype menu');
  if (mobileMenu) mobileMenu.hidden = !open;
});
mobileMenu?.addEventListener('click', event => {
  if (!(event.target instanceof HTMLAnchorElement)) return;
  mobileMenu.hidden = true;
  menuButton?.setAttribute('aria-expanded', 'false');
});

document.querySelectorAll('.search-modes button').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.search-modes button').forEach(item => item.classList.toggle('active', item === button));
}));

document.querySelector('#prototype-search')?.addEventListener('submit', event => {
  event.preventDefault();
  const feedback = document.querySelector('.search-feedback');
  const mode = document.querySelector('.search-modes .active')?.textContent?.trim() || 'Explore';
  const data = new FormData(event.currentTarget);
  const location = String(data.get('location') || '').trim() || 'Zambia';
  if (feedback) feedback.textContent = `${mode} · ${location} — prototype search only; no inventory request was sent.`;
});

const dialog = document.querySelector('#prototype-dialog');
document.querySelectorAll('[data-prototype-detail]').forEach(button => button.addEventListener('click', () => {
  const title = document.querySelector('#prototype-dialog-title');
  if (title) title.textContent = button.dataset.prototypeDetail || 'Prototype property';
  dialog?.showModal();
}));
document.querySelector('[data-close-dialog]')?.addEventListener('click', () => dialog?.close());
dialog?.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
