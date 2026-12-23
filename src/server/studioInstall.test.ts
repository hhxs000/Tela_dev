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
import { checkStudioInstallTarget, executeStudioInstall, planStudioInstall } from './studioInstall';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function fixtureZip(opts: { version?: string; appPy?: string | null; license?: string | null; extra?: Record<string, string | null> } = {}): Uint8Array {
  const version = opts.version ?? '0.5.7';
  const files: Record<string, Uint8Array> = {};
  const appPy = opts.appPy === undefined ? `STUDIO_VERSION = "${version}"\n# Tela Studio\n` : opts.appPy;
  if (appPy !== null) files['studio/app.py'] = strToU8(appPy);
  if (opts.license !== null) files['LICENSE'] = strToU8(opts.license ?? 'Source-Available Community License, Version 1.1\n');
  files['requirements.txt'] = strToU8('fastapi>=0.110.0\nuvicorn>=0.29.0\n');
  files['run_tela.py'] = strToU8('# launcher\n');
  files['启动Tela创作中台.bat'] = strToU8('@echo off\r\nrem launcher\r\n');
  for (const [name, text] of Object.entries(opts.extra ?? {})) {
    if (text === null) continue;
    files[name] = strToU8(text);
  }
  return zipSync(files);
}

function sourceFor(zip: Uint8Array, baseUrl: string, over: Partial<StudioInstallSource> = {}): StudioInstallSource {
  return {
    ...UPSTREAM_STUDIO,
    version: '0.5.7',
    zipName: 'Tela-H3-Studio-v0.5.7.zip',
    zipUrl: `${baseUrl}/zip`,
    shaUrl: `${baseUrl}/sha`,
    zipBytes: zip.length,
    zipSha256: sha256(zip),
    extractedBytes: 4702020,
    ...over,
  };
}

type ServeMode = 'ok' | 'http500' | 'tampered' | 'badShaFile';

