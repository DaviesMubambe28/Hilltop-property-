import { makeHandler } from '../netlify/functions/property-sitemap.mjs';

// Local-only candidate. Production configuration and selective routing require separate approval.
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://*.supabase.co https://*.tile.openstreetmap.org; script-src 'self' https://www.googletagmanager.com; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://www.google-analytics.com https://*.tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; frame-src https://www.openstreetmap.org; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
};
function protect(response) {
  const headers = new Headers(response.headers);
  for (const [key,value] of Object.entries(securityHeaders)) headers.set(key,value);
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}
function message(request, body, status, headers = {}) {
  return new Response(request.method === 'HEAD' ? null : body, {status, headers: {'Content-Type': 'text/plain; charset=utf-8', ...headers}});
}
export function makeWorker(fetcher = fetch) {
  return { async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return protect(message(request, 'Method not allowed', 405, {Allow:'GET, HEAD'}));
    if (url.pathname === '/robots.txt') return protect(message(request,'User-agent: *\nDisallow: /\n',200));
    if (url.pathname === '/property-sitemap.xml') {
      if (env.HILLTOP_SITEMAP_ENABLED !== 'true') return protect(message(request,'Sitemap disabled in local environment.',503,{'Retry-After':'300'}));
      return protect(await makeHandler(env, fetcher)(request));
    }
    if (url.pathname === '/') url.pathname = '/index.html';
    else if (/^\/property\/[a-z0-9-]+\/?$/.test(url.pathname)) url.pathname = '/property.html';
    else if (url.pathname.startsWith('/property/')) return protect(message(request,'Not found',404));
    // No SPA catch-all: unknown paths retain the asset service's 404 response.
    return protect(await env.ASSETS.fetch(new Request(url, request)));
  }};
}
// Even accidentally supplied live credentials cannot enable outbound sitemap calls here.
const localWorker = makeWorker(async () => { throw new Error('Outbound sitemap access disabled in local candidate'); });
export default { async fetch(request, env) {
  if (!['127.0.0.1','localhost','[::1]'].includes(new URL(request.url).hostname)) {
    return protect(message(request,'Local candidate only',403));
  }
  return localWorker.fetch(request, env);
}};
