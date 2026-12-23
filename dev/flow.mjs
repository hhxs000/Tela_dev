// Headless-Edge interaction checks in mock mode: menus, dialogs, popovers.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/flow.mjs [width] [height]
// Output: dev/shots/flow-<step>.png ; prints console/page errors per step.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const [width = '1600', height = '900'] = process.argv.slice(2);
const outDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dev', 'shots');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: 1 });
let errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

const snap = async (step) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(outDir, `flow-${step}.png`) });
  console.log(JSON.stringify({ step, errors }));
  errors = [];
};
const shot = async (step) => {
  try {
    await step.run();
    await snap(step.name);
  } catch (e) {
    console.log(JSON.stringify({ step: step.name, failed: String(e.message).split('\n')[0] }));
    await page.keyboard.press('Escape').catch(() => {});
  }
};

page.setDefaultTimeout(4000);
await page.goto('http://127.0.0.1:17898/?mock=1', { waitUntil: 'load' });
await page.waitForSelector('.topbar', { timeout: 20000 });
await page.waitForTimeout(500);

// 1. add menu from the dock
await shot({ name: 'add-menu', run: () => page.click('.dock-btn[title^="添加卡片"]') });
await page.keyboard.press('Escape');

// 2. pan down to the bible row and open the console card
await shot({
  name: 'console-node',
  run: async () => {
    await page.mouse.move(1400, 500);
    await page.mouse.down();
    await page.mouse.move(1400, 60, { steps: 8 });
    await page.mouse.up();
  },
});

// 3. scene block popover (block type menu)
await shot({
  name: 'block-menu',
  run: async () => {
    await page.keyboard.press('0');
    await page.click('.node[data-kind="scene"] .block .tag', { force: true });
  },
});
await page.keyboard.press('Escape');

// 4. export dialog, lint dialog, project dialog
await shot({ name: 'export-dialog', run: () => page.click('.dock-btn[title^="剧本页"]').then(() => page.click('.dock-btn[title^="导出"]')) });
await page.keyboard.press('Escape');
await shot({ name: 'lint-dialog', run: () => page.click('.dock-btn[title^="剧本体检"]') });
await page.keyboard.press('Escape');
await shot({ name: 'project-menu', run: () => page.click('.tb-btn[title^="切换"]') });
await shot({ name: 'project-dialog', run: () => page.click('.menu-item:has-text("新建 / 打开项目")') });
await page.keyboard.press('Escape');
await shot({ name: 'console-modal', run: () => page.click('.dock-btn[title^="让 AI 规划结构"]') });
await page.keyboard.press('Escape');

// 4b. script page: speaker popover on the first dialogue block
await shot({
  name: 'speaker-popover',
  run: async () => {
    await page.click('.dock-btn[title="剧本页"]');
    await page.click('.block.is-dialogue .speaker');
  },
});
await page.keyboard.press('Escape');

// 5. board view: hover a row so the row actions show
await shot({
  name: 'board-hover',
  run: async () => {
    await page.click('.dock-btn[title="分镜表"]');
    await page.hover('.shots tbody tr[data-shot]:nth-child(1)');
  },
});

await browser.close();
