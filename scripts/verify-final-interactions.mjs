import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:4173';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const checks = [];
const check = (name, value, detail = '') => {
  checks.push({ name, pass: Boolean(value), detail });
  if (!value) throw new Error(`${name}${detail ? `: ${detail}` : ''}`);
};

try {
  await page.goto(`${base}/properties.html?category=farm&preview=demo#properties`, { waitUntil: 'networkidle' });
  const filters = page.getByRole('button', { name: 'Filters' });
  await filters.click();
  const dialog = page.locator('#filter-dialog');
  check('filter sheet opens', await dialog.evaluate((node) => node.open));
  check('city moves into sheet', await dialog.locator('#search-city').count() === 1);

  const originalUrl = page.url();
  await dialog.locator('input[name="maxPrice"]').fill('10000000');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  check('missing currency keeps sheet open', await dialog.evaluate((node) => node.open));
  check('missing currency does not change URL', page.url() === originalUrl);
  check('missing currency is explained', (await dialog.locator('#apply-result-count').textContent())?.includes('Choose ZMW or USD'));
  check('currency receives focus', await dialog.locator('select[name="currency"]').evaluate((node) => node === document.activeElement));

  await dialog.getByRole('button', { name: 'Close filters' }).click();
  await filters.click();
  check('cancel restores uncommitted values', await dialog.locator('input[name="maxPrice"]').inputValue() === '');

  await dialog.locator('select[name="currency"]').selectOption('ZMW');
  await dialog.locator('input[name="minPrice"]').fill('10000001');
  await dialog.locator('input[name="maxPrice"]').fill('10000000');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  check('invalid range keeps sheet open', await dialog.evaluate((node) => node.open));
  check('invalid range preserves values', await dialog.locator('input[name="minPrice"]').inputValue() === '10000001');

  await dialog.locator('input[name="minPrice"]').fill('');
  await dialog.locator('input[name="minLandSize"]').fill('100000');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.waitForTimeout(100);
  check('valid apply closes sheet', !(await dialog.evaluate((node) => node.open)));
  const applied = new URL(page.url());
  check('category remains scoped', applied.searchParams.get('category') === 'farm');
  check('currency and range commit together', applied.searchParams.get('currency') === 'ZMW' && applied.searchParams.get('maxPrice') === '10000000');
  check('canonical land filter commits', applied.searchParams.get('minLandSize') === '100000');
  const filteredSummary = await page.locator('#catalogue-summary').textContent();
  check('filtered demo result remains available', filteredSummary?.includes('1 demonstration property'), `${filteredSummary ?? 'missing summary'} at ${page.url()}`);

  await filters.click();
  await dialog.locator('input[name="maxPrice"]').fill('9000000');
  await dialog.getByRole('button', { name: 'Close filters' }).click();
  await filters.click();
  check('close discards draft edit', await dialog.locator('input[name="maxPrice"]').inputValue() === '10000000');

  await page.getByRole('button', { name: 'Reset filters' }).click();
  check('reset is draft-only', new URL(page.url()).searchParams.get('maxPrice') === '10000000');
  await dialog.getByRole('button', { name: 'Close filters' }).click();
  await filters.click();
  check('closing after reset restores applied state', await dialog.locator('input[name="maxPrice"]').inputValue() === '10000000');

  await page.getByRole('button', { name: 'Reset filters' }).click();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.waitForTimeout(100);
  const resetApplied = new URL(page.url());
  check('reset apply preserves category scope', resetApplied.searchParams.get('category') === 'farm');
  check('reset apply clears refinements', !resetApplied.searchParams.has('currency') && !resetApplied.searchParams.has('maxPrice') && !resetApplied.searchParams.has('minLandSize'));

  await filters.click();
  await dialog.locator('input[name="q"]').scrollIntoViewIfNeeded();
  const scrollState = await dialog.evaluate((node) => {
    const fields = node.querySelector('#filter-dialog-fields');
    const actions = node.querySelector('.filter-dialog-actions');
    return fields && actions ? { scrollable: fields.scrollHeight > fields.clientHeight, actionsBottom: actions.getBoundingClientRect().bottom, viewport: innerHeight } : null;
  });
  check('sheet fields scroll independently', scrollState?.scrollable, JSON.stringify(scrollState));
  check('sheet actions remain visible', scrollState && scrollState.actionsBottom <= scrollState.viewport + 1, JSON.stringify(scrollState));
  await page.keyboard.press('Escape');
  check('escape closes sheet', !(await dialog.evaluate((node) => node.open)));
  check('escape restores trigger focus', await filters.evaluate((node) => node === document.activeElement));
  check('city returns to compact form', await page.locator('#property-search > label #search-city').count() === 1);

  await page.setViewportSize({ width: 390, height: 500 });
  await filters.click();
  await dialog.locator('input[name="maxPrice"]').focus();
  const reduced = await dialog.evaluate((node) => {
    const actions = node.querySelector('.filter-dialog-actions');
    return actions ? { bottom: actions.getBoundingClientRect().bottom, viewport: innerHeight } : null;
  });
  check('actions survive reduced keyboard-like viewport', reduced && reduced.bottom <= reduced.viewport + 1, JSON.stringify(reduced));
  await page.keyboard.press('Escape');

  const support = page.locator('.floating-support');
  await support.scrollIntoViewIfNeeded();
  const overlap = await page.evaluate(() => {
    const supportRect = document.querySelector('.floating-support')?.getBoundingClientRect();
    const imageRect = document.querySelector('.property-card img')?.getBoundingClientRect();
    if (!supportRect || !imageRect) return null;
    return !(supportRect.right <= imageRect.left || supportRect.left >= imageRect.right || supportRect.bottom <= imageRect.top || supportRect.top >= imageRect.bottom);
  });
  check('WhatsApp support does not cover a listing image', overlap === false, String(overlap));

  console.log(JSON.stringify(checks, null, 2));
} finally {
  await browser.close();
}
