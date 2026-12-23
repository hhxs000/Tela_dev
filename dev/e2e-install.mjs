// Round 06 end-to-end check: 新机器能装，老机器能接. Browser preview in ?mock=1 proves:
// 安装前核对 shows upstream source/version/licence/target/space/deps/env/downloads; 返回 and Escape
// change nothing; an existing Studio folder is never overwritten (blocked + 连接这个目录并检测);
// a non-empty folder is blocked; a new isolated folder installs and re-probes to installed-not-running
// with start guidance; a simulated mid-way failure leaves nothing and can be retried; 连接现有 Studio
// validates loopback, saves the chosen address/folder and re-probes; a running Studio is never ended.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-install.mjs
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

const openEnv = async (env) => {
  await page.goto('about:blank');
  await page.goto(`http://127.0.0.1:${port}/?mock=1&env=${env}`, { waitUntil: 'load' });
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.click('[data-open-env]');
  await page.waitForSelector(`.view-env [data-env-state="${env}"]`, { timeout: 8000 });
  await page.waitForTimeout(150);
};

const envSnapshot = () =>
  page.evaluate(() => {
    const rootEl = document.querySelector('.view-env');
    const next = rootEl?.querySelector('[data-env-next]');
    return {
      state: rootEl?.querySelector('[data-env-state]')?.getAttribute('data-env-state') ?? null,
      summary: rootEl?.querySelector('[data-env-summary]')?.textContent?.trim() ?? '',
      nextCount: rootEl?.querySelectorAll('.env-next').length ?? 0,
      nextTitle: next?.querySelector('[data-env-next-title]')?.textContent?.trim() ?? '',
      nextDetail: next?.querySelector('p')?.textContent?.trim() ?? '',
      nextAction: next?.querySelector('[data-env-next-action]')?.textContent?.trim() ?? '',
      targets: [...(rootEl?.querySelectorAll('.env-target') ?? [])].map((el) => el.textContent?.trim() ?? ''),
      buttons: [...(rootEl?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? ''),
      text: rootEl?.textContent ?? '',
      connectUrl: rootEl?.querySelector('[data-env-connect-url]')?.value ?? null,
      connectDir: rootEl?.querySelector('[data-env-connect-dir]')?.value ?? null,
      connectError: rootEl?.querySelector('[data-env-connect-error]')?.textContent?.trim() ?? '',
      overflowX: rootEl ? (rootEl.querySelector('.page-env')?.scrollWidth ?? 0) - (rootEl.querySelector('.page-env')?.clientWidth ?? 0) : null,
    };
  });

const mirror = () => page.evaluate(() => JSON.parse(JSON.stringify(globalThis.__storydeskMockInstall ?? null)));

const dialogSnapshot = () =>
  page.evaluate(() => {
    const d = document.querySelector('[data-install-dialog]');
    const modal = d?.closest('.modal');
    return {
      exists: !!d,
      title: document.querySelector('.modal-head h2')?.textContent?.trim() ?? '',
      source: d?.querySelector('[data-install-source]')?.textContent?.trim() ?? '',
      version: d?.querySelector('[data-install-version]')?.textContent?.trim() ?? '',
      targetValue: d?.querySelector('[data-install-target]')?.value ?? '',
      status: d?.querySelector('[data-install-target-status]')?.getAttribute('data-install-status') ?? '',
      statusText: d?.querySelector('[data-install-target-status]')?.textContent?.trim() ?? '',
      block: d?.querySelector('[data-install-block]')?.textContent?.trim() ?? '',
      connectExisting: !!d?.querySelector('[data-install-connect-existing]'),
      space: d?.querySelector('[data-install-space]')?.textContent?.trim() ?? '',
      deps: d?.querySelector('[data-install-deps]')?.textContent?.trim() ?? '',
      envVars: d?.querySelector('[data-install-env]')?.textContent?.trim() ?? '',
      downloads: d?.querySelector('[data-install-downloads]')?.textContent?.trim() ?? '',
      steps: d?.querySelector('[data-install-steps]')?.textContent?.trim() ?? '',
      warnings: d?.querySelector('[data-install-warnings]')?.textContent?.trim() ?? '',
      confirmDisabled: d?.querySelector('[data-install-confirm]')?.disabled ?? null,
      confirmText: d?.querySelector('[data-install-confirm]')?.textContent?.trim() ?? '',
      hasSimFail: !!d?.querySelector('[data-install-sim-fail]'),
      simFailChecked: d?.querySelector('[data-install-sim-fail]')?.checked ?? null,
      error: d?.querySelector('[data-install-error]')?.textContent?.trim() ?? '',
      buttons: [...(d?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? ''),
      text: d?.textContent ?? '',
      overflowX: modal ? modal.scrollWidth - modal.clientWidth : null,
    };
  });

const openDialog = async () => {
  await page.click('[data-env-next-action]');
  await page.waitForSelector('[data-install-dialog] [data-install-source]', { timeout: 8000 });
  await page.waitForTimeout(120);
};

const setTarget = async (path, expectStatus) => {
  await page.fill('[data-install-target]', path);
  await page.click('[data-install-check]');
  await page.waitForFunction(
    ({ wantPath, wantStatus }) => {
      const input = document.querySelector('[data-install-target]');
      const status = document.querySelector('[data-install-target-status]');
      const busy = document.querySelector('[data-install-check]')?.textContent?.includes('核对中');
      return (
        !!input &&
        input.value.replace(/\//g, '\\').toLowerCase() === wantPath.replace(/\//g, '\\').toLowerCase() &&
        status?.getAttribute('data-install-status') === wantStatus &&
        !busy
      );
    },
    { wantPath: path, wantStatus: expectStatus },
    { timeout: 8000 },
  );
  await page.waitForTimeout(120);
};

// 1. 空环境 → 安装预览（先只读）
await openEnv('not-found');
const env0 = await envSnapshot();
check(
  '未安装: one highlighted next step is 查看安装计划, connect card is available as the alternative',
  env0.state === 'not-found' &&
    env0.nextCount === 1 &&
    env0.nextAction === '查看安装计划' &&
    /安装 Tela Studio/.test(env0.nextTitle) &&
    /连接现有 Studio/.test(env0.text) &&
    env0.connectUrl === 'http://127.0.0.1:17860' &&
    env0.connectDir === '',
  { nextAction: env0.nextAction, nextTitle: env0.nextTitle, connectUrl: env0.connectUrl },
);

await openDialog();
const preview = await dialogSnapshot();
check(
  '安装前核对: source/version/licence/target/space/deps/env/downloads/after-steps all shown',
  preview.title.includes('安装前核对') &&
    /panxxpan\s*\/\s*Tela-H3-Studio/.test(preview.source) &&
    /v0\.5\.7/.test(preview.source) &&
    /v0\.5\.7/.test(preview.version) &&
    /许可 1\.1/.test(preview.version) &&
    /非 MIT/.test(preview.version) &&
    /LICENSE/.test(preview.version) &&
    /TelaStudio-0\.5\.7/.test(preview.targetValue) &&
    preview.status === 'new' &&
    /1\.35 MB/.test(preview.space) &&
    /4\.48 MB/.test(preview.space) &&
    /Python 3\.9/.test(preview.deps) &&
    /模型权重/.test(preview.deps) &&
    /不写系统环境变量/.test(preview.envVars) &&
    /PYTHONPATH/.test(preview.envVars) &&
    /Tela-H3-Studio-v0\.5\.7\.zip/.test(preview.downloads) &&
    /SHA256SUMS\.txt/.test(preview.downloads) &&
    /启动Tela创作中台\.bat/.test(preview.steps) &&
    /重新检测/.test(preview.steps) &&
    /不会启动、结束或重启任何 Studio 进程/.test(preview.warnings) &&
    preview.confirmDisabled === false &&
    preview.confirmText === '模拟安装并检查' &&
    preview.hasSimFail === true &&
    /不会启动、结束或重启任何 Studio 进程/.test(preview.text) &&
    !preview.buttons.some((b) => /结束|停止|关闭程序|kill/i.test(b)),
  { status: preview.status, target: preview.targetValue, confirmText: preview.confirmText, buttons: preview.buttons },
);
await shot('round-06-install-preview-1600.png');

// 2. 返回：取消前没有改动
await page.click('[data-install-cancel]');
await page.waitForSelector('[data-install-dialog]', { state: 'detached', timeout: 4000 });
await page.waitForTimeout(150);
const afterCancel = await envSnapshot();
const mirrorAfterCancel = await mirror();
check(
  '安装预览返回: nothing changed (still not-found, no install call, no target recorded)',
  afterCancel.state === 'not-found' &&
    afterCancel.connectDir === '' &&
    mirrorAfterCancel.installCalls === 0 &&
    mirrorAfterCancel.installedDirs.length === 0 &&
    mirrorAfterCancel.studio.installDir === '',
  { state: afterCancel.state, installCalls: mirrorAfterCancel.installCalls, studio: mirrorAfterCancel.studio },
);

// 2b. keyboard: Escape closes the preview without changing anything
await openDialog();
await page.keyboard.press('Escape');
await page.waitForSelector('[data-install-dialog]', { state: 'detached', timeout: 4000 });
const mirrorAfterEsc = await mirror();
check('安装预览 Esc: closes without any install call or change', mirrorAfterEsc.installCalls === 0 && (await envSnapshot()).state === 'not-found', { installCalls: mirrorAfterEsc.installCalls });

// 3. 已有目录：不覆盖；非空目录：不写入；新独立目录：可以装
await openDialog();
await setTarget('D:\\Apps\\TelaStudio', 'existing-studio');
const existing = await dialogSnapshot();
check(
  '已有 Studio 目录: blocked with 不会覆盖, confirm disabled, offers 连接这个目录并检测, no install attempted',
  existing.status === 'existing-studio' &&
    /已有 Tela Studio/.test(existing.block) &&
    /不会覆盖/.test(existing.block) &&
    /直接连接/.test(existing.block) &&
    existing.confirmDisabled === true &&
    existing.connectExisting === true &&
    (await mirror()).installCalls === 0,
  { status: existing.status, block: existing.block, confirmDisabled: existing.confirmDisabled },
);
await shot('round-06-install-blocked-existing-1600.png');

await setTarget('D:\\Apps', 'existing-nonempty');
const nonEmpty = await dialogSnapshot();
check(
  '已有非空目录: blocked with 不会写入或覆盖, confirm disabled, no connect-existing shortcut',
  nonEmpty.status === 'existing-nonempty' &&
    /不会写入或覆盖/.test(nonEmpty.block) &&
    nonEmpty.confirmDisabled === true &&
    nonEmpty.connectExisting === false &&
    (await mirror()).installCalls === 0,
  { status: nonEmpty.status, block: nonEmpty.block },
);

await setTarget('D:\\Apps\\TelaStudio-0.5.7', 'new');
const isolated = await dialogSnapshot();
check(
  '隔离新目录: check passes (new), confirm enabled, nothing written yet',
  isolated.status === 'new' &&
    isolated.block === '' &&
    isolated.confirmDisabled === false &&
    isolated.targetValue === 'D:\\Apps\\TelaStudio-0.5.7' &&
    (await mirror()).installedDirs.length === 0,
  { status: isolated.status, target: isolated.targetValue, confirmDisabled: isolated.confirmDisabled },
);

// 3a. 改了路径但没重新核对：确认按钮禁用，旧计划不能套到新路径
await page.fill('[data-install-target]', 'D:\\Apps\\Another-Dir');
await page.waitForSelector('[data-install-target-dirty]', { timeout: 4000 });
const dirtyState = await page.evaluate(() => ({
  hint: document.querySelector('[data-install-target-dirty]')?.textContent?.trim() ?? '',
  confirmDisabled: document.querySelector('[data-install-confirm]')?.disabled ?? null,
}));
check('改了目标路径未核对: confirm disabled with a hint, old plan cannot install elsewhere', /先点「重新核对」/.test(dirtyState.hint) && dirtyState.confirmDisabled === true, dirtyState);
await page.fill('[data-install-target]', 'D:\\Apps\\TelaStudio-0.5.7');
await page.waitForFunction(() => !document.querySelector('[data-install-target-dirty]'), null, { timeout: 4000 });
const restoredState = await page.evaluate(() => ({ confirmDisabled: document.querySelector('[data-install-confirm]')?.disabled ?? null, status: document.querySelector('[data-install-target-status]')?.getAttribute('data-install-status') }));
check('路径改回已核对的值: confirm enabled again for the checked target', restoredState.confirmDisabled === false && restoredState.status === 'new', restoredState);

// 3b. 已有目录改为直接连接（不覆盖、不安装）
await setTarget('D:\\Apps\\TelaStudio', 'existing-studio');
await page.click('[data-install-connect-existing]');
await page.waitForSelector('[data-install-dialog]', { state: 'detached', timeout: 4000 });
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
await page.waitForTimeout(150);
const connectedExisting = await envSnapshot();
const mirrorAfterConnect = await mirror();
check(
  '已有目录重试: 连接这个目录并检测 → installed-not-running, folder reused, no install call',
  connectedExisting.state === 'installed-not-running' &&
    connectedExisting.targets.join(' ').includes('D:\\Apps\\TelaStudio') &&
    connectedExisting.connectDir === 'D:\\Apps\\TelaStudio' &&
    mirrorAfterConnect.studio.installDir === 'D:\\Apps\\TelaStudio' &&
    mirrorAfterConnect.installCalls === 0 &&
    mirrorAfterConnect.installedDirs.length === 0,
  { state: connectedExisting.state, targets: connectedExisting.targets, studio: mirrorAfterConnect.studio },
);

// 4. 隔离新目录安装并复检
await page.click('[data-env-mock="not-found"]');
await page.waitForSelector('.view-env [data-env-state="not-found"]', { timeout: 8000 });
await page.waitForTimeout(150);
await openDialog();
await setTarget('D:\\Apps\\TelaStudio-0.5.7', 'new');
await page.click('[data-install-confirm]');
await page.waitForFunction(
  () => document.querySelector('[data-install-confirm]')?.textContent?.includes('正在校验并安装'),
  null,
  { timeout: 3000 },
).catch(() => undefined);
await page.waitForSelector('[data-install-dialog]', { state: 'detached', timeout: 8000 });
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
await page.waitForTimeout(200);
const installed = await envSnapshot();
const mirrorAfterInstall = await mirror();
check(
  '隔离新目录安装并复检: installed-not-running shows the new folder + start guidance, only the new folder recorded',
  installed.state === 'installed-not-running' &&
    installed.targets.join(' ').includes('D:\\Apps\\TelaStudio-0.5.7') &&
    /启动 Tela Studio/.test(installed.nextTitle) &&
    /不会启动或结束任何程序/.test(installed.nextDetail) &&
    mirrorAfterInstall.installCalls === 1 &&
    mirrorAfterInstall.failedCalls === 0 &&
    mirrorAfterInstall.installedDirs.length === 1 &&
    mirrorAfterInstall.installedDirs[0] === 'D:\\Apps\\TelaStudio-0.5.7' &&
    mirrorAfterInstall.studio.installDir === 'D:\\Apps\\TelaStudio-0.5.7',
  { state: installed.state, nextTitle: installed.nextTitle, targets: installed.targets, mirror: mirrorAfterInstall },
);
await shot('round-06-installed-after-1600.png');

// 5. 失败回退 + 重试
await page.click('[data-env-mock="not-found"]');
await page.waitForSelector('.view-env [data-env-state="not-found"]', { timeout: 8000 });
await page.waitForTimeout(150);
await openDialog();
await setTarget('D:\\Apps\\TelaStudio-retry', 'new');
await page.check('[data-install-sim-fail]');
await page.click('[data-install-confirm]');
await page.waitForSelector('[data-install-error]', { timeout: 8000 });
await page.waitForTimeout(150);
const failed = await dialogSnapshot();
const mirrorAfterFail = await mirror();
check(
  '失败可重试: simulated failure stays in the dialog with a retryable error, nothing recorded',
  /模拟下载中断/.test(failed.error) &&
    /可以重试/.test(failed.error) &&
    failed.exists === true &&
    failed.confirmDisabled === false &&
    failed.simFailChecked === false &&
    mirrorAfterFail.installCalls === 1 &&
    mirrorAfterFail.failedCalls === 1 &&
    mirrorAfterFail.installedDirs.length === 0 &&
    mirrorAfterFail.studio.installDir === '',
  { error: failed.error, mirror: mirrorAfterFail, simFailChecked: failed.simFailChecked },
);
await shot('round-06-install-failed-1600.png');
await page.click('[data-install-confirm]');
await page.waitForSelector('[data-install-dialog]', { state: 'detached', timeout: 8000 });
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
await page.waitForTimeout(200);
const retried = await envSnapshot();
const mirrorAfterRetry = await mirror();
check(
  '失败后重试成功: second confirm installs the same isolated target and re-probes',
  retried.state === 'installed-not-running' &&
    retried.targets.join(' ').includes('D:\\Apps\\TelaStudio-retry') &&
    mirrorAfterRetry.installCalls === 2 &&
    mirrorAfterRetry.failedCalls === 1 &&
    mirrorAfterRetry.installedDirs.length === 1 &&
    mirrorAfterRetry.installedDirs[0] === 'D:\\Apps\\TelaStudio-retry',
  { state: retried.state, targets: retried.targets, mirror: mirrorAfterRetry },
);

// 6. 连接现有 Studio：优先复用用户填的路径和端口
await page.click('[data-env-mock="not-found"]');
await page.waitForSelector('.view-env [data-env-state="not-found"]', { timeout: 8000 });
await page.waitForTimeout(150);
await page.fill('[data-env-connect-url]', 'http://192.168.1.50:17861');
await page.fill('[data-env-connect-dir]', 'E:\\small model\\Tela');
await page.click('[data-env-connect-save]');
await page.waitForSelector('[data-env-connect-error]', { timeout: 8000 });
const connectBad = await envSnapshot();
check(
  '连接现有 Studio: non-loopback address is refused with a clear error, state unchanged',
  /回环地址/.test(connectBad.connectError) && connectBad.state === 'not-found' && (await mirror()).studio.installDir === '',
  { error: connectBad.connectError, state: connectBad.state },
);
await page.fill('[data-env-connect-url]', 'http://127.0.0.1:17861');
await page.click('[data-env-connect-save]');
await page.waitForSelector('.view-env [data-env-state="installed-not-running"]', { timeout: 8000 });
await page.waitForTimeout(200);
const connectOk = await envSnapshot();
const mirrorAfterConnectOk = await mirror();
check(
  '连接现有 Studio: saves the chosen folder + port, re-probes and shows the chosen target/address',
  connectOk.state === 'installed-not-running' &&
    connectOk.connectUrl === 'http://127.0.0.1:17861' &&
    connectOk.connectDir === 'E:\\small model\\Tela' &&
    connectOk.targets.join(' ').includes('http://127.0.0.1:17861') &&
    connectOk.targets.join(' ').includes('E:\\small model\\Tela') &&
    mirrorAfterConnectOk.studio.baseUrl === 'http://127.0.0.1:17861' &&
    mirrorAfterConnectOk.studio.installDir === 'E:\\small model\\Tela',
  { state: connectOk.state, targets: connectOk.targets, studio: mirrorAfterConnectOk.studio },
);
await shot('round-06-connect-1600.png');

// 7. 用户自己的 Studio 在运行时：不引导重装，也没有任何结束/停止按钮
await page.click('[data-env-mock="connected"]');
await page.waitForSelector('.view-env [data-env-state="connected"]', { timeout: 8000 });
await page.waitForTimeout(150);
const running = await envSnapshot();
const runningButtons = running.buttons.filter((b) => !['环境齐全', '已装未启动', '未安装', '端口被占用', '版本不兼容'].includes(b));
check(
  'Studio 正在运行: next step is 查看模型方案 (no install pushed), no stop/end button anywhere',
  running.state === 'connected' &&
    running.nextAction === '查看模型方案' &&
    !runningButtons.some((b) => /安装|重装|结束|停止|关闭程序|kill/i.test(b)) &&
    /不会?启动、结束或重启任何 Studio 进程/.test(running.text),
  { nextAction: running.nextAction, state: running.state, buttons: runningButtons, hasNoKillText: /不会?启动、结束或重启任何 Studio 进程/.test(running.text) },
);

// 8. 暗色
await page.emulateMedia({ colorScheme: 'dark' });
await page.click('[data-env-mock="not-found"]');
await page.waitForSelector('.view-env [data-env-state="not-found"]', { timeout: 8000 });
await openDialog();
await page.waitForTimeout(150);
const dark = await page.evaluate(() => {
  const modal = document.querySelector('.modal');
  const bg = modal ? getComputedStyle(modal).backgroundColor : '';
  const text = document.querySelector('[data-install-dialog]')?.textContent ?? '';
  return { bg, hasText: text.includes('安装前核对') || text.includes('上游发行版'), overflowX: modal ? modal.scrollWidth - modal.clientWidth : null };
});
const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(dark.bg);
check('暗色: install preview renders with a dark surface and no horizontal overflow', !!rgb && Number(rgb[1]) < 80 && Number(rgb[2]) < 80 && dark.hasText && (dark.overflowX ?? 1) <= 1, dark);
await shot('round-06-install-preview-dark-1600.png');
await page.click('[data-install-cancel]');
await page.waitForSelector('[data-install-dialog]', { state: 'detached', timeout: 4000 });
await page.emulateMedia({ colorScheme: 'light' });

// 9. 窄屏 420
await page.setViewportSize({ width: 420, height: 820 });
await page.waitForTimeout(200);
const narrowEnv = await envSnapshot();
await openDialog();
const narrowDialog = await dialogSnapshot();
const windowOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(
  '窄屏 420: env page and install preview fit without horizontal scrolling, confirm still reachable',
  (narrowEnv.overflowX ?? 1) <= 1 &&
    (narrowDialog.overflowX ?? 1) <= 1 &&
    windowOverflow <= 1 &&
    narrowDialog.confirmDisabled === false &&
    narrowDialog.status === 'new' &&
    narrowDialog.hasSimFail === true,
  { envOverflow: narrowEnv.overflowX, dialogOverflow: narrowDialog.overflowX, windowOverflow },
);
await shot('round-06-install-preview-420.png');
await page.setViewportSize({ width: 1600, height: 1100 });

check('console is clean', errors.length === 0, { errors: errors.slice(0, 5) });

await browser.close();
server.close();
const failedReport = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failedReport.length, failed: failedReport.map((f) => f.step) }));
process.exit(failedReport.length ? 1 : 0);
