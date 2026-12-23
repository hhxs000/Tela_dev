import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModelPlan } from './modelPlan';
import type { ModelGpuDevice, StudioModelSnapshot } from './modelPlan';
import {
  buildDownloadChangeList,
  downloadProgress,
  jobItemStateLabel,
  normalizeDownloadSource,
  parseDownloadRequest,
  stableHash,
} from './modelDownload';
import type { DownloadJob } from './modelDownload';

const RTX4070: ModelGpuDevice = {
  index: 0,
  name: 'NVIDIA GeForce RTX 4070 SUPER',
  vramTotalGb: 12,
  vramFreeGb: 10.4,
  gpuCc: 89,
  ccSupported: true,
  isBlackwell: false,
  recommendedPrecision: 'int4',
};

const GTX1660: ModelGpuDevice = {
  index: 0,
  name: 'NVIDIA GeForce GTX 1660',
  vramTotalGb: 6,
  vramFreeGb: 5,
  gpuCc: 75,
  ccSupported: false,
  isBlackwell: false,
  recommendedPrecision: 'int4',
};

const VIDEO_IDS = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'];

function snapshot(over: { installed?: string[]; gpu?: ModelGpuDevice; modelsDir?: string | null; diskFreeGb?: number; downloadSource?: string } = {}): StudioModelSnapshot {
  const installed = new Set(over.installed ?? []);
  const items = [
    { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_int4.safetensors', sizeGb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
    { id: 'qwen3vl_int8', name: 'Qwen3-VL INT8', category: 'text_encoders', filename: 'qwen3vl_int8.safetensors', sizeGb: 27.1, group: 'core', precision: 'int8', role: 'text_encoder' },
    { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'video_vae_int8.safetensors', sizeGb: 2.4, group: 'core' },
    { id: 'audio_vae_fp32', name: 'Audio VAE', category: 'vae', filename: 'audio_vae_fp32.safetensors', sizeGb: 0.5, group: 'core' },
    { id: 'image_vae_2d', name: 'Image VAE', category: 'vae', filename: 'image_vae_2d.safetensors', sizeGb: 1.11, group: 'core' },
    { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'dit_fl2va_int4.safetensors', sizeGb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
    { id: 'dit_fl2va_int8', name: 'FL2VA INT8', category: 'diffusion_models', filename: 'dit_fl2va_int8.safetensors', sizeGb: 21, group: 'dit_int8', precision: 'int8', role: 'fl2va' },
    { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'lora_lightx2v.safetensors', sizeGb: 1.96, group: 'lora' },
  ];
  return {
    available: true,
    catalogAvailable: true,
    catalog: items.map((c) => ({ ...c, installed: installed.has(c.id) })),
    incompatible: [],
    modelsDir: over.modelsDir === undefined ? 'E:\\Tela\\models' : over.modelsDir,
    extraDirs: [],
    devices: [over.gpu ?? RTX4070],
    activeDevice: 0,
    diskFreeGb: over.diskFreeGb ?? 149.3,
    diskPath: 'E:\\Tela\\models',
    downloadSource: over.downloadSource ?? 'auto',
  };
}

const basePlan = (snap: StudioModelSnapshot, purposes: ('video' | 'image')[] = ['video'], precision: 'auto' | 'int4' | 'int8' = 'auto', overrides = { include: [], exclude: [] }) =>
  buildModelPlan({ snapshot: snap, purposes, precision, overrides });

test('modelDownload: source normalization and request validation', () => {
  assert.equal(normalizeDownloadSource('HF_MIRROR'), 'hf_mirror');
  assert.equal(normalizeDownloadSource('nope'), 'auto');
  const okReq = parseDownloadRequest({ purposes: ['video', 'video', 'image'], precision: 'int4', gpuIndex: 1, overrides: { include: ['x'], exclude: [] }, source: 'modelscope' });
  assert.equal(okReq.ok, true);
  if (okReq.ok) {
    assert.deepEqual(okReq.request.purposes, ['video', 'image']);
    assert.equal(okReq.request.source, 'modelscope');
    assert.equal(okReq.request.gpuIndex, 1);
  }
  assert.equal(parseDownloadRequest({ purposes: ['video'], source: 'bogus' }).ok, false);
  assert.equal(parseDownloadRequest({ purposes: ['bogus'] }).ok, false);
  assert.equal(parseDownloadRequest({ purposes: ['video'], precision: 'fp16' }).ok, false);
  assert.equal(parseDownloadRequest({ purposes: ['video'], gpuIndex: -1 }).ok, false);
  assert.equal(parseDownloadRequest({ purposes: ['video'], overrides: { include: 'x' } }).ok, false);
  assert.equal(parseDownloadRequest({}).ok, false);
  const empty = parseDownloadRequest({ purposes: [] });
  assert.equal(empty.ok, true); // empty selection reaches the planner and is blocked there (never falls back to swap)
});

test('modelDownload: fresh video change list splits writes / new files / reused / dependencies', () => {
  const snap = snapshot();
  const plan = basePlan(snap);
  const preview = buildDownloadChangeList({ plan, snapshot: snap, facts: { cudaOk: true, ffmpegOk: true }, baseUrl: 'http://127.0.0.1:17860', simulated: true });
  assert.equal(plan.netNewGb, 32.48);
  assert.equal(preview.newCount, 6);
  assert.equal(preview.reusedCount, 0);
  assert.equal(preview.netNewGb, 32.48);
  assert.deepEqual([...preview.modelIds].sort(), [...VIDEO_IDS].sort());
  assert.equal(preview.source, 'auto');
  assert.equal(preview.sourceChanged, false);
  assert.equal(preview.allInstalled, false);
  assert.equal(preview.blockedReason, null);
  assert.equal(preview.headline, '将新增 6 个文件（32.5 GB），复用 0 个已安装文件');
  assert.deepEqual(preview.writes.map((w) => w.id), ['source', 'models-dir', 'extra-dirs', 'project']);
  assert.equal(preview.writes[0].changed, false);
  assert.equal(preview.writes[0].badge, '保持不改');
  assert.equal(preview.writes[1].changed, true);
  assert.match(preview.writes[1].detail, /E:\\Tela\\models/);
  assert.equal(preview.writes[2].changed, false);
  assert.equal(preview.writes[3].changed, false);
  assert.match(preview.writes[3].detail, /project\.json/);
  assert.deepEqual(preview.dependencies.map((d) => [d.id, d.state]), [['cuda', 'ready'], ['ffmpeg', 'ready'], ['sdk', 'check']]);
  assert.equal(preview.simulated, true);
  assert.equal(preview.planId.length, 16);
});

test('modelDownload: choosing another source lists the Studio preference write and changes planId', () => {
  const snap = snapshot({ downloadSource: 'auto' });
  const plan = basePlan(snap);
  const auto = buildDownloadChangeList({ plan, snapshot: snap, source: 'auto', baseUrl: 'http://127.0.0.1:17860' });
  const mirror = buildDownloadChangeList({ plan, snapshot: snap, source: 'hf_mirror', baseUrl: 'http://127.0.0.1:17860' });
  assert.equal(mirror.source, 'hf_mirror');
  assert.equal(mirror.sourceChanged, true);
  assert.equal(mirror.writes[0].changed, true);
  assert.equal(mirror.writes[0].badge, '将写入');
  assert.match(mirror.writes[0].detail, /自动智能/);
  assert.match(mirror.writes[0].detail, /HF-Mirror 国内镜像/);
  assert.notEqual(auto.planId, mirror.planId);
  // same source as Studio's current preference → no write row even when named explicitly
  const same = buildDownloadChangeList({ plan, snapshot: snap, source: 'auto', baseUrl: 'http://127.0.0.1:17860' });
  assert.equal(same.writes[0].changed, false);
  assert.equal(same.planId, auto.planId);
});

test('modelDownload: partially installed files are reused and only missing ids are sent', () => {
  const snap = snapshot({ installed: ['qwen3vl_int4', 'dit_fl2va_int4'] });
  const plan = basePlan(snap);
  const preview = buildDownloadChangeList({ plan, snapshot: snap, baseUrl: 'http://127.0.0.1:17860' });
  assert.equal(preview.newCount, 4);
  assert.equal(preview.reusedCount, 2);
  assert.equal(preview.modelIds.includes('qwen3vl_int4'), false);
  assert.equal(preview.modelIds.includes('dit_fl2va_int4'), false);
  assert.deepEqual(preview.reusedItems.map((i) => i.id).sort(), ['dit_fl2va_int4', 'qwen3vl_int4']);
  assert.match(preview.headline, /将新增 4 个文件/);
});

test('modelDownload: all installed → allInstalled, empty modelIds and no file write', () => {
  const snap = snapshot({ installed: [...VIDEO_IDS] });
  const plan = basePlan(snap);
  const preview = buildDownloadChangeList({ plan, snapshot: snap, baseUrl: 'http://127.0.0.1:17860' });
  assert.equal(preview.allInstalled, true);
  assert.equal(preview.newCount, 0);
  assert.equal(preview.reusedCount, 6);
  assert.deepEqual(preview.modelIds, []);
  assert.equal(preview.blockedReason, null);
  assert.match(preview.headline, /已全部安装/);
  assert.equal(preview.writes[1].changed, false);
  assert.equal(preview.writes[1].badge, '不改文件');
});

test('modelDownload: blocked states — empty selection, short space, missing modelsDir, unsupported GPU', () => {
  const snap = snapshot();
  const empty = buildDownloadChangeList({ plan: basePlan(snap, []), snapshot: snap, baseUrl: 'http://127.0.0.1:17860' });
  assert.match(empty.blockedReason ?? '', /空选/);
  assert.equal(empty.newCount, 0);

  const shortSnap = snapshot({ diskFreeGb: 5 });
  const shortPlan = basePlan(shortSnap);
  assert.equal(shortPlan.space.ok, false);
  const short = buildDownloadChangeList({ plan: shortPlan, snapshot: shortSnap, baseUrl: 'http://127.0.0.1:17860' });
  assert.match(short.blockedReason ?? '', /空间不够/);
  assert.match(short.blockedReason ?? '', /27\.5 GB/);

  const noDir = snapshot({ modelsDir: null });
  const noDirPlan = basePlan(noDir);
  const noDirPreview = buildDownloadChangeList({ plan: noDirPlan, snapshot: noDir, baseUrl: 'http://127.0.0.1:17860' });
  assert.match(noDirPreview.blockedReason ?? '', /models_dir/);

  const oldSnap = snapshot({ gpu: GTX1660 });
  const oldPlan = basePlan(oldSnap);
  const oldPreview = buildDownloadChangeList({ plan: oldPlan, snapshot: oldSnap, baseUrl: 'http://127.0.0.1:17860' });
  assert.match(oldPreview.blockedReason ?? '', /显卡不受/);
});

test('modelDownload: dependency rows reflect missing CUDA / FFmpeg and chosen source', () => {
  const snap = snapshot();
  const plan = basePlan(snap);
  const missing = buildDownloadChangeList({ plan, snapshot: snap, facts: { cudaOk: false, ffmpegOk: false }, source: 'modelscope', baseUrl: 'http://127.0.0.1:17860' });
  assert.deepEqual(missing.dependencies.map((d) => [d.id, d.state]), [['cuda', 'will-run'], ['ffmpeg', 'will-run'], ['sdk', 'check']]);
  assert.match(missing.dependencies[2].detail, /ModelScope/);
  assert.doesNotMatch(missing.dependencies[2].detail, /HuggingFace/);
  const official = buildDownloadChangeList({ plan, snapshot: snap, facts: { cudaOk: null, ffmpegOk: null }, source: 'huggingface', baseUrl: 'http://127.0.0.1:17860' });
  assert.deepEqual(official.dependencies.map((d) => [d.id, d.state]), [['cuda', 'check'], ['ffmpeg', 'check'], ['sdk', 'check']]);
  assert.match(official.dependencies[2].detail, /HuggingFace Hub/);
  const auto = buildDownloadChangeList({ plan, snapshot: snap, source: 'auto', baseUrl: 'http://127.0.0.1:17860' });
  assert.match(auto.dependencies[2].detail, /ModelScope 与 HuggingFace Hub/);
});

test('modelDownload: progress figures and per-file labels', () => {
  const job: DownloadJob = {
    id: 'dl_1',
    baseUrl: 'http://127.0.0.1:17860',
    modelsDir: 'E:\\Tela\\models',
    source: 'auto',
    existingSource: 'auto',
    sourceChanged: false,
    planId: 'abc',
    modelIds: ['a', 'b', 'c'],
    items: [
      { id: 'a', name: 'A', filename: 'a.bin', category: 'vae', sizeGb: 2, state: 'installed' },
      { id: 'b', name: 'B', filename: 'b.bin', category: 'vae', sizeGb: 4, state: 'downloading', source: 'ModelScope' },
      { id: 'c', name: 'C', filename: 'c.bin', category: 'vae', sizeGb: 6, state: 'pending' },
    ],
    status: 'running',
    error: null,
    progressText: '正在下载：B',
    elapsedSec: 12,
    startedAt: '2026-12-21T10:00:00.000Z',
    finishedAt: null,
    lastSeenAt: null,
  };
  const p = downloadProgress(job);
  assert.equal(p.totalCount, 3);
  assert.equal(p.installedCount, 1);
  assert.equal(p.missingCount, 2);
  assert.equal(p.downloadedGb, 2);
  assert.equal(p.totalGb, 12);
  assert.equal(p.currentItem?.id, 'b');
  assert.equal(p.currentStage, 'downloading');
  assert.equal(jobItemStateLabel(job.items[2], 'running'), '等待下载');
  assert.equal(jobItemStateLabel(job.items[2], 'failed'), '未完成');
  assert.equal(jobItemStateLabel({ ...job.items[1], state: 'failed' }, 'failed'), '失败');
  assert.equal(downloadProgress({ ...job, status: 'partial', items: job.items.map((i, idx) => (idx === 1 ? { ...i, state: 'failed' } : i)) }).failedCount, 1);
  assert.equal(stableHash('a') !== stableHash('b'), true);
});
