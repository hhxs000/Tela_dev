// Round 07 end-to-end check: 按创作用途组合模型，先不下载 (browser preview ?mock=1).
// Proves: default only 按首帧生成视频; add 生图 then remove it (shared core files counted once,
// size returns to the original); precision / GPU changes update immediately; manual conflicts warn
// with one-click fixes; empty selection never falls back to the upstream default bundle; disk
// shortfall states the exact gap; installed presets (incl. an extra dir) update missing/shared;
// nothing in the model card downloads, writes Studio settings, or offers to start/stop anything;
// keyboard, dark mode, narrow 420 and full-width screenshots; console clean.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-model.mjs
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

const modelSnapshot = () =>
  page.evaluate(() => {
    const rootEl = document.querySelector('[data-model-plan]');
    const q = (s) => rootEl?.querySelector(s)?.textContent?.trim() ?? '';
    const attr = (s, a) => rootEl?.querySelector(s)?.getAttribute(a) ?? null;
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      exists: !!rootEl,
      headline: q('[data-model-headline]'),
      installed: q('[data-model-installed]'),
      missing: q('[data-model-missing]'),
      shared: q('[data-model-shared]'),
      net: q('[data-model-netgb]'),
      netExact: Number(attr('[data-model-netgb]', 'data-net-exact')),
      spaceKind: attr('[data-model-space]', 'data-model-space'),
      spaceText: norm(q('[data-model-space]')),
      shortfall: attr('[data-model-space]', 'data-model-shortfall'),
      purposes: [...(rootEl?.querySelectorAll('[data-model-purpose]') ?? [])].map((b) => ({
        id: b.getAttribute('data-model-purpose') ?? '',
        on: b.getAttribute('aria-checked') === 'true',
        text: norm(b.textContent ?? ''),
      })),
      prec: [...(rootEl?.querySelectorAll('[data-model-prec]') ?? [])].map((b) => ({
        id: b.getAttribute('data-model-prec') ?? '',
        disabled: b.disabled,
        on: b.getAttribute('aria-pressed') === 'true',
        text: norm(b.textContent ?? ''),
      })),
      gpus: [...(rootEl?.querySelectorAll('[data-model-gpu]') ?? [])].map((b) => ({
        id: Number(b.getAttribute('data-model-gpu')),
        on: b.getAttribute('aria-pressed') === 'true',
        text: norm(b.textContent ?? ''),
      })),
      device: norm(q('[data-model-device-line]')),
      rationale: norm(q('[data-model-prec-rationale]')),
      disabledReason: norm(q('[data-model-prec-disabled-reason]')),
      follow: !!rootEl?.querySelector('[data-model-prec-follow]'),
      sharedNote: norm(q('[data-model-shared-note]')),
      conflicts: [...(rootEl?.querySelectorAll('[data-model-conflict]') ?? [])].map((c) => ({
        kind: c.getAttribute('data-model-conflict') ?? '',
        id: c.getAttribute('data-conflict-id') ?? '',
        text: norm(c.textContent ?? ''),
        fix: norm(c.querySelector('[data-model-fix]')?.textContent ?? ''),
      })),
      files: [...(rootEl?.querySelectorAll('[data-model-file]') ?? [])].map((f) => ({
        id: f.getAttribute('data-model-file') ?? '',
        installed: f.getAttribute('data-installed') === '1',
        shared: f.getAttribute('data-shared') === '1',
        required: f.getAttribute('data-required') === '1',
        text: norm(f.textContent ?? ''),
      })),
      incompat: [...(rootEl?.querySelectorAll('[data-model-incompatible] li') ?? [])].map((li) => norm(li.textContent ?? '')),
      dirs: [...(rootEl?.querySelectorAll('.model-dir-row') ?? [])].map((d) => norm(d.textContent ?? '')),
      detailsOpen: rootEl?.querySelector('[data-model-details]')?.hasAttribute('open') ?? false,
      advancedOpen: rootEl?.querySelector('[data-model-advanced]')?.hasAttribute('open') ?? false,
      buttons: [...(rootEl?.querySelectorAll('button') ?? [])].map((b) => norm(b.textContent ?? '')),
      text: norm(rootEl?.textContent ?? ''),
      overflowX: rootEl?.scrollWidth ? rootEl.scrollWidth - rootEl.clientWidth : 0,
    };
  });

