import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.HILLTOP_TEST_URL ?? 'http://127.0.0.1:4173/';
const output = 'reports/homepage-interactive';
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base, { waitUntil: 'networkidle' });
  // Element screenshots can incorrectly composite an off-screen fixed skip link
  // inside the clipped region; keep its normal unfocused state out of captures.
  await page.addStyleTag({ content: '.skip-link:not(:focus){visibility:hidden!important}' });
  await page.locator('.ht-hero').screenshot({ path: `${output}/homepage-hero-regression.png` });

  const toolSection = page.locator('#property-tools');
  await toolSection.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.ht-decision-tools-layout')?.classList.contains('is-visible'));
  assert.equal(await toolSection.getByRole('button', { name: 'Open calculator' }).count(), 4);
  await toolSection.getByRole('button', { name: 'Open calculator' }).first().click();
  const dialog = page.locator('#tool-dialog');
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.getByRole('heading').textContent(), 'Mortgage calculator');
  await dialog.getByRole('button', { name: 'Calculate estimate' }).click();
  await page.waitForFunction(() => /Monthly repayment:/.test(document.querySelector('#calculator-result')?.textContent ?? ''));
  await page.screenshot({ path: `${output}/desktop-calculator-open.png`, fullPage: false });
  await dialog.getByRole('button', { name: 'Close calculator' }).click();
  await toolSection.screenshot({ path: `${output}/desktop-decision-tools.png` });

  const knowledgeSection = page.locator('.ht-knowledge');
  await knowledgeSection.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.ht-knowledge .container')?.classList.contains('is-visible'));
  await page.waitForTimeout(650);
  assert.equal(await knowledgeSection.locator('.ht-knowledge-card').count(), 3);
  assert.equal(await knowledgeSection.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)), true);
  await knowledgeSection.screenshot({ path: `${output}/desktop-property-knowledge.png` });

  const journey = page.locator('.ht-journey');
  await journey.scrollIntoViewIfNeeded();
  assert.equal(await journey.locator('details').count(), 4);
  await journey.getByText('Find a rental', { exact: true }).click();
  assert.equal(await journey.locator('details').nth(1).getAttribute('open'), '');
  assert.equal(await journey.locator('details').first().getAttribute('open'), null);
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.waitForTimeout(650);
  await page.locator('#about-hilltop').screenshot({ path: `${output}/desktop-guided-journey.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: '.skip-link:not(:focus){visibility:hidden!important}' });
  await page.locator('#property-tools').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    toolColumns: getComputedStyle(document.querySelector('.ht-tool-grid')).gridTemplateColumns,
    minimumButtonHeight: Math.min(...[...document.querySelectorAll('.ht-tool-card button')].map(button => button.getBoundingClientRect().height)),
  }));
  assert.equal(metrics.documentWidth, metrics.viewport, 'homepage must not overflow horizontally');
  assert.ok(metrics.minimumButtonHeight >= 44, 'calculator actions must retain a 44px target');
  assert.equal(metrics.toolColumns.split(' ').length, 1, 'tool cards should use one mobile column');
  await page.locator('#property-tools').screenshot({ path: `${output}/mobile-decision-tools.png` });
  await page.locator('.ht-knowledge').scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.waitForTimeout(100);
  await page.locator('.ht-knowledge').screenshot({ path: `${output}/mobile-property-knowledge.png` });
  await page.locator('#about-hilltop').scrollIntoViewIfNeeded();
  await page.locator('.ht-journey').getByText('Explore land or farms', { exact: true }).click();
  assert.equal(await page.locator('.ht-journey details').nth(2).getAttribute('open'), '');
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.waitForTimeout(700);
  await page.locator('#about-hilltop').screenshot({ path: `${output}/mobile-guided-journey.png` });

  console.log(JSON.stringify({ calculator: 'pass', knowledge: 'pass', guidedJourney: 'pass', responsive: 'pass', metrics }, null, 2));
} finally {
  await browser.close();
}
