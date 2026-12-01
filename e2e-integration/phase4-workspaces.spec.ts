import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const screenshotRoot = join(process.cwd(), 'docs', 'screenshots', 'phase4');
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
  if (url.includes('/rest/v1/agents')) return [{ id: agentId, profile_id: userId, branch_id: 'branch-1', name: 'Mwamba Chanda', title: 'Residential Property Consultant', email: 'agent@example.invalid', phone: '+260 000 000 000', is_published: true, branch: { name: 'Lusaka' }, profile: { is_active: true } }];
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

async function shot(page: Page, project: string, name: string) {
  const directory = join(screenshotRoot, project);
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true, animations: 'disabled' });
}

test('captures the redesigned public, sign-out, and rotating hero experiences', async ({ page }, testInfo) => {
  await installBackend(page, 'admin');
  await page.goto('/about.html');
  await expect(page.getByRole('heading', { name: 'Your comfort is our priority.' })).toBeVisible();
  await shot(page, testInfo.project.name, 'about');

  await page.goto('/sign-out.html');
  await expect(page.getByRole('heading', { name: 'Sign out?' })).toBeVisible();
  await shot(page, testInfo.project.name, 'sign-out-confirmation');

  await page.goto('/');
  const activeSlide = page.locator('.hero-slide.is-active');
  await expect(activeSlide).toHaveCount(1);
  const initialIndex = await activeSlide.getAttribute('data-slide');
  await page.waitForTimeout(6500);
  await expect(page.locator('.hero-slide.is-active')).not.toHaveAttribute('data-slide', initialIndex ?? '0');
  await shot(page, testInfo.project.name, 'homepage-rotating-hero');
});

test('captures administrator dashboard, upload, agents, and approval queue', async ({ page }, testInfo) => {
  await installBackend(page, 'admin');
  await page.goto('/admin.html');
  await expect(page.getByRole('heading', { name: 'Operational overview.' })).toBeVisible();
  await expect(page.locator('#dashboard-stats')).toContainText('Published & available');
  await shot(page, testInfo.project.name, 'admin-dashboard');

  await page.locator('[data-view="properties"]').click();
  await page.getByRole('button', { name: 'Add property' }).click();
  await expect(page.locator('#property-form')).toBeVisible();
  await shot(page, testInfo.project.name, 'admin-property-upload');

  await page.locator('[data-view="agents"]').click();
  await expect(page.getByRole('heading', { name: 'Agent management' })).toBeVisible();
  await expect(page.locator('#agent-list')).toContainText('Mwamba Chanda');
  await shot(page, testInfo.project.name, 'admin-agent-management');

  await page.locator('[data-view="approvals"]').click();
  await expect(page.getByRole('heading', { name: 'Property approval queue' })).toBeVisible();
  await expect(page.locator('#approval-list')).toContainText('HTP-2404');
  await shot(page, testInfo.project.name, 'admin-approval-queue');
});

