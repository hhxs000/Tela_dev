import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildStudioEnvReport, isCompatibleStudioVersion } from '../core/studioEnv';
import { StoryDeskApp } from './api';
import { applyConfigPatch, defaultConfig, normalizeConfig } from './config';
import { normalizeBaseUrl, parseLoopbackUrl, probeStudioEnv } from './studioEnv';

function studioStatus(over: { version?: string; ffmpeg_ok?: boolean; ffmpeg_version?: string; models_dir?: string } = {}) {
  return {
    version: over.version ?? '0.5.0',
    config: { models_dir: over.models_dir ?? '/tmp/tela-models', llm_api_key: 'sk-secret-must-not-leak' },
    env: {
      root_dir: '/opt/tela',
      ram_total_gb: 32,
      active_gpu_device: 0,
      gpus: [{ index: 0, name: 'NVIDIA GeForce RTX 4070', driver_version: '566.36', vram_total_gb: 12, vram_free_gb: 10.4, gpu_cc: 89 }],
      doctor: {
        tela_exists: true,
        tela_version: '0.5.21',
        gpu_name: 'NVIDIA GeForce RTX 4070',
        vram_total_gb: 12,
        vram_free_gb: 10.4,
        ram_total_gb: 32,
        cuda_runtime_version: 12080,
        cuda_driver_version: 12080,
        cuda_toolkit: 'cu12',
      },
      cublas_ok: true,
      cuda_toolkit: 'cu12',
      ffmpeg_ok: over.ffmpeg_ok ?? true,
      ffmpeg_version: over.ffmpeg_version ?? '7.1',
      ffmpeg_path: 'C:/ffmpeg/bin/ffmpeg.exe',
      driver: { driver_version: '566.36', driver_ok: true },
      drives: [],
    },
    models: { catalog: [] },
  };
}

