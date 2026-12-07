import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const base = process.env.BASE_URL || 'http://127.0.0.1:4173';
const out = 'reports/layout-repair';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const report = [];

async function settleImages(page) {
  await page.evaluate(async () => {
    const step = Math.max(280, Math.floor(innerHeight * .72));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await new Promise(resolve => setTimeout(resolve, 45));
    }
    await Promise.all([...document.images].map(image => image.decode().catch(() => undefined)));
    scrollTo(0, 0);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
}

async function inspectHomepage(width) {
  const height = width >= 1024 ? 900 : 844;
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/?preview=demo`, { waitUntil: 'networkidle' });
  await settleImages(page);
  const metrics = await page.evaluate(() => {
    const rect = node => node?.getBoundingClientRect();
    const rentGrid = document.querySelector('#homepage-rental-grid');
    const saleGrid = document.querySelector('#homepage-collection-grid');
    const rentCards = [...document.querySelectorAll('#homepage-rental-grid > .hp-card')];
    const cardRects = rentCards.map(card => rect(card));
    const sameRow = cardRects.length > 1 && Math.abs(cardRects[0].top - cardRects[1].top) < 4;
    const gap = cardRects.length > 1
      ? sameRow ? cardRects[1].left - cardRects[0].right : cardRects[1].top - cardRects[0].bottom
      : null;
    const images = [...document.querySelectorAll('#homepage-collection-grid img,#homepage-rental-grid img')];
    const badImages = images.filter(image => !image.complete || image.naturalWidth === 0).map(image => image.currentSrc || image.src);
    const styles = rentCards[0] ? getComputedStyle(rentCards[0]) : null;
    const actionBottoms = rentCards.map(card => rect(card.querySelector('.card-actions'))?.bottom ?? null);
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      rentalCards: rentCards.length,
      sameRow,
      gap,
      gridGap: rentGrid ? getComputedStyle(rentGrid).gap : null,
      saleGridGap: saleGrid ? getComputedStyle(saleGrid).gap : null,
      gridColumns: rentGrid ? getComputedStyle(rentGrid).gridTemplateColumns : null,
      cardRadius: styles?.borderRadius,
      alignedActions: !sameRow || actionBottoms.length < 2 || Math.abs(actionBottoms[0] - actionBottoms[1]) < 2,
      badImages,
      collectionImages: images.length,
    };
  });
  report.push({ page: 'homepage', width, ...metrics });

  if (width === 1440) {
    await page.screenshot({ path: `${out}/homepage-hero-regression.png` });
    await page.locator('#properties-to-rent').screenshot({ path: `${out}/desktop-properties-to-rent.png` });
    await page.locator('#properties-for-sale').screenshot({ path: `${out}/desktop-properties-for-sale.png` });
  }
  if (width === 390) {
    // Element screenshots may focus the document's first link in Chromium; this capture is not the dedicated skip-focus state.
    await page.addStyleTag({ content: '.skip-link{display:none!important}' });
    await page.locator('#properties-to-rent').screenshot({ path: `${out}/mobile-rental-cards.png` });
  }
  await page.close();
}

for (const width of [320, 360, 390, 768, 1024, 1440]) await inspectHomepage(width);

const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
await mobile.goto(`${base}/properties.html?category=plot&listing=all&preview=demo#properties`, { waitUntil: 'networkidle' });
await settleImages(mobile);
await mobile.screenshot({ path: `${out}/mobile-land-page.png`, fullPage: true });
const landMetrics = await mobile.evaluate(() => {
  const propertySection = document.querySelector('#properties');
  const support = document.querySelector('.floating-support');
  const footer = document.querySelector('.hilltop-footer');
  const lastContent = propertySection?.lastElementChild;
  const rect = node => node?.getBoundingClientRect();
  const lastRect = rect(lastContent);
  const supportRect = rect(support);
  const footerRect = rect(footer);
  const images = [...document.querySelectorAll('#properties .hp-card img')];
  return {
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    lastContentToSupport: lastRect && supportRect ? supportRect.top - lastRect.bottom : null,
    supportToFooter: supportRect && footerRect ? footerRect.top - supportRect.bottom : null,
    sectionPaddingBottom: propertySection ? getComputedStyle(propertySection).paddingBottom : null,
    badImages: images.filter(image => !image.complete || image.naturalWidth === 0).length,
  };
});
report.push({ page: 'land-footer', width: 390, ...landMetrics });
await mobile.locator('.floating-support').scrollIntoViewIfNeeded();
await mobile.screenshot({ path: `${out}/mobile-category-near-footer.png` });

await mobile.goto(`${base}/properties.html?category=farm&listing=all&preview=demo#properties`, { waitUntil: 'networkidle' });
await mobile.getByRole('button', { name: 'Filters' }).click();
await mobile.screenshot({ path: `${out}/mobile-farms-filter-open.png` });
const filterMetrics = await mobile.locator('#filter-dialog').evaluate(node => {
  const fields = node.querySelector('#filter-dialog-fields');
  const actions = node.querySelector('.filter-dialog-actions');
  return {
    open: node.open,
    independentlyScrollable: Boolean(fields && fields.scrollHeight > fields.clientHeight),
    actionsVisible: Boolean(actions && actions.getBoundingClientRect().bottom <= innerHeight + 1),
    background: getComputedStyle(node).backgroundColor,
  };
});
report.push({ page: 'farm-filter', width: 390, ...filterMetrics });
await mobile.close();

console.log(JSON.stringify(report, null, 2));
await browser.close();
