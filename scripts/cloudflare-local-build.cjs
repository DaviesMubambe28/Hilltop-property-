const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
if(pkg.name!=='hilltop-properties-zambia') throw new Error('Not the Hilltop project');
const vite=path.join(root,'node_modules','vite','bin','vite.js');
if(!fs.existsSync(vite)) throw new Error('Local Vite installation not found');
const env={...process.env,
  VITE_SUPABASE_URL:'https://hilltop-test.invalid',
  VITE_SUPABASE_ANON_KEY:'local-disabled',
  VITE_SITE_URL:'http://127.0.0.1:8787',
  VITE_GA_MEASUREMENT_ID:'disabled',
  VITE_PROPERTY_MANAGEMENT_URL:'disabled',
  VITE_WHATSAPP_NUMBER:'disabled'};
const result=spawnSync(process.execPath,[vite,'build','--outDir','work/cloudflare-local-dist','--emptyOutDir'],{cwd:root,env,stdio:'inherit'});
if(result.error) throw result.error;
if(result.status!==0) process.exit(result.status??1);
console.log('LOCAL CLOUDFLARE BUILD READY. Supabase and GA4 configuration disabled. Normal dist and .env files unchanged.');
