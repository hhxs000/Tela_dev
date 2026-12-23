// Round 01 end-to-end check: 整理画布 uses the widest visible card per column and the stable
// expanded card heights; shared characters are placed once; far zoom keeps compact cards but never
// feeds summary heights to layout; the fitted view stays clear of the dock and the simulated host
// chat overlay (bottom-right reserve); the zoom pill sits bottom-left and stays clickable; one undo
// restores both the old card positions and the old camera; the reserve is adjustable / switchable
// in 自定义中心 → 画布.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-tidy.mjs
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

const html = await readFile(join(root, 'dist', 'ui', 'panel.html'));
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const shots = join(root, 'dev', 'shots');
await mkdir(shots, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 2034, height: 994 } });
await ctx.addInitScript(() => {
  if (location.protocol !== 'http:') return;
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    if (!sessionStorage.getItem('__round01_init')) {
      sessionStorage.setItem('__round01_init', '1');
      localStorage.removeItem('storydesk:canvas-prefs:v1');
    }
  } catch {
    /* opaque origin (about:blank) */
  }
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(12000);

const openMock = async () => {
  await page.goto('about:blank');
  await page.goto(`http://127.0.0.1:${port}/?mock=1`, { waitUntil: 'load' });
  await page.waitForSelector('.node[data-node]', { timeout: 15000 });
  await page.waitForTimeout(700);
};
const shot = (name) => page.screenshot({ path: join(shots, name) });

// a simulated host chat composer: the bottom-right 576×120 box that fits must stay clear of
const addHostOverlay = () =>
  page.evaluate(() => {
    document.getElementById('fake-host-chat')?.remove();
    const el = document.createElement('div');
    el.id = 'fake-host-chat';
    el.textContent = '模拟 ZCode 对话输入框（576×120）';
    Object.assign(el.style, {
      position: 'fixed',
      right: '0',
      bottom: '0',
      width: '576px',
      height: '120px',
      zIndex: '2147483000',
      background: 'rgba(28, 36, 52, 0.82)',
      color: '#fff',
      font: '600 14px/1.4 system-ui, sans-serif',
      display: 'grid',
      placeItems: 'center',
      pointerEvents: 'auto',
    });
    document.body.appendChild(el);
  });

const state = () =>
  page.evaluate(() => {
    const world = document.querySelector('.world');
    const canvas = document.querySelector('.canvas');
    const num = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { l: num(r.left), t: num(r.top), r: num(r.right), b: num(r.bottom), w: num(r.width), h: num(r.height) };
    };
    const nodes = [...document.querySelectorAll('.node[data-node]')].map((n) => {
      const body = n.querySelector('.node-body');
      const head = n.querySelector('.node-head');
      const foot = n.querySelector('.node-foot');
      const inlineH = parseFloat(n.style.height);
      const expandedH = Number.isFinite(inlineH) && inlineH > 0 ? inlineH : (head?.offsetHeight ?? 0) + (body?.offsetHeight ?? 0) + (foot?.offsetHeight ?? 0) + (n.offsetHeight - n.clientHeight);
      return {
        id: n.dataset.node,
        kind: n.dataset.kind,
        x: parseFloat(n.style.left),
        y: parseFloat(n.style.top),
        w: parseFloat(n.style.width),
        inlineH: Number.isFinite(inlineH) ? inlineH : null,
        expandedH: num(expandedH),
        domH: n.offsetHeight,
        rect: rectOf(n),
      };
    });
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(world?.style.transform ?? '');
    return {
      transform: world?.style.transform ?? '',
      vp: m ? { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) } : null,
      far: canvas.classList.contains('is-far'),
      zoomText: document.querySelector('.zoom-value')?.textContent?.trim() ?? '',
      canvas: rectOf(canvas),
      topbar: rectOf(document.querySelector('.topbar')),
      dock: rectOf(document.querySelector('.dock')),
      zoom: rectOf(document.querySelector('.zoom')),
      host: rectOf(document.getElementById('fake-host-chat')),
      nodes,
    };
  });

