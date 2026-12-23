// UX audit drive of the StoryDesk panel, first-time-user style. One run covers all phases:
//   UX_URL="http://127.0.0.1:17897/#k=..." NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/ux-audit.mjs [phase]
// Phases: all (default) | p0..p8 — later phases assume earlier ones ran (project exists, AI configured).
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const shotsDir = join(root, 'dev', 'shots');

const URL_ = process.env.UX_URL;
if (!URL_) { console.error('UX_URL required'); process.exit(2); }
const token = new URL(URL_).hash.slice(3);
const port = new URL(URL_).port;
const only = process.argv[2] ?? 'all';

const rpc = async (method, params = {}) =>
  (await fetch(`http://127.0.0.1:${port}/api/${method}`, {
    method: 'POST',
    headers: { 'x-storydesk-key': token, 'content-type': 'application/json' },
    body: JSON.stringify(params),
  })).json();
const say = (o) => console.log(JSON.stringify(o));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 560, height: 900 } });
page.setDefaultTimeout(5000);
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 120)));
await mkdir(shotsDir, { recursive: true });
await mkdir(join(root, 'dev', 'ux-tmp'), { recursive: true });
await writeFile(join(root, 'dev', 'ux-tmp', 'tower-light.png'), PNG);

const shot = async (name) => { try { await page.screenshot({ path: join(shotsDir, `ux-${name}.png`) }); } catch {} };
const done = new Set();
async function step(label, fn, opts = {}) {
  if (only !== 'all' && only !== label.split('-')[0]) return;
  if (done.has(label)) return;
  done.add(label);
  try {
    await fn();
    say({ ok: true, step: label });
  } catch (e) {
    say({ ok: false, step: label, err: String(e?.message ?? e).split('\n')[0].slice(0, 150) });
    if (!opts.noShot) await shot(`FAIL-${label.replace(/[^a-z0-9-]/gi, '_').slice(0, 40)}`);
  }
}
const saveWait = async () => {
  try { await page.waitForFunction(() => document.querySelector('.save-state')?.classList.contains('is-saved'), null, { timeout: 6000 }); } catch {}
  await page.waitForTimeout(220);
};
const gotoPanel = async () => {
  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForSelector('.topbar, .welcome', { timeout: 15000 });
  await page.waitForTimeout(450);
  if ((await page.locator('.canvas').count()) === 0) {
    const docked = await page.click('.dock button[title="画布"]', { timeout: 1500 }).then(() => true).catch(() => false);
    if (!docked) await page.click('.topbar button[title="设置与自定义"]', { timeout: 1500 }).catch(() => {}); // settings view has no dock
  }
  await page.waitForTimeout(300);
};
const closePop = async () => {
  for (let i = 0; i < 3 && (await page.locator('.pop').count()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.mouse.click(360, 500).catch(() => {});
    await page.waitForTimeout(150);
  }
};
const view = async (label) => { await page.click(`.dock button[title="${label}"]`); await page.waitForTimeout(500); };
const openSceneMenu = async (item) => { // via scene card ⋯ on canvas
  await page.click('[data-kind="scene"] button[title="卡片菜单"]');
  await page.waitForSelector('.pop .menu');
  await page.click(`.pop .menu button:has-text("${item}")`);
};
const modalBtn = (label) => page.click(`.modal button:has-text("${label}")`);
const ensureNoModal = async () => {
  for (let i = 0; i < 4 && (await page.locator('.modal').count()); i++) {
    await modalBtn('知道了').catch(() => modalBtn('关闭').catch(() => modalBtn('取消').catch(async () => page.keyboard.press('Escape'))));
    await page.waitForTimeout(250);
  }
};
const text = async (sel) => (await page.locator(sel).first().textContent().catch(() => ''))?.trim() ?? '';

// ============================================================= p0 welcome / create
await step('p0-welcome', async () => {
  await rpc('projects.close', {});
  await gotoPanel();
  await page.waitForSelector('.welcome');
  await shot('p0-welcome');
});
await step('p0-project-dialog', async () => {
  await page.click('button:has-text("新建 / 打开项目")');
  await page.waitForSelector('.modal');
  await shot('p0-project-dialog');
});
await step('p0-create-cn', async () => {
  await page.fill('.modal input.input', '山雨欲来');
  await page.click('.modal button:has-text("新建")');
  await page.waitForSelector('.canvas', { timeout: 10000 });
  await page.waitForTimeout(500);
  await shot('p0-empty-canvas');
});
await step('p0-console-noai', async () => {
  await page.click('.canvas-guide button:has-text("创作台")');
  await page.waitForSelector('[data-kind="console"]');
  await shot('p0-console-noai');
});

// ============================================================= p1 canvas editing
await step('p1-scene-card', async () => {
  const guideBtn = page.locator('.canvas-guide button:has-text("加一场戏")');
  if (await guideBtn.count()) await guideBtn.click();
  else {
    await page.click('.dock button[title="添加卡片（双击空白处也可以）"]');
    await page.waitForSelector('.add-menu');
    await page.click('.add-menu button:has-text("场次")');
  }
  await page.waitForSelector('[data-kind="scene"]');
  await page.waitForTimeout(400);
  await shot('p1-scene-card');
});
await step('p1-blocks-enter-tab', async () => {
  const ta = page.locator('[data-kind="scene"] textarea.block-text').first();
  await ta.click();
  await ta.fill('老周把灯芯捻亮，雨点砸在玻璃上。');
  const tagBefore = await text('[data-kind="scene"] .block >> nth=0');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const n1 = await page.locator('[data-kind="scene"] .block').count();
  const tagAfterEnter = await page.locator('[data-kind="scene"] .block .tag >> nth=1').textContent();
  await page.keyboard.press('Tab'); // cycle type on focused block 2
  await page.waitForTimeout(250);
  const tagAfterTab = await page.locator('[data-kind="scene"] .block .tag >> nth=1').textContent();
  const ta2 = page.locator('[data-kind="scene"] textarea.block-text').nth(1);
  await ta2.fill('老周（低声）：快亮了。');
  await shot('p1-blocks-typed');
  say({ blocksAfterEnter: n1, tagBefore: tagBefore.trim().slice(0, 12), tagAfterEnter: tagAfterEnter.trim().slice(0, 12), tagAfterTab: tagAfterTab.trim().slice(0, 12) });
  await saveWait();
});
await step('p1-speaker-free', async () => {
  await page.keyboard.press('Tab'); // make block 2 dialogue? Tab cycles list; keep pressing until 对白
  for (let i = 0; i < 12; i++) {
    const t = (await text('[data-kind="scene"] .block .tag >> nth=1')).slice(0, 6);
    if (t.includes('对白')) break;
    await page.keyboard.press('Tab');
    await page.waitForTimeout(120);
  }
  const sp = page.locator('[data-kind="scene"] .block .speaker').first();
  if (await sp.count()) {
    await sp.click();
    await page.waitForSelector('.pop .picker input');
    await page.fill('.pop .picker input', '林小满');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
  }
  await shot('p1-speaker-set');
  await saveWait();
});
await step('p1-meta-buttons', async () => {
  const card = page.locator('[data-kind="scene"]');
  await card.locator('.meta-btn').first().click(); // 内/外
  await page.waitForSelector('.pop .menu');
  await page.click('.pop .menu button:has-text("外景")');
  await page.waitForTimeout(200);
  await card.locator('.meta-btn').nth(2).click(); // 时间
  await page.waitForSelector('.pop .menu');
  await page.click('.pop .menu button:has-text("夜")');
  await page.waitForTimeout(200);
  await card.locator('.meta-btn').nth(3).click(); // 标签
  await page.waitForSelector('.pop .menu');
  await page.click('.pop .menu button:has-text("闪回")');
  await page.waitForTimeout(200);
  await card.locator('.meta-btn').nth(1).click(); // 地点 picker
  await page.waitForSelector('.pop .picker input');
  await page.fill('.pop .picker input', '码头尽头');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  await shot('p1-meta-set');
  await saveWait();
});
await step('p1-cast-empty', async () => {
  await page.click('[data-kind="scene"] .scene-cast .chip');
  await page.waitForSelector('.pop .picker');
  await shot('p1-cast-empty-picker');
  const note = await text('.pop .picker .menu-label');
  say({ castEmptyNote: note.slice(0, 40) });
  await page.keyboard.press('Escape');
});
await step('p1-add-character-card', async () => {
  await page.click('.dock button[title="添加卡片（双击空白处也可以）"]');
  await page.waitForSelector('.add-menu');
  await page.click('.add-menu button:has-text("人物")');
  await page.waitForSelector('.add-menu');
  await page.click('.add-menu button:has-text("新建人物")');
  await page.waitForSelector('[data-kind="character"]');
  await page.fill('[data-kind="character"] .node-title-input', '林小满');
  await page.locator('[data-kind="character"] .node-title-input').blur().catch(() => {});
  await page.waitForTimeout(300);
  await shot('p1-character-card');
  await saveWait();
});
await step('p1-add-location-card', async () => {
  await page.click('.dock button[title="添加卡片（双击空白处也可以）"]');
  await page.waitForSelector('.add-menu');
  await page.click('.add-menu button:has-text("地点")');
  await page.waitForSelector('.add-menu');
  await page.click('.add-menu button:has-text("新建地点")');
  await page.waitForSelector('[data-kind="location"]');
  await page.fill('[data-kind="location"] .node-title-input', '码头尽头');
  await page.locator('[data-kind="location"] .node-title-input').blur().catch(() => {});
  await page.waitForTimeout(300);
  await saveWait();
});
await step('p1-drag-link', async () => {
  const from = await page.locator('[data-kind="character"] .port.out').boundingBox();
  const to = await page.locator('[data-kind="scene"]').boundingBox();
  if (!from || !to) throw new Error('port or scene missing');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(to.x + 30 + (from.x - to.x) * (1 - i / 10), to.y + 40, 2);
  await shot('p1-dragging-wire');
  await page.mouse.move(to.x + 30, to.y + 40);
  await page.mouse.up();
  await page.waitForTimeout(400);
  await shot('p1-linked');
  const cast = await text('[data-kind="scene"] .scene-cast');
  say({ castAfterLink: cast.replace(/\s+/g, ' ').slice(0, 40) });
  await saveWait();
});
await step('p1-board-node', async () => {
  await openSceneMenu('分镜表（放到旁边）');
  await page.waitForSelector('[data-kind="board"]', { timeout: 4000 });
  await page.waitForTimeout(400);
  await shot('p1-board-node');
});
await step('p1-shot-over-cap', async () => {
  const board = page.locator('[data-kind="board"]');
  await board.locator('button:has-text("镜头")').first().click();
  await page.waitForSelector('[data-kind="board"] tr[data-shot]');
  const dur = board.locator('tr[data-shot] .dur input').first();
  const orig = await dur.inputValue();
  await dur.fill('999');
  await page.waitForTimeout(400);
  const overRow = await board.locator('tr.is-over').count();
  const overCell = await board.locator('.dur.is-over').count();
  await shot('p1-shot-over-cap');
  say({ overRow, overCell });
  await dur.fill(orig);
  await page.waitForTimeout(300);
  await saveWait();
});
await step('p1-scissors-split', async () => {
  const board = page.locator('[data-kind="board"]');
  const rows0 = await board.locator('tr[data-shot]').count();
  await board.locator('button[title="拆成两镜"]').first().click();
  await page.waitForSelector('.pop');
  await shot('p1-split-popover');
  await page.click('.pop button:has-text("拆分")');
  await page.waitForTimeout(400);
  const rows1 = await board.locator('tr[data-shot]').count();
  await shot('p1-after-split');
  say({ rows0, rows1 });
  await saveWait();
});
await step('p1-shot-move-status-refs', async () => {
  const board = page.locator('[data-kind="board"]');
  await board.locator('button[title="上移"]').nth(1).click();
  await page.waitForTimeout(250);
  await board.locator('select.status-select').first().selectOption({ index: 1 });
  await board.locator('button[title="添加参考（人物 / 地点 / 素材）"]').first().click();
  await page.waitForSelector('.pop .picker');
  await page.click('.pop .picker .menu-item >> nth=0');
  await page.waitForTimeout(250);
  await shot('p1-shot-row-edited');
  await saveWait();
});
await step('p1-tidy-zoom', async () => {
  await page.click('.dock button[title="整理画布：按剧情顺序排好"]');
  await page.waitForTimeout(700);
  await page.click('.zoom .icon-btn[title="放大 (+)"]');
  await page.waitForTimeout(200);
  await shot('p1-tidy-zoom');
  await page.click('.zoom .icon-btn[title="适配画布 (0)"]');
  await page.waitForTimeout(500);
  await shot('p1-fit');
});
await step('p1-keyboard-delete-cancel', async () => {
  const head = page.locator('[data-kind="scene"] .node-head').first();
  await head.click({ position: { x: 8, y: 8 } });
  await page.keyboard.press('Delete');
  await page.waitForSelector('.modal', { timeout: 3000 }).catch(() => {});
  await shot('p1-delete-confirm');
  const hasModal = await page.locator('.modal').count();
  if (hasModal) await modalBtn('取消').catch(() => {});
});
await step('p1-undo', async () => {
  const n0 = await page.locator('[data-kind="scene"] .block').count();
  await page.click('[data-kind="scene"] button[title="加一块积木"]');
  await page.waitForTimeout(300);
  const n1 = await page.locator('[data-kind="scene"] .block').count();
  await page.mouse.click(30, 400); // blur out of the textarea onto empty canvas
  await page.waitForTimeout(200);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(500);
  const n2 = await page.locator('[data-kind="scene"] .block').count();
  say({ n0, n1, n2, undone: n2 === n0 });
  await saveWait();
});

// ============================================================= p2 views + dialogs (before AI config)
await step('p2-script-page', async () => {
  await view('剧本页');
  await shot('p2-script-page');
});
await step('p2-structure-board', async () => {
  await view('结构板');
  await page.waitForTimeout(400);
  await shot('p2-structure-board');
});
await step('p2-structure-drag', async () => {
  const cards = page.locator('.beat-card');
  const n = await cards.count();
  if (n >= 2) {
    const t0 = await text('.beat-card .beat-no >> nth=0');
    try {
      await page.dragAndDrop('.beat-card >> nth=0', '.beat-card >> nth=1');
      await page.waitForTimeout(500);
    } catch (e) { say({ dragErr: String(e.message).split('\n')[0].slice(0, 80) }); }
    const t1 = await text('.beat-card .beat-no >> nth=0');
    say({ cards: n, firstNoBefore: t0, firstNoAfter: t1, moved: t0 !== t1 });
  } else say({ cards: n });
  await shot('p2-structure-after-drag');
});
await step('p2-structure-template-select', async () => {
  await page.selectOption('.page select.select', { index: 1 }).catch(async () => {});
  await page.waitForTimeout(400);
  await shot('p2-structure-fw2');
  // 套用到本集 with existing scenes → should be a no-op explain dialog
  await page.click('button:has-text("套用到本集")');
  await page.waitForSelector('.modal', { timeout: 4000 }).catch(() => {});
  if (await page.locator('.modal').count()) await shot('p2-apply-fw-dialog');
  await ensureNoModal();
});
await step('p2-board-table', async () => {
  await view('分镜表');
  await page.waitForTimeout(400);
  await shot('p2-board-table');
});
await step('p2-lint', async () => {
  await page.click('.dock button[title="剧本体检：时长、空对白、缺参考…"]');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(900);
  await shot('p2-lint');
  const loc = page.locator('.modal button:has-text("定位")');
  if (await loc.count()) {
    await loc.first().click();
    await page.waitForTimeout(600);
    await shot('p2-lint-jump');
    say({ jumpedView: await page.evaluate(() => document.querySelector('.dock .dock-btn.is-active .dock-label')?.textContent ?? document.querySelector('.page-title')?.textContent ?? '?') });
  }
  await ensureNoModal();
});
await step('p2-export', async () => {
  await view('分镜表');
  await page.click('.dock button[title="导出剧本与分镜"]');
  await page.waitForSelector('.modal');
  await shot('p2-export-dialog');
  await page.click('.modal button:has-text("导出到项目文件夹")');
  await page.waitForSelector('.modal >> text=已导出', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(400);
  await shot('p2-export-done');
  await ensureNoModal();
});
await step('p2-fountain-import', async () => {
  await view('剧本页');
  await page.click('.dock button[title="粘贴 Fountain / 分场剧本文本，自动变成积木"]');
  await page.waitForSelector('.modal textarea');
  const scenesBefore = await page.evaluate(() => Object.keys(document.querySelectorAll('[data-scene]')).length).catch(() => 0);
  await page.fill('.modal textarea', '第 1 场　内　灯塔值班室　夜\n△ 老周擦着一块玻璃，收音机沙沙响。\n老周（低声）：快了，就快了。\n\n第 2 场　外　码头　黄昏\n△ 小满把信折成一只纸船。\n小满：等风停，我就出发。');
  await page.waitForTimeout(400);
  await shot('p2-fountain-preview');
  const preview = await text('.modal .small.muted');
  say({ fountainPreview: preview.split('\n')[0].slice(0, 40) });
  await page.click('.modal button:has-text("导入到本集")');
  await page.waitForSelector('.modal', { timeout: 3000 }).catch(() => {});
  if (await page.locator('.modal').count()) {
    await shot('p2-fountain-confirm');
    await modalBtn('追加');
  }
  await page.waitForTimeout(600);
  await shot('p2-fountain-done');
  const cardTitles = await page.locator('.scene-art-no').allTextContents().catch(() => []);
  say({ sceneHeaders: cardTitles.slice(0, 6) });
  await saveWait();
});
await step('p2-assets-upload', async () => {
  await view('素材');
  await page.setInputFiles('input[type="file"] >> nth=0', join(root, 'dev', 'ux-tmp', 'tower-light.png'));
  await page.waitForSelector('.asset-card', { timeout: 8000 });
  await page.waitForTimeout(400);
  await shot('p2-asset-uploaded');
});
await step('p2-asset-detail', async () => {
  await page.click('.asset-card >> nth=0');
  await page.waitForTimeout(400);
  const nameInput = page.locator('.assets-layout input.input').first();
  await nameInput.fill('塔顶灯特写');
  await nameInput.blur().catch(() => {});
  const tagInput = page.locator('.assets-layout input.input').nth(1);
  await tagInput.fill('夜景，灯');
  await tagInput.blur().catch(() => {});
  await page.waitForTimeout(400);
  await shot('p2-asset-detail');
  await saveWait();
});
await step('p2-firstframe-pick', async () => {
  await view('画布');
  const chip = page.locator('[data-kind="board"] .frame-chip').first();
  if (await chip.count()) {
    await chip.click();
    await page.waitForSelector('.pop .picker');
    await page.click('.pop .picker .menu-item >> nth=0');
    await page.waitForTimeout(400);
    await shot('p2-firstframe');
  } else say({ note: 'no board frame chip on canvas' });
});
await step('p2-bible', async () => {
  await view('设定');
  await page.waitForTimeout(300);
  await page.click('button:has-text("新增人物")');
  await page.waitForSelector('.entity-card');
  const name = page.locator('.entity-card input.entity-name').first();
  await name.fill('陈默');
  await name.blur().catch(() => {});
  const look = page.locator('.entity-card .entity-field .textarea').first();
  await look.fill('五十岁，灰白胡茬，常穿褪色的藏青雨衣。');
  await look.blur().catch(() => {});
  await page.click('button:has-text("新增地点")');
  await page.waitForTimeout(300);
  const locCards = page.locator('.entity-card');
  const locCard = locCards.nth(await locCards.count() - 1);
  await locCard.locator('input.entity-name').fill('南港码头');
  await locCard.locator('input.entity-name').blur().catch(() => {});
  await page.waitForTimeout(400);
  await shot('p2-bible');
  await saveWait();
});
await step('p2-bible-place', async () => {
  await page.click('.entity-card:last-of-type button:has-text("放到画布")').catch(async () => {
    await page.locator('button:has-text("放到画布")').last().click();
  });
  await page.waitForTimeout(700);
  await shot('p2-bible-place');
});
await step('p2-project-info', async () => {
  await page.click('.topbar .tb-btn >> nth=0');
  await page.waitForSelector('.menu');
  await page.click('.menu button:has-text("项目信息")');
  await page.waitForSelector('.modal');
  await shot('p2-project-info');
  await modalBtn('完成');
  await ensureNoModal();
});
await step('p2-episode-menu', async () => {
  await ensureNoModal();
  await page.click('.topbar .tb-btn >> nth=1');
  await page.waitForSelector('.menu');
  await shot('p2-episode-menu');
  await page.click('.menu button:has-text("加一集")');
  await page.waitForTimeout(800);
  await saveWait();
  // does 加一集 switch to the new episode?
  const active = await text('.topbar .tb-btn >> nth=1');
  say({ activeEpisodeAfterAdd: active.slice(0, 16) });
  await shot('p2-episode2');
});
await step('p2-episode-switch', async () => {
  await page.click('.topbar .tb-btn >> nth=1');
  await page.waitForSelector('.menu');
  await page.click('.menu .menu-item >> nth=1'); // the second episode in the list
  await page.waitForTimeout(800);
  const active = await text('.topbar .tb-btn >> nth=1');
  say({ activeEpisodeAfterSwitch: active.slice(0, 16) });
  await shot('p2-episode-switched');
});
await step('p2-episode2-framework', async () => {
  await view('结构板');
  await page.click('button:has-text("套用到本集")');
  await page.waitForTimeout(800);
  await shot('p2-ep2-framework');
});
await step('p2-episode2-delete-noconfirm', async () => {
  await page.click('.topbar .tb-btn >> nth=1');
  await page.waitForSelector('.menu');
  await page.click('.menu button:has-text("删除本集")');
  await page.waitForTimeout(400);
  const modalUp = await page.locator('.modal').count();
  say({ confirmDialogShown: !!modalUp });
  await shot('p2-episode-deleted');
  await ensureNoModal();
  await saveWait();
  const active = await text('.topbar .tb-btn >> nth=1');
  say({ activeEpisodeAfterDelete: active.slice(0, 16) });
});

// ============================================================= p3 settings
await step('p3-settings-ai', async () => {
  await closePop();
  await ensureNoModal();
  await page.click('.topbar button[title="设置与自定义"]');
  await page.waitForSelector('.settings-nav');
  await shot('p3-settings-ai');
});
await step('p3-settings-duration', async () => {
  await page.click('.settings-nav button:has-text("本项目的时长")');
  await page.waitForTimeout(300);
  const maxShot = page.locator('.settings-body .field:has-text("单镜上限") input');
  await maxShot.fill('8');
  await maxShot.blur().catch(() => {});
  await page.waitForTimeout(500);
  await shot('p3-settings-duration');
  await saveWait();
});
await step('p3-settings-presets', async () => {
  await page.click('.settings-nav button:has-text("时长预设")');
  await page.click('button:has-text("新增预设")');
  await page.waitForTimeout(300);
  const row = page.locator('.edit-row').last();
  await row.locator('input').first().fill('一拍快剪');
  await row.locator('input').first().blur().catch(() => {});
  await shot('p3-presets-added');
  await row.locator('button[title="删除预设"]').click();
  await page.waitForTimeout(300);
  await shot('p3-presets-removed');
});
await step('p3-settings-columns', async () => {
  await page.click('.settings-nav button:has-text("分镜列")');
  await page.waitForTimeout(200);
  await shot('p3-settings-columns');
  const rowByLabel = async (label) => {
    const idx = await page.locator('.settings-body .edit-row').evaluateAll((rows, lb) => rows.findIndex((r) => [...r.querySelectorAll('input')].some((i) => i.value === lb)), label);
    if (idx < 0) throw new Error(`column row ${label} not found`);
    return page.locator('.settings-body .edit-row').nth(idx);
  };
  const row = await rowByLabel('转场');
  await row.locator('input[type="checkbox"]').click();
  await page.waitForTimeout(300);
  await shot('p3-columns-toggled');
  await row.locator('input[type="checkbox"]').click();
  await page.waitForTimeout(200);
  const ff = await rowByLabel('首帧');
  await ff.locator('input[type="checkbox"]').click(); // leave 首帧 on so the picker is reachable
  await page.waitForTimeout(400);
});
await step('p3-firstframe-pick', async () => {
  await page.click('.topbar button[title="设置与自定义"]'); // leave settings so the dock comes back
  await page.waitForTimeout(300);
  await view('分镜表');
  const chip = page.locator('.frame-chip').first();
  if (await chip.count()) {
    await chip.click();
    await page.waitForSelector('.pop .picker');
    await shot('p3-firstframe-picker');
    await page.click('.pop .picker .menu-item >> nth=0');
    await page.waitForTimeout(500);
    await shot('p3-firstframe-set');
    await closePop();
  } else say({ note: 'no frame chip even after enabling 首帧 column' });
});
await step('p3-settings-blocktypes', async () => {
  await page.click('.settings-nav button:has-text("积木类型")');
  await page.click('button:has-text("新增类型")');
  await page.waitForTimeout(300);
  const row = page.locator('.edit-row').last();
  await row.locator('input').nth(1).fill('心声');
  await row.locator('input').nth(1).blur().catch(() => {});
  await shot('p3-blocktype-added');
  await row.locator('button[title="删除类型"]').click();
  await page.waitForTimeout(300);
  await shot('p3-blocktype-removed');
});
await step('p3-settings-vocab', async () => {
  await page.click('.settings-nav button:has-text("词表")');
  const f = page.locator('.settings-body .field', { hasText: '景别' }).locator('input');
  const v0 = await f.inputValue();
  await f.fill(v0 + '，大特写');
  await f.blur().catch(() => {});
  await page.waitForTimeout(500);
  await shot('p3-settings-vocab');
});
await step('p3-settings-prompts', async () => {
  await page.click('.settings-nav button:has-text("提示词模板")');
  await page.waitForTimeout(400);
  await shot('p3-settings-prompts');
});
await step('p3-settings-frameworks', async () => {
  await page.click('.settings-nav button:has-text("结构模板")');
  await page.fill('.settings-body input.input >> nth=0', '五拍短剧');
  await page.fill('.settings-body .textarea', '开场钩子:10:三秒抓住人\n第一转折:35:误会加深\n低谷:60:主角跌到底\n反击:80:绝地翻盘\n收尾:100:余韵');
  await page.click('button:has-text("新建模板")');
  await page.waitForTimeout(500);
  await shot('p3-settings-frameworks');
});
await step('p3-settings-storage', async () => {
  await page.click('.settings-nav button:has-text("存储")');
  await page.waitForTimeout(300);
  await shot('p3-settings-storage');
});
await step('p3-settings-snapshots', async () => {
  await page.click('.settings-nav button:has-text("快照")');
  await page.fill('.snap-note', '体检前存档');
  await page.click('button:has-text("新建快照")');
  await page.waitForTimeout(700);
  await shot('p3-snapshots-created');
  const restore = page.locator('button:has-text("恢复")').first();
  if (await restore.count()) {
    await restore.click();
    await page.waitForSelector('.modal');
    await shot('p3-snapshot-restore-confirm');
    await modalBtn('恢复');
    await page.waitForTimeout(600);
  }
});
await step('p3-settings-about', async () => {
  await page.click('.settings-nav button:has-text("关于")');
  await page.waitForTimeout(300);
  await shot('p3-settings-about');
});
await step('p3-back-to-canvas', async () => {
  await page.click('.topbar button[title="设置与自定义"]');
  await page.waitForTimeout(400);
  await shot('p3-back-canvas');
});

// ============================================================= p4 AI flows (configure fake, reload)
await step('p4-config-fake', async () => {
  const r = await rpc('config.save', { patch: { ai: { activeProviderId: 'fake', providers: { fake: { label: 'Fake', baseUrl: 'http://127.0.0.1:17896', model: 'fake-model', apiKey: 'x' } } } } });
  if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 100));
  await gotoPanel();
  await page.waitForSelector('.canvas');
});
await step('p4-ai-write-episode', async () => {
  await view('剧本页');
  await page.click('.dock button[title="让 AI 规划结构、写出整集"]');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(300);
  await shot('p4-console-modal');
  await page.click('.modal button:has-text("生成草稿")');
  await page.waitForTimeout(200);
  await shot('p4-ai-generating');
  await page.waitForSelector('.modal .console-out', { timeout: 9000 });
  await shot('p4-ai-draft');
  const head = await text('.modal .console-out h4');
  say({ draftSummary: head.slice(0, 50) });
  const applyBtn = page.locator('.modal button:has-text("应用")').first();
  const applyLabel = (await applyBtn.textContent())?.trim();
  say({ applyButtonLabel: applyLabel });
  await applyBtn.click();
  await page.waitForTimeout(800);
  await shot('p4-ai-applied');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const n0 = await page.locator('.scene-art').count();
  await page.click('.dock button[title="撤销 (Ctrl+Z)"]').catch(async () => page.keyboard.press('Control+z'));
  await page.waitForTimeout(600);
  const n1 = await page.locator('.scene-art').count();
  say({ scenesAfterApply: n0, scenesAfterUndo: n1 });
  await shot('p4-ai-undone');
  await saveWait();
});
await step('p4-ai-breakdown', async () => {
  await view('分镜表');
  const shots0 = await page.locator('tr[data-shot]').count();
  await page.click('.dock button[title="让 AI 给还没拆的场次拆分镜"]');
  await page.waitForSelector('.modal');
  const gen = page.locator('.modal button:has-text("生成草稿")');
  if (await gen.count()) {
    await gen.click();
    await page.waitForSelector('.modal .console-out', { timeout: 9000 });
    await shot('p4-breakdown-draft');
    await page.locator('.modal button:has-text("应用")').first().click();
    await page.waitForTimeout(700);
  }
  await page.keyboard.press('Escape');
  const shots1 = await page.locator('tr[data-shot]').count();
  say({ shots0, shots1 });
  await shot('p4-breakdown-applied');
  await saveWait();
});

