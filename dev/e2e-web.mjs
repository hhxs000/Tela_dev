// End-to-end check against the real server, no local AI model involved:
//   web mode + real files on disk, an "agent" editing through a second MCP process, a fake
//   OpenAI-compatible endpoint for the AI path, asset upload and export through the panel.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-web.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const PORT = 17893;
const report = [];
const say = (step, data) => {
  report.push({ step, ...data });
  console.log(JSON.stringify({ step, ...data }));
};
const check = (name, ok, extra = {}) => say(name, { ok: !!ok, ...extra });

const base = await mkdtemp(join(tmpdir(), 'storydesk-e2e-'));
const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };
// whatever happens below, never leave test servers or temp files behind
process.on('exit', () => {
  for (const child of globalThis.__storydeskChildren ?? []) {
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
const keep = (child) => ((globalThis.__storydeskChildren ??= []).push(child), child);

// ---- fake OpenAI-compatible endpoint (stands in for GLM / DeepSeek) ------------------------
const fakeCalls = [];
const sceneIdOf = { value: '' };
const fakeAi = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    fakeCalls.push({ path: req.url, auth: req.headers.authorization ?? '' });
    const content = JSON.stringify({
      summary: '假 AI：给指定场次加了一个镜头',
      ops: [{ op: 'add_shot', sceneId: sceneIdOf.value, shot: { id: 'sh_fake_ai_1', size: '特写', movement: '固定', duration: 4, visual: '假 AI 返回的画面描述' } }],
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'fake', object: 'chat.completion', created: 0, model: 'fake', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
});
await new Promise((r) => fakeAi.listen(0, '127.0.0.1', r));
const fakePort = fakeAi.address().port;

// ---- real server in web mode ---------------------------------------------------------------
const server = keep(spawn(process.execPath, [join(root, 'dist', 'server.mjs'), `--web=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
let serverLog = '';
const url = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start: ${serverLog.slice(-400)}`)), 15000);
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
  server.on('exit', (code) => reject(new Error(`server exited ${code}: ${serverLog.slice(-400)}`)));
});
const token = new URL(url).hash.slice(3);
const rpc = async (method, params = {}) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/${method}`, { method: 'POST', headers: { 'x-storydesk-key': token, 'content-type': 'application/json' }, body: JSON.stringify(params) });
  return res.json();
};

// ---- "agent": a second server process speaking MCP over stdio -------------------------------
const agent = keep(spawn(process.execPath, [join(root, 'dist', 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] }));
const pending = new Map();
let seq = 0;
let buffer = '';
agent.stdout.on('data', (d) => {
  buffer += d;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) pending.get(msg.id)(msg);
    } catch {
      /* not JSON */
    }
  }
});
const send = (msg) => agent.stdin.write(`${JSON.stringify(msg)}\n`);
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`mcp ${method} timed out`)), 10000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
const tool = async (name, args) => {
  const r = await request('tools/call', { name, arguments: args });
  if (r.error) throw new Error(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`);
  return r.result;
};
const init = await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'storydesk-e2e', version: '0' } });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
check('agent mcp initialize', !!init.result?.serverInfo, { server: init.result?.serverInfo?.name });

// ---- browser ------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
page.setDefaultTimeout(8000);
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));

await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.topbar', { timeout: 15000 });
await page.waitForSelector('.welcome', { timeout: 8000 });
check('first run shows the welcome screen', true);
const mockBanner = await page.locator('.mock-banner').count();
check('http mode shows no mock-only banner', mockBanner === 0, { mockBanner });

await page.click('button:has-text("新建 / 打开项目")');
await page.click('button:has-text("载入示例")');
await page.waitForSelector('.node', { timeout: 10000 });
const projectDir = join(base, 'ws', 'storydesk', 'storydesk-sample');
const projectJson = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
check('sample loaded and written to disk', projectJson.scenes && Object.keys(projectJson.scenes).length === 3, {
  path: join(projectDir, 'project.json'),
  files: (await readdir(projectDir)).sort().join(', '),
});

// user edits a block in the panel → saved to disk
await page.click('.dock-btn[title="剧本页"]');
const field = page.locator('.block .block-text').first();
await field.click();
await field.press('End');
await field.type('（面板里补的一句）');
await field.press('Tab');
await page.waitForTimeout(600);
const saved = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
const mirror = await readFile(join(projectDir, 'script.md'), 'utf8');
const blocksOf = (p) => p.episodes.flatMap((e) => e.scenes).flatMap((id) => p.scenes[id]?.blocks ?? []);
const someBlockHas = (p, text) => blocksOf(p).some((b) => String(b.text).includes(text));
check('panel edit is saved to project.json and script.md', someBlockHas(saved, '面板里补的一句') && mirror.includes('面板里补的一句'), { revision: saved.revision });

