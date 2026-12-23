// Mock catalog + hardware profiles for the round 07 model plan in browser preview (?mock=1).
// Catalog ids / names / sizes mirror Tela Studio 0.5.0 catalog/definitions.py (read-only copy for
// the preview; the real server reads Studio's own status instead).
import type { ModelCatalogItem, ModelGpuDevice, ModelIncompatibleItem, StudioModelSnapshot } from '../../core/modelPlan';

export type MockModelPreset = 'fresh' | 'core-vaes' | 'video';

export const MOCK_MODEL_PRESETS: { id: MockModelPreset; label: string }[] = [
  { id: 'fresh', label: '全新空目录' },
  { id: 'core-vaes', label: '已有 3 个 VAE' },
  { id: 'video', label: '已有首帧视频全套' },
];

export const MOCK_MODEL_CATALOG_BASE: ModelCatalogItem[] = [
  {
    "id": "qwen3vl_int4",
    "name": "Qwen3-VL 32B 文本编码器 (INT4 W4A8 · 轻量首推)",
    "category": "text_encoders",
    "filename": "qwen3vl_32b_minimax_h3_int4.safetensors",
    "sizeGb": 14.73,
    "group": "core",
    "precision": "int4",
    "installed": false
  },
  {
    "id": "qwen3vl_nvfp4_awq",
    "name": "Qwen3-VL 32B 文本编码器 (NVFP4 AWQ · 50系极速)",
    "category": "text_encoders",
    "filename": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
    "sizeGb": 15.69,
    "group": "core",
    "precision": "nvfp4",
    "installed": false
  },
  {
    "id": "qwen3vl_int8",
    "name": "Qwen3-VL 32B 多模态文本编码器 (INT8 ConvRot)",
    "category": "text_encoders",
    "filename": "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
    "sizeGb": 27.1,
    "group": "core",
    "precision": "int8",
    "installed": false
  },
  {
    "id": "video_vae_int8",
    "name": "3D 视频编解码器 VAE (INT8 · 无缝羽化)",
    "category": "vae",
    "filename": "minimax_h3_video_vae_int8_convrot.safetensors",
    "sizeGb": 2.4,
    "group": "core",
    "installed": false
  },
  {
    "id": "video_vae_fp16",
    "name": "3D 视频独立编码器 VAE (FP16 · 可选)",
    "category": "vae",
    "filename": "minimax_h3_video_vae_fp16.safetensors",
    "sizeGb": 4.8,
    "group": "optional",
    "installed": false
  },
  {
    "id": "audio_vae_fp32",
    "name": "BigVGAN 32kHz 立体声音频 VAE",
    "category": "vae",
    "filename": "minimax_h3_audio_vae_fp32.safetensors",
    "sizeGb": 0.5,
    "group": "core",
    "installed": false
  },
  {
    "id": "image_vae_2d",
    "name": "Ostris 2D 高清生图专用 VAE",
    "category": "vae",
    "filename": "ostris_h3_image_vae_fp16.safetensors",
    "sizeGb": 1.11,
    "group": "core",
    "installed": false
  },
  {
    "id": "dit_ref2va_nvfp4",
    "name": "Ref2VA 换人/多参主模型 (Blackwell NVFP4)",
    "category": "diffusion_models",
    "filename": "minimax-h3-ref2va-nvfp4.safetensors",
    "sizeGb": 12.83,
    "group": "dit_nvfp4",
    "precision": "nvfp4",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "dit_fl2va_nvfp4",
    "name": "FL2VA 文生/首尾帧主模型 (Blackwell NVFP4)",
    "category": "diffusion_models",
    "filename": "minimax-h3-fl2va-nvfp4.safetensors",
    "sizeGb": 12.83,
    "group": "dit_nvfp4",
    "precision": "nvfp4",
    "role": "fl2va",
    "installed": false
  },
  {
    "id": "dit_image_nvfp4",
    "name": "H3-Image 原生 16MP 生图底座 (Blackwell NVFP4)",
    "category": "diffusion_models",
    "filename": "minimax-h3-image-nvfp4.safetensors",
    "sizeGb": 12.84,
    "group": "dit_nvfp4",
    "precision": "nvfp4",
    "role": "image",
    "installed": false
  },
  {
    "id": "dit_ref2va_int4",
    "name": "Ref2VA 换人/多参主模型 (通用 INT4 · W4A8)",
    "category": "diffusion_models",
    "filename": "minimax-h3-ref2va-int4.safetensors",
    "sizeGb": 11.77,
    "group": "dit_int4",
    "precision": "int4",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "dit_fl2va_int4",
    "name": "FL2VA 文生/首尾帧主模型 (通用 INT4 · W4A8)",
    "category": "diffusion_models",
    "filename": "minimax-h3-fl2va-int4.safetensors",
    "sizeGb": 11.78,
    "group": "dit_int4",
    "precision": "int4",
    "role": "fl2va",
    "installed": false
  },
  {
    "id": "dit_image_int4",
    "name": "H3-Image 原生 16MP 生图底座 (通用 INT4 · W4A8)",
    "category": "diffusion_models",
    "filename": "minimax-h3-image-int4.safetensors",
    "sizeGb": 11.79,
    "group": "dit_int4",
    "precision": "int4",
    "role": "image",
    "installed": false
  },
  {
    "id": "dit_singularity_int8",
    "name": "Singularity v1.3 换人增强底座 (INT8 · 魔搭直连)",
    "category": "diffusion_models",
    "filename": "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors",
    "sizeGb": 21,
    "group": "dit_int8",
    "precision": "int8",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "dit_ref2va_int8",
    "name": "官方 Ref2VA 剪枝原版底座 (INT8 · 魔搭直连)",
    "category": "diffusion_models",
    "filename": "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
    "sizeGb": 21,
    "group": "dit_int8",
    "precision": "int8",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "dit_fl2va_int8",
    "name": "官方 FL2VA 剪枝原版底座 (INT8 · 魔搭直连)",
    "category": "diffusion_models",
    "filename": "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
    "sizeGb": 21,
    "group": "dit_int8",
    "precision": "int8",
    "role": "fl2va",
    "installed": false
  },
  {
    "id": "dit_fasth3_omni_int8",
    "name": "FastH3 Omni 8步 PDD 全能底座 (INT8)",
    "category": "diffusion_models",
    "filename": "fasth3_omniref_8step_pruned_int8_convrot.safetensors",
    "sizeGb": 20.69,
    "group": "dit_int8",
    "precision": "int8",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "dit_viggle_remake_swap_int4",
    "name": "Viggle Remake 6步换人底座 (INT4 · 全通用轻量)",
    "category": "diffusion_models",
    "filename": "viggle-remake-swap-int4.safetensors",
    "sizeGb": 11.78,
    "group": "remake",
    "precision": "int4",
    "role": "remake_swap",
    "installed": false
  },
  {
    "id": "dit_viggle_remake_edit_int4",
    "name": "Viggle Remake 6步视频编辑底座 (INT4 · 全通用轻量)",
    "category": "diffusion_models",
    "filename": "viggle-remake-edit-int4.safetensors",
    "sizeGb": 11.78,
    "group": "remake",
    "precision": "int4",
    "role": "remake_edit",
    "installed": false
  },
  {
    "id": "dit_viggle_remake_swap_nvfp4",
    "name": "Viggle Remake 6步换人底座 (NVFP4 · 50系极速)",
    "category": "diffusion_models",
    "filename": "viggle-remake-swap-nvfp4.safetensors",
    "sizeGb": 12.83,
    "group": "remake",
    "precision": "nvfp4",
    "role": "remake_swap",
    "installed": false
  },
  {
    "id": "dit_viggle_remake_edit_nvfp4",
    "name": "Viggle Remake 6步视频编辑底座 (NVFP4 · 50系极速)",
    "category": "diffusion_models",
    "filename": "viggle-remake-edit-nvfp4.safetensors",
    "sizeGb": 12.83,
    "group": "remake",
    "precision": "nvfp4",
    "role": "remake_edit",
    "installed": false
  },
  {
    "id": "dit_viggle_remake_swap_int8",
    "name": "Viggle Remake 6步换人底座 (INT8)",
    "category": "diffusion_models",
    "filename": "viggle_remake_swap_pruned_int8_convrot.safetensors",
    "sizeGb": 19.53,
    "group": "remake",
    "precision": "int8",
    "role": "remake_swap",
    "installed": false
  },
  {
    "id": "dit_viggle_remake_edit_int8",
    "name": "Viggle Remake 6步视频编辑底座 (INT8)",
    "category": "diffusion_models",
    "filename": "viggle_remake_edit_pruned_int8_convrot.safetensors",
    "sizeGb": 19.53,
    "group": "remake",
    "precision": "int8",
    "role": "remake_edit",
    "installed": false
  },
  {
    "id": "lora_pika_ref2va_6step",
    "name": "Pika Flex 6 步极速换人/图生 LoRA",
    "category": "loras",
    "filename": "pika_h3_flex_ref2va_v1_bf16.safetensors",
    "sizeGb": 1.96,
    "group": "lora",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "lora_lightx2v_fl2va_8step",
    "name": "LightX2V 8 步文生/首尾帧加速 LoRA (官方首推)",
    "category": "loras",
    "filename": "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
    "sizeGb": 1.96,
    "group": "lora",
    "role": "fl2va",
    "installed": false
  },
  {
    "id": "lora_pika_fl2va_6step",
    "name": "Pika Flex 6 步文生视频加速 LoRA",
    "category": "loras",
    "filename": "pika_h3_flex_fl2va_v1_bf16.safetensors",
    "sizeGb": 1.96,
    "group": "lora",
    "role": "fl2va",
    "installed": false
  },
  {
    "id": "lora_anyflow2_ref2va_4step",
    "name": "AnyFlow 2.0 4步连续轨 LoRA (Ref2VA · Apache-2.0)",
    "category": "loras",
    "filename": "anyflow2_h3_ref2va_33b_4step_bf16.safetensors",
    "sizeGb": 2.59,
    "group": "lora",
    "role": "ref2va",
    "installed": false
  },
  {
    "id": "lora_anyflow2_t2va_4step",
    "name": "AnyFlow 2.0 4步连续轨 LoRA (T2VA · Apache-2.0)",
    "category": "loras",
    "filename": "anyflow2_h3_t2va_33b_4step_bf16.safetensors",
    "sizeGb": 2.59,
    "group": "lora",
    "role": "fl2va",
    "installed": false
  },
  {
    "id": "lora_codecopsd",
    "name": "CodecOPSD 换人参考 Token 裁剪加速器",
    "category": "loras",
    "filename": "codecopsd_minimax_h3_ref2va.safetensors",
    "sizeGb": 2.6,
    "group": "advanced",
    "role": "codecopsd",
    "installed": false
  },
  {
    "id": "adapter_pih3_4step_dwd",
    "name": "pi-H3 1.5 4步 DWD 免解码适配器",
    "category": "loras",
    "filename": "pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors",
    "sizeGb": 1.4,
    "group": "advanced",
    "role": "dwd_adapter",
    "installed": false
  },
  {
    "id": "relayvsr_x2_dit",
    "name": "RelayVSR ×2 极速超分模型 (INT8 ConvRot)",
    "category": "diffusion_models",
    "filename": "relayvsr_x2_lightx2v_int8_convrot.safetensors",
    "sizeGb": 4.81,
    "group": "upscaler",
    "precision": "int8",
    "role": "upscaler",
    "installed": false
  },
  {
    "id": "relayvsr_x2_vae",
    "name": "RelayVSR ×2 Flash 解码器 VAE (FP32)",
    "category": "vae",
    "filename": "relayvsr_flash_vae_x2_fp32.safetensors",
    "sizeGb": 0.12,
    "group": "upscaler",
    "precision": "fp32",
    "installed": false
  },
  {
    "id": "relayvsr_x4_dit",
    "name": "RelayVSR ×4 原生 4倍超分模型 (INT8 ConvRot)",
    "category": "diffusion_models",
    "filename": "relayvsr_x4_int8_convrot.safetensors",
    "sizeGb": 4.81,
    "group": "upscaler",
    "precision": "int8",
    "role": "upscaler",
    "installed": false
  },
  {
    "id": "relayvsr_x4_vae",
    "name": "RelayVSR ×4 Flash 解码器 VAE (FP32)",
    "category": "vae",
    "filename": "relayvsr_flash_vae_x4_fp32.safetensors",
    "sizeGb": 0.12,
    "group": "upscaler",
    "precision": "fp32",
    "installed": false
  },
  {
    "id": "latent_upscaler_3d_conv",
    "name": "H3 3D-Conv v1 潜空间二采放大器 (BF16)",
    "category": "latent_upscale_models",
    "filename": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
    "sizeGb": 0.64,
    "group": "advanced",
    "precision": "bf16",
    "role": "latent_upscaler",
    "installed": false
  },
  {
    "id": "latent_upscaler_lms_v01",
    "name": "H3 LMS v0.1 锐度潜空间二采放大器 (FP16)",
    "category": "latent_upscale_models",
    "filename": "h3_upscaler_lms_v0.1.safetensors",
    "sizeGb": 0.64,
    "group": "advanced",
    "precision": "fp16",
    "role": "latent_upscaler",
    "installed": false
  },
  {
    "id": "controlnet_union_v2_int8",
    "name": "MiniMax-H3 Fun ControlNet-Union v2 剪枝版 (INT8 ConvRot)",
    "category": "model_patches",
    "filename": "minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
    "sizeGb": 4.22,
    "group": "advanced",
    "precision": "int8",
    "role": "controlnet",
    "installed": false
  },
  {
    "id": "seedvr2_3b_dit",
    "name": "SeedVR2 3B 质感超分模型 (INT8 ConvRot)",
    "category": "diffusion_models",
    "filename": "seedvr2_3b_int8_convrot.safetensors",
    "sizeGb": 3.22,
    "group": "upscaler",
    "precision": "int8",
    "role": "upscaler",
    "installed": false
  },
  {
    "id": "seedvr2_7b_sharp_dit",
    "name": "SeedVR2 7B Sharp 旗舰高清超分 (FP16 / 即时 INT8)",
    "category": "diffusion_models",
    "filename": "seedvr2_7b_sharp_fp16.safetensors",
    "sizeGb": 15.35,
    "group": "upscaler",
    "precision": "fp16",
    "role": "upscaler",
    "installed": false
  },
  {
    "id": "seedvr2_ema_vae",
    "name": "SeedVR2 3D EMA VAE 解码器 (FP16)",
    "category": "vae",
    "filename": "seedvr2_ema_vae_fp16.safetensors",
    "sizeGb": 0.48,
    "group": "upscaler",
    "precision": "fp16",
    "installed": false
  }
];

