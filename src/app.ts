import { stagingCatalogue } from './services/staging-catalogue';
import { updateCategoryFilters } from './catalogue-filters';
import { installPropertyImageFallbacks } from './property-images';
import { config } from './config';
import { supabase } from './supabase';
import { currentProfile } from './services/auth';
import { submitEnquiry, submitViewingRequest } from './services/enquiries';
import { listLocations, listPropertyTypes, listProperties, listFeaturedProperties, listMainHomepageProperties, recordPropertyView, savePropertySearch, toggleSaved } from './services/properties';
import { createLookupTask } from './form-lookups';
import { resolvePropertyImage } from './services/property-media';
import type { ListingType, Property, SearchFilters } from './types';
import { safeText } from './validation';
import { track, trackConfirmedLead, trackConfirmedViewing } from './integrations/analytics';
import { parseSearchFilters, searchParamsFromFilters } from './search';
import { parseComparisonSlugs, toggleComparisonSlug } from './comparison';
import { renderPropertyMap } from './property-map';
import { renderPropertyCard, hydratePropertyImages } from './property-presentation';
import './public-widgets';
import { lusakaLocalToIso, lusakaMinimumLocal } from './lead-submission';
import { buildAccountSignInUrl, buildSignInUrl, buildSignUpUrl } from './auth-navigation';
import { AccountAccessError } from './account-access';
import { SearchAlertAccessError } from './saved-searches';
import { propertyCategoryHref } from './category-links';

const grid = document.querySelector<HTMLElement>('#properties .property-grid');
const pagination = document.querySelector<HTMLElement>('.catalogue-pagination');
const propertyDialog = document.querySelector<HTMLDialogElement>('#property-dialog');
const propertyDetail = document.querySelector<HTMLElement>('#property-detail');
const properties = new Map<string, Property>();
const demoPreview = import.meta.env.DEV && new URLSearchParams(location.search).get('preview') === 'demo';
let catalogueGeneration=0;

