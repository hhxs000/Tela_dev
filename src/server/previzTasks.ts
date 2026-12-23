// Previz request tasks: the panel creates one when the user clicks 生成 / 重新生成, the ZCode agent
// picks it up through MCP (`previz_requests`), reports progress and `import_previz` completes each
// shot. Runtime state — kept beside the user config (like the model download job), never in
// project.json, so it does not pollute undo history or the project revision.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './env';
import type { Paths } from './env';
import { ApiError } from './env';

import type { PrevizShotTaskStatus, PrevizTask, PrevizTaskStatus, PrevizTaskShot } from '../core/previz';
export type { PrevizTask, PrevizTaskStatus, PrevizShotTaskStatus, PrevizTaskShot } from '../core/previz';
export { previzTaskStatusLabel } from '../core/previz';

const TASK_FILE = 'previz-tasks.json';
const KEEP = 120;

function fileOf(paths: Paths): string {
  return join(paths.dataDir, TASK_FILE);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

const TASK_STATUSES = new Set<string>(['pending', 'active', 'done', 'failed', 'cancelled']);
const SHOT_STATUSES = new Set<string>(['pending', 'working', 'done', 'failed']);

function normalizeTask(raw: unknown): PrevizTask | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  const projectId = str(r.projectId);
  const sceneId = str(r.sceneId);
  const shotIds = Array.isArray(r.shotIds) ? r.shotIds.map(str).filter(Boolean) : [];
  if (!id || !projectId || !sceneId || !shotIds.length) return null;
  const shots: Record<string, PrevizTaskShot> = {};
  const rawShots = (r.shots && typeof r.shots === 'object' ? r.shots : {}) as Record<string, unknown>;
  for (const shotId of shotIds) {
    const s = (rawShots[shotId] && typeof rawShots[shotId] === 'object' ? rawShots[shotId] : {}) as Record<string, unknown>;
    const st = SHOT_STATUSES.has(str(s.status)) ? (str(s.status) as PrevizShotTaskStatus) : 'pending';
    shots[shotId] = {
      shotId,
      status: st,
      ...(str(s.message) ? { message: str(s.message) } : {}),
      ...(str(s.error) ? { error: str(s.error) } : {}),
      ...(str(s.updatedAt) ? { updatedAt: str(s.updatedAt) } : {}),
    };
  }
  const status = TASK_STATUSES.has(str(r.status)) ? (str(r.status) as PrevizTaskStatus) : 'pending';
  return {
    id,
    projectId,
    ...(str(r.projectPath) ? { projectPath: str(r.projectPath) } : {}),
    ...(str(r.episodeId) ? { episodeId: str(r.episodeId) } : {}),
    sceneId,
    ...(str(r.sceneTitle) ? { sceneTitle: str(r.sceneTitle) } : {}),
    shotIds,
    shots,
    status,
    ...(str(r.message) ? { message: str(r.message) } : {}),
    ...(str(r.error) ? { error: str(r.error) } : {}),
    createdAt: str(r.createdAt) || new Date().toISOString(),
    updatedAt: str(r.updatedAt) || new Date().toISOString(),
  };
}

function newTaskId(): string {
  return `pv_${randomBytes(5).toString('hex')}`;
}

/** Recompute the overall status of a task from its per-shot states. */
function recompute(task: PrevizTask): void {
  if (task.status === 'cancelled') return;
  const list = Object.values(task.shots);
  if (list.length && list.every((s) => s.status === 'done')) task.status = 'done';
  else if (list.some((s) => s.status === 'working')) task.status = 'active';
  else if (list.some((s) => s.status === 'failed') && list.every((s) => s.status === 'failed' || s.status === 'done')) task.status = 'failed';
  else if (task.status !== 'pending') task.status = 'active';
  if (task.status === 'done' || task.status === 'failed') {
    const errors = list.filter((s) => s.status === 'failed' && s.error).map((s) => s.error!);
    if (task.status === 'failed' && errors.length) task.error = errors.join('；');
  }
}

export class PrevizTaskStore {
  private tasks: PrevizTask[] = [];

  constructor(private readonly paths: Paths) {
    const raw = readJson<unknown>(fileOf(paths));
    if (Array.isArray(raw)) {
      this.tasks = raw.map(normalizeTask).filter((t): t is PrevizTask => !!t);
    }
  }

