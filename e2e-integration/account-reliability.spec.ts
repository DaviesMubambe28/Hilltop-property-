import { expect, test, type Page } from '@playwright/test';

const userId = '10000000-0000-4000-8000-000000000001';
const requestId = '20000000-0000-4000-8000-000000000001';
const email = 'customer@example.invalid';
const requirements = 'Synthetic specialist property request for automated testing.';

// All writes are mocked against the isolated integration-test hostname.
async function signIn(page: Page) {
  await page.goto('/sign-in.html');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('Synthetic123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#profile-form')).toBeVisible();
}

function mockAccount(page: Page, options: {
  offerFails?: () => boolean;
  onOffer?: () => void;
  onServiceWrite?: (payload: Record<string, unknown>) => Promise<unknown>;
} = {}) {
  let services: unknown[] = [];
  return page.route('https://hilltop-test.invalid/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = [];
    let status = 200;
    if (path.endsWith('/auth/v1/token')) body = {
      access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token',
      expires_in: 3600, token_type: 'bearer', user: { id: userId, email },
    };
    else if (path.endsWith('/auth/v1/user')) body = { id: userId, email };
    else if (path.endsWith('/rest/v1/profiles')) body = {
      id: userId, full_name: 'Test Customer', phone: null, role: 'customer', is_active: true,
    };
    else if (path.endsWith('/rest/v1/property_offers')) {
      options.onOffer?.();
      if (options.offerFails?.()) {
        status = 403;
        body = { code: '42501', message: 'synthetic private error' };
      }
    } else if (path.endsWith('/rest/v1/property_service_requests')) {
      if (route.request().method() === 'POST') {
        body = await options.onServiceWrite?.(route.request().postDataJSON());
        if (body && typeof body === 'object' && 'id' in body) services = [body];
      } else body = services;
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? null) });
  });
}

test('account section retries independently and preserves unsaved form input', async ({ page }) => {
  let deny = true;
  let requests = 0;
  await mockAccount(page, { offerFails: () => deny, onOffer: () => requests++ });
  await signIn(page);
  const offers = page.locator('#offer-list');
  await expect(offers).toContainText('This section is temporarily unavailable.');
  await expect(offers).not.toContainText('synthetic private error');
  await page.locator('#service-request-form textarea').fill(requirements);
  deny = false;
  await offers.getByRole('button', { name: 'Retry' }).click();
  await expect(offers).toContainText('No offers submitted.');
  await expect(page.locator('#service-request-form textarea')).toHaveValue(requirements);
  expect(requests).toBe(2);
});

test('specialist form blocks concurrent submissions and preserves other drafts', async ({ page }) => {
  let writes = 0;
  let release!: () => void;
  const response = new Promise<void>(resolve => { release = resolve; });
  await mockAccount(page, { onServiceWrite: async payload => {
    writes++;
    await response;
    return { ...payload, id: requestId, status: 'new' };
  } });
  await signIn(page);
  const form = page.locator('#service-request-form');
  const other = page.locator('#property-submission-form input[name="title"]');
  await other.fill('Unsaved property title');
  await form.locator('textarea').fill(requirements);
  await form.getByRole('button', { name: 'Request specialist support' }).click();
  try {
    await expect.poll(() => writes).toBe(1);
    await expect(form.getByRole('button')).toBeDisabled();
    await form.evaluate(el => el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  } finally {
    release();
  }
  await expect(page.locator('#account-feedback')).toContainText('Specialist request submitted.');
  await expect(page.locator('#service-request-list')).toContainText(requirements);
  await expect(other).toHaveValue('Unsaved property title');
  await expect(form.locator('textarea')).toHaveValue('');
  await expect(form.getByRole('button')).toBeEnabled();
  expect(writes).toBe(1);
});

test('malformed specialist success response does not clear the form or report success', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockAccount(page, { onServiceWrite: async () => ({ id: '' }) });
  await signIn(page);
  const form = page.locator('#service-request-form');
  await form.locator('textarea').fill(requirements);
  await form.getByRole('button', { name: 'Request specialist support' }).click();
  await expect(page.locator('#account-feedback')).toContainText('could not be confirmed');
  await expect(form.locator('textarea')).toHaveValue(requirements);
  await expect(form.getByRole('button')).toBeEnabled();
  expect(errors).toEqual([]);
});