test('authorized administrator opens a stable property form with independent populated lookups and multiple photo batches', async ({ page }) => {
  await installBackend(page, 'admin');
  let denyLocations = true;
  await page.route('https://hilltop-test.invalid/**', async route => {
    const url = route.request().url();
    if (url.includes('/locations?')) {
      await route.fulfill({
        status: denyLocations ? 403 : 200,
        contentType: 'application/json',
        body: JSON.stringify(denyLocations ? { code: '42501', message: 'denied' } : [
          { id: 'location-1', name: 'Kabulonga', province: 'Lusaka', parent_id: null },
        ]),
      });
      return;
    }
    await route.fallback();
  });
  await page.goto('/admin.html');
  await page.locator('[data-view="properties"]').click();
  const form = page.locator('#property-form');
  const currentUrl = page.url();
  const addProperty = page.getByRole('button', { name: /Add property/ });
  await addProperty.click();
  await expect(form).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create a new property' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Post property' })).toBeVisible();
  await expect(form.locator('input[name="show_on_homepage"]')).toBeChecked();
  await expect(form.locator('input[name="is_featured"]')).not.toBeChecked();
  await form.locator('input[name="is_featured"]').check();
  await expect(page.locator('#homepage-placement-summary')).toContainText('main collection and Featured Properties');
  await expect(page.locator('#admin-property-type')).toContainText('House');
  await expect(page.locator('#admin-agent')).toContainText('Mwamba Chanda');
  await expect(page.locator('#admin-location-state')).toContainText('Could not load locations');
  denyLocations = false;
  await page.getByRole('button', { name: 'Retry locations' }).click();
  await expect(page.locator('#admin-location')).toContainText('Kabulonga');

  await form.locator('input[name="title"]').fill('New Kabulonga property');
  await addProperty.click();
  await expect(form.locator('input[name="title"]')).toHaveValue('New Kabulonga property');
  await expect(page).toHaveURL(currentUrl);
  await expect(page.locator('#new-property')).toHaveAttribute('aria-expanded', 'true');

  const photos = page.locator('input[name="images"]');
  await photos.setInputFiles([
    { name: 'front.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('front image') },
    { name: 'living-room.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('living image') },
  ]);
  await photos.setInputFiles([
    { name: 'garden.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('garden image') },
  ]);
  await expect(page.locator('#admin-image-previews figure')).toHaveCount(3);
  await expect(form.locator('input[name="title"]')).toHaveValue('New Kabulonga property');
});

test('cancel confirms before discarding property form changes and unauthenticated visitors cannot access it', async ({ page }) => {
  await page.goto('/admin.html');
  await expect(page.locator('#protected-workspace')).toBeHidden();
  await expect(page.locator('#new-property')).toBeHidden();

  await installBackend(page, 'admin');
  await page.goto('/admin.html');
  await page.locator('[data-view="properties"]').click();
  const form = page.locator('#property-form');
  await page.getByRole('button', { name: /Add property/ }).click();
  await form.locator('input[name="title"]').fill('Unsaved Kabulonga listing');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#property-form')).toBeVisible();
  await expect(form.locator('input[name="title"]')).toHaveValue('Unsaved Kabulonga listing');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#property-form')).toBeHidden();
  await expect(page.locator('#new-property')).toHaveAttribute('aria-expanded', 'false');
});

test('a failed property write keeps the pending draft ID and selected photographs', async ({ page }) => {
  await installBackend(page, 'admin');
  await page.route('https://hilltop-test.invalid/**', async route => {
    const request = route.request();
    const url = request.url();
    if (url.includes('/rest/v1/properties') && request.method() === 'GET' && url.includes('id=eq.')) {
      await route.fulfill({ contentType: 'application/json', body: '[]' });
      return;
    }
    if (url.includes('/rest/v1/properties') && request.method() === 'POST') {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'denied' }) });
      return;
    }
    await route.fallback();
  });
  await page.goto('/admin.html');
  await page.locator('[data-view="properties"]').click();
  await page.getByRole('button', { name: /Add property/ }).click();
  const form = page.locator('#property-form');
  await form.locator('input[name="reference"]').fill('HTP-NEW-01');
  await form.locator('input[name="title"]').fill('Kabulonga family home');
  await form.locator('input[name="slug"]').fill('kabulonga-family-home-new');
  await form.locator('select[name="property_type_id"]').selectOption('type-1');
  await form.locator('select[name="location_id"]').selectOption('location-1');
  await form.locator('textarea[name="description"]').fill('A comfortable family property with spacious rooms and a private garden.');
  await form.locator('input[name="images"]').setInputFiles([
    { name: 'home.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('synthetic image') },
  ]);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.locator('#admin-feedback')).toContainText('Draft creation was not confirmed');
  await expect(form.locator('input[name="id"]')).toHaveValue(/^[0-9a-f-]{36}$/);
  await expect(page.locator('#admin-image-previews figure')).toHaveCount(1);
  await expect(form.locator('input[name="title"]')).toHaveValue('Kabulonga family home');
  await expect(page.locator('#admin-feedback')).not.toContainText('Draft saved');
});

test('captures the scoped agent workspace and property uploader', async ({ page }, testInfo) => {
  await installBackend(page, 'agent');
  await page.goto('/agent.html');
  await expect(page.getByRole('heading', { name: 'Your property desk.' })).toBeVisible();
  await shot(page, testInfo.project.name, 'agent-dashboard');
  await page.locator('[data-workspace-view="property-form"]').click();
  await expect(page.getByRole('heading', { name: 'Add property' })).toBeVisible();
  await shot(page, testInfo.project.name, 'agent-property-upload');
});

test('captures the scoped editor dashboard', async ({ page }, testInfo) => {
  await installBackend(page, 'editor');
  await page.goto('/editor.html');
  await expect(page.getByRole('heading', { name: 'Content and listing quality.' })).toBeVisible();
  await expect(page.locator('#workspace-stats')).toContainText('Awaiting review');
  await shot(page, testInfo.project.name, 'editor-dashboard');
});

