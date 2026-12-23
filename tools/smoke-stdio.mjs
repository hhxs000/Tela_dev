#!/usr/bin/env node
// StoryDesk stdio smoke test — exercises the bundled MCP server end to end.
//
//   node tools/smoke-stdio.mjs [path/to/dist/server.mjs]
//
// Spawns `node dist/server.mjs` (build first: `npm run build`), or the server you name — pass the
// copy in ../storydesk-release to test exactly what ZCode installs — talks newline-delimited JSON-RPC
// over stdio in a throwaway temp workspace, and walks through:
//   initialize → panel resource → tools/list → sample.load → project.commit → project.check
//   → lint.run → export.run (markdown/fountain/csv/xlsx/pipeline) → snapshots → assets.upload → assets.read
// Exits 0 when every assertion passes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = process.argv[2] ? resolve(process.argv[2]) : join(root, 'dist', 'server.mjs');

// 1x1 transparent PNG
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const workDir = join(tmpdir(), `storydesk-smoke-${Date.now()}`);
const dataDir = join(workDir, 'data');
const workspace = join(workDir, 'ws');
mkdirSync(dataDir, { recursive: true });
mkdirSync(workspace, { recursive: true });

const child = spawn(process.execPath, [serverPath], {
  env: { ...process.env, STORYDESK_WORKSPACE: workspace, STORYDESK_DATA: dataDir },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let nextId = 1;
const pending = new Map();
let buffer = '';

child.stdout.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let at = buffer.indexOf('\n');
  while (at >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (line) {
      try {
        const message = JSON.parse(line);
        if (message.id !== undefined && pending.has(message.id)) {
          pending.get(message.id)(message);
          pending.delete(message.id);
        }
      } catch {
        console.error('unparseable line:', line.slice(0, 200));
      }
    }
    at = buffer.indexOf('\n');
  }
});
let stderrText = '';
child.stderr.on('data', (chunk) => {
  stderrText += chunk.toString('utf8');
});

function request(method, params) {
  const id = nextId++;
  const message = { jsonrpc: '2.0', id, method, params: params ?? {} };
  return new Promise((resolveRequest, rejectRequest) => {
    const timer = setTimeout(() => rejectRequest(new Error(`timeout waiting for ${method}`)), 30000);
    pending.set(id, (response) => {
      clearTimeout(timer);
      resolveRequest(response);
    });
    child.stdin.write(JSON.stringify(message) + '\n');
  });
}

function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params ?? {} }) + '\n');
}

/** storydesk_app RPC → the envelope inside structuredContent */
async function rpc(method, params = {}) {
  const response = await request('tools/call', { name: 'storydesk_app', arguments: { method, params } });
  assert.equal(response.error, undefined, `tools/call ${method} transport error: ${JSON.stringify(response.error ?? null)}`);
  const envelope = response.result?.structuredContent;
  assert.ok(envelope, `no structuredContent from ${method}`);
  return envelope;
}

/** one of the agent-facing tools → its structured content (fails on transport or tool errors) */
async function tool(name, args) {
  const response = await request('tools/call', { name, arguments: args });
  assert.equal(response.error, undefined, `tools/call ${name} transport error: ${JSON.stringify(response.error ?? null)}`);
  const result = response.result ?? {};
  assert.ok(!result.isError, `${name} failed: ${result.content?.[0]?.text ?? JSON.stringify(result)}`);
  return result;
}

const steps = [];
function step(name) {
  steps.push(name);
  console.error(`· ${name}`);
}

