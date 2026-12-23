import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoryDeskApp } from './api';
import { downloadJobPath } from './studioDownload';
import { fetchStudioTask, reconcileDownloadJob, startStudioModelDownload } from './studioDownload';
import type { DownloadJob, DownloadPreview } from '../core/modelDownload';

const VIDEO_IDS = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'];

const CATALOG = [
  { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_32b_minimax_h3_int4.safetensors', size_gb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
  { id: 'qwen3vl_int8', name: 'Qwen3-VL INT8', category: 'text_encoders', filename: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', size_gb: 27.1, group: 'core', precision: 'int8', role: 'text_encoder' },
  { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'minimax_h3_video_vae_int8_convrot.safetensors', size_gb: 2.4, group: 'core' },
  { id: 'audio_vae_fp32', name: 'Audio VAE FP32', category: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', size_gb: 0.5, group: 'core' },
  { id: 'image_vae_2d', name: 'Image VAE 2D', category: 'vae', filename: 'ostris_h3_image_vae_fp16.safetensors', size_gb: 1.11, group: 'core' },
  { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int4.safetensors', size_gb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
  { id: 'dit_fl2va_int8', name: 'FL2VA INT8', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int8.safetensors', size_gb: 21, group: 'dit_int8', precision: 'int8', role: 'fl2va' },
  { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'lora_lightx2v_fl2va_8step.safetensors', size_gb: 1.96, group: 'lora' },
];

interface FakeTaskItem {
  id: string;
  name: string;
  state: string;
  source?: string;
}

interface FakeStudio {
  baseUrl: string;
  installed: Set<string>;
  downloadSource: string;
  cublasOk: boolean;
  ffmpegOk: boolean;
  task: {
    running: boolean;
    taskType: string;
    title: string;
    progressText: string;
    elapsedSec: number;
    lastError: string;
    downloadItems: FakeTaskItem[];
  };
  posts: { modelIds: string[]; source: string }[];
  requests: { method: string; url: string }[];
  close(): Promise<void>;
}

async function fakeStudio(over: { installed?: string[]; downloadSource?: string; cublasOk?: boolean; ffmpegOk?: boolean; taskRunning?: boolean; taskType?: string; taskTitle?: string; taskItems?: FakeTaskItem[] } = {}): Promise<FakeStudio> {
  const fake: FakeStudio = {
    baseUrl: '',
    installed: new Set(over.installed ?? []),
    downloadSource: over.downloadSource ?? 'auto',
    cublasOk: over.cublasOk ?? true,
    ffmpegOk: over.ffmpegOk ?? true,
    task: {
      running: over.taskRunning ?? false,
      taskType: over.taskType ?? '',
      title: over.taskTitle ?? '',
      progressText: '',
      elapsedSec: 0,
      lastError: '',
      downloadItems: over.taskItems ?? [],
    },
    posts: [],
    requests: [],
    close: async () => {},
  };
  const statusBody = () => ({
    version: '0.5.0',
    config: {
      models_dir: 'C:\\fake\\models',
      model_download_source: fake.downloadSource,
      extra_models_dirs: [],
      llm_api_key: 'sk-secret-must-not-leak',
      mcp_lan_token: 'lan-secret-must-not-leak',
    },
    env: {
      root_dir: 'C:\\fake\\tela',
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
      cublas_ok: fake.cublasOk,
      cuda_toolkit: 'cu12',
      ffmpeg_ok: fake.ffmpegOk,
      ffmpeg_version: 'ffmpeg version 9.0.2-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers',
      ffmpeg_path: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
      driver: { driver_version: '566.36', driver_ok: true },
      drives: [],
    },
    models: {
      catalog: CATALOG.map((c) => ({ ...c, installed: fake.installed.has(c.id) })),
      incompatible_dit: [],
      extra_roots_summary: [],
    },
  });
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let data = '';
      req.on('data', (chunk) => (data += chunk));
      req.on('end', () => resolve(data));
    });
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    fake.requests.push({ method, url });
    if (method === 'GET' && url === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(statusBody()));
      return;
    }
    if (method === 'GET' && url === '/api/task') {
      const t = fake.task;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          running: t.running,
          task_type: t.taskType,
          title: t.title,
          progress_text: t.progressText,
          elapsed_sec: t.elapsedSec,
          elapsed_text: `${t.elapsedSec}秒`,
          last_error: t.lastError,
          last_result: null,
          download_items: t.downloadItems,
        }),
      );
      return;
    }
    if (method === 'POST' && url === '/api/download-models') {
      const body = JSON.parse((await readBody(req)) || '{}') as { model_ids?: string[]; download_source?: string };
      const modelIds = Array.isArray(body.model_ids) ? body.model_ids : [];
      const source = body.download_source ?? 'auto';
      fake.posts.push({ modelIds, source });
      if (fake.downloadSource !== source) fake.downloadSource = source;
      fake.task = {
        running: true,
        taskType: 'download',
        title: `环境自检 + 模型下载 · ${source} (${modelIds.length} 项模型)`,
        progressText: '正在准备下载环境…',
        elapsedSec: 0,
        lastError: '',
        downloadItems: modelIds.map((id) => ({ id, name: CATALOG.find((c) => c.id === id)?.name ?? id, state: 'pending' })),
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, download_source: source }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ detail: 'not found' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  fake.baseUrl = `http://127.0.0.1:${port}`;
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return fake;
}

