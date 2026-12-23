// Verify a built server exactly where ZCode will launch it from (the plugin cache), over real MCP stdio.
// Focuses on what the conversation agent gets back: overview with shot ids, split_shot reporting, long paths.
// Usage: node dev/check-release.mjs ["C:\Users\LEGION\.zcode\cli\plugins\cache\storydesk-dev\storydesk\<version>\dist\server.mjs"]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const serverPath = process.argv[2] ? resolve(process.argv[2]) : resolve('dist/server.mjs');
const base = mkdtempSync(join(tmpdir(), 'storydesk-release-check-'));
const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };
const child = spawn(process.execPath, [serverPath], { env, stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => (stderr += d));

const pending = new Map();
let seq = 0;
let buffer = '';
child.stdout.on('data', (d) => {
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
const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
const request = (method, params) =>
  new Promise((res, rej) => {
    const id = ++seq;
    const timer = setTimeout(() => rej(new Error(`${method} timed out`)), 15000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      res(msg);
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
const tool = async (name, args) => {
  const r = await request('tools/call', { name, arguments: args ?? {} });
  if (r.error) throw new Error(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`);
  return r.result;
};
const text = (r) => r.content?.find((c) => c.type === 'text')?.text ?? '';

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};
const exit = (code) => {
  child.kill();
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  const failed = report.filter((r) => !r.ok);
  console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
  process.exit(code);
};

try {
  const init = await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'storydesk-release-check', version: '0' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  check('installed server starts and names its version', /storydesk/.test(init.result?.serverInfo?.name ?? ''), { server: init.result?.serverInfo?.name, version: init.result?.serverInfo?.version, serverPath });

  // no project yet: the agent must be told to ask the user, not to call tools that do not exist
  const stranded = await tool('edit_script', { ops: [{ op: 'set_project', patch: { title: 'x' } }] });
  check('without a project the agent is told to ask the user (no phantom tools named)', stranded.isError && /新建工程/.test(text(stranded)) && !/projects\.create/.test(text(stranded)), { text: text(stranded).slice(0, 120) });

  const loaded = await tool('storydesk_app', { method: 'sample.load' });
  check('sample project loads', !loaded.isError);

  const overview = await tool('get_overview', {});
  const raw = text(overview);
  // tools return { ok, …data } as structured content next to the readable text
  const payload = overview.structuredContent ?? null;
  let data = payload?.overview ?? payload ?? null;
  if (!data) {
    const brace = raw.indexOf('{');
    const bracket = raw.indexOf('[');
    const start = brace < 0 ? bracket : bracket < 0 ? brace : Math.min(brace, bracket);
    for (const end of [raw.lastIndexOf('}'), raw.lastIndexOf(']')]) {
      if (end <= start) continue;
      try {
        data = JSON.parse(raw.slice(start, end + 1));
        break;
      } catch {
        /* try the next delimiter */
      }
    }
  }
  if (!data) {
    console.log(JSON.stringify({ debug: 'overview shape', keys: Object.keys(overview), head: raw.slice(0, 900) }));
    exit(1);
  }
  const scenes = Array.isArray(data)
    ? data.flatMap((e) => e.scenes ?? [])
    : data.scenes ?? data.episodes?.flatMap((e) => e.scenes ?? []) ?? [];
  check('overview lists every scene with its shot ids', scenes.length >= 3 && scenes.every((s) => Array.isArray(s.shots) && s.shots.every((sh) => /^sh_/.test(sh.id ?? ''))), { scenes: scenes.length, shots: scenes.reduce((n, s) => n + s.shots.length, 0) });
  const json = JSON.stringify(data);
  check('paths come back in long form and durations are rounded', !/TRAEWO~1/.test(json) && !/\d+\.\d{2,}/.test(json), { root: data.root ?? data.projectsRoot ?? '(not in overview)' });

  // split a shot: the agent must learn the second half's id without re-reading
  const scene = scenes.find((s) => s.shots?.length > 0);
  if (!scene) {
    console.log(JSON.stringify({ debug: 'no scene with shots', sample: JSON.stringify(scenes[0] ?? data).slice(0, 600) }));
    exit(1);
  }
  const shot = scene.shots[0];
  const split = await tool('edit_storyboard', { ops: [{ op: 'split_shot', id: shot.id, atSeconds: Math.max(1, Math.round(shot.duration / 2)) }] });
  const second = text(split).match(/后半段镜头 id：(sh_[a-z0-9]+)/)?.[1];
  check('split_shot reports the second half id', !split.isError && !!second, { text: text(split).slice(0, 140) });
  if (second) {
    const renamed = await tool('edit_storyboard', { ops: [{ op: 'update_shot', id: second, patch: { notes: 'release check' } }] });
    check('the reported id is immediately usable', !renamed.isError, { text: text(renamed).slice(0, 100) });
  }

  // a reference that is not an id is dropped, and the agent is told so
  const warned = await tool('edit_storyboard', { ops: [{ op: 'update_shot', id: shot.id, patch: { refs: ['D:/not-an-id/frame.png', '小满'] } }] });
  check('unknown references are reported as ignored', !warned.isError && /已忽略 2 个不存在的引用/.test(text(warned)), { text: text(warned).slice(-160) });

  const snap = await tool('snapshot', { note: 'release check' });
  const snaps = await tool('list_snapshots', {});
  check('snapshot round trip works on the installed build', !snap.isError && !snaps.isError && /release check/.test(text(snaps)));

  exit(report.some((r) => !r.ok) ? 1 : 0);
} catch (e) {
  console.log(JSON.stringify({ fatal: String(e?.message ?? e), stderr: stderr.slice(-300) }));
  exit(1);
}
