// End-to-end check of the ZCode side-panel path without installing the plugin:
// a fake host page plays ZCode's role in the MCP Apps bridge (ui/initialize handshake, relaying
// the panel's tools/call to the real server, pushing tool-result notifications), the panel HTML
// is the one the real server hands out through resources/read.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-surface.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const PORT = 17894;
const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};

const base = await mkdtemp(join(tmpdir(), 'storydesk-surface-'));
process.on('exit', () => {
  try {
    globalThis.__server?.kill();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});
const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };

// ---- the real plugin server, exactly as ZCode would start it -------------------------------
const server = spawn(process.execPath, [join(root, 'dist', 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
globalThis.__server = server;
let serverErr = '';
server.stderr.on('data', (d) => (serverErr += d));
const pending = new Map();
let seq = 0;
let buffer = '';
server.stdout.on('data', (d) => {
  buffer += d;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id != null && pending.has(msg.id)) pending.get(msg.id)(msg);
  }
});
const send = (msg) => server.stdin.write(`${JSON.stringify(msg)}\n`);
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`mcp ${method} timed out`)), 15000);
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

// ---- what ZCode does on its side before showing the panel ----------------------------------
const init = await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'zcode-fake-host', version: '0' } });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
const resource = await request('resources/read', { uri: 'ui://storydesk/panel.html' });
const html = resource.result?.contents?.[0]?.text ?? '';
check('resources/read returns the real panel', html.length > 500_000 && html.includes('storydesk'), { bytes: html.length, mime: resource.result?.contents?.[0]?.mimeType, server: init.result?.serverInfo?.name });

const projectDir = join(base, 'ws', 'storydesk', 'storydesk-sample');
const sample = await tool('storydesk_app', { method: 'sample.load' });
check('agent loads the sample project', !sample.isError, { path: join(projectDir, 'project.json'), error: sample.isError ? sample.content?.[0]?.text?.slice(0, 200) : undefined });

// ---- fake host page: plays ZCode's role in the bridge ----------------------------------------
const log = [];
const queue = [];
const waiters = [];
const push = (msg) => (waiters.length ? waiters.shift()(msg) : queue.push(msg));
const poll = () => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), 20000);
  waiters.push((msg) => (clearTimeout(timer), resolve(msg)));
});

const hostPage = (panelUrl) => `<!doctype html><meta charset="utf-8"><title>ZCode (fake host)</title>
<style>html,body{margin:0;height:100%;background:#c9ccd1}iframe{display:block;width:100%;height:100%;border:0}</style>
<iframe id="app" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"></iframe>
<script>
const iframe = document.getElementById('app');
const post = (msg) => iframe.contentWindow.postMessage(msg, '*');
window.addEventListener('message', async (e) => {
  if (e.source !== iframe.contentWindow) return;
  const msg = e.data;
  if (!msg || msg.jsonrpc !== '2.0') return;
  void fetch('/log', { method: 'POST', body: JSON.stringify({ dir: 'app->host', msg }) });
  if (msg.method === 'tools/call') void fetch('/log', { method: 'POST', body: JSON.stringify({ dir: 'app->host', msg: { id: msg.id, name: msg.params.name, method: msg.params.arguments?.method } }) });
  if (msg.id === undefined || !msg.method) return;
  let result;
  let error;
  if (msg.method === 'ui/initialize') {
    result = { protocolVersion: msg.params.protocolVersion, hostInfo: { name: 'zcode-fake-host', version: '0' }, hostCapabilities: { tools: {}, resources: {} }, hostContext: { theme: 'dark', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'], locale: 'zh-CN', platform: 'web' } };
  } else if (msg.method === 'tools/call' || msg.method === 'tools/list') {
    const r = await fetch('/rpc', { method: 'POST', body: JSON.stringify(msg) });
    const back = await r.json();
    result = back.result;
    error = back.error;
  } else {
    result = {};
  }
  post({ jsonrpc: '2.0', id: msg.id, ...(error ? { error } : { result }) });
  if (msg.method === 'tools/call') void fetch('/log', { method: 'POST', body: JSON.stringify({ dir: 'host->app', msg: { method: msg.params.arguments?.method, isError: !!result?.isError, text: String(result?.content?.[0]?.text ?? '').slice(0, 260) } }) });
});
(async () => {
  // things the host pushes to the app (tool results from the conversation)
  for (;;) {
    const r = await fetch('/poll');
    const j = await r.json();
    if (j.msg) post(j.msg);
  }
})();
(async () => {
  // classic scripts cannot await at the top level
  iframe.srcdoc = await (await fetch('${panelUrl}')).text();
})();
</script>`;

const host = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = async () => {
      let raw = '';
      for await (const c of req) raw += c;
      return raw ? JSON.parse(raw) : {};
    };
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(hostPage('/panel.html'));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/panel.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/poll') {
      const msg = queue.length ? queue.shift() : await poll();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ msg: msg ?? null }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/log') {
      log.push(await body());
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const msg = await body();
      const id = ++seq;
      const back = await new Promise((resolve) => {
        pending.set(id, resolve);
        send({ ...msg, id });
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...back, id: msg.id }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/agent') {
      // an agent tool call from the conversation, followed by the host's tool-result push
      const { name, arguments: args } = await body();
      const t0 = Date.now();
      const result = await tool(name, args);
      const text = result.content?.find((c) => c.type === 'text')?.text ?? '';
      push({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text }], isError: !!result.isError } });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ isError: !!result.isError, text, ms: Date.now() - t0 }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end('not found');
  })().catch((e) => {
    res.writeHead(500);
    res.end(String(e?.message ?? e));
  });
});
await new Promise((r) => host.listen(PORT, '127.0.0.1', r));

