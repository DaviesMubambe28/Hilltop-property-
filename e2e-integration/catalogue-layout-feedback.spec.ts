import { expect, test } from '@playwright/test';

test('catalogue lookup feedback stays with mobile drawer fields and remains retryable', async ({ page }, testInfo) => {
  let denyLocations = true;
  let denyTypes = true;
  let locationRequests = 0;
  let typeRequests = 0;
  // Use the integration configuration's synthetic backend; reject all other external hosts.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) return route.continue();
    if (url.origin !== 'https://hilltop-test.invalid') return route.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let status = 200;
    let body: unknown = [];
    if (url.pathname === '/rest/v1/locations') {
      locationRequests++;
      status = denyLocations ? 403 : 200;
      body = denyLocations ? { code: '42501', message: 'Synthetic lookup denied' } : [{ id: '10000000-0000-4000-8000-000000000001', name: 'Lusaka', province: 'Lusaka', parent_id: null }];
    } else if (url.pathname === '/rest/v1/property_types') {
      typeRequests++;
      status = denyTypes ? 403 : 200;
      body = denyTypes ? { code: '42501', message: 'Synthetic lookup denied' } : [{ id: '20000000-0000-4000-8000-000000000001', name: 'House', slug: 'house' }];
    }
    return route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/properties.html');
  const locationStatus = page.locator('#search-province-lookup-status');
  const typeStatus = page.locator('#search-type-lookup-status');
  await expect(locationStatus).toHaveText(/Could not load locations/i);
  await expect(typeStatus).toHaveText(/Could not load property types/i);
  expect(locationRequests).toBeGreaterThan(0);
  expect(typeRequests).toBeGreaterThan(0);
  const mobile = testInfo.project.name === 'mobile';
  const dialog = page.locator('#filter-dialog');
  if (mobile) {
    await expect(page.locator('#property-search > .search-lookup-controls')).toHaveCount(0);
    await page.getByRole('button', { name: /Advanced search/i }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#search-province-lookup-status')).toBeVisible();
    await expect(dialog.locator('#search-type-lookup-status')).toBeVisible();
  } else {
    await expect(locationStatus).toBeVisible();
    await expect(typeStatus).toBeVisible();
  }
  const scope = mobile ? dialog : page;
  const retryLocations = scope.getByRole('button', { name: 'Retry locations', exact: true });
  const retryTypes = scope.getByRole('button', { name: 'Retry property types', exact: true });
  await expect(retryLocations).toBeEnabled();
  await expect(retryTypes).toBeEnabled();
  const beforeLocations = locationRequests;
  const beforeTypes = typeRequests;
  denyLocations = false;
  await retryLocations.click();
  await expect(locationStatus).toHaveText('Locations ready.');
  expect(locationRequests).toBeGreaterThan(beforeLocations);
  await expect(page.locator('#search-province option[value="Lusaka"]')).toHaveCount(1);
  denyTypes = false;
  await retryTypes.click();
  await expect(typeStatus).toHaveText('Property types ready.');
  expect(typeRequests).toBeGreaterThan(beforeTypes);
  await expect(page.locator('#search-type option[value="20000000-0000-4000-8000-000000000001"]')).toHaveCount(1);
  if (mobile) {
    await dialog.getByRole('button', { name: 'Close filters' }).click();
    await expect(dialog).not.toBeVisible();
  }
  await expect(page.locator('.hilltop-footer-logo img')).toHaveCSS('height', '110px');
});
