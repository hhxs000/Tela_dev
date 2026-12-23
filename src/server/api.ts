// The single RPC dispatcher shared by the MCP transport and the web transport.
// Every method returns the same envelope: { ok:true, ...data } on success, or throws ApiError
// (transports turn that into { ok:false, error:{ code, message, detail? } }).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep as pathSep } from 'node:path';
import { fountainOps, parseFountain, toFountain } from '../core/fountain';
import { createSampleProject } from '../core/sample';
import { runLint } from '../core/lint';
import { newId } from '../core/ids';
import { toPipeline } from '../core/pipeline';
import { toScriptMarkdown } from '../core/markdown';
import { toStoryboardCsv } from '../core/csv';
import { toStoryboardXlsx } from '../core/xlsx';
import { SKILLS, skillById } from '../core/skills';
import { castOf, estimateSceneSeconds, episodeTotals, locationName, sceneHeading, sceneNumber, shotsOf, totals } from '../core/selectors';
import { MAX_SHOT_SECONDS, MIN_SHOT_SECONDS, PREVIZ_SCHEMA, SHOT_STATUS_LABEL } from '../core/types';
import type { Asset, Custom, Episode, PrevizSource, Project, Scene, Shot, ShotStatus } from '../core/types';
import { normalizeScenePreviz, previzDrift, snapshotOfShot } from '../core/previz';
import {
  clipProposalText,
  formatProposalValue,
  isProposalField,
  PROPOSAL_FIELD_LABEL,
  PROPOSAL_FIELDS,
  PROPOSAL_TEXT_FIELDS,
  proposalPreview,
  proposalValueEquals,
  proposalValueOf,
} from '../core/proposals';
import type { ProposalChange, ProposalDraftView, ProposalField, ProposalValue, ProposalView } from '../core/proposals';
import type { ProviderCfg } from './config';
import { chatCompletion, testProvider } from './ai';
import { assetReadMeta, kindOf, readAssetBase64, readAssetChunk, storeFile, trashAssetFile, UploadManager } from './assets';
import { applyConfigPatch, loadConfig, loadCustom, publicConfig, providerById, saveConfig, saveCustom } from './config';
import type { Config, PublicConfig } from './config';
import { ApiError, asciiSlug, displayPath, resolvePaths, VERSION } from './env';
import type { Paths } from './env';
import { buildSkillPrompt, parseSkillOutput, skillKnowledge, validateSkillOps } from './skills';
import { looksLikeStudioInstall, normalizeBaseUrl, parseLoopbackUrl, probeStudioEnv } from './studioEnv';
import { executeStudioInstall, executeStudioUpdate, planStudioInstall, planStudioUpdate } from './studioInstall';
import type { StudioInstallSource } from '../core/studioInstall';
import { buildDownloadChangeList, parseDownloadRequest } from '../core/modelDownload';
import type { DownloadJob, DownloadPreview } from '../core/modelDownload';
import { buildModelPlan } from '../core/modelPlan';
import {
  fetchStudioTask,
  loadDownloadJob,
  newDownloadJobId,
  reconcileDownloadJob,
  saveDownloadJob,
  startStudioModelDownload,
} from './studioDownload';
import { isAbsolutePath, normalizeProject, ProjectStore } from './store';
import { PrevizTaskStore } from './previzTasks';
import type { PrevizTask } from './previzTasks';
import { readJson } from './env';

export { ApiError };

export type Envelope = { ok: true } & Record<string, unknown>;

const ok = (data: object = {}): Envelope => ({ ok: true, ...data } as Envelope);

/** Straight-through failure envelope (used where the contract wants data alongside ok:false). */
export type FailEnvelope = { ok: false; error: { code: string; message: string; detail?: string } } & Record<string, unknown>;
const fail = (code: string, message: string, extra: Record<string, unknown> = {}): FailEnvelope => ({ ok: false, error: { code, message }, ...extra });

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface OverviewScene {
  id: string;
  no: number;
  heading: string;
  title: string;
  setting: string;
  location: string;
  time: string;
  seconds: number;
  /** every shot of the scene in order — id + number + duration, so the agent can update_shot */
  shots: { id: string; no: number; duration: number }[];
  cast: string[];
  /** previz coverage: shots with a white-model previz / all shots, and how many are stale */
  previz: { done: number; total: number; stale: number; updatedAt?: string };
}

export interface OverviewEpisode {
  id: string;
  index: number;
  title: string;
  synopsis: string;
  hook: string;
  totals: ReturnType<typeof totals>;
  scenes: OverviewScene[];
}

export interface Overview {
  title: string;
  logline: string;
  genre: string;
  format: string;
  revision: number;
  settings: Project['settings'];
  totals: ReturnType<typeof totals>;
  episodes: OverviewEpisode[];
  characters: { id: string; name: string; aliases: string[]; look: string; wardrobe: string; voice: string; refs: { id: string; label: string; path: string }[] }[];
  locations: { id: string; name: string; look: string; mood: string; refs: { id: string; label: string; path: string }[] }[];
  assets: { id: string; kind: Asset['kind']; label: string; name: string; tags: string[]; path: string; text?: string }[];
  missing: { scenesWithoutLocation: string[]; unknownSpeakers: string[]; charactersWithoutRefs: string[]; scenesWithCastButNoShotRefs: string[] };
}

export interface ExportFile {
  format: string;
  path: string;
  bytes: number;
  name: string;
}

export interface PrevizImportSummary {
  sceneId: string;
  sceneTitle: string;
  manifest: string;
  source: PrevizSource;
  shots: { shotId: string; no: string; video?: string; firstFrame?: string; lastFrame?: string }[];
  skipped: { shotId: string; reason: string }[];
  warnings: string[];
  assets: { id: string; kind: Asset['kind']; label: string; path: string }[];
  revision: number;
  changes: string[];
}

// ---------------------------------------------------------------------------
// 选中的镜头（会话内，不写进 project.json）
// ---------------------------------------------------------------------------

/** A view keeps its selection alive with pings; a view that stops pinging (closed panel/tab) is dropped. */
export const SELECTION_TTL_MS = 60_000;

// ---------------------------------------------------------------------------
// 镜头修改提案（会话内，不写进 project.json；用户核对前不改工程）
// ---------------------------------------------------------------------------

/** A proposal waits in memory for the user to accept/dismiss it; older ones expire. */
export const PROPOSAL_TTL_MS = 30 * 60_000;
/** "仅本次" drafts live only in this server session. */
export const PROPOSAL_DRAFT_TTL_MS = 4 * 60 * 60_000;

/** One structured proposal for a shot (in memory only). */
export interface ShotProposalRecord {
  id: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  createdAt: string;
  expiresAt: number;
}

/** "仅本次" draft accepted by one panel view for one shot; never written to project.json. */
export interface ShotDraftRecord {
  id: string;
  proposalId: string;
  viewId: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  acceptedAt: string;
  expiresAt: number;
}

/** One panel view's pick. Only in memory for the life of this server process. */
export interface PanelSelectionRecord {
  viewId: string;
  viewKind: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  /** per-view monotonic counter: an older set/clear arriving late never overwrites a newer pick */
  seq: number;
  selectedAt: string;
  selectedRevision: number;
  lastSeenAt: number;
}

export interface SelectedShotAssetSummary {
  id: string;
  missing?: boolean;
  available?: boolean;
  label?: string;
  name?: string;
  kind?: Asset['kind'];
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  bytes?: number;
}

export interface SelectionSnapshot {
  ok: true;
  selected: boolean;
  ambiguous?: boolean;
  reason?: 'no-project' | 'no-selection' | 'target-missing' | 'stale' | 'ambiguous';
  message: string;
  project?: { id: string; key: string; title: string; revision: number };
  revision?: number;
  episode?: { id: string; index: number; title: string };
  scene?: { id: string; no: number; title: string; heading: string; setting: string; location: string; time: string };
  shot?: {
    id: string;
    displayNo: string;
    sceneId: string;
    duration: number;
    size: string;
    angle: string;
    movement: string;
    visual: string;
    dialogue: string;
    sfx: string;
    music: string;
    transition: string;
    prompt: string;
    negative: string;
    status: ShotStatus;
    statusLabel: string;
    notes: string;
    refs: { id: string; kind: 'character' | 'location' | 'asset' | 'unknown'; name: string }[];
    firstFrame: SelectedShotAssetSummary | null;
    lastFrame: SelectedShotAssetSummary | null;
  };
  selection?: { viewId: string; viewKind: string; seq: number; selectedAt: string; selectedRevision: number };
  changedSinceSelected?: boolean;
  selectedVersion?: {
    basis: 'shot-fields';
    status: ShotStatus;
    statusLabel: string;
    firstFrame: SelectedShotAssetSummary | null;
    lastFrame: SelectedShotAssetSummary | null;
    takeId: null;
    availableVersions: { id: string; label: string }[];
    note: string;
  };
  candidates?: {
    viewId: string;
    viewKind: string;
    episodeId: string;
    sceneId: string;
    shotId: string;
    displayNo: string;
    sceneTitle: string;
    selectedAt: string;
  }[];
  /** a proposal waiting for the user to review in the panel (in-memory, not applied) */
  pendingProposal?: { id: string; summary: string; createdAt: string };
  /** a "仅本次" draft the user already accepted for this shot */
  acceptedDraft?: { id: string; proposalId: string; summary: string; acceptedAt: string; viewId: string };
}

function resolveSelectionTarget(
  project: Project,
  episodeId: string,
  sceneId: string,
  shotId: string,
): { episode: Episode; scene: Scene; shot: Shot; sceneNo: number; shotNo: number; no: string } | null {
  const episode = project.episodes.find((e) => e.id === episodeId);
  if (!episode) return null;
  const scene = project.scenes[sceneId];
  if (!scene || !episode.scenes.includes(sceneId)) return null;
  const shot = project.shots[shotId];
  if (!shot || shot.sceneId !== sceneId) return null;
  const sceneIndex = episode.scenes.indexOf(sceneId);
  const shotIndex = scene.shots.indexOf(shotId);
  if (sceneIndex < 0 || shotIndex < 0) return null;
  return { episode, scene, shot, sceneNo: sceneIndex + 1, shotNo: shotIndex + 1, no: `${sceneIndex + 1}-${shotIndex + 1}` };
}

/** Test seams for the guided Studio install (the shipped server uses the pinned upstream release). */
export interface StoryDeskDeps {
  studioSource?: StudioInstallSource;
  studioFetch?: typeof fetch;
  studioNow?: () => Date;
  studioStatfs?: (path: string) => { freeGb: number; path: string } | null;
}

