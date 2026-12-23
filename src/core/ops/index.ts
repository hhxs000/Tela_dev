// Operations: the single vocabulary of changes to a project.
// The panel (every edit), the agent tools (edit_script / edit_storyboard / edit_bible) and AI drafts
// ("apply") all go through applyOps, so validation, side-effects and the change log live in one place.
// This file keeps the public surface (types + applyOps + the AI-batch id remapping) and dispatches
// each op to its family file (project / episodes / scenes / blocks / shots / bible / assets / layout).
import { DEFAULT_BLOCK_TYPES } from '../defaults';
import { ID_PATTERN, idKind, newId } from '../ids';
import type { IdKind } from '../ids';
import type {
  Asset,
  Block,
  BlockTypeDef,
  DurationPreset,
  Episode,
  NodeBox,
  Project,
  Scene,
  ScenePreviz,
  SettingsPatch,
  Shot,
  Viewport,
} from '../types';
import { clamp, fail, formatWarnings, OpError, str } from './shared';
import type {
  BlockInput,
  CharacterInput,
  EpisodeInput,
  LocationInput,
  OpContext,
  SceneInput,
  ShotInput,
  WarnField,
} from './shared';
import { addEpisode, removeEpisode, updateEpisode } from './episodes';
import { addBlock, moveBlock, removeBlock, updateBlock } from './blocks';
import { addScene, moveScene, removeScene, updateScene } from './scenes';
import { addShot, moveShot, removeShot, splitShot, updateShot } from './shots';
import { removeCharacter, removeLocation, upsertCharacter, upsertLocation } from './bible';
import { removeAsset, updateAsset } from './assets';
import { clearPreviz, setPreviz } from './previz';
import { setLayout } from './layout';
import { setProject, setSettings } from './project';

// Re-exported so `core/ops` stays the one import path for the whole vocabulary.
export { OpError, formatWarnings } from './shared';
export type {
  BlockInput,
  CharacterInput,
  EpisodeInput,
  LocationInput,
  OpContext,
  SceneInput,
  ShotInput,
  WarnField,
} from './shared';
export { normalizeBlock, normalizeShot, resolveSpeaker } from './normalize';

export type Op =
  | { op: 'set_project'; patch: { title?: string; logline?: string; genre?: string; format?: string } }
  | { op: 'set_settings'; patch: SettingsPatch }
  | { op: 'add_episode'; afterId?: string; episode?: EpisodeInput }
  | { op: 'update_episode'; id: string; patch: { title?: string; synopsis?: string; hook?: string } }
  | { op: 'remove_episode'; id: string }
  | { op: 'add_scene'; episodeId: string; afterSceneId?: string | null; scene: SceneInput }
  | { op: 'update_scene'; id: string; patch: Partial<Omit<Scene, 'id' | 'shots'>> }
  | { op: 'move_scene'; id: string; episodeId?: string; afterSceneId?: string | null }
  | { op: 'remove_scene'; id: string }
  | { op: 'add_block'; sceneId: string; afterBlockId?: string | null; block: BlockInput }
  | { op: 'update_block'; id: string; sceneId?: string; patch: Partial<Omit<Block, 'id'>> }
  | { op: 'move_block'; id: string; toSceneId?: string; afterBlockId?: string | null }
  | { op: 'remove_block'; id: string; sceneId?: string }
  | { op: 'add_shot'; sceneId: string; afterShotId?: string | null; shot: ShotInput }
  | { op: 'update_shot'; id: string; patch: Partial<Omit<Shot, 'id' | 'sceneId'>> }
  | { op: 'move_shot'; id: string; toSceneId?: string; afterShotId?: string | null }
  | { op: 'remove_shot'; id: string }
  | { op: 'split_shot'; id: string; atSeconds: number }
  | { op: 'upsert_character'; character: CharacterInput }
  | { op: 'remove_character'; id: string }
  | { op: 'upsert_location'; location: LocationInput }
  | { op: 'remove_location'; id: string }
  | { op: 'update_asset'; id: string; patch: Partial<Pick<Asset, 'label' | 'tags'>> }
  | { op: 'remove_asset'; id: string }
  | { op: 'set_previz'; sceneId: string; previz: ScenePreviz }
  | { op: 'clear_previz'; sceneId: string }
  | { op: 'set_layout'; episodeId: string; nodes?: Record<string, Partial<NodeBox> | null>; viewport?: Viewport };

export interface ApplyOptions {
  blockTypes?: BlockTypeDef[];
  presets?: DurationPreset[];
  /** told about every value applyOps ignored because it is not an existing id (refs / cast / frames) */
  warn?: (field: WarnField, value: string) => void;
}

