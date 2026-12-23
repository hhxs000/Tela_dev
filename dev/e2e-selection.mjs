// Round 03 end-to-end check: the conversation reads "this shot" through the real MCP tool
// get_selected_shot, fed by the real panel over the server's HTTP side-server, in two separate
// ZCode-task-like server processes. Verifies: selected 1-1 → tool says 1-1 (no first frame);
// selected 2-1 → tool says 2-1; deselect → selected:false with a prompt to pick first while
// read_script still works; ring + panel title visible together; 引用此镜 copies a readable ref;
// first-frame summary follows the same Shot.firstFrame (file available); selection never writes
// project.json; two views on different shots are ambiguous; deleting the picked shot invalidates;
// switching project clears (and is not restored on switching back); two server processes with
// different projects never cross picks.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-selection.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

const baseA = await mkdtemp(join(tmpdir(), 'storydesk-sel-e2e-a-'));
const baseB = await mkdtemp(join(tmpdir(), 'storydesk-sel-e2e-b-'));
const children = [];
let browser = null;
process.on('exit', () => {
  try {
    browser?.close();
  } catch {
    /* gone */
  }
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* gone */
    }
  }
  for (const dir of [baseA, baseB]) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
});

// ---- a real StoryDesk server speaking MCP on stdio (+ ephemeral web side-server) --------------
function startServer(base, label) {
  const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };
  const child = spawn(process.execPath, [join(root, 'dist', 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  let stderr = '';
  let stdoutBuffer = '';
  const pending = new Map();
  let seq = 0;
  child.stdout.on('data', (d) => {
    stdoutBuffer += d;
    let at;
    while ((at = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, at).trim();
      stdoutBuffer = stdoutBuffer.slice(at + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id != null && pending.has(msg.id)) pending.get(msg.id)(msg);
    }
  });
  const webUrl = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: no web side-server url: ${stderr.slice(-400)}`)), 15000);
    child.stderr.on('data', (d) => {
      stderr += d;
      const m = stderr.match(/web side-server at (\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on('exit', (code) => reject(new Error(`${label}: server exited ${code}: ${stderr.slice(-400)}`)));
  });
  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => reject(new Error(`${label} mcp ${method} timed out`)), 15000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      send({ jsonrpc: '2.0', id, method, params });
    });
  const callTool = async (name, args = {}) => {
    const r = await request('tools/call', { name, arguments: args });
    if (r.error) throw new Error(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`);
    const res = r.result ?? {};
    const text = res.content?.find((c) => c.type === 'text')?.text ?? '';
    let structured = res.structuredContent;
    if (!structured) {
      try {
        structured = JSON.parse(text);
      } catch {
        structured = null;
      }
    }
    return { isError: !!res.isError, structured, text };
  };
  const rpc = async (method, params = {}) => {
    const r = await callTool('storydesk_app', { method, params });
    const env = r.structured ?? {};
    if (env.ok === false) throw new Error(`${label} rpc ${method}: ${env.error?.message ?? r.text}`);
    return env;
  };
  const ready = (async () => {
    const init = await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'storydesk-e2e-selection', version: '0' } });
    if (!init.result?.serverInfo) throw new Error(`${label}: initialize failed ${JSON.stringify(init).slice(0, 200)}`);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return { webUrl: await webUrl };
  })();
  return { child, request, callTool, rpc, ready, stderr: () => stderr };
}

const A = startServer(baseA, 'A');
const { webUrl } = await A.ready;
const loadedA = await A.rpc('sample.load', { name: 'sel-a' });
const projectA = loadedA.project;
const pathA = loadedA.path;
const epA = projectA.episodes[0];
const sceneA1 = epA.scenes[0];
const sceneA2 = epA.scenes[1];
const shot11 = projectA.scenes[sceneA1].shots[0];
const shot21 = projectA.scenes[sceneA2].shots[0];

// ---- browser: the real panel in full-page HTTP mode ------------------------------------------
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });
browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => {
  if (location.protocol !== 'http:') return;
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
  } catch {
    /* opaque origin */
  }
});
const errors = [];
const watch = (p) => {
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  p.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  p.setDefaultTimeout(15000);
};

const page = await ctx.newPage();
watch(page);
await page.goto(webUrl, { waitUntil: 'load' });
await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 20000 });
await page.waitForTimeout(600);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });

