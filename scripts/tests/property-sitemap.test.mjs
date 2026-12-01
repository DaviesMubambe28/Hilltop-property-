import test from 'node:test';
import assert from 'node:assert/strict';
import { createPropertySitemap, makeHandler } from '../../netlify/functions/property-sitemap.mjs';
const env = {VITE_SITE_URL:'https://www.hilltopproperties.co.zm', VITE_SUPABASE_URL:'https://gqeysaqfholtxkkbvemy.supabase.co', VITE_SUPABASE_ANON_KEY:'sb_publishable_synthetic_only'};
const row = (slug, extra={}) => ({slug,status:'published',review_status:'published',is_available:true,...extra});
const response = rows => Response.json(rows);
const request = (method='GET') => new Request('https://example.invalid/property-sitemap.xml', {method});
function sequence(...pages) { let i=0; return async () => { assert.ok(i<pages.length); return response(pages[i++]); }; }
test('canonical links, no demo fixtures, minimal fields, filters and pagination', async () => {
  const pages = [[row('demo-test'), row('first-home')],[row('second-home')],[]];
  let i=0;
  const xml = await createPropertySitemap(env, async (url, opts) => {
    assert.equal(url.origin, env.VITE_SUPABASE_URL);
    assert.equal(url.pathname, '/rest/v1/properties');
    assert.equal(url.searchParams.get('select'),'slug,status,review_status,is_available');
    assert.equal(url.searchParams.get('status'),'eq.published');
    assert.equal(url.searchParams.get('review_status'),'eq.published');
    assert.equal(url.searchParams.get('is_available'),'eq.true');
    assert.equal(url.searchParams.get('order'),'slug.asc');
    assert.equal(url.searchParams.get('slug'),[null,'gt.first-home','gt.second-home'][i]);
    assert.equal(opts.headers.apikey,env.VITE_SUPABASE_ANON_KEY);
    assert.equal(opts.headers.Authorization,undefined);
    assert.equal(opts.redirect,'error');
    return response(pages[i++]);
  });
  assert.equal(i,3); assert.match(xml,/https:\/\/www\.hilltopproperties\.co\.zm\/property\/first-home/); assert.match(xml,/\/property\/second-home/); assert.doesNotMatch(xml,/demo-test/); assert.equal((xml.match(/<loc>/g)||[]).length,2);
});
test('genuinely empty inventory is valid XML', async () => { const xml=await createPropertySitemap(env,sequence([])); assert.doesNotMatch(xml,/<loc>/); assert.match(xml,/<\/urlset>/); });
for (const [label,bad] of Object.entries({draft:row('draft',{status:'draft'}),review:row('review',{review_status:'draft'}),unavailable:row('sold',{is_available:false}),malformed:row('../private'),duplicate:row('first-home')})) {
  test(`fails closed for ${label} after an earlier valid page`, async () => {
    const r=await makeHandler(env,sequence([row('first-home')],[bad]))(request()); assert.equal(r.status,503); assert.doesNotMatch(await r.text(),/first-home|private|<loc>/); assert.equal(r.headers.get('cache-control'),'no-store');
  });
}
test('upstream error after partial inventory returns 503, not partial XML', async () => { let i=0; const r=await makeHandler(env,async()=>i++===0?response([row('first-home')]):new Response('secret error',{status:403}))(request()); assert.equal(r.status,503); assert.doesNotMatch(await r.text(),/first-home|secret/); });
test('network error is generic 503',async()=>{const r=await makeHandler(env,async()=>{throw new Error('private upstream detail')})(request()); assert.equal(r.status,503); assert.doesNotMatch(await r.text(),/private upstream/);});
test('reject wrong backend, localhost origin and privileged key before network access', async()=>{for(const e of [{...env,VITE_SUPABASE_URL:'https://other.supabase.co'},{...env,VITE_SITE_URL:'http://localhost:4173'},{...env,VITE_SUPABASE_ANON_KEY:'sb_secret_unsafe'},{...env,VITE_SUPABASE_ANON_KEY:`x.${Buffer.from(JSON.stringify({role:'service_role',ref:'gqeysaqfholtxkkbvemy'})).toString('base64url')}.x`}]) {let called=false;const r=await makeHandler(e,async()=>{called=true;return response([])})(request());assert.equal(r.status,503);assert.equal(called,false);}});
test('legacy anon key accepted with bearer header', async()=>{const key=`x.${Buffer.from(JSON.stringify({role:'anon',ref:'gqeysaqfholtxkkbvemy'})).toString('base64url')}.x`;const xml=await createPropertySitemap({...env,VITE_SUPABASE_ANON_KEY:key},async(url,opts)=>{assert.equal(opts.headers.Authorization,`Bearer ${key}`);return response([])});assert.match(xml,/<urlset/);});
test('GET XML, HEAD empty, POST rejected without fetch', async()=>{const get=await makeHandler(env,sequence([]))(request());assert.equal(get.status,200);assert.match(get.headers.get('content-type'),/application\/xml/);const head=await makeHandler(env,sequence([]))(request('HEAD'));assert.equal(head.status,200);assert.equal(await head.text(),'');let called=false;const post=await makeHandler(env,async()=>{called=true;return response([])})(request('POST'));assert.equal(post.status,405);assert.equal(called,false);});
test('V1 inventory cap returns 503 instead of truncating', async()=>{let i=0;const r=await makeHandler(env,async()=>response(Array.from({length:500},()=>row(`home-${String(i++).padStart(6,'0')}`))))(request());assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/<loc>/);});