async function withHttp(handler: (url: string, method: string, res: import('node:http').ServerResponse) => void, fn: (baseUrl: string) => Promise<void>) {
  const seen: { url: string; method: string }[] = [];
  const server = createServer((req, res) => {
    seen.push({ url: req.url ?? '', method: req.method ?? '' });
    handler(req.url ?? '', req.method ?? '', res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  return seen;
}

async function closedPortBase(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

test('studioEnv: base URL normalisation and loopback-only rule', () => {
  assert.equal(normalizeBaseUrl(''), 'http://127.0.0.1:17860');
  assert.equal(normalizeBaseUrl('127.0.0.1:17860/'), 'http://127.0.0.1:17860');
  assert.equal(normalizeBaseUrl('http://localhost:17860/api/'), 'http://localhost:17860');
  assert.ok(parseLoopbackUrl('http://127.0.0.1:17860'));
  assert.ok(parseLoopbackUrl('http://localhost:17860'));
  assert.equal(parseLoopbackUrl('http://192.168.1.20:17860'), null);
  assert.equal(parseLoopbackUrl('http://user:pw@127.0.0.1:17860'), null);
  assert.equal(parseLoopbackUrl('ftp://127.0.0.1'), null);
});

test('studioEnv: connected Studio reads versions/hardware/ffmpeg/model dir without leaking status secrets', async () => {
  const seen = await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(studioStatus()));
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({
        baseUrl,
        env: {},
        homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')),
        runImpl: async () => {
          throw new Error('local commands must not run when Studio already answered');
        },
        statfsImpl: () => ({ freeGb: 48, path: '/tmp/tela-models' }),
        now: new Date('2026-12-21T10:00:00Z'),
      });
      assert.equal(report.state, 'connected');
      assert.equal(report.stateLabel, 'Studio 已连接');
      assert.equal(report.ready, true);
      assert.equal(report.compatible, true);
      assert.equal(report.version, '0.5.0');
      assert.equal(report.supported, '0.5.x');
      assert.equal(report.facts.engineVersion, '0.5.21');
      assert.equal(report.facts.gpu, 'NVIDIA GeForce RTX 4070');
      assert.equal(report.facts.vramTotalGb, 12);
      assert.equal(report.facts.vramFreeGb, 10.4);
      assert.equal(report.facts.ramTotalGb, 32);
      assert.equal(report.facts.driver, '566.36');
      assert.equal(report.facts.cuda, '12.8');
      assert.equal(report.facts.cudaOk, true);
      assert.equal(report.facts.ffmpeg, 'v7.1');
      assert.equal(report.facts.ffmpegOk, true);
      assert.equal(report.installDir, '/opt/tela');
      assert.equal(report.facts.modelDir, '/tmp/tela-models');
      assert.equal(report.facts.diskFreeGb, 48);
      assert.equal(report.nextStep.action, 'model-plan');
      assert.equal(report.nextStep.actionLabel, '查看模型方案');
      assert.ok(report.models, 'connected report carries the sanitized model snapshot');
      assert.equal(report.models?.catalogAvailable, false);
      assert.equal(report.models?.devices[0].gpuCc, 89);
      assert.equal(report.models?.activeDevice, 0);
      assert.equal(report.models?.modelsDir, '/tmp/tela-models');
      assert.equal(report.models?.diskFreeGb, 48);
      assert.equal(report.checkedAt, '2026-12-21T10:00:00.000Z');
      assert.ok(report.log.some((l) => l.includes('GET') && l.includes('/api/status')));
      assert.ok(report.log.some((l) => l.includes('version=0.5.0')));
      assert.ok(!JSON.stringify(report).includes('sk-secret'), 'Studio status secrets never reach the report');
    },
  );
  assert.deepEqual(seen, [{ url: '/api/status', method: 'GET' }]);
});

test('studioEnv: Studio FFmpeg first line is shortened to the version token', async () => {
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(studioStatus({ ffmpeg_version: 'ffmpeg version 9.0.2-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers' })));
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({ baseUrl, env: {}, homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')), runImpl: async () => null, statfsImpl: () => null });
      assert.equal(report.facts.ffmpeg, 'v9.0.2-full_build-www.gyan.dev');
    },
  );
});

test('studioEnv: connected but FFmpeg missing → one highlighted fix, not ready', async () => {
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(studioStatus({ ffmpeg_ok: false })));
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({ baseUrl, env: {}, homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')), runImpl: async () => null, statfsImpl: () => null });
      assert.equal(report.state, 'connected');
      assert.equal(report.ready, false);
      assert.match(report.summary, /FFmpeg 不可用/);
      assert.match(report.nextStep.title, /FFmpeg/);
      assert.equal(report.nextStep.action, 'recheck');
      assert.equal(report.facts.ffmpegOk, false);
    },
  );
});

test('studioEnv: a non-Studio service on the port is port-conflict, never "stopped"', async () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'storydesk-env-home-'));
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body>another app</body></html>');
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({
        baseUrl,
        env: { LOCALAPPDATA: join(fakeHome, 'local'), ProgramFiles: join(fakeHome, 'pf') },
        homeDir: fakeHome,
        runImpl: async () => null,
        totalmemImpl: () => 16 * 1024 ** 3,
        statfsImpl: () => null,
      });
      assert.equal(report.state, 'port-conflict');
      assert.equal(report.stateLabel, '端口被其他程序占用');
      assert.equal(report.ready, false);
      assert.equal(report.nextStep.action, 'recheck');
      assert.ok(report.log.some((l) => l.includes('没有结束、重启或改动任何进程')));
      assert.ok(!/kill|taskkill|stop-process/i.test(report.log.join('\n')));
    },
  );
  // a 404 from something else is also a conflict, not an "installed Studio"
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"nope"}');
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({ baseUrl, env: { LOCALAPPDATA: join(fakeHome, 'local'), ProgramFiles: join(fakeHome, 'pf') }, homeDir: fakeHome, runImpl: async () => null, totalmemImpl: () => 1024 ** 3 });
      assert.equal(report.state, 'port-conflict');
      assert.ok(report.log.some((l) => l.includes('HTTP 404')));
    },
  );
  rmSync(fakeHome, { recursive: true, force: true });
});

