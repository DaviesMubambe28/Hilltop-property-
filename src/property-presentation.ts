import type { Property } from './types';
import { safeText } from './validation';
import { resolvePropertyImage } from './services/property-media';

export interface PropertyFact { label: string; value: string }

const imageGenerations = new WeakMap<ParentNode, number>();
export async function hydratePropertyImages(root:ParentNode):Promise<void>{
  const generation = (imageGenerations.get(root) ?? 0) + 1;
  imageGenerations.set(root, generation);
  const elements=Array.from(root.querySelectorAll<HTMLImageElement>('img[data-storage-path]'));
  const paths=[...new Set(elements.map(element=>element.dataset.storagePath||''))];
  await Promise.all(paths.map(async path=>{
    let url:string|null=null;
    try{url=await resolvePropertyImage(path);}catch{/* Keep the honest unavailable state. */}
    if(generation!==imageGenerations.get(root))return;
    for(const element of elements){
      if(!element.isConnected||element.dataset.storagePath!==path)continue;
      if(url)element.src=url;
      else {
        const region=element.closest<HTMLElement>('.property-image');
        if(region){
          element.closest('a')?.remove();
          element.remove();
          region.classList.add('no-image');
          if(!region.querySelector('.missing-photo')){
            const message=document.createElement('p');
            message.className='missing-photo';
            message.textContent='Photograph unavailable';
            region.append(message);
          }
        }else{
          element.removeAttribute('src');
          element.hidden=true;
        }
      }
    }
  }));
}

export function propertyPrice(property: Property): string {
  if (property.price === null) return 'Price on enquiry';
  const amount = new Intl.NumberFormat('en-ZM', { maximumFractionDigits: 2 }).format(property.price);
  const price = property.currency === 'ZMW' ? `K${amount}` : property.currency === 'USD' ? `US$${amount}` : `${property.currency} ${amount}`;
  return property.price_period && property.price_period !== 'once' ? `${price} / ${property.price_period}` : price;
}

export function renderFeaturedPropertyTile(property: Property, preview = false): string {
  const image = [...property.images]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.position - b.position)[0];
  const href = `/property/${encodeURIComponent(property.slug)}${preview ? '?preview=demo' : ''}`;
  const title = safeText(property.title);
  const price = safeText(propertyPrice(property));
  const label = property.listing_type === 'sale'
    ? 'For sale'
    : property.listing_type === 'rent'
      ? 'To rent'
      : 'Investment';
  const facts = propertyFacts(property)
    .filter(fact => fact.value !== 'Not provided' && fact.label !== 'Type')
    .slice(0, 2);
  const factsMarkup = facts.map(fact => `
    <span class="featured-tile-fact">
      ${safeText(fact.value)}
      <span>${safeText(fact.label)}</span>
    </span>
  `).join('');
  const imageMarkup = image
    ? `<img data-storage-path="${safeText(image.storage_path)}" alt="" width="720" height="480" loading="lazy" decoding="async" />`
    : '<p class="missing-photo">Property photographs<br/><small>Not yet available</small></p>';

  return `
    <article class="featured-property-tile">
      <div class="featured-tile-photo property-image${image ? '' : ' no-image'}">
        ${imageMarkup}
      </div>
      <a class="featured-tile-link" href="${href}">
        <span class="featured-tile-status">${label}</span>
        ${preview ? '<span class="featured-tile-demo">Demonstration listing</span>' : ''}
        <div class="featured-tile-content">
          <h3>${title}</h3>
          <p class="featured-tile-location">${safeText(property.location?.name || 'Location on enquiry')}</p>
          <div class="featured-tile-meta">
            <span class="featured-tile-price">${price}</span>
            ${factsMarkup}
          </div>
        </div>
      </a>
    </article>
  `;
}

export function propertyFacts(property: Property): PropertyFact[] {
  const number = (value: number | null, unit = '') => value === null ? 'Not provided' : `${value}${unit}`;
  const land = { label: 'Land area', value: number(property.land_size, ` ${property.land_unit || 'm²'}`) };
  const floor = { label: 'Floor area', value: number(property.floor_size, ' m²') };
  const category = property.property_type?.slug;
  if (['plot', 'farm', 'estate', 'land'].includes(category || '')) return [land, { label: 'Type', value: property.property_type?.name || 'Property' }];
  if (['office', 'retail', 'commercial', 'warehouse'].includes(category || '')) return [floor, { label: 'Washrooms', value: number(property.bathrooms) }, land];
  return [{ label: 'Bedrooms', value: number(property.bedrooms) }, { label: 'Bathrooms', value: number(property.bathrooms) }, floor, land];
}

