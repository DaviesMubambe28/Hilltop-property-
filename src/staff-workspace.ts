import { staffPreview, staffDeferredMessage } from './launch-scope';
import { parsePerformance, rate, validDraftSlug, moveImage, matchesImageOrder, requireContentDraft } from './staff-completion';
import { matchesWorkspaceSearch, matchesSavedFields, followUpState, requireEditorProfile } from './staff-workspace-tools';
import { lusakaLocalToIso } from './lead-submission';
import { lusakaDatetimeLocal } from './lead-submission';
import type { VerifiedAccountSession } from './services/auth';
import { requireSupabase } from './supabase';
import { safeText } from './validation';
import { validatePropertyDraft } from './property-workflow';
import { finalizeDraft, uploadDraftPhotos, recoverDraft, validatePhotoSelection, type ManagedDraftImage } from './services/property-management';
import { dashboardMetric } from './dashboard-metrics';
import { requirePersisted } from './services/mutation-result';
import { resolvePropertyImage } from './services/property-media';
import { canTransitionListing, type ListingReviewStatus } from './property-workflow';
import { loadWorkspacePanels } from './workspace-panels';
import { createLookupTask, renderAmenityChoices, renderLookupSelect, retainLookupValue, clearLookupValidity } from './form-lookups';
import { reportDataFailure } from './data-errors';

const client = requireSupabase();
const expectedRole = document.body.dataset.workspace as 'agent' | 'editor';
const feedback = document.querySelector<HTMLElement>('#workspace-feedback');
let userId = '';
let agentId = '';
let saving = false;
let agentSetupError = false;
let propertyRows: Array<{reference:string;title:string;listing_type:string;review_status:string;review_feedback:string|null;id:string;updated_at:string;created_by:string|null}> = [];
let enquiryRows: Array<{id:string;name:string;email:string;phone:string|null;type:string;status:string;created_at:string;property?:{reference:string;title:string}|null}> = [];
let editorialPending = false;
let workspaceSessionIsCurrent = () => false;
let propertyTypeLookup: ReturnType<typeof createLookupTask<{ id: string; name: string; slug: string }>> | null = null;
let locationLookup: ReturnType<typeof createLookupTask<{ id: string; name: string; province: string | null; parent_id: string | null }>> | null = null;
let amenityLookup: ReturnType<typeof createLookupTask<{ id: string; name: string }>> | null = null;
let workspaceAmenities: Array<{ id: string; name: string }> = [];
let workspaceAmenityIds: string[] = [];

type ManagedImage = ManagedDraftImage;

let managedImages: ManagedImage[] = [];

function message(value: string) {
  if (workspaceSessionIsCurrent() && feedback) feedback.textContent = value;
}

function table(headers: string[], rows: string[]) {
  if (!rows.length) return '<p class="workspace-empty">Nothing to show yet.</p>';
  return `<div class="workspace-table-wrap"><table class="workspace-table"><thead><tr>${headers.map(header => `<th>${header}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function status(value: string) {
  return `<span class="workspace-status" data-status="${safeText(value)}">${safeText(value.replaceAll('_', ' '))}</span>`;
}

function metricValue(result:{count:number|null;error:unknown}):number|null{
  const metric=dashboardMetric(result);
  return metric.state==='available'?metric.value:null;
}

function renderPanelFailure(targetId: string, panel: string, retry: () => Promise<void>) {
  const target = document.getElementById(targetId);
  if (!target) return;
  const state = document.createElement('div');
  state.className = 'workspace-card';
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
    button.disabled = true;
    void retry().catch(() => renderPanelFailure(targetId, panel, retry));
  });
  state.append(copy, button);
  target.replaceChildren(state);
}

function showPanel(name: string) {
  document.querySelectorAll<HTMLElement>('[data-workspace-panel]').forEach(panel => {
    panel.hidden = panel.dataset.workspacePanel !== name;
  });
  document.querySelectorAll<HTMLElement>('[data-workspace-view]').forEach(button => {
    button.classList.toggle('active', button.dataset.workspaceView === name);
  });
  document.querySelector<HTMLElement>(`[data-workspace-panel="${name}"] h1`)?.focus({ preventScroll: true });
}

function renderStats(items: Array<[string, number | null]>) {
  const target = document.querySelector('#workspace-stats');
  if (target) target.innerHTML = items.map(([label, value]) => `<article class="workspace-stat"><b>${value === null ? 'Unavailable' : String(value)}</b><span>${label}</span></article>`).join('');
}

async function loadOverview() {
  if (expectedRole === 'agent') {
    const [drafts, submitted, approved, enquiries] = await Promise.all([
      client.from('properties').select('id', { count: 'exact', head: true }).eq('created_by', userId).eq('review_status', 'draft'),
      client.from('properties').select('id', { count: 'exact', head: true }).eq('created_by', userId).in('review_status', ['submitted', 'under_review']),
      client.from('properties').select('id', { count: 'exact', head: true }).eq('created_by', userId).in('review_status', ['approved', 'published']),
      client.from('enquiries').select('id', { count: 'exact', head: true }).eq('assigned_to', userId).neq('status', 'closed'),
    ]);
    renderStats([
      ['Drafts', metricValue(drafts)],
      ['In review', metricValue(submitted)],
      ['Approved', metricValue(approved)],
      ['Open enquiries', metricValue(enquiries)],
    ]);
    return;
  }
  const [properties, review, pages, articles] = await Promise.all([
    client.from('properties').select('id', { count: 'exact', head: true }),
    client.from('properties').select('id', { count: 'exact', head: true }).in('review_status', ['submitted', 'under_review']),
    client.from('pages').select('id', { count: 'exact', head: true }),
    client.from('articles').select('id', { count: 'exact', head: true }),
  ]);
  renderStats([
    ['Properties', metricValue(properties)],
    ['Awaiting review', metricValue(review)],
    ['Pages', metricValue(pages)],
    ['Articles', metricValue(articles)],
  ]);
}

let reportSequence = 0;
async function loadPerformance() {
  if (!staffPreview) { const target=document.getElementById('workspace-performance'); if(target && workspaceSessionIsCurrent()) target.textContent=staffDeferredMessage; return; }
  if (expectedRole !== 'agent' || !workspaceSessionIsCurrent()) return;
  const target = document.querySelector<HTMLElement>('#workspace-performance');
  const days = Number(document.querySelector<HTMLSelectElement>('#workspace-report-days')?.value ?? '30');
  if (!target) return;
  const sequence = ++reportSequence;
  target.textContent = 'Loading report…';
  try {
    const result = await client.rpc('agent_performance_report', {p_days:days});
    if (sequence !== reportSequence || !workspaceSessionIsCurrent()) return;
    if (result.error) throw result.error;
    const r = parsePerformance(result.data,days);
    const items = [['Current portfolio',r.portfolio],['Currently published and available',r.published],['Assigned enquiries received',r.enquiries],['Currently qualified enquiries',r.qualified],['Currently closed enquiries',r.closed],['Qualification share (excluding spam)',rate(r.qualified,r.enquiries-r.spam)],['Assigned viewing requests received',r.viewings],['Completed viewings',r.completed_viewings],['Viewing completion share',rate(r.completed_viewings,r.viewings)],['Assigned follow-ups created',r.follow_ups],['Completed follow-ups',r.completed_follow_ups],['Follow-up completion share',rate(r.completed_follow_ups,r.follow_ups)]];
    target.innerHTML = `<div class="workspace-stats">${items.map(([label,value])=>`<article class="workspace-stat"><b>${safeText(String(value))}</b><span>${safeText(String(label))}</span></article>`).join('')}</div>`;
  } catch {
    if(sequence===reportSequence&&workspaceSessionIsCurrent()) renderPanelFailure('workspace-performance','performance',loadPerformance);
  }
}
document.querySelector('#workspace-report-days')?.addEventListener('change',()=>void loadPerformance());

