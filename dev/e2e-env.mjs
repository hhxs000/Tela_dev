// Round 05 end-to-end check: 环境与模型 page (only detects, gives one next step). Browser preview
// in ?mock=1 proves: top-bar entry, the three main simulated states (not installed / installed not
// running / environment complete) plus port conflict and incompatible; installed state never
// pushes reinstall; port conflict never offers to stop a process; only one highlighted next step;
// technical log is collapsed until expanded; 先写剧本 returns to the original shot with its first
// frame and pending proposal intact; clicking 生成 with a not-ready environment opens the same
// page, with a ready environment it never navigates or starts anything.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-env.mjs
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
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    localStorage.removeItem('storydesk:board-mode:v1');
    localStorage.removeItem('storydesk:canvas-prefs:v1');
  } catch {
    /* opaque origin */
  }
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(12000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });

const openMock = async (env = 'connected') => {
  await page.goto('about:blank');
  await page.goto(`http://127.0.0.1:${port}/?mock=1&env=${env}`, { waitUntil: 'load' });
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.waitForTimeout(600);
};

const envSnapshot = () =>
  page.evaluate(() => {
    const rootEl = document.querySelector('.view-env');
    const next = rootEl?.querySelector('[data-env-next]');
    const facts = {};
    for (const el of rootEl?.querySelectorAll('[data-env-fact]') ?? []) {
      facts[el.getAttribute('data-env-fact') ?? ''] = el.querySelector('.env-fact-value')?.textContent?.trim() ?? '';
    }
    const log = rootEl?.querySelector('[data-env-log]');
    return {
      exists: !!rootEl,
      state: rootEl?.querySelector('[data-env-state]')?.getAttribute('data-env-state') ?? null,
      label: rootEl?.querySelector('[data-env-state-label]')?.textContent?.trim() ?? '',
      summary: rootEl?.querySelector('[data-env-summary]')?.textContent?.trim() ?? '',
      nextCount: rootEl?.querySelectorAll('.env-next').length ?? 0,
      nextTitle: next?.querySelector('[data-env-next-title]')?.textContent?.trim() ?? '',
      nextDetail: next?.querySelector('p')?.textContent?.trim() ?? '',
      nextAction: next?.querySelector('[data-env-next-action]')?.textContent?.trim() ?? '',
      facts,
      targets: [...(rootEl?.querySelectorAll('.env-target') ?? [])].map((el) => el.textContent?.trim() ?? ''),
      logOpen: log ? log.hasAttribute('open') : null,
      logText: log?.querySelector('pre')?.textContent ?? '',
      buttons: [...(rootEl?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? ''),
      text: rootEl?.textContent ?? '',
      context: rootEl?.querySelector('[data-env-context]')?.textContent?.trim() ?? '',
      simStates: [...(rootEl?.querySelectorAll('[data-env-mock]') ?? [])].map((b) => b.getAttribute('data-env-mock')),
      overflowX: rootEl ? rootEl.querySelector('.page-env')?.scrollWidth - (rootEl.querySelector('.page-env')?.clientWidth ?? 0) : null,
    };
  });

const clickMock = async (state) => {
  await page.click(`[data-env-mock="${state}"]`);
  await page.waitForFunction((s) => document.querySelector('[data-env-state]')?.getAttribute('data-env-state') === s, state, { timeout: 8000 });
  await page.waitForTimeout(120);
};

await openMock('connected');

// 1. top-bar entry → the page opens on the simulated "environment complete" state
const topbar = await page.evaluate(() => {
  const b = document.querySelector('[data-open-env]');
  return { exists: !!b, text: b?.textContent?.trim() ?? '', before: location.search };
});
check('顶栏: 环境与模型 button exists', topbar.exists && topbar.text.includes('环境与模型'), topbar);
await page.click('[data-open-env]');
await page.waitForSelector('.view-env [data-env-state="connected"]', { timeout: 8000 });
const connected = await envSnapshot();
check(
  '环境齐全: Studio/引擎/显卡/显存/内存/驱动/CUDA/FFmpeg/模型目录/磁盘余量 all shown',
  connected.state === 'connected' &&
    connected.label === 'Studio 已连接' &&
    connected.facts.studio === 'v0.5.0' &&
    connected.facts.engine === 'tela 0.5.21' &&
    /RTX 4070/.test(connected.facts.gpu) &&
    /12 GB/.test(connected.facts.vram) &&
    connected.facts.ram === '32 GB' &&
    connected.facts.driver === '566.36' &&
    connected.facts.cuda === '12.8' &&
    /v7\.1/.test(connected.facts.ffmpeg) &&
    connected.facts.modelDir === 'D:\\Tela\\models' &&
    /48 GB/.test(connected.facts.disk),
  connected.facts,
);
check(
  '环境齐全: exactly one highlighted next step + 查看模型方案 + simulated tag + five preview states',
  connected.nextCount === 1 &&
    /环境齐全/.test(connected.summary) &&
    /查看模型方案/.test(connected.nextTitle) &&
    connected.nextAction === '查看模型方案' &&
    connected.simStates.join(',') === 'connected,installed-not-running,not-found,port-conflict,incompatible' &&
    /模拟状态/.test(connected.text),
  { nextCount: connected.nextCount, nextTitle: connected.nextTitle, nextAction: connected.nextAction, simStates: connected.simStates },
);
check('技术日志: collapsed by default', connected.logOpen === false, { logOpen: connected.logOpen });
await shot('round-05-env-connected-1600.png');
await page.click('[data-env-log] summary');
await page.waitForTimeout(150);
const expanded = await envSnapshot();
check(
  '技术日志: expands to show lines (with the requested URL, no keys)',
  expanded.logOpen === true && /GET http:\/\/127\.0\.0\.1:17860\/api\/status/.test(expanded.logText) && /模拟环境/.test(expanded.logText) && !/sk-/.test(expanded.logText),
  { logText: expanded.logText.slice(0, 260) },
);
await page.click('[data-env-log] summary');

// 2. installed but not running: no reinstall guidance, highlight is start + recheck
await clickMock('installed-not-running');
const installed = await envSnapshot();
check(
  '已装未启动: says installed/not running, never guides reinstall, next step is start Studio + recheck',
  installed.label === '已安装，未启动' &&
    /不需要重新安装/.test(installed.summary) &&
    /启动 Tela Studio/.test(installed.nextTitle) &&
    installed.nextAction === '重新检测' &&
    /不会引导重装/.test(installed.nextDetail) &&
    /D:\\Apps\\TelaStudio/.test(installed.targets.join(' ')) &&
    !installed.buttons.some((b) => /重装|重新安装|安装程序/.test(b)),
  { label: installed.label, summary: installed.summary, nextTitle: installed.nextTitle, buttons: installed.buttons },
);
await shot('round-05-env-installed-not-running-1600.png');

// 3. not installed: suggests writing the script first; 先写剧本 returns to the canvas
await clickMock('not-found');
const notFound = await envSnapshot();
check(
  '未安装: says not found, offers the install-plan preview + connect card, no reinstall action button',
  notFound.label === '还没找到 Tela Studio' &&
    /先核对安装计划/.test(notFound.summary) &&
    /安装 Tela Studio/.test(notFound.nextTitle) &&
    notFound.nextAction === '查看安装计划' &&
    !notFound.buttons.some((b) => /重装|重新安装/.test(b)) &&
    /连接现有 Studio/.test(notFound.text),
  { label: notFound.label, summary: notFound.summary, nextTitle: notFound.nextTitle, nextAction: notFound.nextAction, buttons: notFound.buttons },
);
await shot('round-05-env-not-found-1600.png');
await page.click('[data-env-back]');
await page.waitForSelector('.shot-row', { timeout: 8000 });
const backOnCanvas = await page.evaluate(() => ({ env: !!document.querySelector('.view-env'), canvas: !!document.querySelector('.canvas') }));
check('先写剧本: returns to the canvas without changing any project data', backOnCanvas.env === false && backOnCanvas.canvas === true, backOnCanvas);

// 4. port conflict: explains who answers, never offers to stop a process
await page.click('[data-open-env]');
await page.waitForSelector('.view-env [data-env-state="not-found"]', { timeout: 8000 });
await clickMock('port-conflict');
const conflict = await envSnapshot();
check(
  '端口异常: port-conflict wording, no process is stopped or offered to be stopped',
  conflict.label === '端口被其他程序占用' &&
    /没有改动或结束任何程序/.test(conflict.summary) &&
    /本页不会结束任何进程/.test(conflict.nextDetail) &&
    conflict.nextAction === '重新检测' &&
    !conflict.buttons.some((b) => /结束|停止|关闭程序|kill/i.test(b)) &&
    !/taskkill|kill/i.test(conflict.logText),
  { label: conflict.label, summary: conflict.summary, nextDetail: conflict.nextDetail, buttons: conflict.buttons },
);
await shot('round-05-env-port-conflict-1600.png');

// 5. incompatible version: shows the detected version and the checked range
await clickMock('incompatible');
const incompatible = await envSnapshot();
check(
  '版本不兼容: shows detected Studio version and the checked 0.5.x range',
  incompatible.label === 'Studio 版本不兼容' &&
    incompatible.facts.studio === 'v0.4.9' &&
    /0\.4\.9/.test(incompatible.summary) &&
    /0\.5\.x/.test(incompatible.nextTitle) &&
    incompatible.nextAction === '查看更新计划' &&
    incompatible.buttons.some((b) => /核对更新/.test(b)),
  { label: incompatible.label, summary: incompatible.summary, nextTitle: incompatible.nextTitle, studio: incompatible.facts.studio },
);
await shot('round-05-env-incompatible-1600.png');

// 6. closing the env page back to the original shot keeps first frame + proposal; 生成 when not ready opens the page
await clickMock('installed-not-running');
await page.click('[data-env-back]');
await page.waitForSelector('.shot-row', { timeout: 8000 });
await page.locator('.shot-row[data-shot-no="1-1"]').click();
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
await page.waitForTimeout(300);
await page.click('[data-mock-propose]');
await page.waitForSelector('.proposal-card[data-proposal-id]', { timeout: 8000 });
const beforeGen = await page.evaluate(() => {
  const panel = document.querySelector('.shot-panel');
  return {
    no: panel?.getAttribute('data-shot-panel-no'),
    frameSrc: panel?.querySelector('.shot-preview img')?.getAttribute('src') ?? '',
    proposalId: panel?.querySelector('.proposal-card[data-proposal-id]')?.getAttribute('data-proposal-id') ?? '',
    proposalText: panel?.querySelector('.proposal-card[data-proposal-id]')?.textContent ?? '',
    gen: panel?.querySelector('[data-shot-generate]')?.textContent?.trim() ?? '',
    pending: globalThis.__storydeskMockProposals?.pending ?? -1,
  };
});
check('生成前: shot 1-1 has a first frame and a pending proposal', beforeGen.no === '1-1' && beforeGen.frameSrc.startsWith('data:image/') && beforeGen.proposalId.startsWith('prop') && beforeGen.pending === 1 && /生成视频/.test(beforeGen.gen), {
  no: beforeGen.no,
  proposalId: beforeGen.proposalId,
  pending: beforeGen.pending,
  gen: beforeGen.gen,
});

await page.click('[data-shot-generate]');
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
const fromGen = await envSnapshot();
check('点生成未就绪: opens the same 环境与模型 page with the shot context note', /来自镜头 1-1 的生成请求/.test(fromGen.context) && /不会启动生成/.test(fromGen.context), { context: fromGen.context });
await shot('round-05-env-from-generate-1600.png');

await page.click('[data-env-back]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
await page.waitForTimeout(400);
const afterBack = await page.evaluate(() => {
  const panel = document.querySelector('.shot-panel');
  return {
    no: panel?.getAttribute('data-shot-panel-no'),
    frameSrc: panel?.querySelector('.shot-preview img')?.getAttribute('src') ?? '',
    proposalId: panel?.querySelector('.proposal-card[data-proposal-id]')?.getAttribute('data-proposal-id') ?? '',
    proposalText: panel?.querySelector('.proposal-card[data-proposal-id]')?.textContent ?? '',
    pending: globalThis.__storydeskMockProposals?.pending ?? -1,
    tasksStarted: 0,
  };
});
check(
  '关闭环境页回到原镜: same shot 1-1, first frame and proposal are still there',
  afterBack.no === '1-1' &&
    afterBack.frameSrc === beforeGen.frameSrc &&
    afterBack.frameSrc.startsWith('data:image/') &&
    afterBack.proposalId === beforeGen.proposalId &&
    afterBack.proposalText === beforeGen.proposalText &&
    afterBack.pending === 1,
  { no: afterBack.no, proposalId: afterBack.proposalId, pending: afterBack.pending, sameText: afterBack.proposalText === beforeGen.proposalText },
);

// 7. environment ready: 生成 does not navigate and starts no task
await page.click('[data-open-env]');
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
await clickMock('connected');
await page.click('[data-env-back]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
await page.waitForTimeout(300);
await page.click('[data-shot-generate]');
await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => (t.textContent ?? '').includes('环境已就绪')), null, { timeout: 8000 });
const readyClick = await page.evaluate(() => ({
  env: !!document.querySelector('.view-env'),
  panel: document.querySelector('.shot-panel')?.getAttribute('data-shot-panel-no') ?? null,
  proposalId: document.querySelector('.proposal-card[data-proposal-id]')?.getAttribute('data-proposal-id') ?? '',
  toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent ?? ''),
  pending: globalThis.__storydeskMockProposals?.pending ?? -1,
}));
check(
  '点生成环境已就绪: stays on the shot, says generation is not wired yet, no task started, proposal untouched',
  readyClick.env === false &&
    readyClick.panel === '1-1' &&
    readyClick.proposalId === beforeGen.proposalId &&
    readyClick.pending === 1 &&
    readyClick.toasts.some((t) => t.includes('真正的出片流程会在后续步骤接入')) &&
    readyClick.toasts.some((t) => t.includes('现在不会启动任务')),
  { env: readyClick.env, panel: readyClick.panel, toasts: readyClick.toasts, pending: readyClick.pending },
);

