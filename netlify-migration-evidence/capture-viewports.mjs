import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const base = 'http://127.0.0.1:4174';
const widths = [320, 375, 390, 430, 768, 1024, 1440, 1920];
const pages = [
  ['homepage', '/'],
  ['catalogue', '/properties.html?preview=demo'],
  ['property-detail', '/property/demo-kabulonga-family-house?preview=demo'],
  ['sign-in', '/sign-in.html'],
  ['admin', '/admin.html'],
];

await mkdir('netlify-migration-evidence/screenshots', { recursive: true });
const browser = await chromium.launch({ headless: true });
for (const width of widths) {
  const height = width <= 430 ? 900 : width === 768 ? 1024 : width <= 1024 ? 900 : 1080;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  for (const [name, route] of pages) {
    await page.goto(base + route, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => undefined);
    await page.screenshot({
      path: path.resolve('netlify-migration-evidence/screenshots', `${width}-${name}.png`),
      fullPage: true,
    });
  }
  await context.close();
}
await browser.close();