function notify(message: string) {
  const toast = document.querySelector<HTMLElement>('.toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  window.setTimeout(() => toast.classList.remove('visible'), 3000);
}

function openAlertDialog(): void {
  if (demoPreview) {
    notify('Development preview only — property alerts are not persisted.');
    return;
  }
  const existing = document.querySelector<HTMLDialogElement>('#search-alert-dialog');
  if (existing) {
    existing.showModal();
    existing.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
    return;
  }
  const params = new URLSearchParams(location.search);
  params.set('alert', 'configure');
  const returnTo = `${location.pathname}?${params.toString()}${location.hash}`;
  const dialog = document.createElement('dialog');
  dialog.id = 'search-alert-dialog';
  dialog.className = 'search-alert-dialog';
  dialog.innerHTML = `<form method="dialog" class="admin-form" data-alert-form>
    <button type="button" class="dialog-close" data-alert-close aria-label="Close alert dialog">×</button>
    <p class="eyebrow">Saved search</p><h2>Create a property alert</h2>
    <p>Save the filters currently applied to this catalogue. Alerts are personal and can be paused or removed from My account.</p>
    <label for="search-alert-name">Alert name</label>
    <input id="search-alert-name" name="name" required minlength="2" maxlength="120" autocomplete="off"/>
    <p role="status" aria-live="polite" data-alert-status></p>
    <div class="form-actions"><button type="button" class="button" data-alert-close>Cancel</button><button type="submit" class="button button-yellow">Save alert</button></div>
    <p><a href="${safeText(buildSignUpUrl(returnTo))}">Create an account to save this alert</a></p>
  </form>`;
  const form = dialog.querySelector<HTMLFormElement>('[data-alert-form]')!;
  const status = dialog.querySelector<HTMLElement>('[data-alert-status]')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dialog.addEventListener('close', () => {
    dialog.remove();
    returnFocus?.focus();
  }, { once: true });
  dialog.querySelectorAll('[data-alert-close]').forEach(button => button.addEventListener('click', () => dialog.close()));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = 'Checking your account…';
    try {
      await savePropertySearch(String(new FormData(form).get('name') ?? ''), filtersFromPage());
      status.textContent = 'Alert saved. Manage its status from My account.';
      submit.textContent = 'Alert saved';
    } catch (error) {
      if (error instanceof SearchAlertAccessError && error.reason === 'unauthenticated') {
        window.location.assign(buildSignInUrl(returnTo));
        return;
      }
      status.textContent = error instanceof Error ? error.message : 'Alert creation could not be confirmed. Retry.';
      submit.disabled = false;
    }
  });
  dialog.addEventListener('cancel', () => returnFocus?.focus(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
}

function dispatchNavigationChange() {
  window.dispatchEvent(new Event('hilltop:navigation-change'));
}

function updateComparisonLink(){const selected=parseComparisonSlugs(new URLSearchParams(location.search).get('compare'));const link=document.querySelector<HTMLAnchorElement>('#comparison-link');if(!link)return;link.hidden=!selected.length;const params=new URLSearchParams({properties:selected.join(',')});if(demoPreview)params.set('preview','demo');link.href=`/compare.html?${params}`;link.textContent=`Compare selected properties (${selected.length}/4)`;}

function filtersFromPage(): SearchFilters {
  const params = new URLSearchParams(location.search);
  const listingType = document.querySelector<HTMLButtonElement>('.search-tabs [role="tab"][aria-selected="true"]')?.dataset.listing as ListingType | undefined;
  const filters = parseSearchFilters(params, listingType ?? 'sale');
  const homepage = document.body.classList.contains('homepage');
  const normalizedParams = searchParamsFromFilters(filters);
  const hasExplicitSearch = params.has('listing') || [...normalizedParams.keys()].some(key => key !== 'listing');
  if (homepage && !hasExplicitSearch) delete filters.listingType;
  return filters;
}

function formatPrice(property: Property): string {
  if (property.price === null) return 'Price on enquiry';
  const value = new Intl.NumberFormat('en-ZM', { style: 'currency', currency: property.currency, maximumFractionDigits: 0 }).format(property.price);
  return property.price_period && property.price_period !== 'once' ? `${value} / ${property.price_period}` : value;
}

function renderActiveFilters() {
  document.querySelector('#active-filters')?.remove();
  const params = new URLSearchParams(location.search);
  const labels: Record<string, string> = {
    q:'Keywords', province:'Province', city:'City', neighbourhood:'Neighbourhood',
    type:'Property type', currency:'Currency', price:'Price', minPrice:'Minimum price',
    maxPrice:'Maximum price', bedrooms:'Bedrooms', bathrooms:'Bathrooms',
    minLandSize:'Land size', minFloorSize:'Floor size', furnished:'Furnishing',
    condition:'Condition', verification:'Verification', amenities:'Features', sort:'Sort'
  };
  const entries: Array<[string, string]> = [];
  params.forEach((value, key) => {
    if (!labels[key] || !value) return;
    if (key === 'amenities') value.split(',').filter(Boolean).forEach(item => entries.push([key, item]));
    else entries.push([key, value]);
  });
  if (!entries.length) return;
  const displayValue = (key: string, value: string) => {
    const form = document.querySelector<HTMLFormElement>('#property-search');
    if (!form) return value;
    const fieldName = key === 'type' ? 'propertyType' : key;
    const field = form.elements.namedItem(fieldName) as HTMLInputElement | HTMLSelectElement | null;
    if (field instanceof HTMLSelectElement) {
      const option = Array.from(field.options).find(item => item.value === value);
      if (option) return option.textContent?.trim() || value;
    }
    return value;
  };
  const container = document.createElement('div');
  container.id = 'active-filters';
  container.className = 'active-filters';
  container.setAttribute('aria-label', 'Active property filters');
  container.innerHTML = `<span>Active filters</span>${entries.map(([key, value]) => {
    const label = labels[key];
    const shown = safeText(displayValue(key, value));
    return `<button type="button" data-remove-filter="${safeText(key)}" ${key === 'amenities' ? `data-remove-value="${shown}"` : ''} aria-label="Remove ${safeText(label)}: ${shown}">${safeText(label)}: ${shown} <b aria-hidden="true">×</b></button>`;
  }).join('')}`;
  document.querySelector('#catalogue-summary')?.after(container);
}

function updateComparisonButtons() {
  const selected = parseComparisonSlugs(new URLSearchParams(location.search).get('compare'));
  document.querySelectorAll<HTMLElement>('[data-compare]').forEach(button => button.setAttribute('aria-pressed', String(selected.includes(button.dataset.compare!))));
}

async function updateMapView() {
  const panel = document.querySelector<HTMLElement>('#property-map-panel');
  if (!panel) return;
  const show = new URLSearchParams(location.search).get('view') === 'map';
  panel.hidden = !show;
  document.querySelectorAll<HTMLElement>('[data-result-view]').forEach(button => button.setAttribute('aria-pressed', String((button.dataset.resultView === 'map') === show)));
  if (show) {
    try { await renderPropertyMap([...properties.values()], panel); }
    catch { panel.innerHTML = '<div class="catalogue-state"><h3>Map temporarily unavailable</h3><p>You can still browse all matching properties in the list.</p><button class="button button-dark" data-result-view="grid">Return to list</button></div>'; }
  }
}

async function loadCatalogue() {
  if (!grid || !pagination) return;
  const generation=++catalogueGeneration;
  properties.clear();
  let summary=document.querySelector<HTMLElement>('#catalogue-summary');
  if(!summary){summary=document.createElement('p');summary.id='catalogue-summary';summary.className='catalogue-summary';const layout=grid.closest('.catalogue-layout');(layout??grid).before(summary);}
  summary.textContent='Checking available properties…';
  pagination.replaceChildren();
  const previousMap=document.querySelector<HTMLElement>('#property-map-panel');
  if(previousMap)previousMap.hidden=true;
  if ((!config || !supabase) && !demoPreview && !stagingCatalogue) {
    summary.textContent='Property search unavailable';
    grid.innerHTML = '<div class="catalogue-state premium-state"><p class="eyebrow">Let’s find your next move</p><h3>Property search is temporarily unavailable</h3><p>We cannot show current listings here yet. Talk to Hilltop about what you are looking for.</p><a class="button button-dark" href="/contact.html">Ask about properties →</a></div>';
    return;
  }
  grid.setAttribute('aria-busy', 'true');
  grid.innerHTML = '<p class="catalogue-state">Loading available properties…</p>';
  try {
    const homepage = document.body.classList.contains('homepage');
    const filters = { ...filtersFromPage(), ...(homepage ? { pageSize: 9 } : {}) };
    if(filters.invalidCurrency||filters.invalidPriceRange){
      const message=filters.invalidCurrency?'Choose a supported currency: ZMW or USD.':'Minimum price cannot exceed maximum price.';
      summary.textContent='Check your search filters';
      grid.innerHTML=`<div class="catalogue-state"><h3>Check your search filters</h3><p>${message}</p><button class="button button-dark" data-clear-search>Clear search</button></div>`;
      return;
    }
    let result: {data: Property[]; total:number};
    if (homepage && !filters.listingType && !filters.allListingTypes && searchParamsFromFilters(filters).size === 0) {
      if (demoPreview) {
        const { demoProperties } = await import('./demo-catalogue');
        const rows = demoProperties
          .filter(property => property.is_available && property.show_on_homepage)
          .slice(0, 6);
        result = { data: rows, total: rows.length };
      } else {
        const rows = await listMainHomepageProperties(6);
        result = { data: rows, total: rows.length };
      }
    } else {
      result = demoPreview ? (await import('./demo-catalogue')).filterDemoProperties((await import('./demo-catalogue')).demoProperties,filters) : await listProperties(filters);
    }
    if(generation!==catalogueGeneration)return;
    if(!demoPreview&&result.data.length===0&&filters.page>1){
      const firstPage={...filters,page:1};
      const params=searchParamsFromFilters(firstPage);
      history.replaceState(null,'',`${location.pathname}?${params}${location.hash}`);
      await loadCatalogue();
      return;
    }
    properties.clear();
    result.data.forEach((property) => properties.set(property.id, property));
    const visibleProperties = homepage ? result.data.slice(0, 9) : result.data;
    if (homepage) {
      const browse = document.querySelector<HTMLAnchorElement>('#properties .featured-view-all');
      if (browse) {
        const params = new URLSearchParams(location.search);
        params.delete('page');
        if (demoPreview) params.set('preview', 'demo');
        const query = params.toString();
        browse.href = '/properties.html' + (query ? `?${query}` : '');
      }
    }
    summary.innerHTML=demoPreview?`<b>${result.total} demonstration properties</b><span>Development preview — synthetic inventory, not public listings.</span>`:`<b>${result.total} available propert${result.total===1?'y':'ies'}</b>`;
    renderActiveFilters();
    grid.innerHTML = result.data.length ? visibleProperties.map(property => renderPropertyCard(property, demoPreview, homepage)).join('') : '<div class="catalogue-state"><h3>No matching properties</h3><p>Try removing one or more filters to see available properties.</p><button class="button button-dark" data-clear-search>Clear search</button></div>';
    void hydratePropertyImages(grid);
    const pages = Math.ceil(result.total / filters.pageSize);
    pagination.innerHTML = !homepage && pages > 1 ? Array.from({ length: pages }, (_, index) => `<button data-page="${index + 1}" ${index + 1 === filters.page ? 'aria-current="page"' : ''}>${index + 1}</button>`).join('') : '';
    updateComparisonButtons();
    await updateMapView();
  } catch {
    if(generation!==catalogueGeneration)return;
    summary.textContent='Property search unavailable';
    grid.innerHTML = '<div class="catalogue-state"><h3>Properties are temporarily unavailable</h3><p>We could not load the listings. Please try again or contact Hilltop for help.</p><button class="button button-dark" data-retry>Retry</button></div>';
  } finally {
    if(generation===catalogueGeneration)grid.removeAttribute('aria-busy');
  }
}

async function loadFeaturedGallery() {
  const featuredGrid = document.querySelector<HTMLElement>('#homepage-featured-grid');
  if (!featuredGrid || featuredGrid.getAttribute('aria-busy') === 'true') return;
  const heading=featuredGrid.closest('section')?.querySelector<HTMLElement>('.featured-gallery-heading');
  const browse=featuredGrid.closest('section')?.querySelector<HTMLAnchorElement>('.hp-featured-browse');
  if(browse) { browse.hidden=true; browse.href=demoPreview ? '/properties.html?preview=demo' : '/properties.html'; }
  featuredGrid.hidden=false;
  if(heading)heading.hidden=false;
  featuredGrid.setAttribute('aria-busy', 'true');
  featuredGrid.innerHTML = '<p class="featured-gallery-state">Loading featured properties…</p>';
  try {
    let featured: Property[];
    if (demoPreview) {
      const { demoProperties } = await import('./demo-catalogue');
      featured = demoProperties
        .filter(property => property.is_available && property.is_featured)
        .slice(0, 8);
    } else {
      if ((!config || !supabase) && !stagingCatalogue) throw new Error('Property service unavailable');
      featured = await listFeaturedProperties();
    }
    if (!featured.length) {
      featuredGrid.replaceChildren();
      featuredGrid.hidden=true;
      if(heading)heading.hidden=true;
      // Keep the natural-language search assistance in this section.
      return;
    }
    featuredGrid.innerHTML = featured
      .map(property => renderPropertyCard(property, demoPreview, true, true))
      .join('');
    updateComparisonButtons();
    void hydratePropertyImages(featuredGrid);
    if(browse)browse.hidden=false;
  } catch {
    featuredGrid.innerHTML = '<div class="featured-gallery-state"><p>Featured properties are temporarily unavailable.</p><button class="button button-dark" type="button" data-retry-featured>Retry featured properties</button></div>';
  } finally {
    featuredGrid.removeAttribute('aria-busy');
  }
}

async function openProperty(property: Property) {
  if (!propertyDialog || !propertyDetail) return;
  const images = property.images.sort((a, b) => a.position - b.position);
  const resolved=await Promise.all(images.map(async image=>{
    try{return await resolvePropertyImage(image.storage_path);}catch{return '';}
  }));
  const gallery = images.length ? images.map((image,index)=>`<img ${resolved[index]?`src="${safeText(resolved[index])}"`:''} alt="${safeText(image.alt_text)}" loading="lazy" />`).join('') : '<div class="property-placeholder">Image coming soon</div>';
  const whatsapp = config?.VITE_WHATSAPP_NUMBER ? `https://wa.me/${config.VITE_WHATSAPP_NUMBER}?text=${encodeURIComponent(`Hello Hilltop, I am interested in ${property.title} (${property.reference}).`)}` : '';
  propertyDetail.innerHTML = `<div class="property-gallery">${gallery}</div><p class="eyebrow">${safeText(property.reference)} · ${safeText(property.listing_type)}</p><h2>${safeText(property.title)}</h2><p class="detail-price">${safeText(formatPrice(property))}</p><p>${safeText(property.description || property.summary)}</p><dl class="detail-meta"><div><dt>Bedrooms</dt><dd>${property.bedrooms ?? '—'}</dd></div><div><dt>Bathrooms</dt><dd>${property.bathrooms ?? '—'}</dd></div><div><dt>Location</dt><dd>${safeText(property.location?.name ?? 'Zambia')}</dd></div></dl><div class="detail-actions"><button class="button button-yellow" data-enquire="${property.id}">Enquire now</button><button class="button button-dark" data-viewing="${property.id}">Request viewing</button>${whatsapp ? `<a class="button button-dark" href="${whatsapp}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div><div id="enquiry-slot"></div>`;
  propertyDialog.showModal();
  void recordPropertyView(property.id).catch(() => undefined);
}

function showViewing(property: Property) {
  const slot=document.querySelector<HTMLElement>('#enquiry-slot');if(!slot)return;
  slot.innerHTML=`<form id="viewing-form" class="enquiry-form" data-property-id="${property.id}" data-idempotency-key="${crypto.randomUUID()}"><h3>Request a viewing</h3><label>Name<input name="name" autocomplete="name" required minlength="2" maxlength="120" /></label><label>Email<input name="email" type="email" autocomplete="email" required /></label><label>Phone<input name="phone" type="tel" autocomplete="tel" maxlength="30" /></label><label>Viewing type<select name="mode"><option value="physical">In person</option><option value="virtual">Virtual viewing</option></select></label><label>Preferred date and time (Africa/Lusaka)<input name="preferredStart" type="datetime-local" min="${lusakaMinimumLocal()}" required /></label><label class="hp-field" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off" /></label><label class="consent"><input name="consent" type="checkbox" required /> I consent to Hilltop contacting me about this viewing.</label><button class="button button-yellow" type="submit">Request viewing</button><p role="status" aria-live="polite"></p></form>`;
}

function showEnquiry(property: Property) {
  const slot = document.querySelector<HTMLElement>('#enquiry-slot');
  if (!slot) return;
  slot.innerHTML = `<form id="enquiry-form" class="enquiry-form" data-idempotency-key="${crypto.randomUUID()}"><h3>Enquire about this property</h3><label>Name<input name="name" autocomplete="name" required minlength="2" maxlength="120" /></label><label>Email<input name="email" type="email" autocomplete="email" required /></label><label>Phone<input name="phone" type="tel" autocomplete="tel" maxlength="30" /></label><label class="hp-field" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off" /></label><label>Message<textarea name="message" required minlength="10" maxlength="4000">I would like more information about ${safeText(property.title)}.</textarea></label><label class="consent"><input name="consent" type="checkbox" required /> I consent to Hilltop contacting me about this enquiry.</label><button class="button button-yellow" type="submit">Send enquiry</button><p role="status"></p></form>`;
}

function updateHomepageCategoryLinks(): void {
  const section = document.querySelector<HTMLElement>('#property-types');
  const typeSelect = document.querySelector<HTMLSelectElement>('#search-type');
  if (!section || !typeSelect) return;
  const options = Array.from(typeSelect.options);
  section.querySelectorAll<HTMLAnchorElement>('.property-type-card').forEach(card => {
    const slugs = (card.dataset.typeSlugs ?? '').split(/\s+/).filter(Boolean);
    const listing = card.dataset.typeListing;
    if (listing !== 'sale' && listing !== 'rent' && listing !== 'investment' && listing !== 'all') return;
    const action = card.querySelector<HTMLElement>('.property-type-action');
    card.href = '/properties.html#properties';
    if (action) action.innerHTML = 'Browse properties <span aria-hidden="true">→</span>';
    let matchedOption: HTMLOptionElement | undefined;
    for (const slug of slugs) {
      matchedOption = options.find(option => option.dataset.category === slug && Boolean(option.value));
      if (matchedOption) break;
    }
    if (!matchedOption) return;
    const categoryUrl = new URL(propertyCategoryHref(matchedOption.value, listing), location.origin);
    if (demoPreview) categoryUrl.searchParams.set('preview', 'demo');
    card.href = `${categoryUrl.pathname}${categoryUrl.search}${categoryUrl.hash}`;
    if (action) action.innerHTML = 'View listings <span aria-hidden="true">→</span>';
  });
}

function installCategoryImageFallbacks(): void {
  const mediaItems = document.querySelectorAll<HTMLElement>('#property-types [data-category-image]');
  mediaItems.forEach(media => {
    const image = media.querySelector<HTMLImageElement>('img');
    if (!image) { media.classList.add('is-fallback'); return; }
    const update = () => {
      const failed = image.complete && image.naturalWidth === 0;
      media.classList.toggle('is-fallback', failed);
      image.hidden = failed;
    };
    image.addEventListener('load', update);
    image.addEventListener('error', update);
    update();
  });
}

function addSearchLookupControls(select: HTMLSelectElement | null, label: string) {
  if (!select) return null;
  const status = document.createElement('span');
  status.id = `${select.id}-lookup-status`;
  status.className = 'search-lookup-status';
  status.setAttribute('role', 'status');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'link-button';
  retry.textContent = `Retry ${label.toLowerCase()}`;
  retry.hidden = true;
  const controls = document.createElement('div');
  controls.className = 'search-lookup-controls';
  controls.append(status, retry);
  const homepageFeedback=document.querySelector<HTMLElement>('#homepage-search-lookup-feedback');
  if(homepageFeedback){
    homepageFeedback.append(controls);
  }else{
    const fieldLabel=select.closest('label');
    if(fieldLabel)fieldLabel.after(controls);else select.after(controls);
  }
  select.setAttribute('aria-describedby', status.id);
  return { status, retry };
}

async function setupOptions() {
  if (!document.querySelector('#property-search')) return;
  if(demoPreview){const{demoProperties,demoTypeIds}=await import('./demo-catalogue');const province=document.querySelector<HTMLSelectElement>('#search-province');const type=document.querySelector<HTMLSelectElement>('#search-type');['Lusaka','Southern'].forEach((name)=>province?.insertAdjacentHTML('beforeend',`<option value="${name}">${name}</option>`));[...new Map(demoProperties.map((property)=>[property.property_type?.slug,property.property_type])).values()].filter(Boolean).forEach((item)=>type?.insertAdjacentHTML('beforeend',`<option value="${demoTypeIds[item!.slug]}" data-category="${safeText(item!.slug)}">${safeText(item!.name)}</option>`));syncSearchForm();updateHomepageCategoryLinks();return;}
  if (!supabase && !stagingCatalogue) return;
  const province = document.querySelector<HTMLSelectElement>('#search-province');
  const city = document.querySelector<HTMLSelectElement>('#search-city');
  const neighbourhood = document.querySelector<HTMLSelectElement>('#search-neighbourhood');
  const type = document.querySelector<HTMLSelectElement>('#search-type');
  const locationControls = addSearchLookupControls(province, 'locations');
  const typeControls = addSearchLookupControls(type, 'property types');
  if (!province || !type || !locationControls || !typeControls) return;

  let locations: Array<{ id: string; name: string; province: string | null; parent_id: string | null }> = [];
  const renderNeighbourhoods = () => {
    if (!neighbourhood) return;
    const selected = neighbourhood.value || new URLSearchParams(location.search).get('neighbourhood') || '';
    neighbourhood.replaceChildren(new Option('All neighbourhoods', ''));
    locations.filter(item => item.parent_id && (!city?.value || item.parent_id === city.value))
      .forEach(item => neighbourhood.add(new Option(item.name, item.id)));
    if (selected && !Array.from(neighbourhood.options).some(option => option.value === selected)) {
      neighbourhood.add(new Option('Selected neighbourhood unavailable; retry locations', selected));
    }
    neighbourhood.value = selected;
  };
  city?.addEventListener('change', renderNeighbourhoods);

  const locationTask = createLookupTask({
    operation: 'catalogue locations',
    label: 'Locations',
    status: locationControls.status,
    retry: locationControls.retry,
    load: listLocations,
    render: rows => {
      locations = rows;
      province.replaceChildren(new Option('All provinces', ''));
      [...new Set(rows.map(item => item.province).filter((name): name is string => Boolean(name)))]
        .sort().forEach(name => province.add(new Option(name, name)));
      city?.replaceChildren(new Option('All cities', ''));
      rows.filter(item => !item.parent_id).forEach(item => city?.add(new Option(item.name, item.id)));
      renderNeighbourhoods();
    },
  });
  const typeTask = createLookupTask({
    operation: 'catalogue property types',
    label: 'Property types',
    status: typeControls.status,
    retry: typeControls.retry,
    load: listPropertyTypes,
    render: rows => {
      type.replaceChildren(new Option(document.body.classList.contains('homepage') ? 'Any type' : 'All property types', ''));
      rows.forEach(item => {
        const option = new Option(item.name, item.id);
        option.dataset.category = item.slug;
        type.add(option);
      });
      updateHomepageCategoryLinks();
    },
  });
  const restoreLocations = () => { if(locationControls.status.textContent==='Locations ready.')locationControls.status.textContent=''; syncSearchForm(); renderNeighbourhoods(); };
  const restoreTypes = () => { if(typeControls.status.textContent==='Property types ready.')typeControls.status.textContent=''; syncSearchForm(); updateHomepageCategoryLinks(); };
  locationControls.retry.addEventListener('click', () => { void locationTask.run().then(restoreLocations); });
  typeControls.retry.addEventListener('click', () => { void typeTask.run().then(restoreTypes); });
  void locationTask.run().then(restoreLocations);
  void typeTask.run().then(restoreTypes);
}

function syncSearchForm() {
  const params = new URLSearchParams(location.search);
  const form = document.querySelector<HTMLFormElement>('#property-search');
  if (!form) return;
  const values: Record<string, string> = {
    q: params.get('q') ?? '', price: params.get('price') ?? '', province: params.get('province') ?? '', city: params.get('city') ?? '',
    neighbourhood: params.get('neighbourhood') ?? '', propertyType: params.get('type') ?? '',
    minPrice: params.get('minPrice') ?? '', maxPrice: params.get('maxPrice') ?? '', currency: params.get('currency') ?? '', bedrooms: params.get('bedrooms') ?? '',
    bathrooms: params.get('bathrooms') ?? '', minLandSize: params.get('minLandSize') ?? '', minFloorSize: params.get('minFloorSize') ?? '',
    furnished: params.get('furnished') ?? '', condition: params.get('condition') ?? '', verification: params.get('verification') ?? '', sort: params.get('sort') ?? 'newest',
  };
  Object.entries(values).forEach(([name, value]) => {
    const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
    if (!field) return;
    if (field instanceof HTMLSelectElement && value &&
        ['province', 'city', 'neighbourhood', 'propertyType'].includes(name) &&
        !Array.from(field.options).some(option => option.value === value)) {
      const label = name === 'propertyType' ? 'Property type' : name;
      field.add(new Option(`${label} unavailable; retry lookup`, value));
    }
    field.value = value;
  });
  const amenities = new Set((params.get('amenities') ?? '').split(','));
  Array.from(form.elements).forEach((field) => {
    if (field instanceof HTMLInputElement && field.name === 'amenity' && field.type === 'checkbox') {
      field.checked = amenities.has(field.value);
    }
  });
  const listing = params.get('listing') ?? 'sale';
  document.querySelectorAll<HTMLButtonElement>('.search-tabs [data-listing]').forEach((button) => { const active = button.dataset.listing === listing; button.classList.toggle('active', active); button.setAttribute('aria-selected', String(active)); });
  syncListingPriceRanges(listing, params.get('price') ?? '');
  syncBudgetCurrency();
  updateCategoryFilters();
  const advancedKeys = ['city','neighbourhood','currency','minPrice','maxPrice','bedrooms','bathrooms','minLandSize','minFloorSize','furnished','condition','verification','amenities','sort'];
  const panel = document.querySelector<HTMLElement>('#advanced-search');
  const advancedButton = document.querySelector<HTMLButtonElement>('.advanced');
  if (panel && advancedButton && !(document.querySelector('#filter-dialog') && matchMedia('(max-width:720px)').matches) && advancedKeys.some((key) => params.has(key))) { panel.hidden = false; advancedButton.setAttribute('aria-expanded', 'true'); }
}

function filtersFromForm(form: HTMLFormElement): SearchFilters {
  const data = new FormData(form);
  const params = new URLSearchParams();
  for (const [key, value] of data.entries()) if (key !== 'amenity' && String(value).trim()) params.set(key === 'propertyType' ? 'type' : key, String(value));
  const amenities = data.getAll('amenity').map(String);
  if (amenities.length) params.set('amenities', amenities.join(','));
  const listingType = document.querySelector<HTMLButtonElement>('.search-tabs [role="tab"][aria-selected="true"]')?.dataset.listing as ListingType | undefined;
  return parseSearchFilters(params, listingType ?? 'sale');
}

async function setupAccount() {
  const account = document.querySelector<HTMLAnchorElement>('[data-account-entry]');
  if (!account) return;
  const label = account.querySelector<HTMLElement>('[data-account-label]') ?? account;
  if (!supabase) {
    label.textContent = 'Sign in';
    account.href = buildAccountSignInUrl();
    return;
  }
  try {
    const profile = await currentProfile();
    if (!profile) {
      label.textContent = 'Sign in';
      account.href = buildAccountSignInUrl();
    } else if (!profile.profile.is_active) {
      label.textContent = 'My account';
      account.href = '/account.html';
    } else {
      label.textContent = profile.profile.full_name || 'My account';
      account.href = '/account.html';
    }
  } catch (error) {
    if (error instanceof AccountAccessError) {
      if (error.stage === 'auth-user') {
        label.textContent = 'Sign in';
        account.href = buildAccountSignInUrl();
      } else {
        label.textContent = 'My account';
        account.href = '/account.html';
      }
    } else {
      label.textContent = 'My account';
      account.href = '/account.html';
    }
  }
}

document.querySelector('#property-search')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const filters = filtersFromForm(event.currentTarget as HTMLFormElement);
  if (!demoPreview) track('property_searched');
  const params = searchParamsFromFilters({ ...filters, page: 1 });
  if(demoPreview)params.set('preview','demo');
  const current = new URLSearchParams(location.search);
  if (current.get('view') === 'map') params.set('view', 'map');
  if (current.get('compare')) params.set('compare', current.get('compare')!);
  if(document.body.classList.contains('homepage')){
    window.location.assign(`/properties.html?${params.toString()}${location.hash ? location.hash : ''}`);
    return;
  }
  history.pushState(null, '', `${location.pathname}?${params}#properties`);
  dispatchNavigationChange();
  filterDialog?.close();
  syncSearchForm();
  void loadCatalogue();
});

