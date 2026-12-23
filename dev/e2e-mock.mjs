// End-to-end check for the dev-only mock badge (?mock=1): visible at full / narrow widths, light /
// dark themes, never steals pointer or keyboard focus, and leaves no horizontal overflow.
// Absence in real transport modes is covered by e2e-web (http) and e2e-surface (surface).
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-mock.mjs
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};

const EXPECTED = '示例 · 不保存到工程';

// static copy of dist/ui/panel.html — this is exactly what dev/serve.mjs hands to ?mock=1
const html = await readFile(join(root, 'dist', 'ui', 'panel.html'));
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const shots = join(root, 'dev', 'shots');
await mkdir(shots, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];

async function inspect({ w, h, dark = false, scale = 1, shot }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  if (dark) await page.emulateMedia({ colorScheme: 'dark' });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(6000);
  await page.goto(`http://127.0.0.1:${port}/?mock=1`, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 15000 });
  await page.waitForSelector('.mock-banner', { timeout: 6000 });
  await page.waitForTimeout(450);

  const info = await page.evaluate((expected) => {
    const el = document.querySelector('.mock-banner');
    const bar = document.querySelector('.topbar');
    if (!el || !bar) return { found: false };
    const r = el.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const focusables = el.querySelectorAll('a,button,input,select,textarea,[tabindex]').length;
    return {
      found: true,
      text: (el.textContent ?? '').trim(),
      expected,
      display: cs.display,
      visibility: cs.visibility,
      opacity: Number(cs.opacity),
      pointerEvents: cs.pointerEvents,
      tabIndex: el.tabIndex,
      focusables,
      rect: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) },
      topbarBottom: Math.round(b.bottom),
      inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
      belowBar: r.top >= b.bottom,
      clickThrough: !!hit && !el.contains(hit) && hit !== el,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
    };
  }, EXPECTED);

  // keyboard: tabbing through the shell must never land on the badge
  let focusHitsBanner = false;
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    const onBanner = await page.evaluate(() => !!document.activeElement?.closest?.('.mock-banner'));
    if (onBanner) focusHitsBanner = true;
  }

  if (shot) await page.screenshot({ path: join(shots, shot) });

  // the badge survives view switches (it sits outside the view container)
  await page.click('.dock-btn[title="剧本页"]');
  await page.waitForTimeout(350);
  const survivesView = (await page.locator('.mock-banner').count()) === 1;

  await ctx.close();
  return { info, focusHitsBanner, survivesView };
}

for (const c of [
  { id: '1600-light', w: 1600, h: 900, dark: false, shot: 'round-00-mock-1600-light.png' },
  { id: '420-light', w: 420, h: 900, dark: false, shot: 'round-00-mock-420-light.png' },
  { id: '1600-dark', w: 1600, h: 900, dark: true, shot: 'round-00-mock-1600-dark.png' },
]) {
  const { info, focusHitsBanner, survivesView } = await inspect(c);
  const ok =
    info.found &&
    info.text === EXPECTED &&
    info.display !== 'none' &&
    info.visibility === 'visible' &&
    info.opacity === 1 &&
    info.inside &&
    info.belowBar &&
    info.clickThrough &&
    info.pointerEvents === 'none' &&
    info.tabIndex === -1 &&
    info.focusables === 0 &&
    info.scrollWidth <= info.innerWidth &&
    !focusHitsBanner &&
    survivesView;
  check(`mock badge is visible, clear of the top bar, non-blocking (${c.id})`, ok, { ...info, focusHitsBanner, survivesView });
}

// 2x close-up of the badge for the baseline record
{
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/?mock=1`, { waitUntil: 'load' });
  await page.waitForSelector('.mock-banner', { timeout: 15000 });
  await page.waitForTimeout(400);
  const box = await page.locator('.mock-banner').boundingBox();
  const clip = { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 12), width: box.width + 48, height: box.height + 24 };
  await page.screenshot({ path: join(shots, 'round-00-mock-badge-2x.png'), clip });
  await ctx.close();
  check('mock badge close-up captured', true, { path: join(shots, 'round-00-mock-badge-2x.png') });
}

check('console is clean', errors.length === 0, { errors });

await browser.close();
server.close();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