  private persist(): void {
    try {
      if (this.tasks.length > KEEP) this.tasks = this.tasks.slice(-KEEP);
      writeJsonAtomic(fileOf(this.paths), this.tasks);
    } catch {
      /* keep the in-memory tasks even when the data dir is temporarily unwritable */
    }
  }

  /** Tasks of one project, newest last. */
  list(projectId: string): PrevizTask[] {
    return this.tasks.filter((t) => t.projectId === projectId);
  }

  get(id: string): PrevizTask | null {
    return this.tasks.find((t) => t.id === id) ?? null;
  }

  create(input: { projectId: string; projectPath?: string; episodeId?: string; sceneId: string; sceneTitle?: string; shotIds: string[] }): PrevizTask {
    const shotIds = [...new Set(input.shotIds.map(str).filter(Boolean))];
    if (!shotIds.length) throw new ApiError('params', '至少需要一个镜头');
    const now = new Date().toISOString();
    const shots: Record<string, PrevizTaskShot> = {};
    for (const shotId of shotIds) shots[shotId] = { shotId, status: 'pending' };
    const task: PrevizTask = {
      id: newTaskId(),
      projectId: input.projectId,
      ...(input.projectPath ? { projectPath: input.projectPath } : {}),
      ...(input.episodeId ? { episodeId: input.episodeId } : {}),
      sceneId: input.sceneId,
      ...(input.sceneTitle ? { sceneTitle: input.sceneTitle } : {}),
      shotIds,
      shots,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.push(task);
    this.persist();
    return task;
  }

  cancel(id: string): PrevizTask {
    const task = this.get(id);
    if (!task) throw new ApiError('not_found', `找不到预演任务 ${id}`);
    if (task.status === 'done' || task.status === 'failed' || task.status === 'cancelled') return task;
    task.status = 'cancelled';
    task.updatedAt = new Date().toISOString();
    this.persist();
    return task;
  }

  /** Agent picks up a task. */
  claim(id: string): PrevizTask {
    const task = this.get(id);
    if (!task) throw new ApiError('not_found', `找不到预演任务 ${id}`);
    if (task.status === 'cancelled') throw new ApiError('params', `任务 ${id} 已取消，不用处理`);
    if (task.status === 'done' || task.status === 'failed') return task;
    task.status = 'active';
    task.updatedAt = new Date().toISOString();
    this.persist();
    return task;
  }

  /** Agent reports progress / failure; `import_previz` normally marks shots done. */
  update(p: { id: string; shotId?: string; status?: string; message?: string; error?: string }): PrevizTask {
    const task = this.get(p.id);
    if (!task) throw new ApiError('not_found', `找不到预演任务 ${p.id}`);
    if (task.status === 'cancelled') throw new ApiError('params', `任务 ${p.id} 已取消，不用处理`);
    const now = new Date().toISOString();
    const shotId = str(p.shotId).trim();
    const message = str(p.message).trim();
    const error = str(p.error).trim();
    if (shotId) {
      const shot = task.shots[shotId];
      if (!shot) throw new ApiError('params', `镜头 ${shotId} 不在任务 ${p.id} 里`);
      if (p.status && SHOT_STATUSES.has(str(p.status))) shot.status = str(p.status) as PrevizShotTaskStatus;
      else if (!p.status && task.status === 'pending') task.status = 'active';
      if (message) shot.message = message;
      if (error) shot.error = error;
      if (shot.status === 'done') delete shot.error;
      shot.updatedAt = now;
    } else {
      if (p.status && (str(p.status) === 'active' || str(p.status) === 'done' || str(p.status) === 'failed' || str(p.status) === 'pending')) {
        task.status = str(p.status) as PrevizTaskStatus;
      }
      if (message) task.message = message;
      if (error) task.error = error;
    }
    task.updatedAt = now;
    recompute(task);
    this.persist();
    return task;
  }

  /** One shot's previz was imported: mark it done in every open task of that scene. */
  completeShot(projectId: string, sceneId: string, shotId: string): PrevizTask[] {
    const touched: PrevizTask[] = [];
    const now = new Date().toISOString();
    for (const task of this.tasks) {
      if (task.projectId !== projectId || task.sceneId !== sceneId) continue;
      if (task.status === 'cancelled') continue;
      const shot = task.shots[shotId];
      if (!shot || shot.status === 'done') continue;
      shot.status = 'done';
      delete shot.error;
      shot.updatedAt = now;
      task.updatedAt = now;
      recompute(task);
      touched.push(task);
    }
    if (touched.length) this.persist();
    return touched;
  }
}
