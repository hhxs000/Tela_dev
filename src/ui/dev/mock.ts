// In-memory fake server for development and screenshot tests (?mock=1). Mirrors the RPC contract of
// src/server/api.ts closely enough to exercise the UI without Node running. Not shipped behaviour.
import { createProject, defaultCustom } from '../../core/defaults';
import { applyOps } from '../../core/ops';
import { createSampleProject } from '../../core/sample';
import { formatProposalValue, proposalPreview, proposalValueEquals, proposalValueOf } from '../../core/proposals';
import type { ProposalChange, ProposalDraftView, ProposalFrameSummary, ProposalView } from '../../core/proposals';
import { buildStudioEnvReport, emptyEnvFacts } from '../../core/studioEnv';
import type { StudioEnvReport, StudioEnvState } from '../../core/studioEnv';
import { buildStudioInstallPlan, buildStudioUpdatePlan, UPSTREAM_STUDIO } from '../../core/studioInstall';
import type { StudioInstallPlan, StudioInstallTargetCheck, StudioUpdatePlan, StudioUpdateTargetCheck } from '../../core/studioInstall';
import { createMockModelSnapshot } from './mockModels';
import type { MockModelPreset } from './mockModels';
import { buildDownloadChangeList, parseDownloadRequest } from '../../core/modelDownload';
import type { DownloadJob, DownloadPreview, DownloadSource } from '../../core/modelDownload';
import { buildModelPlan } from '../../core/modelPlan';
import type { StudioSettings } from '../lib/types';
import type { Asset, AssetKind, Custom, Project } from '../../core/types';
import { unwrap } from '../lib/transport';
import type { Envelope, Transport } from '../lib/transport';
import type { Bootstrap, ProjectListItem } from '../lib/types';

const KIND_BY_EXT: Record<string, AssetKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', svg: 'image', mp4: 'video', mov: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', md: 'text', txt: 'text', json: 'text', csv: 'text',
};

// A demo first-frame picture for the mock sample only (never written to a project on disk), so
// 「选已有首帧」 can be tried in the browser preview without importing a file first.
const DEMO_FRAME_ID = 'a_mock_frame';
const DEMO_FRAME_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">' +
  '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1626"/><stop offset="1" stop-color="#1e3a5c"/></linearGradient>' +
  '<linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#10243d"/><stop offset="1" stop-color="#07111d"/></linearGradient>' +
  '<linearGradient id="beam" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".55"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></linearGradient></defs>' +
  '<rect width="1280" height="720" fill="url(#sky)"/>' +
  '<rect y="512" width="1280" height="208" fill="url(#sea)"/>' +
  '<polygon points="940,150 0,60 0,320 940,180" fill="url(#beam)"/>' +
  '<g fill="#0a111c" opacity=".85"><path d="M340 516l34-30 30 30z"/><rect x="338" y="512" width="74" height="14" rx="4"/></g>' +
  '<circle cx="390" cy="486" r="5" fill="#ffd166"/>' +
  '<g><rect x="894" y="212" width="92" height="300" fill="#e9edf2"/>' +
  '<path d="M894 252h92v42h-92zM894 336h92v42h-92zM894 420h92v42h-92z" fill="#c9484f"/>' +
  '<rect x="918" y="168" width="44" height="46" fill="#1d2735"/><rect x="924" y="176" width="32" height="28" fill="#ffd166"/>' +
  '<path d="M884 168h112l-56-46z" fill="#2b3849"/>' +
  '<rect x="878" y="508" width="124" height="16" rx="5" fill="#1c2836"/>' +
  '<rect x="938" y="284" width="9" height="9" fill="#ffe9a8"/></g>' +
  '<g stroke="#9fc3ee" stroke-width="2" opacity=".35"><path d="M120 40l-34 110M280 20l-34 110M480 70l-34 110M640 30l-34 110M820 60l-34 110M1040 20l-34 110M1180 80l-34 110M200 360l-34 110M560 380l-34 110M760 340l-34 110M1120 360l-34 110M420 540l-34 110M700 560l-34 110M1020 540l-34 110"/></g>' +
  '<g fill="#2f4d70" opacity=".6"><rect y="540" width="1280" height="3"/><rect y="590" width="1280" height="2"/><rect y="650" width="1280" height="3"/></g>' +
  '</svg>';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (data: Record<string, unknown> = {}): Envelope => ({ ok: true, ...data });
const bad = (code: string, message: string): Envelope => ({ ok: false, error: { code, message } });

/** Dev-only mirror of the server's in-memory selection, read by browser e2e checks. */
export interface MockSelectionStore {
  current: { viewId: string; kind: string; episodeId: string; sceneId: string; shotId: string; seq: number; selectedAt: string } | null;
  sets: number;
  clears: number;
  pings: number;
  rejected: number;
}

/** Dev-only mirror of the mock's in-memory proposals, read by browser e2e checks. */
export interface MockProposalStore {
  pending: number;
  drafts: number;
  dismissed: number;
  acceptedOnce: number;
  acceptedWrite: number;
  lastProposalId: string | null;
  lastAcceptedScope: 'once' | 'write' | null;
}

interface MockProposalRec {
  id: string;
  shotId: string;
  episodeId: string;
  sceneId: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  createdAt: string;
}

interface MockDraftRec {
  id: string;
  proposalId: string;
  viewId: string;
  shotId: string;
  episodeId: string;
  sceneId: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  acceptedAt: string;
}

/** Dev-only mirror of the mock's simulated install/connection state, read by browser e2e checks. */
export interface MockInstallStore {
  installedDirs: string[];
  studio: StudioSettings;
  installCalls: number;
  failedCalls: number;
}

/** Dev-only mirror of the round 07/08 model plan + download preview state, read by browser e2e checks. */
export interface MockModelStore {
  installedPreset: MockModelPreset;
  presetCalls: number;
  /** confirmed downloads handed to the simulated Studio (only after 确认) */
  downloadCalls: number;
  /** simulated Studio preference writes (only when the chosen source differs and was confirmed) */
  settingsWrites: number;
  previewCalls: number;
  /** stays 0: the page has no global stop button and never calls Studio's cancel endpoint */
  cancelCalls: number;
  lastDownloadRequest: { modelIds: string[]; source: string } | null;
  jobStatus: string | null;
  downloadSource: string;
}

const MOCK_MODEL_MODEL_DIR = 'D:\\Tela\\models';

const MOCK_ENV_STATES: StudioEnvState[] = ['connected', 'installed-not-running', 'not-found', 'port-conflict', 'incompatible'];

const MOCK_DATA_DIR = 'C:\\Users\\LEGION\\.zcode\\storydesk';
const MOCK_DEFAULT_TARGET = `${MOCK_DATA_DIR}\\studio\\TelaStudio-${UPSTREAM_STUDIO.version}`;

