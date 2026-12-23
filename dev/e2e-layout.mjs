// Layout regression drive for the narrow-panel fixes: top bar degradation, dock labels, per-view
// overflow sweep (light/dark at 420/560), episode delete/add behaviour, structure-board drag,
// duration formatting, snapshot dates and the project dialog rows; plus the zoom pill, page-head
// stacking, the shot table's narrow 「⋯」 action menu, the 秒 budget badge and the expanded
// storage-root path.
// Self-contained: spawns `dist/server.mjs --web=17892` with a temp workspace and cleans up on exit.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-layout.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const PORT = 17892;
const report = [];
const say = (step, data) => {
  report.push({ step, ok: !!data.ok, ...data });
  console.log(JSON.stringify({ step, ok: !!data.ok, ...data }));
};
const check = (name, ok, extra = {}) => say(name, { ok: !!ok, ...extra });

const base = await mkdtemp(join(tmpdir(), 'storydesk-layout-'));
const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };
process.on('exit', () => {
  for (const child of globalThis.__storydeskChildren ?? []) {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});
const keep = (child) => ((globalThis.__storydeskChildren ??= []).push(child), child);

const server = keep(spawn(process.execPath, [join(root, 'dist', 'server.mjs'), `--web=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
let serverLog = '';
const url = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start: ${serverLog.slice(-300)}`)), 15000);
  const onData = (d) => {
    serverLog += d;
    const m = serverLog.match(/panel ready at (\S+)/);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  };
  server.stdout.on('data', onData);
  server.stderr.on('data', onData);
  server.on('exit', (code) => reject(new Error(`server exited ${code}: ${serverLog.slice(-300)}`)));
});
const token = new URL(url).hash.slice(3);
const rpc = async (method, params = {}) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/${method}`, { method: 'POST', headers: { 'x-storydesk-key': token, 'content-type': 'application/json' }, body: JSON.stringify(params) });
  return res.json();
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 560, height: 900 } });
page.setDefaultTimeout(9000);
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
const shotsDir = join(root, 'dev', 'shots');
await writeFile(join(base, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));

const shot = async (name) => page.screenshot({ path: join(shotsDir, `${name}.png`) });
const waitSaved = async () => {
  await page.waitForFunction(() => document.querySelector('.save-state')?.classList.contains('is-saved'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
};
const gotoPanel = async () => {
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 15000 });
  await page.waitForTimeout(500);
};
const switchView = async (label) => {
  await page.click(`.dock-btn[title="${label}"]`);
  await page.waitForTimeout(450);
};
const closePop = async () => {
  for (let i = 0; i < 3 && (await page.locator('.pop').count()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.mouse.click(20, 400).catch(() => {});
    await page.waitForTimeout(150);
  }
};
const ensureNoModal = async () => {
  for (let i = 0; i < 4 && (await page.locator('.modal').count()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
};

// ---------------------------------------------------------------------------
// generic overflow sweep: elements that stick out of the viewport horizontally
// and are neither inside a horizontally scrollable ancestor nor on the canvas world
// ---------------------------------------------------------------------------
const sweepNow = () =>
  page.evaluate(() => {
    const vw = window.innerWidth;
    const scrollableAncestor = (el) => {
      for (let a = el.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && a.scrollWidth > a.clientWidth + 1) return true;
      }
      return false;
    };
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
      return true;
    };
    const offenders = [];
    const interactive = [];
    const all = document.querySelectorAll('body *');
    for (const el of all) {
      if (el.closest('.canvas')) continue; // canvas cards may legitimately sit off-screen
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      const out = r.width > 0 && (r.right > vw + 2 || r.left < -2);
      const tag = el.tagName.toLowerCase();
      const isInteractive = ['button', 'a', 'input', 'select', 'textarea'].includes(tag);
      if (out && scrollableAncestor(el)) continue;
      const desc = `${tag}.${String(el.className).split(' ').slice(0, 2).join('.')} "${(el.textContent ?? '').trim().slice(0, 24)}"`;
      if (out) {
        // keep the leaf-most offenders: skip elements whose children already overflow
        const childOut = [...el.children].some((c) => {
          const cr = c.getBoundingClientRect();
          return cr.width > 0 && (cr.right > vw + 2 || cr.left < -2) && !c.closest('.canvas');
        });
        if (!childOut) offenders.push(`${desc} [${Math.round(r.left)}..${Math.round(r.right)} vw=${vw}]`);
      }
      if (isInteractive && out) interactive.push(desc);
    }
    return { offenders: offenders.slice(0, 8), interactive: interactive.slice(0, 8), vw };
  });

// ---------------------------------------------------------------------------
// setup: sample project + an imported 分场 text + an uploaded asset
// ---------------------------------------------------------------------------
await rpc('sample.load', {});
await gotoPanel();
await page.waitForSelector('.canvas');
await switchView('剧本页');
await page.click('.dock-btn[title="粘贴 Fountain / 分场剧本文本，自动变成积木"]');
await page.waitForSelector('.modal textarea');
await page.fill(
  '.modal textarea',
  '第 1 场　内　灯塔值班室　夜\n△ 老周擦着一块玻璃，收音机沙沙响。\n老周（低声）：快了，就快了。\n\n第 2 场　外　码头　黄昏\n△ 小满把信折成一只纸船。\n小满：等风停，我就出发。\n小满（低声）：风会停的。',
);
await page.waitForTimeout(400);
await page.click('.modal button:has-text("导入到本集")');
await page.waitForTimeout(400);
if (await page.locator('.modal').count()) await page.click('.modal button:has-text("追加")');
await page.waitForTimeout(600);
await waitSaved();
await ensureNoModal();

// ---------------------------------------------------------------------------
// 1. no float noise on the script page / top bar after a 分场 import
// ---------------------------------------------------------------------------
const noise = await page.evaluate(() => {
  const hits = [];
  for (const el of document.querySelectorAll('.page *, .topbar *')) {
    const t = (el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3) ? el.textContent : '').trim();
    if (t && /\d+\.\d{2,}/.test(t)) hits.push(t.slice(0, 40));
  }
  return [...new Set(hits)].slice(0, 5);
});
await shot('layout-script-560');
check('no float noise after 分场 import', noise.length === 0, { noise, header: await page.locator('.episode-head .num').first().textContent().catch(() => '') });

// ---------------------------------------------------------------------------
// 2. top bar: gear, save state and episode selector fully inside the viewport
// ---------------------------------------------------------------------------
const topbarInside = () =>
  page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), ok: r.left >= -1 && r.right <= innerWidth + 1 };
    };
    const epAnchor = document.querySelectorAll('.topbar .pop-anchor')[1] ?? null;
    const epR = epAnchor ? epAnchor.getBoundingClientRect() : null;
    return {
      vw: innerWidth,
      gear: pick('.topbar button[title="设置与自定义"]'),
      save: pick('.save-state'),
      ep: epR ? { left: Math.round(epR.left), right: Math.round(epR.right), ok: epR.left >= -1 && epR.right <= innerWidth + 1 } : null,
    };
  });
const topbarResults = [];
for (const [w, h] of [
  [560, 900],
  [420, 800],
]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(400);
  const r = await topbarInside();
  const ok = !!r.gear?.ok && !!r.save?.ok && (!r.ep || r.ep.ok);
  topbarResults.push(ok);
  await shot(`layout-topbar-${w}`);
  say(`topbar inside viewport at ${w}x${h}`, { ok, ...r });
}
// live shrink 560 -> 420 with the panel already open (no reload)
await page.setViewportSize({ width: 560, height: 900 });
await page.waitForTimeout(400);
await page.setViewportSize({ width: 420, height: 800 });
await page.waitForTimeout(400);
const liveR = await topbarInside();
const liveOk = !!liveR.gear?.ok && !!liveR.save?.ok && (!liveR.ep || liveR.ep.ok) && (await page.evaluate(() => (document.scrollingElement ?? document.documentElement).scrollLeft === 0));
topbarResults.push(liveOk);
await shot('layout-topbar-live-420');
say('topbar survives a live 560→420 shrink', { ok: liveOk, ...liveR });
check('top bar degrades correctly at 420/560/live', topbarResults.every(Boolean), { topbarResults });

// settings must be reachable: the gear opens the settings view even at 420
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForSelector('.settings-nav', { timeout: 4000 }).then(async () => {
  const r = await page.evaluate(() => {
    const nav = document.querySelector('.settings-nav');
    const body = document.querySelector('.settings-body');
    const v = document.querySelector('.view');
    return { navLeft: Math.round(nav.getBoundingClientRect().left), bodyLeft: Math.round(body.getBoundingClientRect().left), viewScroll: v.scrollLeft, vw: innerWidth };
  });
  check('settings view reachable at 420 (nav + body inside viewport)', r.navLeft >= -1 && r.bodyLeft >= -1 && r.viewScroll === 0, r);
  await shot('layout-settings-420');
});
await page.click('.topbar button[title="设置与自定义"]'); // back
await page.waitForTimeout(400);

// ---------------------------------------------------------------------------
// 3. dock: every key action reachable with a visible text label at 420 and 560
// ---------------------------------------------------------------------------
const dockCheck = async (width) => {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(400);
  // script view carries 导入剧本 / AI 写整集 / 导出 / 体检, canvas view carries 整理
  await switchView('剧本页');
  const scriptRes = await page.evaluate(() => {
    const want = [
      { names: ['导入剧本', '导入'], dockTitle: '粘贴 Fountain / 分场剧本文本，自动变成积木' },
      { names: ['AI 写整集', 'AI 写'], dockTitle: '让 AI 规划结构、写出整集' },
      { names: ['导出'], dockTitle: '导出剧本与分镜' },
      { names: ['体检'], dockTitle: '剧本体检：时长、空对白、缺参考…' },
    ];
    const vw = innerWidth;
    return want.map((w) => {
      const btn = document.querySelector(`.dock .dock-btn[title="${w.dockTitle}"]`);
      if (!btn) return { name: w.names[0], ok: false, why: 'missing' };
      const r = btn.getBoundingClientRect();
      const label = [...btn.querySelectorAll('.dock-label')].find((s) => w.names.includes(s.textContent) && s.offsetWidth > 0 && s.offsetHeight > 0);
      return { name: w.names[0], ok: r.left >= -1 && r.right <= vw + 1 && !!label, label: label?.textContent ?? '' };
    });
  });
  await switchView('画布');
  const canvasRes = await page.evaluate(() => {
    const vw = innerWidth;
    const btn = document.querySelector('.dock .dock-btn[title="整理画布：按剧情顺序排好"]');
    if (!btn) return { name: '整理', ok: false, why: 'missing' };
    const r = btn.getBoundingClientRect();
    const label = [...btn.querySelectorAll('.dock-label')].find((s) => s.textContent === '整理' && s.offsetWidth > 0);
    return { name: '整理', ok: r.left >= -1 && r.right <= vw + 1 && !!label, label: label?.textContent ?? '' };
  });
  const dockRect = await page.evaluate(() => {
    const d = document.querySelector('.dock');
    if (!d) return { ok: false };
    const r = d.getBoundingClientRect();
    return { ok: r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, w: Math.round(r.width), h: Math.round(r.height) };
  });
  const all = [...scriptRes, canvasRes];
  await shot(`layout-dock-${width}`);
  check(`dock actions labelled and reachable at ${width}`, all.every((x) => x.ok) && dockRect.ok, { actions: all, dock: dockRect });
};
await dockCheck(420);
await dockCheck(560);

// ---------------------------------------------------------------------------
// 4. generic sweep across views, settings sections and dialogs (420/560 × light/dark)
// ---------------------------------------------------------------------------
const VIEWS_FOR_SWEEP = ['画布', '剧本页', '结构板', '分镜表', '素材', '设定'];
const SECTIONS = ['AI 服务', '画布', '本项目的时长', '时长预设', '分镜列', '积木类型', '词表', '提示词模板', '结构模板', '存储', '快照', '关于'];
const sweepFailures = [];
const sweepState = async (label) => {
  const r = await sweepNow();
  if (r.offenders.length || r.interactive.length) sweepFailures.push({ at: label, ...r });
  return r;
};
for (const theme of ['light', 'dark']) {
  if (theme === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
  for (const width of [420, 560]) {
    await page.setViewportSize({ width, height: 900 });
    await gotoPanel();
    for (const v of VIEWS_FOR_SWEEP) {
      await switchView(v);
      await sweepState(`${theme}-${width}-view-${v}`);
    }
    // settings: every section
    await page.click('.topbar button[title="设置与自定义"]');
    await page.waitForSelector('.settings-nav');
    for (const s of SECTIONS) {
      await page.click(`.settings-nav button:has-text("${s}")`);
      await page.waitForTimeout(350);
      await sweepState(`${theme}-${width}-settings-${s}`);
    }
    // main dialogs (opened from the script view / top bar); settings has no dock, leave via the gear
    await page.click('.topbar button[title="设置与自定义"]');
    await page.waitForTimeout(400);
    await switchView('剧本页');
    const dialogs = [
      { open: () => page.click('.dock-btn[title="导出剧本与分镜"]'), name: '导出' },
      { open: () => page.click('.dock-btn[title="剧本体检：时长、空对白、缺参考…"]'), name: '体检', wait: 900 },
      { open: () => page.click('.dock-btn[title="粘贴 Fountain / 分场剧本文本，自动变成积木"]'), name: '导入剧本' },
      { open: () => page.click('.topbar .tb-btn'), thenMenu: '项目信息', name: '项目信息' },
      { open: () => page.click('.topbar .tb-btn'), thenMenu: '新建 / 打开项目…', name: '项目对话框' },
    ];
    for (const d of dialogs) {
      await d.open();
      if (d.thenMenu) {
        await page.waitForSelector('.menu', { timeout: 3000 });
        await page.click(`.menu button:has-text("${d.thenMenu}")`);
      }
      await page.waitForSelector('.modal', { timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(d.wait ?? 400);
      await sweepState(`${theme}-${width}-dialog-${d.name}`);
      await page.screenshot({ path: join(shotsDir, `layout-dialog-${d.name}-${width}${theme === 'dark' ? '-dark' : ''}.png`) }).catch(() => {});
      await ensureNoModal();
    }
  }
}
await page.emulateMedia({ colorScheme: 'light' });
check('generic overflow sweep clean (420/560 × light/dark)', sweepFailures.length === 0, { failures: sweepFailures.slice(0, 6) });

// ---------------------------------------------------------------------------
// 5. 删除本集: confirm dialog, cancel keeps, confirm removes, Ctrl+Z restores
// ---------------------------------------------------------------------------
await page.setViewportSize({ width: 560, height: 900 });
await gotoPanel();
await switchView('剧本页');
// 加一集 from the top bar menu → switches and toasts
await page.click('.topbar .tb-btn >> nth=1');
await page.waitForSelector('.menu');
await page.click('.menu button:has-text("加一集")');
await page.waitForTimeout(600);
await waitSaved();
const toastText = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()).join('|'));
const epBtnText = await page.evaluate(() => document.querySelectorAll('.topbar .tb-btn')[1]?.textContent ?? '');
const epCountDisk1 = (await rpc('overview.get', {})).overview.episodes.length;
check('加一集 switches to the new episode and toasts', epCountDisk1 === 2 && toastText.includes('已新建第 2 集') && toastText.includes('已切换过去') && epBtnText.includes('第 2 集'), { toastText, epBtnText, epCountDisk1 });
await shot('layout-episode-added');

// give the new episode real content so the confirm dialog shows meaningful counts
await page.click('.dock-btn[title="粘贴 Fountain / 分场剧本文本，自动变成积木"]');
await page.waitForSelector('.modal textarea');
await page.fill('.modal textarea', '第 1 场　内　仓库　夜\n△ 灯泡在头顶晃。\n工友：谁在那儿？\n\n第 2 场　外　天台　黎明\n△ 城市慢慢亮起来。\n旁白：故事从这里开始。');
await page.waitForTimeout(400);
await page.click('.modal button:has-text("导入到本集")');
await page.waitForTimeout(400);
if (await page.locator('.modal').count()) await page.click('.modal button:has-text("追加")');
await page.waitForTimeout(600);
await waitSaved();
await ensureNoModal();

const openEpisodeMenu = async () => {
  await page.click('.topbar .tb-btn >> nth=1');
  await page.waitForSelector('.menu');
};
// 删除本集 asks first
await openEpisodeMenu();
await page.click('.menu button:has-text("删除本集")');
const confirmShown = await page.waitForSelector('.modal', { timeout: 3000 })
  .then(() => page.evaluate(() => document.querySelector('.modal')?.textContent ?? ''))
  .catch(() => '');
check('删除本集 asks for confirmation with counts and undo hint', !!confirmShown && confirmShown.includes('2 场戏') && confirmShown.includes('个镜头') && confirmShown.includes('Ctrl+Z'), { text: confirmShown.slice(0, 120) });
await shot('layout-episode-delete-confirm');
// cancel keeps the episode
await page.click('.modal button:has-text("取消")');
await page.waitForTimeout(300);
const epCountAfterCancel = (await rpc('overview.get', {})).overview.episodes.length;
check('cancel keeps the episode', epCountAfterCancel === 2, { epCountAfterCancel });
// confirm removes it
await openEpisodeMenu();
await page.click('.menu button:has-text("删除本集")');
await page.waitForSelector('.modal');
await page.click('.modal button:has-text("删除本集")');
await page.waitForTimeout(600);
await waitSaved();
const epCountAfterDelete = (await rpc('overview.get', {})).overview.episodes.length;
check('confirm removes the episode', epCountAfterDelete === 1, { epCountAfterDelete });
// Ctrl+Z brings it back
await page.keyboard.press('Control+z');
await page.waitForTimeout(600);
await waitSaved();
const epCountAfterUndo = (await rpc('overview.get', {})).overview.episodes.length;
const epBtnAfterUndo = await page.evaluate(() => document.querySelectorAll('.topbar .tb-btn')[1]?.textContent ?? '');
check('Ctrl+Z brings the deleted episode back', epCountAfterUndo === 2 && epBtnAfterUndo.includes('第 2 集'), { epCountAfterUndo, epBtnAfterUndo });

// ---------------------------------------------------------------------------
// 6. structure board: mouse drag on the card body reorders; no duplicated lane headers at 560
// ---------------------------------------------------------------------------
// the current episode is the fresh one from the delete test — the sample scenes live in 第 1 集
await switchView('结构板');
await page.click('.page-actions .chip:has-text("第 1 集")').catch(async () => {
  await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.page-actions .chip')].find((c) => c.textContent.includes('第 1 集'));
    chip?.click();
  });
});
await page.waitForTimeout(600);
await page.waitForSelector('.lanes .beat-card', { timeout: 6000 });
const orderBefore = (await rpc('overview.get', {})).overview.episodes[0].scenes.map((s) => s.id);
const heads = await page.evaluate(() => ({
  texts: [...document.querySelectorAll('.lane-head b')].map((b) => b.textContent.trim()),
  emptyVisible: [...document.querySelectorAll('.lane-empty')].filter((e) => e.offsetWidth > 0).length,
}));
check('no duplicated/stray lane headers at 560', new Set(heads.texts).size === heads.texts.length && heads.emptyVisible === 0, heads);
await shot('layout-structure-560');
// drag a card's BODY (not the grip) onto the bottom half of another card — a real mouse drag
const cards = page.locator('.beat-card');
const nCards = await cards.count();
let dragOk = false;
let dragHow = '';
if (nCards >= 2) {
  const order0 = orderBefore;
  for (const [from, to] of [[0, 1], [0, 2], [1, 2], [1, 0], [2, 0]]) {
    if (to >= nCards) continue;
    const a = await cards.nth(from).boundingBox();
    const b = await cards.nth(to).boundingBox();
    if (!a || !b) continue;
    // the bottom half of the target = a definite different position (top half of the card right
    // below the source would be a legitimate visual no-op)
    await page.mouse.move(a.x + a.width / 2, a.y + Math.min(a.height / 2, 30));
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(a.x + a.width / 2 + ((b.x + b.width / 2 - (a.x + a.width / 2)) * i) / 8, b.y + b.height - 12, 4);
    }
    await page.mouse.up();
    await page.waitForTimeout(700);
    const orderNow = (await rpc('overview.get', {})).overview.episodes[0].scenes.map((s) => s.id);
    if (JSON.stringify(orderNow) !== JSON.stringify(order0)) {
      dragOk = true;
      dragHow = `mouse ${from}→${to}`;
      break;
    }
  }
}
const dragToasts = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()).join('|'));
check('dragging the card body (not the grip) reorders scenes', dragOk && !dragToasts.includes('找不到'), { how: dragHow, cards: nCards, orderBefore: orderBefore.length, dragToasts });
await shot('layout-structure-after-drag');
// a plain click still opens the script page
if (nCards >= 1) {
  await cards.first().click();
  await page.waitForTimeout(600);
  const onScript = await page.evaluate(() => !!document.querySelector('.script-page') && getComputedStyle(document.querySelector('.script-page')).display !== 'none');
  check('clicking a beat card still opens the script page', onScript, {});
}

// ---------------------------------------------------------------------------
// 7. snapshots: real dates in the list and in the restore confirm
// ---------------------------------------------------------------------------
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForSelector('.settings-nav');
await page.click('.settings-nav button:has-text("快照")');
await page.waitForTimeout(400);
await page.fill('.snap-note', '体检前存档');
await page.click('button:has-text("新建快照")');
// a saved snapshot is a row with its date on it (the note input above is a row too)
const snapRow = '.settings-body .set-row:has(.set-when)';
await page.waitForSelector(snapRow, { timeout: 6000 });
await page.waitForTimeout(400);
const snapText = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((r) => r.textContent.trim()).join('|'), snapRow);
check('snapshot list shows a real date (no Invalid Date)', snapText.includes('体检前存档') && !snapText.includes('Invalid Date') && /\d{4}\/\d{2}\/\d{2}/.test(snapText), { snapText: snapText.slice(0, 120) });
await page.click(`${snapRow} button:has-text("恢复")`);
const restoreText = await page.waitForSelector('.modal').then(() => page.evaluate(() => document.querySelector('.modal')?.textContent ?? '')).catch(() => '');
check('restore confirm shows the snapshot timestamp (no Invalid Date)', !!restoreText && !restoreText.includes('Invalid Date') && /\d{4}\/\d{2}\/\d{2}/.test(restoreText), { text: restoreText.slice(0, 140) });
await page.screenshot({ path: join(shotsDir, 'layout-snapshot-restore-confirm.png') }).catch(() => {});
await page.click('.modal button:has-text("取消")').catch(async () => page.keyboard.press('Escape'));

// ---------------------------------------------------------------------------
// 8. project dialog: same-titled projects are distinguishable
// ---------------------------------------------------------------------------
await rpc('projects.create', { name: 'layout-same-one', title: '同名剧本' });
await rpc('projects.create', { name: 'layout-same-two', title: '同名剧本' });
await page.click('.topbar .tb-btn');
await page.waitForSelector('.menu');
await page.click('.menu button:has-text("新建 / 打开项目…")');
await page.waitForSelector('.menu .menu-item', { timeout: 5000 });
await page.waitForTimeout(300);
const rows = await page.evaluate(() =>
  [...document.querySelectorAll('.modal .menu .menu-item')].map((r) => ({
    text: r.textContent.replace(/\s+/g, ' ').trim(),
    hasFolder: !!r.querySelector('.small.muted'),
    hasPath: /storydesk-layout|ws|project/.test(r.textContent) || r.querySelectorAll('.small.faint').length > 0,
    hasTime: /\d{4}\/\d{2}\/\d{2}/.test(r.textContent),
  })),
);
const sameRows = rows.filter((r) => r.text.includes('同名剧本'));
check('same-titled projects show folder name and time on each row', sameRows.length >= 2 && sameRows.every((r) => r.hasFolder && r.hasTime), { rows: rows.slice(0, 5) });
// the storage root line must read with long folder names (the e2e workspace lives under an
// 8.3 short-name tmpdir, so a raw path would show D:\TRAEWO~1\… here)
const storageLine = await page.evaluate(() => (document.querySelector('.modal .callout')?.textContent ?? '').replace(/\s+/g, ' ').trim());
check('projects dialog shows the storage root without 8.3 short names', storageLine.includes('存放位置') && !storageLine.includes('~'), { storageLine: storageLine.slice(0, 160) });
await page.screenshot({ path: join(shotsDir, 'layout-project-dialog-560.png') }).catch(() => {});
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await ensureNoModal();
// section 8 ran inside settings (no dock there) — back to a docked view first
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForTimeout(400);

// ---------------------------------------------------------------------------
// 9. 素材 empty detail: direction-aware wording
// ---------------------------------------------------------------------------
await switchView('素材');
await page.setInputFiles('input[type="file"] >> nth=0', join(base, 'dot.png'));
await page.waitForSelector('.asset-card', { timeout: 8000 });
await page.waitForTimeout(300);
const hintAt560 = await page.evaluate(() => {
  const spans = [...document.querySelectorAll('.assets-layout .empty span')];
  return spans.filter((s) => s.offsetWidth > 0).map((s) => s.textContent.trim()).join('|');
});
check('素材 empty detail says 上方 at 560', hintAt560.includes('在上方选中') && !hintAt560.includes('在左边选中'), { hintAt560 });
await page.setViewportSize({ width: 1200, height: 800 });
await page.waitForTimeout(400);
const hintAt1200 = await page.evaluate(() => {
  const spans = [...document.querySelectorAll('.assets-layout .empty span')];
  return spans.filter((s) => s.offsetWidth > 0).map((s) => s.textContent.trim()).join('|');
});
check('素材 empty detail says 左边 at 1200', hintAt1200.includes('在左边选中') && !hintAt1200.includes('在上方选中'), { hintAt1200 });

// ---------------------------------------------------------------------------
// 10. after-screenshots: every view at 420 / 560 / 1200 in light and dark
// ---------------------------------------------------------------------------
for (const theme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: theme });
  for (const width of [420, 560, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    await gotoPanel();
    const suffix = `${width}${theme === 'dark' ? '-dark' : ''}`;
    for (const v of VIEWS_FOR_SWEEP) {
      await switchView(v);
      await shot(`layout-${({ 画布: 'canvas', 剧本页: 'script', 结构板: 'structure', 分镜表: 'board', 素材: 'assets', 设定: 'bible' })[v]}-${suffix}`);
    }
    await page.click('.topbar button[title="设置与自定义"]');
    await page.waitForSelector('.settings-nav');
    await shot(`layout-settings-${suffix}`);
    await page.click('.topbar button[title="设置与自定义"]');
    await page.waitForTimeout(300);
  }
}
await page.emulateMedia({ colorScheme: 'light' });

// ---------------------------------------------------------------------------
// 11. zoom pill: one compact row (fit button inside the pill and the viewport, no empty
//     space above/below the row) at every width — the 74px-tall pill regression
// ---------------------------------------------------------------------------
await switchView('画布');
const zoomResults = [];
for (const w of [380, 420, 560, 760, 761, 1000, 1200, 1280, 1600]) {
  await page.setViewportSize({ width: w, height: 900 });
  await page.waitForTimeout(400);
  const z = await page.evaluate(() => {
    const pill = document.querySelector('.zoom');
    const fit = document.querySelector('.zoom button[title^="适配画布"]');
    const dock = document.querySelector('.dock');
    if (!pill || !fit) return null;
    const pr = pill.getBoundingClientRect();
    const fr = fit.getBoundingClientRect();
    const dr = dock?.getBoundingClientRect();
    const btnH = Math.max(...[...pill.querySelectorAll('button')].map((b) => b.getBoundingClientRect().height));
    const hit = document.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2);
    return {
      pill: { left: Math.round(pr.left), right: Math.round(pr.right), top: Math.round(pr.top), h: Math.round(pr.height) },
      fitInsidePill: fr.left >= pr.left - 1 && fr.right <= pr.right + 1 && fr.top >= pr.top - 1 && fr.bottom <= pr.bottom + 1,
      fitInsideViewport: fr.left >= -1 && fr.right <= innerWidth + 1 && fr.top >= -1 && fr.bottom <= innerHeight + 1,
      dockOverlap: !!dr && pr.left < dr.right && dr.left < pr.right && pr.top < dr.bottom && dr.top < pr.bottom,
      fitClickable: !!hit && !!hit.closest('.zoom'),
      bottomLeft: pr.left <= 24 && pr.top > innerHeight / 2,
      snug: pr.height < btnH * 1.6,
      btnH: Math.round(btnH),
    };
  });
  const ok = !!z && z.fitInsidePill && z.fitInsideViewport && z.snug && !z.dockOverlap && z.fitClickable && z.bottomLeft;
  zoomResults.push(ok);
  say(`zoom pill compact, bottom-left, clear of the dock at ${w}`, { ok, ...z });
}
check('zoom control is one compact clickable pill at bottom-left from 380 to 1600', zoomResults.every(Boolean), { zoomResults });

// ---------------------------------------------------------------------------
// 12. page heads: at 560 title (+actions) sit on the first row with the description below;
//     at 1200 title and description share a line and the title never sinks below it
// ---------------------------------------------------------------------------
const headResults = [];
for (const w of [560, 1200]) {
  await page.setViewportSize({ width: w, height: 900 });
  await page.waitForTimeout(400);
  for (const [label, dock] of [['结构板', '结构板'], ['分镜表', '分镜表'], ['自定义中心', null]]) {
    if (dock) await switchView(dock);
    else {
      await page.click('.topbar button[title="设置与自定义"]');
      await page.waitForSelector('.settings-nav');
    }
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const t = document.querySelector('.page-title');
      const d = document.querySelector('.page-desc');
      if (!t || !d) return null;
      const tr = t.getBoundingClientRect();
      const dr = d.getBoundingClientRect();
      const a = document.querySelector('.page-actions');
      return {
        titleTop: Math.round(tr.top),
        descTop: Math.round(dr.top),
        titleNotBelowDesc: tr.top <= dr.top + 4,
        descBelowTitleRow: dr.top >= tr.bottom - 4,
        actionsOnTitleRow: a ? Math.abs(a.getBoundingClientRect().top - tr.top) < 12 : true,
      };
    });
    const ok = !!m && m.titleNotBelowDesc && (w <= 760 ? m.descBelowTitleRow && m.actionsOnTitleRow : true);
    headResults.push(ok);
    say(`page head ${label} at ${w}`, { ok, ...m });
    if (!dock) {
      await page.click('.topbar button[title="设置与自定义"]');
      await page.waitForTimeout(350);
    }
    if (w === 560) await shot(`layout-head-${({ 结构板: 'structure', 分镜表: 'board', 自定义中心: 'settings' })[label]}-560`);
  }
}
check('page heads align title above/on the description line (560 + 1200)', headResults.every(Boolean), { headResults });
// the budget badge keeps the unit the rest of the UI uses
const budgetText = await page.evaluate(() => (document.querySelector('.budget')?.textContent ?? '').replace(/\s+/g, ' ').trim());
check('budget badge says 秒 (not s) at 560', /秒$/.test(budgetText), { budgetText });

// ---------------------------------------------------------------------------
// 13. shot table rows: one always-visible 「⋯」 in a ≤56px sticky column at 560 with the
//     four actions in its menu (Escape closes); inline buttons remain at 1200
// ---------------------------------------------------------------------------
await page.setViewportSize({ width: 560, height: 900 });
await page.waitForTimeout(400);
await switchView('分镜表');
await page.waitForSelector('.shots tbody tr[data-shot]');
await page.waitForTimeout(300);
const acts560 = await page.evaluate(() => {
  const rows = document.querySelectorAll('.shots tbody tr[data-shot]');
  const mores = [...document.querySelectorAll('.shots .acts-more button')];
  const cols = [...document.querySelectorAll('.shots th.col-acts')].map((th) => th.getBoundingClientRect().width);
  return {
    rows: rows.length,
    moreCount: mores.length,
    moreVisible: mores.length > 0 && mores.every((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }),
    maxColW: cols.length ? Math.round(Math.max(...cols)) : null,
    inlineVisible: [...document.querySelectorAll('.shots .row-acts')].filter((d) => d.offsetWidth > 0).length,
  };
});
await page.click('.shots .acts-more button >> nth=0');
await page.waitForSelector('.pop');
await page.waitForTimeout(350);
const menuText = await page.evaluate(() => document.querySelector('.pop')?.textContent.replace(/\s+/g, ' ').trim() ?? '');
await shot('layout-row-menu-560');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const menuClosed = (await page.locator('.pop').count()) === 0;
check(
  'shot rows use a visible ⋯ menu in a ≤56px column at 560',
  acts560.rows > 0 && acts560.moreCount === acts560.rows && acts560.moreVisible && acts560.maxColW <= 56 && acts560.inlineVisible === 0
    && ['拆分镜头', '上移', '下移', '删除镜头'].every((t) => menuText.includes(t)) && menuClosed,
  { acts: acts560, menu: menuText.slice(0, 60), menuClosed },
);
await page.setViewportSize({ width: 1200, height: 900 });
await page.waitForTimeout(400);
const acts1200 = await page.evaluate(() => ({
  inlineVisible: [...document.querySelectorAll('.shots .row-acts')].filter((d) => d.offsetWidth > 0).length,
  inlineBtns: document.querySelectorAll('.shots .row-acts button').length,
  moreVisible: [...document.querySelectorAll('.shots .acts-more button')].filter((b) => b.getBoundingClientRect().width > 0).length,
}));
check('inline row actions remain visible at 1200', acts1200.inlineVisible > 0 && acts1200.inlineBtns >= acts1200.inlineVisible * 4 && acts1200.moreVisible === 0, acts1200);

check('panel console is clean', errors.length === 0, { errors: errors.slice(0, 4) });

await browser.close();
server.kill();
const failed = report.filter((r) => r.ok === false);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