/** Wires the stores together and answers every RPC method. One instance per server process. */
export class StoryDeskApp {
  readonly paths: Paths;
  readonly store: ProjectStore;
  readonly uploads = new UploadManager();
  private readonly deps: StoryDeskDeps;
  private configValue: Config;
  private customValue: Custom;
  private webUrlValue: string | null = null;
  /** active user-session shot picks, keyed by panel viewId; never persisted */
  private readonly selections = new Map<string, PanelSelectionRecord>();
  /** latest pending proposal per shotId (in memory; the newest proposal replaces the old one) */
  private readonly proposals = new Map<string, ShotProposalRecord>();
  /** "仅本次" drafts keyed by `${viewId}::${shotId}` (in memory; project.json untouched) */
  private readonly drafts = new Map<string, ShotDraftRecord>();
  private lastActivePath: string | null = null;
  /** round 08: latest confirmed model download job (persisted in <dataDir>/studio-download.json) */
  private downloadJob: DownloadJob | null = null;
  /** 预演台: pending / active / finished white-model render tasks (persisted in <dataDir>/previz-tasks.json) */
  readonly previzTasks: PrevizTaskStore;

  constructor(paths?: Paths, deps: StoryDeskDeps = {}) {
    this.paths = paths ?? resolvePaths();
    this.deps = deps;
    this.configValue = loadConfig(this.paths);
    this.customValue = loadCustom(this.paths);
    this.downloadJob = loadDownloadJob(this.paths);
    this.previzTasks = new PrevizTaskStore(this.paths);
    this.store = new ProjectStore(
      this.paths,
      () => this.projectsRoot(),
      () => this.customValue,
      (path) => {
        // switching to another project (or closing one) drops picks, proposals and drafts: 切工程清空
        if (path !== this.lastActivePath) {
          this.lastActivePath = path;
          this.selections.clear();
          this.proposals.clear();
          this.drafts.clear();
        }
        this.configValue.lastProject = path ?? undefined;
        saveConfig(this.paths, this.configValue);
      },
    );
  }

  get config(): Config {
    return this.configValue;
  }

  get custom(): Custom {
    return this.customValue;
  }

  projectsRoot(): string {
    return this.configValue.projectsRoot?.trim() || join(this.paths.workspace, 'storydesk');
  }

  setWebUrl(url: string | null): void {
    this.webUrlValue = url;
  }

  get webUrl(): string | null {
    return this.webUrlValue;
  }

  publicConfig(): PublicConfig {
    // these go to the panel for display only (projects dialog, settings 存储) — expand Windows
    // 8.3 short names so they read with long folder names, like the per-project rows already do
    const shown = { ...this.paths, dataDir: displayPath(this.paths.dataDir) };
    return publicConfig(shown, this.configValue, displayPath(this.projectsRoot()));
  }

  /**
   * Round 08: probe Studio fresh and compute the change list for the panel's selection.
   * Read-only; throws when Studio is not connected.
   */
  private async buildDownloadPreview(p: Record<string, unknown>): Promise<DownloadPreview> {
    const parsed = parseDownloadRequest(p);
    if (!parsed.ok) throw new ApiError('params', parsed.error);
    const studio = this.configValue.studio;
    const report = await probeStudioEnv({
      baseUrl: studio.baseUrl,
      installDir: studio.installDir || undefined,
      modelDir: studio.modelDir || undefined,
      fetchImpl: this.deps.studioFetch,
      statfsImpl: this.deps.studioStatfs,
    });
    if (report.state !== 'connected' || !report.models || !report.models.available) {
      throw new ApiError('not_connected', `连接不到可用的 Tela Studio：${report.summary}`);
    }
    const plan = buildModelPlan({
      snapshot: report.models,
      purposes: parsed.request.purposes,
      precision: parsed.request.precision,
      gpuIndex: parsed.request.gpuIndex,
      overrides: parsed.request.overrides,
    });
    return buildDownloadChangeList({
      plan,
      snapshot: report.models,
      facts: report.facts,
      source: parsed.request.source,
      baseUrl: report.baseUrl,
      simulated: report.simulated,
    });
  }

  private persistDownloadJob(job: DownloadJob): void {
    this.downloadJob = job;
    try {
      saveDownloadJob(this.paths, job);
    } catch {
      /* keep the in-memory record even if the data dir is temporarily unwritable */
    }
  }

  // -------------------------------------------------------------------------
  // Dispatch
  // -------------------------------------------------------------------------

