// Behavior regression drive for the fixes that need a real browser or the real agent transport.
// Self-contained: spawns `dist/server.mjs --web=17891` and a second stdio server playing "the agent",
// works in a temp workspace, and cleans everything up on exit.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-behavior.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const PORT = 17891;
const report = [];
const say = (step, data) => {
  report.push({ step, ok: !!data.ok, ...data });
  console.log(JSON.stringify({ step, ok: !!data.ok, ...data }));
};
const check = (name, ok, extra = {}) => say(name, { ok: !!ok, ...extra });

const base = await mkdtemp(join(tmpdir(), 'storydesk-behavior-'));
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

// ---- web-mode server for the panel -----------------------------------------------------------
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

// ---- "agent": a second server process speaking MCP over stdio ---------------------------------
const agent = keep(spawn(process.execPath, [join(root, 'dist', 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] }));
const pending = new Map();
let seq = 0;
let buffer = '';
agent.stdout.on('data', (d) => {
  buffer += d;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) pending.get(msg.id)(msg);
    } catch {
      /* not JSON */
    }
  }
});
const send = (msg) => agent.stdin.write(`${JSON.stringify(msg)}\n`);
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`mcp ${method} timed out`)), 15000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
const tool = async (name, args) => {
  const r = await request('tools/call', { name, arguments: args });
  if (r.error) throw new Error(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`);
  return r.result;
};
const toolText = (result) => result.content?.find((c) => c.type === 'text')?.text ?? '';

// ---- agent transport checks that need NO project (item 11) ------------------------------------
const init = await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'storydesk-behavior', version: '0' } });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
const instructions = String(init.result?.instructions ?? '');
check('server instructions say open_board cannot create and to snapshot first', instructions.includes('不能新建工程') && instructions.includes('snapshot'), { instructions: instructions.slice(0, 80) });

const listedTools = await request('tools/list', {});
const byName = Object.fromEntries((listedTools.result?.tools ?? []).map((t) => [t.name, t]));
check('open_board description says it only opens existing projects', String(byName.open_board?.description ?? '').includes('只能打开已存在的工程'), { description: byName.open_board?.description });
check('edit_* ops parameter points at the SKILL.md vocabulary', String(byName.edit_script?.inputSchema?.properties?.ops?.description ?? '').includes('SKILL.md'), { description: byName.edit_script?.inputSchema?.properties?.ops?.description });
check('run_skill sceneNo says scene-level skills must pass it', String(byName.run_skill?.inputSchema?.properties?.sceneNo?.description ?? '').includes('scene_doctor'), { description: byName.run_skill?.inputSchema?.properties?.sceneNo?.description });

const noProject = await tool('edit_script', { ops: [{ op: 'set_project', patch: { title: 'x' } }] });
check('without a project the error tells the agent to have the user create one', noProject.isError === true && toolText(noProject).includes('「新建工程」') && !toolText(noProject).includes('projects.create'), { text: toolText(noProject).slice(0, 90) });

// ---- browser -----------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 560, height: 900 } });
page.setDefaultTimeout(9000);
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
const shot = async (name) => page.screenshot({ path: join(root, 'dev', 'shots', `fix-${name}.png`) });
const waitSaved = async () => {
  await page.waitForFunction(() => document.querySelector('.save-state')?.classList.contains('is-saved'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
};
const gotoPanel = async () => {
  // a plain goto to the same #k=… URL is a same-document navigation (no reload): blank first
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 15000 });
  await page.waitForTimeout(450);
};

// fresh project #1: canvas checks
const created = await rpc('projects.create', { name: 'behavior-one', title: '行为测试一' });
const projectOne = created.path;
await gotoPanel();
await page.waitForSelector('.node[data-kind="scene"]');

// ---- check 7: the 首帧 column is visible on a fresh project ------------------------------------
await rpc('project.commit', { ops: [{ op: 'add_shot', sceneId: (await rpc('overview.get', {})).overview.episodes[0].scenes[0].id, shot: { duration: 5, visual: '一镜' } }] });
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('.node[data-kind="scene"]');
await page.click('.dock-btn[title="分镜表"]');
await page.waitForSelector('.shots');
const heads = await page.evaluate(() => [...document.querySelectorAll('.shots th')].map((t) => t.textContent.trim()));
await shot('7-firstframe');
check('首帧 column present on a fresh project', heads.includes('首帧'), { heads: heads.join('·') });

// ---- check 6: the action column stays visible at 560 and 1200 ---------------------------------
// at 560 the four inline buttons collapse into one always-visible ⋯ button (same sticky column,
// same guarantee: the action control sits inside the scroller without horizontal scrolling)
const actsVisible = async () =>
  page.evaluate(() => {
    const wrap = document.querySelector('.shots-wrap');
    if (!wrap) return { ok: false, why: 'no .shots-wrap' };
    const w = wrap.getBoundingClientRect();
    const shown = (sel) => {
      const el = wrap.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 ? r : null;
    };
    const del = shown('tr[data-shot] button[title="删除镜头"]') ?? shown('tr[data-shot] .acts-more button');
    const cut = shown('tr[data-shot] button[title="拆成两镜"]') ?? shown('tr[data-shot] .acts-more button');
    if (!del || !cut) return { ok: false, why: 'action buttons missing' };
    const b = del;
    const c = cut;
    return { ok: b.right <= w.right + 1 && c.right <= w.right + 1 && b.left >= w.left - 1, delRight: Math.round(b.right), wrapRight: Math.round(w.right), scrollerW: wrap.clientWidth, tableW: wrap.scrollWidth };
  });
const acts560 = await actsVisible();
await page.locator('.shots tbody tr[data-shot]').first().hover().catch(() => {});
await shot('6-actions-560');
check('row actions visible without scrolling at 560', acts560.ok, acts560);
await page.setViewportSize({ width: 1200, height: 800 });
await page.waitForTimeout(400);
const acts1200 = await actsVisible();
await page.locator('.shots tbody tr[data-shot]').first().hover().catch(() => {});
await shot('6-actions-1200');
check('row actions visible without scrolling at 1200', acts1200.ok, acts1200);

// ---- check 1: cards added repeatedly from the add menu never stack -----------------------------
await page.setViewportSize({ width: 560, height: 900 });
await page.click('.dock-btn[title="画布"]');
await page.waitForSelector('.canvas');
for (let i = 0; i < 3; i++) {
  await page.click('.dock-btn[title="添加卡片（双击空白处也可以）"]');
  await page.waitForSelector('.add-menu');
  await page.click('.add-menu button:has-text("场次")');
  await page.waitForTimeout(350);
}
await waitSaved();
const oneFile = JSON.parse(await readFile(projectOne, 'utf8'));
const layoutBoxes = Object.entries(oneFile.episodes[0].layout.nodes).map(([id, box]) => {
  const kind = id.slice(0, id.indexOf(':'));
  return { id, x: box.x, y: box.y, w: box.w ?? (kind === 'note' ? 240 : kind === 'asset' ? 260 : kind === 'board' ? 780 : 400), h: box.h ?? (kind === 'note' ? 160 : kind === 'character' ? 260 : kind === 'location' ? 240 : kind === 'asset' ? 280 : kind === 'board' ? 380 : 320) };
});
let overlap = null;
for (let i = 0; i < layoutBoxes.length && !overlap; i++) {
  for (let j = i + 1; j < layoutBoxes.length; j++) {
    const a = layoutBoxes[i];
    const b = layoutBoxes[j];
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlap = `${a.id} covers ${b.id}`;
  }
}
check('cards added at the same point do not overlap', layoutBoxes.length === 5 && !overlap, { boxes: layoutBoxes.length, overlap, xs: layoutBoxes.map((b) => `${b.id}@${b.x},${b.y}`).join(' ') });

// ---- check 3: Delete works right after clicking a zoom button ----------------------------------
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.waitForTimeout(400);
await page.locator('.node[data-kind="scene"] .node-tile').first().click();
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.keyboard.press('Delete');
const confirmShown = await page.waitForSelector('.modal', { timeout: 3000 }).then(() => true).catch(() => false);
check('Delete opens the confirm dialog right after clicking 适配画布', confirmShown);
if (confirmShown) await page.click('.modal button:has-text("取消")').catch(() => {});

// ---- check 2: a 780px board card lands inside a 560px viewport ---------------------------------
await rpc('sample.load', {});
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('.node[data-kind="board"], .node[data-kind="scene"]');
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.waitForTimeout(500);
// make the current zoom wide enough that a 780px card overflows the viewport (exercises the zoom-out branch)
for (let i = 0; i < 8 && parseFloat((await page.evaluate(() => document.querySelector('.zoom-value')?.textContent ?? '0')) ) < 80; i++) {
  await page.click('.zoom .icon-btn[title="放大 (+)"]');
  await page.waitForTimeout(120);
}
const zoomBefore = await page.evaluate(() => document.querySelector('.zoom-value')?.textContent ?? '?');
// a scene card whose menu button is inside the viewport
const menuIndex = await page.evaluate(() => {
  const heads = [...document.querySelectorAll('[data-kind="scene"] button[title="卡片菜单"]')];
  for (let i = 0; i < heads.length; i++) {
    const r = heads[i].getBoundingClientRect();
    if (r.left > 10 && r.right < innerWidth - 10 && r.top > 60 && r.bottom < innerHeight - 110) return i;
  }
  return -1;
});
let boardOk = false;
let boardInfo = { menuIndex, zoomBefore };
if (menuIndex < 0) {
  // fallback: the fit view (the audited repro itself — the pan branch)
  await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
  await page.waitForTimeout(400);
}
const menuBtn = page.locator('[data-kind="scene"] button[title="卡片菜单"]').nth(menuIndex >= 0 ? menuIndex : 0);
await menuBtn.click({ force: true });
await page.waitForSelector('.pop .menu');
await page.click('.pop .menu button:has-text("分镜表（放到旁边）")');
await page.waitForSelector('.node[data-kind="board"]', { timeout: 5000 });
await page.waitForTimeout(500);
const boardRect = await page.evaluate(() => {
  const c = document.querySelector('.canvas').getBoundingClientRect();
  const b = document.querySelector('.node[data-kind="board"]').getBoundingClientRect();
  return { ok: b.left >= c.left - 1 && b.right <= c.right + 1 && b.top >= c.top - 1 && b.bottom <= c.bottom - 80, left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), canvasW: Math.round(c.width), zoomNow: document.querySelector('.zoom-value')?.textContent };
});
boardInfo = { ...boardInfo, ...boardRect };
boardOk = boardRect.ok;
await page.keyboard.press('Escape').catch(() => {});
await page.waitForTimeout(300);
await shot('2-board-in-view');
check('分镜表（放到旁边） lands fully inside a 560px viewport', boardOk, boardInfo);

// ---- check 2b: a 780px board added at high zoom zooms out (never below 0.5) to stay in view ----
const third = await rpc('projects.create', { name: 'behavior-three', title: '行为测试三' });
await gotoPanel();
await page.waitForSelector('.canvas');
await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
await page.waitForTimeout(300);
for (let i = 0; i < 6 && parseFloat((await page.evaluate(() => document.querySelector('.zoom-value')?.textContent ?? '0'))) < 80; i++) {
  await page.click('.zoom .icon-btn[title="放大 (+)"]');
  await page.waitForTimeout(120);
}
const zoomBeforeWide = await page.evaluate(() => document.querySelector('.zoom-value')?.textContent ?? '?');
await page.click('.dock-btn[title="添加卡片（双击空白处也可以）"]');
await page.waitForSelector('.add-menu');
await page.click('.add-menu button:has-text("分镜表")');
await page.waitForTimeout(250);
await page.click('.add-menu button:has-text("第 1 场")');
await page.waitForSelector('.node[data-kind="board"]', { timeout: 5000 });
await page.waitForTimeout(500);
const wideBoard = await page.evaluate(() => {
  const c = document.querySelector('.canvas').getBoundingClientRect();
  const b = document.querySelector('.node[data-kind="board"]').getBoundingClientRect();
  return { ok: b.left >= c.left - 1 && b.right <= c.right + 1 && b.top >= c.top - 1 && b.bottom <= c.bottom - 80, left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width), zoomNow: document.querySelector('.zoom-value')?.textContent };
});
check(
  'a 780px board card zooms out to stay inside a 560px viewport',
  wideBoard.ok && parseFloat(wideBoard.zoomNow ?? '0') < parseFloat(zoomBeforeWide),
  { zoomBefore: zoomBeforeWide, ...wideBoard },
);
await shot('2-board-zoomed');

// ---- check 8: the exact 设定库 repro ------------------------------------------------------------
const second = await rpc('projects.create', { name: 'behavior-two', title: '行为测试二' });
await gotoPanel();
await page.waitForSelector('.node[data-kind="scene"]');
await page.click('.dock-btn[title="设定"]');
await page.waitForSelector('button:has-text("新增人物")');
await page.click('button:has-text("新增人物")');
await page.waitForSelector('.entity-card');
const nameInput = page.locator('.entity-card input.entity-name').first();
await nameInput.fill('陈默');
const lookInput = page.locator('.entity-card .entity-field .textarea').first();
await lookInput.fill('五十岁，灰白胡茬，常穿褪色的藏青雨衣。');
await page.click('button:has-text("新增地点")');
await page.waitForTimeout(700);
const nameVal = await nameInput.inputValue();
const lookVal = await lookInput.inputValue();
const panelState = await page.evaluate(() => ({
  toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim().slice(0, 120)),
  save: document.querySelector('.save-state')?.textContent.trim() ?? '',
}));
await waitSaved();
const twoFile = JSON.parse(await readFile(second.path, 'utf8'));
const chen = Object.values(twoFile.characters).find((c) => c.name === '陈默');
check(
  '设定库 edits survive clicking 新增地点 immediately',
  nameVal === '陈默' && lookVal.includes('灰白胡茬') && !!chen && chen.look?.includes('灰白胡茬'),
  { nameVal, lookKept: lookVal.includes('灰白胡茬'), savedOnDisk: !!chen, lookOnDisk: chen?.look?.slice(0, 18), ...panelState },
);
await shot('8-bible-kept');

// ---- check 5: 应用到画布 shows in full at 420 / 560 / 1200 --------------------------------------
const cfgSave = await rpc('config.save', { patch: { ai: { activeProviderId: 'fake', providers: { fake: { label: 'Fake', baseUrl: 'http://127.0.0.1:17896', model: 'fake-model', apiKey: 'x' } } } } });
say('config.save fake provider', { ok: !!cfgSave.ok, active: cfgSave.config?.ai?.activeProviderId, fakeHasKey: cfgSave.config?.ai?.providers?.find((p) => p.id === 'fake')?.hasKey });
await gotoPanel();
// the panel restores the last view from prefs — make sure the script view's dock is up
await page.click('.dock-btn[title="剧本页"]').catch(() => {});
await page.waitForSelector('.dock-btn[title="让 AI 规划结构、写出整集"]');
await page.click('.dock-btn[title="让 AI 规划结构、写出整集"]');
await page.waitForSelector('.modal');
// round 04: the console defaults to ZCode 对话 (no Key): it prepares an instruction instead of calling an API
const nativeMode = await page.evaluate(() => {
  const el = document.querySelector('.modal .console');
  const on = el?.querySelector('[data-ai-mode="native"]');
  const custom = el?.querySelector('[data-ai-mode="custom"]');
  const copy = el?.querySelector('[data-console-copy]');
  return {
    nativeOn: on?.classList.contains('is-on') && on?.getAttribute('aria-checked') === 'true',
    customOn: custom?.classList.contains('is-on') ?? true,
    copyLabel: copy?.textContent?.trim() ?? '',
    genBtn: [...(el?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes('生成草稿')),
    badge: el?.querySelector('.console-badge')?.textContent?.trim() ?? '',
  };
});
check('创作台 defaults to ZCode 对话 (no Key): copy-instruction button, no 生成草稿/self-API call', nativeMode.nativeOn && !nativeMode.customOn && nativeMode.copyLabel === '复制指令，去右下角发送' && !nativeMode.genBtn && /ZCode 对话/.test(nativeMode.badge), nativeMode);
await page.locator('.modal .console textarea').first().fill('先给三场骨架');
await page.click('.modal [data-console-copy]');
await page.waitForSelector('.modal [data-console-instruction]');
const nativeInstruction = await page.locator('.modal [data-console-instruction]').textContent();
check('native instruction names the skill, target and requirement and asks for a draft first', /storydesk 技能/.test(nativeInstruction ?? '') && /architect/.test(nativeInstruction ?? '') && /第 1 集/.test(nativeInstruction ?? '') && /先给三场骨架/.test(nativeInstruction ?? '') && /先给我草稿或修改提案/.test(nativeInstruction ?? ''), { text: (nativeInstruction ?? '').replace(/\s+/g, ' ').slice(0, 160) });
// switching to 使用自配 API brings back the configured-provider draft flow
await page.click('.modal [data-ai-mode="custom"]');
await page.waitForSelector('.modal .console-badge:has-text("使用自配 API")');
const customMode = await page.evaluate(() => {
  const el = document.querySelector('.modal .console');
  return {
    customOn: el?.querySelector('[data-ai-mode="custom"]')?.classList.contains('is-on') ?? false,
    instructionGone: !el?.querySelector('[data-console-instruction]'),
    genBtn: [...(el?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes('生成草稿')),
  };
});
check('switching to 使用自配 API shows the self-API badge and the 生成草稿 flow', customMode.customOn && customMode.instructionGone && customMode.genBtn, customMode);
const genBtn = page.locator('.modal button:has-text("生成草稿")');
const genEnabled = await genBtn.waitFor({ state: 'visible', timeout: 3000 }).then(async () => {
  for (let i = 0; i < 20 && (await genBtn.isDisabled()); i++) await page.waitForTimeout(250);
  return !(await genBtn.isDisabled());
});
if (!genEnabled) say('console 生成草稿 still disabled', { ok: false, modalText: (await page.evaluate(() => document.querySelector('.modal')?.textContent?.replace(/\s+/g, ' ').slice(0, 200))) ?? '' });
await genBtn.click();
await page.waitForSelector('.modal button:has-text("应用到画布")', { timeout: 20000 });
const labelOk = [];
for (const width of [420, 560, 1200]) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.modal button')].find((b) => b.textContent.includes('应用到画布'));
    if (!btn) return { found: false };
    const rect = btn.getBoundingClientRect();
    return { found: true, text: btn.textContent.trim(), left: Math.round(rect.left), right: Math.round(rect.right), vw: innerWidth, clipped: btn.scrollWidth > btn.clientWidth + 1 };
  });
  await shot(`5-label-${width}`);
  const ok = r.found && r.text === '应用到画布' && !r.clipped && r.right <= r.vw + 1 && r.left >= -1;
  labelOk.push(ok);
  say(`应用到画布 fully visible at ${width}`, { ok, ...r });
}
check('应用到画布 visible at 420/560/1200', labelOk.every(Boolean), { labelOk });

// ---- agent checks against the sample (items 12, 13, 14) ----------------------------------------
const samplePath = join(base, 'ws', 'storydesk', 'storydesk-sample', 'project.json');
const opened = await tool('open_board', { path: samplePath });
const overview = opened.structuredContent?.overview;
const firstShotList = overview?.episodes?.[0]?.scenes?.[0]?.shots;
check(
  'get_overview lists shots with id / no / duration',
  !opened.isError && Array.isArray(firstShotList) && firstShotList.length > 0 && typeof firstShotList[0]?.id === 'string' && firstShotList[0]?.no === 1 && typeof firstShotList[0]?.duration === 'number',
  { shots: JSON.stringify(firstShotList ?? []).slice(0, 80) },
);
const overviewTool = await tool('get_overview', {});
const shotsFromOverview = overviewTool.structuredContent?.overview?.episodes?.[0]?.scenes?.[0]?.shots;
check('get_overview tool carries the same shot list', Array.isArray(shotsFromOverview) && shotsFromOverview.length > 0, { shots: shotsFromOverview?.length });

const sceneOne = overview.episodes[0].scenes[0].id;
const splitBatch = await tool('edit_storyboard', {
  ops: [
    { op: 'add_shot', sceneId: sceneOne, shot: { id: 'sh_twohalves', duration: 10, visual: '一个会拆开的镜头。' } },
    { op: 'split_shot', id: 'sh_twohalves', atSeconds: 4 },
  ],
});
const splitText = toolText(splitBatch);
const idsMap = splitBatch.structuredContent?.ids ?? {};
const splitIds = Object.values(idsMap);
check(
  'split_shot reports the second half id in text and the ids map',
  !splitBatch.isError && splitText.includes('后半段镜头 id：') && /sh_[a-z0-9]{8}/.test(splitText) && Object.keys(idsMap).includes('sh_twohalves') && splitIds.length === 2,
  { ids: idsMap, text: splitText.slice(-120) },
);

const warned = await tool('edit_storyboard', { ops: [{ op: 'update_shot', id: 'sh_twohalves', patch: { refs: ['D:/x.png', '林晚'] } }] });
const warnText = toolText(warned);
check(
  'dropped refs are reported back to the agent',
  !warned.isError && warnText.includes('已忽略 2 个不存在的引用') && warnText.includes('D:/x.png') && Array.isArray(warned.structuredContent?.warnings) && warned.structuredContent.warnings.length === 1,
  { text: warnText.slice(-110), warnings: warned.structuredContent?.warnings },
);

// ---- check 15: no Windows 8.3 short paths in echoes --------------------------------------------
const projectList = await rpc('projects.list', {});
const sampleEntry = projectList.projects?.find((p) => p.path.endsWith('storydesk-sample\\project.json') || p.path.endsWith('storydesk-sample/project.json'));
check('projects.list shows long paths (no ~ short names)', !!sampleEntry && !sampleEntry.path.includes('~'), { path: sampleEntry?.path });
const reopened = await rpc('projects.open', { path: samplePath });
const realLong = await realpath(samplePath).catch(() => null);
const shortOpenOk = reopened.ok && !String(reopened.path).includes('~') && (!samplePath.includes('~') || String(reopened.path).toLowerCase() === String(realLong).toLowerCase());
check('opening by an 8.3 short path echoes the real long path', shortOpenOk, { given: samplePath.slice(0, 24), echoed: String(reopened.path).slice(0, 40), real: String(realLong ?? '').slice(0, 40) });

check('panel console is clean', errors.length === 0, { errors: errors.slice(0, 4) });

await browser.close();
agent.kill();
server.kill();
const failed = report.filter((r) => r.ok === false);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