// 8. ready but no first frame: says to pick one first
await page.locator('.shot-row[data-shot-no="1-2"]').click();
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-2"]', { timeout: 8000 });
await page.waitForTimeout(250);
await page.click('[data-shot-generate]');
await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => (t.textContent ?? '').includes('还没有首帧')), null, { timeout: 8000 });
const noFrame = await page.evaluate(() => ({
  env: !!document.querySelector('.view-env'),
  panel: document.querySelector('.shot-panel')?.getAttribute('data-shot-panel-no') ?? null,
  toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent ?? ''),
}));
check('点生成环境已就绪但缺首帧: prompts for the first frame, stays on the shot', noFrame.env === false && noFrame.panel === '1-2' && noFrame.toasts.some((t) => t.includes('还没有首帧')), noFrame);

// 9. narrow width: the env page never scrolls sideways
await page.setViewportSize({ width: 420, height: 820 });
await page.waitForTimeout(250);
await page.click('[data-open-env]');
await page.waitForSelector('.view-env [data-env-state="connected"]', { timeout: 8000 });
await page.waitForTimeout(200);
const narrow = await envSnapshot();
check('窄屏 420: env page fits without horizontal scroll and still shows the next step', (narrow.overflowX ?? 1) <= 1 && narrow.nextCount === 1, { overflowX: narrow.overflowX });
await page.setViewportSize({ width: 1600, height: 1100 });

check('console is clean', errors.length === 0, { errors: errors.slice(0, 5) });

await browser.close();
server.close();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