// Appointment-specific synthetic evidence; no hosted data is touched.
const appointmentId = 'a1234567-0000-4000-8000-000000000001';
const appointmentFixture = {
  id: appointmentId, name: 'Synthetic Viewing Customer', email: 'viewing@example.invalid',
  phone: null, mode: 'physical', preferred_start: '2030-12-20T08:00:00Z',
  proposed_start: '2030-12-21T12:00:00Z', status: 'proposed', assigned_to: userId,
  updated_at: '2026-11-29T10:00:00Z', property: { reference: 'HTP-2404', title: 'Synthetic property' },
};

async function installViewingBackend(page: Page, failFirstList = false, wrongTime = false) {
  await installBackend(page, 'admin');
  let fail = failFirstList;
  let writes = 0;
  let metricFilter = '';
  let appointment = { ...appointmentFixture };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://hilltop-test.invalid/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/viewing_appointments')) {
      if (request.method() === 'HEAD') {
        metricFilter = url.searchParams.get('or') ?? '';
        await route.fulfill({ status: 200, headers: { 'content-range': '0-0/1' }, body: '' });
      } else if (fail) {
        // Keep the simulated failure active until recovery is requested.
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'synthetic private diagnostic' }) });
      } else {
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify([appointment]) });
      }
    } else if (url.pathname.endsWith('/profiles') && url.searchParams.has('role')) {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: userId, full_name: 'Admin User', role: 'admin' }]) });
    } else if (url.pathname.endsWith('/rpc/admin_update_viewing_appointment')) {
      writes++;
      const body = request.postDataJSON();
      await gate;
      const response = { ...appointment, status: body.p_status, assigned_to: body.p_assigned_to,
        proposed_start: wrongTime ? '2030-12-21T13:00:00Z' : body.p_proposed_start };
      if (!wrongTime) appointment = response;
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(response) });
    } else await route.fallback();
  });
  return { writes: () => writes, metricFilter: () => metricFilter, release, allowList: () => { fail = false; } };
}

