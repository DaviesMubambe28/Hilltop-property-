import { test, expect, type Page } from '@playwright/test';

async function installHeroClock(page: Page) {
  await page.addInitScript(() => {
    const timers: Array<{ id: number; callback: () => void | Promise<void>; dueAt: number; interval: number; cancelled: boolean }> = [];
    let now = 0;
    let nextId = 1_000_000;
    const nativeSetTimeout = window.setTimeout.bind(window);
    const nativeClearTimeout = window.clearTimeout.bind(window);
    const nativeSetInterval = window.setInterval.bind(window);
    const nativeClearInterval = window.clearInterval.bind(window);
    const clockWindow = window as Window & {
      __hilltopHeroClock?: { advance: (milliseconds: number) => Promise<void> };
    };
    clockWindow.__hilltopHeroClock = {
      async advance(milliseconds) {
        const target = now + milliseconds;
        while (true) {
          const next = timers.filter(timer => !timer.cancelled && timer.dueAt <= target)
            .sort((left, right) => left.dueAt - right.dueAt)[0];
          if (!next) break;
          now = next.dueAt;
          if (next.interval) next.dueAt += next.interval;
          else next.cancelled = true;
          await next.callback();
        }
        now = target;
      },
    };
    window.setTimeout = ((handler: TimerHandler, timeout = 0, ...args: unknown[]) => {
      if (timeout === 15_000 && typeof handler === 'function') {
        const id = ++nextId;
        timers.push({ id, callback: () => handler(...args), dueAt: now + timeout, interval: 0, cancelled: false });
        return id;
      }
      return nativeSetTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id: number) => {
      const timer = timers.find(item => item.id === id);
      if (timer) timer.cancelled = true;
      else nativeClearTimeout(id);
    }) as typeof window.clearTimeout;
    window.setInterval = ((handler: TimerHandler, timeout = 0, ...args: unknown[]) => {
      if (timeout === 15_000 && typeof handler === 'function') {
        const id = ++nextId;
        timers.push({ id, callback: () => handler(...args), dueAt: now + timeout, interval: timeout, cancelled: false });
        return id;
      }
      return nativeSetInterval(handler, timeout, ...args);
    }) as typeof window.setInterval;
    window.clearInterval = ((id: number) => {
      const timer = timers.find(item => item.id === id);
      if (timer) timer.cancelled = true;
      else nativeClearInterval(id);
    }) as typeof window.clearInterval;
  });
}

async function advanceHeroClock(page: Page, milliseconds: number) {
  await page.evaluate(async duration => {
    const clock = (window as Window & {
      __hilltopHeroClock?: { advance: (value: number) => Promise<void> };
    }).__hilltopHeroClock;
    if (!clock) throw new Error('Hero test clock was not installed.');
    await clock.advance(duration);
  }, milliseconds);
}