  async handle(method: string, params: unknown): Promise<unknown> {
    const p = objOf(params);
    switch (method) {
      case 'bootstrap': {
        const active = this.ensureLastProjectOpen();
        return ok({
          config: this.publicConfig(),
          custom: this.customValue,
          projects: this.store.list(),
          active: active ? { path: active } : null,
          webUrl: this.webUrlValue,
          version: VERSION,
        });
      }
      case 'projects.list':
        return ok({ projects: this.store.list() });
      case 'projects.create': {
        const name = str(p.name).trim();
        if (!name) throw new ApiError('params', '缺少项目名（name）');
        return ok(this.store.create(name, str(p.title) || undefined));
      }
      case 'projects.open': {
        const path = this.requirePath(p.path, '工程路径（path）');
        return ok(this.store.open(path));
      }
      case 'projects.delete': {
        if (p.confirm !== true) throw new ApiError('params', '删除是危险操作：需要 confirm: true 才会执行');
        const dir = this.requireProjectFolder(p.path);
        const root = resolve(displayPath(this.projectsRoot()));
        const dirReal = resolve(displayPath(dir));
        const lower = (p: string) => p.toLowerCase();
        if (lower(dirReal) !== lower(root) && !lower(dirReal).startsWith(lower(root + sep()))) throw new ApiError('params', '只能删除项目根目录（projectsRoot）里的工程');
        if (!existsSync(dir)) throw new ApiError('not_found', `找不到工程目录：${dir}`);
        const trash = join(root, '.trash');
        mkdirSync(trash, { recursive: true });
        const target = join(trash, `${Date.now()}-${basename(dir)}`);
        renameSync(dir, target);
        if (this.store.activePath && resolve(this.store.activePath).startsWith(dirReal + sep())) this.store.forgetActive();
        return ok({ deleted: displayPath(target) });
      }
      case 'project.load':
        return ok(this.store.load());
      case 'project.check':
        // the panel polls this: surface edits made by another process as a new revision
        this.store.refreshIfStale();
        return ok({ revision: this.store.activeProject?.revision ?? null, path: this.store.activePath });
      case 'selection.set':
        return ok(this.selectionSet(p));
      case 'selection.clear':
        return ok(this.selectionClear(p));
      case 'selection.ping':
        return ok(this.selectionPing(p));
      case 'proposal.poll':
        return ok(this.proposalPoll(p));
      case 'proposal.accept':
        return ok(this.proposalAccept(p));
      case 'proposal.dismiss':
        return ok(this.proposalDismiss(p));
      case 'proposal.clearDraft':
        return ok(this.proposalClearDraft(p));
      case 'env.probe': {
        // round 05: read-only check of the local machine + Tela Studio; never installs or starts anything
        const studio = this.configValue.studio;
        const report = await probeStudioEnv({
          baseUrl: studio.baseUrl,
          installDir: studio.installDir || undefined,
          modelDir: studio.modelDir || undefined,
        });
        return ok({ report });
      }
      case 'env.studio.save': {
        // round 06 连接现有 Studio: validate and save the user's chosen address + install folder
        const baseUrl = normalizeBaseUrl(str(p.baseUrl));
        if (!parseLoopbackUrl(baseUrl)) {
          throw new ApiError('params', 'Studio 地址必须是本机回环地址，例如 http://127.0.0.1:17860（不会连接外网）');
        }
        const rawDir = str(p.installDir).trim();
        let installDir = '';
        if (rawDir) {
          installDir = isAbsolute(rawDir) ? resolve(rawDir) : resolve(this.paths.workspace, rawDir);
          if (!looksLikeStudioInstall(installDir)) {
            throw new ApiError('params', `这个目录里没有找到 Tela Studio（应包含 studio/app.py 等文件）：${installDir}`);
          }
        }
        this.configValue = { ...this.configValue, studio: { ...this.configValue.studio, baseUrl, installDir } };
        saveConfig(this.paths, this.configValue);
        return ok({ studio: this.configValue.studio });
      }
      case 'env.install.plan': {
        // round 06 安装前核对: read-only preview; nothing is created, downloaded or changed
        const plan = planStudioInstall({
          dataDir: this.paths.dataDir,
          workspace: this.paths.workspace,
          studio: this.configValue.studio,
          targetDir: str(p.targetDir).trim() || undefined,
          source: this.deps.studioSource,
          now: this.deps.studioNow?.(),
          statfsImpl: this.deps.studioStatfs,
        });
        return ok({ plan });
      }
      case 'env.install': {
        // round 06 引导安装: explicit confirmation, verified archive, isolated target, transactional rollback
        if (p.confirm !== true) throw new ApiError('params', '安装前需要单独确认（confirm: true）');
        const targetDir = str(p.targetDir).trim();
        if (!targetDir) throw new ApiError('params', '缺少安装目标目录（targetDir）');
        const plan = planStudioInstall({
          dataDir: this.paths.dataDir,
          workspace: this.paths.workspace,
          studio: this.configValue.studio,
          targetDir,
          source: this.deps.studioSource,
          now: this.deps.studioNow?.(),
          statfsImpl: this.deps.studioStatfs,
        });
        if (str(p.planId) !== plan.planId) {
          throw new ApiError('stale', '目标目录或安装计划已经变化，请重新核对安装计划后再确认');
        }
        if (!plan.installable) throw new ApiError('blocked', plan.blockReason ?? '当前目标目录不能安装');
        let result;
        try {
          result = await executeStudioInstall({
            plan,
            dataDir: this.paths.dataDir,
            workspace: this.paths.workspace,
            source: this.deps.studioSource ?? plan.source,
            fetchImpl: this.deps.studioFetch,
          });
        } catch (error) {
          throw new ApiError('install', errorMessage(error));
        }
        if (this.configValue.studio.installDir !== result.installDir) {
          this.configValue = { ...this.configValue, studio: { ...this.configValue.studio, installDir: result.installDir } };
          try {
            saveConfig(this.paths, this.configValue);
          } catch (error) {
            throw new ApiError('io', `主程序已装到 ${result.installDir}，但保存连接设置失败：${errorMessage(error)}`);
          }
        }
        return ok({ ...result, studio: this.configValue.studio });
      }
      case 'env.update.plan': {
        // 下载 / 更新 Tela Studio: read-only preview of current install → pinned upstream version
        const plan = planStudioUpdate({
          dataDir: this.paths.dataDir,
          workspace: this.paths.workspace,
          studio: this.configValue.studio,
          targetDir: str(p.targetDir).trim() || undefined,
          source: this.deps.studioSource,
          now: this.deps.studioNow?.(),
          statfsImpl: this.deps.studioStatfs,
        });
        return ok({ plan });
      }
      case 'env.update': {
        // explicit confirmation + matching planId; overlays only archive files, backs up and rolls back
        if (p.confirm !== true) throw new ApiError('params', '更新前需要单独确认（confirm: true）');
        const targetDir = str(p.targetDir).trim();
        if (!targetDir) throw new ApiError('params', '缺少更新目标目录（targetDir）');
        const plan = planStudioUpdate({
          dataDir: this.paths.dataDir,
          workspace: this.paths.workspace,
          studio: this.configValue.studio,
          targetDir,
          source: this.deps.studioSource,
          now: this.deps.studioNow?.(),
          statfsImpl: this.deps.studioStatfs,
        });
        if (str(p.planId) !== plan.planId) {
          throw new ApiError('stale', '目标目录、版本或更新计划已经变化，请重新核对更新计划后再确认');
        }
        if (!plan.updatable) throw new ApiError('blocked', plan.blockReason ?? '当前目录不能更新');
        let result;
        try {
          result = await executeStudioUpdate({
            plan,
            dataDir: this.paths.dataDir,
            workspace: this.paths.workspace,
            source: this.deps.studioSource ?? plan.source,
            fetchImpl: this.deps.studioFetch,
          });
        } catch (error) {
          throw new ApiError('update', errorMessage(error));
        }
        if (this.configValue.studio.installDir !== result.installDir) {
          this.configValue = { ...this.configValue, studio: { ...this.configValue.studio, installDir: result.installDir } };
          try {
            saveConfig(this.paths, this.configValue);
          } catch (error) {
            throw new ApiError('io', `主程序已更新到 ${result.installDir}，但保存连接设置失败：${errorMessage(error)}`);
          }
        }
        return ok({ ...result, studio: this.configValue.studio });
      }
      case 'env.download.preview': {
        // round 08 确认变化再下载: read-only change list (writes / new files / reused / deps); no POST
        const preview = await this.buildDownloadPreview(p);
        return ok({ preview });
      }
      case 'env.download.start': {
        // round 08: only after explicit confirm + matching planId; hands the missing ids to Studio
        if (p.confirm !== true) throw new ApiError('params', '下载前需要单独确认（confirm: true）');
        const preview = await this.buildDownloadPreview(p);
        if (str(p.planId) !== preview.planId) {
          throw new ApiError('stale', '模型文件或下载源在核对后有变化，请重新核对后再确认');
        }
        if (preview.blockedReason) throw new ApiError('blocked', preview.blockedReason);
        if (preview.allInstalled) {
          return ok({ started: false, allInstalled: true, preview, job: this.downloadJob });
        }
        if (this.downloadJob && this.downloadJob.status === 'running') {
          const rec = await reconcileDownloadJob(this.downloadJob, { fetchImpl: this.deps.studioFetch });
          this.persistDownloadJob(rec.job);
          if (rec.job.status === 'running' && rec.studio.reachable) {
            throw new ApiError('busy', '已有一个模型下载任务在进行中；等它结束或在 Tela Studio 里查看后再试');
          }
        }
        const studio = this.configValue.studio;
        // Studio runs one system task at a time; never submit (and never let Studio write the source
        // preference) while something else is running there.
        const taskNow = await fetchStudioTask(studio.baseUrl, { fetchImpl: this.deps.studioFetch });
        if (taskNow.ok && taskNow.task.running) {
          throw new ApiError('busy', `Tela Studio 正在执行任务（${taskNow.task.title || taskNow.task.taskType || '忙碌'}），等它结束后再试`);
        }
        const started = await startStudioModelDownload(
          studio.baseUrl,
          { modelIds: preview.modelIds, source: preview.source },
          { fetchImpl: this.deps.studioFetch },
        );
        if (!started.ok) throw new ApiError('download', started.error);
        const nowIso = new Date().toISOString();
        const job: DownloadJob = {
          id: newDownloadJobId(),
          baseUrl: studio.baseUrl,
          modelsDir: preview.modelsDir,
          source: preview.source,
          existingSource: preview.existingSource,
          sourceChanged: preview.sourceChanged,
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
        };
        this.persistDownloadJob(job);
        return ok({ started: true, allInstalled: false, preview, job });
      }
      case 'env.download.status': {
        // round 08: progress survives leaving the page / restarting StoryDesk; reconciled with Studio
        const job = this.downloadJob;
        if (!job) return ok({ job: null, studio: { reachable: true } });
        const rec = await reconcileDownloadJob(job, { fetchImpl: this.deps.studioFetch });
        if (JSON.stringify(rec.job) !== JSON.stringify(job)) this.persistDownloadJob(rec.job);
        return ok({ job: rec.job, studio: rec.studio });
      }
      case 'previz.tasks.list': {
        this.store.refreshIfStale();
        const project = this.requireActive();
        return ok({ tasks: this.previzTasks.list(project.id) });
      }
      case 'previz.task.create': {
        return ok(this.previzTaskCreate(p));
      }
      case 'previz.task.cancel': {
        const id = str(p.id);
        if (!id) throw new ApiError('params', '缺少任务 id');
        const task = this.previzTasks.cancel(id);
        const project = this.store.activeProject;
        return ok({ task, tasks: project ? this.previzTasks.list(project.id) : [] });
      }
      case 'previz.import': {
        const result = this.importPrevizManifest(str(p.manifestPath));
        return ok({ ...result, project: this.store.activeProject, path: this.store.activePath });
      }
      case 'project.commit': {
        const ops = Array.isArray(p.ops) ? p.ops : null;
        if (!ops) throw new ApiError('params', '缺少操作列表（ops 必须是数组）');
        return ok(this.store.commit(ops, { remap: p.remap === true }));
      }
      case 'project.replace': {
        if (!p.project || typeof p.project !== 'object') throw new ApiError('params', '缺少完整的工程对象（project）');
        const expected = p.expectedRevision === undefined ? undefined : Number(p.expectedRevision);
        return ok(this.store.replace(p.project, Number.isFinite(expected) ? expected : undefined));
      }
      case 'project.importFile': {
        const path = this.requirePath(p.path, '工程路径（path）');
        return ok(this.store.importFile(path));
      }
      case 'projects.close': {
        this.store.forgetActive();
        return ok({});
      }
      case 'assets.importPaths': {
        const paths = Array.isArray(p.paths) ? p.paths.map((x) => str(x)).filter(Boolean) : [];
        if (!paths.length) throw new ApiError('params', '缺少文件路径（paths）');
        const result = this.importAssetPaths(paths);
        return ok({ ...result, project: this.store.activeProject, path: this.store.activePath });
      }
      case 'assets.upload.begin': {
        const name = str(p.name);
        if (!name) throw new ApiError('params', '缺少文件名（name）');
        try {
          return ok({ uploadId: this.uploads.begin(this.requireProjectDir(), name, Number(p.size) || 0) });
        } catch (error) {
          throw new ApiError('params', errorMessage(error));
        }
      }
      case 'assets.upload.chunk': {
        const uploadId = str(p.uploadId);
        const dataBase64 = str(p.dataBase64);
        if (!uploadId || !dataBase64) throw new ApiError('params', '缺少 uploadId 或 dataBase64');
        try {
          return ok({ received: this.uploads.chunk(uploadId, Number(p.offset) || 0, dataBase64) });
        } catch (error) {
          throw new ApiError('params', errorMessage(error));
        }
      }
      case 'assets.upload.finish': {
        const uploadId = str(p.uploadId);
        if (!uploadId) throw new ApiError('params', '缺少 uploadId');
        try {
          const { asset } = this.uploads.finish(uploadId);
          const saved = this.store.addAsset(asset);
          return ok({ asset, project: saved.project, path: saved.path });
        } catch (error) {
          throw new ApiError('params', errorMessage(error));
        }
      }
      case 'assets.read': {
        const id = str(p.id);
        const asset = this.requireActive().assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        try {
          const result = readAssetBase64(this.requireProjectDir(), asset);
          return 'tooLarge' in result ? ok({ asset, tooLarge: true as const }) : ok({ asset, dataBase64: result.dataBase64 });
        } catch (error) {
          throw new ApiError('io', errorMessage(error));
        }
      }
      case 'assets.read.meta': {
        const id = str(p.id);
        const asset = this.requireActive().assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        try {
          return ok({ asset, ...assetReadMeta(this.requireProjectDir(), asset) });
        } catch (error) {
          throw new ApiError('io', errorMessage(error));
        }
      }
      case 'assets.read.chunk': {
        const id = str(p.id);
        const asset = this.requireActive().assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        try {
          return ok(readAssetChunk(this.requireProjectDir(), asset, Number(p.offset) || 0));
        } catch (error) {
          throw new ApiError('io', errorMessage(error));
        }
      }
      case 'assets.remove': {
        const id = str(p.id);
        const asset = this.requireActive().assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        trashAssetFile(this.requireProjectDir(), asset);
        const saved = this.store.commit([{ op: 'remove_asset', id }]);
        return ok({ project: saved.project, path: saved.path, changes: saved.changes });
      }
      case 'custom.get':
        return ok({ custom: this.customValue });
      case 'custom.save': {
        if (!p.custom || typeof p.custom !== 'object') throw new ApiError('params', '缺少 custom 对象');
        try {
          this.customValue = saveCustom(this.paths, p.custom);
          return ok({ custom: this.customValue });
        } catch (error) {
          throw new ApiError('params', `自定义数据无效：${errorMessage(error)}`);
        }
      }
      case 'config.save': {
        this.configValue = applyConfigPatch(this.configValue, p.patch);
        const patch = objOf(p.patch);
        if ('projectsRoot' in patch) mkdirSync(this.projectsRoot(), { recursive: true });
        saveConfig(this.paths, this.configValue);
        return ok({ config: this.publicConfig() });
      }
      case 'ai.test':
        return this.aiTest(str(p.providerId));
      case 'ai.run':
        return this.aiRun(p);
      case 'lint.run': {
        const project = this.requireActive();
        return ok({ issues: runLint(project, { blockTypes: this.customValue.blockTypes, episodeId: str(p.episodeId) || undefined }) });
      }
      case 'overview.get':
        return ok({ overview: this.overview() });
      case 'export.run':
        return this.exportRun(p);
      case 'snapshot.create':
        return ok({ snapshot: this.store.createSnapshot(str(p.note) || undefined) });
      case 'snapshot.list':
        return ok({ snapshots: this.store.listSnapshots() });
      case 'snapshot.restore': {
        const id = str(p.id);
        if (!id) throw new ApiError('params', '缺少快照 id');
        return ok(this.store.restoreSnapshot(id));
      }
      case 'sample.load':
        return ok(this.sampleLoad(str(p.name) || 'storydesk-sample'));
      case 'fountain.import': {
        const project = this.requireActive();
        const episodeId = str(p.episodeId);
        const episode = project.episodes.find((e) => e.id === episodeId);
        if (!episode) throw new ApiError('params', `找不到集 ${episodeId || '(空)'}`);
        const text = str(p.text);
        if (!text.trim()) throw new ApiError('params', '缺少 Fountain 文本（text）');
        const scenes = parseFountain(text);
        const afterSceneId = p.afterSceneId === undefined ? undefined : p.afterSceneId === null ? null : str(p.afterSceneId) || null;
        const ops = fountainOps(episodeId, scenes, afterSceneId);
        if (p.apply === true) {
          const saved = this.store.commit(ops, { remap: true });
          return ok({ ops, project: saved.project, path: saved.path, changes: saved.changes });
        }
        return ok({ ops });
      }
      case 'web.url':
        return ok({ url: this.webUrlValue });
      case 'skills.list':
        return ok({ skills: SKILLS });
      default:
        throw new ApiError('params', `未知方法：${method}`);
    }
  }