export const MOCK_GPU_DEVICES: ModelGpuDevice[] = [
  { index: 0, name: 'NVIDIA GeForce RTX 4070 SUPER', vramTotalGb: 12, vramFreeGb: 10.4, gpuCc: 89, ccSupported: true, isBlackwell: false, recommendedPrecision: 'int4' },
  { index: 1, name: 'NVIDIA GeForce RTX 5090', vramTotalGb: 32, vramFreeGb: 30.2, gpuCc: 120, ccSupported: true, isBlackwell: true, recommendedPrecision: 'nvfp4' },
  { index: 2, name: 'NVIDIA GeForce GTX 1660（旧卡）', vramTotalGb: 6, vramFreeGb: 5.1, gpuCc: 75, ccSupported: false, isBlackwell: false, recommendedPrecision: 'int4' },
];

export const MOCK_INCOMPATIBLE: ModelIncompatibleItem[] = [
  { filename: 'minimax-h3-ref2va-mixed-runtime.safetensors', sizeGb: 11.4, role: 'ref2va', precision: 'int8', reason: '混合 runtime 量化底模：comfy_quant 布局与 Tela 不兼容，加载会直接退出' },
  { filename: 'qwen3vl_32b_local_experimental.safetensors', sizeGb: 14.9, role: 'text_encoder', precision: 'int4', reason: '文本编码器头信息不完整或精度不受当前引擎支持' },
];

