// Round 08 end-to-end check: 确认变化再下载，断开可恢复 (browser preview ?mock=1).
// Proves: the change list is split into 写入路径和偏好 / 新增文件 / 已有复用 / 将运行的依赖安装;
// changing the download source refreshes the list without downloading; cancel/Esc leave everything
// untouched; confirm hands the missing files to the simulated Studio; progress shows the current
// file, overall count, downloaded amount and failure reason; leaving the page (writing the script
// meanwhile) keeps a TopBar download marker and the job card; after one simulated interruption the
// retry only sends the missing files; finishing rescans and the plan turns to all-installed with a
// 「验证并返回」 button that never downloads again; no global stop button anywhere; dark / narrow /
// keyboard; console clean.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-download.mjs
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
page.setDefaultTimeout(15000);

const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

const mirror = () => page.evaluate(() => structuredClone(globalThis.__storydeskMockModels ?? null));

const planState = () =>
  page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const rootEl = document.querySelector('[data-model-plan]');
    const btn = rootEl?.querySelector('[data-model-download-open]');
    const verify = rootEl?.querySelector('[data-model-verify-return]');
    return {
      installed: norm(rootEl?.querySelector('[data-model-installed]')?.textContent ?? ''),
      missing: norm(rootEl?.querySelector('[data-model-missing]')?.textContent ?? ''),
      net: Number(rootEl?.querySelector('[data-model-netgb]')?.getAttribute('data-net-exact') ?? NaN),
      sourceHint: norm(rootEl?.querySelector('[data-model-source-hint]')?.textContent ?? ''),
      downloadText: norm(btn?.textContent ?? ''),
      downloadDisabled: btn ? btn.disabled : null,
      blockText: norm(rootEl?.querySelector('[data-model-download-block]')?.textContent ?? ''),
      verifyText: norm(verify?.textContent ?? ''),
      jobCard: !!document.querySelector('[data-download-job]'),
    };
  });

const dialogState = () =>
  page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const d = document.querySelector('[data-download-dialog]');
    const q = (s) => norm(d?.querySelector(s)?.textContent ?? '');
    const buttons = [...(d?.querySelectorAll('button') ?? [])].map((b) => norm(b.textContent ?? ''));
    const confirm = d?.querySelector('[data-download-confirm]');
    return {
      open: !!d && !!document.querySelector('.modal-backdrop'),
      headline: q('[data-download-headline]'),
      blocked: q('[data-download-blocked]'),
      sourceOptions: [...(d?.querySelectorAll('[data-download-source-option]') ?? [])].map((b) => ({
        id: b.getAttribute('data-download-source-option') ?? '',
        on: b.getAttribute('aria-pressed') === 'true',
        disabled: b.disabled,
        text: norm(b.textContent ?? ''),
      })),
      writes: [...(d?.querySelectorAll('[data-download-write]') ?? [])].map((w) => ({
        id: w.getAttribute('data-download-write') ?? '',
        changed: w.getAttribute('data-changed') === '1',
        badge: norm(w.querySelector('.badge')?.textContent ?? ''),
        text: norm(w.textContent ?? ''),
      })),
      newCount: [...(d?.querySelectorAll('[data-download-new-item]') ?? [])].length,
      newIds: [...(d?.querySelectorAll('[data-download-new-item]') ?? [])].map((li) => li.getAttribute('data-download-new-item') ?? ''),
      newHead: q('[data-download-new] h4'),
      reusedIds: [...(d?.querySelectorAll('[data-download-reused-item]') ?? [])].map((li) => li.getAttribute('data-download-reused-item') ?? ''),
      reusedHead: q('[data-download-reused] h4'),
      deps: [...(d?.querySelectorAll('[data-download-dep]') ?? [])].map((dep) => ({
        id: dep.getAttribute('data-download-dep') ?? '',
        state: dep.getAttribute('data-dep-state') ?? '',
        badge: norm(dep.querySelector('.badge')?.textContent ?? ''),
        text: norm(dep.textContent ?? ''),
      })),
      space: q('[data-download-space]'),
      confirmText: norm(confirm?.textContent ?? ''),
      confirmDisabled: confirm ? confirm.disabled : null,
      hasSimFail: !!d?.querySelector('[data-download-sim-fail]'),
      hasSource: !!d?.querySelector('[data-download-source]'),
      hasWrites: !!d?.querySelector('[data-download-writes]'),
      hasDeps: !!d?.querySelector('[data-download-deps]'),
      buttons,
      stopButtons: buttons.filter((b) => /^(停止|终止|取消下载|停止下载|kill)/i.test(b)),
      text: norm(d?.textContent ?? ''),
      overflowX: d ? d.scrollWidth - d.clientWidth : -1,
    };
  });

