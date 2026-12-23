// Round 08: 确认变化再下载，断开可恢复.
// Pure helpers shared by the server, the browser-preview mock and the UI:
// - the change list split into 「写入路径和偏好 / 新增文件 / 已有复用 / 将运行的依赖安装」
// - download source choices matching Tela Studio 0.5.x (`auto | hf_mirror | huggingface | modelscope`)
// - the download job record (persisted by the server so progress can be seen after leaving the page)
// Nothing here talks to Studio; the server performs the confirmed call.
import { formatGb1 } from './modelPlan';
import type {
  ModelOverrides,
  ModelPlan,
  ModelPlanItem,
  ModelPrecisionChoice,
  ModelPurposeId,
  StudioModelSnapshot,
} from './modelPlan';
import { MODEL_PURPOSES } from './modelPlan';

export type DownloadSource = 'auto' | 'hf_mirror' | 'huggingface' | 'modelscope';
export const DOWNLOAD_SOURCES: DownloadSource[] = ['auto', 'hf_mirror', 'huggingface', 'modelscope'];
export const DOWNLOAD_SOURCE_LABELS: Record<DownloadSource, string> = {
  auto: '自动智能（魔搭 → HF-Mirror → HF 官方）',
  hf_mirror: 'HF-Mirror 国内镜像',
  huggingface: 'HuggingFace 官方直连',
  modelscope: 'ModelScope 魔搭直连',
};

export function isValidDownloadSource(raw: unknown): raw is DownloadSource {
  return typeof raw === 'string' && (DOWNLOAD_SOURCES as string[]).includes(raw.trim().toLowerCase());
}

export function normalizeDownloadSource(raw: unknown): DownloadSource {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (DOWNLOAD_SOURCES as string[]).includes(v) ? (v as DownloadSource) : 'auto';
}

export interface DownloadRequestInput {
  purposes: ModelPurposeId[];
  precision: ModelPrecisionChoice;
  gpuIndex: number | null;
  overrides: ModelOverrides;
  /** null = follow Studio's current download source preference */
  source: DownloadSource | null;
}

/** Validate the panel's request parameters before planning or submitting a download. */
export function parseDownloadRequest(raw: Record<string, unknown>): { ok: true; request: DownloadRequestInput } | { ok: false; error: string } {
  const purposesRaw = raw.purposes;
  if (!Array.isArray(purposesRaw)) return { ok: false, error: '缺少创作用途列表（purposes）' };
  const known = new Set(MODEL_PURPOSES.map((p) => p.id));
  const purposes: ModelPurposeId[] = [];
  for (const item of purposesRaw) {
    if (typeof item !== 'string' || !known.has(item as ModelPurposeId)) return { ok: false, error: `未知的创作用途：${String(item)}` };
    if (!purposes.includes(item as ModelPurposeId)) purposes.push(item as ModelPurposeId);
  }
  const precisionRaw = raw.precision ?? 'auto';
  if (precisionRaw !== 'auto' && precisionRaw !== 'nvfp4' && precisionRaw !== 'int4' && precisionRaw !== 'int8') {
    return { ok: false, error: `未知的精度选项：${String(precisionRaw)}` };
  }
  const gpuRaw = raw.gpuIndex;
  let gpuIndex: number | null = null;
  if (gpuRaw !== undefined && gpuRaw !== null) {
    if (typeof gpuRaw !== 'number' || !Number.isInteger(gpuRaw) || gpuRaw < 0 || gpuRaw > 64) return { ok: false, error: '显卡序号（gpuIndex）无效' };
    gpuIndex = gpuRaw;
  }
  const overridesRaw = raw.overrides;
  let overrides: ModelOverrides = { include: [], exclude: [] };
  if (overridesRaw !== undefined && overridesRaw !== null) {
    if (typeof overridesRaw !== 'object' || Array.isArray(overridesRaw)) return { ok: false, error: '手选模型（overrides）格式无效' };
    const o = overridesRaw as Record<string, unknown>;
    const list = (v: unknown, name: string): string[] | string => {
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v)) return `手选模型（${name}）必须是数组`;
      if (v.length > 2000) return `手选模型（${name}）太长`;
      const out: string[] = [];
      for (const x of v) {
        if (typeof x !== 'string' || !x.trim()) return `手选模型（${name}）里有无效条目`;
        if (!out.includes(x.trim())) out.push(x.trim());
      }
      return out;
    };
    const include = list(o.include, 'include');
    if (typeof include === 'string') return { ok: false, error: include };
    const exclude = list(o.exclude, 'exclude');
    if (typeof exclude === 'string') return { ok: false, error: exclude };
    overrides = { include, exclude };
  }
  let source: DownloadSource | null = null;
  if (raw.source !== undefined && raw.source !== null && raw.source !== '') {
    if (!isValidDownloadSource(raw.source)) return { ok: false, error: `不支持的下载源：${String(raw.source)}` };
    source = normalizeDownloadSource(raw.source);
  }
  return { ok: true, request: { purposes, precision: precisionRaw, gpuIndex, overrides, source } };
}

