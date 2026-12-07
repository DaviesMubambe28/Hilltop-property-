import { staffPreview, staffDeferredMessage } from './launch-scope';
import { invitationEvidence, matchesSavedFields } from './staff-workspace-tools';
import { requireSupabase } from './supabase';
import { createAdminCrm } from './admin-crm';
import { filterAgents, isInvitationReceipt, matchesAgentDetails, type AgentDirectoryRow } from './services/agent-management';
import { safeText } from './validation';
import { safeStorageName, validateVerificationFile } from './verification';
import { canTransitionListing, validatePropertyDraft, type ListingReviewStatus } from './property-workflow';
import { finalizeDraft, uploadDraftPhotos, recoverDraft, publishProperty, updatePublishedProperty, validatePhotoSelection, type ManagedDraftImage } from './services/property-management';
import { dashboardMetric, upcomingViewingTimeFilter, sameViewingTime } from './dashboard-metrics';
import { requirePersisted } from './services/mutation-result';
import { resolvePropertyImage } from './services/property-media';
import { lusakaDatetimeLocal, lusakaLocalToIso } from './lead-submission';
import { validateListingCompleteness } from './property-completeness';
import { loadWorkspacePanels } from './workspace-panels';
import type { VerifiedAccountSession } from './services/auth';
import { createLookupTask, renderAmenityChoices, renderLookupSelect, retainLookupValue, clearLookupValidity } from './form-lookups';
import { reportDataFailure } from './data-errors';
import { hasValidPrimaryPhoto, type PropertyPhotoRecord } from './property-completeness';

const client = requireSupabase();
const feedback = document.querySelector<HTMLElement>('#admin-feedback');
let staffId = '';
let savingProperty = false;
let workspaceSessionIsCurrent = () => false;
let appointmentSavePending = false;
let appointmentListLoading = false;
let propertyTypeLookup: ReturnType<typeof createLookupTask<{ id: string; name: string; slug: string }>> | null = null;
let locationLookup: ReturnType<typeof createLookupTask<{ id: string; name: string; province: string | null; parent_id: string | null }>> | null = null;
let agentLookup: ReturnType<typeof createLookupTask<{ id: string; name: string; profile: { is_active: boolean } }>> | null = null;
let amenityLookup: ReturnType<typeof createLookupTask<{ id: string; name: string }>> | null = null;
let adminAmenities: Array<{ id: string; name: string }> = [];
let adminAmenityIds: string[] = [];
type AdminImage = ManagedDraftImage;
let adminImages: AdminImage[] = [];
let propertyEditorBaseline = '';
let publishedEdit: { id: string; version: string; reference: string; slug: string } | null = null;
let editorRequest = 0;
type AdminPropertyRow = {
  id: string;
  reference: string;
  title: string;
  slug: string;
  listing_type: string;
  status: string;
  review_status: string;
  price: number | null;
  currency: string;
  is_available: boolean;
  is_featured: boolean;
  show_on_homepage: boolean;
  updated_at: string;
  location: { id: string; name: string; province: string | null } | null;
  property_type: { id: string; name: string } | null;
  agent: { id: string; name: string } | null;
  images: PropertyPhotoRecord[];
};
let adminPropertyRows: AdminPropertyRow[] = [];

function message(text: string, kind: 'success' | 'error' | 'info' = 'info') {
  if (!workspaceSessionIsCurrent() || !feedback) return;
  feedback.textContent = text;
  feedback.dataset.kind = kind;
}
function table(headers: string[], rows: string[]) { return rows.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<p class="portal-state">Nothing to show yet.</p>'; }

function propertyFormSnapshot(form: HTMLFormElement): string {
  const values = Array.from(new FormData(form).entries())
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .sort(([left], [right]) => left.localeCompare(right));
  const images = adminImages.map(image => ({
    id: image.id,
    path: image.storagePath ?? '',
    file: image.file ? `${image.file.name}:${image.file.size}:${image.file.lastModified}` : '',
    primary: image.isPrimary,
  }));
  return JSON.stringify({ values, images, amenities: [...adminAmenityIds].sort() });
}

function propertyFormIsDirty(form: HTMLFormElement): boolean {
  return propertyEditorBaseline !== '' && propertyFormSnapshot(form) !== propertyEditorBaseline;
}

function releaseLocalPropertyImages(): void {
  adminImages.forEach(image => {
    if (image.url.startsWith('blob:')) URL.revokeObjectURL(image.url);
  });
  adminImages = [];
  renderAdminImages();
}

function setPropertyEditorMode(mode: 'new' | 'edit'): void {
  const form = document.querySelector<HTMLFormElement>('#property-form');
  const title = document.querySelector<HTMLElement>('#property-form-title');
  const button = document.querySelector<HTMLButtonElement>('#new-property');
  if (title) title.textContent = mode === 'new' ? 'Create a new property' : 'Edit property';
  if (form) form.dataset.mode = mode;
  button?.setAttribute('aria-expanded', 'true');
}

function closePropertyEditor(): void {
  const form = document.querySelector<HTMLFormElement>('#property-form');
  if (!form) return;
  form.hidden = true;
  propertyEditorBaseline = '';
  document.querySelector('#new-property')?.setAttribute('aria-expanded', 'false');
}

function renderPanelFailure(targetId: string, panel: string, retry: () => Promise<void>) {
  const target = document.getElementById(targetId);
  if (!target || !workspaceSessionIsCurrent()) return;
  const state = document.createElement('div');
  state.className = 'portal-state';
  state.setAttribute('role', 'alert');
  const copy = document.createElement('p');
  copy.textContent = panel === 'agent-setup'
    ? 'Your agent account is not linked to an active agent record. Contact Hilltop support to complete setup.'
    : 'This section is temporarily unavailable. Other workspace sections remain accessible.';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button-dark';
  button.textContent = 'Retry';
  button.addEventListener('click', () => {
    if (!workspaceSessionIsCurrent() || button.disabled) return;
    button.disabled = true;
    void retry().catch(() => renderPanelFailure(targetId, panel, retry));
  });
  state.append(copy, button);
  target.replaceChildren(state);
}

async function loadDashboard() {
  const now = new Date().toISOString();
  const [published, drafts, approvals, featured, closed, agents, enquiries, viewings, followUps, verification, recent] = await Promise.all([
    client.from('properties').select('id', { count: 'exact', head: true }).eq('status','published').eq('is_available',true),
    client.from('properties').select('id', { count: 'exact', head: true }).eq('status','draft'),
    client.from('properties').select('id', { count: 'exact', head: true }).in('review_status', ['submitted','under_review']),
    client.from('properties').select('id', { count: 'exact', head: true }).eq('status','published').eq('is_available',true).eq('is_featured',true),
    client.from('properties').select('id', { count: 'exact', head: true }).in('status',['sold','rented','archived']),
    client.from('profiles').select('id', { count: 'exact', head: true }).eq('role','agent').eq('is_active',true),
    client.from('enquiries').select('id', { count: 'exact', head: true }).eq('status','new').is('assigned_to',null),
    client.from('viewing_appointments').select('id', { count: 'exact', head: true }).in('status',['confirmed','proposed']).or(upcomingViewingTimeFilter(now)),
    client.from('follow_ups').select('id', { count: 'exact', head: true }).is('completed_at',null),
    client.from('property_verification_requests').select('id', { count: 'exact', head: true }).in('status',['submitted','under_review']),
    client.from('enquiries').select('id,name,email,type,status,created_at').order('created_at', { ascending: false }).limit(8),
  ]);
  if (!workspaceSessionIsCurrent()) return;
  const metricResults: Array<[string, { status?: number; error: { code?: string | null } | null }]> = [
    ['admin dashboard published count', published], ['admin dashboard draft count', drafts],
    ['admin dashboard approval count', approvals], ['admin dashboard featured count', featured],
    ['admin dashboard closed count', closed], ['admin dashboard active-agent count', agents],
    ['admin dashboard enquiry count', enquiries], ['admin dashboard viewing count', viewings],
    ['admin dashboard follow-up count', followUps], ['admin dashboard verification count', verification],
  ];
  metricResults.forEach(([operation, result]) => { if (result.error) reportDataFailure(operation, result); });
  const stats = document.querySelector('#dashboard-stats');
  if (stats) stats.innerHTML = [
    ['Published & available', dashboardMetric(published)],
    ['Drafts', dashboardMetric(drafts)],
    ['Awaiting review', dashboardMetric(approvals)],
    ['Featured', dashboardMetric(featured)],
    ['Sold, rented or archived', dashboardMetric(closed)],
    ['Active agents', dashboardMetric(agents)],
    ['New unassigned enquiries', dashboardMetric(enquiries)],
    ['Upcoming viewings', dashboardMetric(viewings)],
    ['Open follow-ups', dashboardMetric(followUps)],
    ['Pending verification', dashboardMetric(verification)],
  ].map(([label, metric]) => {
    const value = typeof metric === 'object' && metric.state === 'available' ? String(metric.value) : 'Unavailable';
    return `<div class="stat"><b>${value}</b><span>${label}</span></div>`;
  }).join('');
  const target = document.querySelector('#recent-enquiries'); if (target) target.innerHTML = table(['Customer','Type','Status','Received'],(recent.data??[]).map((item)=>`<tr><td>${safeText(item.name)}<br><small>${safeText(item.email)}</small></td><td>${item.type}</td><td class="status-${item.status}">${item.status}</td><td>${new Date(item.created_at).toLocaleDateString()}</td></tr>`));
  if (recent.error) {
    reportDataFailure('admin recent enquiries', recent);
    throw new Error('Recent enquiries could not be loaded. Retry this dashboard section.');
  }
}

function setPropertyFilterOptions(
  name: string,
  placeholder: string,
  items: Array<{ value: string; label: string }>,
): void {
  const select = document.querySelector<HTMLSelectElement>(`#property-list-filters select[name="${name}"]`);
  if (!select) return;
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ''));
  items.forEach(item => select.add(new Option(item.label, item.value)));
  if (items.some(item => item.value === previous)) select.value = previous;
}

function renderPropertyRows(): void {
  const target = document.querySelector('#property-admin-list');
  const filters = document.querySelector<HTMLFormElement>('#property-list-filters');
  if (!target || !filters) return;
  const data = new FormData(filters);
  const query = String(data.get('query') ?? '').trim().toLowerCase();
  const locationId = String(data.get('location') ?? '');
  const listingType = String(data.get('listing_type') ?? '');
  const propertyTypeId = String(data.get('property_type') ?? '');
  const agentId = String(data.get('agent') ?? '');
  const status = String(data.get('status') ?? '');
  const rows = adminPropertyRows.filter(item =>
    (!query || `${item.reference} ${item.title}`.toLowerCase().includes(query)) &&
    (!locationId || item.location?.id === locationId) &&
    (!listingType || item.listing_type === listingType) &&
    (!propertyTypeId || item.property_type?.id === propertyTypeId) &&
    (!agentId || (agentId === 'unassigned' ? !item.agent : item.agent?.id === agentId)) &&
    (!status || (status === 'archived' ? item.status === status : item.review_status === status)),
  );
  target.innerHTML = table(['Reference','Property','Listing','Type','Location','Agent','Approval','Photo readiness','Price','Featured','Actions'], rows.map(item => {
    const location = item.location ? [item.location.name, item.location.province].filter(Boolean).join(', ') : 'Not set';
    const approval = item.review_status.replaceAll('_', ' ');
    const photoReady = hasValidPrimaryPhoto(item.images);
    return `<tr><td>${safeText(item.reference)}</td><td>${safeText(item.title)}</td><td>${safeText(item.listing_type)}</td><td>${safeText(item.property_type?.name ?? 'Unknown')}</td><td>${safeText(location)}</td><td>${safeText(item.agent?.name ?? 'Unassigned')}</td><td><span class="approval-status" data-status="${safeText(item.review_status)}">${safeText(approval)}</span></td><td><span class="photo-readiness" data-photo-readiness="${photoReady ? 'ready' : 'missing'}">${photoReady ? 'Primary photo configured' : 'Missing valid primary photo'}</span></td><td>${safeText(item.currency)} ${item.price ?? 'On enquiry'}</td><td>${item.is_featured ? 'Yes' : 'No'}</td><td class="property-row-actions"><button type="button" data-edit-property="${item.id}">Edit</button><button type="button" data-preview-property="${item.id}">Preview</button><button type="button" data-duplicate-property="${item.id}">Duplicate as draft</button><button type="button" data-feature-property="${item.id}" data-featured="${item.is_featured}">${item.is_featured ? 'Remove feature' : 'Feature'}</button><button type="button" data-archive-property="${item.id}">Archive</button></td></tr>`;
  }));
}

