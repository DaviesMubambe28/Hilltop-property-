/* ==================================================
   HILLTOP CINEMATIC HERO SLIDESHOW
   ================================================== */

function initializeHeroSlideshow() {
  const hero = document.querySelector('#homepage-hero');
  const container = document.querySelector('[data-hero-slideshow]');
  if (!hero || !container || container.dataset.initialized === 'true') return;
  container.dataset.initialized = 'true';

  const slides = Array.from(container.querySelectorAll('.hero-slide'));
  if (slides.length < 2) return;

  const motionControl = document.querySelector('#hero-motion-control');
  const motionToggle = document.querySelector('#hero-motion-toggle');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const intervalMs = 15_000;
  const ready = new Set();
  let activeIndex = Math.max(0, slides.findIndex(slide => slide.classList.contains('is-active')));
  let timer = null;
  // Hilltop automatic playback preference v2: rotate by default; CSS
  // removes transitions and zoom under prefers-reduced-motion.
  // The footer button remains available to stop automatic changes.
  let userPaused = false;

  function isReady(index) {
    const image = slides[index].querySelector('img');
    return Boolean(image && image.hasAttribute('src') && image.complete && image.naturalWidth > 0);
  }

  function stopSlideshow() {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  function updateMotionControl() {
    if (!(motionControl instanceof HTMLElement) || !(motionToggle instanceof HTMLButtonElement)) return;
    const canRotate = ready.size > 1;
    motionControl.hidden = !canRotate;
    motionToggle.disabled = !canRotate;
    const label = userPaused ? 'Play hero slideshow' : 'Pause hero slideshow';
    motionToggle.textContent = label;
    motionToggle.setAttribute('aria-label', label);
    motionToggle.title = label;
  }

  function playbackAllowed() {
    return ready.size > 1 && !userPaused && !document.hidden;
  }

  function startSlideshow() {
    const playing = playbackAllowed();
    hero.dataset.playback = playing ? 'playing' : userPaused ? 'paused' : document.hidden ? 'hidden' : 'waiting-for-images';
    hero.dataset.readySlides = String(ready.size);
    hero.classList.toggle('is-playing', playing);
    hero.classList.toggle('is-paused', !playing);
    updateMotionControl();
    if (!playing) stopSlideshow();
    else if (timer === null) timer = window.setInterval(advanceSlide, intervalMs);
  }

  function showSlide(index) {
    if (!ready.has(index) || index === activeIndex) return;
    const previousIndex = activeIndex;
    activeIndex = index;
    slides.forEach((slide, position) => {
      slide.classList.toggle('is-outgoing', position === previousIndex && ready.has(previousIndex));
      slide.classList.toggle('is-active', position === activeIndex);
    });
  }

  function advanceSlide() {
    for (let offset = 1; offset < slides.length; offset++) {
      const nextIndex = (activeIndex + offset) % slides.length;
      if (ready.has(nextIndex)) {
        showSlide(nextIndex);
        return;
      }
    }
  }

  function refreshReadiness(index) {
    if (isReady(index)) ready.add(index);
    else ready.delete(index);
    if (!ready.has(activeIndex) && slides[activeIndex].querySelector('img')?.complete && ready.size) showSlide(ready.values().next().value);
    if (ready.size > 1) hero.classList.add('has-slideshow');
    startSlideshow();
  }

  slides.forEach((slide, index) => {
    const image = slide.querySelector('img');
    if (!image) return;
    image.addEventListener('load', () => refreshReadiness(index));
    image.addEventListener('error', () => {
      refreshReadiness(index);
      console.warn(`Hero photograph unavailable: ${slide.getAttribute('data-hero-slide') ?? 'unknown'}`);
    });
    // A deferred slide has no src until its turn in the loading queue.
    if (image.hasAttribute('src') && image.complete) refreshReadiness(index);
  });

  // Give the opening photograph a chance to paint before requesting the
  // remaining images. Load them one at a time; retain normal readiness,
  // error recovery and the existing 15-second playback timer.
  const pending = slides.filter(slide => slide.querySelector('img[data-hero-src]'));
  let backgroundLoadingStarted = false;
  function loadNextBackground() {
    const slide = pending.shift();
    const image = slide?.querySelector('img[data-hero-src]');
    if (!slide || !image) return;
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      image.removeEventListener('load', finish);
      image.removeEventListener('error', finish);
      window.setTimeout(loadNextBackground, 0);
    }
    image.addEventListener('load', finish);
    image.addEventListener('error', finish);
    for (const source of slide.querySelectorAll('source[data-hero-srcset]')) {
      source.setAttribute('srcset', source.getAttribute('data-hero-srcset'));
      source.removeAttribute('data-hero-srcset');
    }
    image.setAttribute('src', image.getAttribute('data-hero-src'));
    image.removeAttribute('data-hero-src');
    if (image.complete && image.naturalWidth > 0) finish();
  }
  function beginBackgroundLoading() {
    if (backgroundLoadingStarted) return;
    backgroundLoadingStarted = true;
    loadNextBackground();
  }
  function scheduleBackgroundLoading() {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      window.setTimeout(beginBackgroundLoading, 150);
    }));
  }
  const openingImage = slides[activeIndex].querySelector('img');
  if (!openingImage || openingImage.complete) scheduleBackgroundLoading();
  else {
    openingImage.addEventListener('load', scheduleBackgroundLoading, { once: true });
    openingImage.addEventListener('error', scheduleBackgroundLoading, { once: true });
  }
  // A hidden tab or a slow/failed first image must not stall the queue forever.
  window.setTimeout(beginBackgroundLoading, 2000);

  if (motionToggle instanceof HTMLButtonElement) {
    motionToggle.addEventListener('click', () => {
      userPaused = !userPaused;
      startSlideshow();
    });
  }
  document.addEventListener('visibilitychange', () => { stopSlideshow(); startSlideshow(); });
  window.addEventListener('pagehide', stopSlideshow);
  window.addEventListener('pageshow', startSlideshow);
  // Motion preference changes affect visual effects, not a visitor's chosen pause state.
  reducedMotion.addEventListener('change', () => { startSlideshow(); });
  startSlideshow();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeHeroSlideshow, { once: true });
} else {
  initializeHeroSlideshow();
}