document.querySelector('#ai-property-search')?.addEventListener('submit',async(event)=>{event.preventDefault();const form=event.currentTarget as HTMLFormElement;const prompt=String(new FormData(form).get('prompt')??'').trim();const status=form.querySelector<HTMLElement>('[role="status"]');const button=form.querySelector<HTMLButtonElement>('button');if(button)button.disabled=true;if(status)status.textContent='Understanding your search…';try{if(!supabase)throw new Error('Natural-language search is temporarily unavailable. Please use the property filters.');const{data,error}=await supabase.functions.invoke('ai-property-search',{body:{prompt}});if(error)throw error;const filters=parseSearchFilters(new URLSearchParams(data.params),'sale');const params=searchParamsFromFilters({...filters,page:1});history.pushState(null,'',`${location.pathname}?${params}#properties`);dispatchNavigationChange();syncSearchForm();await loadCatalogue();if(status)status.textContent='Search filters applied. Review the catalogue results.';}catch{if(status)status.textContent='Natural-language search is temporarily unavailable. Please use the property filters.';}finally{if(button)button.disabled=false;}});

const filterDialog = document.querySelector<HTMLDialogElement>('#filter-dialog');
const filterTrigger = document.querySelector<HTMLButtonElement>('.advanced');
if (filterDialog) {
  filterDialog.addEventListener('close', () => { const panel = document.querySelector<HTMLElement>('#advanced-search'); if (panel) { document.querySelector('#property-search')?.append(panel); panel.hidden = true; } filterTrigger?.setAttribute('aria-expanded', 'false'); filterTrigger?.focus(); });
  filterDialog.querySelector('[data-close-filters]')?.addEventListener('click', () => filterDialog.close());
}

