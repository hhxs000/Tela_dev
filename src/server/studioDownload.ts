// Round 08: handing a confirmed model download to Tela Studio and keeping track of it.
// - Only loopback Studio addresses are accepted.
// - The POST /api/download-models body carries exactly the confirmed missing model ids + source;
//   nothing else is written by this module.
// - Progress comes from GET /api/task (download_items states); when Studio no longer knows the
//   task (interrupted / restarted / another task ran) the files are re-checked against
//   /api/status before the job is closed, so reopening the page can still show and retry it.
// - The job record persists in <dataDir>/studio-download.json; it contains no secrets.
// - There is deliberately no stop/cancel call here: Studio stays in charge of stopping tasks.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './env';
import type { Paths } from './env';
import { describeFetchError, parseLoopbackUrl, probeStudioModelSnapshot } from './studioEnv';
import { normalizeDownloadSource, DOWNLOAD_SOURCES } from '../core/modelDownload';
import type {
  DownloadFileState,
  DownloadJob,
  DownloadJobItem,
  DownloadJobStatus,
  DownloadSource,
  DownloadStudioStatus,
} from '../core/modelDownload';

const JOB_FILE = 'studio-download.json';
const TASK_TIMEOUT_MS = 8000;
const POST_TIMEOUT_MS = 20000;
const FILE_STATES: DownloadFileState[] = ['pending', 'downloading', 'verifying', 'installed', 'failed', 'cancelled'];
const JOB_STATUSES: DownloadJobStatus[] = ['running', 'done', 'partial', 'failed'];

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export interface StudioTaskItem {
  id: string;
  name: string;
  state: string;
  source?: string;
}

export interface StudioTaskSnapshot {
  running: boolean;
  taskType: string;
  title: string;
  progressText: string;
  elapsedSec: number | null;
  elapsedText: string;
  lastError: string;
  downloadItems: StudioTaskItem[];
}

export type StudioTaskResult = { ok: true; task: StudioTaskSnapshot } | { ok: false; detail: string };

