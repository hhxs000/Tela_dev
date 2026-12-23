// Mid-drag check: while a card is held by the pointer, its wires must already attach to where the card is now.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/drag-check.mjs [width] [height]
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));

const [width = '1600', height = '900'] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } });
page.setDefaultTimeout(6000);
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
await page.goto('http://127.0.0.1:17898/?mock=1', { waitUntil: 'load' });
await page.waitForSelector('.node', { timeout: 20000 });
await page.waitForTimeout(500);
await page.click('.zoom .icon-btn[title^="适配画布"]');
await page.waitForTimeout(500);
await mkdir(join(root, 'dev', 'shots'), { recursive: true });

/** world-space geometry of a card (its inline left/top are world units) and of every wire end */
const geometry = (nodeId) =>
  page.evaluate((id) => {
    const el = document.querySelector(`.node[data-node="${id}"]`);
    const left = parseFloat(el.style.left);
    const top = parseFloat(el.style.top);
    const r = el.getBoundingClientRect();
    const parent = el.parentElement.getBoundingClientRect();
    const scale = r.width / el.offsetWidth; // canvas zoom
    return {
      out: { x: Math.round(left + el.offsetWidth), y: Math.round(top + 26) },
      bottom: { x: Math.round(left + el.offsetWidth / 2), y: Math.round(top + el.offsetHeight + 4) },
      top: { x: Math.round(left + el.offsetWidth / 2), y: Math.round(top - 4) },
      onScreen: r.top >= parent.top && r.bottom <= innerHeight && r.left >= 0,
      scale,
    };
  }, nodeId);
const wireEnds = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('path.wire')].map((el) => {
      const nums = (el.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g).map(Number);
      return { cls: el.getAttribute('class'), start: { x: Math.round(nums[0]), y: Math.round(nums[1]) }, end: { x: Math.round(nums[nums.length - 2]), y: Math.round(nums[nums.length - 1]) } };
    }),
  );
const same = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

const results = {};
const steps = [
  ['character', '.node[data-kind="character"]', 150, -250, 'out'],
  ['scene', '.node[data-kind="scene"]', 0, 60, 'out'],
  ['board', '.node[data-kind="board"]', 60, -40, 'top'],
];
for (const [kind, selector, dx, dy, port] of steps) {
  const card = page.locator(selector).first();
  const id = await card.getAttribute('data-node');
  const box = await card.boundingBox();
  await page.mouse.move(box.x + Math.min(120, box.width / 2), box.y + 14);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(120, box.width / 2) + dx / 3, box.y + 14 + dy / 3, { steps: 4 });
  await page.mouse.move(box.x + Math.min(120, box.width / 2) + dx, box.y + 14 + dy, { steps: 8 });
  await page.waitForTimeout(80);
  const g = await geometry(id);
  const ends = await wireEnds();
  const field = port === 'out' ? 'start' : 'end';
  const attached = ends.filter((w) => same(w[field], g[port])).length;
  results[kind] = { onScreen: g.onScreen, zoom: Number(g.scale.toFixed(2)), port: g[port], wiresAtPort: attached, ok: attached > 0 };
  if (kind === 'character') await page.screenshot({ path: join(root, 'dev', 'shots', `drag-${width}x${height}.png`) });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
const after = await page.evaluate(() => ({ wires: document.querySelectorAll('path.wire').length, nodes: document.querySelectorAll('.node').length }));
console.log(JSON.stringify({ results, after, errors }));
await browser.close();