const overlaps = (a, b, pad = 0) => a.l < b.r - pad && b.l < a.r - pad && a.t < b.b - pad && b.t < a.b - pad;
const worldOverlap = (nodes) => {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const apart = a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.expandedH <= b.y + 0.5 || b.y + b.expandedH <= a.y + 0.5;
      if (!apart) return `${a.id} (${a.x},${a.y},${a.w}×${a.expandedH}) overlaps ${b.id} (${b.x},${b.y},${b.w}×${b.expandedH})`;
    }
  }
  return null;
};
const screenOverlap = (nodes) => {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (overlaps(nodes[i].rect, nodes[j].rect, 1)) return `${nodes[i].id} overlaps ${nodes[j].id} on screen`;
    }
  }
  return null;
};
const clearOfChrome = (s) => {
  const hits = [];
  for (const n of s.nodes) {
    if (n.rect.l < s.canvas.l - 1 || n.rect.r > s.canvas.r + 1 || n.rect.t < s.canvas.t - 1 || n.rect.b > s.canvas.b + 1) hits.push(`${n.id} outside viewport`);
    if (s.topbar && overlaps(n.rect, s.topbar, 1)) hits.push(`${n.id} under topbar`);
    if (s.dock && overlaps(n.rect, s.dock, 1)) hits.push(`${n.id} under dock`);
    if (s.zoom && overlaps(n.rect, s.zoom, 1)) hits.push(`${n.id} under zoom pill`);
    if (s.host && overlaps(n.rect, s.host, 1)) hits.push(`${n.id} under host chat`);
  }
  return hits;
};
const sameBoxes = (a, b) =>
  a.nodes.length === b.nodes.length &&
  a.nodes.every((n) => {
    const o = b.nodes.find((x) => x.id === n.id);
    return o && Math.abs(o.x - n.x) < 0.01 && Math.abs(o.y - n.y) < 0.01 && Math.abs(o.w - n.w) < 0.01;
  });
const sameVp = (a, b) => a.vp && b.vp && Math.abs(a.vp.x - b.vp.x) < 0.02 && Math.abs(a.vp.y - b.vp.y) < 0.02 && Math.abs(a.vp.zoom - b.vp.zoom) < 0.001;

// ---------------------------------------------------------------------------
// 1. tidy: no overlap at fit and 100%, column widths, shared cast once, host reserve clear
// ---------------------------------------------------------------------------
await openMock();
await addHostOverlay();
await page.waitForTimeout(250);
const initial = await state();
await shot('round-01-before-tidy-2034.png');

await page.click('.dock .dock-btn[title="整理画布：按剧情顺序排好"]');
await page.waitForTimeout(900);
const tidyFit = await state();
await shot('round-01-tidy-fit-2034.png');

const tidyWorldOverlap = worldOverlap(tidyFit.nodes);
check('整理 lays every card out without world overlap (expanded heights)', !tidyWorldOverlap, { overlap: tidyWorldOverlap });

const scenes = tidyFit.nodes.filter((n) => n.kind === 'scene').sort((a, b) => a.x - b.x);
const boards = tidyFit.nodes.filter((n) => n.kind === 'board');
const chars = tidyFit.nodes.filter((n) => n.kind === 'character');
const colOk =
  scenes.length === 3 &&
  scenes.every((s, i) => {
    const b = boards.find((x) => x.id === `board:${s.id.slice('scene:'.length)}`);
    return b && Math.abs(b.x - s.x) < 0.5 && b.y >= s.y + s.expandedH + 40 - 0.5;
  }) &&
  scenes[1].x >= scenes[0].x + 400 + 80 - 0.5 &&
  scenes[2].x >= scenes[1].x + 400 + 80 - 0.5;
check('整理 columns advance by the widest card (400 scene/board) and boards sit under their scenes', colOk, {
  scenes: scenes.map((s) => `${s.x},${s.y},h=${s.expandedH}`),
  boards: boards.map((b) => `${b.x},${b.y}`),
});
const charColumns = chars.map((c) => `${c.id}@${c.x},${c.y}`);
check('a character shared by several scenes is placed exactly once', chars.length === 2 && new Set(chars.map((c) => c.x)).size === 2, { chars: charColumns });

const fitHits = clearOfChrome(tidyFit);
const col2 = boards.find((b) => b.id === `board:${scenes[1].id.slice('scene:'.length)}`);
const col2Bottom = col2.rect.b;
const col2Ok = col2 && fitHits.length === 0 && col2Bottom <= tidyFit.dock.t + 0.5 && col2Bottom <= tidyFit.host.t + 0.5;
check('整理 fit view keeps every card clear of the dock and the 576×120 host chat box (scene 2 bottom visible)', col2Ok, {
  hits: fitHits.slice(0, 5),
  col2BoardBottom: Math.round(col2Bottom),
  dockTop: Math.round(tidyFit.dock.t),
  hostTop: Math.round(tidyFit.host.t),
  zoom: tidyFit.zoomText,
});

