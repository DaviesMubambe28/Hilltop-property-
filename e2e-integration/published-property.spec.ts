import { expect, test, type Page } from '@playwright/test';

const userId = '10000000-0000-4000-8000-000000000004';
const agentId = '20000000-0000-4000-8000-000000000004';

const property = {
  id: '30000000-0000-4000-8000-000000000004',
  reference: 'HTP-2404',
  title: 'Contemporary Kabulonga residence',
  slug: 'contemporary-kabulonga-residence',
  listing_type: 'sale',
  status: 'draft',
  review_status: 'submitted',
  review_feedback: null,
  price: 4850000,
  currency: 'ZMW',
  is_available: false,
  updated_at: '2026-11-27T08:00:00.000Z',
  agent: { name: 'Mwamba Chanda' },
  creator: { full_name: 'Mwamba Chanda' },
};

function rowsFor(url: string) {
  if (url.includes('/rest/v1/property_types')) return [{ id: 'type-1', name: 'House' }];
  if (url.includes('/rest/v1/locations')) return [{ id: 'location-1', name: 'Kabulonga', province: 'Lusaka' }];
  if (url.includes('/rest/v1/amenities')) return [{ id: 'amenity-1', name: 'Swimming pool' }, { id: 'amenity-2', name: 'Backup power' }];
  if (url.includes('/rest/v1/branches')) return [{ id: 'branch-1', name: 'Lusaka', city: 'Lusaka', province: 'Lusaka', is_active: true }];
  if (url.includes('/rest/v1/agents')) return [{ id: agentId, profile_id: userId, name: 'Mwamba Chanda', title: 'Residential Property Consultant', email: 'agent@example.invalid', phone: '+260 000 000 000', is_published: true, branch: { name: 'Lusaka' }, profile: { is_active: true } }];
  if (url.includes('/rest/v1/properties')) return [property];
  if (url.includes('/rest/v1/enquiries')) return [{ id: 'enquiry-1', name: 'Synthetic Customer', email: 'customer@example.invalid', type: 'property', status: 'new', created_at: '2026-11-27T07:00:00.000Z' }];
  if (url.includes('/rest/v1/pages')) return [{ id: 'page-1', title: 'Buying guide', slug: 'buying-guide', is_published: true, updated_at: '2026-11-27T07:00:00.000Z' }];
  if (url.includes('/rest/v1/articles')) return [{ id: 'article-1', title: 'Market update', slug: 'market-update', status: 'published', updated_at: '2026-11-27T07:00:00.000Z' }];
  if (url.includes('/rest/v1/property_images')) return [];
  return [];
}

async function installBackend(page: Page, role: 'admin' | 'agent' | 'editor') {
  await page.addInitScript(({ id, email }) => {
    localStorage.setItem('sb-hilltop-test-auth-token', JSON.stringify({
      access_token: 'synthetic-access-token',
      refresh_token: 'synthetic-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      expires_in: 3600,
      token_type: 'bearer',
      user: { id, email },
    }));
  }, { id: userId, email: `${role}@example.invalid` });
  await page.route('https://hilltop-test.invalid/**', async route => {
    const request = route.request();
    const url = request.url();
    if (url.includes('/auth/v1/user')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: userId, email: `${role}@example.invalid` }) });
      return;
    }
    if (url.includes('/rest/v1/profiles')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: userId, full_name: `${role[0].toUpperCase()}${role.slice(1)} User`, phone: null, role, is_active: true }) });
      return;
    }
    if (request.method() === 'HEAD') {
      await route.fulfill({ status: 200, headers: { 'content-range': '0-3/4' }, body: '' });
      return;
    }
    const rows = rowsFor(url);
    const wantsSingle = request.headers().accept?.includes('application/vnd.pgrst.object+json');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wantsSingle ? (rows[0] ?? {}) : rows) });
  });
}


const liveProperty = {
  ...property, status: 'published', review_status: 'published', is_available: true,
  is_featured: false, show_on_homepage: true, published_at: '2026-11-27T09:00:00Z',
  property_type_id: 'type-1', location_id: 'location-1', agent_id: agentId,
  summary: 'A published listing', description: 'A comfortable home with a private garden and spacious rooms.',
};
const imagePath = `${property.id}/existing-photo.jpg`;

