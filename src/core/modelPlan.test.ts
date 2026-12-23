import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyModelFixToOverrides,
  buildModelPlan,
  formatGb1,
  MODEL_PURPOSES,
  resolvePurposeIds,
} from './modelPlan';
import type { ModelCatalogItem, ModelGpuDevice, ModelPrecision, StudioModelSnapshot } from './modelPlan';

const item = (id: string, name: string, category: string, sizeGb: number, extra: Partial<ModelCatalogItem> = {}): ModelCatalogItem => ({
  id,
  name,
  category,
  filename: `${id}.safetensors`,
  sizeGb,
  installed: false,
  ...extra,
});

// Same ids and sizes as Tela Studio 0.5.0 catalog/definitions.py (the numbers in 技术依据 §3).
const CATALOG: ModelCatalogItem[] = [
  item('qwen3vl_int4', 'Qwen3-VL 32B 文本编码器 (INT4 W4A8 · 轻量首推)', 'text_encoders', 14.73, { group: 'core', precision: 'int4' }),
  item('qwen3vl_nvfp4_awq', 'Qwen3-VL 32B 文本编码器 (NVFP4 AWQ · 50系极速)', 'text_encoders', 15.69, { group: 'core', precision: 'nvfp4' }),
  item('qwen3vl_int8', 'Qwen3-VL 32B 多模态文本编码器 (INT8 ConvRot)', 'text_encoders', 27.1, { group: 'core', precision: 'int8' }),
  item('video_vae_int8', '3D 视频编解码器 VAE (INT8 · 无缝羽化)', 'vae', 2.4, { group: 'core' }),
  item('video_vae_fp16', '3D 视频独立编码器 VAE (FP16 · 可选)', 'vae', 4.8, { group: 'optional' }),
  item('audio_vae_fp32', 'BigVGAN 32kHz 立体声音频 VAE', 'vae', 0.5, { group: 'core' }),
  item('image_vae_2d', 'Ostris 2D 高清生图专用 VAE', 'vae', 1.11, { group: 'core' }),
  item('dit_fl2va_int4', 'FL2VA 首帧视频主模型 (INT4)', 'diffusion_models', 11.78, { group: 'dit_int4', role: 'fl2va', precision: 'int4' }),
  item('dit_fl2va_int8', 'FL2VA 首帧视频主模型 (INT8)', 'diffusion_models', 21.0, { group: 'dit_int8', role: 'fl2va', precision: 'int8' }),
  item('dit_fl2va_nvfp4', 'FL2VA 首帧视频主模型 (NVFP4)', 'diffusion_models', 12.83, { group: 'dit_nvfp4', role: 'fl2va', precision: 'nvfp4' }),
  item('dit_image_int4', 'H3-Image 生图主模型 (INT4)', 'diffusion_models', 11.79, { group: 'dit_int4', role: 'image', precision: 'int4' }),
  item('dit_image_nvfp4', 'H3-Image 生图主模型 (NVFP4)', 'diffusion_models', 12.84, { group: 'dit_nvfp4', role: 'image', precision: 'nvfp4' }),
  item('dit_ref2va_int4', 'Ref2VA 参考图主模型 (INT4)', 'diffusion_models', 11.77, { group: 'dit_int4', role: 'ref2va', precision: 'int4' }),
  item('dit_singularity_int8', 'Ref2VA 参考图主模型 (Singularity INT8)', 'diffusion_models', 21.0, { group: 'dit_int8', role: 'ref2va', precision: 'int8' }),
  item('dit_ref2va_nvfp4', 'Ref2VA 参考图主模型 (NVFP4)', 'diffusion_models', 12.83, { group: 'dit_nvfp4', role: 'ref2va', precision: 'nvfp4' }),
  item('dit_viggle_remake_swap_int4', 'Viggle Remake 换人 (INT4)', 'diffusion_models', 11.78, { group: 'remake', role: 'remake_swap', precision: 'int4' }),
  item('dit_viggle_remake_swap_int8', 'Viggle Remake 换人 (INT8)', 'diffusion_models', 19.53, { group: 'remake', role: 'remake_swap', precision: 'int8' }),
  item('lora_lightx2v_fl2va_8step', 'LightX2V FL2VA 8步加速 LoRA', 'loras', 1.96, { group: 'lora', role: 'fl2va' }),
  item('lora_pika_ref2va_6step', 'Pika Ref2VA 6步加速 LoRA', 'loras', 1.96, { group: 'lora', role: 'ref2va' }),
  item('relayvsr_x2_dit', 'RelayVSR ×2 主模型', 'diffusion_models', 4.81, { group: 'upscaler', role: 'upscaler', precision: 'int8' }),
  item('relayvsr_x2_vae', 'RelayVSR ×2 VAE', 'vae', 0.12, { group: 'upscaler', precision: 'fp32' }),
  item('relayvsr_x4_dit', 'RelayVSR ×4 主模型', 'diffusion_models', 4.81, { group: 'upscaler', role: 'upscaler', precision: 'int8' }),
  item('relayvsr_x4_vae', 'RelayVSR ×4 VAE', 'vae', 0.12, { group: 'upscaler', precision: 'fp32' }),
  item('seedvr2_3b_dit', 'SeedVR2 3B 主模型', 'diffusion_models', 3.22, { group: 'upscaler', role: 'upscaler', precision: 'int8' }),
  item('seedvr2_7b_sharp_dit', 'SeedVR2 7B Sharp 主模型', 'diffusion_models', 15.35, { group: 'upscaler', role: 'upscaler', precision: 'fp16' }),
  item('seedvr2_ema_vae', 'SeedVR2 EMA VAE', 'vae', 0.48, { group: 'upscaler', precision: 'fp16' }),
  item('latent_upscaler_3d_conv', 'H3 3D-Conv 潜空间二采', 'latent_upscale_models', 0.64, { group: 'advanced', role: 'latent_upscaler', precision: 'bf16' }),
  item('controlnet_union_v2_int8', 'ControlNet-Union v2 INT8', 'model_patches', 4.22, { group: 'advanced', role: 'controlnet', precision: 'int8' }),
];

