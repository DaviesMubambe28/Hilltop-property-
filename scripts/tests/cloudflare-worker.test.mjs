import { test } from 'node:test';
import assert from 'node:assert/strict';
import localWorker, { makeWorker } from '../../cloudflare/worker.mjs';
const origin='http://127.0.0.1:8787';
function fixture() {
  const paths=[]; let calls=0;
  const env={ ASSETS:{async fetch(req){const path=new URL(req.url).pathname;paths.push(path);const ok=['/index.html','/property.html','/properties.html','/sign-in.html','/assets/example.js','/sitemap.xml'].includes(path);return new Response(req.method==='HEAD'?null:path,{status:ok?200:404,headers:{'Content-Type':path.endsWith('.js')?'application/javascript':'text/html'}});}} };
  const worker=makeWorker(async ()=>{calls++; return Response.json([])});
  return {paths,env,request:(path,method='GET')=>worker.fetch(new Request(origin+path,{method}),env),calls:()=>calls};
}
test('root resolves index with noindex and security headers',async()=>{const f=fixture();const r=await f.request('/');assert.equal(r.status,200);assert.deepEqual(f.paths,['/index.html']);assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');assert.equal(r.headers.get('x-frame-options'),'DENY');assert.ok(r.headers.get('content-security-policy'));});
test('friendly property URL internally rewrites without redirect',async()=>{const f=fixture();const r=await f.request('/property/example-home?preview=demo');assert.equal(r.status,200);assert.deepEqual(f.paths,['/property.html']);assert.equal(r.headers.get('location'),null);});
test('friendly trailing slash preserved',async()=>{const f=fixture();assert.equal((await f.request('/property/example-home/')).status,200);assert.deepEqual(f.paths,['/property.html']);});
test('malformed property path returns 404',async()=>{const f=fixture();assert.equal((await f.request('/property/example/nested')).status,404);assert.deepEqual(f.paths,[]);});
test('HTML and assets keep original routes and content types',async()=>{const f=fixture();for(const p of ['/properties.html','/sign-in.html','/assets/example.js','/sitemap.xml'])assert.equal((await f.request(p)).status,200);assert.equal((await f.request('/assets/example.js')).headers.get('content-type'),'application/javascript');});
test('unknown path returns actual 404',async()=>{const f=fixture();assert.equal((await f.request('/unknown')).status,404);});
test('local robots disallow crawling',async()=>{const f=fixture();assert.match(await (await f.request('/robots.txt')).text(),/Disallow: \//);});
test('sitemap disabled by default, no network access',async()=>{const f=fixture();assert.equal((await f.request('/property-sitemap.xml')).status,503);assert.equal(f.calls(),0);});
test('enabled sitemap uses shared validated implementation',async()=>{const f=fixture();Object.assign(f.env,{HILLTOP_SITEMAP_ENABLED:'true',VITE_SITE_URL:'https://www.hilltopproperties.co.zm',VITE_SUPABASE_URL:'https://gqeysaqfholtxkkbvemy.supabase.co',VITE_SUPABASE_ANON_KEY:'sb_publishable_test_only'});const r=await f.request('/property-sitemap.xml');assert.equal(r.status,200);assert.match(await r.text(),/<urlset/);assert.equal(f.calls(),1);});
test('enabled but missing credentials fails closed without network',async()=>{const f=fixture();f.env.HILLTOP_SITEMAP_ENABLED='true';assert.equal((await f.request('/property-sitemap.xml')).status,503);assert.equal(f.calls(),0);});
test('HEAD returns no body and POST rejected',async()=>{const f=fixture();assert.equal(await (await f.request('/','HEAD')).text(),'');const r=await f.request('/property/example','POST');assert.equal(r.status,405);assert.equal(r.headers.get('allow'),'GET, HEAD');});

test('local entry point rejects non-loopback requests',async()=>{const r=await localWorker.fetch(new Request('https://www.hilltopproperties.co.zm/'),{});assert.equal(r.status,403);});
