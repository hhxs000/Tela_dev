// Round 07 按创作用途组合模型，先不下载: pure planner for the 环境与模型 page.
// Given a read-only snapshot of Studio's catalog / hardware / dirs (from env.probe) and the
// user's purposes + precision + optional manual file picks, it estimates what is already
// installed, what is missing, shared dependencies counted once, net new size, conflicts and
// disk shortfall. It never writes, downloads, launches anything, or calls Studio.
// Semantics follow Tela Studio 0.5.x catalog/definitions.py build_bundle_model_ids, except an
// empty selection stays empty (it never falls back to the upstream swap default).

export type ModelPrecision = 'nvfp4' | 'int4' | 'int8';
export type ModelPrecisionChoice = ModelPrecision | 'auto';

export type ModelPurposeId =
  | 'video'
  | 'image'
  | 'swap'
  | 'upscale_relayvsr'
  | 'upscale_relayvsr_x4'
  | 'upscale_seedvr2_3b'
  | 'upscale_seedvr2_7b'
  | 'latent_upscaler'
  | 'controlnet_v2';

export interface ModelPurposeDef {
  id: ModelPurposeId;
  title: string;
  short: string;
  desc: string;
  /** 'first' = wired into the plugin's first version; 'later' = Studio-only for now */
  plugin: 'first' | 'later';
  pluginLabel: string;
}

export const MODEL_PURPOSES: ModelPurposeDef[] = [
  { id: 'video', title: '按首帧生成视频', short: '首帧视频', desc: 'FL2VA + 8 步加速，最常用的单镜出片方式', plugin: 'first', pluginLabel: '插件内首版' },
  { id: 'image', title: '生成首帧 / 生图', short: '生图', desc: 'H3-Image，生成或补拍首帧', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'swap', title: '单图参考 / 多参考', short: '多参考', desc: 'Ref2VA + 6 步加速，按参考图生成', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'upscale_relayvsr', title: '超分放大 ×2', short: '放大 ×2', desc: 'RelayVSR ×2，独立小包，不强制下载整套视频模型', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'upscale_relayvsr_x4', title: '超分放大 ×4', short: '放大 ×4', desc: 'RelayVSR ×4，直出放大（配专用 Flash VAE）', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'upscale_seedvr2_3b', title: '质感超分 3B', short: 'SeedVR2 3B', desc: 'SeedVR2 3B，人脸纹理与 3D 时序超分', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'upscale_seedvr2_7b', title: '质感超分 7B', short: 'SeedVR2 7B', desc: 'SeedVR2 7B Sharp 旗舰超分，自动 ConvRot INT8 / 可选 BF16', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'latent_upscaler', title: '潜空间二采', short: '潜空间二采', desc: 'H3 3D-Conv 潜空间二采，自然通用', plugin: 'later', pluginLabel: '暂未接入插件' },
  { id: 'controlnet_v2', title: '结构控制', short: '结构控制', desc: 'ControlNet-Union v2，骨骼 / 深度 / Canny 控制', plugin: 'later', pluginLabel: '暂未接入插件' },
];

const PURPOSE_BY_ID = new Map(MODEL_PURPOSES.map((p) => [p.id, p]));
const BASE_PURPOSES = new Set<ModelPurposeId>(['video', 'image', 'swap']);
const PRECISION_ORDER: ModelPrecision[] = ['nvfp4', 'int4', 'int8'];
const ALTERNATIVE_ROLES = new Set(['fl2va', 'ref2va', 'image', 'remake_swap', 'remake_edit']);
const PRECISION_IDS: Record<ModelPrecision, { text: string; label: string }> = {
  nvfp4: { text: 'NVFP4', label: 'NVFP4' },
  int4: { text: 'INT4', label: 'INT4' },
  int8: { text: 'INT8', label: 'INT8' },
};

export function precisionLabel(prec: ModelPrecision): string {
  return PRECISION_IDS[prec]?.label ?? prec.toUpperCase();
}