const gpu = (over: Partial<ModelGpuDevice>): ModelGpuDevice => ({
  index: 0,
  name: 'NVIDIA GeForce RTX 4070 SUPER',
  vramTotalGb: 12,
  vramFreeGb: 10.4,
  gpuCc: 89,
  ccSupported: true,
  isBlackwell: false,
  recommendedPrecision: 'int4',
  ...over,
});

const GPU_4070 = gpu({});
const GPU_5090 = gpu({ index: 1, name: 'NVIDIA GeForce RTX 5090', vramTotalGb: 32, vramFreeGb: 30.2, gpuCc: 120, isBlackwell: true, recommendedPrecision: 'nvfp4' });
const GPU_1660 = gpu({ index: 2, name: 'NVIDIA GeForce GTX 1660', vramTotalGb: 6, vramFreeGb: 5.1, gpuCc: 75, ccSupported: false });

function snapshot(opts: { installed?: string[]; extra?: string[]; devices?: ModelGpuDevice[]; active?: number; diskFreeGb?: number | null } = {}): StudioModelSnapshot {
  const installed = new Set(opts.installed ?? []);
  const extra = new Set(opts.extra ?? []);
  return {
    available: true,
    catalogAvailable: true,
    catalog: CATALOG.map((c) => ({ ...c, installed: installed.has(c.id), fromExtraDir: extra.has(c.id) })),
    incompatible: [{ filename: 'bad-mixed-runtime.safetensors', sizeGb: 11.2, role: 'fl2va', precision: 'int8', reason: '混合 runtime 量化底模：comfy_quant 布局与 Tela 不兼容' }],
    modelsDir: 'D:\\Tela\\models',
    extraDirs: [{ path: 'E:\\Tela\\models-extra', exists: true, installedCount: extra.size, checkpointCount: 0 }],
    devices: opts.devices ?? [GPU_4070, GPU_5090, GPU_1660],
    activeDevice: opts.active ?? 0,
    diskFreeGb: opts.diskFreeGb === undefined ? 48 : opts.diskFreeGb,
    diskPath: 'D:\\Tela\\models',
    downloadSource: 'auto',
  };
}

