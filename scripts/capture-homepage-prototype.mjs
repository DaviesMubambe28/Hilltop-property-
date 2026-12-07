import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const output = 'reports/homepage-prototype';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(15_000);
  await page.goto('http://127.0.0.1:4173/homepage-prototype.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  await page.evaluate(async () => {
    const height = document.documentElement.scrollHeight;
    for (let y = 0; y < height; y += Math.max(320, Math.floor(innerHeight * .72))) {
      scrollTo(0, y);
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    document.documentElement.style.scrollBehavior = 'auto';
    scrollTo(0, 0);
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${output}/prototype-${viewport.width}-full.png`, fullPage: true });
  await page.screenshot({ path: `${output}/prototype-${viewport.width}-viewport.png` });
  const cards = await page.locator('.residence').evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height) };
  }));
  results.push({
    viewport,
    documentHeight: await page.evaluate(() => document.documentElement.scrollHeight),
    horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    brokenImages: await page.evaluate(() => [...document.images].filter(image => image.complete && !image.naturalWidth).map(image => image.getAttribute('src'))),
    prototypeLabels: await page.locator('.residence-photo>span').count(),
    cards,
    sections: await page.locator('main>section').count(),
  });
  await page.close();
}

await writeFile(`${output}/inspection.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
await browser.close();