const jobState = () =>
  page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const j = document.querySelector('[data-download-job]');
    if (!j) return { exists: false };
    const q = (s) => norm(j.querySelector(s)?.textContent ?? '');
    const buttons = [...j.querySelectorAll('button')].map((b) => norm(b.textContent ?? ''));
    return {
      exists: true,
      status: j.getAttribute('data-job-status') ?? '',
      badge: q('[data-download-job-status]'),
      current: q('[data-download-current]'),
      countText: q('[data-download-count]'),
      currentFile: q('[data-download-current-file]'),
      progressCount: q('[data-download-progress-count]'),
      downloadedGb: q('[data-download-downloaded-gb]'),
      elapsed: q('[data-download-elapsed]'),
      error: q('[data-download-error-text]'),
      unreachable: q('[data-download-unreachable]'),
      items: [...j.querySelectorAll('[data-download-job-item]')].map((li) => ({
        id: li.getAttribute('data-download-job-item') ?? '',
        state: li.getAttribute('data-item-state') ?? '',
        label: norm(li.querySelector('.badge')?.textContent ?? ''),
      })),
      retryText: norm(j.querySelector('[data-download-retry]')?.textContent ?? ''),
      hasRefresh: !!j.querySelector('[data-download-refresh]'),
      buttons,
      stopButtons: buttons.filter((b) => /^(停止|终止|取消下载|停止下载|kill)/i.test(b)),
      text: norm(j.textContent ?? ''),
    };
  });

const topChip = () =>
  page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const c = document.querySelector('[data-open-download]');
    return c ? { exists: true, text: norm(c.textContent ?? ''), title: c.getAttribute('title') ?? '', cls: c.className } : { exists: false };
  });

const openEnv = async () => {
  if (!(await page.locator('.view-env').count())) {
    await page.click('[data-open-env]');
  }
  await page.waitForSelector('.view-env [data-env-state="connected"]');
  await page.waitForSelector('[data-model-plan]');
  await page.waitForTimeout(220);
};

const openDialog = async () => {
  await page.click('[data-model-download-open]');
  await page.waitForSelector('[data-download-dialog] [data-download-headline]');
  await page.waitForTimeout(120);
};

const closeDialogIfOpen = async () => {
  if (await page.locator('[data-download-dialog]').count()) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-download-dialog]', { state: 'detached' });
  }
};

const scrollToJob = async () => {
  await page.evaluate(() => {
    const el = document.querySelector('[data-download-job]');
    const scroller = document.querySelector('.view-env');
    if (el && scroller) {
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 78;
      scroller.scrollTo({ top: Math.max(0, top) });
    }
  });
  await page.waitForTimeout(150);
};

const waitNoToast = async (timeout = 7000) => {
  await page.waitForFunction(() => !document.querySelector('.toast'), { timeout }).catch(() => {});
};

const waitJobStatus = (status, timeout = 15000) =>
  page.waitForFunction((s) => document.querySelector('[data-download-job]')?.getAttribute('data-job-status') === s, status, { timeout });

await page.goto(`http://127.0.0.1:${port}/?mock=1`, { waitUntil: 'load' });
await page.waitForTimeout(1000);
await openEnv();

