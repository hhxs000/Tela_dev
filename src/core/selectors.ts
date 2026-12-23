// Read-only queries over a project: ordering, numbering, durations, casts, totals.
// No mutation happens here — everything that changes a project goes through ops.ts.
import type { Block, BlockTypeDef, Episode, Project, Scene, Shot } from './types';
import { firstLine } from './text';

/**
 * The one rounding for durations and estimates (one decimal). Totals that reach the panel, the agent
 * (overview, lint, exports) or a prompt must never carry float noise like 608.0999999999999.
 */
export const round1 = (n: number): number => Math.round(n * 10) / 10;

export function findBlock(project: Project, blockId: string): { scene: Scene; index: number; block: Block } | null {
  for (const scene of Object.values(project.scenes)) {
    const index = scene.blocks.findIndex((b) => b.id === blockId);
    if (index >= 0) return { scene, index, block: scene.blocks[index] };
  }
  return null;
}

export function episodeOfScene(project: Project, sceneId: string): Episode | undefined {
  return project.episodes.find((e) => e.scenes.includes(sceneId));
}

/** Scenes of an episode in story order (ids pointing nowhere are skipped). */
export function orderedScenes(project: Project, episode: Episode): Scene[] {
  return episode.scenes.map((id) => project.scenes[id]).filter((s): s is Scene => !!s);
}

/** 1-based position of a scene inside its episode; 0 when orphaned. */
export function sceneNumber(project: Project, scene: Scene): number {
  const episode = episodeOfScene(project, scene.id);
  return episode ? episode.scenes.indexOf(scene.id) + 1 : 0;
}

