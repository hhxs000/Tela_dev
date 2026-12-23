#!/usr/bin/env node
// Start StoryDesk as a standalone browser page (no ZCode plugin marketplace needed).
//   node tools/start-web.mjs [--port=17899] [--no-open]
// Starts `dist/server.mjs --web=<port>` in the background if it is not already running,
// waits for /healthz, prints the authenticated URL and opens the default browser.
// Uses the same data dir as the ZCode plugin when available, so projects, AI settings and the
// Tela Studio connection stay the same.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(dirname(fileURLToPath(import.meta.url))));
const serverPath = join(root, 'dist', 'server.mjs');

function argValue(name) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return '';
}

function defaultDataDir() {
  const env = (process.env.STORYDESK_DATA ?? '').trim();
  if (env) return resolve(env);
  const inline = join(homedir(), '.zcode', 'cli', 'plugins', 'data', 'storydesk@inline');
  if (existsSync(join(inline, 'config.json'))) return inline;
  return join(homedir(), '.zcode', 'storydesk');
}

function defaultWorkspace(dataDir) {
  const env = (process.env.STORYDESK_WORKSPACE ?? '').trim();
  if (env) return resolve(env);
  try {
    const cfg = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'));
    if (typeof cfg.lastProject === 'string' && cfg.lastProject.trim()) {
      // lastProject is <workspace>/storydesk/<slug>/project.json
      return dirname(dirname(dirname(resolve(cfg.lastProject))));
    }
  } catch {
    /* no config yet */
  }
  return process.cwd();
}

const port = Number(argValue('port') || process.env.STORYDESK_WEB_PORT || 17899);
const noOpen = process.argv.includes('--no-open');
if (!Number.isFinite(port) || port < 1 || port > 65535) {
  console.error('端口不合法：请用 --port=17899 这样的数字');
  process.exit(2);
}
if (!existsSync(serverPath)) {
  console.error('还没有构建：请先在项目目录运行 npm run build');
  process.exit(1);
}

const dataDir = defaultDataDir();
const workspace = defaultWorkspace(dataDir);
const baseUrl = `http://127.0.0.1:${Math.floor(port)}`;

const healthy = async () => {
  try {
    const res = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
};

function pageUrl() {
  const urlFile = join(dataDir, 'web-url.txt');
  try {
    const saved = readFileSync(urlFile, 'utf8').trim();
    if (saved.startsWith(`${baseUrl}/`)) return saved;
  } catch {
    /* fall through to token file */
  }
  try {
    const token = readFileSync(join(dataDir, 'web-token'), 'utf8').trim();
    if (token) return `${baseUrl}/#k=${token}`;
  } catch {
    /* no token yet */
  }
  return baseUrl;
}

function openBrowser(url) {
  if (noOpen) return;
  try {
    const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch {
    /* browser opening is optional */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (await healthy()) {
  const url = pageUrl();
  console.log(`StoryDesk 网页版已经在运行：${url}`);
  openBrowser(url);
  process.exit(0);
}

const logFile = join(dataDir, 'logs', 'web.log');
mkdirSync(dirname(logFile), { recursive: true });
const fd = openSync(logFile, 'a');
const child = spawn(process.execPath, [serverPath, `--web=${Math.floor(port)}`], {
  cwd: root,
  env: { ...process.env, STORYDESK_WORKSPACE: workspace, STORYDESK_DATA: dataDir },
  detached: true,
  stdio: ['ignore', fd, fd],
  windowsHide: true,
});
child.unref();
closeSync(fd);

let up = false;
for (let i = 0; i < 60; i++) {
  await sleep(250);
  if (await healthy()) {
    up = true;
    break;
  }
  if (child.exitCode != null) break;
}
if (!up) {
  console.error(`StoryDesk 网页版没有启动成功（端口 ${port}）；日志：${logFile}`);
  try {
    const tail = readFileSync(logFile, 'utf8').trim().split(/\r?\n/).slice(-8).join('\n');
    if (tail) console.error(tail);
  } catch {
    /* ignore */
  }
  process.exit(1);
}

// The server writes web-url.txt after listening; give it a brief moment to land.
let url = baseUrl;
for (let i = 0; i < 20; i++) {
  url = pageUrl();
  if (url.startsWith(`${baseUrl}/#k=`)) break;
  await sleep(100);
}
console.log(`StoryDesk 网页版已启动：${url}`);
console.log(`数据目录：${dataDir}`);
console.log(`工作区：${workspace}`);
openBrowser(url);