const zoomInfo = await page.evaluate(() => {
  const z = document.querySelector('.zoom');
  const r = z.getBoundingClientRect();
  const v = document.querySelector('.zoom-value');
  const vr = v.getBoundingClientRect();
  const hit = document.elementFromPoint(vr.left + vr.width / 2, vr.top + vr.height / 2);
  const host = document.getElementById('fake-host-chat').getBoundingClientRect();
  return {
    left: Math.round(r.left),
    bottom: Math.round(r.bottom),
    vw: innerWidth,
    vh: innerHeight,
    clickable: !!hit && !!hit.closest('.zoom') && v.contains(hit),
    underHost: r.left < host.right && host.left < r.right && r.top < host.bottom && host.top < r.bottom,
  };
});
check('zoom pill is at the bottom-left and clickable (not under the host chat box)', zoomInfo.left <= 24 && zoomInfo.bottom >= zoomInfo.vh - 24 && zoomInfo.clickable && !zoomInfo.underHost, zoomInfo);

// 回 100%: cards expand to real heights; they must still not overlap, and DOM heights match the
// expanded sizes measured while far out
await page.click('.zoom-value');
await page.waitForTimeout(500);
const at100 = await state();
await shot('round-01-tidy-100-2034.png');
const screen100 = screenOverlap(at100.nodes);
const heightStable = at100.nodes.every((n) => Math.abs(n.domH - n.expandedH) <= 1);
const boardPairsOk = at100.nodes
  .filter((n) => n.kind === 'board')
  .every((b, i, arr) => arr.slice(i + 1).every((o) => b.rect.r <= o.rect.l + 0.5 || o.rect.r <= b.rect.l + 0.5 || b.rect.b <= o.rect.t + 0.5 || o.rect.b <= b.rect.t + 0.5));
check('after 回 100% the three storyboards and every other card are still apart, at stable expanded heights', at100.zoomText === '100%' && !screen100 && heightStable && boardPairsOk, {
  zoom: at100.zoomText,
  overlap: screen100,
  heightStable,
  heights: at100.nodes.slice(0, 4).map((n) => `${n.id}:${n.domH}/${n.expandedH}`),
});

// 撤销: one undo puts cards and camera back exactly where they were
await page.click('.dock .dock-btn[title="撤销 (Ctrl+Z)"]');
await page.waitForTimeout(700);
const undone = await state();
await shot('round-01-undo-2034.png');
check('one undo brings every card and the camera back to the pre-tidy state', sameBoxes(undone, initial) && sameVp(undone, initial), {
  boxesBack: sameBoxes(undone, initial),
  vpBack: sameVp(undone, initial),
  vpBefore: initial.vp,
  vpUndone: undone.vp,
});

// ---------------------------------------------------------------------------
// 2. long dialogue: the scene card grows; 整理 measures the new expanded height
// ---------------------------------------------------------------------------
const scene1Id = initial.nodes.find((n) => n.kind === 'scene').id;
await page.click('.dock .dock-btn[title="剧本页"]');
await page.waitForSelector('.block-text');
await page.waitForTimeout(400);
const firstBlock = page.locator('.block-text').first();
await firstBlock.click();
await firstBlock.fill('小满跳下渔船，黄色雨衣被海风掀起，她攥紧怀里的信，一步步走向被雨幕遮住的老灯塔。'.repeat(9));
await page.keyboard.press('Tab');
await page.waitForTimeout(700);
await page.click('.dock .dock-btn[title="画布"]');
await page.waitForSelector('.node[data-node]');
await page.waitForTimeout(700);
const beforeLongTidy = await state();
const grown = beforeLongTidy.nodes.find((n) => n.id === scene1Id);
const oldSceneH = initial.nodes.find((n) => n.id === scene1Id).expandedH;
check('a long dialogue grows the scene card expanded height', grown.expandedH > oldSceneH + 20, { oldH: oldSceneH, newH: grown.expandedH });

await page.click('.dock .dock-btn[title="整理画布：按剧情顺序排好"]');
await page.waitForTimeout(900);
const longFit = await state();
const longWorldOverlap = worldOverlap(longFit.nodes);
await page.click('.zoom-value');
await page.waitForTimeout(500);
const long100 = await state();
await shot('round-01-long-dialogue-100-2034.png');
const longScreenOverlap = screenOverlap(long100.nodes);
const scene1Now = long100.nodes.find((n) => n.id === scene1Id);
const board1Now = long100.nodes.find((n) => n.id === `board:${scene1Id.slice('scene:'.length)}`);
check('整理 after a long dialogue still leaves no overlaps (expanded heights)', !longWorldOverlap && !longScreenOverlap && scene1Now.domH > oldSceneH + 20 && board1Now.rect.t >= scene1Now.rect.b, {
  world: longWorldOverlap,
  screen: longScreenOverlap,
  scene1H: scene1Now.domH,
  scene1Bottom: Math.round(scene1Now.rect.b),
  board1Top: Math.round(board1Now.rect.t),
});

