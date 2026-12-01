import { timingSafeEqual } from 'node:crypto';
import { makeWorker } from './worker.mjs';

const host = 'hilltop-properties-staging.devkasaka.workers.dev';
const username = 'hilltop-admin';
const passwordPattern = /^[a-f0-9]{64}$/;
const core = makeWorker(async () => { throw new Error('Staging backend access disabled'); });
const csp = "default-src 'self'; img-src 'self' data:; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";
function protect(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Content-Security-Policy', csp);
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('Vary', 'Authorization');
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}
function reply(request, status, text, extra = {}) {
  return protect(new Response(request.method === 'HEAD' ? null : text, {status, headers: {'Content-Type': 'text/plain; charset=utf-8', ...extra}}));
}
function authorized(header, secret) {
  if (!header || header.length > 256) return false;
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return false;
  try {
    const presented = Buffer.from(atob(match[1]), 'latin1');
    const expected = Buffer.from(`${username}:${secret}`, 'ascii');
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  } catch { return false; }
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  if (url.protocol !== 'https:' || url.hostname !== host || url.port) return reply(request, 403, 'Forbidden');
  const secret = env.HILLTOP_STAGING_PASSWORD;
  if (typeof secret !== 'string' || !passwordPattern.test(secret)) return reply(request, 503, 'Staging unavailable');
  if (!authorized(request.headers.get('Authorization'), secret)) return reply(request, 401, 'Authentication required', {'WWW-Authenticate': 'Basic realm="Hilltop private staging", charset="UTF-8"'});
  const headers = new Headers(request.headers);
  headers.delete('Authorization');
  headers.delete('Cookie');
  // Do not pass real backend credentials or the staging secret to the routing core.
  return protect(await core.fetch(new Request(request, {headers}), {ASSETS: env.ASSETS, HILLTOP_SITEMAP_ENABLED: 'false'}));
}};