async function loadProperties() {
  const { data, error, status } = await client.from('properties')
    .select('id,reference,title,slug,listing_type,status,review_status,price,currency,is_available,is_featured,show_on_homepage,updated_at,location:locations(id,name,province),property_type:property_types(id,name),agent:agents(id,name),images:property_images(storage_path,is_primary)')
    .order('updated_at',{ascending:false}).limit(500);
  if(error) {
    reportDataFailure('admin property list', { error, status });
    throw new Error('Properties could not be loaded. Retry this section.');
  }
  adminPropertyRows = (data ?? []).map(item => ({
    ...item,
    location: Array.isArray(item.location) ? item.location[0] ?? null : item.location ?? null,
    property_type: Array.isArray(item.property_type) ? item.property_type[0] ?? null : item.property_type ?? null,
    agent: Array.isArray(item.agent) ? item.agent[0] ?? null : item.agent ?? null,
    images: Array.isArray(item.images) ? item.images : [],
  })) as AdminPropertyRow[];
  setPropertyFilterOptions('location', 'All locations', [...new Map(adminPropertyRows.filter(item => item.location)
    .map(item => [item.location!.id, { value: item.location!.id, label: [item.location!.name, item.location!.province].filter(Boolean).join(', ') }])).values()]);
  setPropertyFilterOptions('property_type', 'All property types', [...new Map(adminPropertyRows.filter(item => item.property_type)
    .map(item => [item.property_type!.id, { value: item.property_type!.id, label: item.property_type!.name }])).values()]);
  setPropertyFilterOptions('agent', 'All agents', [
    { value: 'unassigned', label: 'Unassigned' },
    ...[...new Map(adminPropertyRows.filter(item => item.agent)
      .map(item => [item.agent!.id, { value: item.agent!.id, label: item.agent!.name }])).values()],
  ]);
  renderPropertyRows();
}

function configurePropertyLookups(isCurrent: () => boolean) {
  const type = document.querySelector<HTMLSelectElement>('#admin-property-type');
  const location = document.querySelector<HTMLSelectElement>('#admin-location');
  const agent = document.querySelector<HTMLSelectElement>('#admin-agent');
  const amenities = document.querySelector<HTMLElement>('#admin-amenities');
  if (!type || !location || !agent || !amenities) throw new Error('Property lookup controls are missing.');
  if (!amenities.dataset.lookupListener) {
    amenities.addEventListener('change', () => {
      adminAmenityIds = Array.from(amenities.querySelectorAll<HTMLInputElement>('input[name="amenity"]:checked'))
        .map(input => input.value);
    });
    amenities.dataset.lookupListener = 'true';
  }
  const makeTask = <T>(operation: string, label: string, statusId: string, retryId: string, load: () => PromiseLike<{ data: T[] | null; error: unknown; status?: number }>, render: (rows: T[]) => void) => {
    const status = document.getElementById(statusId);
    const retry = document.getElementById(retryId) as HTMLButtonElement | null;
    if (!status || !retry) throw new Error(`Property lookup state is missing: ${label}.`);
    return createLookupTask({ operation, label, status, retry, load, render, isCurrent });
  };
  propertyTypeLookup = makeTask(
    'admin property types', 'Property types', 'admin-property-type-state', 'retry-admin-property-types',
    () => client.from('property_types').select('id,name,slug').order('name'),
    rows => { renderLookupSelect(type, rows, 'Select property type', row => row.name); },
  );
  locationLookup = makeTask(
    'admin locations', 'Locations', 'admin-location-state', 'retry-admin-locations',
    () => client.from('locations').select('id,name,province,parent_id').eq('is_published', true).order('name'),
    rows => {
      renderLookupSelect(location, rows, 'Select a city or neighbourhood', row => {
        const locality = row.parent_id ? `— ${row.name}` : row.name;
        return row.province ? `${locality}, ${row.province}` : locality;
      });
    },
  );
  agentLookup = makeTask(
    'admin eligible agents', 'Eligible agents', 'admin-agent-state', 'retry-admin-agents',
    () => client.from('agents').select('id,name,profile:profiles!agents_profile_id_fkey!inner(is_active)')
      .not('profile_id', 'is', null).eq('profile.is_active', true).order('name'),
    rows => { renderLookupSelect(agent, rows, 'Unassigned (drafts only)', row => row.name); },
  );
  amenityLookup = makeTask(
    'admin amenities', 'Amenities', 'admin-amenities-state', 'retry-admin-amenities',
    () => client.from('amenities').select('id,name').order('name'),
    rows => {
      adminAmenities = rows;
      adminAmenityIds = renderAmenityChoices(amenities, rows, adminAmenityIds);
    },
  );
}

async function loadPropertyOptions() {
  if (!propertyTypeLookup || !locationLookup || !agentLookup || !amenityLookup) {
    throw new Error('Property lookups are not initialized.');
  }
  await Promise.all([
    propertyTypeLookup.run(),
    locationLookup.run(),
    agentLookup.run(),
    amenityLookup.run(),
  ]);
}

function renderAdminImages(): void {
  const target = document.querySelector('#admin-image-previews');
  if (!target) return;
  target.innerHTML = adminImages.map((image, index) => `<figure class="admin-image-preview ${image.isPrimary?'is-primary':''}" draggable="true" data-admin-image-index="${index}"><img ${image.url ? `src="${safeText(image.url)}"` : 'hidden'} alt="Property photograph preview ${index+1}"/><p class="admin-preview-unavailable" ${image.url ? 'hidden' : ''}>Preview unavailable. The photograph selection is retained.</p><figcaption><span>${image.isPrimary?'Primary photograph':`Photograph ${index+1}`}</span><span>${image.uploadState==='uploaded'?'Uploaded':image.uploadState==='uploading'?'Uploading…':image.uploadState==='failed'?'Upload needs retry':'Ready to upload'}</span><button type="button" data-admin-primary="${index}">Make primary</button><button type="button" data-admin-move="${index}:up" ${index===0?'disabled':''}>Move up</button><button type="button" data-admin-move="${index}:down" ${index===adminImages.length-1?'disabled':''}>Move down</button><button type="button" data-admin-remove-image="${index}">Remove</button></figcaption></figure>`).join('');
  target.querySelectorAll<HTMLImageElement>('img').forEach(img => {
    const placeholder = img.nextElementSibling as HTMLElement;
    const unavailable = () => { img.hidden = true; placeholder.hidden = false; };
    img.addEventListener('error', unavailable, { once: true });
    if (!img.getAttribute('src') || (img.complete && img.naturalWidth === 0)) unavailable();
  });
  updateAdminCompleteness();
}

function updateAdminCompleteness(): void {
  const form = document.querySelector<HTMLFormElement>('#property-form');
  if (!form) return;
  const data = new FormData(form);
  const locationSelect = form.querySelector<HTMLSelectElement>('select[name="location_id"]');
  const typeSelect = form.querySelector<HTMLSelectElement>('select[name="property_type_id"]');
  const locationName = locationSelect?.selectedOptions[0]?.textContent?.trim() || '';
  const typeName = typeSelect?.selectedOptions[0]?.textContent?.trim() || '';
  const price = data.get('price') ? Number(data.get('price')) : null;
  const result = validateListingCompleteness({
    reference: String(data.get('reference') ?? ''),
    title: String(data.get('title') ?? ''),
    listing_type: String(data.get('listing_type') ?? ''),
    property_type: typeName ? { name: typeName, slug: typeName.toLowerCase() } : null,
    price,
    currency: String(data.get('currency') ?? ''),
    location: locationName ? { name: locationName, slug: locationName.toLowerCase() } : null,
    address: locationName,
    description: String(data.get('description') ?? ''),
    summary: String(data.get('summary') ?? ''),
    agent: null,
    images: adminImages.map(image => ({ storage_path: image.storagePath ?? image.pendingPath ?? '', is_primary: image.isPrimary })),
    verification_status: 'unverified',
  });
  const score = document.querySelector<HTMLElement>('#admin-completeness-score');
  if (score) score.textContent = `Completeness: ${result.score}% — ${result.publishable ? 'ready to publish' : 'not publishable yet'}`;
  const fixes = document.querySelector<HTMLElement>('#admin-completeness-fixes');
  if (fixes) fixes.innerHTML = [...result.missing, ...result.warnings].map(item =>
    `<li>${safeText(item)}</li>`,
  ).join('');
}

let refreshingAdminPreviews = false;
async function refreshAdminPhotoPreviews(): Promise<void> {
  const form = document.querySelector<HTMLFormElement>('#property-form');
  const status = document.querySelector<HTMLElement>('#admin-preview-status');
  const button = document.querySelector<HTMLButtonElement>('#refresh-admin-previews');
  if (!form || form.hidden || !workspaceSessionIsCurrent() || savingProperty || refreshingAdminPreviews) return;
  if (!navigator.onLine) {
    if (status) status.textContent = 'Reconnect to refresh photograph previews. Your selections are retained.';
    return;
  }
  const request = editorRequest;
  const candidates = adminImages.filter(image => image.storagePath && !image.url.startsWith('blob:'));
  if (!candidates.length) return;
  refreshingAdminPreviews = true;
  if (button) button.disabled = true;
  if (status) status.textContent = 'Refreshing photograph previews…';
  try {
    const results = await Promise.all(candidates.map(async image => {
      try { return { image, url: await resolvePropertyImage(image.storagePath!) }; }
      catch { return { image, url: '' }; }
    }));
    if (!workspaceSessionIsCurrent() || form.hidden || request !== editorRequest || savingProperty) return;
    for (const result of results) {
      if (result.url && adminImages.includes(result.image)) result.image.url = result.url;
    }
    renderAdminImages();
    if (status) status.textContent = results.every(result => result.url)
      ? 'Photograph preview links refreshed. This action does not save property changes.'
      : 'Some photograph previews are unavailable. Reconnect or refresh previews again.';
  } finally {
    refreshingAdminPreviews = false;
    if (button && workspaceSessionIsCurrent()) button.disabled = false;
    if (status && workspaceSessionIsCurrent() && request === editorRequest && savingProperty) status.textContent = '';
  }
}

function addAdminImages(files:File[]){if(savingProperty)return;try{validatePhotoSelection(adminImages.length,files);}catch(error){message(error instanceof Error?error.message:'Photograph selection is invalid.');return;}adminImages.push(...files.map((file,index)=>({id:crypto.randomUUID(),file,url:URL.createObjectURL(file),isPrimary:adminImages.length===0&&index===0})));renderAdminImages();const status=document.querySelector<HTMLElement>('#admin-upload-progress');if(status)status.textContent=`${adminImages.length} of 30 photographs selected.`;}

function updateHomepagePlacementSummary(): void {
  const form=document.querySelector<HTMLFormElement>('#property-form');
  const summary=document.querySelector<HTMLElement>('#homepage-placement-summary');
  if(!form||!summary)return;
  const data=new FormData(form);
  const main=data.get('show_on_homepage')!==null;
  const featured=data.get('is_featured')!==null;
  summary.textContent=!main&&!featured
    ? 'This property will remain catalogue-only after publication.'
    : main&&featured
      ? 'This property will appear in the main collection and Featured Properties.'
      : main
        ? 'This property will appear in the main homepage collection.'
        : 'This property will appear only in Featured Properties.';
}

function configurePublishedEditor(form: HTMLFormElement): void {
  const live = publishedEdit !== null;
  for (const name of ['reference', 'slug']) {
    const field = form.elements.namedItem(name) as HTMLInputElement | null;
    if (field) field.readOnly = live;
  }
  const draft = form.querySelector<HTMLButtonElement>('button[value="draft"]');
  const publish = form.querySelector<HTMLButtonElement>('button[value="publish"]');
  if (draft) { draft.hidden = live; draft.disabled = live; }
  if (publish) publish.textContent = live ? 'Update published property' : 'Post property';
  const copy = form.querySelector<HTMLElement>('#publication-workflow-copy');
  if (copy) copy.textContent = live
    ? 'Your current listing stays online while changes are prepared. Its reference and public URL cannot be changed here.'
    : 'Save as a private draft or post the completed property for immediate administrator publication.';
}

function resetPropertyEditor(): HTMLFormElement | null {
  const form = document.querySelector<HTMLFormElement>('#property-form');
  if (!form) return null;
  editorRequest += 1;
  publishedEdit = null;
  releaseLocalPropertyImages();
  form.reset();
  configurePublishedEditor(form);
  const mainPlacement = form.elements.namedItem('show_on_homepage') as HTMLInputElement | null;
  const featuredPlacement = form.elements.namedItem('is_featured') as HTMLInputElement | null;
  if (mainPlacement) mainPlacement.checked = true;
  if (featuredPlacement) featuredPlacement.checked = false;
  updateHomepagePlacementSummary();
  form.querySelectorAll<HTMLSelectElement>('select').forEach(select => {
    select.querySelectorAll('option[data-preserved-lookup="true"], option[disabled]').forEach(option => option.remove());
    clearLookupValidity(select);
  });
  adminAmenityIds = [];
  const amenityTarget = document.querySelector<HTMLElement>('#admin-amenities');
  if (amenityTarget) adminAmenityIds = renderAmenityChoices(amenityTarget, adminAmenities, []);
  const progress = document.querySelector<HTMLElement>('#admin-upload-progress');
  if (progress) progress.textContent = '';
  const saveError = form.querySelector<HTMLElement>('#admin-property-save-error');
  if (saveError) saveError.textContent = '';
  const previewStatus = form.querySelector<HTMLElement>('#admin-preview-status');
  if (previewStatus) previewStatus.textContent = '';
  return form;
}