  // -------------------------------------------------------------------------
  // 选中的镜头: in-memory session context, never written to project.json
  // -------------------------------------------------------------------------

  private projectKey(path: string): string {
    return createHash('sha1').update(resolve(path).toLowerCase()).digest('hex').slice(0, 12);
  }

  private selectionSet(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    if (!viewId) throw new ApiError('params', '缺少视图标识（viewId）');
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    const episodeId = str(p.episodeId);
    const sceneId = str(p.sceneId);
    const shotId = str(p.shotId);
    if (!episodeId || !sceneId || !shotId) throw new ApiError('params', 'selection.set 需要 episodeId、sceneId、shotId');
    const target = resolveSelectionTarget(project, episodeId, sceneId, shotId);
    if (!target) {
      const episode = project.episodes.find((e) => e.id === episodeId);
      if (!episode) throw new ApiError('not_found', `找不到集 ${episodeId}`);
      if (!project.scenes[sceneId] || !episode.scenes.includes(sceneId)) throw new ApiError('not_found', `找不到这一集里的场 ${sceneId}`);
      if (!project.shots[shotId]) throw new ApiError('not_found', `找不到镜头 ${shotId}`);
      throw new ApiError('params', '该镜头不属于这一场，无法选中');
    }
    const seqRaw = Number(p.seq);
    const seq = Number.isFinite(seqRaw) ? Math.floor(seqRaw) : 0;
    const prev = this.selections.get(viewId);
    if (prev && prev.projectId === project.id && prev.seq > seq) {
      return {
        selected: { viewId, projectKey: prev.projectKey, episodeId: prev.episodeId, sceneId: prev.sceneId, shotId: prev.shotId },
        seq: prev.seq,
        stale: true,
      };
    }
    const now = Date.now();
    const record: PanelSelectionRecord = {
      viewId,
      viewKind: str(p.kind) || 'panel',
      projectPath: activePath,
      projectKey: this.projectKey(activePath),
      projectId: project.id,
      episodeId,
      sceneId,
      shotId,
      seq,
      selectedAt: new Date(now).toISOString(),
      selectedRevision: project.revision,
      lastSeenAt: now,
    };
    this.selections.set(viewId, record);
    return {
      selected: { viewId, projectKey: record.projectKey, episodeId, sceneId, shotId, displayNo: target.no },
      seq,
      revision: project.revision,
    };
  }

  private selectionClear(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    if (!viewId) throw new ApiError('params', '缺少视图标识（viewId）');
    const prev = this.selections.get(viewId);
    if (!prev) return { cleared: false };
    const seqRaw = Number(p.seq);
    if (Number.isFinite(seqRaw) && Math.floor(seqRaw) < prev.seq) return { cleared: false, stale: true };
    this.selections.delete(viewId);
    return { cleared: true };
  }

  private selectionPing(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    if (!viewId) throw new ApiError('params', '缺少视图标识（viewId）');
    const rec = this.selections.get(viewId);
    if (rec) rec.lastSeenAt = Date.now();
    return { alive: !!rec };
  }

