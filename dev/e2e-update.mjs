// 下载 / 更新 Tela Studio end-to-end check (browser preview in ?mock=1).
// Proves: incompatible state recommends 查看更新计划 + update card; update preview shows source,
// current→target version, preserved/replaced files, downloads and steps; 返回 changes nothing;
// simulated failure stays in the dialog and can be retried; confirm updates and re-probes to
// installed-not-running; an up-to-date folder blocks confirm; no kill/stop wording anywhere.
// Usage: NODE_PATH="D:\Tela\Tela_dev\node_modules" node dev/e2e-update.mjs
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

const openEnv = async () => {
  await page.goto('about:blank');
  await page.goto(`http://127.0.0.1:${port}/?mock=1&env=incompatible`, { waitUntil: 'load' });
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.click('[data-open-env]');
  await page.waitForSelector('.view-env [data-env-state="incompatible"]', { timeout: 8000 });
  await page.waitForTimeout(150);
};

const envSnapshot = () =>
  page.evaluate(() => {
    const rootEl = document.querySelector('.view-env');
    const next = rootEl?.querySelector('[data-env-next]');
    return {
      state: rootEl?.querySelector('[data-env-state]')?.getAttribute('data-env-state') ?? null,
      nextTitle: next?.querySelector('[data-env-next-title]')?.textContent?.trim() ?? '',
      nextAction: next?.querySelector('[data-env-next-action]')?.textContent?.trim() ?? '',
      updateCard: !!rootEl?.querySelector('[data-env-update]'),
      targets: [...(rootEl?.querySelectorAll('.env-target') ?? [])].map((el) => el.textContent?.trim() ?? ''),
      buttons: [...(rootEl?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? ''),
      text: rootEl?.textContent ?? '',
    };
  });

const dialogSnapshot = () =>
  page.evaluate(() => {
    const dlg = document.querySelector('[data-update-dialog]');
    if (!dlg) return null;
    const q = (sel) => dlg.querySelector(sel)?.textContent?.trim() ?? '';
    const confirmBtn = dlg.querySelector('[data-update-confirm]');
    return {
      source: q('[data-update-source]'),
      version: q('[data-update-version]'),
      targetValue: dlg.querySelector('[data-update-target]')?.value ?? '',
      status: q('[data-update-target-status]'),
      statusType: dlg.querySelector('[data-update-target-status]')?.getAttribute('data-update-status') ?? '',
      preserve: q('[data-update-preserve]'),
      replace: q('[data-update-replace]'),
      downloads: q('[data-update-downloads]'),
      steps: q('[data-update-steps]'),
      block: q('[data-update-block]'),
      error: q('[data-update-error]'),
      confirmDisabled: confirmBtn ? confirmBtn.hasAttribute('disabled') : null,
      confirmText: confirmBtn?.textContent?.trim() ?? '',
      text: dlg.textContent ?? '',
    };
  });

const mirror = () => page.evaluate(() => globalThis.__storydeskMockUpdate ?? null);
const clickMock = async (state) => {
  await page.click(`[data-env-mock="${state}"]`);
  await page.waitForSelector(`.view-env [data-env-state="${state}"]`, { timeout: 8000 });
  await page.waitForTimeout(150);
};

// 1. incompatible state: recommends update plan + shows update card
await openEnv();
const env0 = await envSnapshot();
check(
  '不兼容状态: recommends 查看更新计划 and shows the update card',
  env0.state === 'incompatible' &&
    /下载并更新 Tela Studio/.test(env0.nextTitle) &&
    /0\.5\.x/.test(env0.nextTitle) &&
    env0.nextAction === '查看更新计划' &&
    env0.updateCard &&
    env0.buttons.some((b) => /核对更新/.test(b)),
  { nextTitle: env0.nextTitle, nextAction: env0.nextAction, updateCard: env0.updateCard },
);

// 2. open update preview: fields shown, nothing changed before confirm
await page.click('[data-env-next-action]');
await page.waitForSelector('[data-update-dialog] [data-update-target]', { timeout: 8000 });
await page.waitForTimeout(250);
const plan0 = await dialogSnapshot();
check(
  '更新前核对: shows source/repo main, current→target version, preserved & replaced lists, downloads, steps',
  !!plan0 &&
    /panxxpan\/Tela-H3-Studio/.test(plan0.source) &&
    /main 分支/.test(plan0.source) &&
    /当前 v0\.4\.9/.test(plan0.version) &&
    /目标 v0\.5\.7/.test(plan0.version) &&
    /models\//.test(plan0.preserve) &&
    /studio_config\.json/.test(plan0.preserve) &&
    /studio\/\.venv\//.test(plan0.preserve) &&
    /studio\//.test(plan0.replace) &&
    /Tela-H3-Studio-v0\.5\.7\.zip/.test(plan0.downloads) &&
    /手动关闭/.test(plan0.steps) &&
    /重新启动/.test(plan0.steps) &&
    plan0.targetValue === 'D:\\Apps\\TelaStudio' &&
    plan0.statusType === 'updatable' &&
    plan0.confirmDisabled === false &&
    plan0.confirmText === '模拟下载并更新',
  { status: plan0?.statusType, target: plan0?.targetValue, confirm: plan0?.confirmText, confirmDisabled: plan0?.confirmDisabled },
);
await shot('round-09-update-preview-1600.png');

// 3. 返回 changes nothing
await page.click('[data-update-cancel]');
await page.waitForSelector('[data-update-dialog]', { state: 'detached', timeout: 5000 });
const m0 = await mirror();
const envAfterCancel = await envSnapshot();
check(
  '更新预览返回: closes without any update call or state change',
  m0?.calls === 0 && envAfterCancel.state === 'incompatible' && envAfterCancel.updateCard,
  { calls: m0?.calls, state: envAfterCancel.state },
);

// 4. simulated failure stays in the dialog and can be retried
await page.click('[data-env-update-open]');
await page.waitForSelector('[data-update-dialog] [data-update-target]', { timeout: 8000 });
await page.waitForTimeout(200);
await page.click('[data-update-sim-fail]');
await page.click('[data-update-confirm]');
await page.waitForSelector('[data-update-dialog] [data-update-error]', { timeout: 8000 });
const failed = await dialogSnapshot();
const mFail = await mirror();
check(
  '更新失败: error shown in the dialog, still updatable, nothing recorded, can retry',
  !!failed &&
    /没有更新成功/.test(failed.error) &&
    /已恢复更新前的文件/.test(failed.error) &&
    failed.confirmDisabled === false &&
    mFail?.calls === 1 &&
    mFail?.failedCalls === 1,
  { error: failed?.error, mirror: mFail },
);
await shot('round-09-update-failed-1600.png');

// 5. retry succeeds → installed-not-running, install dir kept, update mirror recorded
await page.click('[data-update-confirm]');
await page.waitForSelector('[data-update-dialog]', { state: 'detached', timeout: 8000 });
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
const envAfter = await envSnapshot();
const mOk = await mirror();
check(
  '更新成功: re-probes to installed-not-running with the install dir, manual start guidance shown',
  envAfter.state === 'installed-not-running' &&
    /启动 Tela Studio/.test(envAfter.nextTitle) &&
    envAfter.targets.some((t) => t.includes('D:\\Apps\\TelaStudio')) &&
    mOk?.calls === 2 &&
    mOk?.failedCalls === 1 &&
    mOk?.lastTarget === 'D:\\Apps\\TelaStudio',
  { state: envAfter.state, nextTitle: envAfter.nextTitle, targets: envAfter.targets, mirror: mOk },
);
await shot('round-09-updated-1600.png');

// 6. reopening on the updated folder shows up-to-date and disables confirm
await page.click('[data-env-update-open]');
await page.waitForSelector('[data-update-dialog] [data-update-target]', { timeout: 8000 });
await page.waitForTimeout(250);
const upToDate = await dialogSnapshot();
check(
  '已是最新: opening update again says 不需要更新 and disables confirm',
  !!upToDate &&
    upToDate.statusType === 'up-to-date' &&
    /不需要更新/.test(upToDate.block) &&
    upToDate.confirmDisabled === true,
  { status: upToDate?.statusType, block: upToDate?.block, confirmDisabled: upToDate?.confirmDisabled },
);
await page.click('[data-update-cancel]');
await page.waitForSelector('[data-update-dialog]', { state: 'detached', timeout: 5000 });

// 7. no stop/kill wording in the update dialog; narrow layout has no horizontal scroll
await clickMock('incompatible');
await page.click('[data-env-next-action]');
await page.waitForSelector('[data-update-dialog] [data-update-target]', { timeout: 8000 });
await page.waitForTimeout(200);
const narrowText = (await dialogSnapshot())?.text ?? '';
check(
  '文案: no kill/stop-process wording, says it will not end/restart Studio',
  /不会启动、结束或重启任何 Studio 进程/.test(narrowText) && !/结束进程|停止进程|taskkill/i.test(narrowText),
  { hasNoKillText: true },
);
await page.setViewportSize({ width: 420, height: 900 });
await page.waitForTimeout(200);
const overflow = await page.evaluate(() => {
  const dlg = document.querySelector('[data-update-dialog]');
  return {
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    dialog: dlg ? dlg.scrollWidth - dlg.clientWidth : 0,
  };
});
check('窄屏 420: update dialog fits without horizontal scrolling', overflow.doc <= 1 && overflow.dialog <= 1, overflow);
await shot('round-09-update-420.png');
await page.setViewportSize({ width: 1600, height: 1100 });

const failedSteps = report.filter((r) => !r.ok).map((r) => r.step);
console.log(JSON.stringify({ done: true, passed: report.length - failedSteps.length, failed: failedSteps }));
await browser.close();
server.close();
process.exit(failedSteps.length || errors.length ? 1 : 0);