test('modelPlan: default is only 按首帧生成视频, INT4 fresh install needs 6 files / 32.48 GB', () => {
  const plan = buildModelPlan({ snapshot: snapshot(), purposes: ['video'] });
  assert.equal(plan.available, true);
  assert.equal(plan.emptySelection, false);
  assert.equal(plan.unsupportedGpu, false);
  assert.deepEqual(plan.requiredIds, [
    'qwen3vl_int4',
    'video_vae_int8',
    'audio_vae_fp32',
    'image_vae_2d',
    'dit_fl2va_int4',
    'lora_lightx2v_fl2va_8step',
  ]);
  assert.equal(plan.missingCount, 6);
  assert.equal(plan.installedCount, 0);
  assert.equal(plan.sharedCount, 0);
  assert.equal(plan.netNewGb, 32.48);
  assert.equal(plan.precision.effective, 'int4');
  assert.equal(plan.precision.recommended, 'int4');
  assert.equal(plan.precision.selected, 'auto');
  assert.equal(plan.precision.isRecommended, true);
  assert.equal(plan.headline, '按首帧生成视频还缺 6 个文件，净新增 32.5 GB');
  assert.equal(plan.conflicts.length, 0);
  // missing files come first
  assert.equal(plan.items[0].missing, true);
  assert.ok(plan.items.every((i) => i.missing));
  // non-Blackwell: NVFP4 shown but disabled with a reason; INT4 recommended
  const nv = plan.precision.options.find((o) => o.id === 'nvfp4')!;
  assert.equal(nv.allowed, false);
  assert.match(nv.reason ?? '', /RTX 50 系/);
  assert.equal(plan.precision.options.find((o) => o.id === 'int4')!.recommended, true);
  assert.match(plan.precision.rationale, /推荐 INT4/);
  assert.match(plan.precision.rationale, /RTX 4070 SUPER/);
  // space fits
  assert.equal(plan.space.ok, true);
  assert.equal(plan.space.shortfallGb, 0);
  // default purpose metadata
  assert.equal(MODEL_PURPOSES[0].id, 'video');
  assert.equal(MODEL_PURPOSES[0].pluginLabel, '插件内首版');
  assert.ok(MODEL_PURPOSES.slice(1).every((p) => p.plugin === 'later' && p.pluginLabel === '暂未接入插件'));
});

