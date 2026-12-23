// Screenshot set for the step-by-step visual review of the panel.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/review.mjs <step> [tag] [only]
//   step: console | ...        tag: file prefix (default "r")        only: comma list of shot names to keep
// Needs the static server first: node dev/serve.mjs 17898
// Output: dev/shots/<tag>-<name>.png — close-ups are taken at 2x so 12px text stays readable.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const base = process.env.PLAY_URL ?? 'http://127.0.0.1:17898';
const [step = 'console', tag = 'r', only = ''] = process.argv.slice(2);
const outDir = join(root, 'dev', 'shots');
await mkdir(outDir, { recursive: true });
const want = (name) => !only || only.split(',').includes(name);
const errors = [];

const browser = await chromium.launch({ channel: 'msedge', headless: true });

/** open the mock panel in a fresh context; scale 2 for close-ups, 1 for whole views */
async function visit(opts = {}, fn) {
  if (typeof opts === 'function') [opts, fn] = [{}, opts];
  const { w = 1600, h = 900, scale = 1, noai = false, dark = false } = opts;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  if (dark) await page.emulateMedia({ colorScheme: 'dark' });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(5000);
  await page.goto(`${base}/?mock=1${noai ? '&noai=1' : ''}`, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.waitForTimeout(450);
  const path = (name) => join(outDir, `${tag}-${name}.png`);
  const api = {
    page,
    /** whole viewport */
    view: async (name) => (await page.screenshot({ path: path(name) }), path(name)),
    /** one element, enlarged by the context scale */
    close: async (name, selector) => (await page.locator(selector).first().screenshot({ path: path(name) }), path(name)),
    /** a box around every match of the selectors (Playwright locators, so `>> nth=` works), with padding */
    around: async (name, selectors, pad = 16) => {
      const boxes = [];
      for (const s of selectors) {
        const loc = page.locator(s);
        const n = Math.min(await loc.count(), 40);
        for (let i = 0; i < n; i++) {
          const b = await loc.nth(i).boundingBox();
          if (b && b.width > 1 && b.height > 1) boxes.push(b);
        }
      }
      if (!boxes.length) return null;
      const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
      const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
      const right = Math.min(page.viewportSize().width, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
      const bottom = Math.min(page.viewportSize().height, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
      await page.screenshot({ path: path(name), clip: { x, y, width: right - x, height: bottom - y } });
      return path(name);
    },
  };
  try {
    return await fn(api);
  } finally {
    await ctx.close();
  }
}

const dock = (page, title) => page.click(`.dock-btn[title="${title}"]`).then(() => page.waitForTimeout(350));
const fit = async (page) => {
  await dock(page, '画布');
  await page.click('.zoom .icon-btn[title^="适配画布"]');
  await page.waitForTimeout(350);
};
const openConsoleModal = (page) => page.click('.dock-btn[title="让 AI 规划结构、写出整集"]').then(() => page.waitForSelector('.modal .console'));

const steps = {
  /** 创作台: the dropdowns, the primary action, the no-AI state */
  async console() {
    await visit({ scale: 2 }, async ({ page, close, around }) => {
      await fit(page);
      const native = (await page.locator('.console select.select').count()) > 0;
      console.log(JSON.stringify({ zoom: (await page.locator('.zoom-value').innerText()).trim(), nativeSelect: native }));
      if (want('console-card')) console.log(await close('console-card', '.node[data-kind="console"]'));
      if (native) return;
      if (want('console-open')) {
        await page.click('.node[data-kind="console"] .sel');
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await around('console-open', ['.node[data-kind="console"]', '.pop.sel-pop']));
        await page.keyboard.press('Escape');
      }
      if (want('console-scene-open')) {
        // 场景医生 is the first scene-scoped skill: it brings up the second dropdown
        await page.click('.node[data-kind="console"] .sel');
        await page.click('.pop.sel-pop button:has-text("场景医生")');
        await page.locator('.node[data-kind="console"] .sel').nth(1).click();
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await around('console-scene-open', ['.node[data-kind="console"]', '.pop.sel-pop']));
        await page.keyboard.press('Escape');
      }
    });
    await visit(async ({ page, view }) => {
      if (!want('canvas-open-1x') || (await page.locator('.console select.select').count())) return;
      await fit(page);
      await page.click('.node[data-kind="console"] .sel');
      await page.waitForSelector('.pop.sel-pop');
      await page.waitForTimeout(250);
      console.log(await view('canvas-open-1x'));
    });
    // the modal twin at panel widths
    for (const w of [560, 420]) {
      if (!want(`console-modal-open-${w}`)) continue;
      await visit({ w, h: 900 }, async ({ page, view }) => {
        await dock(page, '剧本页');
        if ((await page.locator('.modal .console select.select').count())) return;
        await openConsoleModal(page);
        await page.click('.modal .console .sel');
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await view(`console-modal-open-${w}`));
      });
    }
    if (want('console-open-dark'))
      await visit({ scale: 2, dark: true }, async ({ page, around }) => {
        await fit(page);
        if (await page.locator('.console select.select').count()) return;
        await page.click('.node[data-kind="console"] .sel');
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await around('console-open-dark', ['.node[data-kind="console"]', '.pop.sel-pop']));
      });
    // no AI key yet
    await visit({ scale: 2, noai: true }, async ({ page, close }) => {
      if (!want('console-noai')) return;
      await fit(page);
      console.log(await close('console-noai', '.node[data-kind="console"]'));
    });
    await visit({ w: 560, h: 900, noai: true }, async ({ page, view }) => {
      if (!want('console-noai-modal-560')) return;
      await dock(page, '剧本页');
      await openConsoleModal(page);
      await page.waitForTimeout(300);
      console.log(await view('console-noai-modal-560'));
    });
  },

  /** 积木: block capsules, scene meta capsules, card tones, the AI buttons — in light and dark */
  async blocks() {
    await visit({ scale: 2 }, async ({ page, close, around }) => {
      await fit(page);
      if (want('scene-card')) console.log(await close('scene-card', '.node[data-kind="scene"]'));
      if (want('scene-menu')) {
        // the type menu of the first block: one dot per type
        await page.click('.node[data-kind="scene"] .block .tag');
        await page.waitForSelector('.pop .menu');
        await page.waitForTimeout(250);
        console.log(await around('scene-menu', ['.node[data-kind="scene"]', '.pop']));
        await page.keyboard.press('Escape');
      }
      if (want('scene-ai')) {
        // the ✧ menu in the card footer
        await page.click('.node[data-kind="scene"] .node-foot .icon-btn[title="AI"]');
        await page.waitForSelector('.pop .menu');
        await page.waitForTimeout(250);
        console.log(await around('scene-ai', ['.node[data-kind="scene"] .node-foot', '.pop']));
        await page.keyboard.press('Escape');
      }
    });
    await visit({ scale: 2 }, async ({ page, close }) => {
      if (!want('scene-card-3') && !want('scene-hover')) return;
      await fit(page);
      // the third scene wears every capsule colour: 动作 音乐 对白 字卡 转场
      if (want('scene-card-3')) console.log(await close('scene-card-3', '.node[data-kind="scene"] >> nth=2'));
      if (want('scene-hover')) {
        // the row under the pointer: its grey wash, grip and actions
        const card = '.node[data-kind="scene"] >> nth=0';
        await page.locator(`${card} >> .block >> nth=1`).hover();
        await page.waitForTimeout(250);
        console.log(await close('scene-hover', card));
      }
    });
    await visit(async ({ page, view }) => {
      if (!want('canvas')) return;
      await fit(page);
      console.log(await view('canvas'));
    });
    await visit(async ({ page, view }) => {
      if (!want('script')) return;
      await dock(page, '剧本页');
      console.log(await view('script'));
    });
    await visit({ scale: 2 }, async ({ page, close }) => {
      if (!want('script-scene')) return;
      await dock(page, '剧本页');
      console.log(await close('script-scene', 'article.scene-art'));
    });
    await visit(async ({ page, view }) => {
      if (!want('bible')) return;
      await dock(page, '设定');
      console.log(await view('bible'));
    });
    await visit({ scale: 2, dark: true }, async ({ page, close }) => {
      if (!want('scene-card-dark')) return;
      await fit(page);
      console.log(await close('scene-card-dark', '.node[data-kind="scene"]'));
    });
  },

  /** 画布: wires, ports, the selected card's wiring, long text, semantic zoom, the tip bar, the bars */
  async canvas() {
    const scene = (i) => `.node[data-kind="scene"] >> nth=${i}`;
    // after 适配 in 1800×1400 the sample sits at 70%; 回到 100% then shows world x ≈ 390–2190,
    // y ≈ −40–1360: two whole scenes, their boards and the 设定库 row — every kind of wire
    const at100 = async (page) => {
      await fit(page);
      await page.click('.zoom-value');
      await page.waitForTimeout(300);
    };
    /** pan by dragging a stretch of empty canvas (below the 地点 card at 100%) */
    const pan = async (page, dy) => {
      await page.mouse.move(1500, 1300);
      await page.mouse.down();
      await page.mouse.move(1500, 1300 + dy, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(250);
    };
    const LONG = '雨下了整整七天，南港的船都不敢出海。小满把信纸贴在胸口，沿着湿滑的跳板往灯塔走，越走越觉得那封信在发烫。她想起外婆说过，灯亮着就有人回家，可她从没问过，要是灯灭了呢？海风把雨衣掀得猎猎作响，远处的汽笛又响了一声。';

    await visit(async ({ page, view }) => {
      if (!want('cv-full')) return;
      await fit(page);
      console.log(await view('cv-full'));
    });
    await visit({ w: 1800, h: 1400 }, async ({ page, view }) => {
      if (!want('cv-sel')) return;
      await at100(page);
      await page.locator('.node[data-kind="scene"] .node-head >> nth=2').click({ position: { x: 200, y: 30 } });
      await page.waitForTimeout(300);
      console.log(await view('cv-sel'));
    });
    await visit({ w: 1800, h: 1400, scale: 2 }, async ({ page, around, close }) => {
      await at100(page);
      if (want('cv-port')) {
        await page.locator('.node[data-kind="scene"] .port.out >> nth=1').hover();
        await page.waitForTimeout(250);
        console.log(await around('cv-port', ['.node[data-kind="scene"] .node-head >> nth=1'], 22));
        await page.mouse.move(1500, 1300);
      }
      if (want('cv-wire')) console.log(await around('cv-wire', [scene(1), '.node[data-kind="character"] >> nth=1'], 60));
      if (want('cv-hover')) {
        await page.locator('.node[data-kind="scene"] .node-head >> nth=1').hover({ position: { x: 160, y: 30 } });
        await page.waitForTimeout(300);
        console.log(await around('cv-hover', [scene(1)], 14));
        await page.mouse.move(1500, 1300);
        await page.waitForTimeout(300);
        console.log(await around('cv-hover-off', [scene(1)], 14));
      }
      if (want('cv-bar-top')) {
        await pan(page, -250);
        console.log(await around('cv-bar-top', ['.topbar'], 44));
      }
      if (want('cv-bar-dock')) {
        if (!want('cv-bar-top')) await pan(page, -250);
        await pan(page, 440);
        console.log(await around('cv-bar-dock', ['.dock'], 56));
      }
      if (want('cv-clamp')) {
        const text = page.locator(`${scene(1)} >> textarea.block-text >> nth=0`);
        await text.fill(LONG);
        await text.hover();
        await page.waitForTimeout(200);
        console.log(await close('cv-clamp-open', scene(1)));
        await page.evaluate(() => document.activeElement?.blur());
        await page.mouse.move(1500, 1300);
        await page.waitForTimeout(300);
        console.log(await close('cv-clamp', scene(1)));
      }
    });
    for (const [name, w, h] of [['cv-420', 420, 800], ['cv-560', 560, 800]]) {
      await visit({ w, h }, async ({ page, view }) => {
        if (!want(name)) return;
        await fit(page);
        console.log(await view(name));
      });
    }
    await visit({ scale: 2 }, async ({ page, around }) => {
      if (!want('cv-far-close') && !want('cv-far-sel')) return;
      await fit(page);
      await page.click('.zoom .icon-btn[title="缩小 (-)"]'); // 61% → 51%
      await page.waitForTimeout(300);
      if (want('cv-far-close')) console.log(await around('cv-far-close', ['.node[data-kind="scene"]'], 12));
      if (want('cv-far-sel')) {
        await page.locator('.node[data-kind="scene"] .node-head >> nth=1').hover({ position: { x: 200, y: 26 } });
        await page.waitForTimeout(250);
        console.log(await around('cv-far-sel', ['.node[data-kind="scene"] >> nth=1'], 12));
      }
    });
    await visit({ w: 1800, h: 1400, scale: 2 }, async ({ page, close }) => {
      if (!want('cv-scroll')) return;
      await at100(page);
      // shrink the second board card by its corner handle: its table now scrolls inside, without a scrollbar
      const handle = page.locator('.node[data-kind="board"] >> nth=1 >> .resize');
      const hb = await handle.boundingBox();
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
      await page.mouse.down();
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 110, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(300);
      await page.mouse.move(1250, 900);
      await page.mouse.wheel(0, 200);
      await page.waitForTimeout(300);
      console.log(await close('cv-scroll', '.node[data-kind="board"] >> nth=1'));
    });
    // the cards the sample lacks — a note and an image asset — zoomed out past the semantic-zoom line
    await visit({ w: 1800, h: 1400, scale: 2 }, async ({ page, around }) => {
      if (!want('cv-far-other')) return;
      await at100(page);
      await page.mouse.dblclick(1500, 1100);
      await page.waitForSelector('.add-menu');
      await page.click('.add-menu .menu-item:has-text("便签")');
      await page.waitForSelector('.node[data-kind="note"]');
      await page.locator('.node[data-kind="note"] .note-text').fill('灯塔的灯每夜都要有人点。\n第二行：外婆的接班人。');
      await page.evaluate(() => document.activeElement?.blur());
      await page.mouse.dblclick(1500, 900);
      await page.waitForSelector('.add-menu');
      await page.click('.add-menu .menu-item:has-text("素材")');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.add-menu .menu-item:has-text("导入素材")')]);
      await chooser.setFiles(join(outDir, 'b4-cv-port.png'));
      await page.waitForSelector('.node[data-kind="asset"] .asset-preview img');
      await page.waitForTimeout(500);
      for (let i = 0; i < 4 && parseFloat(await page.locator('.zoom-value').innerText()) >= 65; i++) await page.click('.zoom .icon-btn[title="缩小 (-)"]');
      await page.waitForTimeout(400);
      console.log(await around('cv-far-other', ['.node[data-kind="note"]', '.node[data-kind="asset"]'], 20));
    });
    await visit(async ({ page, around }) => {
      if (!want('cv-script-bar')) return;
      await dock(page, '剧本页');
      await page.mouse.move(800, 500);
      await page.mouse.wheel(0, 160);
      await page.waitForTimeout(300);
      console.log(await around('cv-script-bar', ['.topbar'], 36));
    });
    await visit(async ({ page, around }) => {
      if (!want('cv-settings-bar')) return;
      await page.click('.topbar button[title="设置与自定义"]');
      await page.waitForSelector('.settings-body');
      await page.mouse.move(800, 500);
      await page.mouse.wheel(0, 420);
      await page.waitForTimeout(300);
      console.log(await around('cv-settings-bar', ['.topbar'], 36));
    });
    await visit({ dark: true }, async ({ page, view }) => {
      if (!want('cv-dark')) return;
      await at100(page);
      console.log(await view('cv-dark'));
    });
  },

  /** 画布, by the numbers: what the wires, ports, zoom levels, tip bar and bars actually compute to */
  async canvasFlow() {
    const read = (page) =>
      page.evaluate(() => {
        const box = (sel) => {
          const el = document.querySelector(sel);
          return el ? el.getBoundingClientRect().width : null;
        };
        const wires = [...document.querySelectorAll('path.wire')];
        const style = (sel, prop) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el)[prop] : null;
        };
        const scene = '.node[data-kind="scene"]';
        const out = {
          zoom: document.querySelector('.zoom-value')?.textContent,
          far: document.querySelector('.canvas')?.classList.contains('is-far'),
          wires: wires.length,
          wireWidths: [...new Set(wires.map((w) => getComputedStyle(w).strokeWidth))],
          lit: wires.filter((w) => w.classList.contains('is-lit')).length,
          dim: wires.filter((w) => w.classList.contains('is-dim')).length,
          port: box(`${scene} .port.out`),
          bodyDisplay: style(`${scene} .node-body`, 'display'),
          summaryDisplay: style(`${scene} .node-summary`, 'display'),
          scrollbar: style(`${scene} .node-body`, 'scrollbarWidth'),
          topbarBg: style('.topbar', 'backgroundColor'),
          topbarBlur: style('.topbar', 'backdropFilter'),
          dockBg: style('.dock', 'backgroundColor'),
          tip: !!document.querySelector('.canvas-hint'),
        };
        const first = document.querySelector(scene);
        out.transform = first ? getComputedStyle(first).transform : null;
        return out;
      });

    // 1. the fitted sample (61% in 1600×900) is below the semantic-zoom line: compact cards, thin wires
    let fitted;
    await visit(async ({ page }) => {
      await fit(page);
      fitted = await read(page);
    });
    // at 100% in 1800×1400 the whole first row is on screen: ports, selection, hover
    await visit({ w: 1800, h: 1400 }, async ({ page }) => {
      await fit(page);
      await page.click('.zoom-value');
      await page.waitForTimeout(300);
      const full = await read(page);
      // ports grow on hover
      const port = page.locator('.node[data-kind="scene"] .port.out >> nth=1');
      await port.hover();
      await page.waitForTimeout(250);
      const portHover = (await port.boundingBox()).width;
      // a selected card lights its own wires and dims the rest
      await page.locator('.node[data-kind="scene"] .node-head >> nth=2').click({ position: { x: 200, y: 30 } });
      await page.waitForTimeout(300);
      const selected = await read(page);
      // hover lift (the second scene: the first one is partly off-screen here)
      await page.mouse.move(1500, 1300);
      const card = page.locator('.node[data-kind="scene"] >> nth=1');
      await card.hover({ position: { x: 120, y: 400 } });
      await page.waitForTimeout(300);
      const hovered = await read(page);
      const hoveredTransform = await card.evaluate((el) => getComputedStyle(el).transform);
      console.log(JSON.stringify({ step: 'zoom, wires, ports, hover', fitted, full, portHover, selected, hoveredTransform, hoveredBody: hovered.bodyDisplay }));
    });

    // 2. long text: three lines at rest, the whole text while focused
    await visit({ w: 1800, h: 1400 }, async ({ page }) => {
      await fit(page);
      await page.click('.zoom-value');
      await page.waitForTimeout(300);
      const text = page.locator('.node[data-kind="scene"] >> nth=1 >> textarea.block-text >> nth=0');
      const sizes = async () => {
        const el = await text.elementHandle();
        return el.evaluate((t) => ({ client: t.clientHeight, scroll: t.scrollHeight, more: t.classList.contains('is-clamped'), lineHeight: parseFloat(getComputedStyle(t).lineHeight) }));
      };
      const short = await sizes();
      await text.fill('雨下了整整七天，南港的船都不敢出海。小满把信纸贴在胸口，沿着湿滑的跳板往灯塔走，越走越觉得那封信在发烫。她想起外婆说过，灯亮着就有人回家，可她从没问过，要是灯灭了呢？');
      const focused = await sizes();
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(200);
      const blurred = await sizes();
      await text.click();
      await page.keyboard.type('补充一句。');
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(200);
      const retyped = await sizes();
      console.log(JSON.stringify({ step: 'clamp', short, focused, blurred, retyped }));
    });

    // 4. a wire dragged from a card's port onto a scene card still links them
    await visit({ w: 1800, h: 1400 }, async ({ page }) => {
      await fit(page);
      await page.click('.zoom-value');
      await page.waitForTimeout(300);
      const count = (cls) => page.locator(`path.wire${cls}`).count();
      const before = { ref: await count('.is-ref'), all: await count('') };
      const port = await page.locator('.node[data-kind="character"] .port.out >> nth=1').boundingBox();
      // the first scene is half off-screen here: the visible right end of its header is the landing
      const head = await page.locator('.node[data-kind="scene"] .node-head >> nth=0').boundingBox();
      const land = { x: head.x + head.width - 30, y: head.y + 26 };
      await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
      await page.mouse.down();
      await page.mouse.move(land.x, land.y, { steps: 12 });
      await page.waitForTimeout(100);
      const during = await page.evaluate(() => ({ temp: document.querySelectorAll('path.wire.is-temp').length, targets: document.querySelectorAll('.node.is-link-target').length, hot: document.querySelectorAll('.port.is-hot').length }));
      await page.mouse.up();
      await page.waitForTimeout(400);
      const after = { ref: await count('.is-ref'), all: await count(''), temp: await count('.is-temp') };
      console.log(JSON.stringify({ step: 'link', before, during, after }));
    });

    // 3. the tip bar: 懂了 keeps it away; left alone it steps aside after three appearances
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`${base}/?mock=1`, { waitUntil: 'load' });
    await page.waitForSelector('.topbar', { timeout: 20000 });
    const shows = async () => (await page.locator('.canvas-hint').count()) > 0;
    const dockBtn = (title) => page.click(`.dock-btn[title="${title}"]`).then(() => page.waitForTimeout(250));
    const appearances = [await shows()];
    for (let i = 0; i < 4; i++) {
      await dockBtn('设定');
      await dockBtn('画布');
      appearances.push(await shows());
    }
    const stored = await page.evaluate(() => ({ ...localStorage }));
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.topbar', { timeout: 20000 });
    const afterReload = await shows();
    // 懂了 in a fresh profile
    const ctx2 = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const p2 = await ctx2.newPage();
    await p2.goto(`${base}/?mock=1`, { waitUntil: 'load' });
    await p2.waitForSelector('.canvas-hint', { timeout: 20000 });
    const geometry = await p2.evaluate(() => {
      const tip = document.querySelector('.canvas-hint').getBoundingClientRect();
      const dock = document.querySelector('.dock').getBoundingClientRect();
      const blur = getComputedStyle(document.querySelector('.canvas-hint')).backdropFilter;
      return { gap: Math.round(dock.top - tip.bottom), centreOffset: Math.round(tip.left + tip.width / 2 - innerWidth / 2), blur };
    });
    await p2.click('.canvas-hint .btn');
    await p2.waitForTimeout(150);
    const gone = (await p2.locator('.canvas-hint').count()) === 0;
    await ctx.close();
    await ctx2.close();
    console.log(JSON.stringify({ step: 'tip bar', appearances, stored, afterReload, geometry, goneAfterGotIt: gone }));
  },

  /** every view as it opens — the dock and the page-level actions of each (only: canvas, script, structure, board, assets, bible) */
  async views() {
    const list = [
      ['canvas', '画布'],
      ['script', '剧本页'],
      ['structure', '结构板'],
      ['board', '分镜表'],
      ['assets', '素材'],
      ['bible', '设定'],
    ];
    for (const [id, title] of list) {
      if (!want(id)) continue;
      await visit(async ({ page, view }) => {
        await dock(page, title);
        console.log(await view(`view-${id}`));
      });
    }
  },

  /** 字体与字阶: the views where the bundled fonts and the five steps show
   *  (only: f-topbar, f-cv-card, f-console-modal, f-script, f-script-head, f-script-card, f-structure, f-board, f-board-head, f-assets, f-bible, f-bible-close, f-settings, f-settings-close, f-modal, f-420-script, f-420-settings, f-dark-cv) */
  async fonts() {
    const at100 = async (page) => {
      await fit(page);
      await page.click('.zoom-value');
      await page.waitForTimeout(300);
    };
    const openSettings = async (page) => {
      await page.click('.topbar button[title="设置与自定义"]');
      await page.waitForSelector('.settings-nav');
      await page.waitForTimeout(300);
    };
    const openProjectDialog = async (page) => {
      await page.click('.topbar .tb-btn >> nth=0');
      await page.click('.menu-item:has-text("新建 / 打开项目")');
      await page.waitForSelector('.modal');
      await page.waitForTimeout(250);
    };
    await visit({ w: 1800, h: 1400, scale: 2 }, async ({ page, around, close }) => {
      if (want('f-topbar')) console.log(await around('f-topbar', ['.brand', '.budget', '.save-state'], 14));
      if (want('f-cv-card')) {
        await at100(page);
        console.log(await around('f-cv-card', ['.node[data-kind="scene"] >> nth=1'], 14));
      }
    });
    await visit({ w: 1280, h: 900, scale: 2 }, async ({ page, around, close }) => {
      if (want('f-console-modal')) {
        await dock(page, '剧本页');
        await openConsoleModal(page);
        await page.waitForTimeout(300);
        console.log(await around('f-console-modal', ['.modal'], 10));
        await page.keyboard.press('Escape');
      }
      if (want('f-script') || want('f-script-head') || want('f-script-card')) await dock(page, '剧本页');
      if (want('f-script')) await page.screenshot({ path: join(outDir, `${tag}-f-script.png`) });
      if (want('f-script-head')) console.log(await around('f-script-head', ['.episode-head'], 10));
      if (want('f-script-card')) console.log(await around('f-script-card', ['.scene-art >> nth=0'], 10));
      if (want('f-structure')) {
        await dock(page, '结构板');
        await page.screenshot({ path: join(outDir, `${tag}-f-structure.png`) });
      }
      if (want('f-board') || want('f-board-head')) {
        await dock(page, '分镜表');
        await page.waitForTimeout(300);
        if (want('f-board')) await page.screenshot({ path: join(outDir, `${tag}-f-board.png`) });
        if (want('f-board-head')) console.log(await around('f-board-head', ['.page-head', '.card >> nth=0'], 10));
      }
      if (want('f-assets')) {
        await dock(page, '素材');
        await page.screenshot({ path: join(outDir, `${tag}-f-assets.png`) });
      }
      if (want('f-bible') || want('f-bible-close')) {
        await dock(page, '设定');
        await page.waitForTimeout(350);
        if (want('f-bible')) await page.screenshot({ path: join(outDir, `${tag}-f-bible.png`) });
        if (want('f-bible-close')) console.log(await around('f-bible-close', ['.entity-card >> nth=0'], 12));
      }
      if (want('f-settings') || want('f-settings-close')) {
        await openSettings(page);
        if (want('f-settings')) await page.screenshot({ path: join(outDir, `${tag}-f-settings.png`) });
      }
      if (want('f-modal')) {
        // the top bar's project menu works in every view (the dock is hidden in 自定义中心)
        await openProjectDialog(page);
        console.log(await around('f-modal', ['.modal'], 12));
      }
    });
    await visit({ w: 820, h: 760, scale: 2 }, async ({ page, around }) => {
      if (!want('f-settings-close')) return;
      await openSettings(page);
      console.log(await around('f-settings-close', ['.settings-layout'], 10));
    });
    for (const [name, w] of [['f-420-script', 420], ['f-420-settings', 420]]) {
      await visit({ w, h: 900 }, async ({ page, view }) => {
        if (!want(name)) return;
        if (name.includes('script')) await dock(page, '剧本页');
        else await openSettings(page);
        console.log(await view(name));
      });
    }
    if (want('f-dark-cv'))
      await visit({ w: 1800, h: 1400, scale: 2, dark: true }, async ({ page, around }) => {
        await at100(page);
        console.log(await around('f-dark-cv', ['.node[data-kind="scene"] >> nth=1'], 14));
      });
  },

  /** 字体与字阶的数值检查: real faces used, five steps, placeholder/input colours, no weight ≥ 700, no external requests */
  async fontsFlow() {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await ctx.newPage();
    const ext = new Set();
    page.on('request', (r) => {
      const u = r.url();
      if (!u.startsWith('data:') && !u.startsWith(base)) ext.add(u.slice(0, 120));
    });
    page.setDefaultTimeout(6000);
    await page.goto(`${base}/?mock=1`, { waitUntil: 'load' });
    await page.waitForSelector('.topbar', { timeout: 20000 });
    await page.waitForTimeout(600);
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return {
        faces: [...document.fonts].map((f) => `${f.family} ${f.weight} ${f.status}`),
        checks: {
          inter: document.fonts.check('14px Inter'),
          sans: document.fonts.check('14px "Noto Sans SC"'),
          serif: document.fonts.check('600 28px "Noto Serif SC"'),
        },
      };
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const doc = await cdp.send('DOM.getDocument', { depth: 0 });
    const used = async (sel) => {
      try {
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel });
        if (!nodeId) return null;
        const { fonts: list } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
        return list.filter((f) => f.glyphCount > 0).map((f) => `${f.familyName}×${f.glyphCount}`);
      } catch {
        return null;
      }
    };
    const style = (sel, pseudo) =>
      page.evaluate(
        ([s, p]) => {
          const el = document.querySelector(s);
          if (!el) return null;
          const cs = getComputedStyle(el, p || undefined);
          return { ff: cs.fontFamily.split(',')[0], fs: cs.fontSize, lh: cs.lineHeight, fw: cs.fontWeight, color: cs.color };
        },
        [sel, pseudo],
      );
    const canvas = {
      body: await style('body'),
      project: await style('.tb-project'),
      projectFont: await used('.tb-project'),
      cardTitle: await style('.node[data-kind="scene"] .node-title'),
      summary: await style('.node[data-kind="scene"] .node-summary'),
      cardSmallText: await page.evaluate(() => {
        const skip = '.tag, .meta-btn, .badge, .avatar, .ref-chip, .kbd, .chip';
        const out = [];
        for (const node of document.querySelectorAll('.node')) {
          for (const el of node.querySelectorAll('*')) {
            if (el.closest(skip)) continue;
            const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
            if (!own) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || !el.offsetParent) continue;
            if (parseFloat(cs.fontSize) < 12) out.push(`${el.className || el.tagName}:${cs.fontSize}`);
          }
        }
        return [...new Set(out)];
      }),
      cardSizes: await page.evaluate(() => {
        const sizes = new Set();
        for (const el of document.querySelectorAll('.node *')) {
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (own && el.offsetParent) sizes.add(parseFloat(getComputedStyle(el).fontSize));
        }
        return [...sizes].sort((a, b) => a - b);
      }),
      digits: await used('.budget .num'),
      latin: await used('.zoom-value'),
    };
    await page.click('.dock-btn[title="分镜表"]');
    await page.waitForTimeout(400);
    const board = {
      title: await style('.page-title'),
      titleFont: await used('.page-title'),
      desc: await style('.page-desc'),
      descFont: await used('.page-desc'),
      cardH3: await style('.card-head h3'),
      badge: await style('.badge'),
      cell: await style('.shots .cell'),
    };
    await page.click('.topbar .tb-btn >> nth=0');
    await page.click('.menu-item:has-text("新建 / 打开项目")');
    await page.waitForSelector('.modal');
    await page.waitForTimeout(250);
    const modal = {
      h2: await style('.modal-head h2'),
      input: await style('.modal input.input'),
      inputPh: await style('.modal input.input', '::placeholder'),
    };
    await page.keyboard.press('Escape');
    await page.click('.topbar button[title="设置与自定义"]');
    await page.waitForSelector('.settings-nav');
    await page.waitForTimeout(300);
    const settings = {
      navBtn: await style('.settings-nav button'),
      navTitle: await style('.nav-title'),
      setTitle: await style('.set-title'),
      setNote: await style('.set-note'),
      provModel: await style('.prov-model'),
    };
    await page.click('.settings-nav button:has-text("本项目的时长")');
    await page.waitForTimeout(300);
    settings.setLabel = await style('.set-label');
    const heavy = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const w = Number(getComputedStyle(el).fontWeight);
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (w >= 700 && own && el.offsetParent) out.push(`${el.tagName}.${el.className}:${w}`);
      }
      return [...new Set(out)].slice(0, 10);
    });
    console.log(JSON.stringify({ fonts, usedFonts: { project: canvas.projectFont, title: board.titleFont, desc: board.descFont, digits: canvas.digits, latin: canvas.latin }, canvas, board, modal, settings, heavy, externalRequests: [...ext] }));
    await ctx.close();
  },

  /** 设置页: every section at page width, the AI group close up (open row, dirty state, hover), narrow panels, dark
   *  (only: set-ai, set-duration, … set-about, set-ai-close, set-ai-open, set-ai-dirty, set-nav-hover, set-ai-560, set-ai-420, set-ai-dark) */
  async settings() {
    const open = async (page) => {
      await page.click('.topbar button[title="设置与自定义"]');
      await page.waitForSelector('.settings-nav');
      await page.waitForTimeout(300);
    };
    const go = async (page, label) => {
      await page.click(`.settings-nav button:has-text("${label}")`);
      await page.waitForTimeout(300);
    };
    const SECTIONS = [
      ['ai', 'AI 服务'],
      ['duration', '本项目的时长'],
      ['presets', '时长预设'],
      ['columns', '分镜列'],
      ['blocks', '积木类型'],
      ['vocab', '词表'],
      ['prompts', '提示词模板'],
      ['frameworks', '结构模板'],
      ['storage', '存储'],
      ['snapshots', '快照'],
      ['about', '关于'],
    ];
    await visit({ w: 1280, h: 900 }, async ({ page, view }) => {
      await open(page);
      for (const [id, label] of SECTIONS) {
        if (!want(`set-${id}`)) continue;
        await go(page, label);
        console.log(await view(`set-${id}`));
      }
    });
    await visit({ w: 820, h: 760, scale: 2 }, async ({ page, around }) => {
      await open(page);
      if (want('set-ai-close')) console.log(await around('set-ai-close', ['.settings-layout'], 10));
      if (want('set-nav-hover')) {
        // the pointer over the second nav item: one selection, one faint hover
        await page.locator('.settings-nav button').nth(1).hover();
        await page.waitForTimeout(200);
        console.log(await around('set-nav-hover', ['.settings-nav'], 10));
      }
      if (want('set-ai-open')) {
        // the second provider opened, the first one closes: one open at a time
        await page.locator('.prov-row').nth(1).click().catch(() => {});
        await page.waitForTimeout(250);
        console.log(await around('set-ai-open', ['.settings-layout'], 10));
      }
      if (want('set-ai-dirty')) {
        // typing in the open row turns 保存 into the one primary button
        await page.locator('.prov-body input.input').first().fill('智谱 GLM 4').catch(() => {});
        await page.waitForTimeout(200);
        console.log(await around('set-ai-dirty', ['.settings-layout'], 10));
      }
    });
    // a long section in a short window: the nav sticks below the top bar
    if (want('set-sticky'))
      await visit({ w: 900, h: 520 }, async ({ page, view }) => {
        await open(page);
        await go(page, '分镜列');
        await page.evaluate(() => document.querySelector('.view')?.scrollTo(0, 420));
        await page.waitForTimeout(200);
        console.log(await view('set-sticky'));
      });
    for (const w of [560, 420]) {
      if (!want(`set-ai-${w}`)) continue;
      await visit({ w, h: 900 }, async ({ page, view }) => {
        await open(page);
        console.log(await view(`set-ai-${w}`));
      });
    }
    // one narrow panel per section at 420 (only: n-duration-420, n-blocks-420, …)
    if (SECTIONS.some(([id]) => want(`n-${id}-420`))) {
      await visit({ w: 420, h: 900 }, async ({ page, view }) => {
        await open(page);
        for (const [id, label] of SECTIONS) {
          if (!want(`n-${id}-420`)) continue;
          await go(page, label);
          console.log(await view(`n-${id}-420`));
        }
      });
    }
    if (want('set-ai-dark'))
      await visit({ w: 820, h: 760, scale: 2, dark: true }, async ({ page, around }) => {
        await open(page);
        console.log(await around('set-ai-dark', ['.settings-layout'], 10));
      });
  },

  /** 设置页 AI 服务 against the mock: dirty → save → clean, one open at a time, switch, add + remove, test */
  async settingsFlow() {
    await visit({ w: 820, h: 760 }, async ({ page }) => {
      await page.click('.topbar button[title="设置与自定义"]');
      await page.waitForSelector('.prov-row');
      const save = page.locator('.prov-body .btn:has-text("保存")');
      const saveState = () => save.evaluate((b) => ({ disabled: b.disabled, primary: b.classList.contains('btn-primary') }));
      const toasts = () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()).join('|'));
      const key = page.locator('.prov-body input[type="password"]');
      const out = {};
      out.openAtStart = await page.locator('.prov.is-open .prov-name').innerText();
      out.saveIdle = await saveState();
      // a key typed into the open (active) row
      await key.fill('sk-test');
      out.saveDirty = await saveState();
      out.markDirty = await page.locator('.prov.is-open .prov-state').innerText();
      out.primaryOnScreen = await page.locator('.btn-primary:not(:disabled)').count();
      await save.click();
      await page.waitForTimeout(500);
      out.saveAfter = await saveState();
      out.keyAfterSave = await key.inputValue();
      out.keyPlaceholder = await key.getAttribute('placeholder');
      out.toastSave = await toasts();
      // opening the second row closes the first
      await page.locator('.prov-row').nth(1).click();
      await page.waitForTimeout(150);
      out.openCount = await page.locator('.prov.is-open').count();
      out.openNow = await page.locator('.prov.is-open .prov-name').innerText();
      // …and putting it in use
      await page.locator('.prov-body .btn:has-text("使用这个")').click();
      await page.waitForTimeout(500);
      out.activeNow = await page.locator('.prov-state:has(.prov-dot)').innerText();
      out.useBtnGone = (await page.locator('.prov-body .btn:has-text("使用这个")').count()) === 0;
      // a new provider opens as unsaved; deleting it asks first
      await page.locator('.set-head .btn:has-text("添加自定义接口")').click();
      await page.waitForTimeout(150);
      out.addedMark = await page.locator('.prov.is-open .prov-state').innerText();
      out.rowsAfterAdd = await page.locator('.prov').count();
      await page.locator('.prov-body .icon-btn[title="删除这个接口"]').click();
      await page.waitForSelector('.modal');
      await page.click('.modal button:has-text("删除")');
      await page.waitForTimeout(400);
      out.rowsAfterDelete = await page.locator('.prov').count();
      // the probe toasts
      await page.locator('.prov-row').first().click();
      await page.locator('.prov-body .btn:has-text("测试连接")').click();
      await page.waitForTimeout(900);
      out.toastTest = await toasts();
      console.log(JSON.stringify(out));
    });
  },

  /** 创作台 dropdown by keyboard, and Escape inside the modal */
  async consoleKeys() {
    await visit({ w: 560, h: 900 }, async ({ page }) => {
      await dock(page, '剧本页');
      await openConsoleModal(page);
      const trigger = page.locator('.modal .console .sel').first();
      const label = () => trigger.locator('.sel-label').innerText();
      const start = await label();
      // arrow key opens, arrows walk, Enter picks
      await trigger.focus();
      await page.keyboard.press('ArrowDown');
      await page.waitForSelector('.pop.sel-pop');
      const focusedList = await page.evaluate(() => document.activeElement?.classList.contains('sel-list'));
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      const cursor = await page.evaluate(() => document.querySelector('.sel-opt.is-cursor .sel-opt-label')?.textContent);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      const afterPick = await label();
      const popGone = (await page.locator('.pop.sel-pop').count()) === 0;
      const focusBack = await page.evaluate(() => document.activeElement?.classList.contains('sel'));
      const activeNow = await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`.slice(0, 60));
      // Escape closes the dropdown but leaves the modal; a second Escape closes the modal
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      const modalStillOpen = (await page.locator('.modal').count()) === 1;
      // click outside dismisses the dropdown only
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      await page.mouse.click(20, 450);
      await page.waitForTimeout(150);
      const dismissed = (await page.locator('.pop.sel-pop').count()) === 0 && (await page.locator('.modal').count()) === 1;
      // the popover stays inside the viewport
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      const box = await page.locator('.pop.sel-pop').first().boundingBox();
      const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= 560 && box.y + box.height <= 900;
      console.log(JSON.stringify({ start, focusedList, cursor, afterPick, popGone, focusBack, activeNow, modalStillOpen, dismissed, box, inside }));
    });
  },

  /** 创作台 dropdown while the canvas is zoomed / panned / the panel resized underneath it */
  async consoleFollow() {
    await visit({ w: 1360, h: 980, scale: 2 }, async ({ page, around }) => {
      await fit(page);
      const trigger = page.locator('.node[data-kind="console"] .sel');
      const pop = page.locator('.pop.sel-pop');
      /** popover offset from the trigger; dx 0 and a small |dy| = still attached */
      const gap = async () => {
        const t = await trigger.boundingBox();
        const p = await pop.boundingBox().catch(() => null);
        return { open: !!p, dx: p ? Math.round(p.x - t.x) : null, dy: p ? Math.round(p.y - (t.y + t.height)) : null, w: p ? Math.round(p.width) : null, tw: Math.round(t.width) };
      };
      /** a point on the bare canvas: no card, no popover, no bar */
      const free = () =>
        page.evaluate(() => {
          for (let y = 220; y < innerHeight - 130; y += 24)
            for (let x = 40; x < innerWidth - 80; x += 24) {
              const el = document.elementFromPoint(x, y);
              if (el && el.classList.contains('canvas')) return { x, y };
            }
          return null;
        });
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      await page.waitForTimeout(250);
      const atOpen = await gap();
      // mouse wheel over the canvas zooms it around the cursor
      const p1 = await free();
      await page.mouse.move(p1.x, p1.y);
      await page.mouse.wheel(0, -240);
      await page.waitForTimeout(400);
      const afterZoom = await gap();
      // the panel got wider
      await page.setViewportSize({ width: 1800, height: 980 });
      await page.waitForTimeout(400);
      const afterResize = await gap();
      if (want('follow-attached')) console.log(await around('follow-attached', ['.node[data-kind="console"]', '.pop.sel-pop']));
      // pan the canvas with small wheel steps until the trigger has left the screen (a drag would
      // count as a click outside and close the dropdown for a different reason)
      const p2 = await free();
      let pans = 0;
      for (; pans < 160 && (await pop.count()); pans++) {
        await page.mouse.move(p2.x, p2.y);
        await page.mouse.wheel(0, 14);
        await page.waitForTimeout(30);
      }
      // hidden = off the screen, or tucked under a bar (nothing of the trigger is on top any more)
      const hidden = await page.evaluate(() => {
        const a = document.querySelector('.node[data-kind="console"] .sel-anchor');
        const r = a.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.bottom <= 0 || r.top >= innerHeight || !top || !a.contains(top);
      });
      const closedHidden = (await pop.count()) === 0 && hidden;
      console.log(JSON.stringify({ atOpen, afterZoom, afterResize, pans, triggerTop: Math.round((await trigger.boundingBox()).y), closedHidden }));
    });
  },
};

try {
  await steps[step]();
} catch (e) {
  console.log(JSON.stringify({ failed: String(e.message).split('\n').slice(0, 4).join(' | ').slice(0, 500) }));
}
console.log(JSON.stringify({ errors }));
await browser.close();
