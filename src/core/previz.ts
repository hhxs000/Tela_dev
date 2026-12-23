// Previz (预演台) helpers: normalising a scene's previz record, snapshotting the shot fields a
// white-model render was based on, and telling when the shot has changed since (drift).
// Pure: shared by applyOps, the server's project loader, the import tool and the panel.
import { PREVIZ_SCHEMA } from './types';
import type {
  PrevizActor,
  PrevizBlockout,
  PrevizKey,
  PrevizShot,
  PrevizShotSnapshot,
  PrevizSource,
  PrevizVec3,
  ScenePreviz,
  Shot,
} from './types';

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const optStr = (v: unknown): string | undefined => {
  const s = str(v).trim();
  return s || undefined;
};
function vec3(v: unknown): PrevizVec3 | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const out = [Number(v[0]), Number(v[1]), Number(v[2])];
  return out.every(Number.isFinite) ? (out as PrevizVec3) : null;
}

function normalizeKeys(v: unknown): PrevizKey[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PrevizKey[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const k = raw as Record<string, unknown>;
    const frame = Number(k.frame);
    const position = vec3(k.position);
    if (!Number.isFinite(frame) || frame < 0 || !position) continue;
    out.push({ frame: Math.round(frame), position });
  }
  return out.length ? out : undefined;
}

function normalizeActors(v: unknown): PrevizActor[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PrevizActor[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Record<string, unknown>;
    const name = str(a.name).trim();
    if (!name) continue;
    out.push({ ...(optStr(a.characterId) ? { characterId: optStr(a.characterId) } : {}), name, ...(optStr(a.proxy) ? { proxy: optStr(a.proxy) } : {}) });
  }
  return out.length ? out : undefined;
}

function normalizeFiles(v: unknown): PrevizShot['files'] | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const f = v as Record<string, unknown>;
  const out = { video: optStr(f.video), firstFrame: optStr(f.firstFrame), lastFrame: optStr(f.lastFrame) };
  return out.video || out.firstFrame || out.lastFrame ? out : undefined;
}

export function snapshotOfShot(shot: Shot): PrevizShotSnapshot {
  return { size: shot.size, angle: shot.angle, movement: shot.movement, duration: shot.duration, visual: shot.visual };
}

/** Order of the shot fields checked for drift, with their Chinese labels. */
const DRIFT_FIELDS: { key: keyof PrevizShotSnapshot; label: string }[] = [
  { key: 'size', label: '景别' },
  { key: 'angle', label: '角度' },
  { key: 'movement', label: '运镜' },
  { key: 'duration', label: '时长' },
  { key: 'visual', label: '画面' },
];

/** The shot fields that changed since this previz was rendered (empty = still current). */
export function previzDrift(previzShot: PrevizShot, shot: Shot): string[] {
  const snap = previzShot.snapshot;
  const out: string[] = [];
  for (const { key, label } of DRIFT_FIELDS) {
    if (key === 'duration') {
      if (Math.abs((Number(snap.duration) || 0) - shot.duration) > 0.05) out.push(label);
    } else if (str(snap[key]) !== str(shot[key])) {
      out.push(label);
    }
  }
  return out;
}

function normalizeSnapshot(v: unknown): PrevizShotSnapshot {
  const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const duration = Number(s.duration);
  return {
    size: str(s.size),
    angle: str(s.angle),
    movement: str(s.movement),
    duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 10) / 10 : 0,
    visual: str(s.visual),
  };
}

function normalizeBlockout(v: unknown): PrevizBlockout | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const b = v as Record<string, unknown>;
  const out: PrevizBlockout = {
    kind: optStr(b.kind),
    script: optStr(b.script),
    blend: optStr(b.blend),
    scale: optStr(b.scale),
    upAxis: optStr(b.upAxis),
  };
  return Object.values(out).some(Boolean) ? out : undefined;
}

function normalizeSource(v: unknown): PrevizSource | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const s = v as Record<string, unknown>;
  const out: PrevizSource = { dir: optStr(s.dir), manifest: optStr(s.manifest), script: optStr(s.script), blend: optStr(s.blend) };
  return Object.values(out).some(Boolean) ? out : undefined;
}

function pair(v: unknown): [number, number] | undefined {
  if (!Array.isArray(v) || v.length < 2) return undefined;
  const a = Number(v[0]);
  const b = Number(v[1]);
  return Number.isFinite(a) && a > 0 && Number.isFinite(b) && b > 0 ? [Math.round(a), Math.round(b)] : undefined;
}