const waitNet = (exact) =>
  page.waitForFunction((n) => Number(document.querySelector('[data-model-netgb]')?.getAttribute('data-net-exact')) === n, exact, { timeout: 6000 });
const waitConflict = (kind, present = true) =>
  page.waitForFunction(
    ({ k, p }) => (document.querySelector(`[data-model-conflict="${k}"]`) !== null) === p,
    { k: kind, p: present },
    { timeout: 6000 },
  );

const openCardTop = () =>
  page.evaluate(() => {
    const scroller = document.querySelector('.view-env');
    const card = document.querySelector('[data-model-plan]');
    if (scroller && card) {
      const top = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 78;
      scroller.scrollTop = Math.max(0, top);
    }
  });

const shotCard = async (name, width = 1600, height = 1800) => {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(180);
  await openCardTop();
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(shotsDir, name) });
};

const preset = async (id, expectNet) => {
  await page.click(`[data-model-mock-preset="${id}"]`);
  await page.waitForFunction((p) => globalThis.__storydeskMockModels?.installedPreset === p, id, { timeout: 6000 });
  await waitNet(expectNet);
};
const togglePurpose = async (id) => {
  await page.click(`[data-model-purpose="${id}"]`);
  await page.waitForTimeout(90);
};

await page.goto(`http://127.0.0.1:${port}/?mock=1&env=connected`, { waitUntil: 'load' });
await page.waitForSelector('.shot-row', { timeout: 15000 });
await page.waitForTimeout(500);
await page.click('[data-open-env]');
await page.waitForSelector('.view-env [data-env-state="connected"]', { timeout: 8000 });
await page.waitForSelector('[data-model-plan] [data-model-headline]', { timeout: 8000 });
await page.waitForTimeout(200);
await page.click('[data-env-next-action]');
await page.waitForTimeout(700);

// 1. next step + default: only 按首帧生成视频, INT4 recommended with rationale, 32.5 GB fresh
const pos = await page.evaluate(() => {
  const card = document.querySelector('[data-model-plan]')?.getBoundingClientRect();
  const bar = document.querySelector('.topbar')?.getBoundingClientRect();
  return { cardTop: card?.top ?? -1, barBottom: bar?.bottom ?? 0 };
});
const base = await modelSnapshot();
check(
  '推荐下一步: 查看模型方案 scrolls the model card below the floating top bar',
  pos.cardTop >= pos.barBottom - 2 && pos.cardTop < 130,
  pos,
);
const video = base.purposes.find((p) => p.id === 'video');
check(
  '默认只选「按首帧生成视频」: fresh INT4 = 6 missing / 32.5 GB, plugin-readiness badges shown',
  base.exists &&
    base.purposes.filter((p) => p.on).map((p) => p.id).join(',') === 'video' &&
    base.purposes.length === 9 &&
    /插件内首版/.test(video?.text ?? '') &&
    base.purposes.filter((p) => p.id !== 'video').every((p) => /暂未接入插件/.test(p.text)) &&
    base.headline === '按首帧生成视频还缺 6 个文件，净新增 32.5 GB' &&
    base.installed === '0 项' &&
    base.missing === '6 项' &&
    base.shared === '0 项' &&
    base.net === '32.5 GB' &&
    base.netExact === 32.48 &&
    base.spaceKind === 'ok' &&
    /可用 48 GB/.test(base.spaceText),
  { headline: base.headline, counts: [base.installed, base.missing, base.shared, base.net], purposes: base.purposes.map((p) => [p.id, p.on]) },
);
const int4 = base.prec.find((p) => p.id === 'int4');
const nvfp4 = base.prec.find((p) => p.id === 'nvfp4');
check(
  '推荐精度给依据、兼容精度可切换: INT4 recommended/on; NVFP4 disabled with reason on RTX 40',
  int4?.on && /推荐/.test(int4.text) && !int4.disabled &&
    nvfp4?.disabled === true &&
    /NVFP4 不可用：需要 RTX 50 系/.test(base.disabledReason) &&
    /推荐 INT4/.test(base.rationale) &&
    /RTX 4070 SUPER/.test(base.rationale) &&
    base.prec.find((p) => p.id === 'int8')?.disabled === false,
  { prec: base.prec, disabledReason: base.disabledReason, rationale: base.rationale },
);