const PRESET_INSTALLED: Record<MockModelPreset, string[]> = {
  fresh: [],
  'core-vaes': ['video_vae_int8', 'audio_vae_fp32', 'image_vae_2d'],
  video: ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'],
};
const EXTRA_DIR = 'E:\\Tela\\models-extra';

export function createMockModelSnapshot(opts: {
  installedPreset: MockModelPreset;
  modelsDir?: string | null;
  diskFreeGb?: number;
  /** round 08: files finished by the simulated download (added on top of the preset) */
  downloadedIds?: string[];
  downloadSource?: string;
}): StudioModelSnapshot {
  const downloaded = new Set(opts.downloadedIds ?? []);
  const installed = new Set(PRESET_INSTALLED[opts.installedPreset] ?? []);
  for (const id of downloaded) installed.add(id);
  const modelsDir = opts.modelsDir || 'D:\\Tela\\models';
  const extraInstalled = (opts.installedPreset === 'fresh' ? [] : ['audio_vae_fp32']).filter((id) => !downloaded.has(id));
  return {
    available: true,
    catalogAvailable: true,
    catalog: MOCK_MODEL_CATALOG_BASE.map((c) => ({
      ...c,
      installed: installed.has(c.id),
      fromExtraDir: installed.has(c.id) && extraInstalled.includes(c.id) && !downloaded.has(c.id),
    })),
    incompatible: MOCK_INCOMPATIBLE.map((x) => ({ ...x })),
    modelsDir,
    extraDirs: [{ path: EXTRA_DIR, exists: true, installedCount: extraInstalled.length, checkpointCount: 0 }],
    devices: MOCK_GPU_DEVICES.map((d) => ({ ...d })),
    activeDevice: 0,
    diskFreeGb: opts.diskFreeGb ?? 48,
    diskPath: modelsDir,
    downloadSource: opts.downloadSource || 'auto',
    simulated: true,
  };
}