test('admin viewing count uses effective time and failed list can be retried', async ({ page }) => {
  const backend = await installViewingBackend(page, true);
  await page.goto('/admin.html');
  await expect(page.getByRole('heading', { name: 'Operational overview.' })).toBeVisible();
  await expect.poll(backend.metricFilter).toMatch(/proposed_start\.gte\..*and\(proposed_start\.is\.null,preferred_start\.gte\./);
  await page.getByRole('button', { name: 'Viewings', exact: true }).click();
  await expect(page.getByText('This section could not be refreshed.', { exact: false })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('synthetic private diagnostic');
  backend.allowList();
  await page.getByRole('button', { name: 'Retry section' }).click();
  await expect(page.locator('#appointment-admin-list')).toContainText('A1234567');
  await expect(page.locator('[data-panel-load-error]')).toHaveCount(0);
});

for (const wrongTime of [false, true]) {
  test(`admin appointment save ${wrongTime ? 'rejects a mismatched persisted time' : 'blocks duplicate saves and confirms persistence'}`, async ({ page }) => {
    const backend = await installViewingBackend(page, false, wrongTime);
    await page.goto('/admin.html');
    await page.getByRole('button', { name: 'Viewings', exact: true }).click();
    const save = page.locator(`[data-save-appointment="${appointmentId}"]`);
    await expect(save).toBeVisible();
    await page.locator(`[data-appointment-status="${appointmentId}"]`).selectOption('confirmed');
    try {
      await save.evaluate(button => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      await expect.poll(backend.writes).toBe(1);
      await expect(save).toBeDisabled();
      await expect(page.locator(`[data-proposed="${appointmentId}"]`)).toBeDisabled();
    } finally { backend.release(); }
    await expect(page.locator('#admin-feedback')).toContainText(wrongTime ? 'Appointment update could not be verified.' : 'Viewing appointment saved successfully.');
    await expect(page.locator('#admin-feedback')).toHaveAttribute('data-kind', wrongTime ? 'error' : 'success');
    await expect(save).toBeEnabled();
    expect(backend.writes()).toBe(1);
  });
}

test('admin CRM uses migration 029 RPCs and preserves drafts on an unconfirmed note', async ({ page }) => {
  await installBackend(page, 'admin');
  const enquiryId = '70000000-0000-4000-8000-000000000001';
  let enquiry = { id: enquiryId, name: 'CRM Customer', email: 'crm@example.invalid', phone: '260000000000', type: 'property', status: 'new', created_at: '2026-11-27T07:00:00Z', updated_at: '2026-11-27T07:00:00Z', assigned_to: null as string | null, branch_id: null as string | null, property: { reference: 'HTP-2404', title: 'Kabulonga residence' }, message: 'Please call me.' };
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  let directWrites = 0;
  let noteAttempts = 0;
  let follow: { id: string; enquiry_id: string; staff_id: string; due_at: string; completed_at: string | null; outcome: string | null } | undefined;
  await page.route('https://hilltop-test.invalid/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const resource = url.pathname.split('/').at(-1) ?? '';
    const reply = (data: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    if (['enquiries','enquiry_notes','follow_ups'].includes(resource) && !['HEAD','GET'].includes(request.method())) { directWrites++; await route.fulfill({status:403,body:'{}'}); return; }
    if (resource === 'enquiries' && request.method() === 'GET') {
      await reply(request.headers().accept?.includes('application/vnd.pgrst.object+json') ? enquiry : [enquiry]);
    } else if (resource === 'profiles' && url.searchParams.has('role')) {
      await reply([{id:userId,full_name:'Admin User',role:'admin',is_active:true}]);
    } else if (['enquiry_notes','follow_ups'].includes(resource) && request.method() === 'GET') {
      await reply([]);
    } else if (url.pathname.includes('/rpc/admin_') && ['admin_update_enquiry','admin_add_enquiry_note','admin_add_enquiry_follow_up','admin_complete_enquiry_follow_up'].includes(resource)) {
      const body = request.postDataJSON(); calls.push({name:resource,body});
      if (resource === 'admin_update_enquiry') {
        enquiry = {...enquiry,...body.p_changes,updated_at:'2026-11-27T08:00:00Z'}; await reply(enquiry);
      } else if (resource === 'admin_add_enquiry_note') {
        noteAttempts++;
        await reply(noteAttempts === 1 ? {id:'wrong'} : {id:body.p_request_id,enquiry_id:enquiryId,author_id:userId,body:body.p_body,is_internal:true,created_at:enquiry.updated_at});
      } else if (resource === 'admin_add_enquiry_follow_up') {
        follow = {id:body.p_request_id,enquiry_id:enquiryId,staff_id:userId,due_at:body.p_due_at,completed_at:null,outcome:null}; await reply(follow);
      } else {
        await reply({...follow,completed_at:'2030-12-21T10:00:00Z',outcome:body.p_outcome});
      }
    } else await route.fallback();
  });
  await page.goto('/admin.html');
  await page.locator('[data-view="enquiries"]').click();
  await expect(page.locator('#enquiry-admin-list')).toContainText('CRM Customer');
  await page.getByLabel('Search enquiries').fill('missing');
  await expect(page.locator('#enquiry-admin-list')).toContainText('No enquiries');
  await page.getByLabel('Search enquiries').fill('Kabulonga');
  await page.locator('#enquiry-admin-list').getByRole('button',{name:'View',exact:true}).click();
  const detail = page.locator('#enquiry-detail');
  await expect(detail.getByRole('heading',{name:'CRM Customer'})).toBeVisible();
  await detail.getByLabel('Status',{exact:true}).selectOption('contacted');
  await detail.getByLabel('Assigned staff').selectOption(userId);
  await detail.getByRole('button',{name:'Save enquiry'}).click();
  await expect(page.locator('#crm-feedback')).toHaveText('Enquiry saved.');
  expect(calls[0].body).toMatchObject({p_enquiry_id:enquiryId,p_expected_updated_at:'2026-11-27T07:00:00Z',p_changes:{status:'contacted',assigned_to:userId}});
  const note = detail.getByLabel('New internal note');
  await note.fill('Customer called');
  await detail.getByRole('button',{name:'Add note'}).click();
  await expect(page.locator('#crm-feedback')).toContainText('could not be confirmed');
  await expect(note).toHaveValue('Customer called');
  await detail.getByRole('button',{name:'Add note'}).click();
  await expect(page.locator('#crm-feedback')).toHaveText('Internal note saved.');
  expect(calls[1].body).toEqual(calls[2].body);
  await expect(note).toHaveValue('');
  await detail.getByLabel('Due date and time (CAT)').fill('2099-12-21T12:00');
  await detail.getByRole('button',{name:'Schedule follow-up'}).click();
  await expect(page.locator('#crm-feedback')).toHaveText('Follow-up scheduled.');
  expect(calls[3].body.p_due_at).toBe('2099-12-21T10:00:00.000Z');
  await detail.getByLabel('Outcome').fill('Spoke to customer');
  await detail.getByRole('button',{name:'Complete follow-up'}).click();
  await expect(page.locator('#crm-feedback')).toHaveText('Follow-up completed.');
  await expect(detail.locator('#crm-follows')).toContainText('Spoke to customer');
  expect(directWrites).toBe(0);
});


test('admin agent directory filters access and preserves an unconfirmed invitation draft', async ({page})=>{
  await installBackend(page,'admin');
  let invitations=0;
  await page.route('https://hilltop-test.invalid/functions/v1/invite-agent',async route=>{
    invitations++;
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({agentId})});
  });
  await page.goto('/admin.html');
  await page.locator('[data-view="agents"]').click();
  await expect(page.locator('#agent-list')).toContainText('Mwamba Chanda');
  await page.locator('#agent-search').fill('no such agent');
  await expect(page.locator('#agent-count')).toHaveText('0 of 1 agents loaded');
  await page.locator('#agent-search').fill('Lusaka');
  await expect(page.locator('#agent-list')).toContainText('Mwamba Chanda');
  await page.locator('#agent-access-filter').selectOption('inactive');
  await expect(page.locator('#agent-count')).toHaveText('0 of 1 agents loaded');
  await page.locator('#agent-access-filter').selectOption('all');
  const form=page.locator('#agent-invite-form');
  await form.locator('[name="full_name"]').fill('Synthetic Agent');
  await form.locator('[name="email"]').fill('synthetic@example.invalid');
  await form.getByRole('button',{name:'Send secure invitation'}).click();
  await expect(page.locator('#admin-feedback')).toContainText('Invitation creation could not be confirmed');
  await expect(form.locator('[name="full_name"]')).toHaveValue('Synthetic Agent');
  expect(invitations).toBe(1);
});

test('staff combined workspace filters agent portfolio and exposes scoped read-only follow-ups',async({page})=>{
  await installBackend(page,'agent');
  await page.goto('/agent.html');
  await expect(page.getByRole('heading',{name:'Your property desk.'})).toBeVisible();
  await page.locator('[data-workspace-view="properties"]').click();
  await expect(page.locator('#workspace-properties')).toContainText(property.title);
  await page.locator('#workspace-property-search').fill('not-a-matching-property');
  await expect(page.locator('#workspace-property-count')).toHaveText('0 of 1 loaded properties');
  await page.locator('#workspace-property-search').fill('Kabulonga');
  await expect(page.locator('#workspace-properties')).toContainText(property.title);
  await page.locator('#workspace-property-status').selectOption('draft');
  await expect(page.locator('#workspace-property-count')).toHaveText('0 of 1 loaded properties');
  await page.locator('[data-workspace-view="follow-ups"]').click();
  await expect(page.getByRole('heading',{name:'Assigned follow-ups'})).toBeVisible();
  await expect(page.locator('#workspace-follow-ups')).toContainText('Nothing to show yet.');
});

test('staff combined workspace editor keeps published content read only',async({page})=>{
  await installBackend(page,'editor');
  await page.goto('/editor.html');
  await expect(page.getByRole('heading',{name:'Content and listing quality.'})).toBeVisible();
  await page.locator('[data-workspace-view="content"]').click();
  await expect(page.locator('#workspace-content')).toContainText('Buying guide');
  await expect(page.locator('#workspace-content').getByRole('button',{name:'Edit draft'})).toHaveCount(0);
  await page.locator('[data-workspace-view="editor-profile"]').click();
  await expect(page.locator('#workspace-editor-profile input[name="full_name"]')).toHaveValue('Editor User');
});


test('staff completion agent performance validates period and reports real denominator',async({page})=>{
  await installBackend(page,'agent');
  await page.route('**/rest/v1/rpc/agent_performance_report',async route=>{
    const args=route.request().postDataJSON();
    await route.fulfill({json:{days:args.p_days,portfolio:4,published:2,enquiries:10,qualified:3,closed:2,spam:1,viewings:5,completed_viewings:2,follow_ups:6,completed_follow_ups:3}});
  });
  await page.goto('/agent.html');
  await page.locator('[data-workspace-view="performance"]').click();
  await expect(page.locator('#workspace-performance')).toContainText('33.3%');
  await page.locator('#workspace-report-days').selectOption('90');
  await expect(page.locator('#workspace-performance')).toContainText('40.0%');
});

test('staff completion editor creates unpublished article with SEO',async({page})=>{
  await installBackend(page,'editor');
  let called=false;
  await page.route('**/rest/v1/rpc/editor_create_content_draft',async route=>{
    const args=route.request().postDataJSON();called=true;
    expect(args.p_kind).toBe('articles');expect(args.p_meta_title).toBe('SEO example');
    await route.fulfill({json:{id:args.p_id,slug:args.p_slug,title:args.p_title,body:args.p_body,excerpt:args.p_excerpt,meta_title:args.p_meta_title,meta_description:args.p_meta_description||null,is_published:false}});
  });
  await page.goto('/editor.html');
  await page.locator('[data-workspace-view="content"]').click();
  await page.getByRole('button',{name:'New article draft'}).click();
  const dialog=page.locator('[data-draft-dialog]');
  await dialog.getByLabel('URL slug').fill('test-guide');
  await dialog.getByLabel('Title',{exact:true}).fill('Test guide');
  await dialog.getByLabel('Body').fill('Synthetic article');
  await dialog.getByLabel('SEO title').fill('SEO example');
  await dialog.getByRole('button',{name:'Save draft'}).click();
  await expect(page.locator('#workspace-feedback')).toContainText('Content draft saved.');
  expect(called).toBe(true);
});


test('launch safety agent directory remains available when branches are denied', async ({page})=>{
  await installBackend(page,'admin');
  await page.route('**/rest/v1/branches?*',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'42501',message:'denied'})}));
  await page.goto('/admin.html');
  await page.locator('[data-view="agents"]').click();
  await expect(page.locator('#agent-list')).toContainText('Mwamba Chanda');
  await expect(page.locator('#agent-list')).toContainText('Branch name unavailable');
  await expect(page.locator('#agent-branch-notice')).toContainText('Branch lookup unavailable');
  await expect(page.locator('#agent-list').getByRole('button',{name:'Edit',exact:true})).toBeEnabled();
});