// 1. plan card entry before any confirm
const p0 = await planState();
const m0 = await mirror();
check(
  '模型方案: 多出「核对变化并下载」入口，未确认前没有下载/预览/改设置',
  /核对变化并下载（6 项 · 32\.5 GB）/.test(p0.downloadText) &&
    p0.downloadDisabled === false &&
    /下载源：自动智能/.test(p0.sourceHint) &&
    p0.jobCard === false &&
    m0.downloadCalls === 0 &&
    m0.previewCalls === 0 &&
    m0.settingsWrites === 0 &&
    m0.jobStatus === null,
  { plan: p0, mirror: m0 },
);

// 2. confirm dialog: four sections, source picker, no stop button
await openDialog();
const d1 = await dialogState();
await page.screenshot({ path: join(shotsDir, 'round-08-download-confirm-1600.png'), fullPage: true });
check(
  '确认弹窗: 分开列出 写入路径和偏好 / 新增文件 / 已有复用 / 将运行的依赖安装',
  d1.open &&
    /将新增 6 个文件（32\.5 GB），复用 0 个已安装文件/.test(d1.headline) &&
    d1.hasSource &&
    d1.hasWrites &&
    d1.hasDeps &&
    d1.writes.length === 4 &&
    d1.writes[0].id === 'source' &&
    d1.writes[0].changed === false &&
    d1.writes[0].badge === '保持不改' &&
    d1.writes[1].id === 'models-dir' &&
    d1.writes[1].changed === true &&
    /主目录|D:\\Tela\\models/.test(d1.writes[1].text) &&
    d1.writes[3].id === 'project' &&
    /project\.json/.test(d1.writes[3].text) &&
    d1.newCount === 6 &&
    /新增文件（6 个 · 32\.5 GB）/.test(d1.newHead) &&
    d1.reusedIds.length === 0 &&
    /已有复用（0 个/.test(d1.reusedHead) &&
    d1.deps.length === 3 &&
    d1.deps[0].state === 'ready' &&
    d1.deps[1].state === 'ready' &&
    d1.deps[2].state === 'check' &&
    d1.sourceOptions.length === 4 &&
    d1.sourceOptions.find((o) => o.id === 'auto')?.on === true &&
    /确认并交给 Studio 下载（6 项 · 32\.5 GB）/.test(d1.confirmText) &&
    d1.confirmDisabled === false,
  {
    headline: d1.headline,
    writes: d1.writes.map((w) => [w.id, w.changed, w.badge]),
    newHead: d1.newHead,
    reusedHead: d1.reusedHead,
    deps: d1.deps.map((x) => [x.id, x.state]),
    confirm: d1.confirmText,
  },
);
check(
  '确认弹窗: 没有全局停止/终止按钮，提示要停止去 Studio 界面',
  d1.stopButtons.length === 0 && /不提供全局停止按钮/.test(d1.text) && /到 Studio 界面操作/.test(d1.text),
  { buttons: d1.buttons, stopButtons: d1.stopButtons },
);
const m1 = await mirror();
check(
  '只打开确认弹窗: 只做了只读核对，没有下载或改设置',
  m1.previewCalls >= 1 && m1.downloadCalls === 0 && m1.settingsWrites === 0 && m1.jobStatus === null,
  { previewCalls: m1.previewCalls, downloadCalls: m1.downloadCalls, settingsWrites: m1.settingsWrites },
);

// 3. choosing another source refreshes the change list only
await page.click('[data-download-source-option="hf_mirror"]');
await page.waitForFunction(() => document.querySelector('[data-download-write="source"]')?.getAttribute('data-changed') === '1');
const d2 = await dialogState();
const m2 = await mirror();
check(
  '选择下载源: 写入偏好变成「将写入」，清单刷新但仍不下载不改设置',
  d2.sourceOptions.find((o) => o.id === 'hf_mirror')?.on === true &&
    d2.writes[0].changed === true &&
    d2.writes[0].badge === '将写入' &&
    /HF-Mirror 国内镜像/.test(d2.writes[0].text) &&
    /自动智能/.test(d2.writes[0].text) &&
    d2.confirmDisabled === false &&
    m2.previewCalls > m1.previewCalls &&
    m2.downloadCalls === 0 &&
    m2.settingsWrites === 0,
  { sourceWrite: d2.writes[0], previewCalls: m2.previewCalls, downloadCalls: m2.downloadCalls, settingsWrites: m2.settingsWrites },
);
await page.click('[data-download-source-option="auto"]');
await page.waitForFunction(() => document.querySelector('[data-download-write="source"]')?.getAttribute('data-changed') === '0');

