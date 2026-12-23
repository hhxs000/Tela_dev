// Shared ground of the op vocabulary: OpError, the op input types, the warn/format machinery and the
// small helpers (str / clamp / filterIds / …) that the per-family files and index.ts (applyOps) use.
// Imports only from core/ids and core/types — nothing from the sibling family files.
import { ID_PATTERN } from '../ids';
import { SHOT_STATUS_LABEL } from '../types';
import type { Block, BlockTypeDef, Character, DurationPreset, Episode, Location, Project, Scene, Shot } from '../types';

export class OpError extends Error {
  constructor(
    message: string,
    public readonly index: number,
  ) {
    super(message);
    this.name = 'OpError';
  }
}

export type BlockInput = Partial<Omit<Block, 'id'>> & { id?: string };
export type ShotInput = Partial<Omit<Shot, 'id' | 'sceneId'>> & { id?: string };
export type SceneInput = Partial<Omit<Scene, 'id' | 'shots'>> & { id?: string; shots?: ShotInput[] };
export type CharacterInput = Partial<Omit<Character, 'id'>> & { id?: string };
export type LocationInput = Partial<Omit<Location, 'id'>> & { id?: string };
export type EpisodeInput = { id?: string; title?: string; synopsis?: string; hook?: string };

/** Patch fields that only accept existing ids — anything else is kept out and reported. */
export type WarnField = 'refs' | 'cast' | 'firstFrame' | 'lastFrame';

const WARN_HINT: Record<WarnField, string> = {
  refs: 'refs 只接受素材 / 人物 / 地点的 id',
  cast: 'cast 只接受人物的 id',
  firstFrame: 'firstFrame 只接受素材的 id',
  lastFrame: 'lastFrame 只接受素材的 id',
};

/** Human-readable lines for ignored values, grouped per field: 已忽略 2 个不存在的引用（…）：「a」、「b」 */
export function formatWarnings(drops: { field: WarnField; value: string }[]): string[] {
  const byField = new Map<WarnField, string[]>();
  for (const d of drops) {
    const list = byField.get(d.field) ?? [];
    list.push(d.value);
    byField.set(d.field, list);
  }
  return [...byField.entries()].map(
    ([field, values]) => `已忽略 ${values.length} 个不存在的引用（${WARN_HINT[field]}）：${values.map((v) => `「${v}」`).join('、')}`,
  );
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
export const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const listOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter(Boolean) : v == null || v === '' ? [] : [str(v)];
export const usableId = (v: unknown): v is string => typeof v === 'string' && ID_PATTERN.test(v);
export const isKnownRef = (p: Project, id: string) => !!(p.assets[id] || p.characters[id] || p.locations[id]);
export const STATUSES = new Set<string>(Object.keys(SHOT_STATUS_LABEL));
export const SHOT_TEXT_FIELDS = [
  'size',
  'angle',
  'movement',
  'visual',
  'dialogue',
  'sfx',
  'music',
  'transition',
  'prompt',
  'negative',
  'notes',
] as const;

/** Throw with a 1-based position so the caller (agent or panel) can point at the offending operation. */
export function fail(index: number, message: string): never {
  throw new OpError(`第 ${index + 1} 个操作：${message}`, index);
}

// ---------------------------------------------------------------------------
// Small helpers shared by the op cases
// ---------------------------------------------------------------------------

/** Keep the lenient behaviour (drop unknown ids) but tell the caller what was ignored. */
export function filterIds(field: WarnField, values: unknown, keep: (id: string) => boolean, warn?: (field: WarnField, value: string) => void): string[] {
  return listOf(values).filter((id) => {
    const ok = keep(id);
    if (!ok) warn?.(field, id);
    return ok;
  });
}

export function applyScenePatch(scene: Scene, patch: Record<string, unknown>): void {
  if (patch.title !== undefined) scene.title = str(patch.title);
  if (patch.setting != null && ['内', '外', '内外'].includes(str(patch.setting))) scene.setting = patch.setting as Scene['setting'];
  if (patch.locationText !== undefined) scene.locationText = str(patch.locationText);
  if (patch.locationId !== undefined) scene.locationId = str(patch.locationId) || undefined;
  if (patch.time !== undefined) scene.time = str(patch.time) || '日';
  if (patch.tag !== undefined) scene.tag = str(patch.tag);
  if (patch.synopsis !== undefined) scene.synopsis = str(patch.synopsis);
}

/** After a character enters the 设定库, re-link dialogue that was written with its plain name. */
export function linkSpeakers(project: Project, character: Character): number {
  const names = new Set([character.name, ...character.aliases].map((n) => n.trim().toLowerCase()).filter(Boolean));
  let linked = 0;
  for (const scene of Object.values(project.scenes)) {
    for (const block of scene.blocks) {
      if (!block.speaker && block.speakerLabel && names.has(block.speakerLabel.trim().toLowerCase())) {
        block.speaker = character.id;
        delete block.speakerLabel;
        linked++;
      }
    }
  }
  return linked;
}

export function removeSceneCascade(p: Project, sceneId: string): void {
  const scene = p.scenes[sceneId];
  if (scene) {
    for (const shotId of scene.shots) delete p.shots[shotId];
    delete p.scenes[sceneId];
  }
  for (const episode of p.episodes) {
    delete episode.layout.nodes[`scene:${sceneId}`];
    delete episode.layout.nodes[`board:${sceneId}`];
    // previz cards are numbered (`previz:<n>`) and carry their bound scene in the box
    for (const [nodeId, box] of Object.entries(episode.layout.nodes)) {
      if (nodeId.startsWith('previz:') && box.sceneId === sceneId) delete episode.layout.nodes[nodeId];
    }
  }
}

/**
 * State of one applyOps run, passed explicitly into every family handler (index.ts builds it once
 * per batch) so the families never reach into module singletons.
 */
export interface OpContext {
  p: Project;
  changes: string[];
  taken: Set<string>;
  splits: Record<string, string>;
  warn: (field: WarnField, value: string) => void;
  blockTypes: BlockTypeDef[];
  presets: DurationPreset[];
  sceneOf: (index: number, id: unknown) => Scene;
  episodeOf: (index: number, id: unknown) => Episode;
  /** insertion position for an `afterXxxId` anchor (see the convention on Op) */
  anchorPos: (index: number, list: unknown[], anchor: unknown, what: string) => number;
  insertAt: <T>(list: T[], item: T, index: number) => void;
  label: (scene: Scene) => string;
  shotSceneLabel: (sceneId: string) => string;
}
