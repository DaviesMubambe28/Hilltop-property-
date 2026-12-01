import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { demoProperty } from '../src/demo-property';

test('v1 public quality preserves an empty inventory state', async ({ page }) => {
  await page.route('https://hilltop-test.invalid/**', route => route.fulfill({status:200,contentType:'application/json',body:'[]'}));
  await page.goto('/');
  await expect(page.getByRole('heading', {name:'No matching properties'})).toBeVisible();
  await expect(page.locator('#featured-properties')).toBeVisible();
  await expect(page.locator('#homepage-featured-grid')).toContainText('No featured properties are currently available.');
  await expect(page.getByRole('heading', {name:'Property search is temporarily unavailable'})).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('v1 public quality loads images in both homepage collections', async ({ page }) => {
  await page.route('https://hilltop-test.invalid/**', async route => {
    const url = route.request().url();
    const rows = url.includes('/rest/v1/properties?') ? [demoProperty] : [];
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(rows)});
  });
  await page.goto('/');
  const main = page.locator('#properties .property-card img').first();
  const featured = page.locator('#homepage-featured-grid img').first();
  for (const image of [main,featured]) {
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute('src', '/assets/hero-villa.webp');
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('v1 public quality rental budgets reach the catalogue URL', async ({ page }) => {
  await page.route('https://hilltop-test.invalid/**', route => route.fulfill({status:200,contentType:'application/json',body:'[]'}));
  await page.goto('/');
  await page.getByRole('tab', {name:'Rent', exact:true}).click();
  await expect(page.locator('#search-budget-note')).toContainText('advertised amount');
  await page.locator('#search-price').selectOption('3000-6500');
  await page.locator('#property-search button[type="submit"]').click();
  await expect(page).toHaveURL(/properties\.html/);
  const params = new URL(page.url()).searchParams;
  expect(params.get('listing')).toBe('rent');
  expect(params.get('minPrice')).toBe('3000');
  expect(params.get('maxPrice')).toBe('6500');
  expect(params.get('currency')).toBe('ZMW');
});

test('v1 public quality captures responsive customer journeys', async ({ page }, testInfo) => {
  const widths = testInfo.project.name === 'mobile' ? [360, 390] : [768, 1440];
  const folder = 'docs/screenshots/v1-competitive';
  mkdirSync(folder, { recursive: true });
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 1000 ? 844 : 900 });
    for (const [name, path] of [['home','/?preview=demo'], ['catalogue','/properties.html?preview=demo'], ['detail','/property/demo-kabulonga-family-house?preview=demo']] as const) {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} at ${width}px`).toBe(true);
      await page.screenshot({ path: `${folder}/${name}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
  }
});