// ============================================================= p5 narrow 420x800
await step('p5-setup', async () => {
  await ensureNoModal();
  await page.setViewportSize({ width: 420, height: 800 });
  await gotoPanel();
});
await step('p5-canvas', async () => {
  await page.click('.zoom .icon-btn[title="适配画布 (0)"]').catch(() => {});
  await page.waitForTimeout(600);
  await shot('p5-narrow-canvas');
});
await step('p5-views', async () => {
  await view('剧本页');
  await shot('p5-narrow-script');
  await view('分镜表');
  await shot('p5-narrow-board');
  await view('结构板');
  await shot('p5-narrow-structure');
});
await step('p5-scene-modal', async () => {
  await view('画布');
  await page.click('.zoom .icon-btn[title="适配画布 (0)"]').catch(() => {});
  await page.waitForTimeout(500);
  const card = page.locator('[data-kind="scene"]').first();
  await card.scrollIntoViewIfNeeded().catch(() => {});
  await page.locator('[data-kind="scene"] button[title="卡片菜单"]').first().click({ timeout: 2500 }).catch(async () => {
    await page.locator('[data-kind="scene"] button[title="卡片菜单"]').first().dispatchEvent('click');
  });
  await page.waitForSelector('.pop .menu', { timeout: 3000 });
  await page.click('.pop .menu button:has-text("展开专注编辑")');
  await page.waitForSelector('.modal');
  await page.waitForTimeout(400);
  await shot('p5-narrow-scene-modal');
  await ensureNoModal();
});
await step('p5-export-dialog', async () => {
  await page.click('.dock button[title="导出剧本与分镜"]').catch(() => {});
  await page.waitForSelector('.modal', { timeout: 3000 });
  await shot('p5-narrow-export');
  await ensureNoModal();
});
await step('p5-settings', async () => {
  await page.click('.topbar button[title="设置与自定义"]');
  await page.waitForTimeout(400);
  await shot('p5-narrow-settings-ai');
});
await step('p5-narrow-welcome', async () => {
  await rpc('projects.close', {});
  await gotoPanel();
  await page.waitForSelector('.welcome');
  await page.click('button:has-text("新建 / 打开项目")');
  await page.waitForSelector('.modal');
  await shot('p5-narrow-project-dialog');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
});