test('studioEnv: Studio outside 0.5.x is incompatible; status is still shown for diagnosis', async () => {
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(studioStatus({ version: '0.4.9' })));
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({ baseUrl, env: {}, homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')), statfsImpl: () => null });
      assert.equal(report.state, 'incompatible');
      assert.equal(report.stateLabel, 'Studio 版本不兼容');
      assert.equal(report.compatible, false);
      assert.equal(report.ready, false);
      assert.equal(report.version, '0.4.9');
      assert.match(report.summary, /0\.4\.9/);
      assert.match(report.nextStep.title, /0\.5\.x/);
      assert.equal(report.facts.studioVersion, '0.4.9');
    },
  );
});

test('studioEnv: closed port + install folder → installed-not-running, no reinstall advice, local hardware via read-only probes', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-env-install-'));
  const home = join(base, 'home');
  mkdirSync(join(base, 'studio'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(base, 'studio', 'app.py'), 'STUDIO_VERSION = "0.5.0"\n# Tela Studio\n');
  writeFileSync(join(base, 'studio_config.json'), JSON.stringify({ models_dir: join(base, 'models') }));
  const commands: { file: string; args: string[] }[] = [];
  try {
    const baseUrl = await closedPortBase();
    const report = await probeStudioEnv({
      baseUrl,
      env: { STORYDESK_STUDIO_DIR: base, LOCALAPPDATA: join(home, 'local'), ProgramFiles: join(home, 'pf') },
      homeDir: home,
      totalmemImpl: () => 16 * 1024 ** 3,
      runImpl: async (file, args) => {
        commands.push({ file, args });
        if (file === 'nvidia-smi' && args.length) return 'NVIDIA GeForce RTX 4060, 8192, 6144, 555.55\n';
        if (file === 'nvidia-smi') return 'Driver Version: 555.55  CUDA Version: 12.6\n';
        if (file === 'ffmpeg') return 'ffmpeg version 7.1-full Copyright (c) 2000-2024\n';
        return null;
      },
      statfsImpl: (path) => ({ freeGb: 48, path }),
    });
    assert.equal(report.state, 'installed-not-running');
    assert.equal(report.stateLabel, '已安装，未启动');
    assert.equal(report.ready, false);
    assert.equal(report.installDir, base);
    assert.equal(report.facts.studioVersion, null);
    assert.equal(report.facts.gpu, 'NVIDIA GeForce RTX 4060');
    assert.equal(report.facts.vramTotalGb, 8);
    assert.equal(report.facts.vramFreeGb, 6);
    assert.equal(report.facts.ramTotalGb, 16);
    assert.equal(report.facts.driver, '555.55');
    assert.equal(report.facts.cuda, '12.6');
    assert.equal(report.facts.ffmpeg, 'v7.1-full');
    assert.equal(report.facts.modelDir, join(base, 'models'));
    assert.equal(report.facts.diskFreeGb, 48);
    assert.match(report.nextStep.title, /启动 Tela Studio/);
    assert.match(report.nextStep.detail, /不会引导重装/);
    assert.equal(report.nextStep.action, 'recheck');
    assert.ok(report.log.some((l) => l.includes('发现 Studio 安装目录')));
    // only read-only probe commands are ever launched
    assert.ok(commands.every((c) => c.file === 'nvidia-smi' || c.file === 'ffmpeg'));
    assert.ok(commands.every((c) => !c.args.some((a) => /kill|stop|taskkill|start/i.test(a))));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioEnv: nothing running and no install folder → not-found, suggests writing first', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-env-empty-'));
  const home = join(base, 'home');
  mkdirSync(home, { recursive: true });
  try {
    const baseUrl = await closedPortBase();
    const calls: string[] = [];
    const report = await probeStudioEnv({
      baseUrl,
      env: { LOCALAPPDATA: join(home, 'local'), ProgramFiles: join(home, 'pf') },
      homeDir: home,
      totalmemImpl: () => 16 * 1024 ** 3,
      runImpl: async (file) => {
        calls.push(file);
        return null;
      },
      statfsImpl: () => {
        throw new Error('no disk drive to check without a model dir');
      },
    });
    assert.equal(report.state, 'not-found');
    assert.equal(report.stateLabel, '还没找到 Tela Studio');
    assert.equal(report.ready, false);
    assert.equal(report.installDir, null);
    assert.equal(report.facts.ramTotalGb, 16);
    assert.equal(report.facts.gpu, null);
    assert.equal(report.facts.ffmpegOk, false);
    assert.equal(report.facts.modelDir, null);
    assert.equal(report.facts.diskFreeGb, null);
    assert.equal(report.nextStep.action, 'install-plan');
    assert.equal(report.nextStep.actionLabel, '查看安装计划');
    assert.match(report.nextStep.title, /安装 Tela Studio/);
    assert.match(report.summary, /先核对安装计划/);
    assert.ok(report.log.some((l) => l.includes('没有找到 Tela Studio 安装目录')));
    assert.ok(!report.log.some((l) => l.includes('安装程序')));
    assert.ok(calls.includes('nvidia-smi') && calls.includes('ffmpeg'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('studioEnv: a hanging status request times out and is reported as no response', async () => {
  const home = mkdtempSync(join(tmpdir(), 'storydesk-env-home-'));
  try {
    const report = await probeStudioEnv({
      baseUrl: 'http://127.0.0.1:17860',
      timeoutMs: 25,
      env: { LOCALAPPDATA: join(home, 'local'), ProgramFiles: join(home, 'pf') },
      homeDir: home,
      fetchImpl: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        })) as unknown as typeof fetch,
      runImpl: async () => null,
      totalmemImpl: () => 16 * 1024 ** 3,
    });
    assert.equal(report.state, 'not-found');
    assert.ok(report.log.some((l) => l.includes('请求超时')));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('studioEnv: non-loopback addresses are refused before any request is made', async () => {
  let fetched = false;
  const report = await probeStudioEnv({
    baseUrl: 'http://192.168.1.50:17860',
    env: {},
    homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')),
    fetchImpl: (async () => {
      fetched = true;
      throw new Error('should not fetch');
    }) as unknown as typeof fetch,
    runImpl: async () => null,
    totalmemImpl: () => 1024 ** 3,
  });
  assert.equal(fetched, false);
  assert.equal(report.state, 'not-found');
  assert.ok(report.log.some((l) => l.includes('回环地址')));
});

test('studioEnv: version range and report copy helpers', () => {
  assert.equal(isCompatibleStudioVersion('0.5.0'), true);
  assert.equal(isCompatibleStudioVersion('v0.5.21'), true);
  assert.equal(isCompatibleStudioVersion('0.5'), true);
  assert.equal(isCompatibleStudioVersion('0.4.9'), false);
  assert.equal(isCompatibleStudioVersion('0.6.0'), false);
  assert.equal(isCompatibleStudioVersion('0.5.0-beta'), false);
  assert.equal(isCompatibleStudioVersion('unknown'), false);
  const report = buildStudioEnvReport({
    state: 'connected',
    baseUrl: 'http://127.0.0.1:17860',
    version: '0.5.0',
    facts: {
      studioVersion: '0.5.0',
      engineVersion: '0.5.21',
      gpu: 'GPU',
      ffmpeg: 'v7.1',
      ffmpegOk: true,
      modelDir: '/models',
    },
  });
  assert.equal(report.ready, true);
  assert.equal(report.nextStep.action, 'model-plan');
  assert.equal(report.nextStep.actionLabel, '查看模型方案');
  assert.equal(report.models, null);
});

test('studioEnv: model snapshot is whitelisted — catalog, GPUs, extra dirs and reasons only, never secrets or raw paths', async () => {
  const full = {
    ...studioStatus(),
    config: {
      models_dir: 'D:\\Tela\\models',
      extra_models_dirs: ['E:\\Tela\\models-extra'],
      model_download_source: 'modelscope',
      llm_api_key: 'sk-secret-must-not-leak',
      mcp_lan_token: 'lan-secret-must-not-leak',
    },
    env: {
      ...studioStatus().env,
      active_gpu_device: 1,
      gpus: [
        { index: 0, name: 'NVIDIA GeForce RTX 4070', driver_version: '566.36', vram_total_gb: 12, vram_free_gb: 10.4, gpu_cc: 89 },
        { index: 1, name: 'NVIDIA GeForce RTX 5090', driver_version: '572.10', vram_total_gb: 32, vram_free_gb: 30.2, gpu_cc: 120 },
      ],
    },
    models: {
      catalog: [
        {
          id: 'qwen3vl_int4',
          name: 'Qwen3-VL 32B 文本编码器 (INT4 W4A8 · 轻量首推)',
          category: 'text_encoders',
          filename: 'qwen3vl_32b_minimax_h3_int4.safetensors',
          size_gb: 14.73,
          group: 'core',
          precision: 'int4',
          installed: true,
          abs_path: 'D:\\Tela\\models\\text_encoders\\qwen3vl_32b_minimax_h3_int4.safetensors',
          hf_path: 'text_encoders/qwen3vl_32b_minimax_h3_int4.safetensors',
        },
        {
          id: 'dit_fl2va_int4',
          name: 'FL2VA 首帧视频主模型 (INT4)',
          category: 'diffusion_models',
          filename: 'minimax-h3-fl2va-int4.safetensors',
          size_gb: 11.78,
          group: 'dit_int4',
          role: 'fl2va',
          precision: 'int4',
          installed: false,
          has_download_cache: true,
        },
      ],
      incompatible_dit: [
        {
          filename: 'bad-mixed-runtime.safetensors',
          size_gb: 9.1,
          role: 'fl2va',
          precision: 'int8',
          reason: '混合 runtime 量化底模：comfy_quant 布局与 Tela 不兼容',
          abs_path: 'D:\\secret\\bad-mixed-runtime.safetensors',
        },
      ],
      extra_roots_summary: [{ path: 'E:\\Tela\\models-extra', exists: true, installed_count: 1, checkpoint_count: 0 }],
    },
  };
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(full));
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({
        baseUrl,
        env: {},
        homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')),
        runImpl: async () => {
          throw new Error('local commands must not run when Studio already answered');
        },
        statfsImpl: () => ({ freeGb: 48, path: 'D:\\Tela\\models' }),
      });
      assert.equal(report.state, 'connected');
      const snap = report.models!;
      assert.ok(snap);
      assert.equal(snap.available, true);
      assert.equal(snap.catalogAvailable, true);
      assert.equal(snap.catalog.length, 2);
      assert.equal(snap.catalog[0].installed, true);
      assert.equal(snap.catalog[1].installed, false);
      assert.equal(snap.catalog[1].hasDownloadCache, true);
      assert.equal(snap.catalog[1].role, 'fl2va');
      assert.equal(snap.incompatible.length, 1);
      assert.match(snap.incompatible[0].reason, /不兼容/);
      assert.deepEqual(snap.extraDirs, [{ path: 'E:\\Tela\\models-extra', exists: true, installedCount: 1, checkpointCount: 0 }]);
      assert.equal(snap.modelsDir, 'D:\\Tela\\models');
      assert.equal(snap.diskFreeGb, 48);
      assert.equal(snap.diskPath, 'D:\\Tela\\models');
      assert.equal(snap.downloadSource, 'modelscope');
      assert.equal(snap.devices.length, 2);
      assert.equal(snap.activeDevice, 1);
      assert.equal(snap.devices[0].gpuCc, 89);
      assert.equal(snap.devices[0].recommendedPrecision, 'int4');
      assert.equal(snap.devices[1].gpuCc, 120);
      assert.equal(snap.devices[1].isBlackwell, true);
      assert.equal(snap.devices[1].recommendedPrecision, 'nvfp4');
      assert.equal(snap.devices[1].ccSupported, true);
      const dumped = JSON.stringify(report);
      for (const secret of ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'abs_path', 'hf_path', 'D:\\\\secret']) {
        assert.ok(!dumped.includes(secret), `report must not leak ${secret}`);
      }
      assert.ok(report.log.some((l) => l.includes('模型目录：共 2 项') && l.includes('不兼容 1 项')));
    },
  );
});

