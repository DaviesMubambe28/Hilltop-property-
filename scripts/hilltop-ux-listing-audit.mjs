// Read-only public UX audit. No login, lead submissions, or tracking writes.
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const base = new URL(process.argv[2] || 'http://127.0.0.1:4173/');
const label = (process.argv[3] || 'baseline').replace(/[^a-zA-Z0-9_-]/g,'');
const out = path.resolve('work','ux-audit',label+'-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const report={origin:base.origin,profile:label,recordedAt:new Date().toISOString(),note:'Lab observations, not field Core Web Vitals. Load metrics sampled before scrolling and eager visual image checks. No live form submissions. Read-only search/signing POSTs permitted; all other mutation requests blocked.',pages:[],interactions:[]};
const allowedReadPost = u => u.hostname==='gqeysaqfholtxkkbvemy.supabase.co' && (u.pathname==='/rest/v1/rpc/search_property_ids_v2'||u.pathname.startsWith('/storage/v1/object/sign/property-media/'));
let detailPath;
try {
 for(const device of [{name:'desktop',width:1440,height:1000},{name:'mobile',width:390,height:844},{name:'small-mobile',width:320,height:740},{name:'slow-mobile',width:390,height:844,slow:true}]){
  let browser;
  detailPath=undefined;
  try {
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:device.width,height:device.height},isMobile:device.name!=='desktop',hasTouch:device.name!=='desktop',reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',route=>{const req=route.request();const method=req.method();const u=new URL(req.url());return ['GET','HEAD','OPTIONS'].includes(method)||(method==='POST'&&allowedReadPost(u))?route.continue():route.abort();});
  await context.addInitScript(()=>{window.__hilltopUX={lcp:null,cls:0,interactionMax:null,shiftWindow:0,shiftStart:0,lastShift:0};try{new PerformanceObserver(list=>{for(const e of list.getEntries())window.__hilltopUX.lcp=e.startTime;}).observe({type:'largest-contentful-paint',buffered:true});new PerformanceObserver(list=>{for(const e of list.getEntries()){if(e.hadRecentInput)continue;const v=window.__hilltopUX;if(e.startTime-v.lastShift>1000||e.startTime-v.shiftStart>5000){v.shiftWindow=0;v.shiftStart=e.startTime;}v.shiftWindow+=e.value;v.lastShift=e.startTime;v.cls=Math.max(v.cls,v.shiftWindow);}}).observe({type:'layout-shift',buffered:true});new PerformanceObserver(list=>{for(const e of list.getEntries())if(e.interactionId)window.__hilltopUX.interactionMax=Math.max(window.__hilltopUX.interactionMax||0,e.duration);}).observe({type:'event',buffered:true,durationThreshold:16});}catch{/* Some performance entry types may be unsupported; retain available lab observations. */}});
  const page=await context.newPage();
  if(device.slow){const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750});await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});}
  const errors=[];page.on('pageerror',e=>errors.push(e.name));
  for(const [name,route] of [['home','/'],['catalogue','/properties.html'],['rent-catalogue','/properties.html?listing=rent'],['sign-in','/sign-in.html'],['contact','/contact.html']]){
    if(device.slow&&!['home','catalogue','rent-catalogue'].includes(name))continue;
    await audit(name,route);
    if(['home','catalogue','rent-catalogue'].includes(name)){
      const link=page.locator('.hp-reference-card h3 a,.property-card h3 a').first();
      if(await link.count()){const href=await link.getAttribute('href');if(href){const u=new URL(href,base);if(u.origin===base.origin&&(/^\/property\/[a-z0-9-]+\/?$/.test(u.pathname)||u.pathname==='/property.html'))detailPath=u.pathname+u.search;}}
      if(name==='catalogue'&&device.name==='mobile')await interaction('mobile filter sheet',async()=>{const button=page.locator('.advanced').first();await button.click();const dialog=page.locator('#filter-dialog');await dialog.waitFor({state:'visible'});await dialog.screenshot({path:path.join(out,'mobile-filters.png')});await page.keyboard.press('Escape');return !(await dialog.isVisible());});
      if(name==='catalogue'&&device.name==='mobile')await interaction('search empty state (read only)',async()=>{await page.locator('#search-query').fill('hilltop-ux-audit-no-match-4197');await page.locator('#property-search > button[type=submit]').click();await page.getByText('No matching properties',{exact:true}).waitFor({state:'visible',timeout:20000});await page.screenshot({path:path.join(out,'mobile-empty-results.png')});return true;});
    }
    if(name==='home'&&device.name==='mobile')await interaction('mobile navigation',async()=>{const button=page.locator('.menu-button');await button.click();const menu=page.locator('#mobile-menu');await menu.waitFor({state:'visible'});await page.screenshot({path:path.join(out,'mobile-navigation.png')});await page.keyboard.press('Escape');return !(await menu.isVisible());});
  }
  if(detailPath){await audit('property-detail',detailPath);if(device.name==='mobile'){await interaction('mobile sticky viewing form (open only)',async()=>{await page.locator('.mobile-enquiry-bar [data-action=viewing]').click();await page.locator('#detail-viewing').waitFor({state:'visible'});await page.screenshot({path:path.join(out,'mobile-viewing-form.png')});return await page.locator('#detail-viewing input[name=name]').count()===1;});if(await page.locator('[data-gallery-index]:not([disabled])').count())await interaction('gallery keyboard close',async()=>{await page.locator('[data-gallery-index]:not([disabled])').first().click();await page.locator('#gallery-lightbox').waitFor({state:'visible'});await page.screenshot({path:path.join(out,'mobile-gallery.png')});await page.keyboard.press('Escape');return !(await page.locator('#gallery-lightbox').isVisible());});}}
  else report.interactions.push({device:device.name,name:'property-detail',status:'not verified: no published card discovered'});
  await context.close();
  async function interaction(name,fn){try{const passed=await fn();report.interactions.push({device:device.name,name,status:passed?'pass':'fail'});}catch(e){report.interactions.push({device:device.name,name,status:'fail',error:e.name});}}
  async function audit(name,route){errors.length=0;const row={device:device.name,page:name};try{const response=await page.goto(new URL(route,base).href,{waitUntil:'domcontentloaded',timeout:60000});row.http=response?.status()??null;await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]')&&!/Loading (available properties|property…|featured properties)/i.test(document.querySelector('main')?.innerText||''),{},{timeout:15000}).catch(()=>{});await page.waitForTimeout(device.slow?4000:1000);if(name==='rent-catalogue')await page.locator('.property-card').first().waitFor({state:'visible',timeout:15000}).catch(()=>{});row.metrics=await page.evaluate(()=>({...window.__hilltopUX,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,accountWarning:/Account services are (not connected|temporarily unavailable)/i.test(document.body.innerText),listingCards:document.querySelectorAll('.property-card').length,whatsapp:!!document.querySelector('.whatsapp-float'),visibleSmallControls:[...document.querySelectorAll('main button,main input:not([type=checkbox]),main select,.menu-button')].filter(el=>{const b=el.getBoundingClientRect();return b.width>0&&b.height>0&&b.height<44&&!el.closest('[aria-hidden=true]');}).map(el=>({tag:el.tagName,id:el.id||null,height:Math.round(el.getBoundingClientRect().height)})).slice(0,40)}));// Snapshot load metrics above, then prepare lazy images for visual evidence only.
    await page.evaluate(async()=>{const imgs=[...document.images]; for(const img of imgs){if(img.loading==='lazy')img.loading='eager';} const step=Math.max(240,Math.floor(innerHeight*.75)); const max=Math.min(document.documentElement.scrollHeight,20000);for(let y=0;y<max;y+=step){window.scrollTo(0,y);await new Promise(r=>setTimeout(r,90));}window.scrollTo(0,0);});
    await page.waitForFunction(()=>[...document.querySelectorAll('main img')].every(i=>i.complete && (i.naturalWidth>0 || !i.getAttribute('src'))),{},{timeout:15000}).catch(()=>{});
    row.images=await page.evaluate(()=>{const summarise=imgs=>({total:imgs.length,loaded:imgs.filter(i=>i.complete&&i.naturalWidth>0).length,notLoaded:imgs.filter(i=>!(i.complete&&i.naturalWidth>0)).map(i=>({alt:i.alt||'',hasSource:!!i.getAttribute('src'),complete:i.complete,listingImage:!!i.closest('.property-card')}))});return {main:summarise([...document.querySelectorAll('main img')]),listing:summarise([...document.querySelectorAll('.property-card img')]),explicitPhotoFallbacks:document.querySelectorAll('main .missing-photo,main .property-placeholder').length};});
    await page.screenshot({path:path.join(out,`${device.name}-${name}.png`),fullPage:true,timeout:60000});if(!device.slow){const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();row.axe=axe.violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)}));}row.pageErrors=[...errors];}catch(e){row.error=e.name;}report.pages.push(row);console.log(device.name,name,row.http??'ERROR',row.error??'captured');}
  } catch(e) {
    report.interactions.push({device:device.name,name:'profile execution',status:'incomplete',error:e.name});
    console.error(device.name,'PROFILE INCOMPLETE:',e.name);
    process.exitCode=1;
  } finally {if(browser)await browser.close().catch(()=>{});}
 }
} finally {await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log('UX evidence saved to '+out);}