try {
  step('initialize');
  const init = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'storydesk-smoke', version: '0.0.1' },
  });
  assert.ok(init.result?.serverInfo?.name === 'storydesk', 'serverInfo.name');
  notify('notifications/initialized');

  step('resources/read ui://storydesk/panel.html');
  const resource = await request('resources/read', { uri: 'ui://storydesk/panel.html' });
  const content = resource.result?.contents?.[0];
  assert.equal(content?.uri, 'ui://storydesk/panel.html');
  assert.match(content?.mimeType ?? '', /text\/html/);
  assert.ok(content?.text?.includes('<!doctype html'), 'panel html served (placeholder ok)');
  console.error(`  panel bytes: ${content.text.length}`);

  step('tools/list');
  const tools = await request('tools/list', {});
  const names = tools.result.tools.map((t) => t.name);
  for (const wanted of ['open_board', 'get_overview', 'read_script', 'edit_script', 'edit_storyboard', 'edit_bible', 'import_assets', 'run_skill', 'check_script', 'export_project', 'snapshot', 'restore_snapshot', 'list_snapshots', 'storydesk_app']) {
    assert.ok(names.includes(wanted), `tool ${wanted} registered`);
  }
  const appTool = tools.result.tools.find((t) => t.name === 'storydesk_app');
  assert.deepEqual(appTool?._meta?.ui?.visibility, ['app'], 'storydesk_app hidden from the model');
  for (const visible of ['edit_script', 'open_board']) {
    const tool = tools.result.tools.find((t) => t.name === visible);
    assert.equal(tool?._meta?.ui?.visibility?.[0], 'model', `${visible} visible`);
    assert.equal(tool?._meta?.ui?.resourceUri, 'ui://storydesk/panel.html', `${visible} bound to panel`);
  }
  assert.deepEqual(tools.result.tools.find((t) => t.name === 'open_board')?._meta?.['openai/ui'], { preferredDisplayMode: 'fullscreen' }, 'open_board fullscreen');
  console.error(`  tools: ${names.join(', ')}`);

  step('sample.load');
  const loaded = await rpc('sample.load', { name: 'storydesk-sample' });
  assert.equal(loaded.ok, true, `sample.load ok: ${JSON.stringify(loaded.error ?? {})}`);
  assert.ok(loaded.path && loaded.project, 'sample.load returns project + path');
  console.error(`  project: ${loaded.project.title} · ${loaded.project.episodes.length} 集 · rev ${loaded.project.revision} @ ${loaded.path}`);

  step('project.commit add_block');
  const sceneId = loaded.project.episodes[0].scenes[0];
  const committed = await rpc('project.commit', {
    ops: [{ op: 'add_block', sceneId, block: { type: 'dialogue', speakerLabel: '测试员', text: '冒烟测试台词。' } }],
  });
  assert.equal(committed.ok, true, `commit ok: ${JSON.stringify(committed.error ?? {})}`);
  assert.ok(committed.changes.length >= 1, 'changes reported');
  console.error(`  changes: ${committed.changes.join('; ')}`);

  step('project.check');
  const check = await rpc('project.check', {});
  assert.equal(check.ok, true);
  assert.equal(check.revision, loaded.project.revision + 1, 'revision bumped once');
  assert.equal(check.path, loaded.path);

  step('edit_script with an invented id, then remove it by that same name');
  const added = await tool('edit_script', { ops: [{ op: 'add_block', sceneId, block: { id: 'b_smoke_test', type: 'sound', text: '汽笛。' } }] });
  const realId = added.structuredContent?.ids?.b_smoke_test;
  assert.match(String(realId), /^b_[a-z0-9]{8}$/, `the invented id is reported with a block-prefixed real id: ${JSON.stringify(added.structuredContent)}`);
  const removed = await tool('edit_script', { ops: [{ op: 'remove_block', id: 'b_smoke_test' }] });
  assert.equal(removed.structuredContent?.ok, true, `remove_block by the invented name works: ${JSON.stringify(removed.structuredContent)}`);

  step('lint.run');
  const lint = await rpc('lint.run', {});
  assert.equal(lint.ok, true, `lint ok: ${JSON.stringify(lint.error ?? {})}`);
  assert.ok(Array.isArray(lint.issues), 'issues array');
  console.error(`  issues: ${lint.issues.length}`);

  step('export.run markdown+fountain+csv+xlsx+pipeline');
  const exported = await rpc('export.run', { formats: ['markdown', 'fountain', 'csv', 'xlsx', 'pipeline'] });
  assert.equal(exported.ok, true, `export ok: ${JSON.stringify(exported.error ?? {})}`);
  assert.equal(exported.files.length, 5, '5 files');
  for (const file of exported.files) {
    const size = statSync(file.path).size;
    assert.ok(size > 40, `${file.name} written (${size} B)`);
    console.error(`  ${file.name}: ${size} B`);
  }
  const xlsxBytes = readFileSync(exported.files.find((f) => f.format === 'xlsx').path);
  assert.equal(xlsxBytes[0], 0x50, 'xlsx starts with PK');
  const mdFile = exported.files.find((f) => f.format === 'markdown');
  const mdText = readFileSync(mdFile.path, 'utf8');
  assert.ok(mdText.includes('冒烟测试台词。'), 'committed block visible in script.md export');
  assert.ok(exported.inline.markdown && exported.inline.csv, 'inline payloads present');

  step('snapshot.create / list / restore');
  const snap = await rpc('snapshot.create', { note: 'smoke snapshot' });
  assert.equal(snap.ok, true, `snapshot ok: ${JSON.stringify(snap.error ?? {})}`);
  const list = await rpc('snapshot.list', {});
  assert.ok(list.snapshots.some((s) => s.id === snap.snapshot.id), 'snapshot listed');
  const restored = await rpc('snapshot.restore', { id: snap.snapshot.id });
  assert.equal(restored.ok, true);
  assert.ok(restored.project.revision > check.revision, 'restore bumps revision');

  step('assets.upload.* with 1x1 PNG');
  const png = Buffer.from(PNG_BASE64, 'base64');
  const begin = await rpc('assets.upload.begin', { name: 'pixel.png', size: png.length });
  assert.equal(begin.ok, true, `upload begin ok: ${JSON.stringify(begin.error ?? {})}`);
  const chunked = await rpc('assets.upload.chunk', { uploadId: begin.uploadId, offset: 0, dataBase64: PNG_BASE64 });
  assert.equal(chunked.received, png.length, 'all bytes received');
  const finished = await rpc('assets.upload.finish', { uploadId: begin.uploadId });
  assert.equal(finished.ok, true, `upload finish ok: ${JSON.stringify(finished.error ?? {})}`);
  assert.equal(finished.asset.kind, 'image');
  assert.equal(finished.asset.width, 1, 'PNG dimensions probed');
  assert.equal(finished.asset.height, 1);
  assert.ok(finished.project.assets[finished.asset.id], 'asset record added to active project server-side');
  const stored = join(dirname(finished.path), finished.asset.file);
  assert.equal(statSync(stored).size, png.length, 'file bytes on disk');

  step('assets.read');
  const read = await rpc('assets.read', { id: finished.asset.id });
  assert.equal(read.ok, true);
  assert.equal(read.dataBase64, PNG_BASE64, 'round-trip identical bytes');

  step('previz.task.create + import_previz (manifest text)');
  const previzSceneId = loaded.project.episodes[0].scenes.find((id) => loaded.project.scenes[id].shots.length > 0);
  assert.ok(previzSceneId, 'sample has a scene with shots');
  const previzShotId = loaded.project.scenes[previzSceneId].shots[0];
  const previzTask = await rpc('previz.task.create', { sceneId: previzSceneId, shotIds: [previzShotId] });
  assert.equal(previzTask.ok, true, `previz.task.create ok: ${JSON.stringify(previzTask.error ?? {})}`);
  assert.ok(previzTask.task?.id, 'task created');
  const previzDir = join(dirname(loaded.path), 'previz', previzSceneId);
  mkdirSync(previzDir, { recursive: true });
  writeFileSync(join(previzDir, 'first.png'), png);
  writeFileSync(join(previzDir, 'last.png'), png);
  writeFileSync(join(previzDir, 'clip.mp4'), 'smoke-previz-clip');
  writeFileSync(
    join(previzDir, 'previz.json'),
    JSON.stringify({
      schema: 'storydesk.previz@1',
      projectId: loaded.project.id,
      episodeId: loaded.project.episodes[0].id,
      sceneId: previzSceneId,
      fps: 24,
      resolution: [960, 540],
      keyframeResolution: [1280, 720],
      shots: [{ shotId: previzShotId, firstFrame: 'first.png', lastFrame: 'last.png', video: 'clip.mp4' }],
    }),
  );
  const imported = await tool('import_previz', { manifestPath: `previz/${previzSceneId}/previz.json` });
  assert.equal(imported.structuredContent?.ok, true, 'import_previz ok');
  assert.equal(imported.structuredContent.shots.length, 1, 'one shot imported');
  assert.equal(imported.structuredContent.assets.length, 3, '3 previz assets registered');
  const importText = imported.content?.[0]?.text ?? '';
  assert.match(importText, /^已导入第 1 场/, `import text starts with the scene title: ${importText}`);
  assert.ok(!importText.includes('第 第'), `no duplicated 第 in import text: ${importText}`);
  assert.match(importText, /1-1/, 'shot number in import text');
  const requests = await tool('previz_requests', { includeFinished: true });
  assert.equal(requests.structuredContent?.tasks?.[0]?.status, 'done', 'task completed by import_previz');

  step('bootstrap');
  const boot = await rpc('bootstrap', {});
  assert.equal(boot.ok, true);
  assert.ok(boot.config.ai.providers.length >= 4, 'seed providers present');
  assert.ok(boot.config.projectsRoot, 'projectsRoot in public config');
  assert.equal(typeof boot.config.ai.providers[0].apiKey, 'undefined', 'no raw keys in public config');
  assert.ok(boot.projects.length >= 1, 'sample project listed');
  assert.equal(boot.active?.path, loaded.path, 'active points at the open project');

  console.log('\nSMOKE OK — all steps passed');
  console.log(`workspace: ${workDir}`);
  console.log(`stderr from server:\n${stderrText.split('\n').slice(0, 4).join('\n')}`);
  process.exitCode = 0;
} catch (error) {
  console.error('\nSMOKE FAILED:', error instanceof Error ? error.stack : error);
  console.error('server stderr:\n' + stderrText.slice(-3000));
  process.exitCode = 1;
} finally {
  child.kill();
  setTimeout(() => {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* temp cleanup best effort */
    }
  }, 300).unref?.();
}