function openNewProperty(): void {
  if (savingProperty) return;
  const form = document.querySelector<HTMLFormElement>('#property-form');
  if (!form) return;
  if (!form.hidden && form.dataset.mode === 'new') {
    document.querySelector<HTMLInputElement>('#property-form input[name="title"]')?.focus({ preventScroll: true });
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (!form.hidden && form.dataset.mode === 'edit' && propertyFormIsDirty(form) &&
      !confirm('Discard unsaved property changes and start a new property?')) return;

  resetPropertyEditor();
  setPropertyEditorMode('new');
  form.hidden = false;
  propertyEditorBaseline = propertyFormSnapshot(form);
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  form.querySelector<HTMLInputElement>('input[name="title"]')?.focus({ preventScroll: true });
}

function cancelPropertyEditor(): void {
  const form = document.querySelector<HTMLFormElement>('#property-form');
  if (!form || savingProperty) return;
  if (propertyFormIsDirty(form) && !confirm('Discard unsaved property changes and selected photographs?')) return;
  resetPropertyEditor();
  closePropertyEditor();
}

async function editProperty(id:string) {
  const form=document.querySelector<HTMLFormElement>('#property-form')!;
  if (savingProperty) return;
  if (!form.hidden && propertyFormIsDirty(form) &&
      !confirm('Discard unsaved property changes and open another property?')) return;
  const request = ++editorRequest;
  const previous = propertyFormSnapshot(form);
  const property = await client.from('properties').select('*').eq('id',id).single();
  if (property.error || !property.data || property.data.id !== id) throw new Error('Property could not be loaded.');
  if (!workspaceSessionIsCurrent() || request !== editorRequest || savingProperty) return;
  const data = property.data;
  const live = data.status === 'published' && data.review_status === 'published' && data.is_available === true;
  if (!live && (data.status !== 'draft' || !['draft', 'changes_requested'].includes(data.review_status))) {
    throw new Error('This listing is not editable in its current state. Use the approval or listing management workflow.');
  }
  const [images, amenities] = await Promise.all([
    client.from('property_images').select('id,storage_path,alt_text,is_primary,position').eq('property_id',id).order('position'),
    client.from('property_amenities').select('amenity_id').eq('property_id',id),
  ]);
  if (images.error || amenities.error || !Array.isArray(images.data) || !Array.isArray(amenities.data)) throw new Error('Property photographs or amenities could not be loaded.');
  const loadedImages = await Promise.all(images.data.map(async image => {
    let url = '';
    try { url = await resolvePropertyImage(image.storage_path); } catch { /* Keep metadata and show the unavailable-preview state. */ }
    return { id: image.id, storagePath: image.storage_path, altText: live ? image.alt_text : undefined, url, isPrimary: image.is_primary, uploadState: 'uploaded' as const };
  }));
  if (!workspaceSessionIsCurrent() || request !== editorRequest || savingProperty || propertyFormSnapshot(form) !== previous) return;
  resetPropertyEditor();
  publishedEdit = live ? { id, version: String(data.updated_at), reference: String(data.reference), slug: String(data.slug) } : null;
  configurePublishedEditor(form);
  form.hidden=false;
  setPropertyEditorMode('edit');
  const lookupFields = new Set(['property_type_id', 'location_id', 'agent_id']);
  Object.entries(data).forEach(([key,value])=>{if(lookupFields.has(key))return;const field=form.elements.namedItem(key) as HTMLInputElement|null;if(field){if(field.type==='checkbox')field.checked=Boolean(value);else field.value=value==null?'':String(value);}});
  retainLookupValue(document.querySelector<HTMLSelectElement>('#admin-property-type')!, String(data.property_type_id??''), 'Saved property type');
  retainLookupValue(document.querySelector<HTMLSelectElement>('#admin-location')!, String(data.location_id??''), 'Saved location');
  retainLookupValue(document.querySelector<HTMLSelectElement>('#admin-agent')!, String(data.agent_id??''), 'Saved agent');
  const versionField=form.elements.namedItem('version') as HTMLInputElement|null;
  if(versionField) versionField.value=String(data.updated_at);
  adminAmenityIds=amenities.data.map(item=>item.amenity_id);
  const amenityTarget=document.querySelector<HTMLElement>('#admin-amenities');
  if(amenityTarget)adminAmenityIds=renderAmenityChoices(amenityTarget,adminAmenities,adminAmenityIds);
  adminImages = loadedImages;
  renderAdminImages();
  updateHomepagePlacementSummary();
  propertyEditorBaseline=propertyFormSnapshot(form);
  form.scrollIntoView({behavior:'smooth',block:'start'});
}

async function saveProperty(form:HTMLFormElement,intent:'draft'|'publish') {
  if(savingProperty)return;
  const typeSelect=document.querySelector<HTMLSelectElement>('#admin-property-type')!;
  const locationSelect=document.querySelector<HTMLSelectElement>('#admin-location')!;
  const agentSelect=document.querySelector<HTMLSelectElement>('#admin-agent')!;
  const id=String(new FormData(form).get('id')||'');
  if(!workspaceSessionIsCurrent())throw new Error('Your verified session changed. Sign in again before saving.');
  const liveEdit = publishedEdit;
  if (liveEdit && (intent !== 'publish' || id !== liveEdit.id)) throw new Error('Use Update published property to save this listing.');
  if (liveEdit && (!amenityLookup?.hasRows() && adminAmenityIds.length > 0)) throw new Error('Retry the amenities lookup before saving.');
  if(!propertyTypeLookup?.hasRows()||!locationLookup?.hasRows())throw new Error('Load property types and locations before saving this property.');
  if(!typeSelect.checkValidity()||!locationSelect.checkValidity()){
    typeSelect.reportValidity();
    locationSelect.reportValidity();
    throw new Error('Choose an available property type and location before saving.');
  }
  if(id&&adminAmenityIds.length&&!amenityLookup?.hasRows())throw new Error('Retry the amenities lookup before saving this property; saved amenity selections are being preserved.');
  if(intent==='publish'&&(!agentLookup?.hasRows()||!agentSelect.value)){
    agentSelect.setCustomValidity('Choose an active responsible agent before posting this property.');
    agentSelect.reportValidity();
    throw new Error('Choose an active responsible agent before posting this property.');
  }
  if(!form.checkValidity()){
    form.reportValidity();
    throw new Error('Correct the highlighted property fields before saving.');
  }
  savingProperty=true;
  form.setAttribute('aria-busy','true');
  const submitButtons=Array.from(form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'));
  submitButtons.forEach(button=>button.disabled=true);
  try{
    const data=new FormData(form);
    const price=data.get('price')?Number(data.get('price')):null;
    const draft={reference:String(data.get('reference')||''),title:String(data.get('title')||''),slug:String(data.get('slug')||''),listingType:String(data.get('listing_type')||''),propertyTypeId:String(data.get('property_type_id')||''),locationId:String(data.get('location_id')||''),price,currency:String(data.get('currency')||'ZMW'),description:String(data.get('description')||'')};
    validatePropertyDraft(draft);
    const payload={
      reference:draft.reference.trim(),title:draft.title.trim(),slug:draft.slug,
      listing_type:draft.listingType,property_type_id:draft.propertyTypeId,
      location_id:draft.locationId,
      ...(agentLookup?.hasRows()?{agent_id:data.get('agent_id')||null}:{}),
      price,currency:draft.currency,
      bedrooms:data.get('bedrooms')?Number(data.get('bedrooms')):null,
      bathrooms:data.get('bathrooms')?Number(data.get('bathrooms')):null,
      parking_spaces:data.get('parking_spaces')?Number(data.get('parking_spaces')):null,
      floor_size:data.get('floor_size')?Number(data.get('floor_size')):null,
      land_size:data.get('land_size')?Number(data.get('land_size')):null,
      land_unit:data.get('land_size')?String(data.get('land_unit')||'sqm'):null,
      summary:String(data.get('summary')||'').trim(),description:draft.description.trim(),
      status:'draft',is_available:false,
      is_featured:data.get('is_featured')!==null,
      show_on_homepage:data.get('show_on_homepage')!==null,
    };
    let propertyId=id;
    let savedVersion=String(data.get('version')||'');
    if (liveEdit) {
      if (savedVersion !== liveEdit.version || payload.reference !== liveEdit.reference || payload.slug !== liveEdit.slug) {
        throw new Error('Published listing identity or version changed. Reopen the listing before saving.');
      }
      if (!adminImages.length || adminImages.filter(image => image.isPrimary).length !== 1) {
        throw new Error('A published property requires exactly one primary photograph.');
      }
      const amenities = data.getAll('amenity').map(String);
      const changes: Record<string, unknown> = { ...payload };
      delete changes.status;
      delete changes.is_available;
      const progress = document.querySelector<HTMLElement>('#admin-upload-progress');
      // Lock the editor, not the entire workspace, and snapshot all values before any await.
      form.inert = true;
      if (progress) progress.textContent = 'Preparing photographs; the current listing remains online…';
      const photos = await uploadDraftPhotos(propertyId, adminImages, draft.title, (completed, total) => {
        if (!workspaceSessionIsCurrent()) return;
        if (progress) progress.textContent = `${completed} of ${total} new photographs uploaded.`;
        renderAdminImages();
      }, workspaceSessionIsCurrent);
      if (!workspaceSessionIsCurrent()) return;
      if (progress) progress.textContent = 'Applying published property changes…';
      await updatePublishedProperty(propertyId, savedVersion, changes, amenities, photos);
      if (!workspaceSessionIsCurrent()) return;
      resetPropertyEditor();
      closePropertyEditor();
      message('Published property updated successfully.', 'success');
      try { await Promise.all([loadProperties(), loadDashboard(), loadApprovals()]); }
      catch { message('Published property updated. Refresh the dashboard to reload the lists.', 'info'); }
      return;
    }
    if(propertyId){
      if(savedVersion){
        const saved=await client.from('properties').update(payload).eq('id',propertyId).eq('updated_at',savedVersion).select('id,updated_at,review_status').single();
        const row=requirePersisted(saved,'Draft update could not be confirmed.');
        propertyId=row.id;savedVersion=row.updated_at;
      }else{
        const row=await recoverDraft(propertyId,staffId,{...payload,created_by:staffId,review_status:'draft'});
        if (!workspaceSessionIsCurrent()) return;
        savedVersion=row.updated_at;
        const recovered=await client.from('properties').update(payload).eq('id',propertyId).eq('updated_at',savedVersion).select('id,updated_at,review_status').single();
        const updated=requirePersisted(recovered,'Recovered draft could not be updated.');
        propertyId=updated.id;savedVersion=updated.updated_at;
      }
    }else{
      propertyId=crypto.randomUUID();
      const idField=form.elements.namedItem('id') as HTMLInputElement|null;
      if(idField) idField.value=propertyId;
      const row=await recoverDraft(propertyId,staffId,{...payload,created_by:staffId,review_status:'draft'});
      savedVersion=row.updated_at;
    }
    if (!workspaceSessionIsCurrent()) return;
    const idField=form.elements.namedItem('id') as HTMLInputElement|null;
    const versionField=form.elements.namedItem('version') as HTMLInputElement|null;
    if(idField) idField.value=propertyId;
    if(versionField) versionField.value=savedVersion;
    const progress=document.querySelector<HTMLElement>('#admin-upload-progress');
    if(progress)progress.textContent='Saving property information…';
    if(progress)progress.textContent='Uploading photographs…';
    const photos=await uploadDraftPhotos(propertyId,adminImages,draft.title,(completed,total)=>{if(progress)progress.textContent=`${completed} of ${total} photographs uploaded.`;renderAdminImages();});
    if(progress)progress.textContent='Finalizing property…';
    if (!workspaceSessionIsCurrent()) return;
    const result=await finalizeDraft(propertyId,savedVersion,data.getAll('amenity').map(String),photos,false);
    if (!workspaceSessionIsCurrent()) return;
    if(versionField) versionField.value=result.version;
    if(intent==='publish'){
      if(progress)progress.textContent='Publishing property…';
      const published=await publishProperty(propertyId,result.version,{
        homepage:data.get('show_on_homepage')!==null,
        featured:data.get('is_featured')!==null,
      });
      if (!workspaceSessionIsCurrent()) return;
      if(versionField)versionField.value=published.updated_at;
      resetPropertyEditor();
      closePropertyEditor();
      message('Property posted successfully.');
    }else{
      resetPropertyEditor();
      closePropertyEditor();
      message('Draft saved.');
    }
    try { await Promise.all([loadProperties(),loadDashboard(),loadApprovals()]); }
    catch { message('Property saved. Refresh the dashboard to reload the lists.', 'info'); }
  }finally{
    savingProperty=false;
    form.removeAttribute('aria-busy');
    form.inert = false;
    submitButtons.forEach(button=>button.disabled=button.value === 'draft' && publishedEdit !== null);
  }
}

async function previewProperty(id: string): Promise<void> {
  if (!workspaceSessionIsCurrent()) return;
  const [property, photos] = await Promise.all([
    client.from('properties').select('reference,title,listing_type,price,currency,summary,description,status,review_status,is_featured')
      .eq('id', id).single(),
    client.from('property_images').select('storage_path,is_primary').eq('property_id', id).order('position'),
  ]);
  if (property.error || photos.error) {
    if (property.error) reportDataFailure('admin property preview', property);
    if (photos.error) reportDataFailure('admin property preview photographs', photos);
    throw new Error('Property preview could not be loaded.');
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'admin-property-preview';
  const article = document.createElement('article');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'button';
  close.textContent = 'Close preview';
  close.addEventListener('click', () => dialog.close());
  article.append(close);
  const primary = photos.data.find(photo => photo.is_primary) ?? photos.data[0];
  if (primary) {
    try {
      const image = document.createElement('img');
      image.src = await resolvePropertyImage(primary.storage_path);
      image.alt = '';
      article.append(image);
    } catch (error) {
      reportDataFailure('admin property preview photograph', {
        error: {
          code: typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
            ? error.code : 'signed_url_unavailable',
        },
      });
    }
  }
  const title = document.createElement('h2');
  title.textContent = property.data.title;
  const reference = document.createElement('p');
  reference.textContent = `${property.data.reference} · ${property.data.listing_type} · ${property.data.review_status.replaceAll('_', ' ')}`;
  const price = document.createElement('p');
  price.textContent = property.data.price === null
    ? 'Price on enquiry'
    : `${property.data.currency} ${property.data.price}`;
  const description = document.createElement('p');
  description.textContent = property.data.description || property.data.summary || 'No description supplied.';
  article.append(title, reference, price, description);
  dialog.append(article);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  const protectedRoot = document.getElementById('protected-workspace');
  if (!workspaceSessionIsCurrent() || !protectedRoot) return;
  protectedRoot.append(dialog);
  dialog.showModal();
}

async function duplicateProperty(id: string): Promise<void> {
  const form = document.querySelector<HTMLFormElement>('#property-form')!;
  if (savingProperty) return;
  if (!form.hidden && propertyFormIsDirty(form) &&
      !confirm('Discard unsaved property changes and prepare this duplicate?')) return;
  const request = ++editorRequest;
  const previous = propertyFormSnapshot(form);
  const [property, photos, amenities] = await Promise.all([
    client.from('properties').select('*').eq('id', id).single(),
    client.from('property_images').select('storage_path,is_primary').eq('property_id', id).order('position'),
    client.from('property_amenities').select('amenity_id').eq('property_id', id),
  ]);
  if (property.error || photos.error || amenities.error) {
    if (property.error) reportDataFailure('admin duplicate source property', property);
    if (photos.error) reportDataFailure('admin duplicate source photographs', photos);
    if (amenities.error) reportDataFailure('admin duplicate source amenities', amenities);
    throw new Error('Property could not be prepared as a draft duplicate.');
  }
  if (photos.data.length > 30) throw new Error('The property has more photographs than the supported duplicate limit.');
  const copiedFiles = await Promise.all(photos.data.map(async photo => {
    const result = await client.storage.from('property-media').download(photo.storage_path);
    if (result.error || !result.data) {
      if (result.error) {
        reportDataFailure('admin duplicate photograph download', {
          status: result.error.status,
          error: { code: result.error.statusCode ?? result.error.name },
        });
      }
      throw new Error('A source photograph could not be copied. The original property is unchanged.');
    }
    const filename = photo.storage_path.split('/').pop() ?? 'property-photo.jpg';
    return { file: new File([result.data], filename, { type: result.data.type || 'image/jpeg' }), primary: photo.is_primary };
  }));
  if (!workspaceSessionIsCurrent() || request !== editorRequest || savingProperty || propertyFormSnapshot(form) !== previous) return;
  const formToFill = resetPropertyEditor();
  if (!formToFill) return;
  const source = property.data;
  const suffix = crypto.randomUUID().slice(0, 6);
  const duplicatedReference = `${String(source.reference).slice(0, 20)}-COPY-${suffix.toUpperCase()}`.slice(0, 30);
  const duplicatedSlug = `${String(source.slug).slice(0, 100)}-copy-${suffix}`;
  const excluded = new Set(['id', 'version', 'images']);
  Object.entries(source).forEach(([key, value]) => {
    if (excluded.has(key) || key === 'agent_id' || key === 'is_featured' || key === 'show_on_homepage') return;
    const field = formToFill.elements.namedItem(key) as HTMLInputElement | null;
    if (field) {
      if (field.type === 'checkbox') field.checked = Boolean(value);
      else field.value = value == null ? '' : String(value);
    }
  });
  (formToFill.elements.namedItem('reference') as HTMLInputElement).value = duplicatedReference;
  (formToFill.elements.namedItem('slug') as HTMLInputElement).value = duplicatedSlug;
  (formToFill.elements.namedItem('agent_id') as HTMLSelectElement).value = '';
  (formToFill.elements.namedItem('is_featured') as HTMLInputElement).checked = false;
  (formToFill.elements.namedItem('show_on_homepage') as HTMLInputElement).checked = true;
  retainLookupValue(document.querySelector<HTMLSelectElement>('#admin-property-type')!, String(source.property_type_id ?? ''), 'Saved property type');
  retainLookupValue(document.querySelector<HTMLSelectElement>('#admin-location')!, String(source.location_id ?? ''), 'Saved location');
  adminAmenityIds = amenities.data.map(item => item.amenity_id);
  const amenityTarget = document.querySelector<HTMLElement>('#admin-amenities');
  if (amenityTarget) adminAmenityIds = renderAmenityChoices(amenityTarget, adminAmenities, adminAmenityIds);
  adminImages = copiedFiles.map(item => ({
    id: crypto.randomUUID(),
    file: item.file,
    url: URL.createObjectURL(item.file),
    isPrimary: item.primary,
    uploadState: 'ready',
  }));
  if (adminImages.length && !adminImages.some(image => image.isPrimary)) adminImages[0].isPrimary = true;
  renderAdminImages();
  formToFill.hidden = false;
  setPropertyEditorMode('new');
  propertyEditorBaseline = propertyFormSnapshot(formToFill);
  formToFill.scrollIntoView({ behavior: 'smooth', block: 'start' });
  formToFill.querySelector<HTMLInputElement>('input[name="title"]')?.focus({ preventScroll: true });
  message('Duplicate prepared as a new unpublished draft. Save it to create the separate property.');
}

async function setPropertyFeatured(id: string, featured: boolean): Promise<void> {
  const result = await client.from('properties').update({ is_featured: featured }).eq('id', id)
    .select('id,is_featured').single();
  const row = requirePersisted(result, 'Featured property update could not be confirmed.');
  if (row.id !== id || row.is_featured !== featured) throw new Error('Featured property update could not be verified.');
  message(featured ? 'Property featured on the homepage.' : 'Property removed from homepage features.');
  await loadProperties();
}

let crm: ReturnType<typeof createAdminCrm> | null = null;
async function loadEnquiries() { await crm?.load(); }

async function loadAppointments(refreshAfterSave = false) {
  if (!workspaceSessionIsCurrent() || appointmentListLoading || (appointmentSavePending && !refreshAfterSave)) return;
  appointmentListLoading = true;
  const list = document.getElementById('appointment-admin-list');
  list?.setAttribute('aria-busy', 'true');
  const controls = Array.from(list?.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select') ?? []);
  const states = controls.map(control => control.disabled);
  controls.forEach(control => control.disabled = true);
  try {
  const [appointments, staff] = await Promise.all([
    client.from('viewing_appointments')
      .select('id,name,email,phone,mode,preferred_start,proposed_start,status,assigned_to,updated_at,property:properties(reference,title)')
      .order('preferred_start'),
    client.from('profiles')
      .select('id,full_name,role')
      .in('role', ['agent', 'admin'])
      .eq('is_active', true)
      .order('full_name'),
  ]);

  if (!workspaceSessionIsCurrent()) return;
  if (appointments.error || staff.error) {
    throw appointments.error ?? staff.error;
  }

  const transitions: Record<string, string[]> = {
    requested: ['requested', 'confirmed', 'proposed', 'rejected', 'cancelled'],
    proposed: ['proposed', 'confirmed', 'rejected', 'cancelled'],
    confirmed: ['confirmed', 'proposed', 'cancelled', 'completed'],
    rejected: ['rejected'],
    cancelled: ['cancelled'],
    completed: ['completed'],
  };

  const target = document.querySelector('#appointment-admin-list');
  if (!target) return;

  target.innerHTML = table(
    ['Reference / property', 'Customer', 'Viewing time', 'Status', 'Assignment'],
    (appointments.data ?? []).map((item: any) => {
      const closed = ['rejected', 'cancelled', 'completed'].includes(item.status);
      const disabled = closed ? 'disabled' : '';

      const statusOptions = (transitions[item.status] ?? [item.status])
        .map(status =>
          `<option value="${safeText(status)}" ${status === item.status ? 'selected' : ''}>
            ${safeText(status.charAt(0).toUpperCase() + status.slice(1))}
          </option>`
        ).join('');

      const staffList = staff.data ?? [];

      const missingAssignee = item.assigned_to &&
        !staffList.some(person => person.id === item.assigned_to);

      const staffOptions = staffList.map(person =>
        `<option value="${safeText(person.id)}" ${person.id === item.assigned_to ? 'selected' : ''}>
          ${safeText(person.full_name)}
        </option>`
      ).join('');

      const existingOption = missingAssignee
        ? `<option value="${safeText(item.assigned_to)}" selected>Existing assignee (unavailable)</option>`
        : '';

      const requestedTime = new Date(item.preferred_start)
        .toLocaleString('en-GB', { timeZone: 'Africa/Lusaka' });

      return `<tr>
        <td>
          <b>${safeText(String(item.id).slice(0, 8).toUpperCase())}</b><br>
          ${safeText(item.property?.reference ?? '')}<br>
          <small>${safeText(item.property?.title ?? '')}</small>
        </td>
        <td>
          ${safeText(item.name)}<br>
          <small>${safeText(item.email)}</small><br>
          <small>${safeText(item.phone ?? 'No phone supplied')}</small><br>
          <small>${safeText(item.mode)}</small>
        </td>
        <td>
          <small>Requested</small><br>${safeText(requestedTime)} CAT<br>
          <label>
            Proposed time (CAT)
            <input type="datetime-local"
              data-proposed="${item.id}"
              data-original="${safeText(item.proposed_start ?? '')}"
              value="${item.proposed_start ? lusakaDatetimeLocal(item.proposed_start) : ''}"
              ${disabled}
            />
          </label>
        </td>
        <td>
          <select data-appointment-status="${item.id}"
            aria-label="Appointment status" ${disabled}>
            ${statusOptions}
          </select>
        </td>
        <td>
          <select data-assignee="${item.id}"
            aria-label="Assigned staff member" ${disabled}>
            <option value="" ${!item.assigned_to ? 'selected' : ''}>
              Unassigned
            </option>
            ${existingOption}
            ${staffOptions}
          </select>
          <button type="button"
            data-save-appointment="${item.id}"
            data-version="${safeText(item.updated_at)}"
            ${disabled}>
            ${closed ? 'Closed' : 'Save changes'}
          </button>
        </td>
      </tr>`;
    })
  );
  } finally {
    appointmentListLoading = false;
    if (workspaceSessionIsCurrent()) {
      list?.removeAttribute('aria-busy');
      controls.forEach((control, index) => { if (control.isConnected) control.disabled = states[index]; });
    }
  }
}

async function saveAppointmentChanges(button: HTMLButtonElement) {
  if (!workspaceSessionIsCurrent() || appointmentSavePending || appointmentListLoading || button.disabled) return;
  const id = button.dataset.saveAppointment;
  const version = button.dataset.version;
  const row = button.closest('tr');

  if (!id || !version || !row) {
    throw new Error('Refresh the appointment list and try again.');
  }

  const status = row.querySelector<HTMLSelectElement>(
    '[data-appointment-status]'
  )?.value;

  const assigned = row.querySelector<HTMLSelectElement>(
    '[data-assignee]'
  )?.value || null;

  const dateInput = row.querySelector<HTMLInputElement>(
    '[data-proposed]'
  );

  if (!status || !dateInput) {
    throw new Error('Appointment details are incomplete.');
  }

  const proposedStart = dateInput.value === dateInput.defaultValue
    ? dateInput.dataset.original || null
    : dateInput.value
      ? lusakaLocalToIso(dateInput.value)
      : null;

  appointmentSavePending = true;
  const list = document.getElementById('appointment-admin-list');
  const controls = Array.from(list?.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select') ?? []);
  const states = controls.map(control => control.disabled);
  controls.forEach(control => control.disabled = true);
  button.textContent = 'Saving...';
  message('Saving viewing appointment…');

  try {
    const result = await client.rpc(
      'admin_update_viewing_appointment',
      {
        p_appointment_id: id,
        p_status: status,
        p_assigned_to: assigned,
        p_proposed_start: proposedStart,
        p_expected_updated_at: version,
      }
    );

    if (!workspaceSessionIsCurrent()) return;
    if (result.error) {
      if (result.error.code === '40001') {
        await loadAppointments(true);
        throw new Error('Appointment changed. Review the refreshed details.');
      }

      if (result.error.code === '23P01') {
        throw new Error('The assigned agent already has a conflicting appointment.');
      }

      reportDataFailure('admin viewing update', result);
      throw new Error('Appointment could not be updated. Review the details and try again.');
    }

    const saved = result.data;

    if (!saved ||
        saved.id !== id ||
        saved.status !== status ||
        saved.assigned_to !== assigned ||
        !sameViewingTime(saved.proposed_start, proposedStart)) {
      throw new Error('Appointment update could not be verified.');
    }

    try {
      await loadAppointments(true);
      message('Viewing appointment saved successfully.', 'success');
      void loadDashboard().catch(() => { /* Overview can be retried independently. */ });
    } catch {
      message('Appointment saved. Reopen Viewings to refresh the list.', 'info');
    }
  } finally {
    appointmentSavePending = false;
    if (workspaceSessionIsCurrent()) {
      controls.forEach((control, index) => { if (control.isConnected) control.disabled = states[index]; });
      if (button.isConnected) button.textContent = 'Save changes';
    }
  }
}

async function loadVerification() {
  const [requests, properties] = await Promise.all([
    client.from('property_verification_requests').select('id,status,review_notes,created_at,reviewed_at,property:properties(reference,title),documents:property_verification_documents(id,original_name,storage_path,document_type)').order('created_at',{ascending:false}),
    client.from('properties').select('id,reference,title').neq('status','archived').order('reference'),
  ]);
  if(requests.error)throw requests.error;if(properties.error)throw properties.error;
  const select=document.querySelector<HTMLSelectElement>('#verification-property');if(select)select.innerHTML='<option value="">Select a property</option>'+((properties.data??[]).map((item)=>`<option value="${item.id}">${safeText(item.reference)} — ${safeText(item.title)}</option>`).join(''));
  const target=document.querySelector('#verification-list');if(!target)return;
  target.innerHTML=table(['Property','Submitted','Documents','Status','Review'],(requests.data??[]).map((item:any)=>{
    const documents=(item.documents??[]).map((document:any)=>`<button type="button" data-verification-document="${safeText(document.storage_path)}">${safeText(document.document_type)}: ${safeText(document.original_name)}</button>`).join('<br>')||'None';
    const review=`<textarea data-verification-notes="${item.id}" maxlength="2000" placeholder="Review notes">${safeText(item.review_notes??'')}</textarea><select data-verification-status="${item.id}">${['submitted','under_review','approved','rejected','expired'].map((status)=>`<option ${status===item.status?'selected':''}>${status.replace('_',' ')}</option>`).join('')}</select><button type="button" data-save-verification="${item.id}">Save review</button>`;
    return `<tr><td>${safeText(item.property?.reference)}<br><small>${safeText(item.property?.title)}</small></td><td>${new Date(item.created_at).toLocaleString()}</td><td>${documents}</td><td>${safeText(item.status)}</td><td>${review}</td></tr>`;
  }));
}

async function submitVerification(form:HTMLFormElement){
  const data=new FormData(form);const file=data.get('document');if(!(file instanceof File))throw new Error('Choose a supporting document.');
  const validation=validateVerificationFile(file);if(validation)throw new Error(validation);
  const propertyId=String(data.get('property_id')??'');const documentType=String(data.get('document_type')??'').trim();
  const request=await client.from('property_verification_requests').insert({property_id:propertyId,requested_by:staffId}).select('id').single();if(request.error)throw request.error;
  const path=`${request.data.id}/${crypto.randomUUID()}-${safeStorageName(file.name)}`;
  const upload=await client.storage.from('verification-documents').upload(path,file,{contentType:file.type,upsert:false});
  if(upload.error){await client.from('property_verification_requests').delete().eq('id',request.data.id);throw upload.error;}
  const document=await client.from('property_verification_documents').insert({request_id:request.data.id,storage_path:path,document_type:documentType,original_name:file.name,uploaded_by:staffId});
  if(document.error){await client.storage.from('verification-documents').remove([path]);await client.from('property_verification_requests').delete().eq('id',request.data.id);throw document.error;}
  form.reset();message('Verification request and supporting document submitted.');await loadVerification();
}

async function openVerificationDocument(path:string){if(!workspaceSessionIsCurrent())return;const{data,error}=await client.storage.from('verification-documents').createSignedUrl(path,60);if(!workspaceSessionIsCurrent())return;if(error)throw error;window.open(data.signedUrl,'_blank','noopener,noreferrer');}

async function saveVerification(id:string){
  const status=document.querySelector<HTMLSelectElement>(`[data-verification-status="${id}"]`)?.value;const review_notes=document.querySelector<HTMLTextAreaElement>(`[data-verification-notes="${id}"]`)?.value.trim()||null;
  if(!status)throw new Error('Choose a review status.');
  const result=await client.from('property_verification_requests').update({status,review_notes}).eq('id',id).select('id,status,review_notes').single();
  const row=requirePersisted(result,'Verification review could not be confirmed.');
  if(row.id!==id||row.status!==status)throw new Error('Verification review outcome could not be verified.');
  message('Verification review saved.');
  await loadVerification();
}

function offerStatusOptions(current:string):string[]{const transitions:Record<string,string[]>={submitted:['submitted','under_review','accepted','rejected','expired'],under_review:['under_review','accepted','rejected','expired'],accepted:['accepted'],rejected:['rejected'],withdrawn:['withdrawn'],expired:['expired']};return transitions[current]??[current];}

async function loadEcosystem(){
  const[submissions,offers,leases,services]=await Promise.all([
    client.from('property_submissions').select('id,title,listing_type,address,asking_price,status,review_notes,created_at,owner:profiles!property_submissions_owner_id_fkey(full_name)').order('created_at',{ascending:false}).limit(200),
    client.from('property_offers').select('id,amount,currency,status,conditions,created_at,property:properties(reference,title),buyer:profiles!property_offers_buyer_id_fkey(full_name),milestones:transaction_milestones(id,title,due_at,completed_at,position)').order('created_at',{ascending:false}).limit(200),
    client.from('leases').select('id,status,starts_on,ends_on,rent_amount,currency,property:properties(reference,title),landlord:profiles!leases_landlord_id_fkey(full_name),tenant:profiles!leases_tenant_id_fkey(full_name),maintenance:maintenance_requests(id,title,priority,status,created_at)').order('created_at',{ascending:false}).limit(200),
    client.from('property_service_requests').select('id,kind,requirements,budget,preferred_contact,timezone,status,assigned_to,created_at,customer:profiles!property_service_requests_customer_id_fkey(full_name)').order('created_at',{ascending:false}).limit(200),
  ]);if(submissions.error)throw submissions.error;if(offers.error)throw offers.error;if(leases.error)throw leases.error;if(services.error)throw services.error;
  const submissionTarget=document.querySelector('#submission-admin-list');if(submissionTarget)submissionTarget.innerHTML=table(['Owner','Submission','Status','Review'],(submissions.data??[]).map((item:any)=>`<tr><td>${safeText(item.owner?.full_name)}</td><td><b>${safeText(item.title)}</b><br><small>${safeText(item.listing_type)} · ${safeText(item.address)} · ${item.asking_price??'Price not supplied'}</small></td><td><select data-submission-status="${item.id}">${['submitted','under_review','approved','rejected','withdrawn'].map((status)=>`<option ${status===item.status?'selected':''}>${status}</option>`).join('')}</select></td><td><textarea data-submission-notes="${item.id}" maxlength="2000">${safeText(item.review_notes??'')}</textarea><button data-save-submission="${item.id}">Save review</button></td></tr>`));
  const offerTarget=document.querySelector('#offer-admin-list');if(offerTarget)offerTarget.innerHTML=table(['Property','Buyer','Offer','Status & milestones'],(offers.data??[]).map((item:any)=>`<tr><td>${safeText(item.property?.reference)}<br><small>${safeText(item.property?.title)}</small></td><td>${safeText(item.buyer?.full_name)}</td><td>${safeText(item.currency)} ${item.amount}<br><small>${safeText(item.conditions??'No conditions')}</small></td><td><select data-offer-status="${item.id}">${offerStatusOptions(item.status).map((status)=>`<option ${status===item.status?'selected':''}>${status}</option>`).join('')}</select><button data-save-offer="${item.id}">Save</button>${(item.milestones??[]).map((milestone:any)=>`<p>${milestone.completed_at?'✓':'○'} ${safeText(milestone.title)}</p>`).join('')}<form data-add-milestone="${item.id}" class="inline-form"><input name="title" required maxlength="180" placeholder="Milestone"/><input name="due_at" type="datetime-local"/><button>Add</button></form></td></tr>`));
  const leaseTarget=document.querySelector('#lease-admin-list');if(leaseTarget)leaseTarget.innerHTML=table(['Property','Parties','Lease','Maintenance'],(leases.data??[]).map((item:any)=>`<tr><td>${safeText(item.property?.reference)}<br><small>${safeText(item.property?.title)}</small></td><td>Landlord: ${safeText(item.landlord?.full_name)}<br>Tenant: ${safeText(item.tenant?.full_name)}</td><td>${safeText(item.status)} · ${item.starts_on} to ${item.ends_on}<br>${safeText(item.currency)} ${item.rent_amount}</td><td>${(item.maintenance??[]).map((request:any)=>`<p><b>${safeText(request.title)}</b> · ${safeText(request.priority)} <select data-maintenance-status="${request.id}">${['open','assigned','in_progress','resolved','closed'].map((status)=>`<option ${status===request.status?'selected':''}>${status}</option>`).join('')}</select></p>`).join('')||'None'}</td></tr>`));
  const serviceTarget=document.querySelector('#service-admin-list');if(serviceTarget)serviceTarget.innerHTML=table(['Customer','Service','Requirements','Status'],(services.data??[]).map((item:any)=>`<tr><td>${safeText(item.customer?.full_name)}</td><td>${safeText(item.kind)}<br><small>${safeText(item.preferred_contact)} · ${safeText(item.timezone??'Local time')} · ${item.budget??'No budget'}</small></td><td>${safeText(item.requirements)}</td><td><select data-service-status="${item.id}">${['new','assigned','in_progress','completed','closed'].map((status)=>`<option ${status===item.status?'selected':''}>${status}</option>`).join('')}</select></td></tr>`));
}

async function loadApprovals(){const{data,error}=await client.from('properties').select('id,reference,title,review_status,review_feedback,updated_at,agent:agents(name),creator:profiles!properties_created_by_fkey(full_name)').in('review_status',['submitted','under_review','approved','changes_requested','rejected']).order('updated_at',{ascending:true});if(error)throw error;const target=document.querySelector('#approval-list');if(target)target.innerHTML=table(['Property','Submitted by','Status','Decision'],(data??[]).map((item:any)=>{
  const current=item.review_status as ListingReviewStatus;
  const choices=['under_review','approved','published','changes_requested','rejected'].filter(next=>canTransitionListing('admin',current,next as ListingReviewStatus));
  const buttons=choices.map(next=>`<button data-approval-action="${item.id}:${next}" data-approval-version="${safeText(item.updated_at)}">${next==='published'?'Publish':next==='under_review'?'Start review':next==='changes_requested'?'Request changes':next==='approved'?'Approve':'Reject'}</button>`).join('');
  return `<tr><td><b>${safeText(item.reference)}</b><br>${safeText(item.title)}</td><td>${safeText(item.agent?.name??item.creator?.full_name??'Staff')}</td><td><span class="approval-status" data-status="${safeText(current)}">${safeText(current.replaceAll('_',' '))}</span></td><td><textarea data-approval-feedback="${item.id}" maxlength="4000" aria-label="Review feedback for ${safeText(item.title)}">${safeText(item.review_feedback??'')}</textarea><br>${buttons}</td></tr>`;
}));}

async function updateApproval(id:string,next:ListingReviewStatus,version:string){
  const review_feedback=document.querySelector<HTMLTextAreaElement>(`[data-approval-feedback="${id}"]`)?.value.trim()||null;
  if((next==='changes_requested'||next==='rejected')&&!review_feedback) throw new Error('Provide review feedback for this decision.');
  const currentRow=await client.from('properties').select('review_status,agent_id').eq('id',id).eq('updated_at',version).single();
  const current=requirePersisted(currentRow,'The listing changed or could not be loaded.');
  if(!canTransitionListing('admin',current.review_status as ListingReviewStatus,next)) throw new Error('This review action is no longer available.');
  if(next==='published'){
    if(!current.agent_id)throw new Error('Assign an active responsible agent before publishing this listing.');
    const assigned=await client.from('agents').select('id,profile:profiles!agents_profile_id_fkey!inner(is_active)')
      .eq('id',current.agent_id).eq('profile.is_active',true).maybeSingle();
    if(assigned.error){reportDataFailure('admin publish responsible-agent check',assigned);throw new Error('Responsible-agent eligibility could not be verified. Retry before publishing.');}
    if(!assigned.data)throw new Error('Assign an active responsible agent before publishing this listing.');
  }
  const result=await client.from('properties').update({review_status:next,review_feedback})
    .eq('id',id).eq('review_status',current.review_status).eq('updated_at',version)
    .select('id,review_status,status,is_available,updated_at').single();
  const row=requirePersisted(result,'Review action was not confirmed. Refresh the listing.');
  if(row.id!==id||row.review_status!==next||(next==='published'&&(row.status!==('published')||!row.is_available))) throw new Error('Review outcome could not be verified.');
  message(next==='published'?'Property published.':`Review status updated to ${next.replaceAll('_',' ')}.`);
  await Promise.all([loadApprovals(),loadProperties(),loadDashboard()]);
}

async function saveSubmissionReview(id:string,status:string|undefined,reviewNotes:string|null){
  if(!status)throw new Error('Choose a submission status.');
  const result=await client.from('property_submissions').update({status,review_notes:reviewNotes,reviewed_by:staffId}).eq('id',id).select('id,status').single();
  const row=requirePersisted(result,'Submission review could not be confirmed.');
  if(row.id!==id||row.status!==status)throw new Error('Submission review could not be verified.');
  message('Submission review saved.');
  await loadEcosystem();
}
async function saveOfferStatus(id:string,status:string|undefined){
  if(!status)throw new Error('Choose an offer status.');
  const result=await client.from('property_offers').update({status,reviewed_by:staffId}).eq('id',id).select('id,status').single();
  const row=requirePersisted(result,'Offer status could not be confirmed.');
  if(row.id!==id||row.status!==status)throw new Error('Offer status could not be verified.');
  message('Offer status saved.');
  await loadEcosystem();
}
async function archiveProperty(id:string){
  const result=await client.from('properties').update({status:'archived',is_available:false}).eq('id',id).select('id,status,is_available').single();
  const row=requirePersisted(result,'Property could not be archived.');
  if(row.id!==id||row.status!=='archived'||row.is_available)throw new Error('Archive outcome could not be verified.');
  message('Property archived.');
  await loadProperties();
}
async function toggleContentRecord(kind:ContentKind,id:string,published:boolean){
  if (!staffPreview || !workspaceSessionIsCurrent()) throw new Error(staffDeferredMessage);
  const config=contentConfig[kind];
  const result=await client.from(kind).update({[config.published]:published}).eq('id',id).select('id').single();
  const row=requirePersisted(result,'Content status could not be confirmed.');
  if(row.id!==id)throw new Error('Content status could not be verified.');
  message('Content status updated.');
  await loadContent(kind);
}

let agentRows: AgentDirectoryRow[] = [];
let agentBranchChoices: Array<{id:string;name:string}> = [];
let invitationRows = new Map<string,{invited_at?:string|null;email_confirmed_at?:string|null;last_sign_in_at?:string|null}>();
let agentMutationPending = false;
let agentDirectoryReady = false;

function renderAgents() {
  if (!workspaceSessionIsCurrent() || !agentDirectoryReady) return;
  const search = document.querySelector<HTMLInputElement>('#agent-search')?.value ?? '';
  const access = document.querySelector<HTMLSelectElement>('#agent-access-filter')?.value ?? 'all';
  const rows = filterAgents(agentRows, search, access);
  const count = document.querySelector('#agent-count');
  if (count) count.textContent = `${rows.length} of ${agentRows.length} agents loaded`;
  const target = document.querySelector('#agent-list');
  if (!target) return;
  target.innerHTML = table(['Agent','Branch','Profile','Access','Invitation evidence','Actions'], rows.map(item => {
    const active = item.profile?.is_active;
    const actions = typeof active !== 'boolean' ? '<span>Access unavailable</span>' :
      `<button data-edit-agent="${safeText(item.id)}">Edit</button><button data-toggle-agent-profile="${safeText(item.id)}:${!item.is_published}" ${!active && !item.is_published ? 'disabled' : ''}>${item.is_published?'Hide profile':'Publish profile'}</button><button data-toggle-agent-access="${safeText(item.profile_id)}:${!active}">${active?'Deactivate':'Activate'}</button>`;
    return `<tr><td><b>${safeText(item.name)}</b><br><small>${safeText(item.email)} · ${safeText(item.phone)}</small></td><td>${safeText(item.branch?.name??'Unassigned')}</td><td>${item.is_published?'Public':'Private'}</td><td>${active === true?'Active':active === false?'Inactive':'Unavailable'}</td><td>${safeText(invitationEvidence(invitationRows.get(item.id)))}</td><td>${actions}</td></tr>`;
  }));
}

async function loadAgents() {
  const [agents, branches] = await Promise.all([
    client.from('agents').select('id,profile_id,name,title,email,phone,is_published,branch_id,profile:profiles!agents_profile_id_fkey(is_active)').not('profile_id','is',null).order('name').limit(1000),
    client.from('branches').select('id,name').eq('is_active',true).order('name'),
  ]);
  if (!workspaceSessionIsCurrent()) return;
  if (agents.error || !Array.isArray(agents.data)) {
    agentDirectoryReady = false;
    agentRows = [];
    const target = document.querySelector('#agent-list');
    if (target) target.textContent = 'Agent directory unavailable. Retry this section.';
    const count = document.querySelector('#agent-count');
    if (count) count.textContent = '';
    throw agents.error ?? new Error('Agent directory response unavailable.');
  }
  agentBranchChoices = !branches.error && Array.isArray(branches.data) ? branches.data : [];
  const names = new Map(agentBranchChoices.map(branch => [branch.id, branch.name]));
  agentRows = (agents.data as unknown as Array<AgentDirectoryRow & {branch_id: string | null}>).map(row => ({
    ...row, branch: row.branch_id === null ? null : {name: names.get(row.branch_id) ?? 'Branch name unavailable'},
  }));
  const branchNotice = document.querySelector('#agent-branch-notice');
  if (branchNotice) branchNotice.textContent = branches.error || !Array.isArray(branches.data) ? 'Branch lookup unavailable. Agent contact and access controls remain available.' : '';
  invitationRows = new Map();
  // Optional capability: older hosted databases remain usable.
  const evidence = staffPreview ? await client.rpc('admin_agent_invitation_overview') : null;
  if (!workspaceSessionIsCurrent()) return;
  if (evidence && !evidence.error && Array.isArray(evidence.data)) for (const row of evidence.data) {
    if (typeof row.agent_id === 'string') invitationRows.set(row.agent_id,row);
  }
  agentDirectoryReady = true;
  const branch = document.querySelector<HTMLSelectElement>('#agent-branch');
  if (branch) {
    const previous = branch.value;
    branch.innerHTML = '<option value="">Unassigned</option>' + agentBranchChoices.map(item=>`<option value="${safeText(item.id)}">${safeText(item.name)}</option>`).join('');
    if (Array.from(branch.options).some(option => option.value === previous)) branch.value = previous;
  }
  renderAgents();
}

document.querySelector('#agent-search')?.addEventListener('input', renderAgents);
document.querySelector('#agent-access-filter')?.addEventListener('change', renderAgents);

async function runAgentMutation(button: HTMLButtonElement, operation: () => Promise<void>) {
  if (!workspaceSessionIsCurrent() || agentMutationPending || button.disabled) return;
  agentMutationPending = true;
  button.disabled = true;
  try { await operation(); }
  catch (error) { message(error instanceof Error ? error.message : 'Agent operation could not be confirmed. Refresh before retrying.', 'error'); }
  finally { agentMutationPending = false; button.disabled = false; }
}

async function readAgentAccess(profileId: string) {
  const result = await client.from('profiles').select('id,role,is_active,branch_id').eq('id',profileId).single();
  const row = requirePersisted(result, 'Agent access could not be verified. Refresh before retrying.');
  if (row.id !== profileId || row.role !== 'agent' || typeof row.is_active !== 'boolean') throw new Error('Agent access could not be verified.');
  return row;
}

async function editAgent(id: string) {
  if (!workspaceSessionIsCurrent() || agentMutationPending || document.querySelector('[data-agent-dialog]')) return;
  const agent = await client.from('agents').select('id,profile_id,name,title,email,phone,bio,branch_id').eq('id',id).single();
  if (!workspaceSessionIsCurrent() || document.querySelector('[data-agent-dialog]')) return;
  if (agent.error) throw agent.error;
  if (agent.data.id !== id || !agent.data.profile_id) throw new Error('Agent record could not be verified.');
  const profileId = String(agent.data.profile_id);
  const profile = await readAgentAccess(profileId);
  if (!workspaceSessionIsCurrent() || document.querySelector('[data-agent-dialog]')) return;
  const root = document.querySelector('#protected-workspace');
  if (!root) return;
  const dialog = document.createElement('dialog');
  dialog.dataset.agentDialog = 'true';
  const branchText = profile.branch_id === agent.data.branch_id
    ? agentRows.find(row=>row.id===id)?.branch?.name ?? (profile.branch_id ? 'Branch name unavailable' : 'Unassigned')
    : 'Branch records disagree. Administrator review required.';
  dialog.innerHTML = `<button type="button" data-close-agent-edit>Close</button><p role="status" data-agent-dialog-feedback></p><form class="admin-form" data-agent-edit><fieldset><legend>Edit agent contact profile</legend><label>Name<input name="name" required minlength="2" maxlength="120" value="${safeText(agent.data.name)}"/></label><label>Title<input name="title" maxlength="120" value="${safeText(agent.data.title)}"/></label><label>Public contact email<input name="email" type="email" maxlength="254" value="${safeText(agent.data.email)}"/></label><label>Phone<input name="phone" maxlength="30" value="${safeText(agent.data.phone)}"/></label><label>Biography<textarea name="bio" maxlength="2000">${safeText(agent.data.bio)}</textarea></label><p>Contact email does not change the account sign-in email.</p><button class="button button-yellow" type="submit">Save agent details</button></fieldset></form><p>Branch: ${safeText(branchText)}. Branch reassignment does not change account activation.</p><form class="admin-form" data-agent-branch><fieldset><legend>Reassign branch</legend><label>New branch<select name="branch_id"><option value="">Unassigned</option>${agentBranchChoices.map(item=>`<option value="${safeText(item.id)}" ${item.id===profile.branch_id?'selected':''}>${safeText(item.name)}</option>`).join('')}</select></label><p>Requires migration 030. Existing branch values are checked before saving.</p><button type="submit" class="button button-dark">Save branch assignment</button></fieldset></form>`;
  if (!staffPreview) {
    const assignment = dialog.querySelector('[data-agent-branch]');
    if (assignment) assignment.replaceWith(Object.assign(document.createElement('p'), {textContent: staffDeferredMessage}));
  }
  root.append(dialog);
  const say = (text: string) => { const target=dialog.querySelector('[data-agent-dialog-feedback]'); if (target && workspaceSessionIsCurrent()) target.textContent=text; };
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.addEventListener('cancel',event=>{ if (agentMutationPending) event.preventDefault(); });
  dialog.querySelector('[data-close-agent-edit]')?.addEventListener('click',()=>{ if (!agentMutationPending) dialog.close(); });
  const bind = (selector: string, save: (data: FormData) => Promise<void>) => {
    const form = dialog.querySelector<HTMLFormElement>(selector);
    form?.addEventListener('submit',event=>{
      event.preventDefault();
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (!submit) return;
      const data = new FormData(form);
      void runAgentMutation(submit, async()=>{
        try { await save(data); }
        catch (error) { say(error instanceof Error ? error.message : 'Save could not be confirmed. Refresh before retrying.'); throw error; }
      });
    });
  };
  bind('[data-agent-edit]',async data=>{
    const patch = {name:String(data.get('name')??'').trim(),title:String(data.get('title')??'').trim()||null,email:String(data.get('email')??'').trim()||null,phone:String(data.get('phone')??'').trim()||null,bio:String(data.get('bio')??'').trim()||null};
    if (patch.name.length < 2) throw new Error('Enter an agent name of at least two characters.');
    const result = await client.from('agents').update(patch).eq('id',id).eq('profile_id',profileId).select('id,name,title,email,phone,bio').single();
    const row = requirePersisted(result,'Agent details could not be confirmed.');
    if (!matchesAgentDetails(row,id,patch)) throw new Error('Agent details could not be verified. Refresh before retrying.');
    say('Agent details saved.');
    message('Agent details saved.','success');
    try { await loadAgents(); } catch { say('Agent details saved. Directory refresh failed.'); }
  });
  bind('[data-agent-branch]',async data=>{
    if (!staffPreview) throw new Error(staffDeferredMessage);
    const branchId=String(data.get('branch_id')??'')||null;
    if (!window.confirm('Change the agent branch without changing account access?')) return;
    const result=await client.rpc('admin_reassign_agent_branch',{p_agent:id,p_expected_profile_branch:profile.branch_id,p_expected_agent_branch:agent.data.branch_id,p_branch:branchId});
    if(result.error||!matchesSavedFields(result.data,{id,profile_id:profileId,branch_id:branchId})) throw new Error('Branch reassignment could not be confirmed. Refresh before retrying.');
    dialog.close();
    message('Branch assignment saved.','success');
    await loadAgents();
  });
  dialog.showModal();
}

async function inviteAgent(form: HTMLFormElement) {
  if (!staffPreview) throw new Error('New agent invitations are paused pending secure onboarding verification.');
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!submit) return;
  await runAgentMutation(submit,async()=>{
    const data = new FormData(form);
    const email = String(data.get('email')??'').trim().toLowerCase();
    const fullName = String(data.get('full_name')??'').trim();
    if (fullName.length < 2 || !email) throw new Error('Enter valid agent details.');
    submit.textContent='Sending invitation…';
    try {
      const {data:result,error} = await client.functions.invoke('invite-agent',{body:{email,fullName,title:String(data.get('title')).trim()||undefined,phone:String(data.get('phone')).trim()||undefined,branchId:data.get('branch_id')||null}});
      if (error || !isInvitationReceipt(result)) throw new Error('Invitation creation could not be confirmed. Check the agent directory before retrying.');
      if (!workspaceSessionIsCurrent()) return;
      form.reset();
      message('Invitation creation confirmed. Email delivery and acceptance are not verified.','success');
      try { await Promise.all([loadAgents(),loadDashboard()]); } catch { message('Invitation creation confirmed. Dashboard refresh failed.','info'); }
    } finally { submit.textContent='Send secure invitation'; }
  });
}

type ContentKind='pages'|'articles'|'faqs'|'testimonials'|'branches'|'partners'|'projects';
const contentConfig:Record<ContentKind,{primary:string;slug?:string;secondary?:string;body?:string;published:string}>={pages:{primary:'title',slug:'slug',body:'body',published:'is_published'},articles:{primary:'title',slug:'slug',secondary:'excerpt',body:'body',published:'is_published'},faqs:{primary:'question',body:'answer',published:'is_published'},testimonials:{primary:'name',secondary:'role',body:'quote',published:'is_published'},branches:{primary:'name',slug:'slug',secondary:'email',body:'address',published:'is_active'},partners:{primary:'name',secondary:'website_url',published:'is_published'},projects:{primary:'title',slug:'slug',secondary:'status',body:'description',published:'is_published'}};
let contentKind:ContentKind='pages';
async function loadContent(kind:ContentKind='pages'){if (!staffPreview) { const target=document.querySelector('#content-admin-list'); if(target)target.textContent=staffDeferredMessage; return; }contentKind=kind;const config=contentConfig[kind];const fields=['id',config.primary,config.slug,config.secondary,config.body,config.published,'updated_at'].filter(Boolean).join(',');const{data,error}=await client.from(kind).select(fields).order('updated_at',{ascending:false});if(error)throw error;const target=document.querySelector('#content-admin-list');if(target)target.innerHTML=(data??[]).map((item:any)=>`<article class="content-card"><b>${safeText(item[config.primary])}</b><span> · ${item[config.published]?'Published':'Draft'}</span><button data-edit-content="${item.id}">Edit</button><button data-toggle-content="${kind}:${item.id}:${!item[config.published]}">${item[config.published]?'Unpublish':'Publish'}</button></article>`).join('')||'<p>No records yet.</p>';}
function configureContentForm(){if(!staffPreview)return;const config=contentConfig[contentKind];const form=document.querySelector<HTMLFormElement>('#content-form')!;form.hidden=false;form.reset();(form.elements.namedItem('id') as HTMLInputElement).value='';document.querySelector<HTMLElement>('#content-primary-label')!.firstChild!.textContent=`${config.primary.replace('_',' ')} `;document.querySelector<HTMLElement>('#content-slug-label')!.hidden=!config.slug;document.querySelector<HTMLElement>('#content-secondary-label')!.hidden=!config.secondary;document.querySelector<HTMLElement>('#content-body-label')!.hidden=!config.body;}
async function editContent(id:string){if(!staffPreview || !workspaceSessionIsCurrent())throw new Error(staffDeferredMessage);const config=contentConfig[contentKind];const{data,error}=await client.from(contentKind).select('*').eq('id',id).single();if(error)throw error;configureContentForm();const form=document.querySelector<HTMLFormElement>('#content-form')!;(form.elements.namedItem('id') as HTMLInputElement).value=id;(form.elements.namedItem('primary') as HTMLInputElement).value=data[config.primary]??'';(form.elements.namedItem('slug') as HTMLInputElement).value=config.slug?data[config.slug]??'':'';(form.elements.namedItem('secondary') as HTMLInputElement).value=config.secondary?data[config.secondary]??'':'';(form.elements.namedItem('body') as HTMLTextAreaElement).value=config.body?data[config.body]??'':'';(form.elements.namedItem('published') as HTMLInputElement).checked=Boolean(data[config.published]);}
async function saveContent(form:HTMLFormElement){if(!staffPreview || !workspaceSessionIsCurrent())throw new Error(staffDeferredMessage);const config=contentConfig[contentKind];const data=new FormData(form);const id=String(data.get('id')||'');const payload:Record<string,unknown>={[config.primary]:String(data.get('primary')), [config.published]:data.get('published')==='on'};if(config.slug)payload[config.slug]=String(data.get('slug'));if(config.secondary)payload[config.secondary]=String(data.get('secondary'));if(config.body)payload[config.body]=String(data.get('body'));
  const result=id
    ? await client.from(contentKind).update(payload).eq('id',id).select('id').single()
    : await client.from(contentKind).insert(payload).select('id').single();
  const row=requirePersisted(result,'Content could not be saved.');
  if(id&&row.id!==id)throw new Error('Content save could not be verified.');
  form.hidden=true;message('Content saved.');await loadContent(contentKind);
}

async function loadStaff(){
  if (!staffPreview) {
    const profiles = await client.from('profiles').select('id,full_name,role,is_active,branch_id').in('role',['editor','admin']).order('full_name');
    if (!workspaceSessionIsCurrent()) return;
    if (profiles.error || !Array.isArray(profiles.data)) throw new Error('Staff directory unavailable.');
    const target=document.querySelector('#staff-list');
    if(target) target.innerHTML=table(['Name','Role','Branch','Active'], profiles.data.map(item=>`<tr><td>${safeText(item.full_name)}</td><td>${safeText(item.role)}</td><td>${item.branch_id?'Assigned (name unavailable)':'Unassigned'}</td><td>${item.is_active?'Yes':'No'}</td></tr>`));
    const auditTarget=document.querySelector('#audit-list'); if(auditTarget) auditTarget.textContent=staffDeferredMessage;
    return;
  }
  const[profiles,branches,audit]=await Promise.all([client.from('profiles').select('id,full_name,role,is_active,updated_at,branch:branches(name)').in('role',['editor','admin']).order('full_name'),client.from('branches').select('id,name').eq('is_active',true).order('name'),client.from('audit_logs').select('id,action,table_name,created_at,actor:profiles(full_name)').order('created_at',{ascending:false}).limit(100)]);if(profiles.error)throw profiles.error;if(branches.error)throw branches.error;if(audit.error)throw audit.error;const branchSelect=document.querySelector<HTMLSelectElement>('#staff-branch');if(branchSelect)branchSelect.innerHTML='<option value="">All / unassigned</option>'+branches.data.map((branch)=>`<option value="${branch.id}">${safeText(branch.name)}</option>`).join('');const target=document.querySelector('#staff-list');if(target)target.innerHTML=table(['Name','User ID','Role','Branch','Active'],(profiles.data??[]).map((item:any)=>`<tr><td>${safeText(item.full_name)}</td><td><code>${item.id}</code></td><td>${item.role}</td><td>${safeText(item.branch?.name??'All / unassigned')}</td><td>${item.is_active?'Yes':'No'}</td></tr>`));const auditTarget=document.querySelector('#audit-list');if(auditTarget)auditTarget.innerHTML=table(['Actor','Action','Record type','Time'],(audit.data??[]).map((item:any)=>`<tr><td>${safeText(item.actor?.full_name??'System')}</td><td>${safeText(item.action)}</td><td>${safeText(item.table_name)}</td><td>${new Date(item.created_at).toLocaleString()}</td></tr>`));}

const viewLoaders: Record<string, () => Promise<void>> = { dashboard:loadDashboard, properties:loadProperties, approvals:loadApprovals, agents:loadAgents, enquiries:loadEnquiries, appointments:loadAppointments, verification:loadVerification, ecosystem:loadEcosystem, content:()=>loadContent(), staff:loadStaff, settings:async()=>{} };
const loadingAdminPanels = new Set<string>();
async function loadAdminPanel(panel: string, loader: () => Promise<void>): Promise<void> {
  if (!workspaceSessionIsCurrent() || loadingAdminPanels.has(panel)) return;
  const target = document.querySelector<HTMLElement>(`[data-panel="${panel}"]`);
  if (!target) return;
  loadingAdminPanels.add(panel);
  target.setAttribute('aria-busy', 'true');
  const previous = target.querySelector<HTMLElement>('[data-panel-load-error]');
  previous?.querySelector('button')?.setAttribute('disabled', '');
  try {
    await loader();
    if (workspaceSessionIsCurrent()) previous?.remove();
  } catch {
    if (!workspaceSessionIsCurrent()) return;
    previous?.remove();
    const state = document.createElement('div');
    state.dataset.panelLoadError = 'true';
    state.className = 'portal-state';
    state.setAttribute('role', 'alert');
    const copy = document.createElement('p');
    copy.textContent = 'This section could not be refreshed. Displayed records may be out of date.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'button button-dark';
    retry.textContent = 'Retry section';
    retry.addEventListener('click', () => void loadAdminPanel(panel, loader));
    state.append(copy, retry);
    target.prepend(state);
  } finally {
    loadingAdminPanels.delete(panel);
    if (workspaceSessionIsCurrent()) target.removeAttribute('aria-busy');
  }
}
document.querySelectorAll<HTMLElement>('[data-view]').forEach(button => button.addEventListener('click', () => {
  if (!workspaceSessionIsCurrent()) return;
  const panel = button.dataset.view ?? '';
  document.querySelectorAll('[data-view]').forEach(item => item.classList.toggle('active', item === button));
  document.querySelectorAll<HTMLElement>('[data-panel]').forEach(item => item.hidden = item.dataset.panel !== panel);
  const loader = viewLoaders[panel];
  if (loader) void loadAdminPanel(panel, loader);
}));
document.querySelector('#new-property')?.addEventListener('click', event => { event.preventDefault(); openNewProperty(); });
document.querySelector('#cancel-property')?.addEventListener('click', cancelPropertyEditor);
document.querySelector<HTMLFormElement>('#property-list-filters')?.addEventListener('input', renderPropertyRows);
document.querySelector<HTMLFormElement>('#property-list-filters')?.addEventListener('change', renderPropertyRows);
document.querySelector<HTMLFormElement>('#property-list-filters')?.addEventListener('reset', () => requestAnimationFrame(renderPropertyRows));
document.querySelector('#refresh-admin-previews')?.addEventListener('click', () => void refreshAdminPhotoPreviews());
window.addEventListener('online', () => void refreshAdminPhotoPreviews());
document.querySelector<HTMLFormElement>('#property-form')?.addEventListener('input', updateAdminCompleteness);
document.querySelector<HTMLFormElement>('#property-form')?.addEventListener('change', updateAdminCompleteness);
document.querySelector('#property-form')?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (savingProperty || !workspaceSessionIsCurrent()) return;
  const form = event.currentTarget as HTMLFormElement;
  const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  const intent = submitter?.value === 'publish' ? 'publish' : 'draft';
  const saveError = form.querySelector<HTMLElement>('#admin-property-save-error');
  const progress = form.querySelector<HTMLElement>('#admin-upload-progress');
  if (saveError) saveError.textContent = '';
  if (progress) progress.textContent = '';
  void saveProperty(form, intent).catch(error => {
    if (!workspaceSessionIsCurrent()) return;
    if (progress) progress.textContent = '';
    if (form.hidden) return;
    const detail = error instanceof Error ? error.message : 'Property save could not be confirmed. Check the current listing before retrying.';
    const copy = `${detail} Your editor selections are retained.`;
    if (saveError) saveError.textContent = copy;
    message(copy, 'error');
  });
});
document.querySelector('#property-form')?.querySelectorAll<HTMLInputElement>('input[name="show_on_homepage"],input[name="is_featured"]').forEach(input=>input.addEventListener('change',updateHomepagePlacementSummary));
document.querySelector<HTMLInputElement>('#property-form input[name="images"]')?.addEventListener('change',(event)=>{const input=event.currentTarget as HTMLInputElement;addAdminImages([...(input.files??[])]);input.value='';});
if (!staffPreview) {
  for (const selector of ['#agent-invite-form','#staff-form','#content-form','#new-content','.content-tabs']) {
    const element=document.querySelector<HTMLElement>(selector); if(element) element.hidden=true;
  }
  const notice=document.querySelector('#agent-invitation-notice'); if(notice) notice.textContent='New invitations are paused. Existing authorized agent accounts can continue to sign in.';
  const staffNotice=document.querySelector('#staff-release-notice'); if(staffNotice) staffNotice.textContent='Staff role changes are reserved for a later verified release.';
}
 document.querySelector('#agent-invite-form')?.addEventListener('submit',(event)=>{event.preventDefault();void inviteAgent(event.currentTarget as HTMLFormElement).catch((error)=>message(error.message));});
document.querySelector('#preview-property')?.addEventListener('click',()=>{if(savingProperty||!workspaceSessionIsCurrent())return;const form=document.querySelector<HTMLFormElement>('#property-form')!,data=new FormData(form),dialog=document.createElement('dialog'),primary=adminImages.find(image=>image.isPrimary)??adminImages[0];dialog.innerHTML=`<article class="admin-callout"><button type="button" data-close-admin-preview>Close</button>${primary?`<img src="${safeText(primary.url)}" alt="" style="width:100%;max-height:360px;object-fit:cover"/>`:''}<p class="eyebrow">Listing preview</p><h2>${safeText(String(data.get('title')||'Untitled property'))}</h2><p><b>${safeText(String(data.get('currency')||'ZMW'))} ${safeText(String(data.get('price')||'Price on enquiry'))}</b></p><p>${safeText(String(data.get('description')||'Add a description to preview the listing.'))}</p></article>`;document.querySelector('#protected-workspace')?.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.querySelector('[data-close-admin-preview]')?.addEventListener('click',()=>dialog.close());dialog.showModal();});
document.querySelectorAll<HTMLElement>('[data-jump-view]').forEach(button=>button.addEventListener('click',()=>document.querySelector<HTMLElement>(`[data-view="${button.dataset.jumpView}"]`)?.click()));
document.addEventListener('click',(event)=>{
  const target=event.target as HTMLElement;
  const submission=target.closest<HTMLElement>('[data-save-submission]');
  if(submission){const id=submission.dataset.saveSubmission!,status=document.querySelector<HTMLSelectElement>(`[data-submission-status="${id}"]`)?.value,reviewNotes=document.querySelector<HTMLTextAreaElement>(`[data-submission-notes="${id}"]`)?.value.trim()||null;void saveSubmissionReview(id,status,reviewNotes).catch(error=>message(error.message));}
  const offer=target.closest<HTMLElement>('[data-save-offer]');
  if(offer){const id=offer.dataset.saveOffer!,status=document.querySelector<HTMLSelectElement>(`[data-offer-status="${id}"]`)?.value;void saveOfferStatus(id,status).catch(error=>message(error.message));}
  const edit=target.closest<HTMLElement>('[data-edit-property]');
  if(edit)void editProperty(edit.dataset.editProperty!).catch(error=>message(error.message));
  const preview=target.closest<HTMLElement>('[data-preview-property]');
  if(preview)void previewProperty(preview.dataset.previewProperty!).catch(error=>message(error.message));
  const duplicate=target.closest<HTMLElement>('[data-duplicate-property]');
  if(duplicate)void duplicateProperty(duplicate.dataset.duplicateProperty!).catch(error=>message(error.message));
  const featured=target.closest<HTMLButtonElement>('[data-feature-property]');
  if(featured)void setPropertyFeatured(featured.dataset.featureProperty!,featured.dataset.featured!=='true').catch(error=>message(error.message));
  const archive=target.closest<HTMLElement>('[data-archive-property]');
  if(archive&&confirm('Archive this property?'))void archiveProperty(archive.dataset.archiveProperty!).catch(error=>message(error.message));
    const saveAppointment=target.closest<HTMLElement>('[data-save-appointment]');
    if (saveAppointment) {
      void saveAppointmentChanges(
        saveAppointment as HTMLButtonElement
      ).catch(error => message(error instanceof Error ? error.message : 'Appointment could not be saved.', 'error'));
    }
    const verificationDocument=target.closest<HTMLElement>('[data-verification-document]');
    if(verificationDocument)void openVerificationDocument(verificationDocument.dataset.verificationDocument!).catch(error=>message(error.message));
    const saveVerificationButton=target.closest<HTMLElement>('[data-save-verification]');
    if(saveVerificationButton)void saveVerification(saveVerificationButton.dataset.saveVerification!).catch(error=>message(error.message));
    const contentTab=target.closest<HTMLElement>('[data-content]');
    if(contentTab)void loadAdminPanel('content', () => loadContent(contentTab.dataset.content as ContentKind));
    const editCms=target.closest<HTMLElement>('[data-edit-content]');
    if(editCms)void editContent(editCms.dataset.editContent!).catch(error=>message(error.message));
    const toggle=target.closest<HTMLElement>('[data-toggle-content]');
    if(toggle){const[kind,id,published]=toggle.dataset.toggleContent!.split(':') as [ContentKind,string,string];void toggleContentRecord(kind,id,published==='true').catch(error=>message(error.message));}
  });
document.addEventListener('click',(event)=>{const target=event.target as HTMLElement;const approval=target.closest<HTMLElement>('[data-approval-action]');if(approval){const[id,next]=approval.dataset.approvalAction!.split(':');void updateApproval(id,next as ListingReviewStatus,approval.dataset.approvalVersion||'').catch(error=>message(error.message));}const primary=target.closest<HTMLElement>('[data-admin-primary]');if(primary&&!savingProperty){const index=Number(primary.dataset.adminPrimary);adminImages=adminImages.map((image,position)=>({...image,isPrimary:position===index}));renderAdminImages();}const move=target.closest<HTMLElement>('[data-admin-move]');if(move&&!savingProperty){const[index,direction]=move.dataset.adminMove!.split(':');const from=Number(index),to=direction==='up'?from-1:from+1;if(to>=0&&to<adminImages.length){const[moved]=adminImages.splice(from,1);adminImages.splice(to,0,moved);renderAdminImages();}}
const remove=target.closest<HTMLElement>('[data-admin-remove-image]');if(remove&&!savingProperty){const index=Number(remove.dataset.adminRemoveImage),[image]=adminImages.splice(index,1);if(image?.file)URL.revokeObjectURL(image.url);if(adminImages.length&&!adminImages.some(image=>image.isPrimary))adminImages[0].isPrimary=true;renderAdminImages();}
const profile=target.closest<HTMLButtonElement>('[data-toggle-agent-profile]');
if(profile){const[id,published]=profile.dataset.toggleAgentProfile!.split(':');void runAgentMutation(profile,async()=>{
  const agent=agentRows.find(row=>row.id===id);
  if(!agent || (published==='true' && agent.profile?.is_active!==true))throw new Error('Only an active agent profile can be published.');
  if(published==='true' && !(await readAgentAccess(agent.profile_id)).is_active)throw new Error('Only an active agent profile can be published.');
  if(!workspaceSessionIsCurrent())return;
  const result=await client.from('agents').update({is_published:published==='true'}).eq('id',id).select('id,is_published').single();
  const row=requirePersisted(result,'Agent profile status could not be confirmed.');
  if(row.id!==id||row.is_published!==(published==='true'))throw new Error('Agent profile status could not be verified.');
  message('Agent profile updated.','success');
  await loadAgents();
});}
const access=target.closest<HTMLButtonElement>('[data-toggle-agent-access]');
if(access){const[id,active]=access.dataset.toggleAgentAccess!.split(':');void runAgentMutation(access,async()=>{
  const expected=active==='true';
  const agent=agentRows.find(row=>row.profile_id===id);
  if(!agent || typeof agent.profile?.is_active!=='boolean')throw new Error('Agent access is unavailable. Refresh the directory.');
  if(!window.confirm(expected?'Activate this agent account?':'Deactivate this agent account and hide its public profile?'))return;
  const result=await client.rpc('set_staff_activation',{target_user:id,active:expected});
  if(result.error)throw new Error('Agent access update could not be confirmed.');
  const [profileRow,agentRow]=await Promise.all([readAgentAccess(id),client.from('agents').select('id,profile_id,is_published').eq('id',agent.id).single()]);
  if(profileRow.is_active!==expected||agentRow.error||agentRow.data?.id!==agent.id||agentRow.data?.profile_id!==id||(!expected&&agentRow.data?.is_published!==false))throw new Error('Agent access update could not be verified. Refresh before retrying.');
  message('Agent access updated.','success');
  await loadAgents();
});}});
let draggedAdminImage:number|null=null;document.addEventListener('dragstart',(event)=>{const item=(event.target as HTMLElement).closest<HTMLElement>('[data-admin-image-index]');if(item)draggedAdminImage=Number(item.dataset.adminImageIndex);});document.addEventListener('dragover',(event)=>{if((event.target as HTMLElement).closest('[data-admin-image-index]'))event.preventDefault();});document.addEventListener('drop',(event)=>{const item=(event.target as HTMLElement).closest<HTMLElement>('[data-admin-image-index]');if(savingProperty||!item||draggedAdminImage===null)return;event.preventDefault();const destination=Number(item.dataset.adminImageIndex),[moved]=adminImages.splice(draggedAdminImage,1);adminImages.splice(destination,0,moved);draggedAdminImage=null;renderAdminImages();});
document.addEventListener('click',(event)=>{const button=(event.target as HTMLElement).closest<HTMLElement>('[data-edit-agent]');if(button)void editAgent(button.dataset.editAgent!).catch(error=>message(error.message));});
document.addEventListener('change',(event)=>{
  const target=event.target as HTMLSelectElement;
  if(target.dataset.maintenanceStatus)void (async()=>{
    const result=await client.from('maintenance_requests').update({status:target.value,assigned_to:staffId}).eq('id',target.dataset.maintenanceStatus!).select('id,status').single();
    const row=requirePersisted(result,'Maintenance status could not be confirmed.');
    if(row.id!==target.dataset.maintenanceStatus||row.status!==target.value)throw new Error('Maintenance status could not be verified.');
    message('Maintenance status updated.');
  })().catch(error=>message(error.message));
  if(target.dataset.serviceStatus)void (async()=>{
    const result=await client.from('property_service_requests').update({status:target.value,assigned_to:staffId}).eq('id',target.dataset.serviceStatus!).select('id,status').single();
    const row=requirePersisted(result,'Service status could not be confirmed.');
    if(row.id!==target.dataset.serviceStatus||row.status!==target.value)throw new Error('Service status could not be verified.');
    message('Service status updated.');
  })().catch(error=>message(error.message));
});
document.querySelector('#staff-form')?.addEventListener('submit',async(event)=>{event.preventDefault();if(!staffPreview||!workspaceSessionIsCurrent()){message(staffDeferredMessage);return;}const data=new FormData(event.currentTarget as HTMLFormElement);const userId=String(data.get('user_id'));const access=await client.rpc('set_staff_access',{target_user:userId,target_role:data.get('role'),target_branch:data.get('branch_id')||null,active:data.get('active')==='on'});if(access.error){message('Staff access could not be updated.');return;}message('Staff access updated.');await loadStaff();});
document.querySelector('#new-content')?.addEventListener('click',configureContentForm);document.querySelector('#cancel-content')?.addEventListener('click',()=>{document.querySelector<HTMLFormElement>('#content-form')!.hidden=true;});document.querySelector('#content-form')?.addEventListener('submit',(event)=>{event.preventDefault();void saveContent(event.currentTarget as HTMLFormElement).catch((error)=>message(error.message));});
document.querySelector('#verification-form')?.addEventListener('submit',(event)=>{event.preventDefault();void submitVerification(event.currentTarget as HTMLFormElement).catch((error)=>message(error.message));});
document.addEventListener('submit',(event)=>{
  const form=event.target as HTMLFormElement;
  const milestone=form.dataset.addMilestone;
  if(!milestone)return;
  event.preventDefault();
  if(milestone){const data=new FormData(form),due=String(data.get('due_at')||'');void (async()=>{
    const result=await client.from('transaction_milestones').insert({offer_id:milestone,title:String(data.get('title')),due_at:due?new Date(due).toISOString():null}).select('id').single();
    requirePersisted(result,'Milestone could not be confirmed.');
    message('Milestone added.');
    await loadEcosystem();
  })().catch(error=>message(error.message));}
});

export async function mountAdmin(session: VerifiedAccountSession): Promise<void> {
  staffId = session.user.id;
  const name = document.querySelector('#staff-name');
  if (name) name.textContent = session.profile.full_name;
  const root = document.querySelector<HTMLElement>('#protected-workspace');
  const isCurrent = () => root?.dataset.workspaceSessionValid === 'true'
    && root.dataset.verifiedUserId === session.user.id;
  workspaceSessionIsCurrent = isCurrent;
  crm = createAdminCrm(client, staffId, isCurrent);
  configurePropertyLookups(isCurrent);
  const tasks = [
    { name: 'dashboard', load: loadDashboard },
    { name: 'properties', load: loadProperties },
    { name: 'enquiries', load: loadEnquiries },
    { name: 'lookups', load: loadPropertyOptions },
  ];
  const failures: Record<string, [string, () => Promise<void>]> = {
    dashboard: ['recent-enquiries', loadDashboard],
    properties: ['property-admin-list', loadProperties],
    enquiries: ['enquiry-admin-list', loadEnquiries],
    lookups: ['admin-amenities', loadPropertyOptions],
  };
  window.addEventListener('workspace:ready', () => {
    void loadWorkspacePanels(tasks, panel => {
      const failure = failures[panel];
      if (failure) renderPanelFailure(failure[0], panel, failure[1]);
    }, isCurrent);
  }, { once: true });
}
