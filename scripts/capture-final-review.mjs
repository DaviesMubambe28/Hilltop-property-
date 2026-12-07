import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const browser = await chromium.launch();
await mkdir('reports/final-review', { recursive: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15_000);
const checks = [];

async function loadVisibleImages() {
  await page.evaluate(async () => {
    const step = Math.max(320, Math.floor(innerHeight * .7));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    await Promise.all([...document.images].filter(image => image.currentSrc || image.src).map(image => image.decode().catch(() => undefined)));
    scrollTo(0, 0);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.waitForTimeout(250);
}

async function layoutCheck(name, width) {
  return {
    name,
    width,
    title: await page.title(),
    heading: await page.locator('h1').first().innerText(),
    overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    brokenImages: await page.evaluate(() => [...document.images].filter(image => image.complete && !image.naturalWidth).map(image => image.getAttribute('src'))),
    blankListingImages: await page.evaluate(() => [...document.querySelectorAll('.hp-card-media img')].filter(image => !image.currentSrc || !image.getBoundingClientRect().height).length),
    allSelected: await page.locator('[data-listing="all"]').getAttribute('aria-selected').catch(() => null),
    activeNavigation: await page.locator('.hilltop-desktop-nav [aria-current="page"]').allTextContents(),
  };
}

for (const [name, url] of [
  ['homepage', 'http://127.0.0.1:4173/?preview=demo'],
  ['land', 'http://127.0.0.1:4173/properties.html?preview=demo&category=plot&listing=all'],
  ['farms', 'http://127.0.0.1:4173/properties.html?preview=demo&category=farm&listing=all'],
]) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: `reports/final-review/${name}-1440-viewport.png` });
  await loadVisibleImages();
  checks.push(await layoutCheck(name, 1440));
  await page.screenshot({ path: `reports/final-review/${name}-1440.png`, fullPage: true });
}

for (const [name, url] of [
  ['homepage', 'http://127.0.0.1:4173/?preview=demo'],
  ['land', 'http://127.0.0.1:4173/properties.html?preview=demo&category=plot&listing=all'],
  ['farms', 'http://127.0.0.1:4173/properties.html?preview=demo&category=farm&listing=all'],
]) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: `reports/final-review/${name}-390-viewport.png` });
  await loadVisibleImages();
  checks.push(await layoutCheck(name, 390));
  await page.screenshot({ path: `reports/final-review/${name}-390.png`, fullPage: true });
}

await page.goto('http://127.0.0.1:4173/properties.html?preview=demo&category=farm&listing=all', { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Filters', exact: true }).click();
await page.screenshot({ path: 'reports/final-review/farms-390-filter-open.png' });
checks.push({
  state: 'mobile filters',
  dialog: await page.getByRole('dialog', { name: 'Filter properties' }).isVisible(),
  reset: await page.getByRole('button', { name: 'Reset filters' }).isVisible(),
  apply: await page.getByRole('button', { name: 'Apply filters' }).isVisible(),
});
await page.getByRole('button', { name: 'Close filters' }).click();

await page.goto('http://127.0.0.1:4173/?preview=demo', { waitUntil: 'domcontentloaded' });
await page.locator('#homepage-collection-grid').scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await page.screenshot({ path: 'reports/final-review/homepage-390-listings-scrolled.png' });
checks.push({
  state: 'homepage mobile listings',
  visibleImages: await page.locator('#homepage-collection-grid .hp-card-media img').evaluateAll(images => images.filter(image => image.complete && image.naturalWidth > 0).length),
});

await page.goto('http://127.0.0.1:4173/properties.html?preview=demo&category=farm&listing=all', { waitUntil: 'domcontentloaded' });
await page.setViewportSize({ width: 390, height: 844 });
await page.keyboard.press('Tab');
await page.screenshot({ path: 'reports/final-review/farms-390-skip-focus.png' });
checks.push({ state: 'skip focus', focused: await page.evaluate(() => document.activeElement?.className), target: await page.locator('.skip-link').getAttribute('href') });
await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
await page.evaluate(() => scrollTo(0, 560));
await page.waitForTimeout(250);
await page.screenshot({ path: 'reports/final-review/farms-390-scrolled-header.png' });
checks.push({ state: 'scrolled header', headerTop: await page.locator('.hilltop-header').evaluate(element => element.getBoundingClientRect().top) });

console.log(JSON.stringify(checks, null, 2));
await browser.close();
