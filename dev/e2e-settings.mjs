// Settings-page drive against the real server — the mock mirrors config.save, this one proves the
// truth: the AI 服务 group writes a key into the user-level config only, switches the provider in
// use, and adds + removes a custom one, all through the panel's own controls. Self-contained: spawns
// `dist/server.mjs --web=17895` in a temp workspace and cleans everything up on exit.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-settings.mjs
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const PORT = 17895; // exploration port; the four main suites own 17891–17894
const failed = [];
const say = (step, data) => {
  if (!data.ok) failed.push(step);
  console.log(JSON.stringify({ step, ok: !!data.ok, ...data }));
};
const check = (name, ok, extra = {}) => say(name, { ok: !!ok, ...extra });

const base = await mkdtemp(join(tmpdir(), 'storydesk-settings-'));
const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };
const children = [];
process.on('exit', () => {
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

const server = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), `--web=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
children.push(server);
let serverLog = '';
const url = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start: ${serverLog.slice(-300)}`)), 15000);
  const onData = (d) => {
    serverLog += d;
    const m = serverLog.match(/panel ready at (\S+)/);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  };
  server.stdout.on('data', onData);
  server.stderr.on('data', onData);
  server.on('exit', (code) => reject(new Error(`server exited ${code}: ${serverLog.slice(-300)}`)));
});
const token = new URL(url).hash.slice(3);
const rpc = async (method, params = {}) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/${method}`, { method: 'POST', headers: { 'x-storydesk-key': token, 'content-type': 'application/json' }, body: JSON.stringify(params) });
  return res.json();
};
const sample = await rpc('sample.load', {});
const configFile = async () => JSON.parse(await readFile(join(base, 'data', 'config.json'), 'utf8'));
/** every text file of the sample project, joined: the key must never show up in there */
const projectText = async () => {
  let out = '';
  for (const name of ['project.json', 'script.md', 'custom.json']) {
    const file = join(sample.path ?? '', name);
    if (await access(file).then(() => true, () => false)) out += await readFile(file, 'utf8');
  }
  return out;
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 900, height: 820 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(6000);
await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.topbar');
await page.click('.topbar button[title="设置与自定义"]');
await page.waitForSelector('.prov-row');

// 1. the four seeds, the one in use open first
const names = await page.locator('.prov-name').allInnerTexts();
check('the four seeded providers are listed, the one in use opens first', names.join('|') === '智谱 GLM|DeepSeek|Ollama（本机）|自定义' && (await page.locator('.prov.is-open .prov-name').innerText()) === '智谱 GLM', { names, open: await page.locator('.prov.is-open .prov-name').innerText() });

// 2. a key typed into the open row: 保存 becomes the one primary button, and the key lands in
//    the user-level config only
const KEY = 'sk-real-secret-e2e';
const save = page.locator('.prov-body .btn:has-text("保存")');
const keyInput = page.locator('.prov-body input[type="password"]');
check('保存 starts disabled and not primary', (await save.isDisabled()) && !(await save.evaluate((b) => b.classList.contains('btn-primary'))));
await keyInput.fill(KEY);
const enabled = !(await save.isDisabled()) && (await save.evaluate((b) => b.classList.contains('btn-primary')));
const primaries = await page.locator('.btn-primary:not(:disabled)').count();
await save.click();
await page.waitForTimeout(700);
const cfg1 = await configFile();
const inProject = (await projectText()).includes(KEY);
check('a typed key turns 保存 into the only primary button; saving stores it in config.json, nowhere in the project', enabled && primaries === 1 && cfg1.ai.providers.find((p) => p.id === 'glm')?.apiKey === KEY && !inProject, { enabled, primaries, stored: cfg1.ai.providers.find((p) => p.id === 'glm')?.apiKey === KEY, inProject });
check('after saving the key is gone from the panel and the row reads clean', (await keyInput.inputValue()) === '' && (await keyInput.getAttribute('placeholder')) === '已保存（留空则不修改）' && (await save.isDisabled()), { value: await keyInput.inputValue(), placeholder: await keyInput.getAttribute('placeholder') });

// 3. put the second one in use
await page.locator('.prov-row').nth(1).click();
await page.locator('.prov-body .btn:has-text("使用这个")').click();
await page.waitForTimeout(600);
const cfg2 = await configFile();
check('使用这个 switches the provider in use (config.json + the green dot moves)', cfg2.ai.activeProviderId === 'deepseek' && (await page.locator('.prov-state:has(.prov-dot)').count()) === 1 && (await page.locator('.prov.is-open .prov-name').innerText()) === 'DeepSeek', { active: cfg2.ai.activeProviderId });

// 4. a custom provider: added, saved, then deleted
await page.locator('.set-head .btn:has-text("添加自定义接口")').click();
await page.waitForTimeout(150);
const marked = await page.locator('.prov.is-open .prov-mark').innerText();
await page.locator('.prov-body input.input').nth(0).fill('我的接口');
await page.locator('.prov-body input.input').nth(1).fill('gpt-4o');
await save.click();
await page.waitForTimeout(600);
const cfg3 = await configFile();
const custom = cfg3.ai.providers.find((p) => p.label === '我的接口');
const keptKey = cfg3.ai.providers.find((p) => p.id === 'glm')?.apiKey === KEY;
await page.locator('.prov-body .icon-btn[title="删除这个接口"]').click();
await page.waitForSelector('.modal');
await page.click('.modal button:has-text("删除")');
await page.waitForTimeout(600);
const cfg4 = await configFile();
check('a custom provider is added as unsaved, saved on request, and deleted after the confirm', marked === '未保存' && custom?.model === 'gpt-4o' && !!custom?.id && keptKey && !cfg4.ai.providers.some((p) => p.label === '我的接口'), { marked, custom: custom?.id, keptKey, left: cfg4.ai.providers.length });

check('panel console is clean', errors.length === 0, { errors });

await browser.close();
server.kill();
process.exit(failed.length ? 1 : 0);
