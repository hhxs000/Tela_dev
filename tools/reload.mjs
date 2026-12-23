#!/usr/bin/env node
// List running StoryDesk server processes and optionally stop the ones that loaded an older bundle.
//
//   node tools/reload.mjs            list servers; a server started before dist/server.mjs was last
//                                    built is marked STALE (its in-memory code predates the build)
//   node tools/reload.mjs --stop     stop every STALE server (keeps current ones)
//   node tools/reload.mjs --pid 1234 stop one specific server (must be a StoryDesk server)
//
// After `npm run build` (or `npm run reload`), old stdio/web servers still hold the previous
// normalizeProject/op code and can rewrite project.json with fields they do not know about.
// Stopping them before reopening the panel is the cheap fix.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distServer = join(root, 'dist', 'server.mjs');
const distStamp = existsSync(distServer) ? statSync(distServer).mtimeMs : 0;

function parseWinDate(value) {
  if (typeof value === 'number') return value;
  const text = String(value ?? '');
  const ms = text.match(/\/Date\((\d+)\)\//);
  if (ms) return Number(ms[1]);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function listProcesses() {
  if (process.platform === 'win32') {
    const ps = "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress";
    let out = '';
    try {
      out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
    } catch {
      return [];
    }
    const raw = out.trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.map((row) => ({
      pid: Number(row.ProcessId),
      startedAt: parseWinDate(row.CreationDate),
      cmd: String(row.CommandLine ?? ''),
    }));
  }
  let out = '';
  try {
    out = execFileSync('ps', ['-eo', 'pid=,etimes=,args='], { encoding: 'utf8' });
  } catch {
    return [];
  }
  const now = Date.now();
  const rows = [];
  for (const line of out.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    rows.push({ pid: Number(match[1]), startedAt: now - Number(match[2]) * 1000, cmd: match[3] });
  }
  return rows;
}

/** Script path of a node process (quoted token on Windows, plain token on POSIX). */
function scriptOf(cmd) {
  const quoted = [...cmd.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const candidates = quoted.length ? quoted : cmd.split(/\s+/);
  return candidates.find((part) => /dist[\\/]server\.mjs$/i.test(part)) ?? '';
}

function isStoryDeskServer(proc) {
  const script = scriptOf(proc.cmd);
  // only this repo (TelaCanvasPlus) or an installed StoryDesk plugin; other plugins also use dist/server.mjs
  return Boolean(script) && /storydesk|telacanvasplus/i.test(script);
}

function modeOf(cmd) {
  const web = cmd.match(/--web(?:=|\s+)(\d+)/);
  return web ? `--web=${web[1]}` : 'stdio';
}

function fmtTime(ms) {
  if (!ms) return '未知';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const args = process.argv.slice(2);
const stopStale = args.includes('--stop');
const pidArg = args.includes('--pid') ? Number(args[args.indexOf('--pid') + 1]) : null;
const list = listProcesses()
  .filter(isStoryDeskServer)
  .filter((proc) => proc.pid !== process.pid)
  .map((proc) => ({ ...proc, stale: distStamp > 0 && proc.startedAt > 0 && proc.startedAt < distStamp }))
  .sort((a, b) => a.pid - b.pid);

if (pidArg !== null) {
  const target = list.find((proc) => proc.pid === pidArg);
  if (!target) {
    console.error(`没有找到 PID ${pidArg} 的 StoryDesk 服务进程。`);
    process.exit(1);
  }
  stop(target);
  process.exit(0);
}

console.log(`dist/server.mjs 构建时间：${fmtTime(distStamp)}`);
if (!list.length) {
  console.log('没有正在运行的 StoryDesk 服务进程。');
  process.exit(0);
}
console.log(`正在运行的 StoryDesk 服务进程（${list.length} 个）：`);
for (const proc of list) {
  console.log(`  PID ${String(proc.pid).padStart(6)}  启动 ${fmtTime(proc.startedAt)}  ${modeOf(proc.cmd).padEnd(12)} ${proc.stale ? 'STALE（加载的是旧构建）' : '当前'}`);
}

if (stopStale) {
  const stale = list.filter((proc) => proc.stale);
  if (!stale.length) {
    console.log('没有需要停止的旧服务进程。');
  } else {
    for (const proc of stale) stop(proc);
  }
} else if (!pidArg) {
  const staleCount = list.filter((proc) => proc.stale).length;
  if (staleCount) console.log(`有 ${staleCount} 个旧服务进程：重开面板前用 --stop 停掉它们。`);
}

function stop(proc) {
  try {
    process.kill(proc.pid);
    console.log(`已停止 PID ${proc.pid}（${modeOf(proc.cmd)}）`);
  } catch (error) {
    console.error(`停止 PID ${proc.pid} 失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