// the model-visible tool is registered and read-only by description
const tools = (await A.request('tools/list', {})).result?.tools ?? [];
const selectedTool = tools.find((t) => t.name === 'get_selected_shot');
check('MCP registers get_selected_shot as a read-only tool', !!selectedTool && /只读/.test(selectedTool.description ?? '') && /不要.*猜/.test(selectedTool.description ?? ''), { tools: tools.length, description: selectedTool?.description?.slice(0, 80) });

// selection must never write the project file
const fileBeforeSelect = await readFile(pathA, 'utf8');
const revBeforeSelect = projectA.revision;

// ---- 1. select 1-1 in the panel → tool reports 1-1 ------------------------------------------
await page.click('.shot-row[data-shot-no="1-1"]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]');
await page.waitForTimeout(450);
const ui11 = await page.evaluate(() => {
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const row = document.querySelector('.shot-row.is-selected');
  const panel = document.querySelector('.shot-panel');
  return {
    rowNo: row?.dataset.shotNo ?? null,
    panelNo: panel?.dataset.shotPanelNo ?? null,
    title: panel?.querySelector('.shot-panel-title')?.textContent?.trim() ?? '',
    rowRect: row ? rect(row) : null,
    panelRect: panel ? rect(panel) : null,
    ring: row ? getComputedStyle(row).boxShadow : '',
    copyBtn: [...(panel?.querySelectorAll('.shot-panel-actions button') ?? [])].some((b) => b.textContent.includes('引用此镜')),
    viewport: { w: innerWidth, h: innerHeight },
  };
});
const bothVisible =
  ui11.rowNo === '1-1' &&
  ui11.panelNo === '1-1' &&
  ui11.title.includes('1-1') &&
  !!ui11.rowRect &&
  !!ui11.panelRect &&
  ui11.rowRect.l >= 0 &&
  ui11.rowRect.r <= ui11.viewport.w &&
  ui11.panelRect.l >= 0 &&
  ui11.panelRect.r <= ui11.viewport.w &&
  ui11.panelRect.t >= 0 &&
  ui11.panelRect.b <= ui11.viewport.h;
check('selecting 1-1 shows the row ring and the panel title 1-1 simultaneously', bothVisible && ui11.ring !== 'none', { rowNo: ui11.rowNo, panelNo: ui11.panelNo, title: ui11.title.slice(0, 30), ring: ui11.ring.slice(0, 60) });

let sel = await A.callTool('get_selected_shot', {});
let s = sel.structured ?? {};
check('get_selected_shot returns 1-1 with project/episode/scene/shot ids, display no, revision and fields', !sel.isError && s.selected === true && s.project?.title === '雨夜灯塔' && s.project?.id === projectA.id && s.episode?.id === epA.id && s.episode?.index === 1 && s.scene?.id === sceneA1 && s.scene?.no === 1 && s.scene?.title === '码头' && s.shot?.id === shot11 && s.shot?.displayNo === '1-1' && s.revision === projectA.revision && !!s.shot?.visual && !!s.shot?.statusLabel && s.selectedVersion?.basis === 'shot-fields', { selected: s.selected, project: s.project?.title, episode: s.episode?.index, scene: s.scene?.title, shot: s.shot?.displayNo, revision: s.revision, keys: Object.keys(s.shot ?? {}).length });
check('1-1 reports no first frame (with text answer for the conversation)', s.shot?.firstFrame === null && s.selectedVersion?.firstFrame === null && /首帧：没有/.test(sel.text) && sel.text.includes('镜头 1-1') && /只读读取/.test(sel.text), { text: sel.text.slice(0, 180) });

const fileAfterSelect = await readFile(pathA, 'utf8');
check('selecting a shot does not write project.json or change its revision', fileAfterSelect === fileBeforeSelect && s.revision === revBeforeSelect, { bytes: fileAfterSelect.length, revision: s.revision });

// 引用此镜 copies a readable reference that can be pasted into the conversation
await page.click('.shot-panel-actions button:has-text("引用此镜")');
await page.waitForSelector('.toast');
const toastText = await page.locator('.toast').last().textContent();
let clip = '';
try {
  clip = await page.evaluate(() => navigator.clipboard.readText());
} catch {
  clip = '';
}
check('引用此镜 copies a readable shot reference', /镜头 1-1/.test(toastText ?? '') && (clip === '' || (clip.includes('镜头 1-1') && clip.includes('码头'))), { toast: (toastText ?? '').slice(0, 60), clipboard: clip.slice(0, 80) });
await shot('round-03-selected-1600.png');