test('modelPlan: add image then remove image — shared deps counted once, size returns to the original', () => {
  const snap = snapshot();
  const onlyVideo = buildModelPlan({ snapshot: snap, purposes: ['video'] });
  const both = buildModelPlan({ snapshot: snap, purposes: ['video', 'image'] });
  assert.equal(both.missingCount, 7);
  assert.equal(both.netNewGb, 44.27); // 32.48 + 11.79; the 4 core files are shared, not doubled
  assert.deepEqual(both.sharedIds, ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d']);
  assert.equal(both.sharedCount, 4);
  assert.ok(both.items.find((i) => i.id === 'dit_image_int4')!.shared === false);
  assert.equal(Math.round((planNet(onlyVideo) + 11.79) * 100) / 100, both.netNewGb);
  const back = buildModelPlan({ snapshot: snap, purposes: ['video'] });
  assert.equal(back.netNewGb, onlyVideo.netNewGb);
  assert.equal(back.missingCount, onlyVideo.missingCount);
  assert.equal(back.sharedCount, 0);
  assert.deepEqual(back.requiredIds, onlyVideo.requiredIds);
});

function planNet(plan: { netNewGb: number }): number {
  return plan.netNewGb;
}

test('modelPlan: three VAEs already installed (one in an extra dir) → video needs 3 files / 28.47 GB, add image 40.26 GB', () => {
  const snap = snapshot({ installed: ['video_vae_int8', 'audio_vae_fp32', 'image_vae_2d'], extra: ['audio_vae_fp32'] });
  const video = buildModelPlan({ snapshot: snap, purposes: ['video'] });
  assert.equal(video.missingCount, 3);
  assert.deepEqual(video.missingIds, ['qwen3vl_int4', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step']);
  assert.equal(video.installedCount, 3);
  assert.equal(video.netNewGb, 28.47);
  assert.equal(video.reusedGb, 4.01);
  assert.equal(video.headline, '按首帧生成视频还缺 3 个文件，净新增 28.5 GB');
  assert.equal(video.items.find((i) => i.id === 'audio_vae_fp32')!.fromExtraDir, true);
  const both = buildModelPlan({ snapshot: snap, purposes: ['video', 'image'] });
  assert.equal(both.missingCount, 4);
  assert.equal(both.netNewGb, 40.26);
  assert.equal(both.headline, '按首帧生成视频 + 生成首帧 / 生图还缺 4 个文件，净新增 40.3 GB');
  const back = buildModelPlan({ snapshot: snap, purposes: ['video'] });
  assert.equal(back.netNewGb, 28.47);
  assert.equal(back.missingCount, 3);
});

test('modelPlan: all video files installed → ready headline, 0 GB missing', () => {
  const installed = resolvePurposeIds('video', 'int4');
  const plan = buildModelPlan({ snapshot: snapshot({ installed }), purposes: ['video'] });
  assert.equal(plan.missingCount, 0);
  assert.equal(plan.netNewGb, 0);
  assert.equal(plan.installedCount, 6);
  assert.equal(plan.headline, '按首帧生成视频所需的模型文件都已就绪');
  assert.equal(plan.space.ok, true);
});

test('modelPlan: precision switch INT8 updates files and points out the disk shortfall; image maps to INT4', () => {
  const plan = buildModelPlan({ snapshot: snapshot(), purposes: ['video'], precision: 'int8' });
  assert.equal(plan.precision.effective, 'int8');
  assert.equal(plan.precision.isRecommended, false);
  assert.ok(plan.requiredIds.includes('qwen3vl_int8'));
  assert.ok(plan.requiredIds.includes('dit_fl2va_int8'));
  assert.ok(!plan.requiredIds.includes('qwen3vl_int4'));
  assert.equal(plan.netNewGb, 54.07); // 27.1 + 2.4 + 0.5 + 1.11 + 21 + 1.96
  assert.equal(plan.headline, '按首帧生成视频还缺 6 个文件，净新增 54.1 GB');
  assert.equal(plan.space.ok, false);
  assert.equal(plan.space.shortfallGb, 6.07);
  assert.equal(formatGb1(plan.space.shortfallGb), '6.1');
  assert.match(plan.precision.rationale, /手选 INT8/);
  const withImage = buildModelPlan({ snapshot: snapshot(), purposes: ['video', 'image'], precision: 'int8' });
  const image = withImage.items.find((i) => i.id === 'dit_image_int4')!;
  assert.ok(image, 'INT8 mode still maps H3-Image to the INT4 catalog file');
  assert.match(image.note ?? '', /INT8 模式下生图仍映射到 INT4/);
  assert.ok(!withImage.requiredIds.includes('dit_image_nvfp4'));
});

test('modelPlan: GPU switch updates recommendation immediately; explicit precision that becomes unsupported is flagged with a fix', () => {
  const snap = snapshot();
  const on5090 = buildModelPlan({ snapshot: snap, purposes: ['video'], gpuIndex: 1 });
  assert.equal(on5090.precision.effective, 'nvfp4');
  assert.equal(on5090.precision.recommended, 'nvfp4');
  assert.deepEqual(on5090.precision.allowed, ['nvfp4', 'int4', 'int8']);
  assert.ok(on5090.requiredIds.includes('qwen3vl_nvfp4_awq'));
  assert.ok(on5090.requiredIds.includes('dit_fl2va_nvfp4'));
  assert.equal(on5090.netNewGb, 34.49);
  assert.match(on5090.precision.rationale, /50 系/);
  assert.equal(on5090.precision.options.find((o) => o.id === 'nvfp4')!.allowed, true);

  // explicit NVFP4 then switch to a 40-series card → flagged + falls back to recommended INT4 for the estimate
  const stuck = buildModelPlan({ snapshot: snap, purposes: ['video'], precision: 'nvfp4', gpuIndex: 0 });
  assert.equal(stuck.precision.effective, 'int4');
  assert.equal(stuck.conflicts.length, 1);
  assert.equal(stuck.conflicts[0].kind, 'unsupported-precision');
  assert.match(stuck.conflicts[0].message, /NVFP4 在当前显卡.*不可用/);
  assert.deepEqual(stuck.conflicts[0].fix, { setPrecision: 'auto' });
  assert.equal(stuck.headline.startsWith('组合需要先修复'), true);
  assert.equal(stuck.netNewGb, 32.48);

  // unsupported old GPU: no precision allowed, clear reason
  const old = buildModelPlan({ snapshot: snap, purposes: ['video'], gpuIndex: 2 });
  assert.equal(old.unsupportedGpu, true);
  assert.deepEqual(old.precision.allowed, []);
  assert.equal(old.conflicts[0].kind, 'unsupported-gpu');
  assert.match(old.headline, /不在官方支持范围/);
  assert.match(old.precision.rationale, /sm_75/);
});

test('modelPlan: empty selection stays empty and never falls back to the upstream swap default', () => {
  const plan = buildModelPlan({ snapshot: snapshot(), purposes: [] });
  assert.equal(plan.emptySelection, true);
  assert.equal(plan.wantedIds.length, 0);
  assert.equal(plan.items.length, 0);
  assert.equal(plan.missingCount, 0);
  assert.equal(plan.netNewGb, 0);
  assert.equal(plan.sharedCount, 0);
  assert.equal(plan.headline, '还没有选择用途：不会自动下载默认包');
  assert.ok(!plan.requiredIds.includes('dit_ref2va_int4'));
  assert.ok(!plan.requiredIds.includes('lora_pika_ref2va_6step'));
  assert.equal(plan.conflicts.length, 0);
});

test('modelPlan: no disk figure → space unknown; small disk → exact shortfall', () => {
  const unknown = buildModelPlan({ snapshot: snapshot({ diskFreeGb: null }), purposes: ['video'] });
  assert.equal(unknown.space.ok, null);
  assert.equal(unknown.space.shortfallGb, 0);
  const small = buildModelPlan({ snapshot: snapshot({ diskFreeGb: 20 }), purposes: ['video'] });
  assert.equal(small.space.ok, false);
  assert.equal(small.space.shortfallGb, 12.48);
  assert.equal(formatGb1(small.space.shortfallGb), '12.5');
});

test('modelPlan: manual selection — removing a required file is flagged, fix restores it', () => {
  const snap = snapshot();
  const overrides = { include: [], exclude: ['video_vae_int8'] };
  const plan = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides });
  const conflict = plan.conflicts.find((c) => c.kind === 'missing-required')!;
  assert.ok(conflict);
  assert.deepEqual(conflict.itemIds, ['video_vae_int8']);
  assert.equal(conflict.fixLabel, '补回必需项');
  assert.equal(plan.headline.startsWith('组合需要先修复'), true);
  assert.equal(plan.netNewGb, 30.08);
  const fixed = applyModelFixToOverrides(overrides, conflict.fix!);
  assert.deepEqual(fixed.exclude, []);
  const after = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: fixed });
  assert.equal(after.conflicts.length, 0);
  assert.equal(after.netNewGb, 32.48);
});