// ---------------------------------------------------------------------------
// 3. far zoom: cards stay compact, sizes stay stable, pure zoom never rearranges
// ---------------------------------------------------------------------------
await openMock();
const fresh = await state();
for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.canvas')?.classList.contains('is-far'))); i++) {
  await page.click('.zoom .icon-btn[title="缩小 (-)"]');
  await page.waitForTimeout(250);
}
const farState = await state();
const farCompact = farState.far && farState.nodes.some((n) => n.domH < n.expandedH - 40);
const zoomKeptLayout = sameBoxes(farState, fresh);
await page.click('.dock .dock-btn[title="整理画布：按剧情顺序排好"]');
await page.waitForTimeout(900);
const farTidy = await state();
const farTidyOverlap = worldOverlap(farTidy.nodes);
await page.click('.zoom-value');
await page.waitForTimeout(500);
const far100 = await state();
await shot('round-01-far-tidy-100-2034.png');
const far100Overlap = screenOverlap(far100.nodes);
check('整理 while zoomed out uses stable expanded sizes (compact far cards, no overlap at 100%)', farCompact && zoomKeptLayout && farState.far && !farTidyOverlap && !far100Overlap, {
  far: farState.far,
  compactH: farState.nodes[0]?.domH,
  expandedH: farState.nodes[0]?.expandedH,
  zoomKeptLayout,
  worldOverlap: farTidyOverlap,
  screenOverlap: far100Overlap,
});

// ---------------------------------------------------------------------------
// 4. manual placement is kept; only 整理 rearranges
// ---------------------------------------------------------------------------
await openMock();
const manualBefore = await state();
const head = page.locator('.node[data-kind="scene"] .node-head').first();
const hb = await head.boundingBox();
await page.mouse.move(hb.x + Math.min(140, hb.width / 2), hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(hb.x + Math.min(140, hb.width / 2) + 130, hb.y + hb.height / 2 + 90, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(600);
const moved = await state();
const movedBox = { before: manualBefore.nodes[0], after: moved.nodes[0] };
const movedOk = Math.abs(moved.nodes[0].x - manualBefore.nodes[0].x) > 30 || Math.abs(moved.nodes[0].y - manualBefore.nodes[0].y) > 30;
await page.click('.dock .dock-btn[title="剧本页"]');
await page.waitForTimeout(350);
await page.click('.dock .dock-btn[title="画布"]');
await page.waitForSelector('.node[data-node]');
await page.waitForTimeout(500);
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.waitForTimeout(500);
const afterViews = await state();
const keptManual = sameBoxes(afterViews, moved);
await page.click('.dock .dock-btn[title="整理画布：按剧情顺序排好"]');
await page.waitForTimeout(800);
const afterManualTidy = await state();
const tidyMoved = !sameBoxes(afterManualTidy, moved);
check('manual card placement survives view switches and fit; only 整理 rearranges', movedOk && keptManual && tidyMoved, {
  movedOk,
  before: `${Math.round(movedBox.before.x)},${Math.round(movedBox.before.y)}`,
  after: `${Math.round(movedBox.after.x)},${Math.round(movedBox.after.y)}`,
  keptManual,
  tidyMoved,
});

// ---------------------------------------------------------------------------
// 5. 自定义中心 → 画布: adjustable / switchable host reserve, light + dark, wide + narrow, keyboard
// ---------------------------------------------------------------------------
await page.setViewportSize({ width: 1600, height: 900 });
await openMock();
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForSelector('.settings-nav');
await page.click('.settings-nav button:has-text("画布")');
await page.waitForSelector('.set-sec');
await page.waitForTimeout(350);
await shot('round-01-settings-canvas-1600.png');
const canvasSec = await page.evaluate(() => {
  const sec = document.querySelector('.set-sec');
  const check = sec?.querySelector('.set-check');
  const nums = [...(sec?.querySelectorAll('input[type="number"]') ?? [])].map((i) => i.value);
  return {
    title: sec?.querySelector('.set-title')?.textContent?.trim() ?? '',
    checked: !!check?.checked,
    nums,
    overflow: document.documentElement.scrollWidth - innerWidth,
  };
});
check('画布 settings section shows the host reserve on by default (576×120)', canvasSec.title === '画布' && canvasSec.checked && canvasSec.nums[0] === '576' && canvasSec.nums[1] === '120' && canvasSec.overflow <= 0, canvasSec);

// keyboard: focus the checkbox, Space toggles it, value persists in localStorage
await page.evaluate(() => document.querySelector('.set-sec .set-check')?.focus());
const focusedIsCheck = await page.evaluate(() => document.activeElement?.classList.contains('set-check'));
await page.keyboard.press('Space');
await page.waitForTimeout(250);
const toggledOff = await page.evaluate(() => ({
  checked: document.querySelector('.set-sec .set-check')?.checked,
  saved: JSON.parse(localStorage.getItem('storydesk:canvas-prefs:v1') ?? '{}'),
}));
// adjust width / height inputs
const nums = page.locator('.set-sec input[type="number"]');
await nums.nth(0).fill('800');
await nums.nth(1).fill('160');
await page.waitForTimeout(250);
const adjusted = await page.evaluate(() => JSON.parse(localStorage.getItem('storydesk:canvas-prefs:v1') ?? '{}'));
check('keyboard toggles the reserve and the width / height are adjustable', focusedIsCheck && toggledOff.checked === false && toggledOff.saved.enabled === false && adjusted.width === 800 && adjusted.height === 160, {
  focusedIsCheck,
  toggledOff,
  adjusted,
});

// dark + narrow: no overflow
await page.emulateMedia({ colorScheme: 'dark' });
await page.setViewportSize({ width: 420, height: 800 });
await page.waitForTimeout(450);
await shot('round-01-settings-canvas-420-dark.png');
const narrow = await page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - innerWidth,
  bodyOverflow: [...document.querySelectorAll('.settings-body .set-row')].some((r) => r.getBoundingClientRect().right > innerWidth + 2),
  checkVisible: (() => {
    const r = document.querySelector('.set-sec .set-check')?.getBoundingClientRect();
    return !!r && r.width > 0 && r.height > 0;
  })(),
}));
check('画布 settings section fits a 420px dark panel', narrow.overflow <= 0 && !narrow.bodyOverflow && narrow.checkVisible, narrow);

