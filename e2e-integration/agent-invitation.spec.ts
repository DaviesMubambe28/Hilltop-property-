import {expect,test} from '@playwright/test';

test('invalid invite never reveals password form',async({page})=>{
  await page.goto('/accept-invite.html');
  await expect(page.locator('[data-invite-form]')).toBeHidden();
  await expect(page.locator('[role="status"]')).toContainText(/unavailable|invalid/i);
});

test('ambiguous invitation never verifies OTP or reveals password form', async ({ page }) => {
  let verifyRequests = 0;
  await page.route('https://hilltop-test.invalid/**', async route => {
    if (route.request().url().includes('/auth/v1/verify')) verifyRequests++;
    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/accept-invite.html?type=invite&token_hash=synthetic-a&token_hash=synthetic-b');
  await expect(page.locator('[data-invite-form]')).toBeHidden();
  await expect(page.locator('[role="status"]')).toContainText(/unavailable|invalid/i);
  await expect(page).toHaveURL(/\/accept-invite\.html$/);
  expect(verifyRequests).toBe(0);
});

test('invitation rechecks agent access before password creation', async ({ page }) => {
  const id = '10000000-0000-4000-8000-000000000007';
  const user = { id, email: 'agent@example.invalid' };
  let active = true;
  let passwordWrites = 0;
  await page.route('https://hilltop-test.invalid/**', async route => {
    const url = route.request().url();
    const method = route.request().method();
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (url.includes('/auth/v1/verify')) return json({ access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token', expires_in: 3600, token_type: 'bearer', user });
    if (url.includes('/auth/v1/logout')) return route.fulfill({ status: 204, body: '' });
    if (url.includes('/auth/v1/user')) {
      if (method === 'PUT') passwordWrites++;
      return json(user);
    }
    if (url.includes('/rest/v1/profiles')) return json({ id, full_name: 'Synthetic Agent', phone: null, role: 'agent', is_active: active });
    return json([]);
  });
  await page.goto('/accept-invite.html?type=invite&token_hash=synthetic-token');
  const form = page.locator('[data-invite-form]');
  await expect(form).toBeVisible();
  await form.getByLabel('Password', { exact: true }).fill('Synthetic123');
  await form.getByLabel('Confirm password', { exact: true }).fill('Synthetic123');
  active = false;
  await form.getByRole('button', { name: 'Create password' }).click();
  await expect(form).toBeHidden();
  await expect(page.locator('[role="status"]')).toContainText('agent access changed');
  expect(passwordWrites).toBe(0);
});
