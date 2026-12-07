// Optional motion for public pages only. No content is hidden while waiting
// for JavaScript, network requests, or an intersection callback.
function integratePhotoCredits(): void {
  if (!document.body.matches('.homepage.public-site[data-ui="competitive"]')) return;
  const credits = document.querySelector<HTMLDetailsElement>('#photo-credits');
  const footer = document.querySelector<HTMLElement>('.hilltop-footer-bottom');
  if (credits && footer) footer.append(credits);
  // Keep autoplay controllable without placing a pause icon over the photo.
  const control = document.querySelector<HTMLElement>('#hero-motion-control');
  if (control && footer) footer.append(control);
}

function installSiteMotion(): void {
  if (!document.body.matches('.public-site[data-ui="competitive"]')) return;
  if (!('IntersectionObserver' in window) || !('animate' in Element.prototype)) return;

  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (preference.matches) return;

  const active = new Map<Element, Animation>();
  const targets = document.querySelectorAll<HTMLElement>(
    '.homepage #featured-properties .featured-gallery-heading, ' +
    '.homepage .featured-collection .section-heading, ' +
    '.homepage #property-types .property-type-heading, ' +
    '.homepage #property-types .property-type-card, ' +
    '.homepage #locations .location-card, ' +
    '.homepage #about-hilltop .homepage-about-copy, ' +
    '.homepage #our-services .homepage-service-card'
  );
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      if (preference.matches || entry.target.matches(':focus-within')) continue;
      const animation = entry.target.animate(
        [{ opacity: 0.86, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
        { duration: 420, easing: 'cubic-bezier(.2,.65,.3,1)' }
      );
      active.set(entry.target, animation);
      const cleanup = () => active.delete(entry.target);
      animation.onfinish = cleanup;
      animation.oncancel = cleanup;
    }
  }, { threshold: 0.12 });

  // Do not animate initial viewport content or a deep-linked section.
  for (const target of targets) {
    if (target.getBoundingClientRect().top >= window.innerHeight + 24) observer.observe(target);
  }

  document.addEventListener('focusin', event => {
    if (!(event.target instanceof Element)) return;
    for (const [target, animation] of active) {
      if (target.contains(event.target)) animation.cancel();
    }
  });
  preference.addEventListener('change', event => {
    if (!event.matches) return;
    observer.disconnect();
    for (const animation of active.values()) animation.cancel();
    active.clear();
  });
}

integratePhotoCredits();
installSiteMotion();
