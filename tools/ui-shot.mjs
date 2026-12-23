#!/usr/bin/env node
// Headless browser screenshot + click helper for visual checks against a running web server.
//
//   node tools/ui-shot.mjs <url> <out.png> [options]
//
// Options (in argv order where order matters):
//   --viewport 1440x900      viewport size (default 1440x900)
//   --theme dark|light       emulated prefers-color-scheme (default light)
//   --wait <selector>        wait until the selector exists
//   --click <selector>       click the element, then settle for --delay ms (default 350)
//   --eval "<js>"            evaluate JS in the page; the value is printed in the JSON result
//   --delay <ms>             settle delay after clicks (default 350)
//   --timeout <ms>           per-wait timeout (default 15000)
//   --full                   capture the full scrollable page
//   --browser <path>         browser executable (default: BROWSER_PATH or installed Edge/Chrome)
//
// Prints one JSON line: { file, title, url, values, consoleErrors, pageErrors }.
// Uses the browser's CDP WebSocket endpoint directly, so it has no npm dependencies.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const positional = [];
const actions = [];
const opt = { viewport: '1440x900', theme: 'light', delay: 350, timeout: 15000, browser: process.env.BROWSER_PATH || '', full: false };
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--full') {
    opt.full = true;
  } else if (arg === '--wait' || arg === '--click' || arg === '--eval') {
    actions.push({ type: arg.slice(2), value: argv[++i] ?? '' });
  } else if (arg === '--viewport' || arg === '--theme' || arg === '--delay' || arg === '--timeout' || arg === '--browser') {
    opt[arg.slice(2)] = argv[++i] ?? '';
  } else if (arg.startsWith('-')) {
    console.error(`未知参数：${arg}`);
    process.exit(2);
  } else {
    positional.push(arg);
  }
}
const [url, outArg] = positional;
if (!url || !outArg) {
  console.error('用法：node tools/ui-shot.mjs <url> <out.png> [--viewport 1440x900] [--theme dark] [--wait sel] [--click sel] [--eval js] [--full]');
  process.exit(2);
}
const outFile = resolve(outArg);
const [vw, vh] = opt.viewport.toLowerCase().split('x').map((n) => Number(n));
const delay = Math.max(0, Number(opt.delay) || 350);
const timeout = Math.max(1000, Number(opt.timeout) || 15000);

function findBrowser() {
  if (opt.browser) return opt.browser;
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('找不到 Chrome / Edge：请用 --browser 或 BROWSER_PATH 指定可执行文件');
  return found;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

async function waitForPageTarget(port) {
  const deadline = Date.now() + 15000;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
      const created = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      if (created.ok) {
        const target = await created.json();
        if (target.webSocketDebuggerUrl) return target.webSocketDebuggerUrl;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
  }
  throw new Error(`浏览器调试端口没有就绪：${lastError instanceof Error ? lastError.message : 'timeout'}`);
}

function connectCdp(wsUrl) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const listeners = new Map();
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && pending.has(message.id)) {
        const { resolve: resolvePending, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.message ?? 'CDP error'} (${message.error.code})`));
        else resolvePending(message.result);
      } else if (message.method) {
        for (const fn of listeners.get(message.method) ?? []) fn(message.params);
      }
    });
    ws.addEventListener('open', () => {
      done({
        send(method, params = {}) {
          const id = ++nextId;
          return new Promise((resolvePending, reject) => {
            pending.set(id, { resolve: resolvePending, reject });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        on(method, fn) {
          const list = listeners.get(method) ?? [];
          list.push(fn);
          listeners.set(method, list);
        },
        close() {
          ws.close();
        },
      });
    });
    ws.addEventListener('error', () => fail(new Error('CDP WebSocket 连接失败')));
  });
}

function valueOfRemote(remote) {
  if (!remote) return undefined;
  if ('value' in remote) return remote.value;
  return remote.description ?? remote.type;
}

let browser = null;
let cdp = null;
let profileDir = '';
let exitCode = 0;

try {
  const browserPath = findBrowser();
  const port = await freePort();
  profileDir = mkdtempSync(join(tmpdir(), 'storydesk-ui-shot-'));
  browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      `--window-size=${vw},${vh}`,
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  const wsUrl = await waitForPageTarget(port);
  cdp = await connectCdp(wsUrl);

  const consoleErrors = [];
  const pageErrors = [];
  cdp.on('Runtime.exceptionThrown', (params) => {
    pageErrors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'exception');
  });
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type !== 'error') return;
    consoleErrors.push(params.args?.map((arg) => valueOfRemote(arg)).join(' ') ?? 'console.error');
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error') consoleErrors.push(params.entry.text ?? 'log error');
  });

  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: opt.theme === 'dark' ? 'dark' : 'light' }] });

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(`页面脚本出错：${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    }
    return result.result?.value;
  };

  await cdp.send('Page.navigate', { url });
  const loadedBy = Date.now() + timeout;
  while (Date.now() < loadedBy) {
    if ((await evaluate('document.readyState')) === 'complete') break;
    await sleep(100);
  }

  const values = [];
  for (const action of actions) {
    if (action.type === 'wait') {
      const deadline = Date.now() + timeout;
      let found = false;
      while (Date.now() < deadline) {
        found = await evaluate(`!!document.querySelector(${JSON.stringify(action.value)})`);
        if (found) break;
        await sleep(100);
      }
      if (!found) throw new Error(`等待元素超时：${action.value}`);
    } else if (action.type === 'click') {
      const outcome = await evaluate(
        `(() => { const el = document.querySelector(${JSON.stringify(action.value)}); if (!el) return 'missing'; el.scrollIntoView({ block: 'center' }); el.click(); return 'ok'; })()`,
      );
      if (outcome !== 'ok') throw new Error(`点击失败，找不到元素：${action.value}`);
      await sleep(delay);
    } else if (action.type === 'eval') {
      values.push(await evaluate(action.value));
      await sleep(Math.min(delay, 150));
    }
  }

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: opt.full });
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
  const info = await evaluate('({ title: document.title, url: location.href })');
  console.log(JSON.stringify({ file: outFile, title: info.title, url: info.url, values, consoleErrors, pageErrors }, null, 1));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
} finally {
  try {
    cdp?.close();
  } catch {
    /* already closed */
  }
  try {
    browser?.kill();
  } catch {
    /* already exited */
  }
  await sleep(150);
  if (profileDir) {
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      /* best-effort temp cleanup */
    }
  }
  process.exit(exitCode);
}
