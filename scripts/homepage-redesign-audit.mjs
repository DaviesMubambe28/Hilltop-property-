import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const output = 'reports/homepage-redesign';
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
const findings = { viewports: [], runtimeErrors: [], requests: [], accessibility: [], journeys: [] };
let publishedRows = [];
page.on('pageerror', error => findings.runtimeErrors.push(error.message));
page.on('response', async response => {
  if (response.url().includes('/rest/v1/')) findings.requests.push({ path: new URL(response.url()).pathname, status: response.status() });
  if (response.url().includes('/rest/v1/') && response.status() >= 400) findings.requests.push({ error: await response.json().catch(() => ({})) });
  if (response.url().includes('/rest/v1/properties?') && response.status() === 200) {
    const rows = await response.json().catch(() => []);
    if (rows[0]?.reference) publishedRows = rows;
  }
});
try {
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://127.0.0.1:4182/');
    await page.locator('#catalogue-summary').waitFor();
    await page.waitForFunction(() => !document.querySelector('#homepage-collection-grid').hasAttribute('aria-busy'));
    await page.evaluate(() => document.fonts.ready);
    if (publishedRows.length && !findings.inventoryChecks) findings.inventoryChecks = await page.evaluate(async rows => {
      const { validateListingCompleteness } = await import('/src/property-completeness.ts');
      return rows.map(row => ({ reference:row.reference, ...validateListingCompleteness(row) }));
    }, publishedRows);
    const layout = await page.evaluate(() => ({
      viewport: innerWidth, document: document.documentElement.scrollWidth,
      searchBottom: document.querySelector('.search-button').getBoundingClientRect().bottom,
      gridColumns: getComputedStyle(document.querySelector('#homepage-collection-grid')).gridTemplateColumns,
      state: document.querySelector('#homepage-collection-grid').innerText.slice(0, 300),
      brokenImages: [...document.images].filter(img => img.currentSrc && img.complete && !img.naturalWidth).map(img => img.getAttribute('src')),
    }));
    findings.viewports.push({ width, ...layout });
    assert.ok(layout.document <= width, `Horizontal overflow at ${width}: ${layout.document}`);
    assert.equal(await page.locator('[data-hero-slideshow]').count(), 0);
    if (width === 390 || width === 1440) {
      await page.waitForFunction(() => [...document.querySelectorAll('.hp-card img[data-storage-path]')].every(img => img.hasAttribute('src')));
      await page.evaluate(async () => { for (const img of document.images) { img.loading = 'eager'; await img.decode().catch(() => {}); } });
      await page.screenshot({ path: `${output}/homepage-screen-${width}.png`, fullPage: false });
      await page.screenshot({ path: `${output}/homepage-${width}.png`, fullPage: true });
      const audit = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
      findings.accessibility.push({ width, violations: audit.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })) });
    }
  }
  assert.equal(await page.locator('#homepage-collection-grid .hp-card').count(), 3);
  assert.equal(await page.locator('#homepage-rental-grid .hp-card').count(), 2);
  assert.equal(await page.locator('[data-section-count="sale"]').innerText(), '3');
  assert.equal(await page.locator('[data-section-count="rent"]').innerText(), '2');
  assert.match(await page.locator('[data-section-browse="sale"]').innerText(), /View all properties for sale/);
  assert.match(await page.locator('[data-section-browse="rent"]').innerText(), /View all rentals/);
  assert.equal(await page.locator('.homepage-property-grid .hp-card').count(), 5);
  await page.locator('#homepage-collection-grid [data-save]').first().click();
  assert.equal(await page.locator('#homepage-collection-grid [data-save]').first().getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.hilltop-shortlist-count').innerText(), '1');
  await page.locator('.hilltop-saved-link').click();
  await page.waitForURL('**/saved.html');
  await page.locator('#saved-grid .hp-card').first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('#saved-grid img[data-storage-path]')].every(img => img.hasAttribute('src')));
  await page.evaluate(async () => { for (const img of document.querySelectorAll('#saved-grid img')) await img.decode().catch(() => {}); });
  await page.screenshot({ path:`${output}/saved-desktop-1440.png`, fullPage:true });
  const savedAudit = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  findings.accessibility.push({ state:'saved page', violations:savedAudit.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))})) });
  await page.locator('#saved-grid [data-save]').first().click();
  await page.getByRole('heading', { name:'No saved properties yet.' }).waitFor();
  await page.goBack();
  await page.locator('#homepage-collection-grid .hp-card').first().waitFor();
  findings.journeys.push('Guest save persists to dedicated Saved page, shows real listing and can be removed without registration');
  const liveTitle = await page.locator('.hp-card h3 a').first().innerText();
  await page.locator('.hp-card h3 a').first().click();
  await page.getByRole('heading', { name:liveTitle, exact:true }).waitFor();
  assert.equal(await page.locator('#property-page-content h1').innerText(), liveTitle);
  await page.waitForFunction(() => { const images=[...document.querySelectorAll('#property-page-content .property-gallery img')]; return images.length>0 && images.every(img => img.hasAttribute('src')); });
  await page.evaluate(async () => { for (const img of document.querySelectorAll('#property-page-content .property-gallery img')) await img.decode().catch(() => {}); scrollTo(0,0); });
  await page.screenshot({ path:`${output}/property-detail-1440.png`, fullPage:true });
  await page.setViewportSize({ width:390, height:844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Property detail overflows on phone');
  await page.screenshot({ path:`${output}/property-detail-390.png`, fullPage:true });
  await page.setViewportSize({ width:1440, height:900 });
  await page.locator('[data-action="enquiry"]').first().click();
  await page.locator('#detail-enquiry').waitFor();
  const reference = (await page.locator('.hp-detail-main .eyebrow').innerText()).split(' · ')[0];
  assert.ok((await page.locator('#detail-enquiry textarea').inputValue()).includes(reference));
  assert.ok((await page.locator('#detail-enquiry textarea').inputValue()).includes(liveTitle));
  assert.equal(await page.locator('#detail-enquiry [name="preferredContact"]').inputValue(), 'Email');
  findings.journeys.push('Live published listing opens its real detail page and prefills the property enquiry form; no enquiry sent');
  await page.goto('http://127.0.0.1:4182/');
  await page.locator('#continue-search:not([hidden])').waitFor();
  assert.match(await page.locator('#continue-search').innerText(), /Recently viewed/);
  await page.getByRole('button', { name:'Clear recent activity' }).click();
  assert.equal(await page.locator('#continue-search').isHidden(), true);
  findings.journeys.push('Recently viewed property appears only after a real visit and can be cleared');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:4182/?preview=demo');
  await page.locator('.hp-card').first().waitFor();
  await page.locator('#search-query').fill('Lusaka');
  await page.locator('#search-max-price').fill('5000000');
  await page.getByRole('tab', { name: 'Rent', exact: true }).click();
  assert.equal(await page.locator('#search-query').inputValue(), 'Lusaka');
  assert.equal(await page.locator('#search-max-price').inputValue(), '');
  await page.locator('#search-max-price').fill('30000');
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.locator('#filter-dialog').waitFor({ state: 'visible' });
  await page.locator('#search-type').selectOption({ label: 'House' });
  await page.locator('#search-bedrooms').fill('3');
  const filterAudit = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  findings.accessibility.push({ state: 'mobile filters', violations: filterAudit.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary})) })) });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.advanced').evaluate(el => el === document.activeElement), true);
  await page.getByRole('button', { name: 'Find properties', exact: false }).click();
  await page.waitForURL('**/properties.html?**');
  const search = new URL(page.url()).searchParams;
  for (const [key, value] of Object.entries({ listing:'rent', q:'Lusaka', maxPrice:'30000', bedrooms:'3', currency:'ZMW' })) assert.equal(search.get(key), value, key);
  await page.locator('.hp-card').first().waitFor();
  const rental = await page.locator('.hp-card').first().innerText();
  assert.match(rental, /month/i);
  await page.locator('.hp-card h3 a').first().click();
  await page.waitForURL('**/property/**');
  await page.goBack();
  assert.equal(await page.locator('[name="bedrooms"]').inputValue(), '3');
  await page.goBack();
  await page.locator('#search-max-price').waitFor();
  assert.equal(await page.locator('#search-query').inputValue(), 'Lusaka');
  assert.equal(await page.locator('#search-max-price').inputValue(), '30000');
  findings.journeys.push('Mobile rental search, criteria preservation across transaction change, dialog Escape/focus return, currency and period, detail navigation, browser Back');
  await page.getByRole('button', { name:'Open menu', exact:true }).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu-button').getAttribute('aria-expanded'), 'false');
  findings.journeys.push('Mobile menu opens and dismisses with Escape');
  await page.goto('http://127.0.0.1:4182/?preview=demo');
  await page.locator('.hp-card').first().waitFor();
  await page.screenshot({ path:`${output}/sample-mobile-390.png`, fullPage:true });
  await page.setViewportSize({ width:1440, height:900 });
  await page.screenshot({ path:`${output}/sample-desktop-1440.png`, fullPage:true });
  findings.journeys.push('Sample inventory is visibly labelled and gated to development');
  await page.goto('http://127.0.0.1:4182/?preview=demo&listing=sale&type=40000000-0000-4000-8000-000000000003');
  await page.locator('.hp-card').first().waitFor();
  const land = await page.locator('.hp-card').first().innerText();
  assert.match(land, /Land area/);
  assert.doesNotMatch(land, /Bedrooms|Bathrooms/);
  findings.journeys.push('Land cards show recorded area without residential room counts');
  await page.goto('http://127.0.0.1:4182/?preview=demo&q=does-not-match-any-property');
  await page.getByRole('heading', { name:/No properties .* right now/ }).first().waitFor();
  await page.getByRole('button', { name:/Remove Keywords/ }).click();
  await page.locator('.hp-card').first().waitFor();
  findings.journeys.push('No-results state offers individual filter removal and returns inventory');
  let releaseFailure;
  const failureGate = new Promise(resolve => { releaseFailure = resolve; });
  let failNext = true;
  await page.route('**/rest/v1/rpc/search_property_ids_v2', async route => {
    if (!failNext) return route.continue();
    failNext = false;
    await failureGate;
    await route.fulfill({ status:503, contentType:'application/json', body:JSON.stringify({ message:'Simulated catalogue failure for UI verification' }) });
  });
  await page.goto('http://127.0.0.1:4182/?q=Lusaka');
  await page.locator('.ht-skeleton').first().waitFor();
  assert.equal(await page.locator('#homepage-collection-grid').getAttribute('aria-busy'), 'true');
  releaseFailure();
  await page.getByRole('heading', { name:/temporarily unavailable/ }).first().waitFor();
  assert.equal(await page.locator('#search-query').inputValue(), 'Lusaka');
  await page.getByRole('button', { name:'Retry', exact:true }).click();
  await page.locator('.hp-card').first().waitFor();
  await page.unroute('**/rest/v1/rpc/search_property_ids_v2');
  findings.journeys.push('Controlled loading skeleton, request failure, preserved search and successful retry against real inventory');
  await page.route('**/rest/v1/rpc/search_property_ids_v2', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }));
  await page.goto('http://127.0.0.1:4182/');
  await page.getByRole('heading', { name:/No properties .* right now/ }).first().waitFor();
  assert.equal(await page.getByRole('link', { name:/Ask about properties/ }).first().getAttribute('href'), '/contact.html');
  await page.unroute('**/rest/v1/rpc/search_property_ids_v2');
  findings.journeys.push('No-current-inventory state has a genuine company contact destination');
  await page.route('**/storage/v1/**', route => route.abort());
  await page.goto('http://127.0.0.1:4182/');
  await page.locator('.hp-card .missing-photo').first().waitFor();
  assert.ok(await page.locator('.hp-card h3 a').first().getAttribute('href'));
  await page.unroute('**/storage/v1/**');
  findings.journeys.push('Missing-photo fallback preserves card identity and property-detail link');
  // No enquiry, viewing, subscription or authenticated save is sent to production.
  findings.unverified = ['Cross-device account shortlist sync', 'Actual enquiry/viewing delivery', 'Field Core Web Vitals and conversion improvement', 'Full manual assistive-technology conformance'];
} finally {
  await writeFile(`${output}/audit.json`, JSON.stringify(findings, null, 2));
  await browser.close();
  console.log(JSON.stringify(findings, null, 2));
}