document.querySelector('.advanced')?.addEventListener('click', (event) => {
  const button = event.currentTarget as HTMLButtonElement;
  if (filterDialog && matchMedia('(max-width:720px)').matches) {
    const panel = document.querySelector<HTMLElement>('#advanced-search');
    if (panel) { panel.hidden = false; panel.querySelectorAll('input,select,button').forEach(field => field.setAttribute('form', 'property-search')); document.querySelector('#filter-dialog-fields')?.append(panel); }
    filterDialog.showModal(); button.setAttribute('aria-expanded', 'true'); return;
  }
  const panel = document.querySelector<HTMLElement>('#advanced-search');
  if (!panel) return;
  panel.hidden = !panel.hidden;
  button.setAttribute('aria-expanded', String(!panel.hidden));
});

document.querySelector('.clear-search')?.addEventListener('click', () => {
  history.pushState(null, '', `${location.pathname}${demoPreview?'?preview=demo':''}#properties`);
  syncSearchForm();
  void loadCatalogue();
});

function syncListingPriceRanges(listing: string, selected = ''): void {
  const price = document.querySelector<HTMLSelectElement>('#search-price');
  if (!price) return;
  const options = listing === 'rent' ? [
    ['', 'Any rent (check payment period)'],
    ['0-3000', 'Under K3,000'],
    ['3000-6500', 'K3,000 – K6,500'],
    ['6500-10000', 'K6,500 – K10,000'],
    ['0-10000', 'Under K10,000'],
    ['10000-30000', 'K10,000 – K30,000'],
    ['30000-', 'K30,000+'],
  ] : [
    ['', 'Any price'], ['0-1000000', 'Under K1,000,000'],
    ['1000000-5000000', 'K1m – K5m'], ['5000000-', 'K5m+'],
  ];
  price.replaceChildren(...options.map(([value,label]) => new Option(label,value)));
  if (options.some(([value]) => value === selected)) price.value = selected;
  const note = document.querySelector<HTMLElement>('#search-budget-note');
  if (note) note.hidden = listing !== 'rent';
  const label = document.querySelector<HTMLElement>('#search-budget-label');
  if (label) label.textContent = listing === 'rent' ? 'Rent budget (ZMW)' : 'Budget (ZMW)';
}