// 4. cancel / Esc change nothing
await page.click('[data-download-cancel]');
await page.waitForSelector('[data-download-dialog]', { state: 'detached' });
const afterCancel = await mirror();
const pCancel = await planState();
check(
  '取消确认: 弹窗关闭，没有下载、没有改设置、没有任务记录，页面保持原样',
  afterCancel.downloadCalls === 0 &&
    afterCancel.settingsWrites === 0 &&
    afterCancel.jobStatus === null &&
    pCancel.jobCard === false &&
    /核对变化并下载（6 项/.test(pCancel.downloadText),
  { afterCancel, downloadText: pCancel.downloadText },
);
await openDialog();
await page.keyboard.press('Escape');
await page.waitForSelector('[data-download-dialog]', { state: 'detached' });
const afterEsc = await mirror();
check('Esc 关闭确认弹窗: 同样没有下载或改设置', afterEsc.downloadCalls === 0 && afterEsc.settingsWrites === 0 && afterEsc.jobStatus === null, afterEsc);

// 5. simulate one interruption, then leave the page and come back
await openDialog();
await page.check('[data-download-sim-fail]');
await page.click('[data-download-confirm]');
await page.waitForSelector('[data-download-dialog]', { state: 'detached' });
await page.waitForSelector('[data-download-job]');
await waitJobStatus('partial', 12000).catch(async () => {
  await waitJobStatus('failed', 2000);
});
const failJob = await jobState();
const mFail = await mirror();
await scrollToJob();
await page.screenshot({ path: join(shotsDir, 'round-08-download-failed-1600.png'), fullPage: true });
check(
  '模拟一项中断: 任务卡显示整体数量、当前文件、已下载量、失败原因与缺项数',
  (failJob.status === 'partial' || failJob.status === 'failed') &&
    failJob.items.filter((i) => i.state === 'installed').length === 1 &&
    failJob.items.some((i) => i.state === 'failed') &&
    failJob.items.filter((i) => i.state === 'pending').length === 4 &&
    /模拟一项中断/.test(failJob.error) &&
    /还缺 5 项/.test(failJob.error) &&
    /已下好 1 \/ 6 项/.test(failJob.progressCount) &&
    /项$/.test(failJob.countText) &&
    /只重试缺失项（5 项）/.test(failJob.retryText) &&
    failJob.hasRefresh &&
    failJob.stopButtons.length === 0 &&
    /不提供全局停止按钮/.test(failJob.text) &&
    mFail.downloadCalls === 1 &&
    mFail.settingsWrites === 0 &&
    mFail.lastDownloadRequest.modelIds.length === 6 &&
    mFail.lastDownloadRequest.source === 'auto',
  {
    status: failJob.status,
    error: failJob.error,
    progress: failJob.progressCount,
    current: failJob.current,
    downloaded: failJob.downloadedGb,
    elapsed: failJob.elapsed,
    items: failJob.items.map((i) => [i.id, i.state, i.label]),
    retry: failJob.retryText,
    lastRequest: mFail.lastDownloadRequest,
  },
);
// screenshot while failed panel is in view
await page.locator('[data-download-job]').screenshot({ path: join(shotsDir, 'round-08-download-failed-card-1600.png') });