export function purposeSubtitle(id: ModelPurposeId, prec: ModelPrecision): string {
  switch (id) {
    case 'video':
      return `FL2VA ${precisionLabel(prec)} + LightX2V 8步`;
    case 'image':
      return `H3-Image ${prec === 'nvfp4' ? 'NVFP4' : 'INT4'}${prec === 'int8' ? '（INT8 下仍映射 INT4）' : ''}`;
    case 'swap':
      return `${prec === 'nvfp4' ? 'Ref2VA NVFP4' : prec === 'int8' ? 'Singularity INT8' : 'Ref2VA INT4'} + Pika 6步`;
    case 'upscale_relayvsr':
      return 'RelayVSR ×2 DiT + VAE（约 4.9 GB）';
    case 'upscale_relayvsr_x4':
      return 'RelayVSR ×4 DiT + VAE（约 4.9 GB）';
    case 'upscale_seedvr2_3b':
      return 'SeedVR2 3B + EMA VAE（约 3.7 GB）';
    case 'upscale_seedvr2_7b':
      return 'SeedVR2 7B Sharp + EMA VAE（约 15.8 GB）';
    case 'latent_upscaler':
      return 'H3 3D-Conv 潜空间二采（约 0.6 GB）';
    case 'controlnet_v2':
      return 'ControlNet-Union v2 INT8（约 4.2 GB）';
    default:
      return '';
  }
}

/** One catalog entry as Studio's scan reports it, trimmed to the fields the plan needs. */
export interface ModelCatalogItem {
  id: string;
  name: string;
  category: string;
  filename: string;
  sizeGb: number;
  group?: string;
  precision?: string;
  role?: string;
  installed: boolean;
  hasDownloadCache?: boolean;
  fromExtraDir?: boolean;
}

export interface ModelIncompatibleItem {
  filename: string;
  sizeGb: number;
  role?: string;
  precision?: string;
  reason: string;
}

export interface ModelExtraDir {
  path: string;
  exists: boolean;
  installedCount: number;
  checkpointCount: number;
}

export interface ModelGpuDevice {
  index: number;
  name: string;
  vramTotalGb: number | null;
  vramFreeGb: number | null;
  gpuCc: number;
  ccSupported: boolean;
  isBlackwell: boolean;
  recommendedPrecision: ModelPrecision;
}

/** Sanitized read-only snapshot of Studio's model/catalog side (no keys, no raw config). */
export interface StudioModelSnapshot {
  available: boolean;
  catalogAvailable: boolean;
  reason?: string;
  catalog: ModelCatalogItem[];
  incompatible: ModelIncompatibleItem[];
  modelsDir: string | null;
  extraDirs: ModelExtraDir[];
  devices: ModelGpuDevice[];
  activeDevice: number;
  diskFreeGb: number | null;
  diskPath: string | null;
  downloadSource: string;
  simulated?: boolean;
}

export interface ModelOverrides {
  include: string[];
  exclude: string[];
}

export interface ModelFix {
  includeRemove?: string[];
  excludeRemove?: string[];
  includeAdd?: string[];
  excludeAdd?: string[];
  setPrecision?: ModelPrecisionChoice;
}

export type ModelConflictKind = 'unsupported-gpu' | 'unsupported-precision' | 'missing-required' | 'precision' | 'duplicate-role' | 'missing-dependency';

export interface ModelConflict {
  /** stable key for rendering */
  id: string;
  kind: ModelConflictKind;
  severity: 'error' | 'warn';
  message: string;
  itemIds: string[];
  fixLabel?: string;
  fix?: ModelFix;
}

export interface ModelPlanItem {
  id: string;
  name: string;
  filename: string;
  category: string;
  sizeGb: number;
  precision?: string;
  role?: string;
  installed: boolean;
  fromExtraDir: boolean;
  hasDownloadCache: boolean;
  required: boolean;
  manual: boolean;
  shared: boolean;
  purposeCount: number;
  missing: boolean;
  note?: string;
}

export interface ModelPrecisionOption {
  id: ModelPrecision;
  label: string;
  allowed: boolean;
  recommended: boolean;
  reason?: string;
}