/** Simulated environment reports for the 环境与模型 page preview (?mock=1). Same shape as the server. */
function mockEnvReport(
  state: StudioEnvState,
  studio: StudioSettings,
  modelPreset: MockModelPreset = 'fresh',
  downloadedIds: string[] = [],
  downloadSource: DownloadSource = 'auto',
): StudioEnvReport {
  const baseUrl = studio.baseUrl;
  const installedDir = studio.installDir || 'D:\\Apps\\TelaStudio';
  const local = {
    ...emptyEnvFacts(),
    gpu: 'NVIDIA GeForce RTX 4070 SUPER（示例）',
    vramTotalGb: 12,
    vramFreeGb: 10.4,
    ramTotalGb: 32,
    driver: '566.36',
    cuda: '12.8',
    cudaOk: true,
    ffmpeg: 'v7.1',
    ffmpegOk: true,
  };
  const log = ['模拟环境：不读取本机、不联网、不启动任何程序'];
  switch (state) {
    case 'connected':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        version: '0.5.0',
        compatible: true,
        facts: { ...local, studioVersion: '0.5.0', engineVersion: '0.5.21', modelDir: 'D:\\Tela\\models', diskFreeGb: 48, diskPath: 'D:\\Tela\\models' },
        models: createMockModelSnapshot({ installedPreset: modelPreset, modelsDir: studio.modelDir || MOCK_MODEL_MODEL_DIR, downloadedIds, downloadSource }),
        log: [
          ...log,
          `GET ${baseUrl}/api/status → 200 JSON（模拟）`,
          'Studio 响应正常：version=0.5.0',
          '已核对版本范围：0.5.x',
          '模型目录：共 40 项（模拟），模型方案只读估算',
        ],
      });
    case 'installed-not-running':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        installDir: installedDir,
        facts: { ...local, modelDir: 'D:\\Tela\\models', diskFreeGb: 48, diskPath: 'D:\\Tela\\models' },
        log: [...log, `GET ${baseUrl}/api/status → 连接被拒绝（端口没有服务在监听）`, `发现 Studio 安装目录：${installedDir}`],
      });
    case 'port-conflict':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        facts: { ...local, ffmpeg: null, ffmpegOk: false },
        log: [...log, `GET ${baseUrl}/api/status → HTTP 200，但不是 Tela Studio（可能是其他程序占用了这个端口）`, '没有结束、重启或改动任何进程'],
      });
    case 'incompatible':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        version: '0.4.9',
        compatible: false,
        installDir: 'D:\\Apps\\TelaStudio',
        facts: { ...local, studioVersion: '0.4.9', engineVersion: '0.4.2', modelDir: 'D:\\Tela\\models', diskFreeGb: 48, diskPath: 'D:\\Tela\\models' },
        log: [...log, `GET ${baseUrl}/api/status → 200 JSON（模拟）`, 'Studio 响应正常：version=0.4.9', '版本 0.4.9 不在已核对范围 0.5.x 内；只展示诊断，不继续使用其接口'],
      });
    default:
      return buildStudioEnvReport({
        state: 'not-found',
        baseUrl,
        simulated: true,
        facts: { ...local, ffmpeg: null, ffmpegOk: false },
        log: [...log, `GET ${baseUrl}/api/status → 连接被拒绝（端口没有服务在监听）`, '没有找到 Tela Studio 安装目录（已检查配置路径与常见位置）'],
      });
  }
}

