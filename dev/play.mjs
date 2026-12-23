// Exploratory drives of the panel against the real web-mode server, one scenario per run.
//   PLAY_URL="http://127.0.0.1:17897/#k=..." NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/play.mjs <scenario> [width] [height]
// The server (dist/server.mjs --web) and dev/fake-ai.mjs are expected to be running already; project state
// lives in that server's workspace, so scenarios can build on each other.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));

const url = process.env.PLAY_URL;
if (!url) {
  console.error('PLAY_URL is required (the panel URL printed by the server)');
  process.exit(2);
}
const token = new URL(url).hash.slice(3);
const [name = 'welcome', width = '560', height = '900'] = process.argv.slice(2);
const W = Number(width);
const H = Number(height);

const rpc = async (method, params = {}) =>
  (
    await fetch(`http://127.0.0.1:${new URL(url).port}/api/${method}`, {
      method: 'POST',
      headers: { 'x-storydesk-key': token, 'content-type': 'application/json' },
      body: JSON.stringify(params),
    })
  ).json();
const say = (o) => console.log(JSON.stringify(o));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(5000);
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
await mkdir(join(root, 'dev', 'shots'), { recursive: true });
const shot = async (n) => page.screenshot({ path: join(root, 'dev', 'shots', `play-${name}-${n}-${W}.png`) });

/** compact map of what is clickable / editable inside `selector` (default: open popovers and dialogs), to find selectors without reading source */
const outline = async (label, selector = '.pop, .modal') =>
  say({
    outline: label,
    ...(await page.evaluate(
      (sel) => ({
        text: [...document.querySelectorAll(sel)].map((el) => el.innerText.replace(/\s+/g, ' ').slice(0, 260)).filter(Boolean).slice(0, 3),
        buttons: [...document.querySelectorAll(`${sel} button`)]
          .filter((b) => b.offsetParent !== null)
          .map((b) => (b.title || b.innerText.trim() || b.className).replace(/\s+/g, ' ').slice(0, 18))
          .filter(Boolean)
          .slice(0, 40),
        fields: [...document.querySelectorAll(`${sel} input, ${sel} textarea, ${sel} select`)]
          .filter((b) => b.offsetParent !== null)
          .map((b) => `${b.tagName.toLowerCase()}[${(b.className || '').split(' ')[0]}] ${(b.placeholder || b.title || '').slice(0, 10)} = ${String(b.value ?? '').slice(0, 14)}`)
          .slice(0, 12),
      }),
      selector,
    )),
  });
const waitSaved = async () => {
  await page.waitForFunction(() => document.querySelector('.save-state')?.classList.contains('is-saved'), null, { timeout: 6000 });
  await page.waitForTimeout(250);
};
const go = async (path) => {
  if (path) await rpc('projects.open', { path });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 15000 });
  await page.waitForTimeout(450);
};
const fresh = async (title) => {
  const r = await rpc('projects.create', { name: title, title });
  await go(r.path);
  return r;
};
const projectOf = async (path) => JSON.parse(await (await import('node:fs/promises')).readFile(path, 'utf8'));