export interface ModelPlanPrecision {
  selected: ModelPrecisionChoice;
  recommended: ModelPrecision;
  effective: ModelPrecision;
  allowed: ModelPrecision[];
  options: ModelPrecisionOption[];
  rationale: string;
  isRecommended: boolean;
}

export interface ModelPlanSpace {
  freeGb: number | null;
  path: string | null;
  neededGb: number;
  shortfallGb: number;
  /** null when no disk figure is available */
  ok: boolean | null;
}

export interface ModelPlan {
  available: boolean;
  reason?: string;
  emptySelection: boolean;
  unsupportedGpu: boolean;
  device: ModelGpuDevice;
  purposes: ModelPurposeId[];
  purposeNames: string;
  precision: ModelPlanPrecision;
  requiredIds: string[];
  wantedIds: string[];
  items: ModelPlanItem[];
  missingIds: string[];
  installedIds: string[];
  sharedIds: string[];
  missingCount: number;
  installedCount: number;
  sharedCount: number;
  netNewGb: number;
  reusedGb: number;
  space: ModelPlanSpace;
  conflicts: ModelConflict[];
  headline: string;
}

export interface ModelPlanInput {
  snapshot: StudioModelSnapshot;
  purposes: ModelPurposeId[];
  precision?: ModelPrecisionChoice;
  gpuIndex?: number | null;
  overrides?: ModelOverrides | null;
}

export const roundGb = (n: number): number => Math.round(n * 100) / 100;

/** one decimal for totals/headlines, two (trimmed) for individual files */
export function formatGb1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

export function formatGb2(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}

/** Upstream 0.5.x: nvfp4 only on 50-series (sm_120+); others use int4/int8 */
export function precisionOptionsForGpu(device: ModelGpuDevice): ModelPrecision[] {
  if (!device.ccSupported) return [];
  return device.isBlackwell ? ['nvfp4', 'int4', 'int8'] : ['int4', 'int8'];
}

export function recommendedPrecisionForGpu(device: ModelGpuDevice): ModelPrecision {
  if (!device.ccSupported) return 'int4';
  if (device.isBlackwell) return device.recommendedPrecision === 'int4' || device.recommendedPrecision === 'int8' ? 'int4' : 'nvfp4';
  return device.recommendedPrecision === 'int8' ? 'int8' : 'int4';
}

function textEncoderId(prec: ModelPrecision): string {
  if (prec === 'nvfp4') return 'qwen3vl_nvfp4_awq';
  if (prec === 'int8') return 'qwen3vl_int8';
  return 'qwen3vl_int4';
}

function fl2vaId(prec: ModelPrecision): string {
  if (prec === 'nvfp4') return 'dit_fl2va_nvfp4';
  if (prec === 'int8') return 'dit_fl2va_int8';
  return 'dit_fl2va_int4';
}

function ref2vaId(prec: ModelPrecision): string {
  if (prec === 'nvfp4') return 'dit_ref2va_nvfp4';
  if (prec === 'int8') return 'dit_singularity_int8';
  return 'dit_ref2va_int4';
}

/** Catalog ids needed by one purpose at one precision (mirrors upstream build_bundle_model_ids). */
export function resolvePurposeIds(purpose: ModelPurposeId, prec: ModelPrecision): string[] {
  const ids: string[] = [];
  if (BASE_PURPOSES.has(purpose)) {
    ids.push(textEncoderId(prec), 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d');
  }
  switch (purpose) {
    case 'video':
      ids.push(fl2vaId(prec), 'lora_lightx2v_fl2va_8step');
      break;
    case 'image':
      // 0.5.x: INT8 mode still maps H3-Image to the universal INT4 file
      ids.push(prec === 'nvfp4' ? 'dit_image_nvfp4' : 'dit_image_int4');
      break;
    case 'swap':
      ids.push(ref2vaId(prec), 'lora_pika_ref2va_6step');
      break;
    case 'upscale_relayvsr':
      ids.push('relayvsr_x2_dit', 'relayvsr_x2_vae');
      break;
    case 'upscale_relayvsr_x4':
      ids.push('relayvsr_x4_dit', 'relayvsr_x4_vae');
      break;
    case 'upscale_seedvr2_3b':
      ids.push('seedvr2_3b_dit', 'seedvr2_ema_vae');
      break;
    case 'upscale_seedvr2_7b':
      ids.push('seedvr2_7b_sharp_dit', 'seedvr2_ema_vae');
      break;
    case 'latent_upscaler':
      ids.push('latent_upscaler_3d_conv');
      break;
    case 'controlnet_v2':
      ids.push('controlnet_union_v2_int8');
      break;
  }
  return ids;
}

function unique<T>(list: T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const x of list) {
    if (seen.has(x)) continue;
    seen.add(x);
    out.push(x);
  }
  return out;
}