for (const scenario of ['success', 'upload failure', 'stale version', 'malformed response', 'offline request', 'database rejection'] as const) {
  test(`published property edit: ${scenario} never falls back to draft writes`, async ({ page }) => {
    await installBackend(page, 'admin');
    let directWrites = 0;
    let rpcWrites = 0;
    let uploads = 0;
    let rpcBody: Record<string, unknown> | undefined;
    let previewAvailable = false;
    let signedReads = 0;
    await page.route('https://hilltop-test.invalid/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/rest/v1/properties' && request.method() !== 'HEAD') {
        if (request.method() !== 'GET') { directWrites++; return json({ message: 'Unexpected direct write' }, 403); }
        const single = request.headers().accept?.includes('application/vnd.pgrst.object+json');
        return json(single ? liveProperty : [liveProperty]);
      }
      if (url.pathname === '/rest/v1/property_images') return json([{ id: 'photo-1', storage_path: imagePath, alt_text: 'Original garden photograph', is_primary: true, position: 0 }]);
      if (url.pathname === '/rest/v1/property_amenities') return json([{ amenity_id: 'amenity-1' }]);
      if (url.pathname === '/rest/v1/rpc/admin_update_published_property') {
        rpcWrites++;
        rpcBody = request.postDataJSON();
        if (scenario === 'offline request') return route.abort('internetdisconnected');
        if (scenario === 'database rejection') return json({ code: '23514', message: 'private diagnostic' }, 400);
        if (scenario === 'stale version') return json({ code: '40001', message: 'version conflict' }, 409);
        if (scenario === 'malformed response') return json({ id: property.id, status: 'draft' });
        return json({ id: property.id, status: 'published', review_status: 'published', is_available: true,
          is_featured: false, show_on_homepage: true, published_at: liveProperty.published_at, updated_at: '2026-11-29T14:00:00Z' });
      }
      if (url.pathname.startsWith('/rest/v1/rpc/') && request.method() === 'POST') {
        directWrites++; return json({ message: 'Unexpected legacy RPC' }, 403);
      }
      if (scenario === 'offline request' && url.pathname.startsWith('/storage/v1/object/sign/property-media/')) {
        if (request.method() === 'POST') {
          signedReads++;
          return previewAvailable
            ? json({ signedURL: `/object/sign/property-media/${imagePath}?token=synthetic-preview` })
            : json({ statusCode: '403', error: 'Forbidden', message: 'Synthetic preview failure' }, 403);
        }
        if (request.method() === 'GET') {
          return route.fulfill({ status: 200, contentType: 'image/gif',
            body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') });
        }
      }
      if (url.pathname.startsWith('/storage/v1/object/property-media/') && request.method() === 'POST') {
        uploads++; return json({ statusCode: '403', error: 'Forbidden', message: 'Synthetic upload failure' }, 403);
      }
      await route.fallback();
    });
    await page.goto('/admin.html');
    await page.locator('[data-view="properties"]').click();
    await expect(page.locator('#admin-agent option').filter({ hasText: 'Mwamba Chanda' })).toHaveCount(1);
    await expect(page.locator('#admin-property-type option').filter({ hasText: 'House' })).toHaveCount(1);
    await expect(page.locator('#admin-location option').filter({ hasText: 'Kabulonga' })).toHaveCount(1);
    await expect(page.locator('#admin-amenities input')).toHaveCount(2);
    await page.locator(`[data-edit-property="${property.id}"]`).click();
    const form = page.locator('#property-form');
    await expect(form.getByRole('button', { name: 'Update published property' })).toBeVisible();
    await expect(form.locator('input[name="reference"]')).not.toBeEditable();
    await expect(form.locator('input[name="slug"]')).not.toBeEditable();
    await expect(form.getByRole('button', { name: 'Save draft' })).toBeHidden();
    await form.locator('input[name="title"]').fill('Updated Kabulonga residence');
    if (scenario === 'upload failure') {
      await form.locator('input[name="images"]').setInputFiles({ name: 'new.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('synthetic photo') });
    }
    await form.getByRole('button', { name: 'Update published property' }).click();
    const feedback = page.locator('#admin-feedback');
    if (scenario === 'success') {
      await expect(feedback).toContainText('Published property updated successfully.');
      await expect(form).toBeHidden();
    } else {
      const expected = scenario === 'upload failure' ? 'Photograph upload was not confirmed' : scenario === 'stale version' ? 'The property has changed' : scenario === 'database rejection' ? 'The database rejected the published update' : 'Published update could not be confirmed';
      await expect(feedback).toContainText(expected);
      await expect(feedback).toHaveAttribute('data-kind', 'error');
      await expect(form.locator('#admin-property-save-error')).toContainText(expected);
      await expect(form.locator('#admin-upload-progress')).toHaveText('');
      await expect(form).not.toHaveAttribute('aria-busy', 'true');
      await expect(form).not.toHaveAttribute('inert', '');
      await expect(form.locator('input[name="title"]')).toHaveValue('Updated Kabulonga residence');
      await expect(form).toBeVisible();
      await expect(form.getByRole('button', { name: 'Update published property' })).toBeEnabled();
      await expect(page.locator('#admin-image-previews figure')).toHaveCount(scenario === 'upload failure' ? 2 : 1);
    }
    if (scenario === 'offline request') {
      await expect(form.locator('.admin-preview-unavailable')).toBeVisible();
      const previousReads = signedReads;
      previewAvailable = true;
      await form.getByRole('button', { name: 'Refresh photograph previews' }).click();
      await expect(form.locator('#admin-preview-status')).toContainText('Photograph preview links refreshed');
      await expect(form.locator('.admin-preview-unavailable')).toBeHidden();
      await expect.poll(() => form.locator('#admin-image-previews img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      expect(signedReads).toBeGreaterThan(previousReads);
      await expect(form.locator('input[name="title"]')).toHaveValue('Updated Kabulonga residence');
      await expect(form.locator('#admin-property-save-error')).toContainText('Published update could not be confirmed');
    }
    expect(directWrites).toBe(0);
    expect(uploads).toBe(scenario === 'upload failure' ? 1 : 0);
    expect(rpcWrites).toBe(scenario === 'upload failure' ? 0 : 1);
    if (scenario !== 'upload failure') {
      expect(rpcBody).toMatchObject({ p_property_id: property.id, p_expected_updated_at: liveProperty.updated_at,
        p_changes: { title: 'Updated Kabulonga residence', reference: liveProperty.reference, slug: liveProperty.slug },
        p_amenities: ['amenity-1'], p_images: [{ path: imagePath, alt: 'Original garden photograph', primary: true }] });
      expect(rpcBody?.p_changes).not.toHaveProperty('status');
      expect(rpcBody?.p_changes).not.toHaveProperty('is_available');
    }
  });
}