export function createMockTransport(opts: { noAi?: boolean; envState?: string } = {}): Transport {
  const blobs = new Map<string, string>();
  const mockAssetBytes = (id: string): Uint8Array => {
    const b64 = (blobs.get(id) ?? '').split(',')[1] ?? '';
    if (!b64) return new Uint8Array(0);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  };
  const mockBase64Of = (bytes: Uint8Array): string => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(out);
  };
  const withDemoFrame = (p: Project): Project => {
    p.assets[DEMO_FRAME_ID] = {
      id: DEMO_FRAME_ID,
      file: 'assets/a_mock_frame-demo-frame.svg',
      name: 'storydesk_frame_1280x720.svg',
      kind: 'image',
      label: '雨夜灯塔 · 示例首帧',
      tags: ['示例'],
      bytes: DEMO_FRAME_SVG.length,
      width: 1280,
      height: 720,
    };
    blobs.set(DEMO_FRAME_ID, `data:image/svg+xml;base64,${btoa(DEMO_FRAME_SVG)}`);
    // 1-1 already has a first frame; 1-2 stays empty so 「选已有首帧」 can be tried on it
    const ep = p.episodes[0];
    const firstScene = ep ? p.scenes[ep.scenes[0]] : undefined;
    const firstShot = firstScene ? p.shots[firstScene.shots[0]] : undefined;
    if (firstShot) firstShot.firstFrame = DEMO_FRAME_ID;
    return p;
  };
  let project: Project = withDemoFrame(createSampleProject());
  let path = 'E:\\small model\\storydesk\\sample';
  let custom: Custom = defaultCustom();
  const uploads = new Map<string, { name: string; chunks: string[] }>();
  let snapshots: { id: string; note: string; savedAt: string; project: Project }[] = [];
  // the same four seeds the server starts from (src/server/config.ts), so the 「AI 服务」 list looks real
  let providers: { id: string; label: string; baseUrl: string; model: string; apiKey: string; kind: 'openai-compatible' }[] = [
    { id: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6', apiKey: opts.noAi ? '' : 'mock-key', kind: 'openai-compatible' },
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '', kind: 'openai-compatible' },
    { id: 'ollama', label: 'Ollama（本机）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3', apiKey: '', kind: 'openai-compatible' },
    { id: 'custom', label: '自定义', baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' },
  ];
  let activeProviderId: string | null = opts.noAi ? null : 'glm';
  let envState: StudioEnvState = MOCK_ENV_STATES.includes(opts.envState as StudioEnvState) ? (opts.envState as StudioEnvState) : 'connected';
  let studioCfg: StudioSettings = { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: 'D:\\Tela\\models' };
  let modelPreset: MockModelPreset = 'fresh';
  let mockDownloadSource: DownloadSource = 'auto';
  const mockDownloadedIds = new Set<string>();
  let mockJob: DownloadJob | null = null;
  const mockPrevizTasks: any[] = [];
  let mockDownloadTimer: ReturnType<typeof setInterval> | null = null;
  const modelMirror: MockModelStore = {
    installedPreset: modelPreset,
    presetCalls: 0,
    downloadCalls: 0,
    settingsWrites: 0,
    previewCalls: 0,
    cancelCalls: 0,
    lastDownloadRequest: null,
    jobStatus: null,
    downloadSource: mockDownloadSource,
  };
  (globalThis as unknown as { __storydeskMockModels?: MockModelStore }).__storydeskMockModels = modelMirror;

  const resetMockDownload = (resetCounts: boolean): void => {
    if (mockDownloadTimer) {
      clearInterval(mockDownloadTimer);
      mockDownloadTimer = null;
    }
    mockDownloadedIds.clear();
    mockDownloadSource = 'auto';
    mockJob = null;
    modelMirror.jobStatus = null;
    modelMirror.downloadSource = mockDownloadSource;
    modelMirror.lastDownloadRequest = null;
    if (resetCounts) {
      modelMirror.downloadCalls = 0;
      modelMirror.settingsWrites = 0;
      modelMirror.previewCalls = 0;
      modelMirror.cancelCalls = 0;
    }
  };
  const mockSnapshotNow = () =>
    createMockModelSnapshot({
      installedPreset: modelPreset,
      modelsDir: studioCfg.modelDir || MOCK_MODEL_MODEL_DIR,
      downloadedIds: [...mockDownloadedIds],
      downloadSource: mockDownloadSource,
    });
  const mockEnvNow = () => mockEnvReport(envState, studioCfg, modelPreset, [...mockDownloadedIds], mockDownloadSource);
  const finishMockJob = (job: DownloadJob, lastError: string | null): void => {
    if (mockDownloadTimer) {
      clearInterval(mockDownloadTimer);
      mockDownloadTimer = null;
    }
    const installed = job.items.filter((i) => i.state === 'installed').length;
    const all = job.items.length > 0 && installed === job.items.length;
    if (all) {
      job.status = 'done';
      job.error = null;
      job.progressText = `全部 ${job.items.length} 个文件已下载并校验通过`;
    } else {
      const missing = job.items.length - installed;
      job.status = installed > 0 ? 'partial' : 'failed';
      job.error = lastError ? `${lastError}（还缺 ${missing} 项）` : `还缺 ${missing} 项没有完成；可重新核对后只重试缺失项。`;
    }
    job.finishedAt = new Date().toISOString();
    job.lastSeenAt = job.finishedAt;
    modelMirror.jobStatus = job.status;
  };
  const buildMockPreview = (p: Record<string, unknown>): { preview?: DownloadPreview; error?: string } => {
    const parsed = parseDownloadRequest(p);
    if (!parsed.ok) return { error: parsed.error };
    if (envState !== 'connected') return { error: '连接不到可用的 Tela Studio（模拟）' };
    const snap = mockSnapshotNow();
    const plan = buildModelPlan({
      snapshot: snap,
      purposes: parsed.request.purposes,
      precision: parsed.request.precision,
      gpuIndex: parsed.request.gpuIndex,
      overrides: parsed.request.overrides,
    });
    const preview = buildDownloadChangeList({
      plan,
      snapshot: snap,
      facts: { cudaOk: true, ffmpegOk: true },
      source: parsed.request.source,
      baseUrl: studioCfg.baseUrl,
      simulated: true,
    });
    return { preview };
  };
  /** simulated folders created by the mock installer; the existing demo Studio stays separate */
  const mockInstalledDirs = new Map<string, string>();
  const installMirror: MockInstallStore = { installedDirs: [], studio: { ...studioCfg }, installCalls: 0, failedCalls: 0 };
  (globalThis as unknown as { __storydeskMockInstall?: MockInstallStore }).__storydeskMockInstall = installMirror;
  const syncInstallMirror = () => {
    installMirror.installedDirs = [...mockInstalledDirs.values()];
    installMirror.studio = { ...studioCfg };
  };
  let projectsRoot = 'E:\\small model\\storydesk';
  const projects = (): ProjectListItem[] => [
    { name: 'sample', path, title: project.title, updatedAt: project.updatedAt, revision: project.revision, episodes: project.episodes.length, scenes: Object.keys(project.scenes).length },
  ];
  /** the config the panel may see: no keys, only hasKey flags */
  const config = () => ({
    dataDir: MOCK_DATA_DIR,
    projectsRoot,
    workspace: 'E:\\small model',
    ai: {
      providers: providers.map(({ apiKey, ...rest }) => ({ ...rest, hasKey: !!apiKey })),
      activeProviderId,
    },
    studio: { ...studioCfg },
    lastProject: path,
  });

  const mockTargetCheck = (targetPath: string): StudioInstallTargetCheck => {
    const raw = targetPath.trim();
    if (!raw) return { path: '', status: 'invalid', message: '缺少目标目录。' };
    const norm = raw.replace(/\//g, '\\').replace(/\\+$/, '');
    if (!/^[a-zA-Z]:\\/.test(norm) || norm.split('\\').includes('..')) {
      return { path: norm, status: 'invalid', message: '请输入完整的目标目录路径（例如 D:\\Apps\\TelaStudio-0.5.7）。' };
    }
    const existingStudio = new Map<string, string>([['d:\\apps\\telastudio', 'D:\\Apps\\TelaStudio']]);
    for (const [k, v] of mockInstalledDirs) existingStudio.set(k, v);
    const key = norm.toLowerCase();
    for (const [k, v] of existingStudio) {
      if (key === k) {
        return { path: norm, status: 'existing-studio', message: '已有 Tela Studio 安装：不会覆盖，可以直接连接它并重新检测。', existingVersion: '0.5.0' };
      }
      if (key.startsWith(`${k}\\`)) {
        return { path: norm, status: 'inside-studio', message: `目标在已有 Studio 目录里面（${v}）：不会改动它，请换一个独立的新目录。` };
      }
    }
    if (new Set(['d:\\apps', 'c:\\windows', 'c:\\users']).has(key)) {
      return { path: norm, status: 'existing-nonempty', message: '目录已存在且不是空的（示例：3 项）：不会写入或覆盖，请换一个新的独立目录。' };
    }
    return { path: norm, status: 'new', message: '新目录：将创建为独立安装目录。' };
  };

  const mockInstallPlan = (targetDir?: string): StudioInstallPlan => {
    const raw = (targetDir ?? '').trim() || studioCfg.installDir.trim() || MOCK_DEFAULT_TARGET;
    const target = /^[a-zA-Z]:[\\/]/.test(raw) ? raw.replace(/\//g, '\\') : raw;
    const check = mockTargetCheck(target);
    const port = (() => {
      try {
        return Number(new URL(studioCfg.baseUrl).port) || 17860;
      } catch {
        return 17860;
      }
    })();
    return buildStudioInstallPlan({
      targetPath: check.path || target,
      targetCheck: check,
      port,
      diskFreeGb: 48,
      diskPath: 'D:\\',
      source: UPSTREAM_STUDIO,
      simulated: true,
    });
  };
  const updateMirror = { calls: 0, failedCalls: 0, lastTarget: null as string | null };
  (globalThis as unknown as { __storydeskMockUpdate?: typeof updateMirror }).__storydeskMockUpdate = updateMirror;
  const mockUpdateCheck = (targetDir?: string): StudioUpdateTargetCheck => {
    const raw = (targetDir ?? '').trim() || studioCfg.installDir.trim() || 'D:\\Apps\\TelaStudio';
    const norm = raw.replace(/\//g, '\\').replace(/\\+$/, '');
    if (!/^[a-zA-Z]:\\/.test(norm)) {
      return { path: norm, status: 'invalid', currentVersion: null, message: '请输入完整的 Studio 安装目录（例如 D:\\Apps\\TelaStudio）。' };
    }
    const key = norm.toLowerCase();
    if (mockInstalledDirs.has(key)) {
      return { path: norm, status: 'up-to-date', currentVersion: UPSTREAM_STUDIO.version, message: `当前已是已核对的 v${UPSTREAM_STUDIO.version}，不需要更新。` };
    }
    if (key === 'd:\\apps\\telastudio') {
      return { path: norm, status: 'updatable', currentVersion: '0.4.9', message: `将把 ${norm} 从 v0.4.9 更新到 v${UPSTREAM_STUDIO.version}；只替换程序文件，保留模型、输出、配置和 .venv。` };
    }
    return { path: norm, status: 'not-studio', currentVersion: null, message: `这个目录里没有找到 Tela Studio（缺少 studio/app.py）：${norm}；请填写已有 Studio 的安装目录。` };
  };
  const mockUpdatePlan = (targetDir?: string): StudioUpdatePlan => {
    const check = mockUpdateCheck(targetDir);
    const port = (() => {
      try {
        return Number(new URL(studioCfg.baseUrl).port) || 17860;
      } catch {
        return 17860;
      }
    })();
    return buildStudioUpdatePlan({
      targetPath: check.path,
      targetCheck: check,
      port,
      diskFreeGb: 48,
      diskPath: 'D:\\',
      source: UPSTREAM_STUDIO,
      simulated: true,
    });
  };
  const touch = () => {
    project.updatedAt = new Date().toISOString();
    project.revision++;
  };
  const selection: MockSelectionStore = { current: null, sets: 0, clears: 0, pings: 0, rejected: 0 };
  (globalThis as unknown as { __storydeskMockSelection?: MockSelectionStore }).__storydeskMockSelection = selection;
  const proposals = new Map<string, MockProposalRec>();
  const drafts = new Map<string, MockDraftRec>();
  const proposalMirror: MockProposalStore = { pending: 0, drafts: 0, dismissed: 0, acceptedOnce: 0, acceptedWrite: 0, lastProposalId: null, lastAcceptedScope: null };
  (globalThis as unknown as { __storydeskMockProposals?: MockProposalStore }).__storydeskMockProposals = proposalMirror;
  const syncProposalMirror = () => {
    proposalMirror.pending = proposals.size;
    proposalMirror.drafts = drafts.size;
  };
  const shotTarget = (shotId: string) => {
    const shot = project.shots[shotId];
    if (!shot) return null;
    const scene = project.scenes[shot.sceneId];
    if (!scene) return null;
    const ep = project.episodes.find((e) => e.scenes.includes(scene.id));
    if (!ep) return null;
    return { shot, scene, ep };
  };
  const frameSummary = (id: string | null): ProposalFrameSummary | null => {
    if (!id) return null;
    const a = project.assets[id];
    return { id, label: a?.label || a?.name, name: a?.name, available: !!a };
  };
  const proposalStale = (rec: { shotId: string; changes: ProposalChange[] }): 'target-missing' | 'stale' | null => {
    const t = shotTarget(rec.shotId);
    if (!t) return 'target-missing';
    for (const c of rec.changes) {
      if (!proposalValueEquals(proposalValueOf(t.shot, c.field), c.oldValue)) return 'stale';
    }
    return null;
  };
  const proposalViewOf = (rec: MockProposalRec): ProposalView | null => {
    const t = shotTarget(rec.shotId);
    if (!t) return null;
    const preview = proposalPreview(project, t.shot, rec.changes, custom);
    const sceneNo = t.ep.scenes.indexOf(t.scene.id) + 1;
    const shotNo = t.scene.shots.indexOf(rec.shotId) + 1;
    return {
      id: rec.id,
      shotId: rec.shotId,
      episodeId: rec.episodeId,
      sceneId: rec.sceneId,
      displayNo: `${sceneNo}-${shotNo}`,
      baseRevision: rec.baseRevision,
      summary: rec.summary,
      createdAt: rec.createdAt,
      changes: rec.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: frameSummary(preview.firstFrameId),
      changedSinceProposed: rec.baseRevision !== project.revision,
    };
  };
  const draftViewOf = (rec: MockDraftRec): ProposalDraftView | null => {
    const t = shotTarget(rec.shotId);
    if (!t) return null;
    const preview = proposalPreview(project, t.shot, rec.changes, custom);
    const sceneNo = t.ep.scenes.indexOf(t.scene.id) + 1;
    const shotNo = t.scene.shots.indexOf(rec.shotId) + 1;
    return {
      id: rec.id,
      proposalId: rec.proposalId,
      shotId: rec.shotId,
      episodeId: rec.episodeId,
      sceneId: rec.sceneId,
      displayNo: `${sceneNo}-${shotNo}`,
      acceptedAt: rec.acceptedAt,
      summary: rec.summary,
      changes: rec.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: frameSummary(preview.firstFrameId),
      scope: 'once',
      changedSinceAccepted: rec.baseRevision !== project.revision,
    };
  };
  const clearProposals = () => {
    proposals.clear();
    drafts.clear();
    syncProposalMirror();
  };

  const handle = async (method: string, p: Record<string, any> = {}): Promise<Envelope> => {
    switch (method) {
      case 'bootstrap':
        return ok({ config: config(), custom, projects: projects(), active: { path }, webUrl: null, version: 'mock' } satisfies Bootstrap);
      case 'projects.list':
        return ok({ projects: projects() });
      case 'projects.create':
        project = createProject(p.title || p.name);
        path = `E:\\small model\\storydesk\\${p.name}`;
        selection.current = null;
        clearProposals();
        return ok({ project, path });
      case 'projects.open':
        selection.current = null;
        clearProposals();
        return ok({ project, path });
      case 'project.load':
        return ok({ project, path });
      case 'project.check':
        return ok({ revision: project.revision, path });
      case 'selection.set': {
        const viewId = String(p.viewId ?? '').trim();
        const episodeId = String(p.episodeId ?? '');
        const sceneId = String(p.sceneId ?? '');
        const shotId = String(p.shotId ?? '');
        const episode = project.episodes.find((e) => e.id === episodeId);
        const scene = project.scenes[sceneId];
        const shot = project.shots[shotId];
        const seqRaw = Number(p.seq);
        const seq = Number.isFinite(seqRaw) ? Math.floor(seqRaw) : 0;
        if (!viewId || !episode || !scene || !episode.scenes.includes(sceneId) || !shot || shot.sceneId !== sceneId || !scene.shots.includes(shotId)) {
          selection.rejected++;
          return bad('params', 'mock selection.set 目标无效');
        }
        if (selection.current && selection.current.viewId === viewId && selection.current.seq > seq) {
          return ok({ stale: true, seq: selection.current.seq });
        }
        selection.current = { viewId, kind: String(p.kind ?? 'mock'), episodeId, sceneId, shotId, seq, selectedAt: new Date().toISOString() };
        selection.sets++;
        return ok({ selected: { viewId, episodeId, sceneId, shotId }, seq, revision: project.revision });
      }
      case 'selection.clear': {
        const viewId = String(p.viewId ?? '').trim();
        const seqRaw = Number(p.seq);
        if (selection.current && selection.current.viewId === viewId && (!Number.isFinite(seqRaw) || Math.floor(seqRaw) >= selection.current.seq)) {
          selection.current = null;
          selection.clears++;
          return ok({ cleared: true });
        }
        return ok({ cleared: false });
      }
      case 'selection.ping':
        selection.pings++;
        return ok({ alive: !!selection.current });
      case 'proposal.mockCreate': {
        const shotId = String(p.shotId ?? '').trim();
        const t = shotTarget(shotId);
        if (!t) return bad('not_found', 'mock 镜头不存在');
        const newMovement = t.shot.movement === '缓慢推近' ? '固定' : '缓慢推近';
        const field = 'movement' as const;
        const oldValue = proposalValueOf(t.shot, field);
        const changes: ProposalChange[] = [
          {
            field,
            label: '运镜',
            oldValue,
            newValue: newMovement,
            oldText: formatProposalValue(project, field, oldValue),
            newText: formatProposalValue(project, field, newMovement),
          },
        ];
        const now = Date.now();
        const rec: MockProposalRec = {
          id: `prop_mock_${now.toString(36)}`,
          shotId,
          episodeId: t.ep.id,
          sceneId: t.scene.id,
          baseRevision: project.revision,
          summary: `镜头改为${newMovement === '固定' ? '固定机位' : '缓慢推近'}，其他内容不动。`,
          changes,
          createdAt: new Date(now).toISOString(),
        };
        proposals.set(shotId, rec);
        proposalMirror.lastProposalId = rec.id;
        syncProposalMirror();
        return ok({ proposal: proposalViewOf(rec), defaultScope: 'once', projectUnchanged: true, tasksStarted: 0, generationStarted: false });
      }
      case 'proposal.poll': {
        const viewId = String(p.viewId ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        let invalidated: string | undefined;
        let draftView: ProposalDraftView | null = null;
        const draftKey = `${viewId}::${shotId}`;
        const d = drafts.get(draftKey);
        if (d) {
          const stale = proposalStale(d);
          if (stale) {
            drafts.delete(draftKey);
            invalidated = stale;
            syncProposalMirror();
          } else {
            draftView = draftViewOf(d);
          }
        }
        let pendingView: ProposalView | null = null;
        const rec = proposals.get(shotId);
        if (rec) {
          const stale = proposalStale(rec);
          if (stale) {
            proposals.delete(shotId);
            invalidated = stale;
            syncProposalMirror();
          } else {
            pendingView = proposalViewOf(rec);
          }
        }
        return ok({ proposal: pendingView, draft: draftView, ...(invalidated ? { invalidated } : {}) });
      }
      case 'proposal.accept': {
        const viewId = String(p.viewId ?? '').trim();
        const proposalId = String(p.proposalId ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        const scope = String(p.scope ?? 'once');
        let rec: MockProposalRec | undefined;
        let recKey = '';
        for (const [key, item] of proposals) {
          if (item.id === proposalId) {
            rec = item;
            recKey = key;
            break;
          }
        }
        if (!rec) return bad('not_found', '这份提案不存在或已经处理过了（忽略 / 已接受 / 已过期）。');
        if (rec.shotId !== shotId) return bad('stale', '这份提案属于别的镜头，旧提案不会套到新目标。');
        const stale = proposalStale(rec);
        if (stale) {
          proposals.delete(recKey);
          syncProposalMirror();
          return bad('stale', stale === 'target-missing' ? '提案对应的镜头已不存在。' : '这一镜的字段在你核对后已经改动，旧提案不能套用。');
        }
        if (scope === 'once') {
          const now = Date.now();
          const draft: MockDraftRec = {
            id: `draft_mock_${now.toString(36)}`,
            proposalId: rec.id,
            viewId,
            shotId: rec.shotId,
            episodeId: rec.episodeId,
            sceneId: rec.sceneId,
            baseRevision: rec.baseRevision,
            summary: rec.summary,
            changes: rec.changes,
            acceptedAt: new Date(now).toISOString(),
          };
          proposals.delete(recKey);
          drafts.set(`${viewId}::${rec.shotId}`, draft);
          proposalMirror.acceptedOnce++;
          proposalMirror.lastAcceptedScope = 'once';
          syncProposalMirror();
          return ok({ scope: 'once', draft: draftViewOf(draft), revision: project.revision, projectUnchanged: true, tasksStarted: 0, generationStarted: false });
        }
        const patch: Record<string, unknown> = {};
        for (const c of rec.changes) patch[c.field] = c.newValue;
        try {
          const r = applyOps(project, [{ op: 'update_shot', id: rec.shotId, patch }], { blockTypes: custom.blockTypes, presets: custom.presets });
          project = r.project;
          touch();
          proposals.delete(recKey);
          for (const [key, d] of [...drafts]) if (d.shotId === rec.shotId) drafts.delete(key);
          proposalMirror.acceptedWrite++;
          proposalMirror.lastAcceptedScope = 'write';
          syncProposalMirror();
          return ok({ scope: 'write', project, path, changes: r.changes, revision: project.revision, tasksStarted: 0, generationStarted: false });
        } catch (e) {
          return bad('op', (e as Error).message);
        }
      }
      case 'proposal.dismiss': {
        const proposalId = String(p.proposalId ?? '').trim();
        for (const [key, rec] of proposals) {
          if (rec.id === proposalId) {
            proposals.delete(key);
            proposalMirror.dismissed++;
            syncProposalMirror();
            return ok({ dismissed: true });
          }
        }
        return ok({ dismissed: false });
      }
      case 'proposal.clearDraft': {
        const viewId = String(p.viewId ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        const cleared = drafts.delete(`${viewId}::${shotId}`);
        syncProposalMirror();
        return ok({ cleared });
      }
      case 'previz.tasks.list':
        return ok({ tasks: mockPrevizTasks });
      case 'previz.task.create': {
        const sceneId = String(p.sceneId ?? '');
        const shotIds = Array.isArray(p.shotIds) ? p.shotIds.map(String) : [];
        const now = new Date().toISOString();
        const task = {
          id: `pv_mock${mockPrevizTasks.length + 1}`,
          projectId: project.id,
          sceneId,
          shotIds,
          shots: Object.fromEntries(shotIds.map((id: string) => [id, { shotId: id, status: 'pending' }])),
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        };
        mockPrevizTasks.push(task);
        return ok({ task, tasks: mockPrevizTasks, skipped: [] });
      }
      case 'previz.task.cancel': {
        const found = mockPrevizTasks.find((t) => t.id === p.id);
        if (found) found.status = 'cancelled';
        return ok({ task: found ?? null, tasks: mockPrevizTasks });
      }
      case 'project.commit':
      case 'edit': {
        try {
          const r = applyOps(project, p.ops, { blockTypes: custom.blockTypes, presets: custom.presets });
          project = r.project;
          return ok({ project, path, changes: r.changes });
        } catch (e) {
          return bad('op', (e as Error).message);
        }
      }
      case 'project.replace':
        project = p.project;
        project.revision++;
        return ok({ project, path });
      case 'sample.load':
        project = withDemoFrame(createSampleProject());
        selection.current = null;
        clearProposals();
        return ok({ project, path });
      case 'assets.upload.begin': {
        const uploadId = `u${uploads.size + 1}`;
        uploads.set(uploadId, { name: p.name, chunks: [] });
        return ok({ uploadId });
      }
      case 'assets.upload.chunk':
        uploads.get(p.uploadId)?.chunks.push(p.dataBase64);
        return ok({ received: p.offset });
      case 'assets.upload.finish': {
        const up = uploads.get(p.uploadId);
        if (!up) return bad('upload', '上传不存在');
        const ext = (up.name.split('.').pop() ?? '').toLowerCase();
        const kind = KIND_BY_EXT[ext] ?? 'image';
        const id = `a_${Math.random().toString(36).slice(2, 10)}`;
        const asset: Asset = { id, file: `assets/${id}-${up.name.replace(/[^\w.-]+/g, '-')}`, name: up.name, kind, label: up.name.replace(/\.[^.]+$/, ''), tags: [], bytes: p.size ?? 0 };
        const data = up.chunks.join('');
        blobs.set(id, `data:${kind === 'image' ? `image/${ext === 'jpg' ? 'jpeg' : ext}` : 'application/octet-stream'};base64,${data}`);
        uploads.delete(p.uploadId);
        project.assets[id] = asset;
        touch();
        return ok({ asset, project, path });
      }
      case 'assets.read': {
        const asset = project.assets[p.id];
        if (!asset) return bad('asset', '素材不存在');
        return ok({ asset, dataBase64: (blobs.get(p.id) ?? '').split(',')[1] ?? '' });
      }
      case 'assets.read.meta': {
        const asset = project.assets[p.id];
        if (!asset) return bad('asset', '素材不存在');
        return ok({ asset, size: mockAssetBytes(p.id).length, tooLarge: false });
      }
      case 'assets.read.chunk': {
        const asset = project.assets[p.id];
        if (!asset) return bad('asset', '素材不存在');
        const bytes = mockAssetBytes(p.id);
        const offset = Math.max(0, Math.floor(Number(p.offset) || 0));
        const end = Math.min(bytes.length, offset + 256 * 1024);
        return ok({ dataBase64: mockBase64Of(bytes.subarray(offset, end)), nextOffset: end, done: end >= bytes.length, size: bytes.length });
      }
      case 'assets.importPaths':
        return ok({ assets: [] });
      case 'custom.get':
        return ok({ custom });
      case 'custom.save':
        custom = p.custom;
        return ok({ custom });
      case 'config.save': {
        // mirrors the server: an empty key keeps the stored one, null clears it, a null entry deletes
        // the provider (refused while it is the one in use)
        const patch = (p.patch ?? {}) as { ai?: { activeProviderId?: string | null; providers?: Record<string, Record<string, unknown> | null> | Record<string, unknown>[] }; projectsRoot?: string; studio?: Partial<StudioSettings> };
        if (patch.studio && typeof patch.studio === 'object') {
          studioCfg = {
            baseUrl: typeof patch.studio.baseUrl === 'string' && patch.studio.baseUrl.trim() ? patch.studio.baseUrl.trim().replace(/\/+$/, '') : studioCfg.baseUrl,
            installDir: typeof patch.studio.installDir === 'string' ? patch.studio.installDir.trim() : studioCfg.installDir,
            modelDir: typeof patch.studio.modelDir === 'string' ? patch.studio.modelDir.trim() : studioCfg.modelDir,
          };
          syncInstallMirror();
        }
        const ai = patch.ai ?? {};
        const entries = Object.entries(ai.providers ?? {});
        const updates = Array.isArray(ai.providers) ? ai.providers.map((v, i) => [String(v.id ?? `p${i}`), v] as [string, Record<string, unknown>]) : (entries as [string, Record<string, unknown> | null][]);
        for (const [id, value] of updates) {
          if (value === null) {
            if (id === activeProviderId) return bad('invalid', `供应商「${id}」正在使用中——先把可用供应商切换到别的再删除`);
            providers = providers.filter((x) => x.id !== id);
            continue;
          }
          const at = providers.findIndex((x) => x.id === id);
          const next: Record<string, unknown> = { ...(at >= 0 ? providers[at] : { id, label: id, baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' }) };
          for (const k of ['label', 'baseUrl', 'model'] as const) if (typeof value[k] === 'string') next[k] = value[k];
          if (value.apiKey === null) next.apiKey = '';
          else if (typeof value.apiKey === 'string' && value.apiKey !== '') next.apiKey = value.apiKey;
          if (at >= 0) providers[at] = next as (typeof providers)[number];
          else providers.push(next as (typeof providers)[number]);
        }
        if (ai.activeProviderId != null) activeProviderId = ai.activeProviderId;
        if (typeof patch.projectsRoot === 'string' && patch.projectsRoot.trim()) projectsRoot = patch.projectsRoot;
        return ok({ config: config() });
      }
      case 'ai.test':
        await delay(300);
        return ok({ ok: true, message: '模拟连接成功', latencyMs: 180, model: 'glm-4.6' });
      case 'ai.run': {
        await delay(900);
        if (p.skill === 'breakdown' || p.skill === 'normalize') {
          const scene = p.sceneId ? project.scenes[p.sceneId] : Object.values(project.scenes)[0];
          return ok({
            result: {
              skill: p.skill,
              summary: '按「一镜一动作」拆出 2 个镜头',
              ops: [
                { op: 'add_shot', sceneId: scene.id, shot: { duration: 4, size: '近景', angle: '平拍', movement: '缓慢推近', visual: '雨夜里小满提灯走近，灯光照亮她湿透的刘海。', dialogue: '', sfx: '雨声', music: '低沉弦乐', refs: scene.blocks.find((b) => b.speaker)?.speaker ? [scene.blocks.find((b) => b.speaker)!.speaker!] : [] } },
                { op: 'add_shot', sceneId: scene.id, shot: { duration: 5, size: '全景', angle: '仰拍', movement: '固定', visual: '灯塔在暴雨中亮起，光束扫过码头。', dialogue: '', sfx: '雷声', music: '' } },
              ],
            },
          });
        }
        return ok({
          result: {
            skill: p.skill,
            summary: '体检完成：1 个错误，2 个提醒',
            report: '## 剧本体检报告\n\n**整体**：结构清晰，钩子在第 3 场落地。\n\n### 需要处理\n- [E] 第 2 场「灯塔」镜头 3 时长 8 秒，超过上限 5 秒。\n- [W] 第 1 场对白「你还记得这盏灯吗？」没有写括注情绪。\n- [I] 连续两个镜头都是「近景 · 平拍」，景别略显单调。\n\n### 建议\n把镜头 3 拆成「灯塔亮起」和「光束扫过」两镜，各 4 秒。',
          },
        });
      }
      case 'lint.run':
        return ok({ issues: [] });
      case 'export.run':
        return ok({ files: [], inline: { markdown: `# ${project.title}\n\n（示例导出）` } });
      case 'snapshot.create':
        snapshots.unshift({ id: `s${Date.now()}`, note: p.note ?? '', savedAt: new Date().toISOString(), project: structuredClone(project) });
        return ok({ snapshot: snapshots[0] });
      case 'snapshot.list':
        return ok({ snapshots });
      case 'snapshot.restore': {
        const s = snapshots.find((x) => x.id === p.id);
        if (!s) return bad('snapshot', '快照不存在');
        project = structuredClone(s.project);
        project.revision++;
        return ok({ project, path });
      }
      case 'fountain.import':
        return ok({ ops: [] });
      case 'web.url':
        return ok({ url: null });
      case 'env.probe':
        await delay(160);
        return ok({ report: mockEnvNow() });
      case 'env.setMockState': {
        const next = String(p.state ?? '');
        if (!MOCK_ENV_STATES.includes(next as StudioEnvState)) return bad('params', `未知模拟状态：${next}`);
        envState = next as StudioEnvState;
        studioCfg = { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: studioCfg.modelDir };
        mockInstalledDirs.clear();
        installMirror.installCalls = 0;
        installMirror.failedCalls = 0;
        syncInstallMirror();
        modelPreset = 'fresh';
        modelMirror.installedPreset = modelPreset;
        modelMirror.presetCalls = 0;
        resetMockDownload(true);
        await delay(120);
        return ok({ report: mockEnvNow() });
      }
      case 'env.setMockModelPreset': {
        const next = String(p.preset ?? '');
        if (!['fresh', 'core-vaes', 'video'].includes(next)) return bad('params', `未知模拟已装预设：${next}`);
        modelPreset = next as MockModelPreset;
        modelMirror.installedPreset = modelPreset;
        modelMirror.presetCalls++;
        resetMockDownload(true);
        await delay(80);
        return ok({ report: mockEnvNow() });
      }
      case 'env.download.preview': {
        await delay(90);
        const built = buildMockPreview(p);
        if (built.error || !built.preview) return bad('params', built.error ?? '无法生成变化清单');
        modelMirror.previewCalls++;
        return ok({ preview: built.preview });
      }
      case 'env.download.start': {
        if (p.confirm !== true) return bad('params', '下载前需要单独确认（confirm: true）');
        const built = buildMockPreview(p);
        if (built.error || !built.preview) return bad('params', built.error ?? '无法生成变化清单');
        const preview = built.preview;
        if (String(p.planId ?? '') !== preview.planId) {
          return bad('stale', '模型文件或下载源在核对后有变化，请重新核对后再确认');
        }
        if (preview.blockedReason) return bad('blocked', preview.blockedReason);
        if (preview.allInstalled) return ok({ started: false, allInstalled: true, preview, job: mockJob ? structuredClone(mockJob) : null });
        if (mockJob && mockJob.status === 'running') {
          return bad('busy', '已有一个模型下载任务在进行中；等它结束或在 Tela Studio 里查看后再试');
        }
        modelMirror.downloadCalls++;
        const sourceChanged = preview.sourceChanged;
        if (sourceChanged) {
          mockDownloadSource = preview.source;
          modelMirror.settingsWrites++;
        }
        modelMirror.downloadSource = mockDownloadSource;
        modelMirror.lastDownloadRequest = { modelIds: [...preview.modelIds], source: preview.source };
        const nowIso = new Date().toISOString();
        const simFail = preview.simulated === true && p.simulateFailure === true;
        const job: DownloadJob = {
          id: `mock_dl_${Date.now().toString(36)}`,
          baseUrl: studioCfg.baseUrl,
          modelsDir: preview.modelsDir,
          source: preview.source,
          existingSource: preview.existingSource,
          sourceChanged,
          planId: preview.planId,
          modelIds: [...preview.modelIds],
          items: preview.newItems.map((i) => ({
            id: i.id,
            name: i.name,
            filename: i.filename,
            category: i.category,
            sizeGb: i.sizeGb,
            state: 'pending' as const,
          })),
          status: 'running',
          error: null,
          progressText: '已交给 Tela Studio，正在准备下载…',
          elapsedSec: 0,
          startedAt: nowIso,
          finishedAt: null,
          lastSeenAt: nowIso,
          simulated: true,
        };
        mockJob = job;
        modelMirror.jobStatus = job.status;
        const startedAtMs = Date.now();
        const failAt = job.items.length > 1 ? 1 : 0;
        let idx = 0;
        if (mockDownloadTimer) clearInterval(mockDownloadTimer);
        mockDownloadTimer = setInterval(() => {
          if (!mockJob || mockJob.status !== 'running') {
            if (mockDownloadTimer) {
              clearInterval(mockDownloadTimer);
              mockDownloadTimer = null;
            }
            return;
          }
          const curJob = mockJob;
          curJob.elapsedSec = Math.round((Date.now() - startedAtMs) / 100) / 10;
          const cur = curJob.items[idx];
          if (!cur) {
            finishMockJob(curJob, null);
            return;
          }
          if (cur.state === 'pending') {
            cur.state = 'downloading';
            curJob.progressText = `正在下载：${cur.name}`;
          } else if (cur.state === 'downloading') {
            if (simFail && idx === failAt) {
              cur.state = 'failed';
              finishMockJob(curJob, `模拟一项中断：第 ${idx + 1} 项「${cur.name}」下载失败`);
              return;
            }
            cur.state = 'verifying';
            curJob.progressText = `正在校验：${cur.name}`;
          } else if (cur.state === 'verifying') {
            cur.state = 'installed';
            mockDownloadedIds.add(cur.id);
            idx++;
            curJob.progressText = `已下好 ${idx}/${curJob.items.length} 项`;
            if (idx >= curJob.items.length) finishMockJob(curJob, null);
          }
          modelMirror.jobStatus = curJob.status;
        }, 220);
        return ok({ started: true, allInstalled: false, preview, job: structuredClone(job) });
      }
      case 'env.download.status': {
        await delay(30);
        return ok({ job: mockJob ? structuredClone(mockJob) : null, studio: { reachable: true } });
      }
      case 'env.studio.save': {
        // mirrors src/server/api.ts env.studio.save: loopback address + user-chosen folder only
        const rawUrl = String(p.baseUrl ?? '').trim() || 'http://127.0.0.1:17860';
        const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
        let parsed: URL | null = null;
        try {
          parsed = new URL(withScheme);
        } catch {
          parsed = null;
        }
        const host = parsed?.hostname.toLowerCase() ?? '';
        const loopback = !!parsed && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host) && !parsed.username && !parsed.password;
        if (!parsed || !loopback || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
          return bad('params', 'Studio 地址必须是本机回环地址，例如 http://127.0.0.1:17860（不会连接外网）');
        }
        const installDir = String(p.installDir ?? '').trim();
        // the preview cannot read the disk; any absolute-looking folder is accepted and treated as found
        if (installDir && !/^[a-zA-Z]:[\\/]|^\//.test(installDir)) {
          return bad('params', '请输入完整的安装目录路径（例如 D:\\Apps\\TelaStudio），或留空自动查找常见位置');
        }
        studioCfg = { ...studioCfg, baseUrl: `${parsed.protocol}//${parsed.host}`, installDir: installDir.replace(/\//g, '\\').replace(/\\+$/, '') };
        if (studioCfg.installDir && envState === 'not-found') envState = 'installed-not-running';
        syncInstallMirror();
        await delay(120);
        return ok({ studio: { ...studioCfg } });
      }
      case 'env.install.plan': {
        const targetDir = typeof p.targetDir === 'string' ? p.targetDir : undefined;
        await delay(120);
        return ok({ plan: mockInstallPlan(targetDir) });
      }
      case 'env.update.plan': {
        const targetDir = typeof p.targetDir === 'string' ? p.targetDir : undefined;
        await delay(120);
        return ok({ plan: mockUpdatePlan(targetDir) });
      }
      case 'env.update': {
        if (p.confirm !== true) return bad('params', '更新前需要单独确认（confirm: true）');
        const targetDir = String(p.targetDir ?? '').trim();
        if (!targetDir) return bad('params', '缺少更新目标目录（targetDir）');
        const plan = mockUpdatePlan(targetDir);
        if (String(p.planId ?? '') !== plan.planId) return bad('stale', '目标目录、版本或更新计划已经变化，请重新核对更新计划后再确认');
        if (!plan.updatable) return bad('blocked', plan.blockReason ?? '当前目录不能更新');
        updateMirror.calls++;
        updateMirror.lastTarget = plan.targetPath;
        await delay(650);
        if (p.simulateFailure === true) {
          updateMirror.failedCalls++;
          return bad('update', '模拟下载中断：校验没有通过，已恢复更新前的文件，目标目录没有改动；可以重试。');
        }
        const key = plan.targetPath.toLowerCase().replace(/\\+$/, '');
        mockInstalledDirs.set(key, plan.targetPath);
        studioCfg = { ...studioCfg, installDir: plan.targetPath };
        envState = 'installed-not-running';
        syncInstallMirror();
        return ok({
          installDir: plan.targetPath,
          targetPath: plan.targetPath,
          version: plan.version,
          previousVersion: plan.currentVersion,
          backupDir: 'C:\\Users\\Lenovo\\.zcode\\storydesk\\studio-update-backup\\mock',
          bytes: plan.source.zipBytes,
          log: [
            '（模拟）校验文件与 SHA-256 通过',
            `（模拟）已更新到 v${plan.version}：${plan.targetPath}`,
            '（模拟）models/、outputs/、studio_config.json、studio/.venv/ 等用户文件未被改动',
            '（模拟）没有启动、结束或重启任何 Studio 进程',
          ],
          studio: { ...studioCfg },
        });
      }
      case 'env.install': {
        if (p.confirm !== true) return bad('params', '安装前需要单独确认（confirm: true）');
        const targetDir = String(p.targetDir ?? '').trim();
        if (!targetDir) return bad('params', '缺少安装目标目录（targetDir）');
        const plan = mockInstallPlan(targetDir);
        if (String(p.planId ?? '') !== plan.planId) return bad('stale', '目标目录或安装计划已经变化，请重新核对安装计划后再确认');
        if (!plan.installable) return bad('blocked', plan.blockReason ?? '当前目标目录不能安装');
        installMirror.installCalls++;
        await delay(650);
        if (p.simulateFailure === true) {
          installMirror.failedCalls++;
          return bad('install', '模拟下载中断：校验没有通过，临时文件已清理，目标目录没有改动；可以重试。');
        }
        const key = plan.targetPath.toLowerCase().replace(/\\+$/, '');
        mockInstalledDirs.set(key, plan.targetPath);
        studioCfg = { ...studioCfg, installDir: plan.targetPath };
        envState = 'installed-not-running';
        syncInstallMirror();
        return ok({
          installDir: plan.targetPath,
          targetPath: plan.targetPath,
          version: plan.version,
          bytes: plan.source.zipBytes,
          log: [
            '（模拟）校验文件与 SHA-256 通过',
            `（模拟）已写入独立安装目录：${plan.targetPath}`,
            '（模拟）没有启动、结束或重启任何 Studio 进程',
          ],
          studio: { ...studioCfg },
        });
      }
      default:
        return bad('unknown-method', `mock 未实现：${method}`);
    }
  };

  return {
    mode: 'mock',
    call: async <T>(method: string, params?: Record<string, unknown>) => {
      await delay(40);
      return unwrap<T>(await handle(method, params));
    },
    onExternalChange: () => () => undefined,
    openLink: () => Promise.resolve(),
    requestFullscreen: () => Promise.resolve(),
    download: () => Promise.resolve(),
    sendMessage: () => Promise.resolve(false),
  };
}