function shortName(item: ModelCatalogItem): string {
  const idx = item.name.indexOf(' (');
  return idx > 0 ? item.name.slice(0, idx) : item.name;
}

/** name plus its precision when the catalog entry declares one (so INT4 vs INT8 conflicts read clearly) */
function labeledName(item: ModelCatalogItem): string {
  const prec = item.precision;
  if (prec === 'nvfp4' || prec === 'int4' || prec === 'int8') return `${shortName(item)}（${precisionLabel(prec)}）`;
  return shortName(item);
}

function roleLabel(role: string): string {
  switch (role) {
    case 'fl2va':
      return '首帧视频主模型（FL2VA）';
    case 'ref2va':
      return '参考图主模型（Ref2VA）';
    case 'image':
      return '生图主模型（H3-Image）';
    case 'remake_swap':
      return '人物替换（Remake）';
    case 'remake_edit':
      return '动作重演（Remake）';
    default:
      return role;
  }
}

function emptyDevice(): ModelGpuDevice {
  return { index: 0, name: '未检测到显卡', vramTotalGb: null, vramFreeGb: null, gpuCc: 0, ccSupported: false, isBlackwell: false, recommendedPrecision: 'int4' };
}

function buildRationale(device: ModelGpuDevice, recommended: ModelPrecision, effective: ModelPrecision, selected: ModelPrecisionChoice): string {
  const vram = device.vramTotalGb != null ? `，显存 ${formatGb1(device.vramTotalGb)} GB` : '';
  let base: string;
  if (!device.ccSupported) {
    base = `当前显卡 ${device.name}（sm_${device.gpuCc || '?'}${vram}）不在官方预编译支持范围：官方包支持 RTX 30/40/50 系（sm_86 及以上）。`;
  } else if (device.isBlackwell) {
    base = `推荐 ${precisionLabel(recommended)}：${device.name} 是 50 系（sm_${device.gpuCc}${vram}），支持原生 NVFP4，体积与显存占用最低；也可切到 INT4（通用轻量）或 INT8（原版画质，体积约 21 GB 档、更吃显存和磁盘）。`;
  } else {
    const rec =
      recommended === 'int8'
        ? 'Studio 建议 INT8 原版档'
        : 'INT4 是通用轻量档（文本编码器约 14.7 GB、视频主模型约 11.8 GB）';
    base = `推荐 ${precisionLabel(recommended)}：${device.name}（sm_${device.gpuCc || '?'}${vram}）不在 50 系原生 FP4 支持范围，${rec}；可选 INT8（更接近原版画质，体积约 21 GB 档、更吃显存和磁盘）。`;
  }
  if (selected !== 'auto' && effective !== recommended) {
    base += ` 当前已手选 ${precisionLabel(effective)}（推荐 ${precisionLabel(recommended)}）。`;
  }
  return base;
}

/** Apply a conflict's fix to the manual overrides; returns a fresh object. */
export function applyModelFixToOverrides(overrides: ModelOverrides | null | undefined, fix: ModelFix): ModelOverrides {
  let include = [...(overrides?.include ?? [])];
  let exclude = [...(overrides?.exclude ?? [])];
  const drop = (list: string[], rm?: string[]) => (rm?.length ? list.filter((x) => !rm.includes(x)) : list);
  const add = (list: string[], extra?: string[]) => unique([...list, ...(extra ?? [])]);
  include = add(drop(include, fix.includeRemove), fix.includeAdd);
  exclude = add(drop(exclude, fix.excludeRemove), fix.excludeAdd);
  return { include: unique(include), exclude: unique(exclude) };
}