export interface OpResult {
  project: Project;
  /** human-readable summary lines, e.g. "新增「第 1 集」第 3 场「码头」（含 4 个镜头）" */
  changes: string[];
  /** values that were dropped because they are not an existing id, one formatted line per field */
  warnings: string[];
  /** only when a shot was split: first-half id → the new second-half id */
  splits?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// applyOps
// ---------------------------------------------------------------------------

export function applyOps(project: Project, ops: unknown[], options: ApplyOptions = {}): OpResult {
  if (!Array.isArray(ops)) throw new OpError('操作列表必须是数组', -1);
  const blockTypes = options.blockTypes ?? DEFAULT_BLOCK_TYPES;
  const presets = options.presets ?? [];
  const p: Project = structuredClone(project);
  const changes: string[] = [];
  const taken = new Set<string>();
  /** ids-only patch fields silently drop unknown values; they are collected and reported instead */
  const drops: { field: WarnField; value: string }[] = [];
  const warn: (field: WarnField, value: string) => void = (field, value) => {
    drops.push({ field, value });
    options.warn?.(field, value);
  };
  const splits: Record<string, string> = {};

  const sceneOf = (index: number, id: unknown): Scene => {
    const scene = p.scenes[str(id)];
    if (!scene) fail(index, `找不到场景 ${str(id)}`);
    return scene;
  };
  const episodeOf = (index: number, id: unknown): Episode => {
    const episode = p.episodes.find((e) => e.id === id);
    if (!episode) fail(index, `找不到集 ${str(id)}`);
    return episode;
  };
  /** insertion position for an `afterXxxId` anchor (see the convention on Op) */
  const anchorPos = (index: number, list: unknown[], anchor: unknown, what: string): number => {
    if (anchor === undefined) return list.length;
    if (anchor === null) return 0;
    const i = list.indexOf(anchor);
    if (i < 0) fail(index, `找不到${what} ${str(anchor)}`);
    return i + 1;
  };
  const insertAt = <T>(list: T[], item: T, index: number) => list.splice(clamp(index, 0, list.length), 0, item);
  const label = (scene: Scene) => sceneLabel(p, scene);
  const shotSceneLabel = (sceneId: string) => {
    const scene = p.scenes[sceneId];
    return scene ? label(scene) : '场景';
  };
  const ctx: OpContext = { p, changes, taken, splits, warn, blockTypes, presets, sceneOf, episodeOf, anchorPos, insertAt, label, shotSceneLabel };

  ops.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') fail(index, '不是合法的操作对象');
    const o = raw as Record<string, unknown>;
    switch (o.op) {
      case 'set_project': return setProject(o, index, ctx);
      case 'set_settings': return setSettings(o, index, ctx);
      case 'add_episode': return addEpisode(o, index, ctx);
      case 'update_episode': return updateEpisode(o, index, ctx);
      case 'remove_episode': return removeEpisode(o, index, ctx);
      case 'add_scene': return addScene(o, index, ctx);
      case 'update_scene': return updateScene(o, index, ctx);
      case 'move_scene': return moveScene(o, index, ctx);
      case 'remove_scene': return removeScene(o, index, ctx);
      case 'add_block': return addBlock(o, index, ctx);
      case 'update_block': return updateBlock(o, index, ctx);
      case 'move_block': return moveBlock(o, index, ctx);
      case 'remove_block': return removeBlock(o, index, ctx);
      case 'add_shot': return addShot(o, index, ctx);
      case 'update_shot': return updateShot(o, index, ctx);
      case 'move_shot': return moveShot(o, index, ctx);
      case 'remove_shot': return removeShot(o, index, ctx);
      case 'split_shot': return splitShot(o, index, ctx);
      case 'upsert_character': return upsertCharacter(o, index, ctx);
      case 'remove_character': return removeCharacter(o, index, ctx);
      case 'upsert_location': return upsertLocation(o, index, ctx);
      case 'remove_location': return removeLocation(o, index, ctx);
      case 'update_asset': return updateAsset(o, index, ctx);
      case 'remove_asset': return removeAsset(o, index, ctx);
      case 'set_previz': return setPreviz(o, index, ctx);
      case 'clear_previz': return clearPreviz(o, index, ctx);
      case 'set_layout': return setLayout(o, index, ctx);
      default:
        fail(index, `未知操作 ${str(o.op)}`);
    }
  });

  p.updatedAt = new Date().toISOString();
  p.revision = project.revision + 1;
  return { project: p, changes, warnings: formatWarnings(drops), ...(Object.keys(splits).length ? { splits } : {}) };
}