// ---- browser ------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)} @ ${String(e.stack).split('\n').slice(0, 3).join(' | ').slice(0, 300)}`));
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
await page.waitForSelector('iframe', { timeout: 10000 });
const frame = await (await page.$('iframe')).contentFrame();
try {
  await frame.waitForSelector('.topbar', { timeout: 20000 });
} catch (e) {
  const text = await frame.evaluate(() => document.getElementById('root')?.innerText.slice(0, 700)).catch(() => null);
  console.log(JSON.stringify({ bootFailed: true, text, errors, log: log.slice(0, 12).map((l) => `${l.dir} ${l.msg.method ?? (l.msg.error ? 'error ' + JSON.stringify(l.msg.error).slice(0, 160) : 'result')}`) }, null, 1));
  await page.screenshot({ path: join(root, 'dev', 'shots', 'FAIL-surface.png') });
  await browser.close();
  host.close();
  server.kill();
  process.exit(1);
}
await frame.waitForSelector('.node', { timeout: 15000 });
const boot = await frame.evaluate(() => ({ mode: document.documentElement.dataset.theme, title: document.title, nodes: document.querySelectorAll('.node').length }));
const methods = log.filter((l) => l.msg.method === 'tools/call').map((l) => `${l.msg.params.name}:${l.msg.params.arguments?.method}`);
check('panel boots inside the fake host through the bridge', boot.nodes >= 8 && boot.mode === 'dark', { ...boot, calls: methods.length, sample: methods.slice(0, 8) });
check('every bridge call goes through the hidden storydesk_app tool', methods.every((m) => m.startsWith('storydesk_app:')), { other: methods.filter((m) => !m.startsWith('storydesk_app:')).slice(0, 5) });
const handshakes = log.filter((l) => l.msg.method === 'ui/initialize');
check('ui/initialize handshake happened once', handshakes.length === 1, { protocolVersion: handshakes[0]?.msg.params?.protocolVersion, app: handshakes[0]?.msg.params?.appInfo });
const mockBanner = await frame.locator('.mock-banner').count();
check('surface mode shows no mock-only banner', mockBanner === 0, { mockBanner });

// a user edit made in the side panel is saved — even when another save (adding a block) lands
// while the user is still typing, the field must never lose what was typed
await frame.click('.dock-btn[title="剧本页"]');
const blocksOf = (p) => p.episodes.flatMap((e) => e.scenes).flatMap((id) => p.scenes[id]?.blocks ?? []);
const field = frame.locator('.block .block-text').first();
await field.click();
await field.press('End');
await field.type('（右侧');
await frame.locator('.block .acts button[title^="在下面加一块"]').first().click({ force: true });
await field.click();
await field.press('End');
await field.type('面板里写的）');
await field.press('Tab');
let kept = true;
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(60);
  if (!(await field.inputValue()).endsWith('（右侧面板里写的）')) kept = false;
}
let saved = null;
for (let i = 0; i < 80; i++) {
  saved = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8'));
  if (blocksOf(saved).some((b) => String(b.text).includes('右侧面板里写的'))) break;
  await new Promise((r) => setTimeout(r, 100));
}
check('edit made in the side panel reaches project.json and the field keeps it', kept && blocksOf(saved).some((b) => String(b.text).includes('右侧面板里写的')), { revision: saved.revision, blocks: blocksOf(saved).length, kept, calls: log.filter((l) => l.dir === 'host->app').map((l) => `${l.msg.method}${l.msg.isError ? ' ERROR' : ''}`).slice(-6) });

// an agent edit in the conversation arrives through the tool-result push
const sceneId = saved.episodes[0].scenes[0];
const agent = await (
  await fetch(`http://127.0.0.1:${PORT}/agent`, { method: 'POST', body: JSON.stringify({ name: 'edit_script', arguments: { ops: [{ op: 'add_block', sceneId, block: { id: 'b_surface_agent', type: 'action', text: '对话里的代理改了剧本。' } }] } }) })
).json();
const t0 = Date.now();
await frame.waitForFunction(() => [...document.querySelectorAll('.block-text')].some((el) => el.value.includes('对话里的代理改了剧本。')), null, { timeout: 8000 });
check('agent edit shows up in the side panel after the tool-result push', !agent.isError, { text: agent.text?.slice(0, 60), visibleAfterMs: Date.now() - t0 });

const script = await tool('read_script', { episodeIndex: 1 });
check('agent reads back what the side panel wrote', !script.isError && JSON.stringify(script).includes('右侧面板里写的') && JSON.stringify(script).includes('对话里的代理改了剧本。'), { chars: JSON.stringify(script).length });

await page.screenshot({ path: join(root, 'dev', 'shots', 'surface-host-1400x860.png') });
check('console is clean (host + panel)', errors.length === 0, { errors, files: (await readdir(projectDir)).sort().join(', ') });

await browser.close();
host.close();
server.kill();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step), serverErr: serverErr.slice(0, 200) }));
process.exit(failed.length ? 1 : 0);
