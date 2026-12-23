// Previz ops: set_previz replaces a scene's previz record (written by the import tool), clear_previz
// removes it. Shot ids must belong to the scene; dangling asset / character ids are dropped and a
// missing shot snapshot falls back to the current shot fields.
import { PREVIZ_SCHEMA } from '../types';
import { normalizeScenePreviz, snapshotOfShot } from '../previz';
import { fail, str } from './shared';
import type { OpContext } from './shared';

export function setPreviz(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const scene = ctx.sceneOf(index, o.sceneId);
  const raw = o.previz;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(index, 'set_previz 需要 previz 对象');
  const r = raw as Record<string, unknown>;
  if (r.schema !== undefined && str(r.schema) !== PREVIZ_SCHEMA) fail(index, `previz.schema 必须是 ${PREVIZ_SCHEMA}`);
  const rawShots = r.shots;
  if (!rawShots || typeof rawShots !== 'object' || Array.isArray(rawShots)) fail(index, 'previz.shots 必须是以镜头 id 为键的对象');
  for (const shotId of Object.keys(rawShots as Record<string, unknown>)) {
    if (!scene.shots.includes(shotId)) fail(index, `镜头 ${shotId} 不属于这个场次`);
  }
  const normalized = normalizeScenePreviz({ ...r, schema: PREVIZ_SCHEMA }, new Date().toISOString());
  if (!normalized) fail(index, 'previz 内容无效');
  for (const [shotId, ps] of Object.entries(normalized.shots)) {
    for (const key of ['video', 'firstFrame', 'lastFrame'] as const) {
      const id = ps[key];
      if (id && !p.assets[id]) delete ps[key];
    }
    const snap = ps.snapshot;
    if (!snap.size && !snap.angle && !snap.movement && !snap.duration && !snap.visual) ps.snapshot = snapshotOfShot(p.shots[shotId]);
    if (ps.actors) {
      ps.actors = ps.actors.map((a) => {
        const { characterId, ...rest } = a;
        return characterId && p.characters[characterId] ? { ...rest, characterId } : rest;
      });
    }
  }
  scene.previz = normalized;
  changes.push(`更新了「${scene.title || scene.locationText || scene.id}」的预演（${Object.keys(normalized.shots).length} 镜）`);
}

export function clearPreviz(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const scene = ctx.sceneOf(index, o.sceneId);
  if (scene.previz) {
    delete scene.previz;
    ctx.changes.push(`清除了「${scene.title || scene.locationText || scene.id}」的预演`);
  }
}