test.describe('Homepage hero slideshow', () => {
  test('rotates automatically without animated effects in reduced motion, with footer pause', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installHeroClock(page);
    await page.goto('/');
    const hero = page.locator('#homepage-hero');
    const active = hero.locator('.hero-slide.is-active');
    const motionToggle = page.locator('#hero-motion-toggle');
    await expect(hero.locator('.hero-slide')).toHaveCount(5);
    await expect(hero).toHaveAttribute('data-ready-slides', '5');
    await expect(hero).toHaveAttribute('data-playback', 'playing');
    await expect(active).toHaveAttribute('data-hero-slide', 'villa');
    await expect(hero.locator('button, #hero-slideshow-controls, .hero-control')).toHaveCount(0);
    await expect(page.locator('.hp-hero-utility #hero-motion-toggle')).toHaveCount(0);
    await expect(motionToggle).toBeVisible();
    await expect(motionToggle).toHaveAccessibleName('Pause hero slideshow');
    await expect(active).toHaveCSS('transition-duration', '0s');
    await expect(active.locator('img')).toHaveCSS('animation-name', 'none');
    await advanceHeroClock(page, 15_000);
    await expect(active).toHaveAttribute('data-hero-slide', 'family-home');
    await motionToggle.click();
    await expect(hero).toHaveAttribute('data-playback', 'paused');
    await advanceHeroClock(page, 20_000);
    await expect(active).toHaveAttribute('data-hero-slide', 'family-home');
    await motionToggle.click();
    await advanceHeroClock(page, 15_000);
    await expect(active).toHaveAttribute('data-hero-slide', 'apartments');
  });

  test('advances rendered images every 15 seconds and wraps to the opening image', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await installHeroClock(page);
    await page.goto('/');

    const hero = page.locator('#homepage-hero');
    const activeSlide = hero.locator('.hero-slide.is-active');
    const motionToggle = page.locator('#hero-motion-toggle');
    await expect(hero.locator('.hero-slide')).toHaveCount(5);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await expect(motionToggle).toBeVisible();
    await expect(motionToggle).toHaveAccessibleName('Pause hero slideshow');
    await expect.poll(() => hero.locator('.hero-slide img').evaluateAll(images =>
      images.filter(image => image.complete && image.naturalWidth > 0).length,
    )).toBe(5);
    const title = page.locator('#hero-title');
    const titlePosition = await title.boundingBox();
    const openingImage = await activeSlide.locator('img').evaluate(image => image.currentSrc);
    await expect(activeSlide).toHaveCSS('transition-duration', '1.6s');

    await advanceHeroClock(page, 14_900);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await advanceHeroClock(page, 100);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'family-home');
    const familyImage = await activeSlide.locator('img').evaluate(image => image.currentSrc);
    expect(familyImage).not.toBe(openingImage);
    await expect.poll(() => activeSlide.evaluate(slide => getComputedStyle(slide).opacity)).toBe('1');
    expect(await title.boundingBox()).toEqual(titlePosition);

    await advanceHeroClock(page, 15_000);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'apartments');
    const apartmentImage = await activeSlide.locator('img').evaluate(image => image.currentSrc);
    expect(apartmentImage).not.toBe(familyImage);

    await advanceHeroClock(page, 15_000);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'victoria-falls');
    await advanceHeroClock(page, 15_000);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'country-estate');
    await advanceHeroClock(page, 15_000);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    expect(await activeSlide.locator('img').evaluate(image => image.currentSrc)).toBe(openingImage);
  });

  test('pause and resume are external and resume starts a fresh 15 second interval', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await installHeroClock(page);
    await page.goto('/');

    const activeSlide = page.locator('#homepage-hero .hero-slide.is-active');
    const motionToggle = page.locator('#hero-motion-toggle');
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await expect(page.locator('#homepage-hero')).toHaveAttribute('data-ready-slides', '5');
    await motionToggle.click();
    await advanceHeroClock(page, 30_000);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');

    await motionToggle.click();
    await advanceHeroClock(page, 14_999);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await advanceHeroClock(page, 1);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'family-home');
  });

  test('visibility changes stop rotation and resume with a fresh interval', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await installHeroClock(page);
    await page.goto('/');

    const activeSlide = page.locator('#homepage-hero .hero-slide.is-active');
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await expect(page.locator('#homepage-hero')).toHaveAttribute('data-ready-slides', '5');
    await advanceHeroClock(page, 5_000);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await advanceHeroClock(page, 20_000);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await advanceHeroClock(page, 14_999);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'villa');
    await advanceHeroClock(page, 1);
    await expect(activeSlide).toHaveAttribute('data-hero-slide', 'family-home');
  });

  test('preserves the opening image and hides the external setting when added images fail', async ({ page }) => {
    await page.route('**/assets/hero/**', route => /investor-30781823(?:-mobile)?\.jpg(?:\?|$)/.test(route.request().url()) ? route.continue() : route.abort());
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');

    const hero = page.locator('#homepage-hero');
    await expect(hero.locator('.hero-slide')).toHaveCount(5);
    await expect(hero.locator('.hero-slide.is-active')).toHaveAttribute('data-hero-slide', 'villa');
    await expect(hero.locator('img[data-hero-src]')).toHaveCount(0);
    await expect.poll(() => hero.locator('.hero-slide img').evaluateAll(images => images.every(image => image.complete))).toBe(true);
    await expect.poll(() => hero.locator('.hero-slide img').evaluateAll(images =>
      images.filter(image => image.complete && image.naturalWidth > 0).length,
    )).toBe(1);
    await expect(hero.locator('button, #hero-slideshow-controls, .hero-control')).toHaveCount(0);
    await expect(page.locator('#hero-motion-control')).toBeHidden();
    await expect(hero.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