test('modelPlan: manual picks — duplicate alternatives and precision conflicts warn with fixes; compatible extras allowed', () => {
  const snap = snapshot();
  // duplicate text encoder (INT8) on top of INT4
  const dupTe = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: { include: ['qwen3vl_int8'], exclude: [] } });
  const teConflict = dupTe.conflicts.find((c) => c.kind === 'duplicate-role' && c.id.includes('text_encoders'))!;
  assert.ok(teConflict);
  assert.deepEqual(teConflict.itemIds, ['qwen3vl_int8']);
  const teFixed = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: applyModelFixToOverrides({ include: ['qwen3vl_int8'], exclude: [] }, teConflict.fix!) });
  assert.equal(teFixed.conflicts.length, 0);
  assert.equal(teFixed.netNewGb, 32.48);

  // duplicate DIT role (FL2VA INT8 alongside the required FL2VA INT4)
  const dupDit = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: { include: ['dit_fl2va_int8'], exclude: [] } });
  const ditConflict = dupDit.conflicts.find((c) => c.kind === 'duplicate-role' && c.id.includes('fl2va'))!;
  assert.ok(ditConflict);
  assert.deepEqual(ditConflict.itemIds, ['dit_fl2va_int8']);

  // precision mismatch on a manual add with no role conflict (Remake INT8 while precision is INT4)
  const prec = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: { include: ['dit_viggle_remake_swap_int8'], exclude: [] } });
  const precConflict = prec.conflicts.find((c) => c.kind === 'precision')!;
  assert.ok(precConflict);
  assert.match(precConflict.message, /INT8.*INT4/);
  assert.deepEqual(precConflict.fix, { includeRemove: ['dit_viggle_remake_swap_int8'] });
  const precFixed = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: applyModelFixToOverrides({ include: ['dit_viggle_remake_swap_int8'], exclude: [] }, precConflict.fix!) });
  assert.equal(precFixed.conflicts.length, 0);

  // compatible manual add: Remake INT4 with INT4 precision is accepted
  const okAdd = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: { include: ['dit_viggle_remake_swap_int4'], exclude: [] } });
  assert.equal(okAdd.conflicts.length, 0);
  assert.equal(okAdd.netNewGb, 44.26);
  assert.equal(okAdd.items.find((i) => i.id === 'dit_viggle_remake_swap_int4')!.manual, true);

  // manual image INT4 under NVFP4 precision is a precision conflict (H3-Image uses NVFP4 on 50-series)
  const img = buildModelPlan({ snapshot: snap, purposes: ['video'], precision: 'nvfp4', gpuIndex: 1, overrides: { include: ['dit_image_int4'], exclude: [] } });
  assert.ok(img.conflicts.some((c) => c.kind === 'precision' && c.itemIds.includes('dit_image_int4')));

  // unknown id → missing-dependency, never guessed
  const unknown = buildModelPlan({ snapshot: snap, purposes: ['video'], overrides: { include: ['ghost_file'], exclude: [] } });
  assert.ok(unknown.conflicts.some((c) => c.kind === 'missing-dependency'));
});

