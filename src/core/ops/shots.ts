// Shot ops: add / update / move / remove / split_shot. Durations are clamped between the global
// minimum / maximum; split_shot returns the first-half → second-half id map through ctx.splits.
import { newId } from '../ids';
import { round1 } from '../selectors';
import { MAX_SHOT_SECONDS, MIN_SHOT_SECONDS } from '../types';
import type { Shot } from '../types';
import { normalizeShot } from './normalize';
import { clamp, fail, filterIds, isKnownRef, num, SHOT_TEXT_FIELDS, STATUSES, str } from './shared';
import type { OpContext, ShotInput } from './shared';

export function addShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, warn, sceneOf, anchorPos, insertAt, label } = ctx;
  const scene = sceneOf(index, o.sceneId);
  const shot = normalizeShot(p, scene.id, (o.shot ?? {}) as ShotInput, taken, warn);
  p.shots[shot.id] = shot;
  insertAt(scene.shots, shot.id, anchorPos(index, scene.shots, o.afterShotId, '镜头锚点'));
  changes.push(`在${label(scene)}新增一个 ${shot.duration} 秒的镜头`);
}

export function updateShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, warn, shotSceneLabel } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const patch = (o.patch ?? {}) as Partial<Shot>;
  if (patch.duration != null) shot.duration = round1(clamp(num(patch.duration) || shot.duration, MIN_SHOT_SECONDS, MAX_SHOT_SECONDS));
  for (const key of SHOT_TEXT_FIELDS) {
    if (patch[key] != null) shot[key] = str(patch[key]);
  }
  if (patch.refs !== undefined) shot.refs = filterIds('refs', patch.refs, (id) => isKnownRef(p, id), warn);
  if (patch.firstFrame !== undefined) {
    if (patch.firstFrame && p.assets[str(patch.firstFrame)]) shot.firstFrame = str(patch.firstFrame);
    else {
      delete shot.firstFrame;
      if (str(patch.firstFrame)) warn?.('firstFrame', str(patch.firstFrame));
    }
  }
  if (patch.lastFrame !== undefined) {
    if (patch.lastFrame && p.assets[str(patch.lastFrame)]) shot.lastFrame = str(patch.lastFrame);
    else {
      delete shot.lastFrame;
      if (str(patch.lastFrame)) warn?.('lastFrame', str(patch.lastFrame));
    }
  }
  if (patch.dialogueBlockId !== undefined) shot.dialogueBlockId = str(patch.dialogueBlockId) || undefined;
  if (patch.status != null && STATUSES.has(str(patch.status))) shot.status = patch.status;
  changes.push(`修改了${shotSceneLabel(shot.sceneId)}的一个镜头（${shot.duration} 秒）`);
}

export function moveShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, sceneOf, anchorPos, insertAt, label } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const from = p.scenes[shot.sceneId] ?? fail(index, `镜头 ${shot.id} 没有所属场景`);
  from.shots = from.shots.filter((id) => id !== shot.id);
  const target = o.toSceneId ? sceneOf(index, o.toSceneId) : from;
  shot.sceneId = target.id;
  insertAt(target.shots, shot.id, anchorPos(index, target.shots, o.afterShotId, '镜头锚点'));
  changes.push(`移动了一个镜头${target !== from ? `到${label(target)}` : ''}`);
}

export function removeShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, label } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const scene = p.scenes[shot.sceneId];
  if (scene) {
    scene.shots = scene.shots.filter((id) => id !== shot.id);
    if (scene.previz?.shots[shot.id]) delete scene.previz.shots[shot.id];
  }
  delete p.shots[shot.id];
  changes.push(`删除了${scene ? label(scene) : ''}的一个镜头`);
}

export function splitShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, splits, shotSceneLabel, insertAt } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const at = num(o.atSeconds);
  if (!(at >= 0.5 && at <= shot.duration - 0.5)) {
    fail(index, `拆分点要在 0.5 秒到 ${round1(shot.duration - 0.5)} 秒之间（当前 ${shot.duration} 秒）`);
  }
  const rest = round1(shot.duration - at);
  const second: Shot = { ...structuredClone(shot), id: newId('shot'), duration: rest, status: 'draft', dialogueBlockId: undefined, dialogue: '' };
  second.visual = shot.visual ? `（承接上一镜）${shot.visual}` : '';
  shot.duration = round1(at);
  p.shots[second.id] = second;
  const scene = p.scenes[shot.sceneId];
  if (scene) insertAt(scene.shots, second.id, scene.shots.indexOf(shot.id) + 1);
  splits[shot.id] = second.id;
  changes.push(`把${shotSceneLabel(shot.sceneId)}的一个镜头拆成 ${shot.duration} 秒 + ${rest} 秒`);
}
