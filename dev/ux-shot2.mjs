import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const URL_ = process.env.UX_URL;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 560, height: 900 } });
page.setDefaultTimeout(6000);
await page.goto(URL_, { waitUntil: 'load' });
await page.waitForSelector('.topbar', { timeout: 15000 });
await page.waitForTimeout(400);
// canvas + console via add menu, then temporarily blank the key to see the no-AI state? instead: use RPC ai state as-is
await page.click('.dock button[title="添加卡片（双击空白处也可以）"]').catch(() => {});
await page.waitForSelector('.add-menu', { timeout: 3000 }).catch(() => {});
await page.screenshot({ path: join(root, 'dev', 'shots', 'ux-probe-addmenu.png') });
const hasAdd = await page.locator('.add-menu').count();
if (hasAdd) { await page.click('.add-menu button:has-text("创作台")'); await page.waitForTimeout(900); }
await page.screenshot({ path: join(root, 'dev', 'shots', 'ux-probe-console.png') });
const txt = await page.locator('.console .row .small').first().textContent().catch(() => 'n/a');
console.log(JSON.stringify({ noAiText: txt?.trim().slice(0, 60) }));
await browser.close();