test('modelPlan: upscale purposes are independent packages and seedvr2 shares its VAE once', () => {
  const snap = snapshot();
  const up = buildModelPlan({ snapshot: snap, purposes: ['upscale_relayvsr'] });
  assert.deepEqual(up.requiredIds, ['relayvsr_x2_dit', 'relayvsr_x2_vae']);
  assert.equal(up.netNewGb, 4.93);
  assert.ok(!up.requiredIds.includes('qwen3vl_int4'), 'upscale alone must not pull the video stack');
  const both = buildModelPlan({ snapshot: snap, purposes: ['upscale_seedvr2_3b', 'upscale_seedvr2_7b'] });
  assert.deepEqual(both.sharedIds, ['seedvr2_ema_vae']);
  assert.equal(both.sharedCount, 1);
  assert.equal(both.netNewGb, 19.05); // 3.22 + 15.35 + 0.48 counted once
});

test('modelPlan: unavailable snapshot → available=false without guessing', () => {
  const plan = buildModelPlan({
    snapshot: { ...snapshot(), available: false, catalogAvailable: false, reason: 'Studio 未连接' },
    purposes: ['video'],
  });
  assert.equal(plan.available, false);
  assert.equal(plan.reason, 'Studio 未连接');
  // precision helper still sane on a non-Blackwell card
  const p: ModelPrecision = 'int4';
  assert.ok(resolvePurposeIds('video', p).includes('dit_fl2va_int4'));
});
