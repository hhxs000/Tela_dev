// Headless-Edge screenshot helper for visual checks.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/shot.mjs <scenario> [width] [height] [baseUrl]
//   scenario: canvas | script | structure | board | assets | bible | settings | focus
// Output: dev/shots/<scenario>-<width>x<height>.png ; prints console/page errors.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const [scenario = 'canvas', width = '1600', height = '900', base = 'http://127.0.0.1:17898'] = process.argv.slice(2);
const outDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dev', 'shots');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: 1 });
// THEME=dark → how the panel looks when ZCode (or the system) is in dark mode
const dark = process.env.THEME === 'dark';
if (dark) await page.emulateMedia({ colorScheme: 'dark' });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(`${base}/?mock=1`, { waitUntil: 'load' });
try {
  await page.waitForSelector('.topbar', { timeout: 20000 });
} catch {
  const rootHtml = await page.evaluate(() => document.getElementById('root')?.innerHTML.slice(0, 600));
  console.log(JSON.stringify({ failure: 'topbar did not appear', errors, rootHtml }, null, 1));
  await page.screenshot({ path: join(outDir, `FAIL-${scenario}-${width}x${height}.png`) });
  await browser.close();
  process.exit(1);
}
await page.waitForTimeout(500);

const LABEL = { script: '剧本页', structure: '结构板', board: '分镜表', assets: '素材', bible: '设定' };
const dock = async (title) => {
  await page.click(`.dock-btn[title="${title}"]`);
  await page.waitForTimeout(600);
};
const openView = (name) => (name === 'settings' ? page.click('.topbar .icon-btn[title="设置与自定义"]').then(() => page.waitForTimeout(600)) : dock(LABEL[name] ?? name));

if (scenario !== 'canvas' && scenario !== 'focus') await openView(scenario);
if (scenario === 'focus') {
  await dock('画布');
  await page.click('.node[data-kind="scene"] .node-head');
  await page.waitForTimeout(200);
}

const file = join(outDir, `${scenario}${dark ? '-dark' : ''}-${width}x${height}.png`);
await page.screenshot({ path: file });
const counts = await page.evaluate(() => ({
  nodes: document.querySelectorAll('.node').length,
  blocks: document.querySelectorAll('.block').length,
  shots: document.querySelectorAll('.shots tbody tr').length,
}));
console.log(JSON.stringify({ file, ...counts, errors }, null, 1));
await browser.close();