// leave the env page: top bar marker stays, can return to the failed job
const chipFail = await topChip();
await page.click('[data-env-back]');
await page.waitForSelector('.view-env', { state: 'detached' });
await page.waitForTimeout(300);
const chipCanvas = await topChip();
const onCanvas = await page.locator('.canvas').count();
await page.click('[data-open-download]');
await page.waitForSelector('.view-env [data-download-job]');
await page.waitForTimeout(350);
const jobAgain = await jobState();
check(
  '离开页面后仍可查看: 顶栏出现下载未完成标记，点一下回到环境页，失败原因与重试入口还在',
  chipFail.exists &&
    /下载缺 5 项/.test(chipFail.text) &&
    /还缺 5 项|模型下载未完成/.test(chipFail.title) &&
    chipCanvas.exists &&
    /下载缺 5 项/.test(chipCanvas.text) &&
    onCanvas === 1 &&
    jobAgain.exists &&
    /模拟一项中断/.test(jobAgain.error) &&
    /只重试缺失项（5 项）/.test(jobAgain.retryText),
  { chipFail, chipCanvas, onCanvas, error: jobAgain.error, retry: jobAgain.retryText },
);

// 6. retry only the missing files; keep writing the script while it runs
await page.click('[data-download-retry]');
await page.waitForSelector('[data-download-dialog] [data-download-headline]');
await page.waitForTimeout(120);
const d3 = await dialogState();
const mBeforeRetry = await mirror();
check(
  '只重试缺失项: 新清单只列 5 个缺项，已下好的算已有复用，不重复下载',
  d3.newCount === 5 &&
    d3.reusedIds.length === 1 &&
    d3.newIds.includes(failJob.items[0].id) === false &&
    d3.reusedIds.includes(failJob.items[0].id) === true &&
    /新增文件（5 个/.test(d3.newHead) &&
    /已有复用（1 个 · 不重新下载）/.test(d3.reusedHead) &&
    /确认并交给 Studio 下载（5 项/.test(d3.confirmText) &&
    mBeforeRetry.downloadCalls === 1,
  { newHead: d3.newHead, reusedHead: d3.reusedHead, newIds: d3.newIds, reusedIds: d3.reusedIds, confirm: d3.confirmText },
);
await page.click('[data-download-confirm]');
await page.waitForSelector('[data-download-dialog]', { state: 'detached' });
await page.waitForSelector('[data-download-job][data-job-status="running"]');
const runningJob = await jobState();
const mRunning = await mirror();
check(
  '确认后交给 Studio: 任务在跑、顶栏出现下载进度标记，不重复下载第一项',
  runningJob.items.length === 5 &&
    mRunning.downloadCalls === 2 &&
    mRunning.lastDownloadRequest.modelIds.length === 5 &&
    mRunning.lastDownloadRequest.modelIds.includes(failJob.items[0].id) === false &&
    /模型下载 \d\/5/.test((await topChip()).text ?? '模型下载 0/5'),
  { runningItems: runningJob.items.length, lastRequest: mRunning.lastDownloadRequest, chip: await topChip() },
);

// leave to write the script while the download keeps running
await page.click('[data-env-back]');
await page.waitForSelector('.view-env', { state: 'detached' });
await page.click('button.dock-btn:has-text("剧本")');
await page.waitForSelector('textarea.block-text');
const scriptBox = page.locator('textarea.block-text').first();
const beforeText = await scriptBox.inputValue();
await scriptBox.click();
await scriptBox.press('End');
await scriptBox.type('（下载时继续写的字）');
await page.click('.brand');
await page.waitForTimeout(300);
const afterText = await scriptBox.inputValue();
const chipDuring = await topChip();
check(
  '全程能继续写剧本: 下载进行中切到剧本页可以直接改字，顶栏下载标记仍在',
  afterText === `${beforeText}（下载时继续写的字）` &&
    afterText.length > beforeText.length &&
    chipDuring.exists &&
    /模型下载 \d\/5/.test(chipDuring.text),
  { changed: afterText !== beforeText, chip: chipDuring, title: await page.title() },
);