function syncBudgetCurrency(): void {
  const form = document.querySelector<HTMLFormElement>('#property-search');
  const preset = document.querySelector<HTMLSelectElement>('#search-price');
  const currency = form?.elements.namedItem('currency');
  if (!preset || !(currency instanceof HTMLSelectElement)) return;
  preset.disabled = currency.value === 'USD';
  if (preset.disabled) preset.value = '';
  preset.title = preset.disabled ? 'Use the minimum and maximum USD fields in advanced filters.' : '';
  const note = document.querySelector<HTMLElement>('#search-budget-note');
  if (note) {
    const rent = document.querySelector('[data-listing="rent"][aria-selected="true"]') !== null;
    note.hidden = !rent && !preset.disabled;
    note.textContent = preset.disabled ? 'USD: use minimum and maximum price in advanced filters.' : 'Rental budgets match the advertised amount. Check each listing’s payment period.';
  }
}

document.addEventListener('change', event => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement) || target.form?.id !== 'property-search') return;
  if (target.name === 'currency') syncBudgetCurrency();
  if (target.name === 'price' && target.value) {
    for (const key of ['minPrice', 'maxPrice']) {
      const field = target.form.elements.namedItem(key);
      if (field instanceof HTMLInputElement) field.value = '';
    }
  }
  if (['minPrice', 'maxPrice'].includes(target.name)) {
    const preset = document.querySelector<HTMLSelectElement>('#search-price');
    if (preset) preset.value = '';
  }
});

