import { expect, test } from '@playwright/test';
import { demoProperty } from '../src/demo-property';

test('premium homepage preserves search and accommodates a single listing', async ({ page }, testInfo) => {
  await page.route('https://hilltop-test.invalid/**', async route => {
    const rows = route.request().url().includes('/rest/v1/properties?') ? [demoProperty] : [];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  const width = testInfo.project.name === 'mobile' ? 390 : 1440;
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Find your place');
  await expect(page.locator('#hero-slides picture')).toHaveCount(5);
  await expect(page.getByRole('tab', { name: 'Buy', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Rent', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Invest', exact: true })).toBeVisible();
  const card = page.locator('#properties .property-grid > .property-card');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.hp-reference-badges')).toContainText('Featured');
  await expect(card.locator('.hp-reference-agent')).toContainText(demoProperty.agent!.name);
  await expect(card.locator('.hp-reference-bottom .price')).toContainText('K4,850,000');
  await expect(card.locator('[data-save]')).toBeVisible();
  await expect(card.locator('[data-compare]')).toBeVisible();
  await expect(page.locator('#locations .location-card').nth(1).locator('img')).toHaveAttribute('src', '/assets/hero/victoria-falls.webp');
  const servicesBackground = await page.locator('#our-services').evaluate(element => getComputedStyle(element).backgroundImage);
  expect(servicesBackground).toContain('houses');
  const bounds = await page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      hero: rect('#homepage-hero').width,
      heroBottom: rect('#homepage-hero').bottom,
      searchTop: rect('.search-card').top,
      image: rect('#hero-slides').width,
      grid: rect('#properties .property-grid').width,
      card: rect('#properties .property-card').width,
    };
  });
  expect(bounds.overflow).toBeLessThanOrEqual(1);
  expect(Math.abs(bounds.hero - bounds.image)).toBeLessThan(2);
  expect(bounds.searchTop).toBeLessThan(bounds.heroBottom);
  expect(Math.abs(bounds.grid - bounds.card)).toBeLessThan(2);
  await page.getByRole('button', { name: /More filters/ }).click();
  await expect(page.locator('#advanced-search')).toBeVisible();
});

test('premium homepage keeps featured listings separate and moves credits out of the hero', async ({ page }) => {
  await page.route('https://hilltop-test.invalid/**', async route => {
    const url = route.request().url();
    const rows = url.includes('/rest/v1/properties?') ? [demoProperty] : [];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await expect(page.locator('#homepage-featured-grid .hp-reference-card')).toHaveCount(1);
  await expect(page.locator('#properties .hp-reference-card')).toHaveCount(1);
  await expect(page.locator('#featured-properties')).toBeVisible();
  expect(await page.locator('#featured-properties').evaluate(el => !!(el.compareDocumentPosition(document.querySelector('#properties')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(page.locator('#homepage-hero .image-provenance')).toHaveCount(0);
  await expect(page.locator('#locations .location-photo-credits')).toHaveCount(0);
  await expect(page.locator('#photo-credits summary')).toBeVisible();
  await expect(page.locator('#hero-motion-toggle')).toHaveAccessibleName('Pause hero slideshow');
});