/**
 * Turn unknown JSON into a clean ScenePreviz (or null when it is not a previz record at all).
 * Asset ids are kept as given — whether they still exist is the caller's business
 * (applyOps drops dangling ones, the panel flags them as missing).
 */
export function normalizeScenePreviz(raw: unknown, now = new Date().toISOString()): ScenePreviz | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.schema !== undefined && r.schema !== PREVIZ_SCHEMA) return null;
  const rawShots = r.shots && typeof r.shots === 'object' && !Array.isArray(r.shots) ? (r.shots as Record<string, unknown>) : {};
  const shots: Record<string, PrevizShot> = {};
  for (const [shotId, value] of Object.entries(rawShots)) {
    if (!shotId || !value || typeof value !== 'object') continue;
    const s = value as Record<string, unknown>;
    const lens = Number(s.lens);
    shots[shotId] = {
      shotId,
      snapshot: normalizeSnapshot(s.snapshot),
      video: optStr(s.video),
      firstFrame: optStr(s.firstFrame),
      lastFrame: optStr(s.lastFrame),
      files: normalizeFiles(s.files),
      lens: Number.isFinite(lens) && lens > 0 ? lens : undefined,
      actors: normalizeActors(s.actors),
      cameraKeys: normalizeKeys(s.cameraKeys),
      targetKeys: normalizeKeys(s.targetKeys),
      renderedAt: optStr(s.renderedAt),
    };
  }
  const fps = Number(r.fps);
  const resolution = pair(r.resolution);
  const keyframeResolution = pair(r.keyframeResolution);
  const out: ScenePreviz = {
    schema: PREVIZ_SCHEMA,
    updatedAt: optStr(r.updatedAt) ?? now,
    ...(Number.isFinite(fps) && fps > 0 ? { fps: Math.round(fps) } : {}),
    ...(resolution ? { resolution } : {}),
    ...(keyframeResolution ? { keyframeResolution } : {}),
    ...(normalizeBlockout(r.blockout) ? { blockout: normalizeBlockout(r.blockout) } : {}),
    ...(normalizeSource(r.source) ? { source: normalizeSource(r.source) } : {}),
    ...(optStr(r.notes) ? { notes: str(r.notes) } : {}),
    shots,
  };
  return out;
}

/** One-shot summary for the card: how many of the scene's shots have a previz entry. */
export function previzCounts(sceneShots: string[], previz: ScenePreviz | undefined): { done: number; missing: number } {
  if (!previz) return { done: 0, missing: sceneShots.length };
  const done = sceneShots.filter((id) => !!previz.shots[id]).length;
  return { done, missing: sceneShots.length - done };
}

// ---------------------------------------------------------------------------
// 预演任务 (server-side runtime state, shared with the panel)
// ---------------------------------------------------------------------------

export type PrevizTaskStatus = 'pending' | 'active' | 'done' | 'failed' | 'cancelled';
export type PrevizShotTaskStatus = 'pending' | 'working' | 'done' | 'failed';

export interface PrevizTaskShot {
  shotId: string;
  status: PrevizShotTaskStatus;
  message?: string;
  error?: string;
  updatedAt?: string;
}

export interface PrevizTask {
  id: string;
  projectId: string;
  projectPath?: string;
  episodeId?: string;
  sceneId: string;
  sceneTitle?: string;
  shotIds: string[];
  shots: Record<string, PrevizTaskShot>;
  status: PrevizTaskStatus;
  message?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export function previzTaskStatusLabel(status: PrevizTaskStatus): string {
  switch (status) {
    case 'pending':
      return '排队中';
    case 'active':
      return '处理中';
    case 'done':
      return '完成';
    case 'failed':
      return '失败';
    case 'cancelled':
      return '已取消';
  }
}

/** An open task (queued or being worked on) covering this shot, if any. */
export function openTaskForShot(tasks: PrevizTask[], sceneId: string, shotId: string): PrevizTask | null {
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i];
    if (t.sceneId !== sceneId) continue;
    if (t.status !== 'pending' && t.status !== 'active') continue;
    const st = t.shots[shotId]?.status;
    if (st === 'pending' || st === 'working') return t;
  }
  return null;
}

/** The newest task that tried this shot and failed (when there is no open task for it). */
export function failedTaskForShot(tasks: PrevizTask[], sceneId: string, shotId: string): PrevizTask | null {
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i];
    if (t.sceneId !== sceneId) continue;
    const st = t.shots[shotId]?.status;
    if (st === 'failed') return t;
    if (st === 'done' || st === 'working' || st === 'pending') return null;
  }
  return null;
}