document.querySelectorAll<HTMLButtonElement>('.search-tabs [data-listing]').forEach((button) => button.addEventListener('click', () => {
  const params = new URLSearchParams(location.search);
  const nextListing = button.dataset.listing ?? 'sale';
  const previousListing = params.get('listing') ?? 'sale';
  if ((previousListing === 'rent') !== (nextListing === 'rent')) {
    for (const key of ['price', 'minPrice', 'maxPrice']) params.delete(key);
  }
  params.set('listing', nextListing);
  params.delete('page');
  const current = new URLSearchParams(location.search);
  if (current.get('view') === 'map') params.set('view', 'map');
  if (current.get('compare')) params.set('compare', current.get('compare')!);
  const anchor = document.body.classList.contains('homepage') ? '#property-search-section' : '#properties';
  history.pushState(null, '', `${location.pathname}?${params}${anchor}`);
  dispatchNavigationChange();
  filterDialog?.close();
  syncSearchForm();
  void loadCatalogue();
}));

window.addEventListener('popstate', () => { syncSearchForm(); void loadCatalogue(); });

document.addEventListener('click', async (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('[data-retry-featured]')) {
    void loadFeaturedGallery();
    return;
  }
  const view = target.closest<HTMLElement>('[data-result-view]');
  if (view) { const params = new URLSearchParams(location.search); params.set('view', view.dataset.resultView!); history.pushState(null, '', `${location.pathname}?${params}#properties`); void updateMapView(); return; }
  const details = target.closest<HTMLElement>('[data-details]');
  const save = target.closest<HTMLElement>('[data-save]');
  const page = target.closest<HTMLElement>('[data-page]');
  const compare = target.closest<HTMLElement>('[data-compare]');
  const removeFilter=target.closest<HTMLElement>('[data-remove-filter]');
  if(removeFilter){
    const params=new URLSearchParams(location.search);
    const key=removeFilter.dataset.removeFilter??'';
    if(key==='amenities'){
      const value=removeFilter.dataset.removeValue;
      if(value){
        const remaining=(params.get('amenities')??'').split(',').filter(item=>item&&item!==value);
        if(remaining.length)params.set('amenities',remaining.join(','));else params.delete('amenities');
      }else params.delete('amenities');
    }else params.delete(key);
    params.delete('page');
    history.pushState(null,'',`${location.pathname}?${params}#properties`);
    dispatchNavigationChange();
    syncSearchForm();
    void loadCatalogue();
    return;
  }
  if (target.closest('[data-retry]')) void loadCatalogue();
  if (target.closest('[data-clear-search]')) { history.pushState(null, '', `${location.pathname}${demoPreview?'?preview=demo':''}#properties`); syncSearchForm(); void loadCatalogue(); }
  if (details) { const property = properties.get(details.dataset.details ?? ''); if (property) void openProperty(property); }
  if (save) { if(demoPreview){notify('Development preview only — sign in on staging to save properties.');}else try { const saved = await toggleSaved(save.dataset.save ?? ''); document.querySelectorAll<HTMLElement>('[data-save]').forEach(button => { if (button.dataset.save === save.dataset.save) { button.textContent = saved ? '♥' : '♡'; button.setAttribute('aria-pressed', String(saved)); } }); if (saved) track('property_saved'); notify(saved ? 'Property saved.' : 'Property removed.'); } catch { notify('Sign in to save properties, or try again shortly.'); } }
  if (page) { const params = new URLSearchParams(location.search); params.set('page', page.dataset.page ?? '1'); history.pushState(null, '', `?${params}#properties`); void loadCatalogue(); }
  if(compare){try{const params=new URLSearchParams(location.search);const selected=toggleComparisonSlug(parseComparisonSlugs(params.get('compare')),compare.dataset.compare!);if(selected.length)params.set('compare',selected.join(','));else params.delete('compare');history.replaceState(null,'',`${location.pathname}?${params}#properties`);updateComparisonLink();updateComparisonButtons();notify(selected.length?`${selected.length} propert${selected.length===1?'y':'ies'} selected for comparison.`:'Comparison cleared.');}catch(error){notify(error instanceof Error?error.message:'Unable to compare.');}}
  if(target.closest('[data-save-search]'))openAlertDialog();
  const enquire = target.closest<HTMLElement>('[data-enquire]');
  if (enquire) { const property = properties.get(enquire.dataset.enquire ?? ''); if (property) showEnquiry(property); }
  const viewing = target.closest<HTMLElement>('[data-viewing]');
  if (viewing) { const property = properties.get(viewing.dataset.viewing ?? ''); if (property) showViewing(property); }
  const close = target.closest<HTMLElement>('[data-close]');
  if (close?.dataset.close === 'property') propertyDialog?.close();
});