async function loadProperties() {
  propertyRows=[];
  let query = client.from('properties').select('id,reference,title,slug,listing_type,status,review_status,review_feedback,updated_at,created_by').order('updated_at', { ascending: false });
  if (expectedRole === 'agent') {
    requireAgentViewingAccess();
    query = query.or(`created_by.eq.${userId},agent_id.eq.${agentId}`);
  }
  const result = await query;
  if (result.error) {
    reportDataFailure('staff properties', result);
    throw new Error('Properties could not be loaded. Please retry.');
  }
  if (!workspaceSessionIsCurrent()) return;
  propertyRows = result.data ?? [];
  renderPropertyRows();
}

function renderPropertyRows() {
  const search = document.querySelector<HTMLInputElement>('#workspace-property-search')?.value ?? '';
  const filter = document.querySelector<HTMLSelectElement>('#workspace-property-status')?.value ?? '';
  const selected=propertyRows.filter(item=>(!filter||item.review_status===filter)&&matchesWorkspaceSearch([item.reference,item.title,item.listing_type],search));
  const count=document.querySelector('#workspace-property-count');
  if(count) count.textContent=`${selected.length} of ${propertyRows.length} loaded properties`;
  const rows = selected.map(item => `<tr><td><b>${safeText(item.reference)}</b><br><small>${safeText(item.listing_type)}</small></td><td>${safeText(item.title)}${item.review_feedback ? `<br><small>${safeText(item.review_feedback)}</small>` : ''}</td><td>${status(item.review_status)}</td><td>${new Date(item.updated_at).toLocaleDateString('en-ZM')}</td><td>${expectedRole === 'agent' && item.created_by===userId && ['draft', 'changes_requested'].includes(item.review_status) ? `<button data-edit-workspace-property="${item.id}">Edit</button>` : expectedRole === 'editor' && ['submitted','under_review','changes_requested'].includes(item.review_status) ? `<button data-edit-editor-property="${item.id}">Edit content</button>` : '<span>Read only</span>'}</td></tr>`);
  const target = document.querySelector('#workspace-properties');
  if (target) target.innerHTML = table(['Reference', 'Property', 'Approval status', 'Updated', 'Action'], rows);
}

function configureWorkspaceLookups(isCurrent: () => boolean) {
  const typeSelect = document.querySelector<HTMLSelectElement>('#workspace-property-type');
  const locationSelect = document.querySelector<HTMLSelectElement>('#workspace-location');
  const amenities = document.querySelector<HTMLElement>('#workspace-amenity-options');
  if (!typeSelect || !locationSelect || !amenities) throw new Error('Property lookup controls are missing.');
  if (!amenities.dataset.lookupListener) {
    amenities.addEventListener('change', () => {
      workspaceAmenityIds = Array.from(amenities.querySelectorAll<HTMLInputElement>('input[name="amenity"]:checked'))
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
    'agent property types', 'Property types', 'workspace-property-type-state', 'retry-workspace-property-types',
    () => client.from('property_types').select('id,name,slug').order('name'),
    rows => { renderLookupSelect(typeSelect, rows, 'Select property type', row => row.name); },
  );
  locationLookup = makeTask(
    'agent locations', 'Locations', 'workspace-location-state', 'retry-workspace-locations',
    () => client.from('locations').select('id,name,province,parent_id').eq('is_published', true).order('name'),
    rows => {
      renderLookupSelect(locationSelect, rows, 'Select a city or neighbourhood', row => {
        const locality = row.parent_id ? `— ${row.name}` : row.name;
        return row.province ? `${locality}, ${row.province}` : locality;
      });
    },
  );
  amenityLookup = makeTask(
    'agent amenities', 'Amenities', 'workspace-amenities-state', 'retry-workspace-amenities',
    () => client.from('amenities').select('id,name').order('name'),
    rows => {
      workspaceAmenities = rows;
      workspaceAmenityIds = renderAmenityChoices(amenities, rows, workspaceAmenityIds);
    },
  );
}

async function loadOptions() {
  if (!propertyTypeLookup || !locationLookup || !amenityLookup) {
    throw new Error('Property lookups are not initialized.');
  }
  await Promise.all([propertyTypeLookup.run(), locationLookup.run(), amenityLookup.run()]);
}

function renderImages() {
  const target = document.querySelector('#workspace-image-previews');
  if (!target) return;
  target.innerHTML = managedImages.map((image, index) => `<figure class="image-preview ${image.isPrimary ? 'is-primary' : ''}" draggable="true" data-image-index="${index}"><img src="${safeText(image.url)}" alt="Property photograph preview ${index + 1}"/><figcaption><span>${image.isPrimary ? 'Primary photograph' : `Photograph ${index + 1}`}</span><span>${image.uploadState==='uploaded'?'Uploaded':image.uploadState==='uploading'?'Uploading…':image.uploadState==='failed'?'Upload needs retry':'Ready to upload'}</span><button type="button" data-set-primary="${index}">Make primary</button><button type="button" data-move-image="${index}:up" ${index===0?'disabled':''}>Move up</button><button type="button" data-move-image="${index}:down" ${index===managedImages.length-1?'disabled':''}>Move down</button><button type="button" data-remove-image="${index}">Remove</button></figcaption></figure>`).join('');
}

function addSelectedImages(files: File[]) {
  try {
    validatePhotoSelection(managedImages.length, files);
  } catch (error) {
    message(error instanceof Error ? error.message : 'Photograph selection is invalid.');
    return;
  }
  managedImages.push(...files.map((file, index) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file), isPrimary: managedImages.length === 0 && index === 0 })));
  const status=document.querySelector<HTMLElement>('#workspace-upload-progress');
  if(status)status.textContent=`${managedImages.length} of 30 photographs selected.`;
  renderImages();
}

async function editProperty(id: string) {
  const [property, images, amenities] = await Promise.all([
    client.from('properties').select('*').eq('id', id).single(),
    client.from('property_images').select('id,storage_path,is_primary,position').eq('property_id', id).order('position'),
    client.from('property_amenities').select('amenity_id').eq('property_id', id),
  ]);
  if (property.error || images.error || amenities.error) throw property.error ?? images.error ?? amenities.error;
  const form = document.querySelector<HTMLFormElement>('#workspace-property-form')!;
  managedImages.forEach(image=>{if(image.file)URL.revokeObjectURL(image.url);});
  form.reset();
  const lookupFields = new Set(['property_type_id', 'location_id']);
  Object.entries(property.data).forEach(([key, value]) => {
    if (lookupFields.has(key)) return;
    const field = form.elements.namedItem(key) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
    if (field) field.value = value == null ? '' : String(value);
  });
  retainLookupValue(document.querySelector<HTMLSelectElement>('#workspace-property-type')!, String(property.data.property_type_id??''), 'Saved property type');
  retainLookupValue(document.querySelector<HTMLSelectElement>('#workspace-location')!, String(property.data.location_id??''), 'Saved location');
  workspaceAmenityIds=amenities.data.map(item=>item.amenity_id);
  workspaceAmenityIds=renderAmenityChoices(document.querySelector<HTMLElement>('#workspace-amenity-options')!,workspaceAmenities,workspaceAmenityIds);
  const versionField=form.elements.namedItem('version') as HTMLInputElement|null;
  if(versionField) versionField.value=String(property.data.updated_at);
  managedImages=await Promise.all(images.data.map(async image=>{
    let url='';
    try { url=await resolvePropertyImage(image.storage_path); } catch { url='/assets/brand/hilltop-logo.png'; }
    return {id:image.id,storagePath:image.storage_path,url,isPrimary:image.is_primary,uploadState:'uploaded' as const};
  }));
  renderImages();
  showPanel('property-form');
  document.querySelector('#workspace-property-title')!.textContent = 'Edit property';
}

