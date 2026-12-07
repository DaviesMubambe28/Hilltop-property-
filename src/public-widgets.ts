import { supabase } from './supabase';
import { currentProfile } from './services/auth';
import { buildAccountSignInUrl } from './auth-navigation';
import { AccountAccessError } from './account-access';

export function whatsappUrl(number: string, message: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

export interface AssistantSearchFilters {
  listing: 'sale' | 'rent' | 'investment';
  query?: string;
  bedrooms?: number;
  maxPrice?: number;
  currency?: 'ZMW' | 'USD';
  amenities?: string[];
}

export function parseAssistantSearch(message: string): AssistantSearchFilters {
  const text = message.toLowerCase();
  const listing: AssistantSearchFilters['listing'] = text.includes('rent') || text.includes('rental')
    ? 'rent'
    : text.includes('invest') ? 'investment' : 'sale';
  const knownLocations=['lusaka','livingstone','chongwe','ndola','kitwe','kabwe','kasama','chipata','roma','kabulonga','woodlands','chamba valley','salama park','meanwood'];
  const query=knownLocations.find(place=>text.includes(place));
  const bedroomsMatch=text.match(/(\d{1,2})[\s-]*(?:bed|bedroom)/);
  const bedrooms=bedroomsMatch?Number(bedroomsMatch[1]):undefined;
  const usd=/\b(?:usd|\$)\b/i.test(text);
  const priceMatch=text.match(/(?:under|below|max(?:imum)?|budget(?: of)?|k|zmw|usd|\$)\s*([0-9][0-9,.]*(?:[kKmM])?)/i);
  let maxPrice: number|undefined;
  if(priceMatch){
    const raw=priceMatch[1].trim().replace(/,/g,'').toLowerCase();
    const multiplier=raw.endsWith('m')?1_000_000:raw.endsWith('k')?1_000:1;
    const base=Number(raw.replace(/[km]$/,''));
    if(Number.isFinite(base)&&base>=0)maxPrice=base*multiplier;
  }
  const amenities = ['borehole','solar','gated-community','title-deeds','serviced-plot','water-tank','road-frontage','electricity']
    .filter(feature => text.includes(feature === 'gated-community' ? 'gated' : feature));
  if(/not in lusaka|without lusaka|exclude lusaka/.test(text)) return {listing,currency:usd?'USD':'ZMW',amenities};
  return {listing,query,bedrooms,maxPrice,currency:usd?'USD':'ZMW',amenities};
}

export function searchUrl(message: string): string {
  const filters=parseAssistantSearch(message);
  const params=new URLSearchParams();
  params.set('listing',filters.listing);
  if(filters.query)params.set('q',filters.query);
  if(filters.bedrooms!==undefined)params.set('bedrooms',String(filters.bedrooms));
  if(filters.maxPrice!==undefined){params.set('maxPrice',String(filters.maxPrice));params.set('currency',filters.currency??'ZMW');}
  if(filters.amenities?.length)params.set('amenities',filters.amenities.join(','));
  return `/properties.html?${params}`;
}

export function installSafetyNotice(): void {
  const strip = document.querySelector<HTMLElement>('#property-safety');
  if (!strip) return;
  try {
    if (localStorage.getItem('hilltop-safety-dismissed') === 'true') {
      strip.hidden = true;
      return;
    }
  } catch {
    // Storage may be unavailable; keep the notice visible.
  }
  strip.querySelector('[data-dismiss-safety]')?.addEventListener('click', () => {
    strip.hidden = true;
    try { localStorage.setItem('hilltop-safety-dismissed', 'true'); } catch { /* Notice remains dismissed for this page. */ }
  });
}

export function installPublicWidgets(): void {
  if (document.querySelector('.floating-support')) return;
  const support = document.createElement('div');
  support.className = 'floating-support';

  const assistant = document.createElement('section');
  assistant.className = 'property-assistant';
  assistant.hidden = true;
  assistant.setAttribute('aria-label', 'Hilltop Property Assistant');
  assistant.innerHTML = `<header><div><b>Hilltop Property Assistant</b><small>Property guidance and live search</small></div><button type="button" data-chat-close aria-label="Close property assistant">×</button></header><div class="assistant-conversation" role="log" aria-live="polite"><p class="assistant-message">Welcome to Hilltop Properties Zambia! I’m your Hilltop Property Assistant. How can I help you with your next property journey?</p><div class="assistant-actions"><a href="/properties.html?listing=sale">Find a property</a><a href="/properties.html?listing=rent">Find a rental</a><a href="/properties.html?q=land">Buy land</a><a href="/properties.html?listing=investment">Explore investments</a><a href="/sell.html">Sell my property</a><a href="/contact.html?type=viewing">Request a viewing</a><a href="/contact.html">Contact an agent</a></div></div><form class="assistant-form"><label class="sr-only" for="assistant-message">Ask about a property</label><input id="assistant-message" name="message" maxlength="300" placeholder="e.g. 3 bedrooms in Lusaka under K3000000" required/><button type="submit">Search</button></form>`;

  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'assistant-launcher';
  launcher.setAttribute('aria-label', 'Chat: open Hilltop Property Assistant');
  launcher.setAttribute('aria-expanded', 'false');
  launcher.title = 'Hilltop Property Assistant';
  launcher.innerHTML = '<svg aria-hidden="true" focusable="false" width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.7-.8L4 20.5l1.3-4.2a8.5 8.5 0 1 1 15.2-4.8Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8.5" cy="11.5" r="1" fill="#F7C928"/><circle cx="12" cy="11.5" r="1" fill="#F7C928"/><circle cx="15.5" cy="11.5" r="1" fill="#F7C928"/></svg>';

  launcher.addEventListener('click', () => {
    assistant.hidden = false;
    launcher.setAttribute('aria-expanded', 'true');
    assistant.querySelector<HTMLInputElement>('input')?.focus();
  });
  const closeAssistant = () => {
    assistant.hidden = true;
    launcher.setAttribute('aria-expanded', 'false');
    launcher.focus();
  };
  assistant.querySelector('[data-chat-close]')?.addEventListener('click', closeAssistant);
  assistant.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAssistant();
    }
  });
  assistant.querySelector<HTMLFormElement>('form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = assistant.querySelector<HTMLInputElement>('input');
    if (!input?.value.trim()) return;
    location.href = searchUrl(input.value.trim());
  });

  support.append(assistant, launcher);
  const whatsappNumber = import.meta.env.VITE_WHATSAPP_NUMBER;
  if (typeof whatsappNumber === 'string' && /^\d{8,15}$/.test(whatsappNumber)) {
    const propertyTitle = document.querySelector('h1')?.textContent?.trim();
    const propertyReference = document.querySelector<HTMLElement>('[data-property-reference]')?.dataset.propertyReference;
    const message = location.pathname.startsWith('/property') && propertyTitle
      ? `Hello Hilltop Properties Zambia. I am interested in ${propertyTitle}${propertyReference ? ` (${propertyReference})` : ''}. ${location.href}`
      : 'Hello Hilltop Properties Zambia. I would like assistance finding a property.';
    const whatsapp = document.createElement('a');
    whatsapp.className = 'whatsapp-float';
    whatsapp.href = whatsappUrl(whatsappNumber, message);
    whatsapp.target = '_blank';
    whatsapp.rel = 'noopener';
    whatsapp.setAttribute('aria-label', 'Chat with Hilltop on WhatsApp');
    whatsapp.dataset.tooltip = 'Chat with Hilltop on WhatsApp';
    whatsapp.innerHTML = '<svg aria-hidden="true" viewBox="0 0 32 32" width="27" height="27" fill="currentColor"><path d="M16 3a12 12 0 0 0-10.3 18.2L4 28l7-1.6A12 12 0 1 0 16 3Zm0 21.8c-1.8 0-3.5-.5-5-1.4l-.4-.2-4.1 1 1.1-4-.3-.4A9.7 9.7 0 1 1 16 24.8Zm5.3-7.2c-.3-.2-1.7-.8-2-.9-.3-.1-.5-.2-.7.2-.2.3-.8.9-1 1.1-.2.2-.4.2-.7.1-1.9-.9-3.2-1.7-4.5-3.9-.3-.6.3-.6.9-1.4.1-.2.1-.4 0-.6l-.9-2.1c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.2-1.2 2.9s1.2 3.3 1.4 3.6c.2.2 2.4 3.7 5.9 5.2.8.4 1.5.6 2 .7.8.3 1.6.2 2.2.1.7-.1 1.7-.7 1.9-1.4.2-.7.2-1.3.2-1.4-.1-.1-.4-.2-.7-.3Z"/></svg>';
    support.append(whatsapp);
  }
  const footer = document.querySelector<HTMLElement>('.hilltop-footer');
  if (document.body.classList.contains('catalogue-page') && footer) footer.before(support);
  else document.body.append(support);
}

async function updateAccountLinks() {
  let profile = null;
  let accountUnavailable = false;
  if (supabase) {
    try {
      profile = await currentProfile();
    } catch (error) {
      accountUnavailable = error instanceof AccountAccessError &&
        error.stage !== 'auth-user';
    }
  }
  document.querySelectorAll<HTMLAnchorElement>('a[href="/account.html"]').forEach((link)=>{
    if(link.classList.contains('hilltop-saved-link')) return;
    if(profile || accountUnavailable){
      if(/account|saved/i.test(link.textContent??''))link.textContent='My account';
      link.href='/account.html';
      return;
    }
    link.href=buildAccountSignInUrl();
    if(/account|saved/i.test(link.textContent??''))link.textContent='Sign in';
  });
}

if (typeof document !== 'undefined'){
  installSafetyNotice();
  installPublicWidgets();
  void updateAccountLinks();
}