// 2. add 生图: shared core files counted once, +11.79 GB, shared note names them
await togglePurpose('image');
await waitNet(44.27);
const both = await modelSnapshot();
check(
  '加生图: 缺 7 个 / 净新增 44.3 GB；4 个共享依赖只算一次',
  both.headline === '按首帧生成视频 + 生成首帧 / 生图还缺 7 个文件，净新增 44.3 GB' &&
    both.missing === '7 项' &&
    both.netExact === 44.27 &&
    both.shared === '4 项' &&
    both.files.filter((f) => f.shared).map((f) => f.id).sort().join(',') === 'audio_vae_fp32,image_vae_2d,qwen3vl_int4,video_vae_int8' &&
    /共享依赖：.*只算一次/.test(both.sharedNote) &&
    both.spaceKind === 'ok',
  { headline: both.headline, net: both.netExact, shared: both.shared, sharedNote: both.sharedNote },
);
await page.click('[data-model-details] summary');
await page.waitForTimeout(150);
const bothOpen = await modelSnapshot();
const coreIds = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d'];
check(
  '文件明细展开: 共享文件各只出现一次并标「共享 ×2 · 只计一次」，生图文件另算一次',
  bothOpen.detailsOpen &&
    coreIds.every((id) => bothOpen.files.filter((f) => f.id === id).length === 1) &&
    coreIds.every((id) => /共享 ×2 · 只计一次/.test(bothOpen.files.find((f) => f.id === id)?.text ?? '')) &&
    bothOpen.files.find((f) => f.id === 'dit_image_int4')?.required === true &&
    bothOpen.files.find((f) => f.id === 'dit_image_int4')?.shared === false &&
    /14\.73 GB|11\.78 GB/.test(bothOpen.files.find((f) => f.id === 'qwen3vl_int4')?.text ?? ''),
  { files: bothOpen.files.map((f) => [f.id, f.shared, f.installed]) },
);
await shotCard('round-07-model-shared-1600.png', 1600, 2400);

// 3. remove 生图: size returns exactly to the original 32.48 GB; shared resets
await togglePurpose('image');
await waitNet(32.48);
const back = await modelSnapshot();
check(
  '取消生图: 净新增回到 32.5 GB（32.48），共享依赖回到 0，明细里不再有生图文件',
  back.headline === '按首帧生成视频还缺 6 个文件，净新增 32.5 GB' &&
    back.netExact === 32.48 &&
    back.missing === '6 项' &&
    back.shared === '0 项' &&
    !back.files.some((f) => f.id === 'dit_image_int4') &&
    back.files.every((f) => !f.shared) &&
    back.sharedNote === '',
  { headline: back.headline, net: back.netExact, shared: back.shared, files: back.files.map((f) => f.id) },
);
await page.click('[data-model-details] summary');
await page.waitForTimeout(120);

// 4. precision INT8: immediate update + exact disk shortfall
await page.click('[data-model-prec="int8"]');
await waitNet(54.07);
const int8 = await modelSnapshot();
check(
  '换精度 INT8: 文件与体积立即更新为 54.1 GB，空间不够指出差额 6.1 GB',
  int8.prec.find((p) => p.id === 'int8')?.on === true &&
    int8.headline === '按首帧生成视频还缺 6 个文件，净新增 54.1 GB' &&
    int8.files.some((f) => f.id === 'qwen3vl_int8') &&
    int8.files.some((f) => f.id === 'dit_fl2va_int8') &&
    !int8.files.some((f) => f.id === 'dit_fl2va_int4') &&
    int8.spaceKind === 'short' &&
    Math.abs(Number(int8.shortfall) - 6.07) < 0.001 &&
    /空间不够：还差 6\.1 GB/.test(int8.spaceText) &&
    /需要 54\.1 GB/.test(int8.spaceText) &&
    /可用 48 GB/.test(int8.spaceText),
  { headline: int8.headline, spaceKind: int8.spaceKind, shortfall: int8.shortfall, spaceText: int8.spaceText },
);
await shotCard('round-07-model-int8-short-1600.png', 1600, 1800);
await page.click('[data-model-prec="int4"]');
await waitNet(32.48);
const int4Again = await modelSnapshot();
check('切回 INT4: 空间恢复够用', int4Again.spaceKind === 'ok' && int4Again.follow === true, { spaceKind: int4Again.spaceKind, follow: int4Again.follow });
await page.click('[data-model-prec-follow]'); // back to 跟随推荐 so the GPU switch recalculates automatically
await page.waitForTimeout(100);