// Decorative icons supplement (never replace) the visible specification labels.
function referenceFactIcon(label: string): string {
  const paths = label === 'Bedrooms'
    ? '<path d="M3 18v3m18-3v3M3 8v10h18v-5a2 2 0 0 0-2-2h-8v7M3 11h6a2 2 0 0 1 2 2v5"/>'
    : label === 'Bathrooms' || label === 'Washrooms'
      ? '<path d="M3 12h18M5 12v3a4 4 0 0 0 4 4h6a4 4 0 0 0 4-4v-3M7 19l-1 2m12-2 1 2M7 12V6a2 2 0 1 1 4 0"/>'
      : label === 'Land area' || label === 'Floor area'
        ? '<path d="m3 15 12-12 6 6L9 21 3 15Zm5-5 3 3m1-7 3 3m-11 5 3 3"/>'
        : '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6m-6 4h6"/>';
  return `<svg class="hp-reference-fact-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
}

export function renderPropertyCard(property: Property, preview = false, homepage = false, featured = false): string {
  const image = [...property.images]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.position - b.position)[0];
  const href = `/property/${safeText(property.slug)}${preview ? '?preview=demo' : ''}`;
  const label = property.listing_type === 'sale'
    ? 'For sale'
    : property.listing_type === 'rent'
      ? 'To rent'
      : 'Investment';
  const verificationLabel = property.verification_status === 'verified' ? ' · Verified' : '';
  const allFacts = propertyFacts(property);
  const homepageFacts = allFacts.filter(fact => fact.value !== 'Not provided').slice(0, 3);
  const facts = homepageFacts.length ? homepageFacts : allFacts.slice(0, 2);
  const cardClass = (homepage ? 'property-card homepage-listing-card' : 'property-card') + (featured ? ' hp-featured-compact' : '');
  const agentName = property.agent?.name?.trim();
  const agentInitials = agentName ? agentName.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase() : '';
  const agentMarkup = agentName
    ? `<div class="hp-reference-agent"><span class="hp-reference-avatar" aria-hidden="true">${safeText(agentInitials)}</span><span class="hp-reference-agent-text"><small>Listing agent</small><strong>${safeText(agentName)}</strong></span></div>`
    : '<div class="hp-reference-agent"><span class="hp-reference-agent-text"><small>Enquiries</small><strong>Hilltop Properties</strong></span></div>';
  const propertyTypeMarkup = property.property_type?.name
    ? `<span class="hp-reference-type">${safeText(property.property_type.name)}</span>`
    : '';
  const imageMarkup = image
    ? `<a href="${href}" tabindex="-1" aria-hidden="true"><img data-storage-path="${safeText(image.storage_path)}" alt="" width="720" height="480" loading="lazy" decoding="async" /></a>`
    : '<p class="missing-photo">Property photographs<br/><small>Not yet available</small></p>';
  const factsMarkup = facts
    .map(fact => `<div><dt>${referenceFactIcon(fact.label)}${safeText(fact.label)}</dt><dd>${safeText(fact.value)}</dd></div>`)
    .join('');

  const priceMarkup = `<p class="price hp-ledger hp-card-price">${safeText(propertyPrice(property))}</p>`;
  const titleMarkup = `<h3><a href="${href}">${safeText(property.title)}</a></h3>`;
  return `<article class="${cardClass} hp-card hp-reference-card" data-property-id="${safeText(property.id)}">
    <div class="property-image hp-card-media${image ? '' : ' no-image'}">
      ${imageMarkup}
      <div class="hp-reference-badges">${property.is_featured ? '<span class="hp-reference-featured">Featured</span>' : ''}<span class="hp-reference-status">${label}${verificationLabel}</span></div>
      ${propertyTypeMarkup}
      <button type="button" data-save="${safeText(property.id)}" aria-pressed="false" aria-label="Save ${safeText(property.title)}">♡</button>
      ${preview && image ? '<small class="card-image-note">Demonstration image</small>' : ''}
    </div>
    <div class="property-body hp-card-body">
      ${featured ? `<div class="hp-featured-title-row">${titleMarkup}${priceMarkup}</div>` : `${priceMarkup}
      ${titleMarkup}`}
      <p class="property-location">${safeText(property.location?.name || 'Location on enquiry')}</p>
      ${featured ? `<div class="hp-reference-bottom">${agentMarkup}</div>
      <dl class="ledger">${factsMarkup}</dl>` : `<dl class="ledger">${factsMarkup}</dl>
      <div class="hp-reference-bottom">${agentMarkup}</div>`}
      <div class="card-actions">
        <a class="property-link" href="${href}">View property →</a>
        <button type="button" class="link-button" data-compare="${safeText(property.slug)}" aria-pressed="false">Compare</button>
      </div>
    </div>
  </article>`;
}