// back to enabled 576×120; at 2034×994 the reserve is what keeps content out of the host box:
// with it off, 适配画布 fills into the bottom-right box; with it on, it stays clear
await page.emulateMedia({ colorScheme: 'light' });
await page.setViewportSize({ width: 2034, height: 994 });
await page.evaluate(() => localStorage.setItem('storydesk:canvas-prefs:v1', JSON.stringify({ enabled: true, width: 576, height: 120 })));
await openMock();
await addHostOverlay();
await page.waitForTimeout(200);
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.waitForTimeout(500);
const reserveOn = await state();
const offHits = clearOfChrome(reserveOn);
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForSelector('.settings-nav');
await page.click('.settings-nav button:has-text("画布")');
await page.waitForSelector('.set-sec .set-check');
await page.click('.set-sec .set-check'); // off
await page.waitForTimeout(200);
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForTimeout(400);
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.waitForTimeout(500);
const reserveOff = await state();
// layout bounds = expanded card sizes in world space mapped through the camera (at far zoom the
// painted cards are compact, but fitView lays out the expanded boxes)
const bboxOf = (s) => {
  const z = s.vp.zoom;
  return {
    l: Math.min(...s.nodes.map((n) => s.vp.x + n.x * z)),
    t: Math.min(...s.nodes.map((n) => s.vp.y + n.y * z)),
    r: Math.max(...s.nodes.map((n) => s.vp.x + (n.x + n.w) * z)),
    b: Math.max(...s.nodes.map((n) => s.vp.y + (n.y + n.expandedH) * z)),
  };
};
const onBox = bboxOf(reserveOn);
const offBox = bboxOf(reserveOff);
const boxHitsHost = (b, host) => b.r > host.l + 1 && b.l < host.r - 1 && b.b > host.t + 1 && b.t < host.b - 1;
const offUsesHost = boxHitsHost(offBox, reserveOff.host);
const onClearsHost = !boxHitsHost(onBox, reserveOn.host) && onBox.b <= reserveOn.host.t + 1;
const reserveAgainOk = offHits.length === 0 && offUsesHost && onClearsHost && reserveOff.vp.zoom > reserveOn.vp.zoom + 0.01;
check('switching 避让 off lets 适配画布 use the bottom-right host box; on keeps it clear', reserveAgainOk, {
  onHits: offHits,
  onBox,
  onHost: reserveOn.host,
  onZoom: reserveOn.vp?.zoom,
  offBox,
  offHost: reserveOff.host,
  offUsesHost,
  onClearsHost,
  offZoom: reserveOff.vp?.zoom,
});

check('console is clean', errors.length === 0, { errors: errors.slice(0, 5) });

await browser.close();
server.close();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