// 5. GPU switch: RTX 5090 → NVFP4 recommended; explicit NVFP4 then switch to 4070 → conflict + fix
await page.click('[data-model-gpu="1"]');
await waitNet(34.49);
const on5090 = await modelSnapshot();
check(
  '换显卡 RTX 5090: 立即改用推荐 NVFP4，文件与依据一起更新',
  on5090.gpus.find((g) => g.id === 1)?.on === true &&
    on5090.prec.find((p) => p.id === 'nvfp4')?.on === true &&
    /推荐/.test(on5090.prec.find((p) => p.id === 'nvfp4')?.text ?? '') &&
    /50 系/.test(on5090.rationale),
  { device: on5090.device, rationale: on5090.rationale, headline: on5090.headline, net: on5090.netExact },
);
check(
  'RTX 5090 + NVFP4: 用 NVFP4 文本编码器与主模型，净新增 34.5 GB',
  on5090.prec.find((p) => p.id === 'nvfp4')?.disabled === false &&
    on5090.netExact === 34.49 &&
    on5090.files.some((f) => f.id === 'qwen3vl_nvfp4_awq') &&
    on5090.files.some((f) => f.id === 'dit_fl2va_nvfp4') &&
    /FL2VA NVFP4/.test(on5090.purposes.find((p) => p.id === 'video')?.text ?? '') &&
    on5090.files.find((f) => f.id === 'dit_fl2va_nvfp4')?.text.includes('12.83 GB'),
  { files: on5090.files.map((f) => f.id), headline: on5090.headline },
);
await shotCard('round-07-model-nvfp4-1600.png', 1600, 1800);

await page.click('[data-model-prec="nvfp4"]'); // explicit choice
await page.waitForTimeout(80);
await page.click('[data-model-gpu="0"]'); // switch to 4070 while NVFP4 is chosen
await waitNet(32.48);
await waitConflict('unsupported-precision');
const stuck = await modelSnapshot();
check(
  '手选 NVFP4 后换到 RTX 4070: 立即提示不可用并回退推荐 INT4，修复按钮可恢复',
  stuck.prec.find((p) => p.id === 'int4')?.on === true &&
    stuck.follow === true &&
    stuck.conflicts.some((c) => c.kind === 'unsupported-precision' && /NVFP4.*不可用/.test(c.text) && /改用推荐精度/.test(c.fix)) &&
    stuck.headline.startsWith('组合需要先修复'),
  { conflicts: stuck.conflicts, headline: stuck.headline, prec: stuck.prec },
);
await page.click('[data-model-fix="unsupported-precision"]');
await waitConflict('unsupported-precision', false);
const fixedPrec = await modelSnapshot();
check(
  '修复精度冲突: 冲突消失、跟随推荐 INT4、体积回到 32.5 GB',
  fixedPrec.conflicts.length === 0 &&
    fixedPrec.follow === false &&
    fixedPrec.prec.find((p) => p.id === 'int4')?.on === true &&
    fixedPrec.netExact === 32.48 &&
    fixedPrec.headline === '按首帧生成视频还缺 6 个文件，净新增 32.5 GB',
  { headline: fixedPrec.headline, net: fixedPrec.netExact },
);

// 6. unsupported old GPU: honest reason, no precision allowed, no guess
await page.click('[data-model-gpu="2"]');
await page.waitForFunction(() => /不在官方支持范围/.test(document.querySelector('[data-model-headline]')?.textContent ?? ''), null, { timeout: 6000 });
const old = await modelSnapshot();
check(
  '旧显卡 GTX 1660: 明确说明不在支持范围，不给出可用精度与可下载组合',
  old.conflicts.some((c) => c.kind === 'unsupported-gpu') &&
    old.prec.every((p) => p.disabled && !p.on) &&
    old.gpus.find((g) => g.id === 2)?.on === true &&
    /sm_75/.test(old.rationale),
  { headline: old.headline, prec: old.prec, rationale: old.rationale },
);
await page.click('[data-model-gpu="0"]');
await waitNet(32.48);

