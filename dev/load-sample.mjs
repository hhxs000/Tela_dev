// Load the first-run sample through the installed plugin server, exactly as the panel's
// "载入示例" button does — handy to prepare a real workspace before opening the side panel.
// Usage: node dev/load-sample.mjs <server.mjs> <workspace> <dataDir>
import { spawn } from 'node:child_process';

const [server, workspace, dataDir] = process.argv.slice(2);
if (!server || !workspace || !dataDir) {
  console.error('usage: node dev/load-sample.mjs <server.mjs> <workspace> <dataDir>');
  process.exit(2);
}
const child = spawn(process.execPath, [server], { cwd: workspace, env: { ...process.env, STORYDESK_WORKSPACE: workspace, STORYDESK_DATA: dataDir }, stdio: ['pipe', 'pipe', 'ignore'] });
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
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 15000);
    pending.set(id, (msg) => (clearTimeout(timer), resolve(msg)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });

await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'storydesk-load-sample', version: '0' } });
child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
const r = await request('tools/call', { name: 'storydesk_app', arguments: { method: 'sample.load' } });
const text = r.result?.content?.[0]?.text ?? JSON.stringify(r.error ?? r);
try {
  const env = JSON.parse(text);
  console.log(JSON.stringify({ ok: env.ok, path: env.path, title: env.project?.title, scenes: Object.keys(env.project?.scenes ?? {}).length, error: env.error }));
} catch {
  console.log(text.slice(0, 300));
}
child.kill();
