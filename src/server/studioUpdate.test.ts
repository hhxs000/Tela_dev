import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { UPSTREAM_STUDIO } from '../core/studioInstall';
import type { StudioInstallSource } from '../core/studioInstall';
import { StoryDeskApp } from './api';
import { checkStudioUpdateTarget, executeStudioUpdate, githubDownloadCandidates, planStudioUpdate } from './studioInstall';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function updateZip(opts: { version?: string; extra?: Record<string, string | null> } = {}): Uint8Array {
  const version = opts.version ?? '0.5.7';
  const files: Record<string, Uint8Array> = {
    'studio/app.py': strToU8(`STUDIO_VERSION = "${version}"\n# Tela Studio\n`),
    'studio/core/new_module.py': strToU8('# new module in 0.5.7\n'),
    'LICENSE': strToU8('Source-Available Community License, Version 1.1\n'),
    'requirements.txt': strToU8('fastapi>=0.110.0\nuvicorn>=0.29.0\n'),
    'run_tela.py': strToU8('# new launcher\n'),
    '启动Tela创作中台.bat': strToU8('@echo off\r\nrem new launcher\r\n'),
  };
  for (const [name, text] of Object.entries(opts.extra ?? {})) {
    if (text !== null) files[name] = strToU8(text);
  }
  return zipSync(files);
}

function sourceFor(zip: Uint8Array, baseUrl: string): StudioInstallSource {
  return {
    ...UPSTREAM_STUDIO,
    version: '0.5.7',
    zipName: 'Tela-H3-Studio-v0.5.7.zip',
    zipUrl: `${baseUrl}/zip`,
    shaUrl: `${baseUrl}/sha`,
    zipBytes: zip.length,
    zipSha256: sha256(zip),
    extractedBytes: 4702020,
  };
}

type ServeMode = 'ok' | 'http500' | 'tampered' | 'badShaFile';