// 7. empty selection: no default bundle fallback
await togglePurpose('video');
await page.waitForFunction(() => /还没有选择用途/.test(document.querySelector('[data-model-headline]')?.textContent ?? ''), null, { timeout: 6000 });
const empty = await modelSnapshot();
check(
  '空选: 不下载默认包 —— 0 个文件 / 0 GB / 没有 swap 默认包文件',
  empty.purposes.every((p) => !p.on) &&
    empty.headline === '还没有选择用途：不会自动下载默认包' &&
    empty.missing === '0 项' &&
    empty.installed === '0 项' &&
    empty.netExact === 0 &&
    empty.spaceKind === 'empty' &&
    /空选不会下载默认包/.test(empty.spaceText) &&
    empty.files.length === 0 &&
    !/dit_ref2va|dit_singularity|lora_pika_ref2va/.test(empty.text),
  { headline: empty.headline, space: empty.spaceText, files: empty.files.length },
);
await shotCard('round-07-model-empty-1600.png', 1600, 1800);
await togglePurpose('video');
await waitNet(32.48);

// 8. installed presets: 3 VAEs (one from an extra dir) → 3 missing / 28.5 GB; add image 40.3 GB; remove → 28.5 GB
await preset('core-vaes', 28.47);
const core = await modelSnapshot();
check(
  '已有 3 个 VAE（其中一个在附加目录）: 首帧视频缺 3 个 / 净新增 28.5 GB；附加目录被识别',
  core.headline === '按首帧生成视频还缺 3 个文件，净新增 28.5 GB' &&
    core.installed === '3 项' &&
    core.missing === '3 项' &&
    core.netExact === 28.47 &&
    core.files.filter((f) => f.installed).map((f) => f.id).sort().join(',') === 'audio_vae_fp32,image_vae_2d,video_vae_int8' &&
    /附加目录/.test(core.files.find((f) => f.id === 'audio_vae_fp32')?.text ?? '') &&
    core.dirs.some((d) => /D:\\Tela\\models/.test(d)) &&
    core.dirs.some((d) => /E:\\Tela\\models-extra/.test(d) && /已识别 1 项/.test(d)),
  { headline: core.headline, installed: core.installed, missing: core.missing, dirs: core.dirs },
);
await page.click('[data-model-details] summary');
await page.waitForTimeout(150);
await shotCard('round-07-model-core-vaes-1600.png', 1600, 2400);
await page.click('[data-model-details] summary');
await page.waitForTimeout(100);
await togglePurpose('image');
await waitNet(40.26);
const coreBoth = await modelSnapshot();
check(
  '算例对上: 已有 3 个 VAE 再选生图 = 40.26 GB（40.3 GB），共享依赖仍是 4 个只算一次',
  coreBoth.headline === '按首帧生成视频 + 生成首帧 / 生图还缺 4 个文件，净新增 40.3 GB' &&
    coreBoth.netExact === 40.26 &&
    coreBoth.shared === '4 项' &&
    coreBoth.installed === '3 项' &&
    coreBoth.missing === '4 项',
  { headline: coreBoth.headline, net: coreBoth.netExact, shared: coreBoth.shared },
);
await togglePurpose('image');
await waitNet(28.47);
const coreBack = await modelSnapshot();
check(
  '取消生图: 体积回到 28.5 GB，缺 3 个文件',
  coreBack.netExact === 28.47 && coreBack.missing === '3 项' && coreBack.headline === '按首帧生成视频还缺 3 个文件，净新增 28.5 GB',
  { net: coreBack.netExact, headline: coreBack.headline },
);
await preset('video', 0);
const ready = await modelSnapshot();
check(
  '首帧视频全套已装: 提示都已就绪，缺 0 项 / 净新增 0 GB',
  ready.headline === '按首帧生成视频所需的模型文件都已就绪' &&
    ready.missing === '0 项' &&
    ready.installed === '6 项' &&
    ready.netExact === 0 &&
    ready.spaceKind === 'ok',
  { headline: ready.headline, counts: [ready.installed, ready.missing, ready.net] },
);
await preset('fresh', 32.48);

// 9. advanced manual selection: missing required + conflicting alternatives/precision + compatible add + reset
await page.click('[data-model-advanced] summary');
await page.waitForTimeout(150);
await page.click('[data-model-cat="lora_lightx2v_fl2va_8step"]');
await waitConflict('missing-required');
const missingReq = await modelSnapshot();
check(
  '高级选择去掉必需项: 提示缺少必需项，修复按钮补回，体积恢复原值',
  missingReq.conflicts.some((c) => c.kind === 'missing-required' && /补回必需项/.test(c.fix)) &&
    /lora_lightx2v_fl2va_8step|LightX2V/.test(missingReq.conflicts.find((c) => c.kind === 'missing-required')?.text ?? '') &&
    missingReq.headline.startsWith('组合需要先修复'),
  { conflicts: missingReq.conflicts.map((c) => [c.kind, c.fix, c.text.slice(0, 80)]) },
);
await page.click('[data-model-fix="missing-required"]');
await waitConflict('missing-required', false);
await waitNet(32.48);
const afterReq = await modelSnapshot();
check(
  '补回必需项: 冲突消失，必需文件重新勾上，净新增回到 32.5 GB',
  afterReq.conflicts.length === 0 &&
    afterReq.netExact === 32.48 &&
    (await page.isChecked('[data-model-cat="lora_lightx2v_fl2va_8step"]')) === true,
  { conflicts: afterReq.conflicts.length, net: afterReq.netExact },
);