function sceneLabel(p: Project, scene: Scene): string {
  const owner = p.episodes.find((e) => e.scenes.includes(scene.id));
  const no = owner ? owner.scenes.indexOf(scene.id) + 1 : 0;
  const title = scene.title ? `「${scene.title}」` : '';
  if (!owner) return `场景 ${scene.id}`;
  return `「${owner.title}」第 ${no} 场${title}`;
}

// ---------------------------------------------------------------------------
// AI batches: remap invented ids consistently
// ---------------------------------------------------------------------------

/** Every entity id that currently exists in the project. */
export function allIds(project: Project): Set<string> {
  const ids = new Set<string>([project.id]);
  for (const e of project.episodes) ids.add(e.id);
  for (const id of Object.keys(project.characters)) ids.add(id);
  for (const id of Object.keys(project.locations)) ids.add(id);
  for (const id of Object.keys(project.assets)) ids.add(id);
  for (const [id, scene] of Object.entries(project.scenes)) {
    ids.add(id);
    for (const b of scene.blocks) ids.add(b.id);
    for (const s of scene.shots) ids.add(s);
  }
  return ids;
}

const KIND_BY_FIELD: Record<string, IdKind> = {
  episodeId: 'episode',
  afterId: 'episode',
  sceneId: 'scene',
  afterSceneId: 'scene',
  toSceneId: 'scene',
  speaker: 'character',
  blockId: 'block',
  afterBlockId: 'block',
  shotId: 'shot',
  afterShotId: 'shot',
  firstFrame: 'asset',
  lastFrame: 'asset',
};

/** What an entity sits under in an op: block / blocks, shot / shots, scene / scenes, character … */
const KIND_BY_ENTITY: Record<string, IdKind> = {
  block: 'block',
  blocks: 'block',
  shot: 'shot',
  shots: 'shot',
  scene: 'scene',
  scenes: 'scene',
  character: 'character',
  location: 'location',
  asset: 'asset',
  episode: 'episode',
};

/** An identifier-like name an agent might make up for a new entity: b_live_test, opening, shot-1. */
const INVENTED_ID = /^[A-Za-z][A-Za-z0-9_-]{1,63}$/;

/**
 * AI drafts invent ids (sc_ai01, b_x1, opening …). Any id that does not exist yet is replaced by a
 * fresh real id — the same replacement everywhere in the batch — so references inside the draft
 * (shots → scene, dialogue → speaker) keep working once it is applied. Returns the map so callers
 * can tell the agent which id its name became, and remember it for later batches.
 */
export function remapUnknownIdsWithMap(project: Project, ops: unknown[]): { ops: unknown[]; ids: Record<string, string> } {
  const known = allIds(project);
  const map = new Map<string, string>();
  const walk = (value: unknown, parent: Record<string, unknown> | undefined, key: string, parentKey: string): unknown => {
    if (typeof value === 'string') {
      const earlier = map.get(value);
      if (earlier) return earlier;
      if (known.has(value)) return value;
      // a top-level op `id` points at something that must already exist: an unknown one is left alone so the
      // error names it (a name invented in an earlier batch has already been translated by the caller)
      if (key === 'id' && parent?.op !== undefined) return value;
      // an entity's own id may be any name; references keep the strict id shape so free text such as a
      // speaker name is never mistaken for an id
      const ownId = key === 'id';
      if (ownId ? !INVENTED_ID.test(value) : !(ID_PATTERN.test(value) && idKind(value))) return value;
      const fresh = newId(ownId ? (KIND_BY_ENTITY[parentKey] ?? idKind(value) ?? 'scene') : (KIND_BY_FIELD[key] ?? idKind(value) ?? 'scene'));
      map.set(value, fresh);
      known.add(fresh);
      return fresh;
    }
    if (Array.isArray(value)) return value.map((v) => walk(v, parent, key, parentKey));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = walk(v, value as Record<string, unknown>, k, key);
      return out;
    }
    return value;
  };
  return { ops: ops.map((op) => walk(op, undefined, '', '')), ids: Object.fromEntries(map) };
}

export function remapUnknownIds(project: Project, ops: unknown[]): unknown[] {
  return remapUnknownIdsWithMap(project, ops).ops;
}

/**
 * Replace every string that is an alias — an id the agent invented in an earlier batch, since saved
 * under its real id — with that real id, so "remove the block I just added" works without the agent
 * having to remember which id it was given.
 */
export function applyIdAliases(ops: unknown[], aliases: Map<string, string>): unknown[] {
  if (!aliases.size) return ops;
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return aliases.get(value) ?? value;
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = walk(v);
      return out;
    }
    return value;
  };
  return ops.map(walk);
}