export function buildModelPlan(input: ModelPlanInput): ModelPlan {
  const snapshot = input.snapshot;
  const selectedGpu = input.gpuIndex ?? snapshot.activeDevice;
  const device = snapshot.devices.find((d) => d.index === selectedGpu) ?? snapshot.devices.find((d) => d.index === snapshot.activeDevice) ?? snapshot.devices[0] ?? emptyDevice();
  const allowed = precisionOptionsForGpu(device);
  const recommended = recommendedPrecisionForGpu(device);
  const selected: ModelPrecisionChoice = input.precision ?? 'auto';
  const conflicts: ModelConflict[] = [];
  const unsupportedGpu = !device.ccSupported;
  let effective: ModelPrecision = recommended;
  if (allowed.length > 0) {
    const requested = selected === 'auto' ? recommended : selected;
    if (allowed.includes(requested)) {
      effective = requested;
    } else {
      effective = recommended;
      conflicts.push({
        id: `unsupported-precision-${requested}`,
        kind: 'unsupported-precision',
        severity: 'error',
        message: `${precisionLabel(requested)} 在当前显卡（${device.name}，sm_${device.gpuCc}）不可用，已按推荐的 ${precisionLabel(recommended)} 估算。`,
        itemIds: [],
        fixLabel: '改用推荐精度',
        fix: { setPrecision: 'auto' },
      });
    }
  } else {
    conflicts.push({
      id: 'unsupported-gpu',
      kind: 'unsupported-gpu',
      severity: 'error',
      message: `当前显卡 ${device.name}（sm_${device.gpuCc || '?'}）不在官方预编译支持范围；需要 RTX 30/40/50 系（sm_86 及以上）。`,
      itemIds: [],
    });
  }

  const options: ModelPrecisionOption[] = PRECISION_ORDER.map((id) => {
    const okPrec = allowed.includes(id);
    let reason: string | undefined;
    if (!okPrec) {
      reason = !device.ccSupported ? '当前显卡不在官方支持范围' : id === 'nvfp4' ? '需要 RTX 50 系（sm_120）' : undefined;
    }
    return { id, label: precisionLabel(id), allowed: okPrec, recommended: id === recommended, reason };
  });

  const precision: ModelPlanPrecision = {
    selected,
    recommended,
    effective,
    allowed,
    options,
    rationale: buildRationale(device, recommended, effective, selected),
    isRecommended: selected === 'auto' || effective === recommended,
  };

  const purposes = MODEL_PURPOSES.map((p) => p.id).filter((id) => input.purposes.includes(id));
  const purposeCounts = new Map<string, number>();
  const requiredOrder: string[] = [];
  for (const purpose of purposes) {
    for (const id of resolvePurposeIds(purpose, effective)) {
      purposeCounts.set(id, (purposeCounts.get(id) ?? 0) + 1);
      if (!requiredOrder.includes(id)) requiredOrder.push(id);
    }
  }
  const requiredIds = unique(requiredOrder);
  const requiredSet = new Set(requiredIds);

  const include = unique([...(input.overrides?.include ?? [])]);
  const exclude = new Set(input.overrides?.exclude ?? []);
  const includeSet = new Set(include);
  const wantedIds = unique([...requiredIds.filter((id) => !exclude.has(id)), ...include]);

  const catalogById = new Map(snapshot.catalog.map((c) => [c.id, c]));
  const nameOf = (id: string): string => {
    const c = catalogById.get(id);
    return c ? shortName(c) : id;
  };

  // 1) required files removed by a manual exclusion → incomplete combination, one-click repair
  const excludedRequired = requiredIds.filter((id) => exclude.has(id));
  if (excludedRequired.length > 0) {
    conflicts.push({
      id: 'missing-required',
      kind: 'missing-required',
      severity: 'error',
      message: `缺少必需项：${excludedRequired.map(nameOf).join('、')}。所选用途依赖这些文件，组合不完整。`,
      itemIds: excludedRequired,
      fixLabel: '补回必需项',
      fix: { excludeRemove: excludedRequired },
    });
  }

  // 2) ids the catalog does not know → never guess size or status
  const unknownIds = wantedIds.filter((id) => !catalogById.has(id));
  if (unknownIds.length > 0) {
    conflicts.push({
      id: 'missing-dependency',
      kind: 'missing-dependency',
      severity: 'error',
      message: `目录清单里找不到：${unknownIds.join('、')}；无法确认文件与体积，先不估算。`,
      itemIds: unknownIds,
    });
  }

  const wantedCatalog = wantedIds.map((id) => catalogById.get(id)).filter((x): x is ModelCatalogItem => !!x);
  const conflicted = new Set<string>();

  // 3) alternative models picked together: one text encoder, one DIT per role
  const textEncoders = wantedCatalog.filter((c) => c.category === 'text_encoders');
  if (textEncoders.length > 1) {
    const keep = textEncoders.find((c) => requiredSet.has(c.id)) ?? textEncoders[0];
    const extras = textEncoders.filter((c) => c.id !== keep.id).map((c) => c.id);
    extras.forEach((id) => conflicted.add(id));
    conflicts.push({
      id: 'duplicate-role-text_encoders',
      kind: 'duplicate-role',
      severity: 'error',
      message: `文本编码器选了多个版本：${textEncoders.map(labeledName).join('、')}，只能留一个。`,
      itemIds: extras,
      fixLabel: '移除多余项',
      fix: { includeRemove: extras, excludeAdd: extras },
    });
  }
  const byRole = new Map<string, ModelCatalogItem[]>();
  for (const c of wantedCatalog) {
    if (c.category !== 'diffusion_models' || !c.role || !ALTERNATIVE_ROLES.has(c.role)) continue;
    const list = byRole.get(c.role) ?? [];
    list.push(c);
    byRole.set(c.role, list);
  }
  for (const [role, list] of byRole) {
    if (list.length <= 1) continue;
    const keep = list.find((c) => requiredSet.has(c.id)) ?? list[0];
    const extras = list.filter((c) => c.id !== keep.id).map((c) => c.id);
    extras.forEach((id) => conflicted.add(id));
    conflicts.push({
      id: `duplicate-role-${role}`,
      kind: 'duplicate-role',
      severity: 'error',
      message: `${roleLabel(role)}选了多个互斥版本：${list.map(labeledName).join('、')}，只能留一个。`,
      itemIds: extras,
      fixLabel: '移除多余项',
      fix: { includeRemove: extras, excludeAdd: extras },
    });
  }

  // 4) manually picked files whose precision does not fit the current precision mode
  for (const c of wantedCatalog) {
    if (requiredSet.has(c.id) || !includeSet.has(c.id) || conflicted.has(c.id)) continue;
    let allowedForItem: string[] | null = null;
    if (c.category === 'text_encoders') {
      allowedForItem = [effective];
    } else if (c.category === 'diffusion_models' && c.role && ALTERNATIVE_ROLES.has(c.role)) {
      allowedForItem = c.role === 'image' ? (effective === 'nvfp4' ? ['nvfp4'] : ['int4']) : [effective];
    }
    if (allowedForItem && c.precision && !allowedForItem.includes(c.precision)) {
      conflicted.add(c.id);
      conflicts.push({
        id: `precision-${c.id}`,
        kind: 'precision',
        severity: 'error',
        message: `手选的「${shortName(c)}」精度是 ${precisionLabel(c.precision as ModelPrecision)}，当前精度是 ${precisionLabel(effective)}，混用可能不兼容。`,
        itemIds: [c.id],
        fixLabel: '移除冲突项',
        fix: { includeRemove: [c.id] },
      });
    }
  }

  // 5) assemble the distinct wanted files (shared dependencies appear once)
  const rawItems: (ModelPlanItem & { order: number })[] = [];
  wantedIds.forEach((id, order) => {
    const cat = catalogById.get(id);
    if (!cat) return;
    const purposeCount = purposeCounts.get(id) ?? 0;
    const installed = cat.installed === true;
    const isRequired = requiredSet.has(id);
    const manual = includeSet.has(id) && !isRequired;
    let note: string | undefined;
    if (cat.id === 'dit_image_int4' && effective === 'int8') note = 'INT8 模式下生图仍映射到 INT4（上游 0.5.x 规则）';
    rawItems.push({
      id: cat.id,
      name: cat.name,
      filename: cat.filename,
      category: cat.category,
      sizeGb: cat.sizeGb,
      precision: cat.precision || undefined,
      role: cat.role || undefined,
      installed,
      fromExtraDir: cat.fromExtraDir === true,
      hasDownloadCache: cat.hasDownloadCache === true,
      required: isRequired,
      manual,
      shared: purposeCount >= 2,
      purposeCount,
      missing: !installed,
      note,
      order,
    });
  });
  // missing first (what you still need), then installed reuse; stable within each group
  rawItems.sort((a, b) => Number(b.missing) - Number(a.missing) || a.order - b.order);
  const items: ModelPlanItem[] = rawItems.map((it) => ({
    id: it.id,
    name: it.name,
    filename: it.filename,
    category: it.category,
    sizeGb: it.sizeGb,
    precision: it.precision,
    role: it.role,
    installed: it.installed,
    fromExtraDir: it.fromExtraDir,
    hasDownloadCache: it.hasDownloadCache,
    required: it.required,
    manual: it.manual,
    shared: it.shared,
    purposeCount: it.purposeCount,
    missing: it.missing,
    note: it.note,
  }));

  const missingIds = items.filter((i) => i.missing).map((i) => i.id);
  const installedIds = items.filter((i) => i.installed).map((i) => i.id);
  const sharedIds = items.filter((i) => i.shared).map((i) => i.id);
  const netNewGb = roundGb(items.reduce((sum, i) => sum + (i.missing ? i.sizeGb : 0), 0));
  const reusedGb = roundGb(items.reduce((sum, i) => sum + (i.installed ? i.sizeGb : 0), 0));

  const freeGb = snapshot.diskFreeGb;
  const shortfallGb = freeGb != null && netNewGb > freeGb ? roundGb(netNewGb - freeGb) : 0;
  const space: ModelPlanSpace = {
    freeGb,
    path: snapshot.diskPath ?? snapshot.modelsDir,
    neededGb: netNewGb,
    shortfallGb,
    ok: freeGb == null ? null : netNewGb <= freeGb,
  };

  const emptySelection = purposes.length === 0 && wantedIds.length === 0;
  const purposeNames = purposes.map((id) => PURPOSE_BY_ID.get(id)?.title ?? id).join(' + ');
  let headline: string;
  if (unsupportedGpu) {
    headline = `当前显卡（${device.name}，sm_${device.gpuCc || '?'}）不在官方支持范围，暂不估算可用组合`;
  } else if (emptySelection) {
    headline = '还没有选择用途：不会自动下载默认包';
  } else if (conflicts.some((c) => c.severity === 'error')) {
    headline = `组合需要先修复：${conflicts.find((c) => c.severity === 'error')!.message}`;
  } else if (missingIds.length === 0) {
    headline = `${purposeNames || '手选文件'}所需的模型文件都已就绪`;
  } else {
    headline = `${purposeNames || '手选文件'}还缺 ${missingIds.length} 个文件，净新增 ${formatGb1(netNewGb)} GB`;
  }

  const available = snapshot.available && snapshot.catalogAvailable;
  return {
    available,
    reason: !snapshot.available ? snapshot.reason ?? 'Studio 未连接' : !snapshot.catalogAvailable ? snapshot.reason ?? '没有读到模型目录清单' : undefined,
    emptySelection,
    unsupportedGpu,
    device,
    purposes,
    purposeNames,
    precision,
    requiredIds,
    wantedIds,
    items,
    missingIds,
    installedIds,
    sharedIds,
    missingCount: missingIds.length,
    installedCount: installedIds.length,
    sharedCount: sharedIds.length,
    netNewGb,
    reusedGb,
    space,
    conflicts,
    headline,
  };
}