document.addEventListener('submit', async (event) => {
  const form = event.target as HTMLFormElement;
  if (form.id === 'viewing-form') {
    event.preventDefault();const data=new FormData(form);const status=form.querySelector<HTMLElement>('[role="status"]');const submit=form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if(submit?.disabled)return;if(submit){submit.disabled=true;submit.textContent='Sending…';}
    try{const preferred=lusakaLocalToIso(String(data.get('preferredStart')));const result=await submitViewingRequest({propertyId:form.dataset.propertyId??'',name:String(data.get('name')),email:String(data.get('email')),phone:String(data.get('phone')||''),preferredStart:preferred,mode:String(data.get('mode')) as 'physical'|'virtual',consent:data.get('consent')==='on',idempotencyKey:form.dataset.idempotencyKey??crypto.randomUUID(),website:String(data.get('website')||'')});trackConfirmedViewing(result.id);if(status)status.textContent=`Your viewing request has been received. Our team will contact you to confirm availability. Reference: ${result.id.slice(0,8)}.`;if(submit)submit.textContent='Request sent';}
    catch(error){if(status)status.textContent=error instanceof Error?error.message:'Unable to request a viewing.';if(submit){submit.disabled=false;submit.textContent='Request viewing';}}
    return;
  }
  if (form.id !== 'enquiry-form') return;
  event.preventDefault();
  const propertyId = form.closest('#property-detail')?.querySelector<HTMLElement>('[data-enquire]')?.dataset.enquire;
  const data = new FormData(form);
  const status = form.querySelector<HTMLElement>('[role="status"]');
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (submit?.disabled) return;
  if (submit) { submit.disabled = true; submit.textContent = 'Sending…'; }
  try {
    const result = await submitEnquiry({ type: 'property', propertyId, name: String(data.get('name')), email: String(data.get('email')), phone: String(data.get('phone') || ''), message: String(data.get('message')), consent: data.get('consent') === 'on', idempotencyKey: form.dataset.idempotencyKey ?? crypto.randomUUID(), website: String(data.get('website') || '') });
    trackConfirmedLead(result.id, propertyId ? 'property' : 'general');
    form.reset(); if (status) status.textContent = `Thank you. Your enquiry has been received. A Hilltop Properties representative will contact you. Reference: ${result.id.slice(0, 8)}.`;
    if (submit) submit.textContent = 'Enquiry sent';
  } catch (error) {
    if (status) status.textContent = error instanceof Error ? error.message : 'Unable to submit your enquiry.';
    if (submit) { submit.disabled = false; submit.textContent = 'Send enquiry'; }
  }
});