export interface DownloadPreviewItem {
  id: string;
  name: string;
  filename: string;
  category: string;
  sizeGb: number;
  shared: boolean;
  purposeCount: number;
  fromExtraDir?: boolean;
}

export type DownloadWriteId = 'source' | 'models-dir' | 'extra-dirs' | 'project';

export interface DownloadChangeRow {
  id: DownloadWriteId;
  label: string;
  detail: string;
  changed: boolean;
  badge: string;
}

export type DownloadDependencyState = 'ready' | 'will-run' | 'check';

export interface DownloadDependencyRow {
  id: 'cuda' | 'ffmpeg' | 'sdk';
  title: string;
  detail: string;
  state: DownloadDependencyState;
}

export interface DownloadPreview {
  checkedAt: string;
  baseUrl: string;
  source: DownloadSource;
  existingSource: DownloadSource;
  sourceChanged: boolean;
  planId: string;
  modelsDir: string | null;
  modelIds: string[];
  newItems: DownloadPreviewItem[];
  reusedItems: DownloadPreviewItem[];
  writes: DownloadChangeRow[];
  dependencies: DownloadDependencyRow[];
  netNewGb: number;
  newCount: number;
  reusedCount: number;
  sharedCount: number;
  totalCount: number;
  allInstalled: boolean;
  blockedReason: string | null;
  headline: string;
  space: ModelPlan['space'];
  simulated?: boolean;
}

export interface DownloadChangeInput {
  plan: ModelPlan;
  snapshot: StudioModelSnapshot;
  facts?: { cudaOk?: boolean | null; ffmpegOk?: boolean | null } | null;
  /** chosen source; omitted = keep Studio's current preference */
  source?: string | null;
  baseUrl: string;
  now?: Date;
  simulated?: boolean;
}