// click the top bar marker to return to the job and wait for it to finish
await page.click('[data-open-download]');
await page.waitForSelector('.view-env [data-download-job]');
await waitJobStatus('done', 15000);
await page.waitForFunction(
  () => {
    const rootEl = document.querySelector('[data-model-plan]');
    const btn = rootEl?.querySelector('[data-model-verify-return]');
    const installed = rootEl?.querySelector('[data-model-installed]')?.textContent ?? '';
    return !!btn && /6 项/.test(installed);
  },
  { timeout: 8000 },
);
await page.waitForTimeout(300);
const doneJob = await jobState();
const donePlan = await planState();
const mDone = await mirror();
const chipDone = await topChip();
await scrollToJob();
await page.screenshot({ path: join(shotsDir, 'round-08-download-done-1600.png'), fullPage: true });
check(
  '下载结束自动重扫: 缺项补齐、按钮变为“验证并返回”，顶栏标记消失',
  doneJob.status === 'done' &&
    doneJob.items.length === 5 &&
    doneJob.items.every((i) => i.state === 'installed') &&
    !doneJob.error &&
    !/只重试缺失项/.test(doneJob.retryText) &&
    /6 项/.test(donePlan.installed) &&
    /0 项/.test(donePlan.missing) &&
    donePlan.net === 0 &&
    /验证并返回/.test(donePlan.verifyText) &&
    /已全部就绪|都已就绪/.test(doneJob.text) &&
    chipDone.exists === false &&
    mDone.downloadCalls === 2 &&
    mDone.settingsWrites === 0,
  {
    status: doneJob.status,
    count: doneJob.progressCount,
    plan: { installed: donePlan.installed, missing: donePlan.missing, net: donePlan.net, verify: donePlan.verifyText },
    chipDone,
    downloadCalls: mDone.downloadCalls,
  },
);

// 7. 验证并返回 — no duplicate download, goes back
const mBeforeVerify = await mirror();
await page.click('[data-model-verify-return]');
await page.waitForSelector('.view-env', { state: 'detached' });
await page.waitForTimeout(250);
const mAfterVerify = await mirror();
const backView = await page.evaluate(() => ({ canvas: !!document.querySelector('.canvas'), script: !!document.querySelector('textarea.block-text') }));
const backOnCanvas = backView.canvas || backView.script;
if (!backView.canvas) {
  await page.click('button.dock-btn:has-text("画布")');
  await page.waitForSelector('.canvas');
}
const pAfterVerify = await planState();
check(
  '已经装齐: 点“验证并返回”重新检测并回到原处，没有重复下载',
  backOnCanvas &&
    mAfterVerify.downloadCalls === mBeforeVerify.downloadCalls &&
    mAfterVerify.settingsWrites === 0 &&
    pAfterVerify.jobCard === false,
  { backView, before: mBeforeVerify.downloadCalls, after: mAfterVerify.downloadCalls },
);

// 8. installed preset: button is directly 验证并返回, never a download
await openEnv();
await page.click('[data-model-mock-preset="video"]');
await page.waitForFunction(() => /6 项/.test(document.querySelector('[data-model-installed]')?.textContent ?? ''), { timeout: 6000 });
await page.waitForTimeout(200);
const readyPlan = await planState();
const mReady = await mirror();
check(
  '已有首帧视频全套: 页面直接给“验证并返回”，没有下载入口，也没有重复下载',
  /验证并返回/.test(readyPlan.verifyText) &&
    readyPlan.downloadText === '' &&
    readyPlan.downloadDisabled === null &&
    readyPlan.jobCard === false &&
    mReady.downloadCalls === 0 &&
    mReady.settingsWrites === 0,
  { plan: readyPlan, mirror: { downloadCalls: mReady.downloadCalls, settingsWrites: mReady.settingsWrites } },
);
await page.click('[data-model-verify-return]');
await page.waitForSelector('.view-env', { state: 'detached' });
await page.waitForTimeout(200);
const mReadyAfter = await mirror();
check('已有首帧视频全套: 验证并返回后回到画布，仍然没有下载', mReadyAfter.downloadCalls === 0 && mReadyAfter.settingsWrites === 0, mReadyAfter);

