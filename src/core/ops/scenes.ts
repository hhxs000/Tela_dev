// Scene ops: add / update / move / remove_scene. add_scene also normalises nested blocks and shots,
// filters ids-only fields (cast / refs) and places the new scene node on the episode canvas.
import { createScene } from '../defaults';
import { placeNode } from '../layout';
import { normalizeBlock, normalizeShot } from './normalize';
import { applyScenePatch, fail, filterIds, removeSceneCascade, usableId } from './shared';
import type { BlockInput, OpContext, SceneInput, ShotInput } from './shared';

export function addScene(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, warn, blockTypes, episodeOf, anchorPos, insertAt, label } = ctx;
  const episode = episodeOf(index, o.episodeId);
  const input = (o.scene ?? {}) as SceneInput;
  const scene = createScene();
  if (usableId(input.id) && !p.scenes[input.id]) scene.id = input.id;
  taken.add(scene.id);
  applyScenePatch(scene, input as Record<string, unknown>);
  if (Array.isArray(input.blocks)) {
    scene.blocks = input.blocks.map((b) => normalizeBlock(p, (b ?? {}) as BlockInput, blockTypes, taken));
  }
  scene.cast = filterIds('cast', input.cast, (id) => !!p.characters[id], warn);
  scene.refs = filterIds('refs', input.refs, (id) => !!p.assets[id], warn);
  p.scenes[scene.id] = scene;
  insertAt(episode.scenes, scene.id, anchorPos(index, episode.scenes, o.afterSceneId, '场次锚点'));
  for (const s of Array.isArray(input.shots) ? input.shots : []) {
    const shot = normalizeShot(p, scene.id, (s ?? {}) as ShotInput, taken, warn);
    p.shots[shot.id] = shot;
    scene.shots.push(shot.id);
  }
  // new scenes always land on the canvas, right after the scene they follow
  const prevIndex = episode.scenes.indexOf(scene.id) - 1;
  const prev = prevIndex >= 0 ? episode.layout.nodes[`scene:${episode.scenes[prevIndex]}`] : undefined;
  placeNode(episode.layout, `scene:${scene.id}`, 400, prev ? `scene:${episode.scenes[prevIndex]}` : undefined);
  changes.push(`新增${label(scene)}${scene.shots.length ? `（含 ${scene.shots.length} 个镜头）` : ''}`);
}

export function updateScene(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, warn, sceneOf, label } = ctx;
  const scene = sceneOf(index, o.id);
  const patch = (o.patch ?? {}) as Record<string, unknown>;
  applyScenePatch(scene, patch);
  if (scene.locationId && !p.locations[scene.locationId]) delete scene.locationId;
  if (patch.cast !== undefined) scene.cast = filterIds('cast', patch.cast, (id) => !!p.characters[id], warn);
  if (patch.refs !== undefined) scene.refs = filterIds('refs', patch.refs, (id) => !!p.assets[id], warn);
  changes.push(`更新了${label(scene)}`);
}

export function moveScene(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, sceneOf, episodeOf, anchorPos, insertAt, label } = ctx;
  const scene = sceneOf(index, o.id);
  const from = p.episodes.find((e) => e.scenes.includes(scene.id));
  if (!from) fail(index, `场景 ${scene.id} 不属于任何集`);
  const target = o.episodeId === undefined ? from : episodeOf(index, o.episodeId);
  from.scenes = from.scenes.filter((id) => id !== scene.id);
  insertAt(target.scenes, scene.id, anchorPos(index, target.scenes, o.afterSceneId, '场次锚点'));
  changes.push(`把${label(scene)}移到「${target.title}」第 ${target.scenes.indexOf(scene.id) + 1} 位`);
}

export function removeScene(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, sceneOf, label } = ctx;
  const scene = sceneOf(index, o.id);
  const owner = p.episodes.find((e) => e.scenes.includes(scene.id));
  if (owner) owner.scenes = owner.scenes.filter((id) => id !== scene.id);
  const count = scene.shots.length;
  removeSceneCascade(p, scene.id);
  changes.push(`删除了${label(scene)}${count ? `及 ${count} 个镜头` : ''}`);
}