async function saveProperty(form: HTMLFormElement, intent: 'draft' | 'submitted') {
  if (saving) return;
  if(!workspaceSessionIsCurrent())throw new Error('Your verified session changed. Sign in again before saving.');
  const typeSelect=document.querySelector<HTMLSelectElement>('#workspace-property-type')!;
  const locationSelect=document.querySelector<HTMLSelectElement>('#workspace-location')!;
  const id=String(new FormData(form).get('id')??'');
  if(!propertyTypeLookup?.hasRows()||!locationLookup?.hasRows())throw new Error('Load property types and locations before saving this property.');
  if(!typeSelect.checkValidity()||!locationSelect.checkValidity()){
    typeSelect.reportValidity();
    locationSelect.reportValidity();
    throw new Error('Choose an available property type and location before saving.');
  }
  if(id&&workspaceAmenityIds.length&&!amenityLookup?.hasRows())throw new Error('Retry the amenities lookup before saving; saved amenity selections are being preserved.');
  if(!form.checkValidity()){
    form.reportValidity();
    throw new Error('Correct the highlighted property fields before saving.');
  }
  saving = true;
  form.setAttribute('aria-busy', 'true');
  const submitButtons=Array.from(form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'));
  submitButtons.forEach(button=>button.disabled=true);
  try {
    const data = new FormData(form);
    const price = data.get('price') ? Number(data.get('price')) : null;
    const draft = {
      reference: String(data.get('reference') ?? ''), title: String(data.get('title') ?? ''), slug: String(data.get('slug') ?? ''),
      listingType: String(data.get('listing_type') ?? ''), propertyTypeId: String(data.get('property_type_id') ?? ''), locationId: String(data.get('location_id') ?? ''),
      price, currency: String(data.get('currency') ?? 'ZMW'), description: String(data.get('description') ?? ''),
    };
    validatePropertyDraft(draft);
    const payload = {
      reference: draft.reference.trim(), title: draft.title.trim(), slug: draft.slug,
      listing_type: draft.listingType, property_type_id: draft.propertyTypeId, location_id: draft.locationId,
      price, currency: draft.currency, summary: String(data.get('summary') ?? '').trim(), description: draft.description.trim(),
      bedrooms: data.get('bedrooms') ? Number(data.get('bedrooms')) : null,
      bathrooms: data.get('bathrooms') ? Number(data.get('bathrooms')) : null,
      parking_spaces: data.get('parking_spaces') ? Number(data.get('parking_spaces')) : null,
      floor_size: data.get('floor_size') ? Number(data.get('floor_size')) : null,
      land_size: data.get('land_size') ? Number(data.get('land_size')) : null,
      land_unit: data.get('land_size') ? String(data.get('land_unit') || 'sqm') : null,
      agent_id: agentId, status: 'draft', is_available: false,
    };
    let propertyId=id;
    let savedVersion=String(data.get('version')??'');
    if(propertyId){
      if(savedVersion){
        const saved=await client.from('properties').update(payload).eq('id',propertyId).eq('updated_at',savedVersion).select('id,updated_at,review_status').single();
        const row=requirePersisted(saved,'Draft update could not be confirmed.');
        propertyId=row.id;savedVersion=row.updated_at;
      }else{
        const row=await recoverDraft(propertyId,userId,{...payload,created_by:userId,review_status:'draft'});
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
      const row=await recoverDraft(propertyId,userId,{...payload,created_by:userId,review_status:'draft'});
      savedVersion=row.updated_at;
    }
    if (!workspaceSessionIsCurrent()) return;
    const idField=form.elements.namedItem('id') as HTMLInputElement|null;
    const versionField=form.elements.namedItem('version') as HTMLInputElement|null;
    if(idField) idField.value=propertyId;
    if(versionField) versionField.value=savedVersion;
    const progress=document.querySelector<HTMLElement>('#workspace-upload-progress');
    const photos=await uploadDraftPhotos(propertyId,managedImages,draft.title,(completed,total)=>{if(progress)progress.textContent=`${completed} of ${total} photographs uploaded.`;renderImages();});
    if (!workspaceSessionIsCurrent()) return;
    const result=await finalizeDraft(propertyId,savedVersion,data.getAll('amenity').map(String),photos,intent==='submitted');
    if (!workspaceSessionIsCurrent()) return;
    if(versionField) versionField.value=result.version;
    message(result.review_state==='submitted'?'Property submitted for administrator review.':'Draft saved.');
    form.reset();
    managedImages = [];
    workspaceAmenityIds=[];
    renderImages();
    await Promise.all([loadOverview(), loadProperties()]);
    showPanel('properties');
  } finally {
    saving = false;
    form.removeAttribute('aria-busy');
    submitButtons.forEach(button=>button.disabled=false);
  }
}

async function loadEnquiries() {
  requireAgentViewingAccess();
  enquiryRows=[];
  const result = await client.from('enquiries').select('id,name,email,phone,type,status,created_at,property:properties(reference,title)').eq('assigned_to', userId).order('created_at', { ascending: false });
  if (result.error) throw result.error;
  if (!workspaceSessionIsCurrent()) return;
  enquiryRows = result.data as unknown as typeof enquiryRows;
  renderEnquiryRows();
}
function renderEnquiryRows() {
  const search=document.querySelector<HTMLInputElement>('#workspace-enquiry-search')?.value??'';
  const target = document.querySelector('#workspace-enquiries');
  if (target) target.innerHTML = table(['Customer', 'Property', 'Type', 'Status', 'Received'], enquiryRows.filter(item=>matchesWorkspaceSearch([item.name,item.email,item.phone,item.status,item.property?.reference,item.property?.title],search)).map(item => `<tr><td>${safeText(item.name)}<br><small>${safeText(item.email)} · ${safeText(item.phone ?? 'No phone')}</small></td><td>${safeText(item.property?.reference ?? 'General')}<br><small>${safeText(item.property?.title ?? '')}</small></td><td>${safeText(item.type)}</td><td>${status(item.status)}</td><td>${new Date(item.created_at).toLocaleDateString('en-ZM')}</td></tr>`));
}

async function loadFollowUps() {
  requireAgentViewingAccess();
  const result=await client.from('follow_ups').select('id,due_at,completed_at,outcome,enquiry:enquiries!inner(id,assigned_to,name)').eq('staff_id',userId).eq('enquiry.assigned_to',userId).order('due_at').limit(100);
  if(result.error) throw result.error;
  if(!workspaceSessionIsCurrent()) return;
  const target=document.querySelector('#workspace-follow-ups');
  if(target) target.innerHTML=table(['Customer','Due (CAT)','Status','Outcome'],(result.data??[]).map(item=>`<tr><td>${safeText((item.enquiry as unknown as {name?:string}|null)?.name??'Assigned enquiry')}</td><td>${safeText(new Date(item.due_at).toLocaleString('en-ZM',{timeZone:'Africa/Lusaka'}))}</td><td>${safeText(followUpState(item.completed_at,item.due_at))}</td><td>${safeText(item.outcome??'—')}</td></tr>`));
}

async function loadStaffNotifications() {
  if (!workspaceSessionIsCurrent()) return;
  const result=await client.from('system_notifications').select('id,title,body,read_at,created_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(50);
  if(result.error)throw result.error;
  if(!workspaceSessionIsCurrent())return;
  const target=document.querySelector('#workspace-notifications');
  if(target)target.innerHTML=table(['Notification','Received','State'],(result.data??[]).map(item=>`<tr><td><b>${safeText(item.title)}</b><br>${safeText(item.body)}</td><td>${safeText(new Date(item.created_at).toLocaleString('en-ZM',{timeZone:'Africa/Lusaka'}))}</td><td>${item.read_at?'Read':'Unread'}</td></tr>`));
}

async function loadEditorialActivity() {
  if (!staffPreview) { const target=document.getElementById('workspace-activity'); if(target && workspaceSessionIsCurrent()) target.textContent=staffDeferredMessage; return; }
  if(expectedRole!=='editor'||!workspaceSessionIsCurrent())return;
  const result=await client.rpc('editor_recent_activity');
  if(result.error)throw result.error;
  if(!workspaceSessionIsCurrent())return;
  const target=document.querySelector('#workspace-activity');
  if(target)target.innerHTML=table(['Action','Record type','Time'],(Array.isArray(result.data)?result.data:[]).map(item=>`<tr><td>${safeText(String(item.action).replaceAll('_',' '))}</td><td>${safeText(item.table_name)}</td><td>${safeText(new Date(item.created_at).toLocaleString('en-ZM',{timeZone:'Africa/Lusaka'}))}</td></tr>`));
}

async function loadEditorProfile() {
  const profileId = userId;
  const result = await client.from('profiles').select('id,full_name,phone').eq('id',profileId).single();
  if (!workspaceSessionIsCurrent() || userId !== profileId) return;
  const row = requireEditorProfile(requirePersisted<unknown>(result, 'Profile unavailable.'), profileId);
  const form=document.querySelector<HTMLFormElement>('#workspace-editor-profile');
  if(form && form.dataset.loaded!=='true') {
    (form.elements.namedItem('full_name') as HTMLInputElement).value=row.full_name??'';
    (form.elements.namedItem('phone') as HTMLInputElement).value=row.phone??'';
    form.dataset.loaded='true';
  }
}

type AgentViewingAppointment = {
  id: string;
  property_reference: string | null;
  property_title: string | null;
  name: string;
  email: string;
  phone: string | null;
  mode: string;
  status: string;
  preferred_start: string;
  proposed_start: string | null;
  duration_minutes: number;
  updated_at: string;
};

const viewingTransitions: Record<string, string[]> = {
  requested: ['requested', 'confirmed', 'proposed', 'rejected', 'cancelled'],
  proposed: ['proposed', 'confirmed', 'rejected', 'cancelled'],
  confirmed: ['confirmed', 'proposed', 'cancelled', 'completed'],
  rejected: ['rejected'],
  cancelled: ['cancelled'],
  completed: ['completed'],
};

function requireAgentViewingAccess() {
  if (
    expectedRole !== 'agent' ||
    !userId ||
    agentSetupError ||
    !workspaceSessionIsCurrent()
  ) {
    throw new Error('An active verified agent account is required.');
  }
}

async function loadAgentAppointments() {
  requireAgentViewingAccess();

  const currentUser = userId;
  const target = document.querySelector<HTMLElement>(
    '#workspace-appointments'
  );

  if (!target) return;

  target.textContent = 'Loading assigned viewing appointments...';
  target.setAttribute('aria-busy', 'true');

  try {
    const result = await client.rpc(
      'agent_list_viewing_appointments'
    );

    if (
      !workspaceSessionIsCurrent() ||
      userId !== currentUser
    ) return;

    if (result.error) {
      reportDataFailure('agent viewing appointments', result);
      throw new Error('Viewing appointments could not be loaded.');
    }

    if (!Array.isArray(result.data)) {
      throw new Error('Invalid viewing appointment response.');
    }

    const appointments = result.data as AgentViewingAppointment[];

    if (!appointments.length) {
      target.innerHTML =
        '<p class="workspace-empty">No viewing appointments have been assigned to you.</p>';
      return;
    }

    const rows = appointments.map(item => {
      const id = safeText(item.id);

      const closed = [
        'rejected', 'cancelled', 'completed'
      ].includes(item.status);

      const choices = (
        viewingTransitions[item.status] ?? [item.status]
      ).filter(next => {
        if (next !== 'completed') return true;
        return new Date(
          item.proposed_start ?? item.preferred_start
        ).getTime() <= Date.now();
      });

      const options = choices.map(next =>
        `<option value="${safeText(next)}"
          ${next === item.status ? 'selected' : ''}>
          ${safeText(next.charAt(0).toUpperCase() + next.slice(1))}
        </option>`
      ).join('');

      const preferred = new Date(item.preferred_start)
        .toLocaleString('en-GB', {
          timeZone: 'Africa/Lusaka',
        });

      const proposed = item.proposed_start
        ? new Date(item.proposed_start).toLocaleString(
            'en-GB', { timeZone: 'Africa/Lusaka' }
          )
        : null;

      const controls = closed
        ? '<span>Closed appointment</span>'
        : `<label>
            Appointment status
            <select data-agent-viewing-status="${id}">
              ${options}
            </select>
          </label>
          <label>
            Alternative time (CAT)
            <input type="datetime-local"
              data-agent-viewing-time="${id}"
              data-original="${safeText(item.proposed_start ?? '')}"
              value="${item.proposed_start
                ? lusakaDatetimeLocal(item.proposed_start)
                : ''}"
            />
          </label>
          <button type="button"
            class="button button-dark"
            data-save-agent-viewing="${id}"
            data-version="${safeText(item.updated_at)}"
            data-current-status="${safeText(item.status)}">
            Save changes
          </button>`;

      return `<tr>
        <td>
          <b>${safeText(item.property_reference ?? 'Property')}</b><br>
          ${safeText(item.property_title ?? 'Property unavailable')}
          <br><small>Reference: ${safeText(item.id.slice(0, 8))}</small>
        </td>
        <td>
          ${safeText(item.name)}<br>
          <small>${safeText(item.email)}</small><br>
          <small>${safeText(item.phone ?? 'No phone supplied')}</small>
        </td>
        <td>
          ${safeText(item.mode === 'physical' ? 'In person' : item.mode)}
        </td>
        <td>
          <b>Requested:</b><br>
          ${safeText(preferred)} CAT
          ${proposed
            ? `<br><b>Alternative:</b><br>${safeText(proposed)} CAT`
            : ''}
          <br><small>${safeText(String(item.duration_minutes))} minutes</small>
        </td>
        <td>${status(item.status)}</td>
        <td>${controls}</td>
      </tr>`;
    });

    target.innerHTML = table(
      ['Property', 'Customer', 'Mode', 'Viewing time', 'Status', 'Manage'],
      rows
    );
  } finally {
    target.removeAttribute('aria-busy');
  }
}

async function saveAgentViewing(button: HTMLButtonElement) {
  requireAgentViewingAccess();

  if (button.disabled) return;

  const currentUser = userId;
  const id = button.dataset.saveAgentViewing;
  const version = button.dataset.version;
  const row = button.closest('tr');

  if (!id || !version || !row) {
    throw new Error('Refresh the appointment list and retry.');
  }

  const next = row.querySelector<HTMLSelectElement>(
    '[data-agent-viewing-status]'
  )?.value;

  const dateInput = row.querySelector<HTMLInputElement>(
    '[data-agent-viewing-time]'
  );

  if (!next || !dateInput) {
    throw new Error('Appointment details are incomplete.');
  }

  if (next === 'proposed' && !dateInput.value) {
    throw new Error('Provide an alternative viewing time.');
  }

  if (
    next === 'confirmed' &&
    button.dataset.currentStatus === 'proposed' &&
    !window.confirm('Has the customer agreed to the proposed viewing time?')
  ) return;

  const proposedStart =
    dateInput.value === dateInput.defaultValue
      ? dateInput.dataset.original || null
      : dateInput.value
        ? lusakaLocalToIso(dateInput.value)
        : null;

  button.disabled = true;
  button.textContent = 'Saving...';

  try {
    const result = await client.rpc(
      'agent_update_viewing_appointment',
      {
        p_appointment_id: id,
        p_status: next,
        p_proposed_start: proposedStart,
        p_expected_updated_at: version,
      }
    );

    if (
      !workspaceSessionIsCurrent() ||
      currentUser !== userId
    ) return;

    if (result.error) {
      if (result.error.code === '40001') {
        await loadAgentAppointments();
        throw new Error('Appointment changed. Review the refreshed details.');
      }

      if (result.error.code === '23P01') {
        throw new Error('You already have a conflicting confirmed appointment.');
      }

      if (result.error.code === '42501') {
        await loadAgentAppointments();
        throw new Error('This appointment is no longer available to you.');
      }

      throw new Error(result.error.message);
    }

    const saved = result.data;

    if (
      !saved ||
      saved.id !== id ||
      saved.status !== next ||
      typeof saved.updated_at !== 'string'
    ) {
      throw new Error('Appointment update could not be verified.');
    }

    const savedTime = saved.proposed_start
      ? Date.parse(saved.proposed_start)
      : null;

    const expectedTime = proposedStart
      ? Date.parse(proposedStart)
      : null;

    if (savedTime !== expectedTime) {
      throw new Error('Saved viewing time could not be verified.');
    }

    try {
      await loadAgentAppointments();
      if (workspaceSessionIsCurrent()) {
        message('Viewing appointment saved successfully.');
      }
    } catch {
      if (workspaceSessionIsCurrent()) {
        message('Appointment saved. Reload Viewings to refresh the list.');
        renderPanelFailure(
          'workspace-appointments',
          'appointments',
          loadAgentAppointments
        );
      }
    }
  } finally {
    button.disabled = false;
    button.textContent = 'Save changes';
  }
}
async function loadProfile() {
  requireAgentViewingAccess();
  const result = await client.from('agents').select('name,title,phone,bio').eq('profile_id', userId).single();
  if (result.error) throw result.error;
  const form = document.querySelector<HTMLFormElement>('#workspace-profile-form');
  if (!form) return;
  Object.entries(result.data).forEach(([key, value]) => {
    const field = form.elements.namedItem(key) as HTMLInputElement | HTMLTextAreaElement | null;
    if (field) field.value = value ?? '';
  });
}

async function loadReviewQueue() {
  const result = await client.from('properties').select('id,reference,title,review_status,review_feedback,updated_at,agent:agents(name)').in('review_status', ['submitted', 'under_review', 'changes_requested']).order('updated_at');
  if (result.error) throw result.error;
  const target = document.querySelector('#workspace-review');
  if (target) target.innerHTML = table(['Property', 'Agent', 'Status', 'Editorial review'], result.data.map((item: any) => {
    const current=item.review_status as ListingReviewStatus;
    const choices:ListingReviewStatus[]=(['under_review','changes_requested'] as ListingReviewStatus[]).filter(next=>canTransitionListing('editor',current,next));
    const buttons=choices.map(next=>`<button data-editor-review="${item.id}:${next}" data-editor-review-version="${safeText(item.updated_at)}">${next==='under_review'?'Start review':'Request changes'}</button>`).join('');
    return `<tr><td><b>${safeText(item.reference)}</b><br>${safeText(item.title)}</td><td>${safeText(item.agent?.name ?? 'Unassigned')}</td><td>${status(current)}</td><td><textarea data-editor-feedback="${item.id}" maxlength="4000" aria-label="Review feedback for ${safeText(item.title)}">${safeText(item.review_feedback ?? '')}</textarea><br>${buttons}</td></tr>`;
  }));
}

async function loadContent() {
  if (!staffPreview) { const target=document.getElementById('workspace-content'); if(target && workspaceSessionIsCurrent()) target.textContent=staffDeferredMessage; return; }
  const [pages, articles] = await Promise.all([
    client.from('pages').select('id,title,slug,is_published,updated_at').order('updated_at', { ascending: false }).limit(20),
    client.from('articles').select('id,title,slug,is_published,updated_at').order('updated_at', { ascending: false }).limit(20),
  ]);
  if (pages.error || articles.error) throw pages.error ?? articles.error;
  const rows = [...pages.data.map(item => ({ ...item, kind: 'pages' })), ...articles.data.map(item => ({ ...item, kind: 'articles' }))]
    .map(item => `<tr><td>${safeText(item.kind === 'pages' ? 'Page' : 'Article')}</td><td><b>${safeText(item.title)}</b><br><small>/${safeText(item.slug)}</small></td><td>${item.is_published ? 'Published' : 'Draft'}</td><td>${item.is_published!==false?'Read only':`<button data-editor-draft="${safeText(item.kind)}:${safeText(item.id)}">Edit draft</button>`}</td></tr>`);
  const target = document.querySelector('#workspace-content');
  if (target && workspaceSessionIsCurrent()) target.innerHTML = '<div class="workspace-card"><button type="button" data-new-cms="pages">New page draft</button> <button type="button" data-new-cms="articles">New article draft</button><p>Latest 20 of each type. Drafts do not publish automatically.</p></div>'+table(['Type', 'Content', 'Status', 'Action'], rows);
}

async function loadMedia() {
  const result = await client.from('property_images').select('id,property_id,storage_path,alt_text,position,property:properties(reference,title,status,review_status)').order('created_at', { ascending: false }).limit(60);
  if (result.error) throw result.error;
  const target = document.querySelector('#workspace-media');
  if (!target) return;
  if (!result.data.length) { target.innerHTML='<p class="workspace-empty">No property media has been uploaded.</p>'; return; }
  target.innerHTML=`<div class="image-order">${result.data.map((item:any)=>`<figure class="image-preview"><img data-storage-path="${safeText(item.storage_path)}" alt="${safeText(item.alt_text)}" loading="lazy"/><figcaption><b>${safeText(item.property?.reference??'Property')}</b><span>${safeText(item.property?.title??'')}</span><span>Alt text: ${safeText(item.alt_text||'Missing')}</span>${staffPreview&&item.property?.status!=='published'&&['submitted','under_review','changes_requested'].includes(item.property?.review_status)?`<button data-editor-alt="${safeText(item.id)}" data-current-alt="${safeText(item.alt_text)}">Edit alternative text</button><button type="button" data-editor-gallery="${safeText(item.property_id)}">Reorder gallery</button>`:''}</figcaption></figure>`).join('')}</div>`;
  void Promise.all(Array.from(target.querySelectorAll<HTMLImageElement>('img[data-storage-path]')).map(async image=>{
    try { image.src=await resolvePropertyImage(image.dataset.storagePath||''); } catch { image.removeAttribute('src'); image.hidden=true; }
  }));
}

function showPreview() {
  if (!workspaceSessionIsCurrent()) return;
  const form = document.querySelector<HTMLFormElement>('#workspace-property-form')!;
  const data = new FormData(form);
  const primary = managedImages.find(image => image.isPrimary) ?? managedImages[0];
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-preview';
  dialog.innerHTML = `<article class="workspace-card"><button type="button" data-close-preview aria-label="Close preview">Close</button>${primary ? `<img src="${safeText(primary.url)}" alt="" style="width:100%;max-height:360px;object-fit:cover"/>` : ''}<p class="eyebrow">Listing preview</p><h2>${safeText(String(data.get('title') || 'Untitled property'))}</h2><p><b>${safeText(String(data.get('currency') || 'ZMW'))} ${safeText(String(data.get('price') || 'Price on enquiry'))}</b></p><p>${safeText(String(data.get('description') || 'Add a description to preview the listing.'))}</p></article>`;
  const protectedRoot = document.getElementById('protected-workspace');
  if (!workspaceSessionIsCurrent() || !protectedRoot) return;
  protectedRoot.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('[data-close-preview]')?.addEventListener('click', () => dialog.close());
  dialog.showModal();
}

async function editPropertyContent(id: string) {
  if (!workspaceSessionIsCurrent()) return;
  const result = await client.from('properties').select('id,title,summary,description,review_status,updated_at').eq('id', id).single();
  if (!workspaceSessionIsCurrent()) return;
  if (result.error) throw result.error;
  if(!['submitted','under_review','changes_requested'].includes(result.data.review_status)){
    throw new Error('This listing is not in an editable review state.');
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-preview';
  dialog.innerHTML = `<form class="workspace-form workspace-card" data-editor-property-form="${result.data.id}"><button type="button" data-close-preview>Close</button><h2>Property content</h2><p>${status(result.data.review_status)}</p><label>Title<input name="title" required minlength="5" maxlength="180" value="${safeText(result.data.title)}"/></label><label class="full">Summary<textarea name="summary" maxlength="500">${safeText(result.data.summary)}</textarea></label><label class="full">Description<textarea name="description" required minlength="20" maxlength="10000">${safeText(result.data.description)}</textarea></label><button class="button button-yellow" type="submit">Save editorial changes</button></form>`;
  const protectedRoot = document.getElementById('protected-workspace');
  if (!workspaceSessionIsCurrent() || !protectedRoot) return;
  protectedRoot.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('[data-close-preview]')?.addEventListener('click', () => dialog.close());
  dialog.querySelector('form')?.addEventListener('submit', event => {
    event.preventDefault();
    if (!workspaceSessionIsCurrent() || editorialPending) return;
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const patch={title:String(data.get('title')).trim(),summary:String(data.get('summary')).trim(),description:String(data.get('description')).trim()};
    editorialPending=true;
    void (async()=>{
      const changed=await client.from('properties').update(patch).eq('id',id).eq('review_status',result.data.review_status).eq('updated_at',result.data.updated_at)
        .select('id,title,summary,description,updated_at').single();
      const saved=requirePersisted(changed,'Editorial changes could not be confirmed.');
      if(!matchesSavedFields(saved,{id,...patch})) throw new Error('Editorial save could not be verified.');
      message('Property content updated.');
      dialog.close();
      await loadProperties();
    })().catch(error=>message(error.message)).finally(()=>{editorialPending=false;});
  });
  dialog.addEventListener('cancel',event=>{if(editorialPending)event.preventDefault();});
  dialog.showModal();
}

document.querySelectorAll<HTMLElement>('[data-workspace-view]').forEach(button => button.addEventListener('click', () => {
  const view = button.dataset.workspaceView!;
  showPanel(view);
  const loaders: Record<string, () => Promise<void>> = { overview: loadOverview, properties: loadProperties, enquiries: loadEnquiries, appointments: loadAgentAppointments, profile: loadProfile, review: loadReviewQueue, content: loadContent, media: loadMedia, 'follow-ups':loadFollowUps, 'editor-profile':loadEditorProfile, notifications:loadStaffNotifications, activity:loadEditorialActivity, performance:loadPerformance };
  void loaders[view]?.().catch(() => {
    const targetIds: Record<string, string> = {
      overview: 'workspace-stats', properties: 'workspace-properties', enquiries: 'workspace-enquiries', appointments: 'workspace-appointments',
      review: 'workspace-review', content: 'workspace-content', media: 'workspace-media', 'follow-ups':'workspace-follow-ups', notifications:'workspace-notifications', activity:'workspace-activity', performance:'workspace-performance',
    };
    const targetId = targetIds[view];
    if (targetId && loaders[view]) renderPanelFailure(targetId, view, loaders[view]);
    else message('This section is unavailable. Retry by reopening it.');
  });
}));

document.querySelector('[data-open-property-form]')?.addEventListener('click', () => {
  managedImages.forEach(image=>{if(image.file)URL.revokeObjectURL(image.url);});
  const form=document.querySelector<HTMLFormElement>('#workspace-property-form');
  form?.reset();
  workspaceAmenityIds=[];
  document.querySelectorAll<HTMLSelectElement>('#workspace-property-type,#workspace-location').forEach(clearLookupValidity);
  managedImages = [];
  renderImages();
  showPanel('property-form');
});

document.querySelector<HTMLInputElement>('#workspace-property-form input[name="images"]')?.addEventListener('change', event => {
  const input=event.currentTarget as HTMLInputElement;
  addSelectedImages([...(input.files??[])]);
  input.value='';
});

document.querySelector('#workspace-property-form')?.addEventListener('submit', event => {
  event.preventDefault();
  const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  const intent = submitter?.value === 'submitted' ? 'submitted' : 'draft';
  void saveProperty(event.currentTarget as HTMLFormElement, intent).catch(error => message(error.message));
});

document.querySelector('[data-preview-property]')?.addEventListener('click', showPreview);

document.querySelector('#workspace-profile-form')?.addEventListener('submit', event => {
  event.preventDefault();
  const submit=(event as SubmitEvent).submitter as HTMLButtonElement|null;
  if(submit?.disabled)return;
  if(submit)submit.disabled=true;
  const data = new FormData(event.currentTarget as HTMLFormElement);
  void (async()=>{
    const patch={name:String(data.get('name')??'').trim(),title:String(data.get('title')??'').trim()||null,phone:String(data.get('phone')??'').trim()||null,bio:String(data.get('bio')??'').trim()||null};
    const result=await client.from('agents').update(patch).eq('profile_id',userId).select('id,profile_id,name,title,phone,bio').single();
    const row=requirePersisted(result,'Agent profile update was not confirmed.');
    if(row.profile_id!==userId||row.name!==patch.name||row.title!==patch.title||row.phone!==patch.phone||row.bio!==patch.bio){
      throw new Error('Saved profile could not be verified.');
    }
    message('Profile saved.');
  })().catch(error=>message(error.message)).finally(()=>{if(submit)submit.disabled=false;});
});

document.addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const appointmentButton = target.closest<HTMLButtonElement>(
    '[data-save-agent-viewing]'
  );

  if (appointmentButton) {
    void saveAgentViewing(appointmentButton)
      .catch(error => {
        if (workspaceSessionIsCurrent()) {
          message(error instanceof Error
            ? error.message
            : 'Appointment update failed.');
        }
      });
    return;
  }

  const edit = target.closest<HTMLElement>('[data-edit-workspace-property]');
  if (edit) void editProperty(edit.dataset.editWorkspaceProperty!).catch(error => message(error.message));
  const editorProperty = target.closest<HTMLElement>('[data-edit-editor-property]');
  if (editorProperty) void editPropertyContent(editorProperty.dataset.editEditorProperty!).catch(error => message(error.message));
  const primary = target.closest<HTMLElement>('[data-set-primary]');
  if (primary) {
    const index = Number(primary.dataset.setPrimary);
    managedImages = managedImages.map((image, position) => ({ ...image, isPrimary: position === index }));
    renderImages();
  }
  const move=target.closest<HTMLElement>('[data-move-image]');
  if(move){
    const[index,direction]=move.dataset.moveImage!.split(':');
    const from=Number(index);
    const to=direction==='up'?from-1:from+1;
    if(to>=0&&to<managedImages.length){
      const[moved]=managedImages.splice(from,1);
      managedImages.splice(to,0,moved);
      renderImages();
    }
  }
  const remove = target.closest<HTMLElement>('[data-remove-image]');
  if (remove) {
    const index = Number(remove.dataset.removeImage);
    const [image] = managedImages.splice(index, 1);
    if (image?.file) URL.revokeObjectURL(image.url);
    if (managedImages.length && !managedImages.some(item => item.isPrimary)) managedImages[0].isPrimary = true;
    renderImages();
  }
  const review = target.closest<HTMLElement>('[data-editor-review]');
  if (review && expectedRole==='editor' && workspaceSessionIsCurrent() && !editorialPending) {
    const [id, reviewStatus] = review.dataset.editorReview!.split(':');
    const reviewFeedback = document.querySelector<HTMLTextAreaElement>(`[data-editor-feedback="${id}"]`)?.value.trim() || null;
    const version=review.dataset.editorReviewVersion||'';
    if(reviewStatus==='changes_requested'&&!reviewFeedback){message('Provide review feedback when requesting changes.');return;}
    editorialPending=true;
    void (async()=>{
      const current=await client.from('properties').select('review_status').eq('id',id).eq('updated_at',version).single();
      const row=requirePersisted(current,'The listing changed or could not be loaded.');
      if(!canTransitionListing('editor',row.review_status as ListingReviewStatus,reviewStatus as ListingReviewStatus)) throw new Error('This editorial action is no longer available.');
      const changed=await client.from('properties').update({review_status:reviewStatus,review_feedback:reviewFeedback})
        .eq('id',id).eq('review_status',row.review_status).eq('updated_at',version)
        .select('id,review_status,review_feedback,updated_at').single();
      const saved=requirePersisted(changed,'Editorial review could not be confirmed.');
      if(!matchesSavedFields(saved,{id,review_status:reviewStatus,review_feedback:reviewFeedback})) throw new Error('Editorial review could not be verified.');
      message('Editorial review saved for administrator decision.');
      await loadReviewQueue();
    })().catch(error=>message(error.message)).finally(()=>{editorialPending=false;});
  }
});

document.querySelector('#workspace-property-search')?.addEventListener('input',renderPropertyRows);
document.querySelector('#workspace-property-status')?.addEventListener('change',renderPropertyRows);
document.querySelector('#workspace-enquiry-search')?.addEventListener('input',renderEnquiryRows);

async function openContentDraft(kind:string,id?:string) {
  if(!staffPreview)throw new Error(staffDeferredMessage);
  if(expectedRole!=='editor'||!workspaceSessionIsCurrent()||editorialPending||document.querySelector('[data-draft-dialog]'))return;
  if(kind!=='pages'&&kind!=='articles')return;
  const creating=!id;
  const draftId=id??crypto.randomUUID();
  const row=creating?{id:draftId,title:'',slug:'',body:'',excerpt:'',meta_title:'',meta_description:'',is_published:false,updated_at:null}:requireContentDraft(requirePersisted<unknown>(await client.from(kind).select('*').eq('id',draftId).single(),'Content draft unavailable.'),kind,draftId);
  if(!workspaceSessionIsCurrent()||document.querySelector('[data-draft-dialog]'))return;
  const dialog=document.createElement('dialog');dialog.dataset.draftDialog='true';dialog.className='workspace-preview';
  dialog.innerHTML=`<form class="workspace-form workspace-card"><h2>${creating?'Create':'Edit'} ${kind==='pages'?'page':'article'} draft</h2>${creating?'<label>URL slug<input name="slug" required maxlength="100" pattern="[a-z0-9]+(-[a-z0-9]+)*"/></label>':''}<p>Quality check: ${row.body?.trim()?'Body present.':'Body missing.'} ${row.meta_description?.trim()?'SEO description present.':'SEO description missing.'}</p><label>Title<input name="title" required minlength="2" maxlength="180" value="${safeText(row.title)}"/></label><label class="full">Body<textarea name="body" maxlength="50000">${safeText(row.body)}</textarea></label>${kind==='articles'?`<label>Excerpt<textarea name="excerpt" maxlength="500">${safeText(row.excerpt)}</textarea></label>`:''}<label>SEO title<input name="meta_title" maxlength="70" value="${safeText(row.meta_title)}"/></label><label>SEO description<textarea name="meta_description" maxlength="160">${safeText(row.meta_description)}</textarea></label><p data-draft-status role="status"></p><button type="submit" class="button button-yellow">Save draft</button><button type="button" data-close-draft>Close</button></form>`;
  document.querySelector('#protected-workspace')?.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.addEventListener('cancel',event=>{if(editorialPending||!window.confirm('Discard unsaved draft changes?'))event.preventDefault();});
  dialog.querySelector('[data-close-draft]')?.addEventListener('click',()=>{if(!editorialPending&&window.confirm('Discard unsaved draft changes?'))dialog.close();});
  dialog.querySelector('form')?.addEventListener('submit',event=>{
    event.preventDefault();if(editorialPending||!workspaceSessionIsCurrent())return;
    const data=new FormData(event.currentTarget as HTMLFormElement);
    const title=String(data.get('title')??'').trim(),body=String(data.get('body')??''),excerpt=String(data.get('excerpt')??''),metaTitle=String(data.get('meta_title')??'').trim(),meta=String(data.get('meta_description')??'').trim(),slug=String(data.get('slug')??row.slug);
    if(creating&&!validDraftSlug(slug)){message('Use a lowercase URL slug with hyphens.');return;}
    editorialPending=true;
    const submit=dialog.querySelector<HTMLButtonElement>('button[type="submit"]');if(submit)submit.disabled=true;
    void(async()=>{
      const fields={id:draftId,slug,title,body,is_published:false,meta_title:metaTitle||null,meta_description:meta||null,...(kind==='articles'?{excerpt}:{})};
      const saved=creating?await client.rpc('editor_create_content_draft',{p_kind:kind,p_id:draftId,p_slug:slug,p_title:title,p_body:body,p_excerpt:excerpt,p_meta_title:metaTitle,p_meta_description:meta}):kind==='articles'?await client.rpc('editor_save_article_draft',{p_id:draftId,p_version:row.updated_at,p_title:title,p_body:body,p_excerpt:excerpt,p_meta_title:metaTitle,p_meta_description:meta}):await client.rpc('editor_save_content_draft',{p_kind:kind,p_id:draftId,p_version:row.updated_at,p_title:title,p_body:body,p_extra:metaTitle,p_meta_description:meta});
      if(!workspaceSessionIsCurrent())return;
      if(saved.error||!matchesSavedFields(saved.data,fields))throw new Error('Draft save could not be confirmed. Reopen the content list to check whether it was saved before retrying.');
      dialog.close();message('Content draft saved.');await loadContent();
    })().catch(error=>{const target=dialog.querySelector('[data-draft-status]');if(target)target.textContent=error.message;message(error.message);}).finally(()=>{editorialPending=false;if(submit)submit.disabled=false;});
  });dialog.showModal();
}

async function openGalleryOrder(property:string) {
  if(!staffPreview)throw new Error(staffDeferredMessage);
  if(expectedRole!=='editor'||!workspaceSessionIsCurrent()||editorialPending||document.querySelector('[data-gallery-dialog]'))return;
  const result=await client.from('property_images').select('id,alt_text,position,is_primary').eq('property_id',property).order('position').order('id').limit(101);
  if(result.error||!result.data?.length||result.data.length>100)throw new Error('Full gallery unavailable or exceeds the 100-image limit.');
  if(!workspaceSessionIsCurrent()||document.querySelector('[data-gallery-dialog]'))return;
  const images=result.data as Array<{id:string;alt_text:string;position:number;is_primary:boolean}>;
  const expected=images.map(image=>image.id);let order=[...expected];
  const dialog=document.createElement('dialog');dialog.dataset.galleryDialog='true';dialog.className='workspace-preview';
  dialog.innerHTML='<div class="workspace-card"><h2>Gallery order</h2><p>Primary image remains unchanged. Only unpublished review galleries can be reordered.</p><ol data-gallery-list></ol><p role="status" data-gallery-status></p><button type="button" data-gallery-save>Save order</button> <button type="button" data-gallery-close>Close</button></div>';
  const list=dialog.querySelector<HTMLOListElement>('[data-gallery-list]')!;
  function render(){list.innerHTML=order.map((id,i)=>{const image=images.find(item=>item.id===id);return `<li>${safeText(image?.alt_text||'Image')} ${image?.is_primary?'(primary)':''} <button type="button" data-gallery-move="${i}:-1" ${i===0?'disabled':''} aria-label="Move image ${i+1} up">Up</button> <button type="button" data-gallery-move="${i}:1" ${i===order.length-1?'disabled':''} aria-label="Move image ${i+1} down">Down</button></li>`;}).join('');}
  render();
  list.addEventListener('click',event=>{const button=(event.target as HTMLElement).closest<HTMLElement>('[data-gallery-move]');if(!button||editorialPending)return;const [i,d]=button.dataset.galleryMove!.split(':').map(Number);if(d===-1||d===1){order=moveImage(order,i,d);render();}});
  dialog.addEventListener('close',()=>dialog.remove());dialog.addEventListener('cancel',event=>{if(editorialPending)event.preventDefault();});
  dialog.querySelector('[data-gallery-close]')?.addEventListener('click',()=>{if(!editorialPending)dialog.close();});
  const save=dialog.querySelector<HTMLButtonElement>('[data-gallery-save]')!;
  save.addEventListener('click',()=>{if(editorialPending||!workspaceSessionIsCurrent())return;editorialPending=true;save.disabled=true;
    void(async()=>{const result=await client.rpc('editor_reorder_review_images',{p_property:property,p_expected:expected,p_order:order});if(!workspaceSessionIsCurrent())return;if(result.error||!matchesImageOrder(result.data,property,order))throw new Error('Gallery order could not be confirmed. Reload before retrying.');dialog.close();message('Gallery order saved.');await loadMedia();})().catch(error=>{const target=dialog.querySelector('[data-gallery-status]');if(target)target.textContent=error.message;}).finally(()=>{editorialPending=false;save.disabled=false;});
  });
  document.querySelector('#protected-workspace')?.append(dialog);dialog.showModal();
}

document.addEventListener('click',event=>{
  const target=event.target as HTMLElement;
  const create=target.closest<HTMLElement>('[data-new-cms]');
  if(create)void openContentDraft(create.dataset.newCms??'').catch(error=>message(error.message));
  const gallery=target.closest<HTMLElement>('[data-editor-gallery]');
  if(gallery)void openGalleryOrder(gallery.dataset.editorGallery??'').catch(error=>message(error.message));
  const draft=target.closest<HTMLElement>('[data-editor-draft]');
  if(draft){const [kind,id]=draft.dataset.editorDraft!.split(':');void openContentDraft(kind,id).catch(error=>message(error.message));}
  const image=target.closest<HTMLButtonElement>('[data-editor-alt]');
  if(staffPreview&&image&&expectedRole==='editor'&&workspaceSessionIsCurrent()&&!editorialPending){
    const old=image.dataset.currentAlt??'';const alt=window.prompt('Alternative text (1–250 characters)',old)?.trim();
    if(!alt||alt.length>250)return;
    editorialPending=true;image.disabled=true;
    void(async()=>{const saved=await client.rpc('editor_update_image_alt',{p_image:image.dataset.editorAlt,p_expected_alt:old,p_alt:alt});if(saved.error||!matchesSavedFields(saved.data,{id:image.dataset.editorAlt,alt_text:alt}))throw new Error('Alternative text save could not be verified. Migration 030 is required.');message('Alternative text saved.');await loadMedia();})().catch(error=>message(error.message)).finally(()=>{editorialPending=false;image.disabled=false;});
  }
});

document.querySelector<HTMLFormElement>('#workspace-editor-profile')?.addEventListener('submit',event=>{
  event.preventDefault();if(expectedRole!=='editor'||!workspaceSessionIsCurrent()||editorialPending)return;
  const form=event.currentTarget as HTMLFormElement;if(form.dataset.loaded!=='true')return;
  const data=new FormData(form);const patch={full_name:String(data.get('full_name')??'').trim(),phone:String(data.get('phone')??'').trim()||null};
  if(patch.full_name.length<2)return;
  editorialPending=true;
  void(async()=>{const saved=await client.from('profiles').update(patch).eq('id',userId).select('id,full_name,phone').single();if(saved.error||!matchesSavedFields(saved.data,{id:userId,...patch}))throw new Error('Profile save could not be verified.');message('Profile saved.');})().catch(error=>message(error.message)).finally(()=>{editorialPending=false;});
});

let draggedIndex: number | null = null;
document.addEventListener('dragstart', event => {
  const item = (event.target as HTMLElement).closest<HTMLElement>('[data-image-index]');
  if (item) draggedIndex = Number(item.dataset.imageIndex);
});
document.addEventListener('dragover', event => {
  if ((event.target as HTMLElement).closest('[data-image-index]')) event.preventDefault();
});
document.addEventListener('drop', event => {
  const item = (event.target as HTMLElement).closest<HTMLElement>('[data-image-index]');
  if (!item || draggedIndex === null) return;
  event.preventDefault();
  const destination = Number(item.dataset.imageIndex);
  const [moved] = managedImages.splice(draggedIndex, 1);
  managedImages.splice(destination, 0, moved);
  draggedIndex = null;
  renderImages();
});

export async function mountStaffWorkspace(session: VerifiedAccountSession): Promise<void> {
  userId = session.user.id;
  const name = document.querySelector('#workspace-user');
  if (name) name.textContent = session.profile.full_name;
  const root = document.querySelector<HTMLElement>('#protected-workspace');
  const isCurrent = () => root?.dataset.workspaceSessionValid === 'true'
    && root.dataset.verifiedUserId === session.user.id;
  workspaceSessionIsCurrent = isCurrent;
  if (expectedRole === 'agent') configureWorkspaceLookups(isCurrent);
  if (expectedRole === 'agent') {
    const agent = await client.from('agents')
      .select('id,profile_id,profile:profiles!agents_profile_id_fkey!inner(is_active)')
      .eq('profile_id', userId).eq('profile.is_active', true).maybeSingle();
    agentSetupError = Boolean(agent.error || !agent.data || agent.data.profile_id !== userId);
    if (!agentSetupError && agent.data) agentId = agent.data.id;
  }
  const tasks = [
    { name: 'overview', load: async () => {
      if (agentSetupError) throw new Error('Agent profile setup required.');
      await loadOverview();
    } },
    { name: 'properties', load: async () => {
      if (agentSetupError) throw new Error('Agent profile setup required.');
      await loadProperties();
    } },
    ...(expectedRole === 'agent' ? [{ name: 'options', load: loadOptions }] : []),
  ];
  const failures: Record<string, [string, string, () => Promise<void>]> = {
    overview: ['workspace-stats', agentSetupError ? 'agent-setup' : 'overview', tasks[0].load],
    properties: ['workspace-properties', agentSetupError ? 'agent-setup' : 'properties', tasks[1].load],
  };
  window.addEventListener('workspace:ready', () => {
    void loadWorkspacePanels(tasks, panel => {
      const failure = failures[panel];
      if (failure) renderPanelFailure(failure[0], failure[1], failure[2]);
    }, isCurrent);
  }, { once: true });
}