// 9. blocked (space short): download entry disabled with the gap stated
await openEnv();
await page.click('[data-model-mock-preset="fresh"]');
await page.waitForFunction(() => /0 项/.test(document.querySelector('[data-model-installed]')?.textContent ?? ''), { timeout: 6000 });
await page.click('[data-model-prec="int8"]');
await page.waitForFunction(() => document.querySelector('[data-model-space]')?.getAttribute('data-model-space') === 'short', { timeout: 5000 });
await page.waitForTimeout(200);
const blockedPlan = await planState();
const modalBeforeBlocked = await page.locator('[data-download-dialog]').count();
check(
  '空间不够: 下载入口禁用并写明还差多少，不会打开确认弹窗',
  blockedPlan.downloadDisabled === true &&
    /空间不够/.test(blockedPlan.blockText) &&
    /6\.1 GB/.test(blockedPlan.blockText) &&
    modalBeforeBlocked === 0,
  { disabled: blockedPlan.downloadDisabled, block: blockedPlan.blockText },
);
await page.click('[data-model-prec-follow]');
await page.waitForFunction(() => Number(document.querySelector('[data-model-netgb]')?.getAttribute('data-net-exact')) === 32.48, { timeout: 5000 });

// 10. dark mode dialog + narrow 420 without horizontal overflow
await waitNoToast();
await page.emulateMedia({ colorScheme: 'dark' });
await openDialog();
const darkDialog = await dialogState();
const darkBg = await page.evaluate(() => {
  const d = document.querySelector('.modal');
  return d ? getComputedStyle(d).backgroundColor : '';
});
await page.screenshot({ path: join(shotsDir, 'round-08-download-confirm-dark-1600.png'), fullPage: true });
check(
  '暗色确认弹窗: 可读、无横向溢出',
  darkDialog.open && /^rgb/.test(darkBg) && darkDialog.overflowX <= 1,
  { bg: darkBg, overflowX: darkDialog.overflowX },
);
await closeDialogIfOpen();
await page.emulateMedia({ colorScheme: 'light' });

await page.setViewportSize({ width: 420, height: 1500 });
await waitNoToast();
await page.waitForTimeout(350);
const narrowPage = await page.evaluate(() => {
  const root = document.querySelector('.view-env');
  const pageEl = root?.querySelector('.page-env');
  return {
    bodyOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    pageOverflow: pageEl ? pageEl.scrollWidth - pageEl.clientWidth : -1,
    actionOverflow: (() => {
      const a = document.querySelector('[data-model-action]');
      return a ? a.scrollWidth - a.clientWidth : -1;
    })(),
  };
});
await openDialog();
const narrowDialog = await dialogState();
const narrowModal = await page.evaluate(() => {
  const m = document.querySelector('.modal');
  const b = document.querySelector('.modal-body');
  return { modal: m ? m.scrollWidth - m.clientWidth : -1, body: b ? b.scrollWidth - b.clientWidth : -1 };
});
await page.screenshot({ path: join(shotsDir, 'round-08-download-420.png'), fullPage: true });
check(
  '窄屏 420: 页面、确认弹窗、按钮行都没有横向滚动',
  narrowPage.bodyOverflow <= 1 &&
    narrowPage.pageOverflow <= 1 &&
    narrowPage.actionOverflow <= 1 &&
    narrowDialog.overflowX <= 1 &&
    narrowModal.modal <= 1 &&
    narrowModal.body <= 1,
  { narrowPage, narrowDialog: narrowDialog.overflowX, narrowModal },
);
await closeDialogIfOpen();
await page.setViewportSize({ width: 1600, height: 1100 });
await page.waitForTimeout(250);

// 11. no global stop button anywhere + mirror sanity
const allButtons = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim()));
const stopButtons = allButtons.filter((b) => /^(停止|终止|取消下载|停止下载|kill)/i.test(b));
const mFinal = await mirror();
check(
  '全页没有全局停止/终止按钮，mock 没有收到任何取消调用',
  stopButtons.length === 0 && mFinal.cancelCalls === 0,
  { stopButtons, cancelCalls: mFinal.cancelCalls },
);

check('控制台干净', errors.length === 0, { errors });

const failed = report.filter((r) => !r.ok);
console.log(`\n${report.length - failed.length}/${report.length} checks passed${failed.length ? ` — FAILED: ${failed.map((f) => f.step).join(' | ')}` : ''}`);
await browser.close();
await new Promise((r) => server.close(r));
process.exit(failed.length ? 1 : 0);