test('launch safety CRM preserves the existing branch when lookup is denied',async({page})=>{
  await installBackend(page,'admin');
  const id='70000000-0000-4000-8000-000000000001';
  const branch='80000000-0000-4000-8000-000000000001';
  const enquiry={id,name:'CRM Customer',email:'crm@example.invalid',phone:null,type:'general',status:'new',created_at:'2026-11-27T07:00:00Z',updated_at:'2026-11-27T07:00:00Z',assigned_to:null,branch_id:branch,property:null,message:'Please call me.'};
  const calls:unknown[]=[];
  await page.route('**/rest/v1/branches?*',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'42501',message:'denied'})}));
  await page.route('**/rest/v1/enquiries?*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify(route.request().headers().accept?.includes('application/vnd.pgrst.object+json')?enquiry:[enquiry])}));
  await page.route('**/rest/v1/profiles?*',async route=>{
    if(new URL(route.request().url()).searchParams.has('role')) await route.fulfill({contentType:'application/json',body:JSON.stringify([{id:userId,full_name:'Admin User',role:'admin',is_active:true}])});
    else await route.fallback();
  });
  await page.route('**/rest/v1/rpc/admin_update_enquiry',async route=>{
    const request=route.request().postDataJSON();calls.push(request.p_changes);
    await route.fulfill({contentType:'application/json',body:JSON.stringify({...enquiry,...request.p_changes,updated_at:'2026-11-27T08:00:00Z'})});
  });
  await page.goto('/admin.html');
  await page.locator('[data-view="enquiries"]').click();
  await page.locator('#enquiry-admin-list').getByRole('button',{name:'View',exact:true}).click();
  const detail=page.locator('#enquiry-detail');
  await expect(detail.getByLabel('Branch',{exact:true})).toBeDisabled();
  await expect(detail).toContainText('Existing branch assignment will be preserved');
  await detail.getByLabel('Status',{exact:true}).selectOption('contacted');
  await detail.getByRole('button',{name:'Save enquiry'}).click();
  await expect(page.locator('#crm-feedback')).toHaveText('Enquiry saved.');
  expect(calls).toEqual([{status:'contacted'}]);
});