test('studioEnv: missing catalog list is reported as unavailable instead of guessing', async () => {
  const noCatalog = { ...studioStatus(), models: {} };
  await withHttp(
    (_url, _method, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(noCatalog));
    },
    async (baseUrl) => {
      const report = await probeStudioEnv({
        baseUrl,
        env: {},
        homeDir: mkdtempSync(join(tmpdir(), 'storydesk-env-home-')),
        runImpl: async () => null,
        statfsImpl: () => null,
      });
      assert.equal(report.state, 'connected');
      assert.ok(report.models);
      assert.equal(report.models?.catalogAvailable, false);
      assert.match(report.models?.reason ?? '', /没有模型目录清单/);
      assert.ok(report.log.some((l) => l.includes('没有返回模型目录清单')));
    },
  );
});

test('config: studio block defaults, persists through normalizeConfig, patches independently of AI providers', () => {
  const base = defaultConfig();
  assert.deepEqual(base.studio, { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: '' });
  const loaded = normalizeConfig({ ai: { providers: {}, activeProviderId: 'glm' }, studio: { baseUrl: 'http://127.0.0.1:18000/', installDir: ' D:\\Tela ', modelDir: ' E:\\models ' } });
  assert.deepEqual(loaded.studio, { baseUrl: 'http://127.0.0.1:18000', installDir: 'D:\\Tela', modelDir: 'E:\\models' });
  const patched = applyConfigPatch(base, { studio: { baseUrl: '127.0.0.1:18060', modelDir: 'D:\\Tela\\models' } });
  assert.equal(patched.studio.baseUrl, '127.0.0.1:18060');
  assert.equal(patched.studio.modelDir, 'D:\\Tela\\models');
  assert.equal(patched.ai.providers.length, base.ai.providers.length);
  assert.equal(patched.ai.activeProviderId, base.ai.activeProviderId);
  // an old config without a studio block gets the default loopback address
  assert.equal(normalizeConfig({}).studio.baseUrl, 'http://127.0.0.1:17860');
});

test('env.probe RPC: StoryDeskApp wires the configured Studio address to the probe report', async () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-env-app-'));
  try {
    await withHttp(
      (_url, _method, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(studioStatus()));
      },
      async (baseUrl) => {
        mkdirSync(join(base, 'data'), { recursive: true });
        writeFileSync(join(base, 'data', 'config.json'), JSON.stringify({ studio: { baseUrl, installDir: '', modelDir: '' } }));
        const app = new StoryDeskApp({ dataDir: join(base, 'data'), pluginRoot: base, workspace: join(base, 'ws') });
        const res = (await app.handle('env.probe', {})) as { ok: boolean; report: { state: string; version: string; ready: boolean; baseUrl: string } };
        assert.equal(res.ok, true);
        assert.equal(res.report.state, 'connected');
        assert.equal(res.report.version, '0.5.0');
        assert.equal(res.report.ready, true);
        assert.equal(res.report.baseUrl, baseUrl);
      },
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