/** Small deterministic hash (FNV-1a + reverse mix) for the confirmation plan id; no node crypto in core. */
export function stableHash(input: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  let h2 = (0xdeadbeef ^ input.length) >>> 0;
  for (let i = input.length - 1; i >= 0; i--) {
    h2 ^= input.charCodeAt(i);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function previewItem(i: ModelPlanItem): DownloadPreviewItem {
  const item: DownloadPreviewItem = {
    id: i.id,
    name: i.name,
    filename: i.filename,
    category: i.category,
    sizeGb: i.sizeGb,
    shared: i.shared,
    purposeCount: i.purposeCount,
  };
  if (i.fromExtraDir) item.fromExtraDir = true;
  return item;
}

function dependencyRows(facts: DownloadChangeInput['facts'], source: DownloadSource): DownloadDependencyRow[] {
  const cudaOk = facts?.cudaOk;
  const ffmpegOk = facts?.ffmpegOk;
  const cuda: DownloadDependencyRow =
    cudaOk === true
      ? { id: 'cuda', title: 'CUDA 12 运行库', detail: 'Studio 检测到已就绪，不额外安装。', state: 'ready' }
      : cudaOk === false
        ? { id: 'cuda', title: 'CUDA 12 运行库', detail: 'Studio 下载前自检会补齐缺失的 CUDA 12 运行库（写入 Studio 运行环境）。', state: 'will-run' }
        : { id: 'cuda', title: 'CUDA 12 运行库', detail: '状态未知；Studio 下载前会先自检，缺失才自动补齐。', state: 'check' };
  const ffmpeg: DownloadDependencyRow =
    ffmpegOk === true
      ? { id: 'ffmpeg', title: 'FFmpeg / FFprobe', detail: 'Studio 检测到完整可用，不额外安装。', state: 'ready' }
      : ffmpegOk === false
        ? { id: 'ffmpeg', title: 'FFmpeg / FFprobe', detail: 'Studio 下载前自检会配置完整版 FFmpeg（写入 Studio 的运行环境与 PATH）。', state: 'will-run' }
        : { id: 'ffmpeg', title: 'FFmpeg / FFprobe', detail: '状态未知；Studio 下载前会先自检，缺失才自动配置。', state: 'check' };
  const pkgs = source === 'modelscope' ? 'ModelScope' : source === 'hf_mirror' || source === 'huggingface' ? 'HuggingFace Hub' : 'ModelScope 与 HuggingFace Hub';
  const sdk: DownloadDependencyRow = {
    id: 'sdk',
    title: '下载组件（Python 包）',
    detail: `Studio 下载前会检查 ${pkgs} 下载组件；缺失时才安装到 Studio 自己的 Python 环境，本机已有时不重复安装。`,
    state: 'check',
  };
  return [cuda, ffmpeg, sdk];
}

/** Build the four-part change list shown before confirming a download. Pure and read-only. */
export function buildDownloadChangeList(input: DownloadChangeInput): DownloadPreview {
  const { plan, snapshot } = input;
  const source = normalizeDownloadSource(input.source ?? snapshot.downloadSource);
  const existingSource = normalizeDownloadSource(snapshot.downloadSource);
  const sourceChanged = source !== existingSource;
  const now = input.now ?? new Date();

  const newItems = plan.items.filter((i) => i.missing).map(previewItem);
  const reusedItems = plan.items.filter((i) => !i.missing).map(previewItem);
  const allInstalled = plan.items.length > 0 && newItems.length === 0;
  const sharedCount = plan.items.filter((i) => i.shared).length;

  let blockedReason: string | null = null;
  if (!plan.available) blockedReason = plan.reason ?? '模型方案当前不可用';
  else if (plan.emptySelection) blockedReason = '没有勾选任何创作用途：空选不会下载默认包。';
  else if (plan.unsupportedGpu) blockedReason = '当前显卡不受 Tela Studio 支持，不能下载。';
  else {
    const conflict = plan.conflicts.find((c) => c.severity === 'error');
    if (conflict) blockedReason = `还有冲突没解决：${conflict.message} 先点修复再下载。`;
    else if (plan.space.ok === false)
      blockedReason = `空间不够：还差 ${formatGb1(plan.space.shortfallGb)} GB（需要 ${formatGb1(plan.space.neededGb)} GB，可用 ${formatGb1(plan.space.freeGb ?? 0)} GB）。`;
    else if (!snapshot.modelsDir) blockedReason = 'Studio 还没有设置模型存放目录（models_dir）；先在 Studio 里完成目录设置。';
    else if (plan.items.length === 0) blockedReason = '当前用途组合没有需要下载的模型。';
  }

  const modelsDir = snapshot.modelsDir;
  const modelsDirDetail =
    newItems.length > 0
      ? `新增文件写到 ${modelsDir ?? '（未设置）'} 下对应类别目录（diffusion_models / text_encoders / vae / loras 等）；缺少的子目录和临时下载目录由 Studio 创建。`
      : '这次不写入模型文件（方案里的文件都已存在）。';
  const writes: DownloadChangeRow[] = [
    {
      id: 'source',
      label: '下载源偏好',
      detail: sourceChanged
        ? `Studio 会把下载源偏好从「${DOWNLOAD_SOURCE_LABELS[existingSource]}」改为「${DOWNLOAD_SOURCE_LABELS[source]}」（model_download_source）。`
        : `保持 Studio 当前的「${DOWNLOAD_SOURCE_LABELS[existingSource]}」设置，不改偏好。`,
      changed: sourceChanged,
      badge: sourceChanged ? '将写入' : '保持不改',
    },
    {
      id: 'models-dir',
      label: '模型文件写入位置',
      detail: modelsDirDetail,
      changed: newItems.length > 0 && !!modelsDir,
      badge: newItems.length > 0 && modelsDir ? '将写入' : '不改文件',
    },
    {
      id: 'extra-dirs',
      label: '附加目录与已装文件',
      detail:
        snapshot.extraDirs.length > 0
          ? `附加目录只读复用（${snapshot.extraDirs.length} 个），不写入、不改动；已安装文件不删除、不覆盖。`
          : '没有附加目录；已安装文件不删除、不覆盖。',
      changed: false,
      badge: '只读',
    },
    {
      id: 'project',
      label: '剧本工程与 Studio 目录设置',
      detail: '不改 project.json，不改模型目录设置，不安装、启动、结束或重启任何 Studio 进程。',
      changed: false,
      badge: '不改动',
    },
  ];

  const planId = stableHash(
    JSON.stringify({
      baseUrl: input.baseUrl,
      modelsDir: modelsDir ?? '',
      source,
      existingSource,
      modelIds: newItems.map((i) => i.id),
      reusedIds: reusedItems.map((i) => i.id),
      purposes: plan.purposes,
      wantedIds: plan.wantedIds,
      requiredIds: plan.requiredIds,
      precision: plan.precision.effective,
    }),
  );

  const headline = blockedReason
    ? `暂时不能下载：${blockedReason}`
    : allInstalled
      ? `已全部安装：方案里的 ${plan.items.length} 个文件都在，不需要下载`
      : `将新增 ${newItems.length} 个文件（${formatGb1(plan.netNewGb)} GB），复用 ${reusedItems.length} 个已安装文件`;

  return {
    checkedAt: now.toISOString(),
    baseUrl: input.baseUrl,
    source,
    existingSource,
    sourceChanged,
    planId,
    modelsDir,
    modelIds: newItems.map((i) => i.id),
    newItems,
    reusedItems,
    writes,
    dependencies: dependencyRows(input.facts, source),
    netNewGb: plan.netNewGb,
    newCount: newItems.length,
    reusedCount: reusedItems.length,
    sharedCount,
    totalCount: plan.items.length,
    allInstalled,
    blockedReason,
    headline,
    space: plan.space,
    simulated: input.simulated || undefined,
  };
}

// ---------------------------------------------------------------------------
// Download job record (persisted by the server in <dataDir>/studio-download.json)
// ---------------------------------------------------------------------------

export type DownloadFileState = 'pending' | 'downloading' | 'verifying' | 'installed' | 'failed' | 'cancelled';
export const DOWNLOAD_FILE_STATE_LABELS: Record<DownloadFileState, string> = {
  pending: '等待下载',
  downloading: '下载中',
  verifying: '校验中',
  installed: '已安装',
  failed: '失败',
  cancelled: '已取消',
};

export type DownloadJobStatus = 'running' | 'done' | 'partial' | 'failed';

export interface DownloadJobItem {
  id: string;
  name: string;
  filename: string;
  category: string;
  sizeGb: number;
  state: DownloadFileState;
  source?: string;
}

export interface DownloadJob {
  id: string;
  baseUrl: string;
  modelsDir: string | null;
  source: DownloadSource;
  existingSource: DownloadSource;
  sourceChanged: boolean;
  planId: string;
  modelIds: string[];
  items: DownloadJobItem[];
  status: DownloadJobStatus;
  error: string | null;
  progressText: string | null;
  elapsedSec: number | null;
  startedAt: string;
  finishedAt: string | null;
  lastSeenAt: string | null;
  simulated?: boolean;
}

export interface DownloadStudioStatus {
  reachable: boolean;
  detail?: string;
}

export interface DownloadProgress {
  totalCount: number;
  installedCount: number;
  failedCount: number;
  missingCount: number;
  downloadedGb: number;
  totalGb: number;
  currentItem: DownloadJobItem | null;
  currentStage: 'downloading' | 'verifying' | null;
}

/** Progress figures derived from the per-file states; Studio gives per-file stages, not byte percentages. */
export function downloadProgress(job: DownloadJob): DownloadProgress {
  let installedCount = 0;
  let failedCount = 0;
  let downloadedGb = 0;
  let totalGb = 0;
  let currentItem: DownloadJobItem | null = null;
  let currentStage: 'downloading' | 'verifying' | null = null;
  for (const item of job.items) {
    totalGb += item.sizeGb;
    if (item.state === 'installed') {
      installedCount++;
      downloadedGb += item.sizeGb;
    } else if (item.state === 'failed' || item.state === 'cancelled') {
      failedCount++;
    }
    if (!currentItem && (item.state === 'downloading' || item.state === 'verifying')) {
      currentItem = item;
      currentStage = item.state;
    }
  }
  if (!currentItem) {
    for (const item of job.items) {
      if (item.state === 'pending' && job.status === 'running') {
        currentItem = item;
        currentStage = null;
        break;
      }
    }
  }
  return {
    totalCount: job.items.length,
    installedCount,
    failedCount,
    missingCount: job.items.length - installedCount,
    downloadedGb: Math.round(downloadedGb * 100) / 100,
    totalGb: Math.round(totalGb * 100) / 100,
    currentItem,
    currentStage,
  };
}

/** Label for one file, including the "not started when the task ended" case. */
export function jobItemStateLabel(item: DownloadJobItem, jobStatus: DownloadJobStatus): string {
  if (jobStatus !== 'running' && item.state === 'pending') return '未完成';
  return DOWNLOAD_FILE_STATE_LABELS[item.state] ?? item.state;
}

export function downloadJobStatusLabel(status: DownloadJobStatus): string {
  if (status === 'running') return '下载中';
  if (status === 'done') return '已完成';
  if (status === 'partial') return '部分完成';
  return '未完成';
}

export function formatElapsedSec(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`;
}