  /**
   * Read-only view of the selected shot for the conversation (get_selected_shot tool): the active
   * project's one picked shot with identity, revision, fields, first/last frame summary and the
   * selected-version summary. Drops picks whose project switched, target disappeared or view went
   * silent; two views picking different shots asks the user to disambiguate instead of guessing.
   */
  selectionSnapshot(opts: { now?: number; viewId?: string } = {}): SelectionSnapshot {
    const now = opts.now ?? Date.now();
    this.store.refreshIfStale();
    const project = this.store.activeProject;
    const activePath = this.store.activePath;
    if (!project || !activePath) {
      return { ok: true, selected: false, reason: 'no-project', message: '当前还没有打开工程；请用户先在剧本分镜台打开工程，并在分镜卡里点选一镜。' };
    }
    const projectKey = this.projectKey(activePath);
    let sawMissing = false;
    let sawStale = false;
    for (const [viewId, rec] of [...this.selections]) {
      if (rec.projectPath !== activePath || rec.projectId !== project.id || rec.projectKey !== projectKey) {
        this.selections.delete(viewId);
        continue;
      }
      if (now - rec.lastSeenAt > SELECTION_TTL_MS) {
        this.selections.delete(viewId);
        sawStale = true;
        continue;
      }
      if (!resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)) {
        this.selections.delete(viewId);
        sawMissing = true;
      }
    }
    const projectInfo = { id: project.id, key: projectKey, title: project.title, revision: project.revision };
    const all = [...this.selections.values()];
    const records = opts.viewId ? all.filter((r) => r.viewId === opts.viewId) : all;
    if (!records.length) {
      const reason = sawMissing ? 'target-missing' : sawStale ? 'stale' : 'no-selection';
      const message =
        reason === 'target-missing'
          ? '之前选中的镜头已经不存在（可能被删除或移出这一场），选择已清空。请用户先在分镜卡里重新点选一镜，再问我。'
          : reason === 'stale'
            ? '之前选中的镜头对应的面板已断联或长时间没有回应，选择已失效。请用户重新点选一镜。'
            : '当前没有选中任何镜头。请用户先在分镜卡里点选一镜（画布上会出现选中环和「当前镜头」面板），再问我；不要从剧本或最近改动里猜。';
      return { ok: true, selected: false, reason, message, project: projectInfo, revision: project.revision };
    }
    const latestByShot = new Map<string, PanelSelectionRecord>();
    for (const rec of records) {
      const key = `${rec.episodeId}|${rec.sceneId}|${rec.shotId}`;
      const prev = latestByShot.get(key);
      if (!prev || rec.selectedAt > prev.selectedAt || (rec.selectedAt === prev.selectedAt && rec.seq > prev.seq)) latestByShot.set(key, rec);
    }
    if (latestByShot.size > 1) {
      const candidates = [...latestByShot.values()].map((rec) => {
        const t = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)!;
        return {
          viewId: rec.viewId,
          viewKind: rec.viewKind,
          episodeId: rec.episodeId,
          sceneId: rec.sceneId,
          shotId: rec.shotId,
          displayNo: t.no,
          sceneTitle: t.scene.title,
          selectedAt: rec.selectedAt,
        };
      });
      return {
        ok: true,
        selected: false,
        ambiguous: true,
        reason: 'ambiguous',
        message: `有多个视图分别选中了不同的镜头：${candidates.map((c) => `${c.displayNo}（${c.sceneTitle || '未命名场'}，视图 ${c.viewId}）`).join('、')}。请用户明确要用哪一个（在画布上只保留目标镜头的选中，或直接说出镜号），不要自己猜。`,
        project: projectInfo,
        revision: project.revision,
        candidates,
      };
    }
    const rec = [...latestByShot.values()][0];
    const target = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)!;
    const { episode, scene, shot, sceneNo, shotNo } = target;
    const displayNo = `${sceneNo}-${shotNo}`;
    const firstFrame = this.assetSummary(project, shot.firstFrame);
    const lastFrame = this.assetSummary(project, shot.lastFrame);
    const statusLabel = SHOT_STATUS_LABEL[shot.status] ?? shot.status;
    const refs = shot.refs.map((id): { id: string; kind: 'character' | 'location' | 'asset' | 'unknown'; name: string } => {
      const character = project.characters[id];
      if (character) return { id, kind: 'character', name: character.name };
      const location = project.locations[id];
      if (location) return { id, kind: 'location', name: location.name };
      const asset = project.assets[id];
      if (asset) return { id, kind: 'asset', name: asset.label || asset.name };
      return { id, kind: 'unknown', name: id };
    });
    const episodeIndex = project.episodes.indexOf(episode) + 1;
    const pendingRec = this.proposals.get(shot.id);
    const pendingProposal = pendingRec && this.proposalStaleReason(project, pendingRec) === null
      ? { id: pendingRec.id, summary: pendingRec.summary, createdAt: pendingRec.createdAt }
      : undefined;
    const draftRec = [...this.drafts.values()].find((d) => d.shotId === shot.id && d.projectPath === activePath);
    const acceptedDraft = draftRec && this.proposalStaleReason(project, draftRec) === null
      ? { id: draftRec.id, proposalId: draftRec.proposalId, summary: draftRec.summary, acceptedAt: draftRec.acceptedAt, viewId: draftRec.viewId }
      : undefined;
    return {
      ok: true,
      selected: true,
      message: `当前选中的是《${project.title}》第 ${episodeIndex} 集「${episode.title}」第 ${sceneNo} 场${scene.title ? `「${scene.title}」` : ''}的镜头 ${displayNo}。`,
      project: projectInfo,
      revision: project.revision,
      episode: { id: episode.id, index: episodeIndex, title: episode.title },
      scene: {
        id: scene.id,
        no: sceneNo,
        title: scene.title,
        heading: sceneHeading(project, scene),
        setting: scene.setting,
        location: locationName(project, scene),
        time: scene.time,
      },
      shot: {
        id: shot.id,
        displayNo,
        sceneId: shot.sceneId,
        duration: shot.duration,
        size: shot.size,
        angle: shot.angle,
        movement: shot.movement,
        visual: shot.visual,
        dialogue: shot.dialogue,
        sfx: shot.sfx,
        music: shot.music,
        transition: shot.transition,
        prompt: shot.prompt,
        negative: shot.negative,
        status: shot.status,
        statusLabel,
        notes: shot.notes,
        refs,
        firstFrame,
        lastFrame,
      },
      selection: {
        viewId: rec.viewId,
        viewKind: rec.viewKind,
        seq: rec.seq,
        selectedAt: rec.selectedAt,
        selectedRevision: rec.selectedRevision,
      },
      changedSinceSelected: rec.selectedRevision !== project.revision,
      selectedVersion: {
        basis: 'shot-fields',
        status: shot.status,
        statusLabel,
        firstFrame,
        lastFrame,
        takeId: null,
        availableVersions: [],
        note: '当前还没有生成候选/选版；已选内容就是这一镜的镜头字段与首/尾帧。',
      },
      ...(pendingProposal ? { pendingProposal } : {}),
      ...(acceptedDraft ? { acceptedDraft } : {}),
    };
  }

  private assetSummary(project: Project, id: string | undefined): SelectedShotAssetSummary | null {
    if (!id) return null;
    const asset = project.assets[id];
    if (!asset) return { id, missing: true, available: false };
    const dir = this.store.projectDir();
    return {
      id: asset.id,
      available: !!dir && existsSync(join(dir, asset.file)),
      label: asset.label || asset.name,
      name: asset.name,
      kind: asset.kind,
      width: asset.width ?? null,
      height: asset.height ?? null,
      duration: asset.duration ?? null,
      bytes: asset.bytes,
    };
  }

  // -------------------------------------------------------------------------
  // 镜头修改提案: propose → panel polls → user accepts (仅本次 / 写回分镜) or dismisses
  // -------------------------------------------------------------------------

  /**
   * Create (or replace) the pending in-memory proposal for one shot. Never writes project.json,
   * never starts generation. The target defaults to the currently selected shot; baseRevision
   * protects against a proposal built from a stale read (AI thinking while the user edits).
   */
  proposeShotChange(input: { shotId?: string; viewId?: string; changes?: unknown; summary?: string; baseRevision?: number }): Record<string, unknown> {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    let shotId = str(input.shotId).trim();
    let viewId = str(input.viewId).trim();
    if (!shotId) {
      const snap = this.selectionSnapshot(viewId ? { viewId } : {});
      if (snap.ambiguous) throw new ApiError('ambiguous', `${snap.message} 请让用户明确要哪一镜，或传 viewId 后再调用。`);
      if (!snap.selected || !snap.shot || !snap.episode || !snap.scene) {
        throw new ApiError('no-selection', `当前没有选中镜头，无法默认对「这一镜」提案。${snap.message}`);
      }
      shotId = snap.shot.id;
      viewId = snap.selection?.viewId ?? viewId;
    }
    const shot = project.shots[shotId];
    if (!shot) throw new ApiError('not_found', `找不到镜头 ${shotId}（请先调用 get_selected_shot 或 get_overview 取最新的 shotId）`);
    const scene = project.scenes[shot.sceneId];
    if (!scene) throw new ApiError('not_found', `镜头 ${shotId} 没有所属场景`);
    const episode = project.episodes.find((e) => e.scenes.includes(shot.sceneId));
    if (!episode) throw new ApiError('not_found', `镜头 ${shotId} 不在任何一集里`);
    const target = resolveSelectionTarget(project, episode.id, scene.id, shotId);
    if (!target) throw new ApiError('not_found', `镜头 ${shotId} 不在当前工程的结构里`);
    if (input.baseRevision !== undefined && input.baseRevision !== null) {
      const baseNum = Number(input.baseRevision);
      if (!Number.isFinite(baseNum)) throw new ApiError('params', 'baseRevision 必须是数字（工程版本号）');
      if (Math.floor(baseNum) !== project.revision) {
        throw new ApiError(
          'stale',
          `提案基于第 ${Math.floor(baseNum)} 版，但《${project.title}》现在是第 ${project.revision} 版——你读取这一镜之后工程或这一镜已被改动。请重新调用 get_selected_shot 读取最新内容，再按新值重新提案；不要沿用旧值。`,
        );
      }
    }
    const changes = this.buildProposalChanges(project, shot, input.changes);
    const summary =
      str(input.summary).trim() ||
      `镜头 ${target.no}：${changes.map((c) => `${c.label} ${clipProposalText(c.oldText, 24)} → ${clipProposalText(c.newText, 40)}`).join('；')}`;
    const now = Date.now();
    const record: ShotProposalRecord = {
      id: `prop_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      projectPath: activePath,
      projectKey: this.projectKey(activePath),
      projectId: project.id,
      episodeId: episode.id,
      sceneId: scene.id,
      shotId,
      displayNo: target.no,
      baseRevision: project.revision,
      summary: summary.slice(0, 400),
      changes,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + PROPOSAL_TTL_MS,
    };
    // one pending proposal per shot: the newest replaces the previous one
    this.proposals.set(shotId, record);
    const view = this.proposalView(project, record);
    return {
      ok: true,
      proposal: view,
      defaultScope: 'once',
      projectUnchanged: true,
      revision: project.revision,
      tasksStarted: 0,
      generationStarted: false,
      ...(viewId ? { viewId } : {}),
    };
  }

  private buildProposalChanges(project: Project, shot: Shot, raw: unknown): ProposalChange[] {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError('params', 'changes 必须是对象：{ 字段名: 新值 }');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (!entries.length) throw new ApiError('params', 'changes 不能为空：请写出要修改的字段和新值');
    const byField = new Map<string, ProposalValue>();
    for (const [key, value] of entries) {
      const field = key.trim();
      if (!isProposalField(field)) {
        throw new ApiError('params', `提案不支持修改字段「${field}」。允许的字段：${PROPOSAL_FIELDS.join('、')}（不能改 id、sceneId、status 等）`);
      }
      byField.set(field, this.validateProposalValue(project, field, value));
    }
    const changes: ProposalChange[] = [];
    for (const field of PROPOSAL_FIELDS) {
      if (!byField.has(field)) continue;
      const newValue = byField.get(field)!;
      const oldValue = proposalValueOf(shot, field);
      if (proposalValueEquals(oldValue, newValue)) continue;
      changes.push({
        field,
        label: PROPOSAL_FIELD_LABEL[field],
        oldValue,
        newValue,
        oldText: formatProposalValue(project, field, oldValue),
        newText: formatProposalValue(project, field, newValue),
      });
    }
    if (!changes.length) throw new ApiError('params', '提案没有任何实际改动（新值和这一镜当前值一样）。请只提交要改的字段和新值。');
    return changes;
  }

  private validateProposalValue(project: Project, field: ProposalField, value: unknown): ProposalValue {
    if (field === 'duration') {
      const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
      if (!Number.isFinite(num)) throw new ApiError('params', 'duration 必须是数字秒数（例如 4 或 3.5）');
      return Math.round(Math.min(MAX_SHOT_SECONDS, Math.max(MIN_SHOT_SECONDS, num)) * 10) / 10;
    }
    if (PROPOSAL_TEXT_FIELDS.has(field)) {
      if (typeof value !== 'string') throw new ApiError('params', `${field}（${PROPOSAL_FIELD_LABEL[field]}）必须是文字`);
      if (value.length > 20_000) throw new ApiError('params', `${field}（${PROPOSAL_FIELD_LABEL[field]}）太长了（上限 20000 字）`);
      return value;
    }
    if (field === 'firstFrame' || field === 'lastFrame') {
      if (typeof value !== 'string') throw new ApiError('params', `${field} 必须是图片素材 id 或空字符串`);
      const id = value.trim();
      if (!id) return '';
      const asset = project.assets[id];
      if (!asset) throw new ApiError('params', `${field} 引用的素材 ${id} 不存在；请先用 import_assets 导入，或从 get_overview 取已有素材 id；清空请传空字符串`);
      if (asset.kind !== 'image') throw new ApiError('params', `${field} 只能选图片素材（${id} 是 ${asset.kind}）；首帧/尾帧需要图片`);
      return id;
    }
    if (field === 'refs') {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new ApiError('params', 'refs 必须是 id 字符串数组（人物 / 地点 / 素材）');
      const ids = [...new Set(value.map((v) => v.trim()).filter(Boolean))];
      if (ids.length > 50) throw new ApiError('params', 'refs 最多 50 个');
      for (const id of ids) {
        if (!project.characters[id] && !project.locations[id] && !project.assets[id]) {
          throw new ApiError('params', `refs 里的 ${id} 不存在；只能引用已有的人物 / 地点 / 素材 id`);
        }
      }
      return ids;
    }
    throw new ApiError('params', `不支持的提案字段：${field}`);
  }

  /** null = still applicable; otherwise why it no longer applies (expired / target missing / field edited). */
  private proposalStaleReason(
    project: Project,
    rec: { expiresAt: number; episodeId: string; sceneId: string; shotId: string; changes: ProposalChange[] },
    now = Date.now(),
  ): 'expired' | 'target-missing' | 'changed' | null {
    if (now > rec.expiresAt) return 'expired';
    const target = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId);
    if (!target) return 'target-missing';
    for (const c of rec.changes) {
      if (!proposalValueEquals(proposalValueOf(target.shot, c.field), c.oldValue)) return 'changed';
    }
    return null;
  }

  private proposalView(project: Project, rec: ShotProposalRecord): ProposalView {
    const target = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)!;
    const preview = proposalPreview(project, target.shot, rec.changes, this.customValue);
    return {
      id: rec.id,
      shotId: rec.shotId,
      episodeId: rec.episodeId,
      sceneId: rec.sceneId,
      displayNo: rec.displayNo,
      baseRevision: rec.baseRevision,
      summary: rec.summary,
      createdAt: rec.createdAt,
      changes: rec.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: this.assetSummary(project, preview.firstFrameId ?? undefined),
      changedSinceProposed: rec.baseRevision !== project.revision,
    };
  }

  private proposalDraftView(project: Project, draft: ShotDraftRecord): ProposalDraftView {
    const target = resolveSelectionTarget(project, draft.episodeId, draft.sceneId, draft.shotId)!;
    const preview = proposalPreview(project, target.shot, draft.changes, this.customValue);
    return {
      id: draft.id,
      proposalId: draft.proposalId,
      shotId: draft.shotId,
      episodeId: draft.episodeId,
      sceneId: draft.sceneId,
      displayNo: draft.displayNo,
      acceptedAt: draft.acceptedAt,
      summary: draft.summary,
      changes: draft.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: this.assetSummary(project, preview.firstFrameId ?? undefined),
      scope: 'once',
      changedSinceAccepted: draft.baseRevision !== project.revision,
    };
  }

  /**
   * Panel poll: returns the pending proposal and/or "仅本次" draft for the selected shot, freshly
   * validated against the project. Expired, retargeted or field-edited proposals are dropped and
   * reported through `invalidated` so the panel can tell the user why the card vanished.
   */
  private proposalPoll(p: Record<string, unknown>): Record<string, unknown> {
    return this.proposalPollAt(p, Date.now());
  }

  private proposalPollAt(p: Record<string, unknown>, now: number): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    const shotId = str(p.shotId).trim();
    if (!viewId || !shotId) throw new ApiError('params', 'proposal.poll 需要 viewId 和 shotId');
    this.store.refreshIfStale();
    const project = this.store.activeProject;
    const activePath = this.store.activePath;
    if (!project || !activePath) return { proposal: null, draft: null };
    const projectKey = this.projectKey(activePath);
    let invalidated: 'stale' | 'expired' | 'target-missing' | 'project-changed' | undefined;
    let draftView: ProposalDraftView | null = null;
    const draftKey = `${viewId}::${shotId}`;
    const draft = this.drafts.get(draftKey);
    if (draft) {
      const wrongProject = draft.projectPath !== activePath || draft.projectId !== project.id || draft.projectKey !== projectKey;
      const reason = wrongProject ? 'project-changed' : this.proposalStaleReason(project, draft, now);
      if (reason) {
        this.drafts.delete(draftKey);
        invalidated = reason === 'changed' ? 'stale' : reason;
      } else {
        draftView = this.proposalDraftView(project, draft);
      }
    }
    let proposalView: ProposalView | null = null;
    const rec = this.proposals.get(shotId);
    if (rec) {
      const wrongProject = rec.projectPath !== activePath || rec.projectId !== project.id || rec.projectKey !== projectKey;
      const reason = wrongProject ? 'project-changed' : this.proposalStaleReason(project, rec, now);
      if (reason) {
        this.proposals.delete(shotId);
        invalidated = reason === 'changed' ? 'stale' : reason;
      } else {
        proposalView = this.proposalView(project, rec);
      }
    }
    return { proposal: proposalView, draft: draftView, ...(invalidated ? { invalidated } : {}) };
  }

  /**
   * Panel confirms a proposal: scope 'once' keeps a session-only draft (project untouched);
   * scope 'write' applies the changes to the shot via the normal op pipeline (undoable, revision
   * bumped). Either way a stale proposal (field edited / target gone / shot switched / project
   * switched / expired) is refused; no generation or GPU work is ever started here.
   */
  private proposalAccept(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    const proposalId = str(p.proposalId).trim();
    const scope = str(p.scope) || 'once';
    const shotId = str(p.shotId).trim();
    if (!viewId) throw new ApiError('params', 'proposal.accept 需要 viewId');
    if (!proposalId) throw new ApiError('params', 'proposal.accept 需要 proposalId');
    if (scope !== 'once' && scope !== 'write') throw new ApiError('params', "scope 只能是 'once'（仅本次）或 'write'（写回分镜）");
    if (!shotId) throw new ApiError('params', 'proposal.accept 需要当前选中的 shotId（防止旧提案套到别的镜头）');
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    const projectKey = this.projectKey(activePath);
    let rec: ShotProposalRecord | undefined;
    let recKey = '';
    for (const [key, item] of this.proposals) {
      if (item.id === proposalId) {
        rec = item;
        recKey = key;
        break;
      }
    }
    if (!rec) throw new ApiError('not_found', '这份提案不存在或已经处理过了（忽略 / 已接受 / 已过期）。请让对话重新读取这一镜后再提案。');
    if (rec.projectPath !== activePath || rec.projectId !== project.id || rec.projectKey !== projectKey) {
      this.proposals.delete(recKey);
      throw new ApiError('stale', '工程已经切换，这份提案已失效，没有做任何改动。');
    }
    if (rec.shotId !== shotId) {
      throw new ApiError('stale', `这份提案属于镜头 ${rec.displayNo}（${rec.shotId}），不是当前选中的镜头 ${shotId}；旧提案不会套到新目标。请让对话重新读取当前选中的镜头后再提案。`);
    }
    const reason = this.proposalStaleReason(project, rec);
    if (reason) {
      this.proposals.delete(recKey);
      throw new ApiError(
        'stale',
        reason === 'target-missing'
          ? '提案对应的镜头已不存在（可能被删除或移出这一场），提案已失效，没有做任何改动。'
          : reason === 'expired'
            ? '提案已过期，没有做任何改动。请让对话重新读取这一镜后再提案。'
            : '这一镜的字段在你核对后已经改动，旧提案不能套用，没有做任何改动。请让对话重新读取最新内容后再提案。',
      );
    }
    if (scope === 'once') {
      const now = Date.now();
      const draft: ShotDraftRecord = {
        id: `draft_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        proposalId: rec.id,
        viewId,
        projectPath: activePath,
        projectKey,
        projectId: project.id,
        episodeId: rec.episodeId,
        sceneId: rec.sceneId,
        shotId: rec.shotId,
        displayNo: rec.displayNo,
        baseRevision: rec.baseRevision,
        summary: rec.summary,
        changes: rec.changes,
        acceptedAt: new Date(now).toISOString(),
        expiresAt: now + PROPOSAL_DRAFT_TTL_MS,
      };
      this.proposals.delete(recKey);
      this.drafts.set(`${viewId}::${rec.shotId}`, draft);
      return {
        scope: 'once',
        draft: this.proposalDraftView(project, draft),
        revision: project.revision,
        projectUnchanged: true,
        tasksStarted: 0,
        generationStarted: false,
        message: '已作为本次输入（仅本次）：原分镜没有改动，也没有启动生成。',
      };
    }
    const patch: Record<string, unknown> = {};
    for (const c of rec.changes) patch[c.field] = c.newValue;
    const saved = this.store.commit([{ op: 'update_shot', id: rec.shotId, patch }]);
    this.proposals.delete(recKey);
    for (const [key, d] of [...this.drafts]) if (d.shotId === rec.shotId) this.drafts.delete(key);
    return {
      scope: 'write',
      project: saved.project,
      path: saved.path,
      changes: saved.changes,
      warnings: saved.warnings,
      revision: saved.project.revision,
      tasksStarted: 0,
      generationStarted: false,
      message: '已写回分镜（面板里可以撤销），没有启动生成。',
    };
  }

  private proposalDismiss(p: Record<string, unknown>): Record<string, unknown> {
    const proposalId = str(p.proposalId).trim();
    if (!proposalId) throw new ApiError('params', 'proposal.dismiss 需要 proposalId');
    for (const [key, rec] of this.proposals) {
      if (rec.id === proposalId) {
        this.proposals.delete(key);
        return { dismissed: true, message: '已忽略提案，分镜没有改动。' };
      }
    }
    return { dismissed: false };
  }

  private proposalClearDraft(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    const shotId = str(p.shotId).trim();
    if (!viewId || !shotId) throw new ApiError('params', 'proposal.clearDraft 需要 viewId 和 shotId');
    return { cleared: this.drafts.delete(`${viewId}::${shotId}`) };
  }

  // -------------------------------------------------------------------------
  // 预演台: tasks handed to the ZCode agent + importing its rendered white-model outputs
  // -------------------------------------------------------------------------

  private previzTaskCreate(p: Record<string, unknown>): { task: PrevizTask | null; tasks: PrevizTask[]; skipped: string[] } {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const sceneId = str(p.sceneId);
    const scene = project.scenes[sceneId];
    if (!scene) throw new ApiError('not_found', `找不到场次 ${sceneId || '(空)'}`);
    const requested = Array.isArray(p.shotIds) ? p.shotIds.map((x) => str(x)).filter(Boolean) : [];
    if (!requested.length) throw new ApiError('params', '缺少要生成预演的镜头（shotIds）');
    for (const shotId of requested) {
      if (!scene.shots.includes(shotId) || !project.shots[shotId]) throw new ApiError('params', `镜头 ${shotId} 不属于这个场次`);
    }
    const episode = project.episodes.find((e) => e.scenes.includes(sceneId));
    const sceneNo = episode ? episode.scenes.indexOf(sceneId) + 1 : 0;
    const sceneTitle = `第 ${sceneNo} 场${scene.title ? ` · ${scene.title}` : ''}`;
    // a shot already waiting in an open task is not queued twice
    const open = this.previzTasks.list(project.id).filter((t) => t.sceneId === sceneId && (t.status === 'pending' || t.status === 'active'));
    const busy = new Set<string>();
    for (const t of open) {
      for (const shotId of t.shotIds) {
        if (t.shots[shotId]?.status === 'pending' || t.shots[shotId]?.status === 'working') busy.add(shotId);
      }
    }
    const skipped = requested.filter((id) => busy.has(id));
    const fresh = requested.filter((id) => !busy.has(id));
    if (!fresh.length) return { task: null, tasks: this.previzTasks.list(project.id), skipped };
    const task = this.previzTasks.create({
      projectId: project.id,
      ...(this.store.activePath ? { projectPath: this.store.activePath } : {}),
      ...(episode ? { episodeId: episode.id } : {}),
      sceneId,
      sceneTitle,
      shotIds: fresh,
    });
    return { task, tasks: this.previzTasks.list(project.id), skipped };
  }

  /** MCP `previz_requests`: every previz task of the active project. */
  previzRequests(): { project: Project; path: string | null; tasks: PrevizTask[] } {
    this.store.refreshIfStale();
    const project = this.requireActive();
    return { project, path: this.store.activePath, tasks: this.previzTasks.list(project.id) };
  }

  claimPrevizTask(id: string): PrevizTask {
    return this.previzTasks.claim(str(id));
  }

  updatePrevizTask(p: Record<string, unknown>): PrevizTask {
    return this.previzTasks.update({
      id: str(p.id),
      shotId: p.shotId == null ? undefined : str(p.shotId),
      status: p.status == null ? undefined : str(p.status),
      message: p.message == null ? undefined : str(p.message),
      error: p.error == null ? undefined : str(p.error),
    });
  }

  /**
   * Import a `storydesk.previz@1` manifest written by the agent (previz/<sceneId>/previz.json):
   * copy the referenced stills / clips into assets, snapshot the current shot fields and merge the
   * shots into scene.previz. Unknown shot ids are skipped with a warning; a missing file is an error
   * before anything is written. Matching pending tasks are marked done per shot.
   */
  importPrevizManifest(manifestRawPath: string): PrevizImportSummary {
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const rawPath = str(manifestRawPath).trim();
    const candidates = !rawPath ? [] : isAbsolutePath(rawPath) ? [resolve(rawPath)] : [resolve(this.paths.workspace, rawPath), resolve(dir, rawPath)];
    const manifestPath = candidates.find((c) => existsSync(c)) ?? candidates[0];
    if (!manifestPath || !existsSync(manifestPath)) throw new ApiError('params', `找不到预演清单：${rawPath || '(空)'}`);
    const manifest = readJson<Record<string, unknown>>(manifestPath);
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new ApiError('params', '预演清单不是合法的 JSON 对象');
    if (str(manifest.schema) !== PREVIZ_SCHEMA) {
      throw new ApiError('params', `预演清单 schema 必须是 ${PREVIZ_SCHEMA}（收到 ${str(manifest.schema) || '空'}）`);
    }
    if (str(manifest.projectId) && str(manifest.projectId) !== project.id) {
      throw new ApiError('params', `这份预演清单属于另一个工程（${str(manifest.projectId)}），当前工程是 ${project.id}`);
    }
    const sceneId = str(manifest.sceneId);
    const scene = project.scenes[sceneId];
    if (!scene) throw new ApiError('not_found', `预演清单里的场次 ${sceneId || '(空)'} 不在当前工程里`);
    const episode = (str(manifest.episodeId) ? project.episodes.find((e) => e.id === str(manifest.episodeId)) : undefined) ?? project.episodes.find((e) => e.scenes.includes(sceneId));
    if (str(manifest.episodeId) && !episode) throw new ApiError('not_found', `预演清单里的集 ${str(manifest.episodeId)} 不在当前工程里`);
    if (episode && !episode.scenes.includes(sceneId)) throw new ApiError('params', `场次 ${sceneId} 不属于集「${episode.title}」`);
    const sceneNo = episode ? episode.scenes.indexOf(sceneId) + 1 : 0;
    const rawShots = Array.isArray(manifest.shots) ? (manifest.shots as unknown[]) : [];
    if (!rawShots.length) throw new ApiError('params', '预演清单里没有 shots');

    const manifestDir = dirname(manifestPath);
    const skipped: { shotId: string; reason: string }[] = [];
    const warnings: string[] = [];
    const planned: { shotId: string; shot: Shot; no: string; raw: Record<string, unknown>; files: { video?: string; firstFrame?: string; lastFrame?: string } }[] = [];
    const seen = new Set<string>();
    for (const item of rawShots) {
      if (!item || typeof item !== 'object') continue;
      const raw = item as Record<string, unknown>;
      const shotId = str(raw.shotId);
      if (!shotId) {
        skipped.push({ shotId: '(空)', reason: '缺少 shotId' });
        continue;
      }
      if (!scene.shots.includes(shotId) || !project.shots[shotId]) {
        skipped.push({ shotId, reason: '这一镜不在该场次（可能已删除）' });
        continue;
      }
      if (seen.has(shotId)) {
        skipped.push({ shotId, reason: '清单里重复出现' });
        continue;
      }
      seen.add(shotId);
      const filesRaw = (raw.files && typeof raw.files === 'object' ? raw.files : {}) as Record<string, unknown>;
      const files = {
        video: str(raw.video) || str(filesRaw.video) || undefined,
        firstFrame: str(raw.firstFrame) || str(filesRaw.firstFrame) || undefined,
        lastFrame: str(raw.lastFrame) || str(filesRaw.lastFrame) || undefined,
      };
      if (!files.video && !files.firstFrame && !files.lastFrame) {
        skipped.push({ shotId, reason: '没有列出任何文件（video / firstFrame / lastFrame）' });
        continue;
      }
      const shotNo = scene.shots.indexOf(shotId) + 1;
      planned.push({ shotId, shot: project.shots[shotId], no: `${sceneNo}-${shotNo}`, raw, files });
    }

    // validate every referenced file before writing anything
    const resolved = planned.map((item) => {
      const check = (name: string | undefined, expected: 'image' | 'video'): string | undefined => {
        if (!name) return undefined;
        const abs = isAbsolutePath(name) ? resolve(name) : resolve(manifestDir, name);
        if (!existsSync(abs)) throw new ApiError('params', `预演文件缺失：镜头 ${item.no} 的 ${name}（${abs}）不存在`);
        const kind = kindOf(abs);
        if (kind !== expected) {
          throw new ApiError('params', `预演文件类型不对：镜头 ${item.no} 的 ${name} 应该是${expected === 'image' ? '图片' : '视频'}`);
        }
        return abs;
      };
      return {
        ...item,
        absolute: {
          video: check(item.files.video, 'video'),
          firstFrame: check(item.files.firstFrame, 'image'),
          lastFrame: check(item.files.lastFrame, 'image'),
        },
      };
    });

    const now = new Date().toISOString();
    const assets: Asset[] = [];
    const mergedShots: Record<string, unknown> = {};
    const summaryShots: PrevizImportSummary['shots'] = [];
    for (const item of resolved) {
      const ids: { video?: string; firstFrame?: string; lastFrame?: string } = {};
      for (const key of ['video', 'firstFrame', 'lastFrame'] as const) {
        const abs = item.absolute[key];
        if (!abs) continue;
        const stored = storeFile(dir, abs, newId('asset')).asset;
        stored.label = `预演 · ${item.no} · ${key === 'video' ? '预演视频' : key === 'firstFrame' ? '首帧' : '尾帧'}`;
        stored.tags = ['预演', '预演台', item.no];
        assets.push(stored);
        ids[key] = stored.id;
      }
      const files = { video: item.files.video, firstFrame: item.files.firstFrame, lastFrame: item.files.lastFrame };
      mergedShots[item.shotId] = {
        ...item.raw,
        shotId: item.shotId,
        snapshot: snapshotOfShot(item.shot),
        video: ids.video,
        firstFrame: ids.firstFrame,
        lastFrame: ids.lastFrame,
        files: {
          ...(files.video ? { video: files.video } : {}),
          ...(files.firstFrame ? { firstFrame: files.firstFrame } : {}),
          ...(files.lastFrame ? { lastFrame: files.lastFrame } : {}),
        },
        renderedAt: now,
      };
      summaryShots.push({ shotId: item.shotId, no: item.no, ...ids });
    }

    const existing = scene.previz;
    const toRel = (abs: string) => relative(dir, abs).split(pathSep).join('/');
    const manifestBlockout = manifest.blockout && typeof manifest.blockout === 'object' ? (manifest.blockout as Record<string, unknown>) : undefined;
    const sourceOfFile = (name: string) => {
      const abs = isAbsolutePath(name) ? name : resolve(manifestDir, name);
      return toRel(abs);
    };
    const source: PrevizSource = {
      dir: toRel(manifestDir),
      manifest: toRel(manifestPath),
      ...(manifestBlockout && str(manifestBlockout.script) ? { script: sourceOfFile(str(manifestBlockout.script)) } : {}),
      ...(manifestBlockout && str(manifestBlockout.blend) ? { blend: sourceOfFile(str(manifestBlockout.blend)) } : {}),
    };
    const rawPreviz = {
      schema: PREVIZ_SCHEMA,
      updatedAt: now,
      fps: manifest.fps ?? existing?.fps,
      resolution: manifest.resolution ?? existing?.resolution,
      keyframeResolution: manifest.keyframeResolution ?? existing?.keyframeResolution,
      blockout: manifestBlockout ?? existing?.blockout,
      source,
      notes: str(manifest.notes) || existing?.notes,
      shots: { ...(existing?.shots ?? {}), ...mergedShots },
    };
    const previz = normalizeScenePreviz(rawPreviz, now);
    if (!previz) throw new ApiError('params', '预演清单内容无效，无法写入 scene.previz');

    if (assets.length) this.store.addAssets(assets);
    const saved = this.store.commit([{ op: 'set_previz', sceneId, previz }]);
    for (const item of resolved) this.previzTasks.completeShot(project.id, sceneId, item.shotId);
    const after = this.store.activeProject ?? saved.project;
    const sceneTitle = `第 ${sceneNo} 场${scene.title ? ` · ${scene.title}` : ''}`;
    return {
      sceneId,
      sceneTitle,
      manifest: toRel(manifestPath),
      source,
      shots: summaryShots,
      skipped,
      warnings,
      assets: assets.map((a) => ({ id: a.id, kind: a.kind, label: a.label, path: join(dir, a.file) })),
      revision: after.revision,
      changes: saved.changes,
    };
  }

  // -------------------------------------------------------------------------
  // Shared helpers
  // -------------------------------------------------------------------------

  /** Relative paths are interpreted against the workspace; absolute paths pass through. */
  resolvePath(value: string): string | null {
    const path = value.trim();
    if (!path) return null;
    return isAbsolutePath(path) ? resolve(path) : resolve(this.paths.workspace, path);
  }

  requirePath(value: unknown, what: string): string {
    const path = this.resolvePath(str(value));
    if (!path) throw new ApiError('params', `缺少${what}`);
    return path;
  }

  /** Folder of a user-picked path (accepts a folder or a project.json path). */
  requireProjectFolder(value: unknown): string {
    const path = this.requirePath(value, '工程路径（path）');
    return basename(path).toLowerCase() === 'project.json' ? dirname(path) : path;
  }

  requireActive(): Project {
    const project = this.store.activeProject;
    if (!project) throw new ApiError('no-project', '请先打开一个项目');
    return project;
  }

  requireProjectDir(): string {
    const dir = this.store.projectDir();
    if (!dir) throw new ApiError('no-project', '请先打开一个项目');
    return dir;
  }

  /** bootstrap.active: lastProject counts as active while its project.json is still readable. */
  private ensureLastProjectOpen(): string | null {
    if (this.store.activePath) return this.store.activePath;
    const last = this.configValue.lastProject?.trim();
    if (!last) return null;
    try {
      return this.store.open(last).path;
    } catch {
      return null;
    }
  }

  private importAssetPaths(paths: string[]): { assets: Asset[]; errors: { path: string; message: string }[] } {
    const dir = this.requireProjectDir();
    const assets: Asset[] = [];
    const errors: { path: string; message: string }[] = [];
    for (const path of paths) {
      const abs = this.resolvePath(path);
      if (!abs || !existsSync(abs)) {
        errors.push({ path, message: '文件不存在' });
        continue;
      }
      try {
        assets.push(storeFile(dir, abs, newId('asset')).asset);
      } catch (error) {
        errors.push({ path, message: errorMessage(error) });
      }
    }
    if (assets.length) this.store.addAssets(assets);
    return { assets, errors };
  }

  private providerFor(providerId: string): ProviderCfg {
    const provider = providerById(this.configValue, providerId || undefined);
    if (!provider) throw new ApiError('config', `找不到 AI 供应商「${providerId || this.configValue.ai.activeProviderId}」——先在设置里配置`);
    const local = provider.baseUrl.includes('127.0.0.1') || provider.baseUrl.includes('localhost');
    if (!provider.apiKey && !local) throw new ApiError('config', `供应商「${provider.label}」还没有填 API Key`);
    return provider;
  }

  /** ai.test keeps the contract's literal `{ ok, message, latencyMs, model }`: success is the normal
   *  envelope; failure carries the fields on the error envelope so both readers work. */
  private async aiTest(providerId: string): Promise<unknown> {
    const provider = this.providerFor(providerId);
    const result = await testProvider(provider);
    if (result.ok) return ok({ message: result.message, latencyMs: result.latencyMs, model: result.model });
    return fail('ai', result.message, { message: result.message, latencyMs: result.latencyMs, model: result.model });
  }

  private async aiRun(p: Record<string, unknown>): Promise<unknown> {
    const skill = skillById(str(p.skill));
    if (!skill) throw new ApiError('params', `未知技能「${str(p.skill)}」——可选：${SKILLS.map((s) => s.id).join('、')}`);
    const instruction = str(p.instruction);
    if (skill.needsInstruction && !instruction.trim()) {
      throw new ApiError('params', `技能「${skill.label}」需要在输入框里给出要求（instruction）`);
    }
    const project = this.requireActive();
    const target: { episodeId?: string; sceneId?: string } = {};
    if (str(p.sceneId)) target.sceneId = str(p.sceneId);
    else if (str(p.episodeId)) target.episodeId = str(p.episodeId);
    const provider = this.providerFor(str(p.providerId));
    const knowledge = skillKnowledge(this.paths.pluginRoot, skill.id);
    const { system, user } = buildSkillPrompt({ skill, project, custom: this.customValue, target, instruction, knowledge });
    let text: string;
    try {
      text = await chatCompletion(provider, [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ], { timeoutMs: 230_000 });
    } catch (error) {
      throw new ApiError('ai', errorMessage(error));
    }
    if (skill.output === 'report') {
      return ok({ result: { skill: skill.id, summary: firstContentLine(text), report: text, raw: text } });
    }
    const parsed = parseSkillOutput(text);
    if (!parsed) {
      if (skill.output === 'mixed') {
        // 场景医生 style: prose critique without JSON — surface it as a report so nothing is lost
        return ok({ result: { skill: skill.id, summary: firstContentLine(text), report: text, raw: text } });
      }
      throw new ApiError('ai', '模型没有返回可解析的操作 JSON（需要 {"summary":…,"ops":[…]}）', text);
    }
    const validation = validateSkillOps(project, parsed.ops, this.customValue);
    if (!validation.ok) throw new ApiError('ai', `模型输出的操作无法应用：${validation.error}`, text);
    return ok({ result: { skill: skill.id, summary: parsed.summary || skill.label, ops: parsed.ops, raw: text } });
  }

  private exportRun(p: Record<string, unknown>): unknown {
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const wanted = (Array.isArray(p.formats) ? p.formats : []).map((f) => str(f)).filter((f) => ['markdown', 'fountain', 'csv', 'xlsx', 'pipeline'].includes(f));
    if (!wanted.length) throw new ApiError('params', 'formats 至少要有一个：markdown、fountain、csv、xlsx、pipeline');
    const episodeId = str(p.episodeId) || undefined;
    const episode = episodeId ? project.episodes.find((e) => e.id === episodeId) : undefined;
    if (episodeId && !episode) throw new ApiError('params', `找不到集 ${episodeId}`);
    const episodes = episode ? [episode] : project.episodes;
    const scope = episode ? `ep${project.episodes.indexOf(episode) + 1}` : 'all';

    const outDir = join(dir, 'exports');
    mkdirSync(outDir, { recursive: true });
    const base = asciiSlug(project.title, 'storydesk');
    const epSuffix = episode ? `-ep${project.episodes.indexOf(episode) + 1}` : '';
    const assetPath = (assetId: string): string => {
      const asset = project.assets[assetId];
      return asset ? join(dir, asset.file) : '';
    };
    const files: ExportFile[] = [];
    const inline: { markdown?: string; csv?: string; fountain?: string } = {};

    const emit = (format: string, plainName: string, ext: string, content: string | Uint8Array): void => {
      const file = join(outDir, `${fileStamp()}_${base}-${scope}_${plainName}.${ext}`);
      if (typeof content === 'string') writeFileSync(file, content, 'utf8');
      else writeFileSync(file, content);
      files.push({ format, path: displayPath(file), bytes: statSync(file).size, name: plainName });
    };

    for (const format of wanted) {
      if (format === 'markdown') {
        const md = toScriptMarkdown(project, episodes, this.customValue.blockTypes);
        emit('markdown', `script${epSuffix}`, 'md', md);
        inline.markdown = md;
      } else if (format === 'fountain') {
        const text = episodes.map((e) => toFountain(project, e, this.customValue.blockTypes)).join('\n\n');
        emit('fountain', `script${epSuffix}`, 'fountain', text);
        inline.fountain = text;
      } else if (format === 'csv') {
        const csv = toStoryboardCsv(project, episodes);
        emit('csv', `storyboard${epSuffix}`, 'csv', csv);
        inline.csv = csv;
      } else if (format === 'xlsx') {
        emit('xlsx', `storyboard${epSuffix}`, 'xlsx', toStoryboardXlsx(project, episodes, this.customValue.columns, this.customValue.blockTypes));
      } else if (format === 'pipeline') {
        const pipeline = toPipeline(project, episodes, this.customValue.blockTypes, assetPath, { promptTemplates: this.customValue.promptTemplates });
        emit('pipeline', `pipeline${epSuffix}`, 'json', JSON.stringify(pipeline, null, 2));
      }
    }
    return ok({ files, inline });
  }

  /** Load the built-in sample project into its own folder (overwriting an old copy in place). */
  private sampleLoad(name: string): { project: Project; path: string } {
    const root = this.projectsRoot();
    mkdirSync(root, { recursive: true });
    const folder = join(root, asciiSlug(name, 'storydesk-sample'));
    const file = join(folder, 'project.json');
    const sample = createSampleProject();
    if (existsSync(file)) {
      let previousRevision = 0;
      if (this.store.activePath && resolve(this.store.activePath) === resolve(file) && this.store.activeProject) {
        previousRevision = this.store.activeProject.revision;
      } else {
        try {
          const previous = JSON.parse(readFileSync(file, 'utf8')) as Project;
          if (typeof previous?.revision === 'number') previousRevision = previous.revision;
        } catch {
          previousRevision = 0;
        }
      }
      sample.revision = previousRevision + 1;
      sample.updatedAt = new Date().toISOString();
    }
    mkdirSync(folder, { recursive: true });
    this.store.setActive(normalizeProject(sample), file);
    return { project: this.store.activeProject!, path: this.store.activePath! };
  }

  // -------------------------------------------------------------------------
  // Overview (get_overview tool + overview.get RPC)
  // -------------------------------------------------------------------------

  overview(): Overview {
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const blockTypes = this.customValue.blockTypes;
    const refsWithPath = (ids: string[]): { id: string; label: string; path: string }[] =>
      ids
        .map((id) => project.assets[id])
        .filter((a): a is Asset => !!a)
        .map((a) => ({ id: a.id, label: a.label || a.name, path: join(dir, a.file) }));

    const scenesWithoutLocation: string[] = [];
    const unknownSpeakers: string[] = [];
    const scenesWithCastButNoShotRefs: string[] = [];
    const allScenes = project.episodes.flatMap((e) => e.scenes.map((id) => project.scenes[id]).filter((s): s is Scene => !!s));

    const episodes: OverviewEpisode[] = project.episodes.map((episode, index) => ({
      id: episode.id,
      index: index + 1,
      title: episode.title,
      synopsis: episode.synopsis,
      hook: episode.hook,
      totals: episodeTotals(project, episode, blockTypes),
      scenes: episode.scenes
        .map((sceneId) => project.scenes[sceneId])
        .filter((s): s is Scene => !!s)
        .map((scene) => {
          const no = sceneNumber(project, scene);
          const where = `${episode.title || `第 ${index + 1} 集`} 第 ${no} 场${scene.title ? `「${scene.title}」` : ''}`;
          const loc = locationName(project, scene);
          if (!scene.locationId) scenesWithoutLocation.push(`${where}${loc ? `（地点未入库：${loc}）` : '（无地点）'}`);
          for (const block of scene.blocks) {
            if (!block.speaker && block.speakerLabel && !unknownSpeakers.some((s) => s.startsWith(`${block.speakerLabel}（`))) {
              unknownSpeakers.push(`${block.speakerLabel}（${where}）`);
            }
          }
          const shots = shotsOf(project, scene);
          if (castOf(project, scene).length && shots.some((shot) => shot.refs.length === 0)) {
            scenesWithCastButNoShotRefs.push(`${where}（${shots.filter((shot) => shot.refs.length === 0).length} 镜缺参考）`);
          }
          return {
            id: scene.id,
            no,
            heading: [no ? `第 ${no} 场` : '', scene.setting, loc, scene.time].filter(Boolean).join(' · '),
            title: scene.title,
            setting: scene.setting,
            location: loc,
            time: scene.time,
            seconds: estimateSceneSeconds(project, scene, blockTypes),
            shots: shots.map((shot, i) => ({ id: shot.id, no: i + 1, duration: shot.duration })),
            cast: castOf(project, scene).map((id) => project.characters[id]?.name ?? id),
            previz: {
              done: shots.filter((shot) => !!scene.previz?.shots[shot.id]).length,
              total: shots.length,
              stale: shots.filter((shot) => {
                const ps = scene.previz?.shots[shot.id];
                return !!ps && previzDrift(ps, shot).length > 0;
              }).length,
              ...(scene.previz ? { updatedAt: scene.previz.updatedAt } : {}),
            },
          };
        }),
    }));

    return {
      title: project.title,
      logline: project.logline,
      genre: project.genre,
      format: project.format,
      revision: project.revision,
      settings: project.settings,
      totals: totals(project, allScenes, blockTypes),
      episodes,
      characters: Object.values(project.characters).map((c) => ({
        id: c.id,
        name: c.name,
        aliases: c.aliases,
        look: c.look,
        wardrobe: c.wardrobe,
        voice: c.voice,
        refs: refsWithPath(c.refs),
      })),
      locations: Object.values(project.locations).map((l) => ({ id: l.id, name: l.name, look: l.look, mood: l.mood, refs: refsWithPath(l.refs) })),
      assets: Object.values(project.assets).map((a) => ({
        id: a.id,
        kind: a.kind,
        label: a.label || a.name,
        name: a.name,
        tags: a.tags,
        path: join(dir, a.file),
        text: a.text?.slice(0, 160),
      })),
      missing: {
        scenesWithoutLocation,
        unknownSpeakers,
        charactersWithoutRefs: Object.values(project.characters)
          .filter((c) => !c.refs.length)
          .map((c) => `${c.name}（${c.id}）`),
        scenesWithCastButNoShotRefs,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function sep(): string {
  return process.platform === 'win32' ? '\\' : '/';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firstContentLine(text: string): string {
  return (
    text
      .split('\n')
      .map((l) => l.replace(/^[#>\-*`\s]+/, '').trim())
      .find((l) => l.length > 0)
      ?.slice(0, 80) ?? ''
  );
}

function fileStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