if(new URLSearchParams(location.search).get('alert')==='configure'){
  const params=new URLSearchParams(location.search);
  params.delete('alert');
  history.replaceState(null,'',`${location.pathname}${params.size?`?${params}`:''}${location.hash}`);
  window.setTimeout(openAlertDialog,0);
}
syncSearchForm();
updateComparisonLink();
installCategoryImageFallbacks();
void Promise.all([setupOptions(), setupAccount(), loadCatalogue(), loadFeaturedGallery()]);

const quickSort = document.querySelector<HTMLSelectElement>('#quick-sort');
function syncQuickSort() { if (quickSort) quickSort.value = new URLSearchParams(location.search).get('sort') || 'newest'; }
syncQuickSort();
quickSort?.addEventListener('change', () => { const params = new URLSearchParams(location.search); params.set('sort', quickSort.value); params.delete('page'); history.pushState(null, '', `${location.pathname}?${params}#properties`); dispatchNavigationChange(); syncSearchForm(); void loadCatalogue(); });
window.addEventListener('popstate', () => { syncQuickSort(); updateComparisonButtons(); void updateMapView(); });

// Keep the narrow catalogue focused on quick search; detailed fields stay in the drawer.
const mobileFilters = matchMedia('(max-width:720px)');
const quickFields = [...document.querySelectorAll<HTMLElement>('.catalogue-page #property-search > label')].slice(1);
function arrangeQuickFields() {
  const panel=document.querySelector<HTMLElement>('#advanced-search');
  if(!panel)return;
  // Lookup feedback follows its filter field into the mobile drawer, rather
  // than introducing new rows above the catalogue after the first paint.
  const feedbackFor = (field: HTMLElement) => {
    const select = field.querySelector<HTMLSelectElement>('select[id]');
    return select ? document.getElementById(`${select.id}-lookup-status`)?.closest<HTMLElement>('.search-lookup-controls') : null;
  };
  if (mobileFilters.matches) {
    [...quickFields].reverse().forEach(field => {
      const feedback = feedbackFor(field);
      panel.prepend(field);
      if (feedback) field.after(feedback);
    });
    panel.hidden = true;
  } else {
    const button = document.querySelector('#property-search > button');
    quickFields.forEach(field => {
      const feedback = feedbackFor(field);
      if (feedback && panel.contains(feedback)) button?.before(feedback);
    });
    quickFields.forEach(field => button?.before(field));
  }
}
arrangeQuickFields();
mobileFilters.addEventListener('change', () => {
  if (filterDialog?.open) { filterDialog.close(); }
  arrangeQuickFields();
});

installPropertyImageFallbacks();

// Arrow-key navigation keeps listing tabs operable without a pointer.
const listingTabs=[...document.querySelectorAll<HTMLButtonElement>('.search-tabs [role="tab"]')];
listingTabs.forEach((tab,index)=>tab.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const next=event.key==='Home'?0:event.key==='End'?listingTabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+listingTabs.length)%listingTabs.length;
  listingTabs[next].focus();listingTabs[next].click();
}));

document.querySelector('#search-type')?.addEventListener('change', () => updateCategoryFilters(true));
