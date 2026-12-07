import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const output = 'reports/homepage-world-class';
await mkdir(output, { recursive: true });
console.log('Launching browser');
const browser = await chromium.launch({ headless: true });
const checks = [];

for (const width of [1440, 768, 390]) {
  const height = width === 1440 ? 900 : 844;
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(15_000);
  console.log(`Capturing ${width}px homepage`);
  await page.goto('http://127.0.0.1:4173/?preview=demo', { waitUntil: 'domcontentloaded', timeout: 15_000 });
  await page.waitForTimeout(1_000);
  await page.locator('#homepage-featured-grid .hp-card').first().waitFor();
  await page.evaluate(async () => {
    const step = Math.max(320, Math.floor(innerHeight * .7));
    const pageHeight = document.documentElement.scrollHeight;
    for (let y = 0; y < pageHeight; y += step) {
      scrollTo(0, y);
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
  console.log(`Writing ${width}px screenshots`);
  await page.screenshot({ path: `${output}/homepage-${width}-full.png`, fullPage: true });
  await page.screenshot({ path: `${output}/homepage-${width}-hero.png` });
  checks.push({
    width,
    documentHeight: await page.evaluate(() => document.documentElement.scrollHeight),
    horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    brokenImages: await page.evaluate(() => [...document.images].filter(image => image.complete && !image.naturalWidth).map(image => image.getAttribute('src'))),
    discoveryCards: await page.locator('#homepage-featured-grid .hp-card').count(),
    activeDiscoveryTab: await page.locator('[data-home-discovery-tab][aria-selected="true"]').innerText(),
    visibleLegacyInventory: await page.locator('#properties').isVisible(),
  });
  if (width === 1440) {
    for (const name of ['For sale', 'To rent', 'Land & farms']) {
      await page.getByRole('tab', { name }).click();
      await page.locator('#homepage-featured-grid:not([aria-busy="true"])').waitFor();
      checks.push({
        tab: name,
        selected: await page.getByRole('tab', { name }).getAttribute('aria-selected'),
        cards: await page.locator('#homepage-featured-grid .hp-card').count(),
        titles: await page.locator('#homepage-featured-grid .hp-card h3').allTextContents(),
      });
    }
  }
  await page.close();
}

await writeFile(`${output}/checks.json`, JSON.stringify(checks, null, 2));
console.log(JSON.stringify(checks, null, 2));
await browser.close();