async function makeApp(baseUrl: string, dataDir?: string): Promise<{ app: StoryDeskApp; dataDir: string }> {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  const app = new StoryDeskApp(
    { dataDir: dir, pluginRoot: baseUrl, workspace: dir },
    { studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }) },
  );
  await app.handle('env.studio.save', { baseUrl, installDir: '' });
  return { app, dataDir: dir };
}

const VIDEO_REQ = { purposes: ['video'], precision: 'auto', gpuIndex: null, overrides: { include: [], exclude: [] }, source: 'auto' };

async function preview(app: StoryDeskApp, over: Record<string, unknown> = {}): Promise<DownloadPreview> {
  const res = (await app.handle('env.download.preview', { ...VIDEO_REQ, ...over })) as { ok: boolean; preview: DownloadPreview };
  assert.equal(res.ok, true);
  return res.preview;
}

test('studioDownload: preview lists writes/new/reused/dependencies and never POSTs or leaks secrets', async () => {
  const fake = await fakeStudio();
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app);
    assert.equal(p.newCount, 6);
    assert.equal(p.reusedCount, 0);
    assert.equal(p.netNewGb, 32.48);
    assert.deepEqual([...p.modelIds].sort(), [...VIDEO_IDS].sort());
    assert.equal(p.source, 'auto');
    assert.equal(p.sourceChanged, false);
    assert.equal(p.allInstalled, false);
    assert.equal(p.blockedReason, null);
    assert.equal(p.headline, '将新增 6 个文件（32.5 GB），复用 0 个已安装文件');
    assert.deepEqual(p.writes.map((w) => w.id), ['source', 'models-dir', 'extra-dirs', 'project']);
    assert.equal(p.writes[0].changed, false);
    assert.equal(p.writes[1].changed, true);
    assert.match(p.writes[1].detail, /C:\\fake\\models/);
    assert.deepEqual(p.dependencies.map((d) => [d.id, d.state]), [['cuda', 'ready'], ['ffmpeg', 'ready'], ['sdk', 'check']]);
    assert.equal(fake.posts.length, 0);
    assert.deepEqual(fake.requests, [{ method: 'GET', url: '/api/status' }]);
    const text = JSON.stringify(p);
    for (const secret of ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'hf_path', 'abs_path']) {
      assert.equal(text.includes(secret), false, `${secret} must not appear in the preview`);
    }

    // choosing another source adds the preference write and changes the plan id — still no POST
    const mirror = await preview(app, { source: 'hf_mirror' });
    assert.equal(mirror.source, 'hf_mirror');
    assert.equal(mirror.sourceChanged, true);
    assert.equal(mirror.writes[0].changed, true);
    assert.equal(mirror.writes[0].badge, '将写入');
    assert.match(mirror.writes[0].detail, /自动智能/);
    assert.notEqual(mirror.planId, p.planId);
    assert.equal(fake.posts.length, 0);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: preview dependency rows follow Studio cublas_ok / ffmpeg_ok and reuse installed files', async () => {
  const fake = await fakeStudio({ installed: ['qwen3vl_int4', 'dit_fl2va_int4'], cublasOk: false, ffmpegOk: false });
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app);
    assert.equal(p.newCount, 4);
    assert.equal(p.reusedCount, 2);
    assert.deepEqual(p.reusedItems.map((i) => i.id).sort(), ['dit_fl2va_int4', 'qwen3vl_int4']);
    assert.equal(p.modelIds.includes('qwen3vl_int4'), false);
    assert.deepEqual(p.dependencies.map((d) => [d.id, d.state]), [['cuda', 'will-run'], ['ffmpeg', 'will-run'], ['sdk', 'check']]);
    const source = await preview(app, { source: 'modelscope' });
    assert.match(source.dependencies[2].detail, /ModelScope/);
    assert.doesNotMatch(source.dependencies[2].detail, /HuggingFace/);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: start needs confirm + matching planId, blocks empty/busy, and never calls for all-installed', async () => {
  const fake = await fakeStudio();
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app);
    await assert.rejects(() => app.handle('env.download.start', { ...VIDEO_REQ, planId: p.planId }), /单独确认/);
    await assert.rejects(() => app.handle('env.download.start', { ...VIDEO_REQ, planId: 'wrong', confirm: true }), /变化/);
    assert.equal(fake.posts.length, 0);

    // empty selection is blocked, not turned into the upstream default bundle
    const empty = await preview(app, { purposes: [] });
    assert.match(empty.blockedReason ?? '', /空选/);
    await assert.rejects(() => app.handle('env.download.start', { ...VIDEO_REQ, purposes: [], planId: empty.planId, confirm: true }), /空选/);
    assert.equal(fake.posts.length, 0);

    // Studio busy with another task: do not submit and do not let Studio write the source preference
    fake.task = { running: true, taskType: 'render', title: '渲染测试', progressText: '渲染中', elapsedSec: 2, lastError: '', downloadItems: [] };
    await assert.rejects(() => app.handle('env.download.start', { ...VIDEO_REQ, planId: p.planId, confirm: true }), /正在执行任务/);
    assert.equal(fake.posts.length, 0);
    assert.equal(fake.downloadSource, 'auto');
    fake.task.running = false;

    // already installed: allInstalled preview, start returns without POST
    for (const id of VIDEO_IDS) fake.installed.add(id);
    const done = await preview(app);
    assert.equal(done.allInstalled, true);
    assert.deepEqual(done.modelIds, []);
    const res = (await app.handle('env.download.start', { ...VIDEO_REQ, planId: done.planId, confirm: true })) as { started: boolean; allInstalled: boolean; job: DownloadJob | null };
    assert.equal(res.started, false);
    assert.equal(res.allInstalled, true);
    assert.equal(res.job, null);
    assert.equal(fake.posts.length, 0);
    const status = (await app.handle('env.download.status', {})) as { job: DownloadJob | null };
    assert.equal(status.job, null);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: confirmed start posts only missing ids + source, persists the job, refuses a second run', async () => {
  const fake = await fakeStudio({ installed: ['qwen3vl_int4'] });
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app, { source: 'hf_mirror' });
    assert.equal(p.newCount, 5);
    assert.equal(p.sourceChanged, true);
    const res = (await app.handle('env.download.start', { ...VIDEO_REQ, source: 'hf_mirror', planId: p.planId, confirm: true })) as {
      ok: boolean;
      started: boolean;
      allInstalled: boolean;
      job: DownloadJob;
    };
    assert.equal(res.ok, true);
    assert.equal(res.started, true);
    assert.equal(res.allInstalled, false);
    assert.equal(fake.posts.length, 1);
    assert.deepEqual([...fake.posts[0].modelIds].sort(), VIDEO_IDS.filter((id) => id !== 'qwen3vl_int4').sort());
    assert.equal(fake.posts[0].modelIds.includes('qwen3vl_int4'), false);
    assert.equal(fake.posts[0].source, 'hf_mirror');
    assert.equal(fake.downloadSource, 'hf_mirror');
    assert.equal(res.job.status, 'running');
    assert.equal(res.job.source, 'hf_mirror');
    assert.equal(res.job.sourceChanged, true);
    assert.equal(res.job.items.length, 5);
    assert.equal(res.job.items.every((i) => i.state === 'pending'), true);

    // persisted next to config.json; no secrets written
    const file = downloadJobPath({ dataDir: dir, pluginRoot: fake.baseUrl, workspace: dir });
    assert.equal(existsSync(file), true);
    const savedText = readFileSync(file, 'utf8');
    assert.equal(savedText.includes('sk-secret'), false);
    assert.equal(savedText.includes('lan-secret'), false);
    assert.equal(JSON.parse(savedText).id, res.job.id);

    // the old confirmation is stale (the source preference changed when it was handed to Studio)…
    await assert.rejects(
      () => app.handle('env.download.start', { ...VIDEO_REQ, source: 'hf_mirror', planId: p.planId, confirm: true }),
      /变化/,
    );
    // …and even a freshly confirmed plan is refused while the first job is still running
    const p2 = await preview(app, { source: 'hf_mirror' });
    await assert.rejects(
      () => app.handle('env.download.start', { ...VIDEO_REQ, source: 'hf_mirror', planId: p2.planId, confirm: true }),
      /进行中/,
    );
    assert.equal(fake.posts.length, 1);

    // no stop / cancel / queue endpoints were touched
    const urls = fake.requests.map((r) => `${r.method} ${r.url}`);
    assert.equal(urls.some((u) => /cancel|queue|stop|kill/i.test(u)), false);
    assert.equal(fake.requests.every((r) => r.method === 'GET' || (r.method === 'POST' && r.url === '/api/download-models')), true);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: status follows Studio task states, finishes, and does not poll a finished job', async () => {
  const fake = await fakeStudio();
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app);
    await app.handle('env.download.start', { ...VIDEO_REQ, planId: p.planId, confirm: true });
    const ids = fake.task.downloadItems.map((i) => i.id);
    assert.equal(ids.length, 6);

    // progress: first file downloading with a source label and elapsed time
    fake.task.downloadItems[0].state = 'downloading';
    fake.task.downloadItems[0].source = 'HF-Mirror 镜像';
    fake.task.progressText = '正在下载：Qwen3-VL INT4';
    fake.task.elapsedSec = 12.3;
    const s1 = (await app.handle('env.download.status', {})) as { job: DownloadJob; studio: { reachable: boolean } };
    assert.equal(s1.studio.reachable, true);
    assert.equal(s1.job.status, 'running');
    assert.equal(s1.job.items[0].state, 'downloading');
    assert.equal(s1.job.items[0].source, 'HF-Mirror 镜像');
    assert.equal(s1.job.progressText, '正在下载：Qwen3-VL INT4');
    assert.equal(s1.job.elapsedSec, 12.3);

    // two installed, one verifying, rest pending
    fake.task.downloadItems[0].state = 'installed';
    fake.task.downloadItems[1].state = 'installed';
    fake.task.downloadItems[2].state = 'verifying';
    fake.task.elapsedSec = 30;
    const s2 = (await app.handle('env.download.status', {})) as { job: DownloadJob };
    assert.equal(s2.job.items.filter((i) => i.state === 'installed').length, 2);
    assert.equal(s2.job.items[2].state, 'verifying');

    // Studio finishes the task: all installed, no error
    fake.task.running = false;
    fake.task.lastError = '';
    fake.task.progressText = '总耗时 1 分 20 秒';
    fake.task.downloadItems.forEach((i) => ((i.state = 'installed'), (i.source = 'HF-Mirror 镜像')));
    for (const id of fake.task.downloadItems.map((i) => i.id)) fake.installed.add(id);
    const s3 = (await app.handle('env.download.status', {})) as { job: DownloadJob };
    assert.equal(s3.job.status, 'done');
    assert.equal(s3.job.error, null);
    assert.equal(s3.job.finishedAt !== null, true);
    assert.match(s3.job.progressText ?? '', /全部 6 个文件/);
    const saved = JSON.parse(readFileSync(join(dir, 'studio-download.json'), 'utf8')) as DownloadJob;
    assert.equal(saved.status, 'done');

    // a finished job is returned without any further Studio request
    const before = fake.requests.length;
    const s4 = (await app.handle('env.download.status', {})) as { job: DownloadJob };
    assert.equal(s4.job.status, 'done');
    assert.equal(fake.requests.length, before);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: one interrupted item fails with a reason and retry sends only the missing ids', async () => {
  const fake = await fakeStudio();
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app);
    await app.handle('env.download.start', { ...VIDEO_REQ, planId: p.planId, confirm: true });

    // file 0 installed, file 1 failed, the rest never started; Studio reports the error
    const items = fake.task.downloadItems;
    items[0].state = 'installed';
    fake.installed.add(items[0].id);
    items[1].state = 'failed';
    for (let i = 2; i < items.length; i++) items[i].state = 'pending';
    fake.task.running = false;
    fake.task.lastError = '下载失败或文件校验未通过：FL2VA INT4 (minimax-h3-fl2va-int4.safetensors)。支持断点续传。';
    const s1 = (await app.handle('env.download.status', {})) as { job: DownloadJob };
    assert.equal(s1.job.status, 'partial');
    assert.equal(s1.job.items.filter((i) => i.state === 'installed').length, 1);
    assert.equal(s1.job.items[1].state, 'failed');
    assert.match(s1.job.error ?? '', /下载失败或文件校验未通过/);
    assert.match(s1.job.error ?? '', /还缺 5 项/);

    // fresh preview only lists the 5 missing files; confirming retries exactly those
    const p2 = await preview(app);
    assert.equal(p2.newCount, 5);
    assert.equal(p2.reusedCount, 1);
    assert.equal(p2.modelIds.includes(items[0].id), false);
    assert.equal(p2.modelIds.includes(items[1].id), true);
    await app.handle('env.download.start', { ...VIDEO_REQ, planId: p2.planId, confirm: true });
    assert.equal(fake.posts.length, 2);
    assert.deepEqual([...fake.posts[1].modelIds].sort(), p2.modelIds.sort());
    assert.equal(fake.posts[1].modelIds.includes(items[0].id), false);
    assert.equal(fake.posts[1].modelIds.length, 5);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: job survives server restart, recovers from Studio restart by rescanning, and survives disconnects', async () => {
  const fake = await fakeStudio();
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-dl-'));
  try {
    const { app } = await makeApp(fake.baseUrl, dir);
    const p = await preview(app);
    await app.handle('env.download.start', { ...VIDEO_REQ, planId: p.planId, confirm: true });
    fake.task.downloadItems[0].state = 'installed';
    fake.task.downloadItems[1].state = 'downloading';
    fake.task.progressText = '正在下载：Video VAE INT8';
    fake.task.elapsedSec = 8;
    const jobId = (await app.handle('env.download.status', {}).then((r) => (r as { job: DownloadJob }).job.id));

    // "reopen the page / restart StoryDesk": a new app instance reads the persisted job and reconciles it
    const { app: app2 } = await makeApp(fake.baseUrl, dir);
    const s1 = (await app2.handle('env.download.status', {})) as { job: DownloadJob; studio: { reachable: boolean } };
    assert.equal(s1.job.id, jobId);
    assert.equal(s1.job.status, 'running');
    assert.equal(s1.job.items[0].state, 'installed');
    assert.equal(s1.job.items[1].state, 'downloading');
    assert.equal(s1.job.elapsedSec, 8);

    // Studio restarted / lost the task; only the first file exists on disk (fresh /api/status scan)
    fake.task = { running: false, taskType: '', title: '', progressText: '', elapsedSec: 0, lastError: '', downloadItems: [] };
    fake.installed = new Set([fake.task.downloadItems[0]?.id ?? CATALOG[0].id]);
    // make sure the installed file is the one the job already saw as installed
    fake.installed = new Set([s1.job.items[0].id]);
    const s2 = (await app2.handle('env.download.status', {})) as { job: DownloadJob; studio: { reachable: boolean } };
    assert.equal(s2.studio.reachable, true);
    assert.equal(s2.job.status, 'partial');
    assert.equal(s2.job.items.filter((i) => i.state === 'installed').length, 1);
    assert.match(s2.job.error ?? '', /不在运行/);
    assert.match(s2.job.error ?? '', /还缺 5 项/);
    const persisted = JSON.parse(readFileSync(join(dir, 'studio-download.json'), 'utf8')) as DownloadJob;
    assert.equal(persisted.status, 'partial');

    // retry after the interruption re-confirms only the missing 5
    const p2 = await preview(app2);
    assert.equal(p2.newCount, 5);
    await app2.handle('env.download.start', { ...VIDEO_REQ, planId: p2.planId, confirm: true });
    assert.equal(fake.posts.length, 2);
    assert.equal(fake.posts[1].modelIds.includes(s1.job.items[0].id), false);

    // Studio disconnects while running: the job is kept (not failed), status says unreachable
    await fake.close();
    const s3 = (await app2.handle('env.download.status', {})) as { job: DownloadJob; studio: { reachable: boolean; detail?: string } };
    assert.equal(s3.studio.reachable, false);
    assert.equal(typeof s3.studio.detail, 'string');
    assert.equal(s3.job.status, 'running');
    assert.equal(s3.job.error, null);
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('studioDownload: helpers refuse non-loopback addresses', async () => {
  const remote = 'http://192.168.1.20:17860';
  const t = await fetchStudioTask(remote);
  assert.equal(t.ok, false);
  if (!t.ok) assert.match(t.detail, /回环/);
  const s = await startStudioModelDownload(remote, { modelIds: ['x'], source: 'auto' });
  assert.equal(s.ok, false);
  if (!s.ok) assert.match(s.error, /回环/);
  const job: DownloadJob = {
    id: 'dl_x',
    baseUrl: remote,
    modelsDir: 'C:\\models',
    source: 'auto',
    existingSource: 'auto',
    sourceChanged: false,
    planId: 'x',
    modelIds: ['x'],
    items: [{ id: 'x', name: 'X', filename: 'x.bin', category: 'vae', sizeGb: 1, state: 'pending' }],
    status: 'running',
    error: null,
    progressText: null,
    elapsedSec: 0,
    startedAt: '2026-12-21T00:00:00.000Z',
    finishedAt: null,
    lastSeenAt: null,
  };
  const rec = await reconcileDownloadJob(job);
  assert.equal(rec.studio.reachable, false);
  assert.equal(rec.job.status, 'running');
});