/** GET /api/task, keeping only the whitelisted progress fields. */
export async function fetchStudioTask(
  baseUrl: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<StudioTaskResult> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, detail: 'Studio 地址必须是本机回环地址' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TASK_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${baseUrl}/api/task`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status !== 200) return { ok: false, detail: `Studio /api/task 返回 HTTP ${res.status}` };
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, detail: 'Studio /api/task 返回的不是 JSON' };
    }
    const o = obj(body);
    const downloadItems: StudioTaskItem[] = [];
    for (const raw of arr(o.download_items)) {
      const i = obj(raw);
      const id = str(i.id);
      if (!id) continue;
      const item: StudioTaskItem = { id, name: str(i.name) || id, state: str(i.state) || 'pending' };
      const source = str(i.source);
      if (source) item.source = source;
      downloadItems.push(item);
    }
    return {
      ok: true,
      task: {
        running: o.running === true,
        taskType: str(o.task_type),
        title: str(o.title),
        progressText: str(o.progress_text),
        elapsedSec: numOrNull(o.elapsed_sec),
        elapsedText: str(o.elapsed_text),
        lastError: str(o.last_error),
        downloadItems,
      },
    };
  } catch (err) {
    return { ok: false, detail: describeFetchError(err) };
  } finally {
    clearTimeout(timer);
  }
}

export type StartStudioDownloadResult =
  | { ok: true; downloadSource: DownloadSource }
  | { ok: false; error: string };

/** POST /api/download-models with the confirmed missing ids and source. No other side effects here. */
export async function startStudioModelDownload(
  baseUrl: string,
  req: { modelIds: string[]; source: DownloadSource },
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<StartStudioDownloadResult> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, error: 'Studio 地址必须是本机回环地址' };
  if (!req.modelIds.length) return { ok: false, error: '没有需要下载的模型文件' };
  if (!(DOWNLOAD_SOURCES as string[]).includes(req.source)) return { ok: false, error: `不支持的下载源：${req.source}` };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? POST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${baseUrl}/api/download-models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ model_ids: req.modelIds, download_source: req.source }),
      signal: controller.signal,
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(text);
      body = obj(parsed);
    } catch {
      /* non-JSON error body below */
    }
    if (res.status !== 200) {
      const detail = str(body.detail) || str(obj(body.error).message) || text.replace(/\s+/g, ' ').trim().slice(0, 240);
      return { ok: false, error: `Studio 没有接受下载请求（HTTP ${res.status}${detail ? `：${detail}` : ''}）` };
    }
    if (body.ok === false) return { ok: false, error: str(body.detail) || 'Studio 拒绝了下载请求' };
    return { ok: true, downloadSource: normalizeDownloadSource(body.download_source ?? req.source) };
  } catch (err) {
    return { ok: false, error: `连接 Tela Studio 失败：${describeFetchError(err)}` };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function normalizeJobItem(raw: unknown): DownloadJobItem | null {
  const o = obj(raw);
  const id = str(o.id);
  if (!id) return null;
  const state = str(o.state) as DownloadFileState;
  const item: DownloadJobItem = {
    id,
    name: str(o.name) || id,
    filename: str(o.filename),
    category: str(o.category),
    sizeGb: numOrNull(o.sizeGb) ?? 0,
    state: FILE_STATES.includes(state) ? state : 'pending',
  };
  const source = str(o.source);
  if (source) item.source = source;
  return item;
}

function normalizeJob(raw: unknown): DownloadJob | null {
  const o = obj(raw);
  if (!o || typeof o !== 'object' || Array.isArray(raw)) return null;
  const id = str(o.id);
  const baseUrl = str(o.baseUrl);
  if (!id || !baseUrl) return null;
  const items = arr(o.items)
    .map(normalizeJobItem)
    .filter((x): x is DownloadJobItem => !!x);
  const status = str(o.status) as DownloadJobStatus;
  const sourceRaw = str(o.source);
  const existingRaw = str(o.existingSource);
  const job: DownloadJob = {
    id,
    baseUrl,
    modelsDir: str(o.modelsDir) || null,
    source: normalizeDownloadSource(sourceRaw),
    existingSource: normalizeDownloadSource(existingRaw || sourceRaw),
    sourceChanged: o.sourceChanged === true,
    planId: str(o.planId),
    modelIds: arr(o.modelIds).map((x) => str(x)).filter(Boolean),
    items,
    status: JOB_STATUSES.includes(status) ? status : 'failed',
    error: str(o.error) || null,
    progressText: str(o.progressText) || null,
    elapsedSec: numOrNull(o.elapsedSec),
    startedAt: str(o.startedAt),
    finishedAt: str(o.finishedAt) || null,
    lastSeenAt: str(o.lastSeenAt) || null,
  };
  if (o.simulated === true) job.simulated = true;
  if (!job.modelIds.length && items.length) job.modelIds = items.map((i) => i.id);
  return job;
}

export function downloadJobPath(paths: Paths): string {
  return join(paths.dataDir, JOB_FILE);
}

export function loadDownloadJob(paths: Paths): DownloadJob | null {
  return normalizeJob(readJson<unknown>(downloadJobPath(paths)));
}

export function saveDownloadJob(paths: Paths, job: DownloadJob): void {
  writeJsonAtomic(downloadJobPath(paths), job);
}

// ---------------------------------------------------------------------------
// Reconciling the saved job with Studio
// ---------------------------------------------------------------------------

function applyTaskItems(job: DownloadJob, items: StudioTaskItem[]): void {
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const item of job.items) {
    const t = byId.get(item.id);
    if (!t) continue;
    if (FILE_STATES.includes(t.state as DownloadFileState)) item.state = t.state as DownloadFileState;
    if (t.source) item.source = t.source;
  }
}

function finalizeJob(job: DownloadJob, lastError: string, nowIso: string): void {
  const installedCount = job.items.filter((i) => i.state === 'installed').length;
  const all = job.items.length > 0 && installedCount === job.items.length;
  if (all) {
    job.status = 'done';
    job.error = null;
    job.progressText = `全部 ${job.items.length} 个文件已下载并校验通过`;
  } else {
    const missing = job.items.length - installedCount;
    job.status = installedCount > 0 ? 'partial' : 'failed';
    const raw = lastError.trim();
    job.error = raw ? `${raw}（还缺 ${missing} 项）` : `还缺 ${missing} 项没有完成；可重新核对后只重试缺失项。`;
    if (!job.progressText) job.progressText = `已完成 ${installedCount}/${job.items.length} 项`;
  }
  job.finishedAt = job.finishedAt ?? nowIso;
  job.lastSeenAt = nowIso;
}

export interface ReconcileOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

/**
 * Refresh a running job from Studio. A finished job is returned as-is (no network).
 * If Studio cannot be reached the job stays running and is returned with reachable:false.
 * If Studio no longer has the task (interrupted / cancelled / restarted), the files are checked
 * against a fresh status scan so the missing ones can be retried precisely.
 */
export async function reconcileDownloadJob(
  job: DownloadJob,
  opts: ReconcileOptions = {},
): Promise<{ job: DownloadJob; studio: DownloadStudioStatus }> {
  if (job.status !== 'running') return { job, studio: { reachable: true } };
  const nowIso = (opts.now?.() ?? new Date()).toISOString();
  const next: DownloadJob = structuredClone(job);
  next.items = next.items.map((i) => ({ ...i }));
  const taskRes = await fetchStudioTask(next.baseUrl, { fetchImpl: opts.fetchImpl });
  if (!taskRes.ok) {
    return { job: { ...next, lastSeenAt: nowIso }, studio: { reachable: false, detail: taskRes.detail } };
  }
  const task = taskRes.task;
  const taskById = new Map(task.downloadItems.map((i) => [i.id, i]));
  const overlap = next.modelIds.some((id) => taskById.has(id));

  if (task.running && task.taskType === 'download' && task.downloadItems.length === 0) {
    // Worker thread has just started: items are not listed yet, but the task is ours/starting.
    next.progressText = task.progressText || 'Studio 正在准备下载环境…';
    if (task.elapsedSec != null) next.elapsedSec = task.elapsedSec;
    next.lastSeenAt = nowIso;
    return { job: next, studio: { reachable: true } };
  }

  if (overlap) {
    applyTaskItems(next, task.downloadItems);
    if (task.running && task.taskType === 'download') {
      next.progressText = task.progressText || next.progressText;
      if (task.elapsedSec != null) next.elapsedSec = task.elapsedSec;
      next.lastSeenAt = nowIso;
      return { job: next, studio: { reachable: true } };
    }
    if (task.running && task.taskType !== 'download') {
      // Another task replaced ours in Studio's single task slot; check the files below.
    } else {
      finalizeJob(next, task.lastError, nowIso);
      return { job: next, studio: { reachable: true } };
    }
  }

  // Studio no longer reports our download task: verify which confirmed files exist now.
  const snap = await probeStudioModelSnapshot(next.baseUrl, { fetchImpl: opts.fetchImpl });
  if (snap.ok && snap.models.catalogAvailable) {
    const installed = new Set(snap.models.catalog.filter((c) => c.installed).map((c) => c.id));
    next.items = next.items.map((it) => {
      if (installed.has(it.id)) return { ...it, state: 'installed' as DownloadFileState };
      if (it.state === 'installed') return it; // keep what Studio already reported
      return { ...it, state: it.state === 'failed' ? ('failed' as DownloadFileState) : ('pending' as DownloadFileState) };
    });
  } else {
    for (const it of next.items) {
      if (it.state === 'downloading' || it.state === 'verifying') it.state = 'failed';
    }
  }
  finalizeJob(next, 'Studio 的下载任务已经不在运行（可能中断、取消或重启）', nowIso);
  return { job: next, studio: { reachable: true } };
}

export function newDownloadJobId(): string {
  return `dl_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}