// ============================================================= p6 wide 1200x800
await step('p6-wide', async () => {
  const open = await rpc('projects.list', {});
  const p = [...(open.projects ?? [])].reverse().find((x) => x.name.includes('山雨') || x.title?.includes('山雨')) ?? open.projects?.[0];
  await rpc('projects.open', { path: p.path });
  await page.setViewportSize({ width: 1200, height: 800 });
  await gotoPanel();
  await page.waitForSelector('.canvas');
  await page.click('.zoom .icon-btn[title="适配画布 (0)"]').catch(() => {});
  await page.waitForTimeout(500);
  await shot('p6-wide-canvas');
  await view('剧本页');
  await shot('p6-wide-script');
  await view('结构板');
  await shot('p6-wide-structure');
  await view('分镜表');
  await shot('p6-wide-board');
});

// ============================================================= p7 dark mode 560x900
await step('p7-dark', async () => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 560, height: 900 });
  await gotoPanel();
  await page.waitForSelector('.canvas');
  await view('画布');
  await page.click('.zoom .icon-btn[title="适配画布 (0)"]').catch(() => {});
  await page.waitForTimeout(500);
  await shot('p7-dark-canvas');
  await view('剧本页');
  await shot('p7-dark-script');
  await view('分镜表');
  await shot('p7-dark-board');
  await view('素材');
  await shot('p7-dark-assets');
  await page.click('.topbar button[title="设置与自定义"]');
  await page.waitForTimeout(300);
  await shot('p7-dark-settings');
  await page.emulateMedia({ colorScheme: 'light' });
});

say({ pageErrors: pageErrors.slice(0, 6), errorCount: pageErrors.length });
await browser.close();