await page.click('[data-model-cat="dit_fl2va_int8"]');
await waitConflict('duplicate-role');
const dup = await modelSnapshot();
check(
  '手选冲突: 同一用途选了 INT4/INT8 两个互斥主模型 → 提示并给「移除多余项」修复',
  dup.conflicts.some((c) => c.kind === 'duplicate-role' && /FL2VA/.test(c.text) && /INT4/.test(c.text) && /INT8/.test(c.text) && /移除多余项/.test(c.fix)),
  { conflicts: dup.conflicts },
);
await shotCard('round-07-model-conflict-1600.png', 1600, 2400);
await page.click('[data-model-fix="duplicate-role"]');
await waitConflict('duplicate-role', false);
await waitNet(32.48);
check('移除多余项: 冲突消失，手选项取消勾选', (await page.isChecked('[data-model-cat="dit_fl2va_int8"]')) === false && (await modelSnapshot()).conflicts.length === 0);

await page.click('[data-model-cat="dit_viggle_remake_swap_int8"]');
await waitConflict('precision');
const precConflict = await modelSnapshot();
check(
  '手选精度不一致: INT4 组合里手选 INT8 模型 → 提示并给「移除冲突项」',
  precConflict.conflicts.some((c) => c.kind === 'precision' && /INT8/.test(c.text) && /INT4/.test(c.text) && /移除冲突项/.test(c.fix)),
  { conflicts: precConflict.conflicts },
);
await page.click('[data-model-fix="precision"]');
await waitConflict('precision', false);
await page.waitForTimeout(100);

await page.click('[data-model-cat="dit_viggle_remake_swap_int4"]');
await page.waitForTimeout(150);
const compat = await modelSnapshot();
check(
  '高级选择允许兼容组合: 手选同精度 INT4 的 Remake 模型不报冲突，净新增增加 11.78 GB',
  compat.conflicts.length === 0 &&
    compat.netExact === 44.26 &&
    compat.files.find((f) => f.id === 'dit_viggle_remake_swap_int4')?.text.includes('手选') &&
    compat.files.find((f) => f.id === 'dit_viggle_remake_swap_int4')?.shared === false,
  { conflicts: compat.conflicts, net: compat.netExact, files: compat.files.map((f) => f.id) },
);
await page.click('[data-model-reset]');
await waitNet(32.48);
await page.waitForTimeout(120);
const reset = await modelSnapshot();
check(
  '恢复推荐组合: 手选清空，回到 32.5 GB 且无冲突',
  reset.conflicts.length === 0 &&
    reset.netExact === 32.48 &&
    (await page.isChecked('[data-model-cat="dit_viggle_remake_swap_int4"]')) === false,
  { net: reset.netExact, conflicts: reset.conflicts.length },
);
await page.click('[data-model-advanced] summary');
await page.waitForTimeout(120);

