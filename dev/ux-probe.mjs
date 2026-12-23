// Focused probe: what happens to a loaded panel when the viewport shrinks to 420x800?
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const URL_ = process.env.UX_URL;
const say = (o) => console.log(JSON.stringify(o));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 560, height: 900 } });
page.setDefaultTimeout(6000);
const errs = [];
page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
page.on('console', (m) => m.type() === 'error' && errs.push('console: ' + m.text().slice(0, 120)));
await page.goto(URL_, { waitUntil: 'load' });
await page.waitForSelector('.topbar', { timeout: 15000 });
await page.waitForTimeout(500);
await page.click('.dock button[title="画布"]').catch(() => {});
await page.waitForTimeout(400);
const state = () => page.evaluate(() => ({
  view: document.querySelector('.dock .dock-btn.is-active .dock-label')?.textContent ?? '?',
  bodyChildren: document.getElementById('root')?.children.length ?? 0,
  topbar: !!document.querySelector('.topbar'),
  canvas: !!document.querySelector('.canvas'),
  dockBtns: [...document.querySelectorAll('.dock .dock-btn')].filter((b) => b.offsetParent !== null).length,
  dockRects: [...document.querySelectorAll('.dock .dock-btn')].slice(0, 3).map((b) => { const r = b.getBoundingClientRect(); return `${r.x | 0},${r.y | 0} ${r.width | 0}x${r.height | 0}`; }),
  docW: document.documentElement.clientWidth,
}));
say({ before: await state() });
await page.setViewportSize({ width: 420, height: 800 });
await page.waitForTimeout(900);
say({ after420: await state() });
await page.screenshot({ path: join(root, 'dev', 'shots', 'ux-probe-420-resize.png') });
await page.setViewportSize({ width: 560, height: 900 });
await page.waitForTimeout(700);
say({ back560: await state() });
// now try a fresh load directly at 420
await page.setViewportSize({ width: 420, height: 800 });
await page.goto(URL_, { waitUntil: 'load' });
await page.waitForSelector('.topbar', { timeout: 15000 });
await page.waitForTimeout(700);
say({ fresh420: await state() });
await page.screenshot({ path: join(root, 'dev', 'shots', 'ux-probe-420-fresh.png') });
say({ errs: errs.slice(0, 5) });
await browser.close();