async function withUpstream(fixture: Uint8Array, fn: (ctx: { baseUrl: string; setMode: (m: ServeMode) => void; requests: string[] }) => Promise<void>): Promise<void> {
  let mode: ServeMode = 'ok';
  const requests: string[] = [];
  const shaText = `${sha256(fixture)}  Tela-H3-Studio-v0.5.7.zip\n`;
  const tampered = zipSync({
    'studio/app.py': strToU8('STUDIO_VERSION = "0.5.7"\n# Tela Studio\n'),
    LICENSE: strToU8('Source-Available Community License, Version 1.1\n'),
    'tampered.txt': strToU8('different bytes'),
  });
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

const studio: { baseUrl: string; installDir: string; modelDir: string } = { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: '' };

test('studioInstall: plan preview lists source/version/licence/target/space/deps/env/downloads and writes nothing', () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-plan-'));
  try {
    const dataDir = join(base, 'data');
    mkdirSync(dataDir);
    const plan = planStudioInstall({
      dataDir,
      workspace: base,
      studio,
      statfsImpl: () => ({ freeGb: 48, path: base }),
      now: new Date('2026-12-21T10:00:00Z'),
    });
    assert.equal(plan.version, '0.5.7');
    assert.equal(plan.source.repo, 'panxxpan/Tela-H3-Studio');
    assert.match(plan.source.licenseName, /Community License 1\.1/);
    assert.equal(plan.targetPath, join(dataDir, 'studio', 'TelaStudio-0.5.7'));
    assert.equal(plan.targetCheck.status, 'new');
    assert.equal(plan.installable, true);
    assert.equal(plan.blockReason, null);
    assert.equal(plan.estimated.modelsIncluded, false);
    assert.equal(plan.estimated.downloadBytes, 1410688 + 93);
    assert.match(plan.estimated.note, /1\.35 MB/);
    assert.match(plan.estimated.note, /4\.48 MB/);
    assert.match(plan.dependencies.join('\n'), /Python 3\.9/);
    assert.match(plan.dependencies.join('\n'), /模型权重/);
    assert.match(plan.envVars.join('\n'), /不写系统环境变量/);
    assert.match(plan.envVars.join('\n'), /PYTHONPATH/);
    assert.deepEqual(
      plan.downloads.map((d) => d.name),
      ['Tela-H3-Studio-v0.5.7.zip', 'SHA256SUMS.txt'],
    );
    assert.match(plan.steps.join('\n'), /启动Tela创作中台\.bat/);
    assert.match(plan.steps.join('\n'), /重新检测/);
    assert.match(plan.warnings.join('\n'), /不会启动、结束或重启任何 Studio 进程/);
    assert.match(plan.warnings.join('\n'), /不下载模型/);
    assert.equal(plan.simulated, undefined);
    assert.ok(!existsSync(plan.targetPath));
    assert.ok(!existsSync(join(dataDir, 'studio')));
    // a different target changes the plan id (an old confirmation cannot be reused)
    const other = planStudioInstall({ dataDir, workspace: base, studio, targetDir: join(base, 'isolated-new'), statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.notEqual(other.planId, plan.planId);
    assert.equal(other.targetCheck.status, 'new');
    // the port comes from the user's chosen Studio address
    const customPort = planStudioInstall({ dataDir, workspace: base, studio: { ...studio, baseUrl: 'http://127.0.0.1:17861' }, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(customPort.port, 17861);
    assert.equal(customPort.startUrl, 'http://127.0.0.1:17861');
    assert.match(customPort.envVars.join('\n'), /TELA_PORT=17861/);
    // low disk blocks before anything is downloaded
    const noSpace = planStudioInstall({ dataDir, workspace: base, studio, statfsImpl: () => ({ freeGb: 0.001, path: base }) });
    assert.equal(noSpace.installable, false);
    assert.match(noSpace.blockReason ?? '', /空间不足/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioInstall: target checks never overwrite an existing Studio, non-empty dir, or a folder inside a Studio', () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-target-'));
  try {
    const existing = join(base, 'existing-studio');
    mkdirSync(join(existing, 'studio'), { recursive: true });
    writeFileSync(join(existing, 'studio', 'app.py'), 'STUDIO_VERSION = "0.5.0"\n# Tela Studio\n');
    writeFileSync(join(existing, 'keep.txt'), 'my studio file');
    const busy = join(base, 'busy-folder');
    mkdirSync(busy);
    writeFileSync(join(busy, 'keep.txt'), 'do not touch');
    const empty = join(base, 'empty-folder');
    mkdirSync(empty);
    const aFile = join(base, 'a-file.txt');
    writeFileSync(aFile, 'file');

    const checkExisting = checkStudioInstallTarget(existing);
    assert.equal(checkExisting.status, 'existing-studio');
    assert.equal(checkExisting.existingVersion, '0.5.0');
    assert.match(checkExisting.message, /不会覆盖/);
    const planExisting = planStudioInstall({ dataDir: join(base, 'data'), workspace: base, studio, targetDir: existing, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(planExisting.installable, false);
    assert.match(planExisting.blockReason ?? '', /已有 Tela Studio v0\.5\.0 安装/);
    assert.match(planExisting.blockReason ?? '', /直接连接/);

    const planBusy = planStudioInstall({ dataDir: join(base, 'data'), workspace: base, studio, targetDir: busy, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(planBusy.targetCheck.status, 'existing-nonempty');
    assert.equal(planBusy.installable, false);
    assert.match(planBusy.blockReason ?? '', /不会写入或覆盖/);

    const nested = join(existing, 'nested', 'sub');
    const planNested = planStudioInstall({ dataDir: join(base, 'data'), workspace: base, studio, targetDir: nested, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(planNested.targetCheck.status, 'inside-studio');
    assert.equal(planNested.installable, false);
    assert.match(planNested.blockReason ?? '', /已有 Studio 目录里面/);
    assert.equal(existsSync(join(existing, 'nested')), false);

    const planEmpty = planStudioInstall({ dataDir: join(base, 'data'), workspace: base, studio, targetDir: empty, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(planEmpty.targetCheck.status, 'existing-empty');
    assert.equal(planEmpty.installable, true);

    const planFile = planStudioInstall({ dataDir: join(base, 'data'), workspace: base, studio, targetDir: aFile, statfsImpl: () => ({ freeGb: 48, path: base }) });
    assert.equal(planFile.targetCheck.status, 'invalid');
    assert.equal(planFile.installable, false);

    assert.equal(readFileSync(join(existing, 'keep.txt'), 'utf8'), 'my studio file');
    assert.equal(readFileSync(join(busy, 'keep.txt'), 'utf8'), 'do not touch');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioInstall: isolated install verifies SHA-256 + structure, unpacks into a new folder and leaves other studios untouched', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-install-ok-'));
  try {
    const fixture = fixtureZip();
    await withUpstream(fixture, async ({ baseUrl, setMode, requests }) => {
      setMode('ok');
      const dataDir = join(base, 'data');
      mkdirSync(dataDir);
      const source = sourceFor(fixture, baseUrl);
      // an unrelated Studio the user already has: must stay exactly as it was
      const mine = join(base, 'my-studio');
      mkdirSync(join(mine, 'studio'), { recursive: true });
      writeFileSync(join(mine, 'studio', 'app.py'), 'STUDIO_VERSION = "0.5.0"\n# Tela Studio\n');
      writeFileSync(join(mine, 'sentinel.txt'), 'keep me');

      const plan = planStudioInstall({ dataDir, workspace: base, studio, source, statfsImpl: () => ({ freeGb: 48, path: base }) });
      assert.equal(plan.installable, true);
      assert.equal(existsSync(plan.targetPath), false);
      const result = await executeStudioInstall({ plan, dataDir, workspace: base, source });
      assert.equal(result.installDir, plan.targetPath);
      assert.equal(result.targetPath, plan.targetPath);
      assert.equal(result.version, '0.5.7');
      assert.equal(result.bytes, fixture.length);
      assert.match(result.log.join('\n'), /SHA-256 核对通过/);
      assert.match(result.log.join('\n'), /没有启动、结束或重启任何 Studio 进程/);
      assert.match(readFileSync(join(plan.targetPath, 'studio', 'app.py'), 'utf8'), /STUDIO_VERSION = "0\.5\.7"/);
      assert.ok(existsSync(join(plan.targetPath, 'LICENSE')));
      assert.ok(existsSync(join(plan.targetPath, '启动Tela创作中台.bat')));
      assert.ok(existsSync(join(plan.targetPath, 'requirements.txt')));
      // no staging leftovers beside the target, no temp downloads left behind
      assert.deepEqual(
        readdirSync(join(dataDir, 'studio')).filter((name) => name.includes('.installing-')),
        [],
      );
      assert.equal(existsSync(join(dataDir, 'studio-install-tmp')), false);
      // existing Studio untouched
      assert.equal(readFileSync(join(mine, 'sentinel.txt'), 'utf8'), 'keep me');
      assert.match(readFileSync(join(mine, 'studio', 'app.py'), 'utf8'), /0\.5\.0/);
      // the plan itself made no network request; execute fetched sha then zip once each
      assert.deepEqual(
        requests.filter((r) => r.includes('/sha') || r.includes('/zip')).sort(),
        ['GET /sha', 'GET /zip'],
      );
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioInstall: network failure, tampered package and bad checksum all roll back and can be retried', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-install-fail-'));
  try {
    const fixture = fixtureZip();
    await withUpstream(fixture, async ({ baseUrl, setMode, requests }) => {
      const dataDir = join(base, 'data');
      mkdirSync(dataDir);
      const source = sourceFor(fixture, baseUrl);
      const target = join(base, 'isolated', 'target');
      const makePlan = () => planStudioInstall({ dataDir, workspace: base, studio, targetDir: target, source, statfsImpl: () => ({ freeGb: 48, path: base }) });

      // 1. upstream HTTP 500 → rollback (including the parent folder we created), then retry works
      setMode('http500');
      let plan = makePlan();
      assert.equal(plan.installable, true);
      await assert.rejects(() => executeStudioInstall({ plan, dataDir, workspace: base, source }), /程序包下载失败：HTTP 500/);
      assert.equal(existsSync(target), false);
      assert.equal(existsSync(join(base, 'isolated')), false);
      assert.equal(existsSync(join(dataDir, 'studio-install-tmp')), false);

      setMode('ok');
      const okResult = await executeStudioInstall({ plan, dataDir, workspace: base, source });
      assert.equal(okResult.installDir, target);
      assert.match(readFileSync(join(target, 'studio', 'app.py'), 'utf8'), /0\.5\.7/);
      rmSync(target, { recursive: true, force: true });
      rmSync(join(base, 'isolated'), { recursive: true, force: true });

      // 2. tampered zip bytes (same checksum file, different content) → rejected before extraction
      setMode('tampered');
      plan = makePlan();
      await assert.rejects(() => executeStudioInstall({ plan, dataDir, workspace: base, source }), /SHA-256 不一致/);
      assert.equal(existsSync(target), false);
      assert.equal(existsSync(join(base, 'isolated')), false);

      // 3. checksum file does not match the pinned SHA-256 → stops before downloading the package
      setMode('badShaFile');
      plan = makePlan();
      const before = requests.length;
      await assert.rejects(() => executeStudioInstall({ plan, dataDir, workspace: base, source }), /校验文件与插件核对时的 SHA-256 不一致/);
      assert.ok(!requests.slice(before).some((r) => r.includes('/zip')), 'zip is not downloaded when the checksum file disagrees');
      assert.equal(existsSync(target), false);

      // 4. existing empty target stays empty after a failed attempt, then installs cleanly on retry
      const emptyTarget = join(base, 'empty-target');
      mkdirSync(emptyTarget);
      setMode('tampered');
      const emptyPlan = planStudioInstall({ dataDir, workspace: base, studio, targetDir: emptyTarget, source, statfsImpl: () => ({ freeGb: 48, path: base }) });
      assert.equal(emptyPlan.targetCheck.status, 'existing-empty');
      assert.equal(emptyPlan.installable, true);
      await assert.rejects(() => executeStudioInstall({ plan: emptyPlan, dataDir, workspace: base, source }), /SHA-256 不一致/);
      assert.equal(existsSync(emptyTarget), true);
      assert.deepEqual(readdirSync(emptyTarget), []);
      setMode('ok');
      const retried = await executeStudioInstall({ plan: emptyPlan, dataDir, workspace: base, source });
      assert.equal(retried.installDir, emptyTarget);
      assert.ok(existsSync(join(emptyTarget, 'studio', 'app.py')));
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioInstall: unsafe archive paths, wrong version and missing required files are rejected without writing the target', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-install-bad-'));
  try {
    const cases: { name: string; zip: Uint8Array; pattern: RegExp }[] = [
      { name: 'zip-slip', zip: fixtureZip({ extra: { '../evil.txt': 'escaped' } }), pattern: /不安全的路径/ },
      { name: 'missing app.py', zip: fixtureZip({ appPy: null }), pattern: /没有找到 studio\/app\.py/ },
      { name: 'missing LICENSE', zip: fixtureZip({ license: null }), pattern: /没有找到 LICENSE/ },
      { name: 'version mismatch', zip: fixtureZip({ version: '0.5.0' }), pattern: /版本是 0\.5\.0.*不一致/ },
    ];
    for (const [i, item] of cases.entries()) {
      await withUpstream(item.zip, async ({ baseUrl }) => {
        const dataDir = join(base, `data-${i}`);
        mkdirSync(dataDir);
        const source = sourceFor(item.zip, baseUrl);
        const plan = planStudioInstall({ dataDir, workspace: base, studio, source, statfsImpl: () => ({ freeGb: 48, path: base }) });
        await assert.rejects(() => executeStudioInstall({ plan, dataDir, workspace: base, source }), item.pattern, item.name);
        assert.equal(existsSync(plan.targetPath), false, `${item.name}: target must not exist`);
        assert.equal(existsSync(join(base, 'evil.txt')), false, `${item.name}: zip-slip file must not be written`);
        assert.equal(existsSync(join(dataDir, 'studio-install-tmp')), false, `${item.name}: temp dir cleaned`);
      });
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioInstall: env.studio.save validates loopback + Studio folder; env.install requires confirm/planId and saves the install dir', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-install-rpc-'));
  try {
    const fixture = fixtureZip();
    await withUpstream(fixture, async ({ baseUrl }) => {
      const dataDir = join(base, 'data');
      const ws = join(base, 'ws');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(ws, { recursive: true });
      const source = sourceFor(fixture, baseUrl);
      const existing = join(base, 'existing-studio');
      mkdirSync(join(existing, 'studio'), { recursive: true });
      writeFileSync(join(existing, 'studio', 'app.py'), 'STUDIO_VERSION = "0.5.0"\n# Tela Studio\n');
      const notStudio = join(base, 'not-studio');
      mkdirSync(notStudio, { recursive: true });
      writeFileSync(join(notStudio, 'readme.txt'), 'hello');

      const app = new StoryDeskApp({ dataDir, pluginRoot: base, workspace: ws }, { studioSource: source, studioStatfs: () => ({ freeGb: 48, path: base }) });

      // 连接现有 Studio: non-loopback refused, non-Studio folder refused, valid folder + port saved
      await assert.rejects(() => app.handle('env.studio.save', { baseUrl: 'http://192.168.1.20:17860', installDir: '' }), /回环地址/);
      await assert.rejects(() => app.handle('env.studio.save', { baseUrl: 'http://127.0.0.1:17860', installDir: notStudio }), /没有找到 Tela Studio/);
      const saved = (await app.handle('env.studio.save', { baseUrl: 'http://127.0.0.1:18060/', installDir: existing })) as { ok: boolean; studio: { baseUrl: string; installDir: string } };
      assert.equal(saved.ok, true);
      assert.equal(saved.studio.baseUrl, 'http://127.0.0.1:18060');
      assert.equal(saved.studio.installDir, existing);
      const persisted = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8')) as { studio: { baseUrl: string; installDir: string } };
      assert.equal(persisted.studio.baseUrl, 'http://127.0.0.1:18060');
      assert.equal(persisted.studio.installDir, existing);
      assert.equal(app.publicConfig().studio.installDir, existing);

      // point the probe at a closed loopback port so no real Studio is involved
      const closed = await closedPortBase();
      await app.handle('env.studio.save', { baseUrl: closed, installDir: '' });

      // preview is read-only
      const configBefore = readFileSync(join(dataDir, 'config.json'), 'utf8');
      const planned = (await app.handle('env.install.plan', {})) as { ok: boolean; plan: { targetPath: string; planId: string; installable: boolean; targetCheck: { status: string } } };
      assert.equal(planned.ok, true);
      assert.equal(planned.plan.targetCheck.status, 'new');
      assert.equal(planned.plan.installable, true);
      assert.equal(existsSync(planned.plan.targetPath), false);
      assert.equal(readFileSync(join(dataDir, 'config.json'), 'utf8'), configBefore);

      // existing Studio target is blocked through RPC too
      const blocked = (await app.handle('env.install.plan', { targetDir: existing })) as { plan: { installable: boolean; targetCheck: { status: string } } };
      assert.equal(blocked.plan.targetCheck.status, 'existing-studio');
      assert.equal(blocked.plan.installable, false);
      await assert.rejects(() => app.handle('env.install', { targetDir: existing, planId: 'x', confirm: true }), /变化|重新核对/);

      // separate confirmation + matching plan id are required
      await assert.rejects(() => app.handle('env.install', { targetDir: planned.plan.targetPath, planId: planned.plan.planId }), /单独确认/);
      await assert.rejects(() => app.handle('env.install', { targetDir: planned.plan.targetPath, planId: 'plan_wrong', confirm: true }), /变化|重新核对/);

      const installed = (await app.handle('env.install', { targetDir: planned.plan.targetPath, planId: planned.plan.planId, confirm: true })) as {
        ok: boolean;
        installDir: string;
        version: string;
        studio: { installDir: string };
        log: string[];
      };
      assert.equal(installed.ok, true);
      assert.equal(installed.installDir, planned.plan.targetPath);
      assert.equal(installed.version, '0.5.7');
      assert.equal(installed.studio.installDir, planned.plan.targetPath);
      assert.match(installed.log.join('\n'), /没有启动、结束或重启任何 Studio 进程/);
      const after = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8')) as { studio: { installDir: string } };
      assert.equal(after.studio.installDir, planned.plan.targetPath);

      // re-probe sees the new install (closed port → installed-not-running)
      const probed = (await app.handle('env.probe', {})) as { ok: boolean; report: { state: string; installDir: string | null } };
      assert.equal(probed.ok, true);
      assert.equal(probed.report.state, 'installed-not-running');
      assert.equal(probed.report.installDir, planned.plan.targetPath);
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioInstall: existing empty target install still works through the RPC path and a blocked plan never touches the directory', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-install-empty-rpc-'));
  try {
    const fixture = fixtureZip();
    await withUpstream(fixture, async ({ baseUrl }) => {
      const dataDir = join(base, 'data');
      const ws = join(base, 'ws');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(ws, { recursive: true });
      writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ studio: { baseUrl: await closedPortBase(), installDir: '', modelDir: '' } }));
      const source = sourceFor(fixture, baseUrl);
      const app = new StoryDeskApp({ dataDir, pluginRoot: base, workspace: ws }, { studioSource: source, studioStatfs: () => ({ freeGb: 48, path: base }) });
      const empty = join(base, 'fresh-empty');
      mkdirSync(empty);
      const planned = (await app.handle('env.install.plan', { targetDir: empty })) as { plan: { targetPath: string; planId: string; installable: boolean; targetCheck: { status: string } } };
      assert.equal(planned.plan.targetCheck.status, 'existing-empty');
      assert.equal(planned.plan.installable, true);
      const res = (await app.handle('env.install', { targetDir: empty, planId: planned.plan.planId, confirm: true })) as { ok: boolean; installDir: string };
      assert.equal(res.ok, true);
      assert.equal(res.installDir, empty);
      assert.ok(existsSync(join(empty, 'studio', 'app.py')));
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