// 10. incompatible files with reasons + dirs + no download/process buttons + mirror untouched
await page.click('[data-model-incompatible] summary');
await page.waitForTimeout(120);
const final = await modelSnapshot();
const actionButtons = await page.evaluate(() =>
  [...(document.querySelector('[data-model-plan]')?.querySelectorAll('button') ?? [])]
    .filter((b) => !b.hasAttribute('data-model-purpose'))
    .map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim()),
);
const forbidden = actionButtons.filter((b) => /安装|启动|结束|停止|生成视频|开始安装|kill/i.test(b));
const downloadButtons = actionButtons.filter((b) => /核对变化并下载/.test(b));
const mirrors = await page.evaluate(() => ({
  models: globalThis.__storydeskMockModels,
  install: globalThis.__storydeskMockInstall,
}));
check(
  '不兼容文件列出原因、模型目录列出主目录与附加目录',
  final.incompat.length === 2 &&
    final.incompat.some((x) => /mixed-runtime/.test(x) && /不兼容/.test(x)) &&
    final.incompat.some((x) => /文本编码器/.test(x)) &&
    final.dirs.some((d) => /主目录/.test(d) && /D:\\Tela\\models/.test(d)) &&
    final.dirs.some((d) => /附加目录/.test(d) && /E:\\Tela\\models-extra/.test(d)),
  { incompat: final.incompat, dirs: final.dirs },
);
check(
  '只读: 模型卡只有「核对变化并下载」入口，没有安装/启动/停止按钮；未确认前不下载不改设置',
  forbidden.length === 0 &&
    downloadButtons.length === 1 &&
    /这一步只估算和核对：点下载会先打开变化核对，确认后才交给 Studio/.test(final.text) &&
    mirrors.models.downloadCalls === 0 &&
    mirrors.models.settingsWrites === 0 &&
    mirrors.models.previewCalls === 0 &&
    mirrors.install.installCalls === 0,
  { forbidden, downloadButtons, models: mirrors.models, installCalls: mirrors.install.installCalls },
);

// 11. keyboard: Space toggles purpose, Space toggles advanced checkbox
await page.focus('[data-model-purpose="image"]');
await page.keyboard.press('Space');
await waitNet(44.27);
const kbOn = await modelSnapshot();
await page.keyboard.press('Space');
await waitNet(32.48);
const kbOff = await modelSnapshot();
check(
  '键盘: 聚焦用途按钮按 Space 可勾选/取消（增删生图体积 44.3 ↔ 32.5 GB）',
  kbOn.purposes.find((p) => p.id === 'image')?.on === true &&
    kbOff.purposes.find((p) => p.id === 'image')?.on === false &&
    kbOff.netExact === 32.48,
  { on: kbOn.netExact, off: kbOff.netExact },
);
await page.click('[data-model-advanced] summary');
await page.waitForTimeout(120);
await page.focus('[data-model-cat="dit_image_int4"]');
await page.keyboard.press('Space');
await page.waitForTimeout(120);
const kbCatOn = await page.isChecked('[data-model-cat="dit_image_int4"]');
await page.keyboard.press('Space');
await page.waitForTimeout(120);
const kbCatOff = await page.isChecked('[data-model-cat="dit_image_int4"]');
await page.click('[data-model-advanced] summary');
check('键盘: 高级选择里的复选框可用 Space 勾选/取消', kbCatOn === true && kbCatOff === false, { kbCatOn, kbCatOff });

// 12. screenshots: default full width, dark, narrow 420
await page.click('[data-model-incompatible] summary');
await page.waitForTimeout(100);
await shotCard('round-07-model-default-1600.png', 1600, 1900);

await page.emulateMedia({ colorScheme: 'dark' });
await togglePurpose('image');
await waitNet(44.27);
await shotCard('round-07-model-dark-1600.png', 1600, 1900);
const darkBg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-model-plan]') ?? document.body).backgroundColor);
await page.emulateMedia({ colorScheme: 'light' });
await togglePurpose('image');
await waitNet(32.48);

await page.setViewportSize({ width: 420, height: 2400 });
await page.waitForTimeout(300);
const narrow = await page.evaluate(() => {
  const root = document.querySelector('.view-env');
  const pageEl = root?.querySelector('.page-env');
  const grid = document.querySelector('.model-purpose-grid');
  return {
    overflowX: pageEl ? pageEl.scrollWidth - pageEl.clientWidth : -1,
    cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : -1,
    bodyOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
await openCardTop();
await page.waitForTimeout(150);
await page.screenshot({ path: join(shotsDir, 'round-07-model-420.png') });
check(
  '窄屏 420: 无横向滚动，用途改成单列，亮暗色都可读',
  narrow.overflowX <= 1 && narrow.bodyOverflow <= 1 && narrow.cols === 1 && /^rgb/.test(darkBg),
  { ...narrow, darkBg },
);

check('控制台干净', errors.length === 0, { errors });

const failed = report.filter((r) => !r.ok);
console.log(`\n${report.length - failed.length}/${report.length} checks passed${failed.length ? ` — FAILED: ${failed.map((f) => f.step).join(' | ')}` : ''}`);
await browser.close();
await new Promise((r) => server.close(r));
process.exit(failed.length ? 1 : 0);