export function shotsOf(project: Project, scene: Scene): Shot[] {
  return scene.shots.map((id) => project.shots[id]).filter((s): s is Shot => !!s);
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
const LATIN_WORD = /[A-Za-z0-9']+/g;

/** How many "字" a line takes to say: CJK characters count 1, a Latin word ≈ 1.6. */
export function spokenChars(text: string): number {
  const cjk = (text.match(CJK) ?? []).length;
  const words = (text.match(LATIN_WORD) ?? []).length;
  return cjk + Math.round(words * 1.6);
}

/** Seconds a spoken line needs at the project's speech rate, padding included. Empty lines take no time. */
export function dialogueSeconds(text: string, project: Project): number {
  const chars = spokenChars(text);
  if (!chars) return 0;
  const { speechRate, padSeconds } = project.settings;
  return round1(chars / speechRate + padSeconds);
}

const TIMED_BLOCK_SECONDS = 2;

/**
 * Runtime of a scene: the storyboard when it has one, otherwise an estimate from the script
 * (dialogue at speech rate, each visual beat ≈ 2 s, transitions 0.5 s).
 */
export function estimateSceneSeconds(project: Project, scene: Scene, blockTypes: BlockTypeDef[]): number {
  if (scene.shots.length) {
    const total = shotsOf(project, scene).reduce((sum, shot) => sum + shot.duration, 0);
    return round1(total);
  }
  let seconds = 0;
  for (const block of scene.blocks) {
    const kind = blockTypes.find((t) => t.id === block.type)?.kind ?? 'action';
    if (kind === 'note' || !block.text.trim()) continue;
    if (kind === 'dialogue') seconds += dialogueSeconds(block.text, project);
    else if (kind === 'transition') seconds += 0.5;
    else if (kind === 'music' || kind === 'sound') continue;
    else seconds += TIMED_BLOCK_SECONDS;
  }
  return round1(seconds);
}

/** One-line visual description of a shot for compact rows and panels. */
export function shotSummary(shot: Shot): string {
  const line = shot.visual
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
  if (line) return line;
  return [shot.size, shot.movement].filter(Boolean).join(' · ') || '未写画面';
}

export function isOverLimit(project: Project, shot: Shot): boolean {
  return shot.duration > project.settings.maxShotSeconds + 1e-6;
}

/** Character ids present in a scene: explicit cast plus every dialogue speaker, in order of appearance. */
export function castOf(project: Project, scene: Scene): string[] {
  const out: string[] = [];
  const push = (id: string | undefined) => {
    if (id && project.characters[id] && !out.includes(id)) out.push(id);
  };
  scene.cast.forEach(push);
  for (const block of scene.blocks) push(block.speaker);
  return out;
}

export function locationName(project: Project, scene: Scene): string {
  return (scene.locationId && project.locations[scene.locationId]?.name) || scene.locationText || '';
}

/** Resolve a reference id to a display name: asset label / asset file name / character name / location name. */
/** One line that stands in for a scene when its card is zoomed out: the synopsis, else the first written block. */
export function sceneSummary(project: Project, scene: Scene): string {
  const synopsis = firstLine(scene.synopsis);
  if (synopsis) return synopsis;
  for (const block of scene.blocks) {
    const text = firstLine(block.text);
    if (!text) continue;
    const speaker = block.speaker ? project.characters[block.speaker]?.name : block.speakerLabel;
    return speaker ? `${speaker}：${text}` : text;
  }
  return scene.shots.length ? `${scene.shots.length} 个镜头，还没写积木` : '还没有内容';
}

export function refName(project: Project, id: string, fallback = ''): string {
  return project.assets[id]?.label || project.assets[id]?.name || project.characters[id]?.name || project.locations[id]?.name || fallback;
}

/** e.g. "第 3 场 · 外 · 南港码头 · 黄昏" (without the number when it is orphaned). */
export function sceneHeading(project: Project, scene: Scene): string {
  const parts = [scene.setting, locationName(project, scene), scene.time].filter(Boolean);
  const no = sceneNumber(project, scene);
  return [no ? `第 ${no} 场` : '', ...parts].filter(Boolean).join(' · ');
}

export interface Totals {
  scenes: number;
  shots: number;
  /** storyboard seconds when a storyboard exists, else the script estimate */
  seconds: number;
  /** shots that break the max-duration rule */
  overLimit: number;
  dialogueChars: number;
}

export function totals(project: Project, scenes: Scene[], blockTypes: BlockTypeDef[]): Totals {
  const out: Totals = { scenes: scenes.length, shots: 0, seconds: 0, overLimit: 0, dialogueChars: 0 };
  for (const scene of scenes) {
    out.seconds += estimateSceneSeconds(project, scene, blockTypes);
    for (const shot of shotsOf(project, scene)) {
      out.shots++;
      if (isOverLimit(project, shot)) out.overLimit++;
    }
    for (const block of scene.blocks) {
      if (blockTypes.find((t) => t.id === block.type)?.kind === 'dialogue') out.dialogueChars += spokenChars(block.text);
    }
  }
  out.seconds = round1(out.seconds);
  return out;
}

export function episodeTotals(project: Project, episode: Episode, blockTypes: BlockTypeDef[]): Totals {
  return totals(project, orderedScenes(project, episode), blockTypes);
}

export function allScenes(project: Project): Scene[] {
  return project.episodes.flatMap((e) => orderedScenes(project, e));
}

/** "95" → "1 分 35 秒"; whole minutes drop the seconds part. */
export function durationLabel(seconds: number): string {
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m && s) return `${m} 分 ${s} 秒`;
  if (m) return `${m} 分钟`;
  return `${s} 秒`;
}

/** asset id → human list of places it is used. */
export function assetUsage(project: Project): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (assetId: string | undefined, where: string) => {
    if (!assetId) return;
    (out[assetId] ??= []).push(where);
  };
  for (const c of Object.values(project.characters)) c.refs.forEach((id) => add(id, `人物「${c.name}」参考图`));
  for (const l of Object.values(project.locations)) l.refs.forEach((id) => add(id, `地点「${l.name}」参考图`));
  for (const scene of Object.values(project.scenes)) {
    const label = sceneHeading(project, scene);
    for (const shot of shotsOf(project, scene)) {
      const where = `${label} · 镜头 ${scene.shots.indexOf(shot.id) + 1}`;
      shot.refs.forEach((id) => add(id, where));
      add(shot.firstFrame, `${where} 首帧`);
      add(shot.lastFrame, `${where} 尾帧`);
    }
  }
  return out;
}

/** Lines of dialogue per character id (and "未命名" for free labels). */
export function dialogueShare(project: Project): { name: string; lines: number; chars: number }[] {
  const map = new Map<string, { name: string; lines: number; chars: number }>();
  for (const scene of Object.values(project.scenes)) {
    for (const block of scene.blocks) {
      const key = block.speaker ?? block.speakerLabel ?? '';
      if (!key || !block.text.trim()) continue;
      const name = block.speaker ? (project.characters[block.speaker]?.name ?? block.speaker) : (block.speakerLabel as string);
      const row = map.get(key) ?? { name, lines: 0, chars: 0 };
      row.lines++;
      row.chars += spokenChars(block.text);
      map.set(key, row);
    }
  }
  return [...map.values()].sort((a, b) => b.chars - a.chars);
}