const scenarios = {
  async welcome() {
    await rpc('projects.close', {});
    await go();
    await page.waitForSelector('.welcome');
    await shot('1-welcome');
    await page.click('button:has-text("新建 / 打开项目")');
    await page.waitForSelector('.modal');
    await shot('2-dialog');
    await outline('project dialog');
    await page.fill('.modal input', '雨夜测试片');
    await page.click('.modal button:has-text("新建")');
    await page.waitForSelector('.canvas', { timeout: 8000 });
    await page.waitForTimeout(400);
    const boot = await rpc('overview.get', {});
    say({ step: 'created', path: boot.path, title: boot.project?.title });
    await shot('3-empty-canvas');
    await outline('empty canvas');
  },

  async build() {
    const r = await rpc('bootstrap', {});
    await go(r.active?.path ?? r.projects?.[0]?.path);
    await page.waitForSelector('.canvas');
    await page.dblclick('.canvas', { position: { x: 300, y: 520 } });
    await page.waitForSelector('.add-menu');
    await outline('add menu');
    await page.click('.add-menu button:has-text("场次")');
    await page.waitForSelector('.node[data-kind="scene"]');
    await page.waitForTimeout(400);
    await shot('1-scene');
    await outline('scene card');
  },

  /** the shipped sample, opened in the panel */
  async sample() {
    const r = await rpc('sample.load', {});
    await go(r.path);
    await page.waitForSelector('.node[data-kind="scene"]');
    await page.click('.zoom .icon-btn[title^="适配画布"]');
    await page.waitForTimeout(300);
    return r.path;
  },

  async canvas() {
    const path = await scenarios.sample();
    const count = (sel) => page.locator(sel).count();
    const scene1 = page.locator('.node[data-kind="scene"]').nth(0);
    const before = await count('.node[data-kind="scene"] .block');

    // write at the end of scene 1: Enter opens a new block, Tab changes its type, pick a speaker, type dialogue
    const last = scene1.locator('.block .block-text').last();
    await last.click();
    await last.press('End');
    await last.type('她抬头看塔。');
    await last.press('Enter');
    await page.waitForTimeout(150);
    const afterEnter = await count('.node[data-kind="scene"] .block');
    const focused = await page.evaluate(() => document.activeElement?.className ?? '');
    say({ debug: 'after Enter', afterEnter, focused, sameNode: await page.evaluate(() => document.activeElement?.closest('.block') !== null) });
    await page.keyboard.type('是谁在上面？');
    // Tab cycles the block type (Shift+Tab goes the other way): step until this block is a dialogue line
    let tabs = 0;
    for (; tabs < 5; tabs++) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(90);
      if (await page.evaluate(() => document.activeElement?.closest('.block')?.classList.contains('is-dialogue'))) break;
    }
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(90);
    const shiftTabType = await page.evaluate(() => document.activeElement?.closest('.block')?.querySelector('.tag')?.textContent ?? '');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(90);
    say({ debug: 'tab cycling', tabs, shiftTabType });
    await scene1.locator('.block.is-dialogue .speaker').last().click();
    await page.waitForSelector('.pop');
    await shot('1-speaker-picker');
    await outline('speaker picker');
    await page.click('.pop button:has-text("小满")');
    await waitSaved();
    const disk = await projectOf(path);
    const ep = disk.episodes[0];
    const s1 = disk.scenes[ep.scenes[0]];
    const newBlocks = s1.blocks.slice(-2).map((b) => `${b.type}|${b.speaker ?? ''}${b.speakerLabel ?? ''}|${b.text}`);
    say({ step: 'typing flow', blocksBefore: before, blocksAfterEnter: afterEnter, focusAfterEnter: focused, newBlocks, ok: afterEnter === before + 1 && newBlocks.some((b) => b.startsWith('dialogue|c_')) });

    // block "更多" menu and the card menu: what do they offer?
    await scene1.locator('.block .acts button[title="更多"]').first().click({ force: true });
    await page.waitForSelector('.pop');
    await outline('block more menu');
    await page.keyboard.press('Escape');
    await scene1.locator('.node-head button[title="卡片菜单"]').click();
    await page.waitForSelector('.pop');
    await outline('scene card menu');
    await page.keyboard.press('Escape');

    // link gesture: drag from the location card's out-port onto scene 3
    const wiresBefore = await count('path.wire.is-ref');
    const port = await page.locator('.node[data-kind="location"] .port.out').boundingBox();
    const target = await page.locator('.node[data-kind="scene"]').nth(2).locator('.node-head').boundingBox();
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 40, target.y + 12, { steps: 12 });
    await page.waitForTimeout(80);
    const tempDuring = await count('path.wire.is-temp');
    await shot('2-linking');
    await page.mouse.up();
    await page.waitForTimeout(350);
    const wiresAfter = await count('path.wire.is-ref');
    const d2 = await projectOf(path);
    const loc3 = d2.scenes[d2.episodes[0].scenes[2]].locationText;
    say({ step: 'link gesture', tempDuring, wiresBefore, wiresAfter, scene3Location: loc3, ok: tempDuring === 1 && wiresAfter === wiresBefore + 1 && loc3 === '南港码头' });
    await shot('3-linked');

    // remove a card from the canvas with Delete, bring it back with Ctrl+Z
    await page.locator('.node[data-kind="console"] .node-head').click();
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    const consoleGone = await count('.node[data-kind="console"]');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(350);
    const consoleBack = await count('.node[data-kind="console"]');
    const charactersOnDisk = Object.keys((await projectOf(path)).characters).length;
    say({ step: 'delete card + undo', consoleGone, consoleBack, charactersOnDisk, ok: consoleGone === 0 && consoleBack === 1 && charactersOnDisk === 2 });
  },

  async shots() {
    const path = await scenarios.sample();
    await page.click('.dock-btn[title="分镜表"]');
    await page.waitForSelector('.shots');
    const rows = () => page.locator('.shots tbody tr[data-shot]').count();
    const shotIds = () => page.evaluate(() => [...document.querySelectorAll('.shots tbody tr[data-shot]')].map((r) => r.getAttribute('data-shot')));
    const r0 = await rows();
    const ids0 = new Set(await shotIds());
    await page.click('.shots-wrap button:has-text("镜头")');
    await page.waitForTimeout(300);
    const r1 = await rows();
    // the row that just appeared (the add button belongs to scene 1's table)
    const newId = (await shotIds()).find((id) => !ids0.has(id));
    const row = page.locator(`.shots tbody tr[data-shot="${newId}"]`);
    await row.scrollIntoViewIfNeeded();
    await row.locator('textarea.cell').first().fill('小满的手握紧栏杆。');
    const dur = row.locator('.dur input');
    await dur.fill('8');
    await dur.press('Tab');
    await page.waitForTimeout(300);
    const over = await row.evaluate((el) => el.classList.contains('is-over'));
    await row.locator('textarea.cell').nth(1).fill('这里……就是外婆说的灯塔。');
    await row.locator('textarea.cell').nth(1).press('Tab');
    await waitSaved();
    const shown = { dur: await dur.inputValue(), visual: await row.locator('textarea.cell').first().inputValue() };
    await row.scrollIntoViewIfNeeded();
    await shot('1-over-limit');
    // split it with the scissors — below 760px the row's inline actions live behind its ⋯ menu
    if (await row.locator('button[title="拆成两镜"]').isVisible()) {
      await row.locator('button[title="拆成两镜"]').click();
    } else {
      await row.locator('button[title="镜头操作"]').click();
      await page.waitForSelector('.pop');
      await page.click('.pop button:has-text("拆分镜头")');
    }
    await page.waitForSelector('.pop');
    await shot('2-split-popover');
    await page.click('.pop button:has-text("拆分")');
    await page.waitForTimeout(400);
    const r2 = await rows();
    await waitSaved();
    const disk = await projectOf(path);
    const durations = Object.values(disk.shots).map((s) => s.duration).sort((a, b) => a - b);
    say({ step: 'shots', rows: [r0, r1, r2], overLimitFlagged: over, shown, durations, max: disk.settings.maxShotSeconds, ok: r1 === r0 + 1 && over && r2 === r1 + 1 && shown.dur === '8' && durations.every((d) => d <= disk.settings.maxShotSeconds) });
    await shot('3-after-split');
  },

  async ai() {
    const path = await scenarios.sample();
    // no provider yet: the console must say so and point at the settings instead of failing silently
    await page.click('.dock-btn[title="剧本页"]');
    await page.click('.dock-btn[title^="让 AI 规划结构"]');
    await page.waitForSelector('.modal');
    await outline('console, no AI');
    await shot('1-console-no-ai');
    await page.keyboard.press('Escape');
    await rpc('config.save', { patch: { ai: { activeProviderId: 'fake', providers: { fake: { label: 'Fake', baseUrl: 'http://127.0.0.1:17896', model: 'fake-model', apiKey: 'x' } } } } });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.topbar');
    await page.waitForTimeout(400);
    await page.click('.dock-btn[title="剧本页"]');
    await page.click('.dock-btn[title="分镜表"]');
    await page.click('.dock-btn[title^="让 AI 给还没拆的场次拆分镜"]');
    await page.waitForSelector('.modal');
    await outline('console, breakdown');
    await page.click('.modal button:has-text("生成草稿")');
    await page.waitForSelector('.modal button:has-text("应用")', { timeout: 15000 });
    await page.waitForTimeout(300);
    await outline('draft preview');
    await shot('2-draft');
    const shotsBefore = Object.keys((await projectOf(path)).shots).length;
    await page.click('.modal button:has-text("应用")');
    await page.waitForTimeout(600);
    const disk = await projectOf(path);
    const shotsAfter = Object.keys(disk.shots).length;
    const appliedText = Object.values(disk.shots).some((s) => s.visual.includes('雨顺着灯罩滑落'));
    await shot('3-applied');
    // applied means undoable
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(600);
    const afterUndo = Object.keys((await projectOf(path)).shots).length;
    await outline('console after apply');
    say({ step: 'ai draft', shotsBefore, shotsAfter, appliedText, afterUndo, ok: appliedText && shotsAfter === shotsBefore + 1 && afterUndo === shotsBefore });
  },
};

try {
  await scenarios[name]();
} catch (e) {
  await shot('FAIL');
  say({ failed: String(e.message).split('\n').slice(0, 4).join(' | ').slice(0, 500) });
}
say({ errors });
await browser.close();