async function withUpstream(fixture: Uint8Array, fn: (ctx: { baseUrl: string; setMode: (m: ServeMode) => void; requests: string[] }) => Promise<void>): Promise<void> {
  let mode: ServeMode = 'ok';
  const requests: string[] = [];
  const shaText = `${sha256(fixture)}  Tela-H3-Studio-v0.5.7.zip\n`;
  const tampered = zipSync({ 'studio/app.py': strToU8('STUDIO_VERSION = "0.5.7"\n# Tela Studio\n'), 'tampered.txt': strToU8('x') });
  const server = createServer((req, res) => {
    const url = req.url ?? '';
    requests.push(`${req.method} ${url}`);
    if (url === '/sha') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(mode === 'badShaFile' ? `${'0'.repeat(64)}  Tela-H3-Studio-v0.5.7.zip\n` : shaText);
      return;
    }
    if (url === '/zip') {
      if (mode === 'http500') {
        res.writeHead(500);
        res.end('upstream error');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/zip' });
      res.end(Buffer.from(mode === 'tampered' ? tampered : fixture));
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn({ baseUrl: `http://127.0.0.1:${port}`, setMode: (m) => (mode = m), requests });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function closedPortBase(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

function makeOldStudio(root: string, version = '0.4.15'): string {
  mkdirSync(join(root, 'studio', '.venv'), { recursive: true });
  mkdirSync(join(root, 'studio', 'old_only'), { recursive: true });
  mkdirSync(join(root, 'models'), { recursive: true });
  mkdirSync(join(root, 'outputs'), { recursive: true });
  mkdirSync(join(root, 'bin'), { recursive: true });
  writeFileSync(join(root, 'studio', 'app.py'), `STUDIO_VERSION = "${version}"\n# old Tela Studio\n`);
  writeFileSync(join(root, 'studio', 'old_only', 'legacy.py'), '# old module\n');
  writeFileSync(join(root, 'studio', '.venv', 'pyvenv.cfg'), 'home = python\n');
  writeFileSync(join(root, 'run_tela.py'), '# old launcher\n');
  writeFileSync(join(root, 'requirements.txt'), '# old requirements\n');
  writeFileSync(join(root, 'LICENSE'), 'old license\n');
  writeFileSync(join(root, '启动Tela创作中台.bat'), '@echo off\r\nrem old launcher\r\n');
  writeFileSync(join(root, 'studio_config.json'), JSON.stringify({ models_dir: join(root, 'models'), llm_api_key: 'keep-secret' }));
  writeFileSync(join(root, 'models', 'model.safetensors'), 'big model marker');
  writeFileSync(join(root, 'outputs', 'result.mp4'), 'output marker');
  writeFileSync(join(root, 'bin', 'tela.exe'), 'engine marker');
  return root;
}

const studio: { baseUrl: string; installDir: string; modelDir: string } = { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: '' };

test('studioUpdate: target checks distinguish missing/non-Studio/updatable/up-to-date without writing', () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-update-target-'));
  try {
    const dataDir = join(base, 'data');
    mkdirSync(dataDir);
    const blank = planStudioUpdate({ dataDir, workspace: base, studio, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(blank.targetCheck.status, 'invalid');
    assert.equal(blank.updatable, false);
    assert.match(blank.blockReason ?? '', /缺少/);

    const missing = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: join(base, 'missing'), statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(missing.targetCheck.status, 'not-studio');
    assert.equal(missing.updatable, false);
    assert.match(missing.blockReason ?? '', /目录不存在/);

    const notStudio = join(base, 'plain');
    mkdirSync(notStudio);
    writeFileSync(join(notStudio, 'note.txt'), 'hello');
    const plainPlan = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: notStudio, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(plainPlan.targetCheck.status, 'not-studio');
    assert.match(plainPlan.blockReason ?? '', /没有找到 Tela Studio/);

    const oldStudio = makeOldStudio(join(base, 'old-studio'));
    const plan = planStudioUpdate({
      dataDir,
      workspace: base,
      studio,
      targetDir: oldStudio,
      statfsImpl: () => ({ freeGb: 48, path: base }),
      now: new Date('2026-12-21T10:00:00Z'),
    });
    assert.equal(plan.targetCheck.status, 'updatable');
    assert.equal(plan.currentVersion, '0.4.15');
    assert.equal(plan.version, '0.5.7');
    assert.equal(plan.updatable, true);
    assert.equal(plan.source.repo, 'panxxpan/Tela-H3-Studio');
    assert.equal(plan.source.repoBranchUrl, 'https://github.com/panxxpan/Tela-H3-Studio/tree/main');
    assert.equal(plan.estimated.modelsIncluded, false);
    assert.match(plan.estimated.note, /旧文件备份/);
    assert.match(plan.preserve.join('\n'), /models\//);
    assert.match(plan.preserve.join('\n'), /studio_config\.json/);
    assert.match(plan.preserve.join('\n'), /studio\/\.venv\//);
    assert.match(plan.replace.join('\n'), /studio\//);
    assert.match(plan.warnings.join('\n'), /models\/、outputs\/、studio_config\.json、studio\/\.venv\//);
    assert.match(plan.warnings.join('\n'), /不会启动、结束或重启任何 Studio 进程/);
    assert.match(plan.steps.join('\n'), /手动关闭/);
    assert.deepEqual(
      plan.downloads.map((d) => d.name),
      ['Tela-H3-Studio-v0.5.7.zip', 'SHA256SUMS.txt'],
    );
    assert.equal(plan.simulated, undefined);
    // read-only: nothing changed in the target
    assert.match(readFileSync(join(oldStudio, 'studio', 'app.py'), 'utf8'), /0\.4\.15/);

    // newer / same version is up to date and blocked
    const sameStudio = makeOldStudio(join(base, 'same-studio'), '0.5.7');
    const same = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: sameStudio, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(same.targetCheck.status, 'up-to-date');
    assert.equal(same.updatable, false);
    assert.match(same.blockReason ?? '', /不需要更新/);
    const newerStudio = makeOldStudio(join(base, 'newer-studio'), '0.6.0');
    const newer = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: newerStudio, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(newer.targetCheck.status, 'up-to-date');
    assert.match(newer.targetCheck.message, /还新/);

    // low disk blocks before anything is downloaded
    const noSpace = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: oldStudio, statfsImpl: () => ({ freeGb: 0.001, path: base }) });
    assert.equal(noSpace.updatable, false);
    assert.match(noSpace.blockReason ?? '', /空间不足/);

    // plan id changes with target or current version
    const other = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: makeOldStudio(join(base, 'other-studio')), statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.notEqual(other.planId, plan.planId);
    assert.equal(checkStudioUpdateTarget(oldStudio).status, 'updatable');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioUpdate: github URLs get mirror fallbacks; other URLs stay as-is', () => {
  const direct = 'https://github.com/panxxpan/Tela-H3-Studio/releases/download/v0.5.7/Tela-H3-Studio-v0.5.7.zip';
  const urls = githubDownloadCandidates(direct);
  assert.equal(urls[0], direct);
  assert.ok(urls.some((u) => u.startsWith('https://gh-proxy.org/') && u.endsWith(direct)));
  assert.ok(urls.some((u) => u.startsWith('https://gh-proxy.com/') && u.endsWith(direct)));
  assert.deepEqual(githubDownloadCandidates('http://127.0.0.1:1234/zip'), ['http://127.0.0.1:1234/zip']);
});

test('studioUpdate: updates program files from the verified archive and keeps models/outputs/config/.venv untouched', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-update-ok-'));
  try {
    const fixture = updateZip();
    await withUpstream(fixture, async ({ baseUrl, requests }) => {
      const dataDir = join(base, 'data');
      mkdirSync(dataDir);
      const source = sourceFor(fixture, baseUrl);
      const target = makeOldStudio(join(base, 'my-studio'));
      const plan = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: target, source, statfsImpl: () => ({ freeGb: 48, path: base }) });
      assert.equal(plan.updatable, true);
      const before = requests.length;
      const result = await executeStudioUpdate({ plan, dataDir, workspace: base, source });
      assert.equal(result.installDir, target);
      assert.equal(result.targetPath, target);
      assert.equal(result.version, '0.5.7');
      assert.equal(result.previousVersion, '0.4.15');
      assert.equal(result.bytes, fixture.length);
      assert.ok(result.backupDir && existsSync(result.backupDir));
      assert.match(result.log.join('\n'), /SHA-256 核对通过/);
      assert.match(result.log.join('\n'), /已更新 6 个文件/);
      assert.match(result.log.join('\n'), /用户文件未被改动/);
      assert.match(result.log.join('\n'), /没有启动、结束或重启任何 Studio 进程/);

      // program files replaced / added
      assert.match(readFileSync(join(target, 'studio', 'app.py'), 'utf8'), /STUDIO_VERSION = "0\.5\.7"/);
      assert.ok(existsSync(join(target, 'studio', 'core', 'new_module.py')));
      assert.match(readFileSync(join(target, 'run_tela.py'), 'utf8'), /new launcher/);
      assert.match(readFileSync(join(target, 'requirements.txt'), 'utf8'), /uvicorn/);
      assert.match(readFileSync(join(target, '启动Tela创作中台.bat'), 'utf8'), /new launcher/);
      // old-only files and user data stay untouched
      assert.ok(existsSync(join(target, 'studio', 'old_only', 'legacy.py')));
      assert.equal(readFileSync(join(target, 'studio_config.json'), 'utf8'), JSON.stringify({ models_dir: join(target, 'models'), llm_api_key: 'keep-secret' }));
      assert.equal(readFileSync(join(target, 'models', 'model.safetensors'), 'utf8'), 'big model marker');
      assert.equal(readFileSync(join(target, 'outputs', 'result.mp4'), 'utf8'), 'output marker');
      assert.equal(readFileSync(join(target, 'bin', 'tela.exe'), 'utf8'), 'engine marker');
      assert.equal(readFileSync(join(target, 'studio', '.venv', 'pyvenv.cfg'), 'utf8'), 'home = python\n');
      // backup holds the old program files + manifest
      assert.match(readFileSync(join(result.backupDir, 'studio', 'app.py'), 'utf8'), /0\.4\.15/);
      assert.match(readFileSync(join(result.backupDir, 'run_tela.py'), 'utf8'), /old launcher/);
      const manifest = JSON.parse(readFileSync(join(result.backupDir, 'manifest.json'), 'utf8')) as { fromVersion: string; toVersion: string; files: string[] };
      assert.equal(manifest.fromVersion, '0.4.15');
      assert.equal(manifest.toVersion, '0.5.7');
      assert.ok(manifest.files.includes('studio/core/new_module.py'));
      // no staging/tmp leftovers
      assert.deepEqual(readdirSync(base).filter((n) => n.includes('.updating-')), []);
      assert.equal(existsSync(join(dataDir, 'studio-update-tmp')), false);
      // network: sha + zip once each
      assert.deepEqual(
        requests.slice(before).sort(),
        ['GET /sha', 'GET /zip'],
      );
      // second plan now sees up-to-date
      const after = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: target, source, statfsImpl: () => ({ freeGb: 48, path: base }) });
      assert.equal(after.targetCheck.status, 'up-to-date');
      assert.equal(after.updatable, false);
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioUpdate: network/tampered/bad checksum fail without changing the target and can be retried', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-update-fail-'));
  try {
    const fixture = updateZip();
    await withUpstream(fixture, async ({ baseUrl, setMode }) => {
      const dataDir = join(base, 'data');
      mkdirSync(dataDir);
      const source = sourceFor(fixture, baseUrl);
      const target = makeOldStudio(join(base, 'my-studio'));
      const snapshot = () => {
        const files = ['studio/app.py', 'run_tela.py', 'requirements.txt', 'LICENSE', 'studio_config.json', 'models/model.safetensors'];
        return files.map((f) => readFileSync(join(target, f), 'utf8'));
      };
      const before = snapshot();
      const makePlan = () => planStudioUpdate({ dataDir, workspace: base, studio, targetDir: target, source, statfsImpl: () => ({ freeGb: 48, path: base }) });

      setMode('http500');
      await assert.rejects(() => executeStudioUpdate({ plan: makePlan(), dataDir, workspace: base, source }), /程序包下载失败：HTTP 500/);
      setMode('tampered');
      await assert.rejects(() => executeStudioUpdate({ plan: makePlan(), dataDir, workspace: base, source }), /SHA-256 不一致/);
      setMode('badShaFile');
      await assert.rejects(() => executeStudioUpdate({ plan: makePlan(), dataDir, workspace: base, source }), /校验文件与插件核对时的 SHA-256 不一致/);
      assert.deepEqual(snapshot(), before);
      assert.equal(existsSync(join(target, 'studio', 'core')), false);
      assert.equal(existsSync(join(dataDir, 'studio-update-tmp')), false);
      assert.deepEqual(readdirSync(base).filter((n) => n.includes('.updating-')), []);

      // retry succeeds once upstream is healthy
      setMode('ok');
      const result = await executeStudioUpdate({ plan: makePlan(), dataDir, workspace: base, source });
      assert.equal(result.version, '0.5.7');
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioUpdate: a mid-write failure rolls back already replaced files and removes newly added ones', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-update-rollback-'));
  try {
    const fixture = updateZip();
    await withUpstream(fixture, async ({ baseUrl }) => {
      const dataDir = join(base, 'data');
      mkdirSync(dataDir);
      const source = sourceFor(fixture, baseUrl);
      const target = makeOldStudio(join(base, 'my-studio'));
      // make one archive destination a directory so writing fails part-way through the overlay
      mkdirSync(join(target, 'studio', 'core', 'new_module.py'), { recursive: true });
      const oldApp = readFileSync(join(target, 'studio', 'app.py'), 'utf8');
      const oldLauncher = readFileSync(join(target, 'run_tela.py'), 'utf8');
      const oldLicense = readFileSync(join(target, 'LICENSE'), 'utf8');

      const plan = planStudioUpdate({ dataDir, workspace: base, studio, targetDir: target, source, statfsImpl: () => ({ freeGb: 48, path: base }) });
      await assert.rejects(() => executeStudioUpdate({ plan, dataDir, workspace: base, source }), /被目录占用.*已恢复更新前的文件/);
      assert.equal(readFileSync(join(target, 'studio', 'app.py'), 'utf8'), oldApp);
      assert.equal(readFileSync(join(target, 'run_tela.py'), 'utf8'), oldLauncher);
      assert.equal(readFileSync(join(target, 'LICENSE'), 'utf8'), oldLicense);
      assert.equal(existsSync(join(target, 'studio', 'core', 'new_module.py', 'index')), false);
      assert.equal(existsSync(join(dataDir, 'studio-update-tmp')), false);
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioUpdate: env.update.plan / env.update require confirm + matching planId and save the updated install dir', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-update-rpc-'));
  try {
    const fixture = updateZip();
    await withUpstream(fixture, async ({ baseUrl }) => {
      const dataDir = join(base, 'data');
      const ws = join(base, 'ws');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(ws, { recursive: true });
      const source = sourceFor(fixture, baseUrl);
      const target = makeOldStudio(join(base, 'rpc-studio'));
      const app = new StoryDeskApp({ dataDir, pluginRoot: base, workspace: ws }, { studioSource: source, studioStatfs: () => ({ freeGb: 48, path: base }) });

      const closed = await closedPortBase();
      await app.handle('env.studio.save', { baseUrl: closed, installDir: target });
      const configBefore = readFileSync(join(dataDir, 'config.json'), 'utf8');
      const planned = (await app.handle('env.update.plan', {})) as { ok: boolean; plan: { targetPath: string; planId: string; updatable: boolean; currentVersion: string; version: string } };
      assert.equal(planned.ok, true);
      assert.equal(planned.plan.targetPath, target);
      assert.equal(planned.plan.currentVersion, '0.4.15');
      assert.equal(planned.plan.version, '0.5.7');
      assert.equal(planned.plan.updatable, true);
      assert.equal(readFileSync(join(dataDir, 'config.json'), 'utf8'), configBefore);
      assert.match(readFileSync(join(target, 'studio', 'app.py'), 'utf8'), /0\.4\.15/);

      await assert.rejects(() => app.handle('env.update', { targetDir: target, planId: planned.plan.planId }), /单独确认/);
      await assert.rejects(() => app.handle('env.update', { targetDir: target, planId: 'upd_wrong', confirm: true }), /变化|重新核对/);

      const updated = (await app.handle('env.update', { targetDir: target, planId: planned.plan.planId, confirm: true })) as {
        ok: boolean;
        installDir: string;
        version: string;
        previousVersion: string;
        backupDir: string;
        studio: { installDir: string };
        log: string[];
      };
      assert.equal(updated.ok, true);
      assert.equal(updated.installDir, target);
      assert.equal(updated.version, '0.5.7');
      assert.equal(updated.previousVersion, '0.4.15');
      assert.ok(updated.backupDir && existsSync(updated.backupDir));
      assert.equal(updated.studio.installDir, target);
      assert.match(readFileSync(join(target, 'studio', 'app.py'), 'utf8'), /STUDIO_VERSION = "0\.5\.7"/);

      // updating again is blocked as up-to-date through RPC
      const again = (await app.handle('env.update.plan', { targetDir: target })) as { plan: { updatable: boolean; blockReason: string | null } };
      assert.equal(again.plan.updatable, false);
      assert.match(again.plan.blockReason ?? '', /不需要更新/);
      await assert.rejects(() => app.handle('env.update', { targetDir: target, planId: planned.plan.planId, confirm: true }), /变化|重新核对/);
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
