import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.HILLTOP_TEST_URL ?? 'http://127.0.0.1:4173/';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

async function mountTestImage(id, storagePath) {
  await page.evaluate(async ({ id, storagePath }) => {
    document.querySelector(`#${id}`)?.remove();
    const region = document.createElement('div');
    region.id = id;
    region.className = 'property-image hp-card-media';
    region.innerHTML = `<a href="#"><img data-storage-path="${storagePath}" alt="Lifecycle test photograph"><span class="property-image-loading" aria-hidden="true">Loading photograph…</span></a>`;
    document.body.append(region);
    const { hydratePropertyImages } = await import('/src/property-presentation.ts');
    await hydratePropertyImages(region);
  }, { id, storagePath });
}

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' });

  await mountTestImage('normal-image-state', '/assets/categories/farms-720w.jpg?normal-state-test');
  await page.locator('#normal-image-state img').evaluate(image => image.decode());
  await page.waitForFunction(() => !document.querySelector('#normal-image-state .property-image-loading'));
  assert.equal(await page.locator('#normal-image-state a').evaluate(anchor => anchor.childElementCount), 1, 'loaded image must be the only media-link child');
  assert.equal(await page.locator('#normal-image-state').getAttribute('aria-busy'), null);

  const slowUrl = '/assets/categories/houses-720w.jpg?loading-state-test';
  let releaseSlowImage;
  const slowImageGate = new Promise(resolve => { releaseSlowImage = resolve; });
  await page.route(`**${slowUrl}`, async route => {
    await slowImageGate;
    await route.continue();
  });
  await mountTestImage('slow-image-state', slowUrl);
  assert.equal(await page.locator('#slow-image-state .property-image-loading').count(), 1, 'slow image should retain its loading state');
  assert.equal(await page.locator('#slow-image-state').getAttribute('aria-busy'), 'true');
  releaseSlowImage();
  await page.locator('#slow-image-state img').evaluate(image => image.decode());
  await page.waitForFunction(() => !document.querySelector('#slow-image-state .property-image-loading'));
  assert.equal(await page.locator('#slow-image-state').getAttribute('aria-busy'), null);

  const cachedUrl = '/assets/categories/land-720w.jpg?cached-state-test';
  await page.evaluate(async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
  }, cachedUrl);
  await mountTestImage('cached-image-state', cachedUrl);
  await page.waitForFunction(() => !document.querySelector('#cached-image-state .property-image-loading'));
  assert.equal(await page.locator('#cached-image-state img').evaluate(image => image.complete && image.naturalWidth > 0), true);
  assert.equal(await page.locator('#cached-image-state').getAttribute('aria-busy'), null);

  await mountTestImage('failed-image-state', '/assets/categories/does-not-exist.jpg');
  await page.locator('#failed-image-state .missing-photo').waitFor();
  assert.equal(await page.locator('#failed-image-state .property-image-loading').count(), 0);
  assert.equal(await page.locator('#failed-image-state img').count(), 0);
  assert.equal(await page.locator('#failed-image-state a').count(), 0);
  assert.equal(await page.locator('#failed-image-state').getAttribute('aria-busy'), null);

  await page.waitForTimeout(250);
  const liveCards = await page.evaluate(() => ({
    loadingLabels: document.querySelectorAll('.property-card .property-image-loading, .hp-card .property-image-loading').length,
    loadedImages: [...document.querySelectorAll('.property-card img, .hp-card img')].filter(image => image.complete && image.naturalWidth > 0).length,
  }));
  assert.equal(liveCards.loadingLabels, 0, 'loaded live cards must not retain loading labels');

  console.log(JSON.stringify({ normal: 'pass', normalCards: liveCards, slow: 'pass', cached: 'pass', failed: 'pass' }, null, 2));
} finally {
  await browser.close();
}