// ---- 1b. first frame attaches to the same Shot → summary follows it ---------------------------
const png = join(baseA, 'frame.png');
await writeFile(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const imported = await A.callTool('import_assets', { paths: [png] });
const frameId = imported.structured?.assets?.[0]?.id;
const editFrame = await A.callTool('edit_storyboard', { ops: [{ op: 'update_shot', id: shot11, patch: { firstFrame: frameId } }] });
check('attach a real first-frame asset to 1-1 through the agent tool', !imported.isError && !!frameId && !editFrame.isError && editFrame.structured?.ok === true, { frameId, revision: editFrame.structured?.revision });

// the panel picks up the agent edit and keeps the selection
let panelHasImg = false;
try {
  await page.waitForSelector('.shot-panel .shot-preview img', { timeout: 8000 });
  panelHasImg = true;
} catch {
  panelHasImg = false;
}
sel = await A.callTool('get_selected_shot', {});
s = sel.structured ?? {};
check('first-frame summary follows the same Shot.firstFrame (available file, label, selected version)', panelHasImg && s.selected === true && s.shot?.displayNo === '1-1' && s.shot?.firstFrame?.id === frameId && s.shot?.firstFrame?.available === true && !!s.shot?.firstFrame?.label && s.selectedVersion?.firstFrame?.id === frameId && s.changedSinceSelected === true && s.revision === editFrame.structured?.revision, { panelHasImg, firstFrame: s.shot?.firstFrame, changedSinceSelected: s.changedSinceSelected, selectedRevision: s.selection?.selectedRevision, revision: s.revision });
check('text answer now says which first frame instead of 没有', sel.text.includes(`首帧：${s.shot?.firstFrame?.label ?? 'x'}`) && /选中时是第 \d+ 版/.test(sel.text), { text: sel.text.slice(0, 220) });
await shot('round-03-frame-1600.png');

// ---- 2. switch to 2-1 → tool reports 2-1 -----------------------------------------------------
const fileAfterEdit = await readFile(pathA, 'utf8');
await page.click('.shot-row[data-shot-no="2-1"]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="2-1"]');
await page.waitForTimeout(400);
sel = await A.callTool('get_selected_shot', {});
s = sel.structured ?? {};
check('switching to 2-1 makes get_selected_shot return 2-1 (scene 2 值班室, no first frame)', !sel.isError && s.selected === true && s.shot?.id === shot21 && s.shot?.displayNo === '2-1' && s.scene?.no === 2 && s.scene?.title === '值班室' && s.shot?.firstFrame === null && /镜头 2-1/.test(sel.text), { shot: s.shot?.displayNo, scene: s.scene?.title, firstFrame: s.shot?.firstFrame });

// ---- 3. deselect → tool prompts to pick first, read_script still works -----------------------
await page.click('.shot-panel-close');
await page.waitForFunction(() => !document.querySelector('.shot-panel') && !document.querySelector('.shot-row.is-selected'));
await page.waitForTimeout(400);
sel = await A.callTool('get_selected_shot', {});
s = sel.structured ?? {};
const read = await A.callTool('read_script', { episodeIndex: 1 });
check('after deselecting, get_selected_shot says nothing is selected and tells the user to pick first', !sel.isError && s.selected === false && s.reason === 'no-selection' && /先.*点选/.test(sel.text) && /不要.*猜/.test(sel.text), { selected: s.selected, reason: s.reason, text: sel.text.slice(0, 140) });
check('read_script keeps working while get_selected_shot reports no selection (script ≠ selected shot)', !read.isError && read.text.includes('雨夜灯塔') && sel.structured?.selected === false, { scriptChars: read.text.length });

const fileAfterDeselect = await readFile(pathA, 'utf8');
check('selecting/switching/deselecting left project.json byte-identical', fileAfterDeselect === fileAfterEdit, { bytes: fileAfterDeselect.length });

// ---- 4. two views on different shots → ambiguous, then disambiguated by closing one ----------
const pageB = await ctx.newPage();
watch(pageB);
await pageB.goto(webUrl, { waitUntil: 'load' });
await pageB.waitForSelector('.shot-row[data-shot-no="2-1"]', { timeout: 20000 });
await pageB.waitForTimeout(500);
const viewA = await page.evaluate(() => sessionStorage.getItem('storydesk:view-id:v1'));
const viewB = await pageB.evaluate(() => sessionStorage.getItem('storydesk:view-id:v1'));
await page.click('.shot-row[data-shot-no="1-1"]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]');
await pageB.click('.shot-row[data-shot-no="2-1"]');
await pageB.waitForSelector('.shot-panel[data-shot-panel-no="2-1"]');
await page.waitForTimeout(450);
sel = await A.callTool('get_selected_shot', {});
s = sel.structured ?? {};
const candNos = (s.candidates ?? []).map((c) => c.displayNo).sort();
check('two views picking different shots return ambiguous with both candidates and ask the user', viewA && viewB && viewA !== viewB && s.selected === false && s.ambiguous === true && candNos.join(',') === '1-1,2-1' && /明确/.test(s.message ?? ''), { viewA, viewB, candidates: candNos });
await pageB.click('.shot-panel-close');
await pageB.waitForFunction(() => !document.querySelector('.shot-panel'));
await page.waitForTimeout(450);
sel = await A.callTool('get_selected_shot', {});
s = sel.structured ?? {};
check('closing one view resolves the ambiguity to the remaining view (1-1)', s.selected === true && s.shot?.displayNo === '1-1', { shot: s.shot?.displayNo, view: s.selection?.viewId });
await pageB.close();

// ---- 5. deleting the picked shot invalidates the selection -----------------------------------
const del = await A.callTool('edit_storyboard', { ops: [{ op: 'remove_shot', id: shot11 }] });
sel = await A.callTool('get_selected_shot', {});
s = sel.structured ?? {};
check('deleting the picked shot invalidates it immediately (target-missing, ask to pick again)', !del.isError && sel.structured?.selected === false && s.reason === 'target-missing' && /重新点选/.test(s.message ?? ''), { reason: s.reason, text: sel.text.slice(0, 120) });
let panelGone = false;
try {
  await page.waitForFunction(() => !document.querySelector('.shot-panel') && !document.querySelector('.shot-row.is-selected'), null, { timeout: 8000 });
  panelGone = true;
} catch {
  panelGone = false;
}
check('the panel also drops the deleted shot and closes on its own', panelGone, { panelGone });

// ---- 6. select 2-1 again, then a second server process (another ZCode task) never sees it ----
await page.click('.shot-row[data-shot-no="2-1"]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="2-1"]');
await page.waitForTimeout(400);
sel = await A.callTool('get_selected_shot', {});
check('A is selected on 2-1 again before the second task starts', sel.structured?.selected === true && sel.structured?.shot?.displayNo === '2-1', { shot: sel.structured?.shot?.displayNo });

const B = startServer(baseB, 'B');
const readyB = await B.ready;
const loadedB = await B.rpc('sample.load', { name: 'sel-b' });
const snapA = (await A.callTool('get_selected_shot', {})).structured ?? {};
const snapB = (await B.callTool('get_selected_shot', {})).structured ?? {};
check('two independent server processes (two ZCode tasks) on different projects do not share selections', readyB.webUrl && snapA.selected === true && snapA.shot?.displayNo === '2-1' && snapB.selected === false && snapB.reason === 'no-selection' && snapA.project?.id !== loadedB.project.id && snapB.project?.id === loadedB.project.id, { aSelected: snapA.shot?.displayNo, bSelected: snapB.selected, aProjectKey: snapA.project?.key, bProjectKey: snapB.project?.key });

// ---- 7. switching project clears the pick and switching back does not restore it ---------------
await page.close();
await A.rpc('projects.create', { name: 'sel-other', title: '另一份工程' });
let afterSwitch = (await A.callTool('get_selected_shot', {})).structured ?? {};
check('switching to another project clears the selection', afterSwitch.selected === false && afterSwitch.reason === 'no-selection' && afterSwitch.project?.title === '另一份工程', { project: afterSwitch.project?.title, reason: afterSwitch.reason });
await A.rpc('projects.open', { path: pathA });
let back = (await A.callTool('get_selected_shot', {})).structured ?? {};
check('switching back does not resurrect the old selection', back.selected === false && back.reason === 'no-selection' && back.project?.id === projectA.id, { project: back.project?.title, reason: back.reason });

check('console is clean in both panel pages', errors.length === 0, { errors });

await browser.close();
browser = null;
for (const child of children) child.kill();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