// agent edits through MCP in another process → the panel picks it up by polling
const firstScene = saved.episodes[0].scenes[0];
// the agent process started before the sample existed, so it opens the project by path
const opened = await tool('open_board', { path: join(projectDir, 'project.json') });
const edit = await tool('edit_script', { ops: [{ op: 'add_block', sceneId: firstScene, block: { id: 'b_e2e_agent', type: 'action', text: '代理从对话里加进来的一句动作。' } }] });
const onDiskAfterAgent = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
check('agent edit through MCP is written to disk', !opened.isError && !edit.isError && someBlockHas(onDiskAfterAgent, '代理从对话里'), {
  open: String(opened.content?.[0]?.text).slice(0, 60),
  edit: String(edit.content?.[0]?.text).slice(0, 80),
  revision: onDiskAfterAgent.revision,
});
// block text lives in textareas, so look at field values rather than text nodes
await page.waitForFunction(() => [...document.querySelectorAll('.block-text')].some((el) => el.value.includes('代理从对话里加进来的一句动作。')), null, { timeout: 8000 });
check('agent edit appears in the open panel without a reload', true);

// panel keeps working after the external edit (its own commit lands on top)
const field2 = page.locator('.block .block-text').first();
await field2.click();
await field2.press('End');
await field2.type('（外部改动之后继续写）');
await field2.press('Tab');
await page.waitForTimeout(600);
const afterBoth = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
check('panel edit after an agent edit keeps both', someBlockHas(afterBoth, '代理从对话里') && someBlockHas(afterBoth, '外部改动之后继续写'), { revision: afterBoth.revision });

// agent reads back
const readBack = await tool('read_script', { episodeIndex: 1 });
check('agent can read what the panel wrote', JSON.stringify(readBack).includes('外部改动之后继续写'), { chars: JSON.stringify(readBack).length });

// asset upload through the panel → copied with an ASCII name
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await writeFile(join(base, '雨夜灯塔 参考图.png'), png);
await page.click('.dock-btn[title="素材"]');
await page.setInputFiles('input[type="file"]', join(base, '雨夜灯塔 参考图.png'));
await page.waitForSelector('.asset-card', { timeout: 10000 });
const assetsOnDisk = await readdir(join(projectDir, 'assets')).catch(() => []);
const withAsset = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
const assetRecord = Object.values(withAsset.assets)[0];
check('asset is imported with an ASCII file name', assetsOnDisk.length === 1 && /^[a-z0-9._-]+$/i.test(assetsOnDisk[0]) && !!assetRecord, { files: assetsOnDisk, label: assetRecord?.label, name: assetRecord?.name });

// export through the dialog
await page.click('.dock-btn[title="剧本页"]');
await page.click('.dock-btn[title^="导出"]');
await page.click('button:has-text("导出到项目文件夹")');
await page.waitForSelector('text=已导出', { timeout: 10000 });
const exportsOnDisk = await readdir(join(projectDir, 'exports')).catch(() => []);
check('export writes markdown / csv / xlsx files', exportsOnDisk.filter((f) => /\.(md|csv|xlsx)$/.test(f)).length >= 3, { files: exportsOnDisk });

// snapshots + lint over RPC
const snap = await rpc('snapshot.create', { note: 'e2e 快照' });
const snaps = await rpc('snapshot.list', {});
const lint = await rpc('lint.run', {});
check('snapshot and lint over RPC', snap.ok && snaps.snapshots?.length === 1 && Array.isArray(lint.issues), { snapshots: snaps.snapshots?.length, lintIssues: lint.issues?.length });

// AI path against the fake endpoint: configure, test, run, and confirm nothing was applied
const cfg = await rpc('config.save', { patch: { ai: { activeProviderId: 'fake', providers: { fake: { label: 'Fake', baseUrl: `http://127.0.0.1:${fakePort}`, model: 'fake-model', apiKey: 'e2e-key' } } } } });
const test = await rpc('ai.test', { providerId: 'fake' });
sceneIdOf.value = firstScene;
const shotsBefore = Object.keys(afterBoth.shots).length;
const run = await rpc('ai.run', { skill: 'breakdown' });
const afterAi = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
check(
  'ai.test + ai.run against a fake endpoint return a draft without touching the project',
  cfg.ok && test.ok && run.ok && run.result?.ops?.length === 1 && Object.keys(afterAi.shots).length === shotsBefore && fakeCalls.length === 2 && fakeCalls.every((c) => c.auth === 'Bearer e2e-key' && c.path.endsWith('/chat/completions')),
  { aiTest: test.message, summary: run.result?.summary, ops: run.result?.ops?.length, calls: fakeCalls.length },
);
const keyOnDisk = await readFile(join(base, 'data', 'config.json'), 'utf8').catch(() => '');
check('api key lives in the user-level config, not in the project', keyOnDisk.includes('e2e-key') && !JSON.stringify(afterAi).includes('e2e-key'), { config: join(base, 'data', 'config.json') });

// unauthorized calls are refused
const anon = await (await fetch(`http://127.0.0.1:${PORT}/api/overview.get`, { method: 'POST' })).json();
check('rpc without the token is refused', anon.ok === false && anon.error?.code === 'unauthorized');

check('panel console is clean', errors.length === 0, { errors });

await browser.close();
agent.kill();
server.kill();
fakeAi.close();
await rm(base, { recursive: true, force: true });
const failed = report.filter((r) => r.ok === false);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
