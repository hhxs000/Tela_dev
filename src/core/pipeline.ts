// Pipeline export: one flat JSON of every shot, prompts filled in, references resolved to files.
// This is the hand-off format for downstream render automation (per the storydesk/pipeline@1 schema).
import { SIZE_EN } from './defaults';
import { composeShotPrompt, templateFor } from './prompts';
import { locationName, shotsOf } from './selectors';
import type { BlockTypeDef, Episode, Project } from './types';
import type { Custom } from './types';

export interface PipelineRef {
  kind: 'asset' | 'character' | 'location';
  id: string;
  name: string;
  file?: string;
}

export interface PipelineShot {
  index: number;
  episode: string;
  scene: string;
  sceneNo: number;
  duration: number;
  size: string;
  sizeEn: string;
  angle: string;
  movement: string;
  visual: string;
  dialogue: string;
  sfx: string;
  music: string;
  transition: string;
  prompt: string;
  negative: string;
  status: string;
  refs: PipelineRef[];
  firstFrame?: { id: string; file: string };
  lastFrame?: { id: string; file: string };
}

export interface PipelineFile {
  schema: 'storydesk/pipeline@1';
  title: string;
  aspect: string;
  maxShotSeconds: number;
  fps: 24;
  generatedAt: string;
  shots: PipelineShot[];
}

export type AssetPathFn = (assetId: string) => string;

function refsOf(project: Project, shotRefs: string[], assetPath: AssetPathFn): PipelineRef[] {
  const out: PipelineRef[] = [];
  for (const id of shotRefs) {
    const asset = project.assets[id];
    if (asset) {
      out.push({ kind: 'asset', id, name: asset.label || asset.name, file: assetPath(id) });
      continue;
    }
    const character = project.characters[id];
    if (character) {
      const imageId = character.refs.find((a) => project.assets[a]);
      out.push({ kind: 'character', id, name: character.name, file: imageId ? assetPath(imageId) : undefined });
      continue;
    }
    const location = project.locations[id];
    if (location) {
      const imageId = location.refs.find((a) => project.assets[a]);
      out.push({ kind: 'location', id, name: location.name, file: imageId ? assetPath(imageId) : undefined });
    }
  }
  return out;
}

/**
 * Every shot of the given episodes in story order. `assetPath` turns an asset id into an absolute
 * file path for the machine that will render; prompts fall back to the project's templates.
 */
export function toPipeline(
  project: Project,
  episodes: Episode[],
  blockTypes: BlockTypeDef[],
  assetPath: AssetPathFn,
  custom?: Pick<Custom, 'promptTemplates'>,
): PipelineFile {
  const templates = custom?.promptTemplates ?? { t2v: '', i2v: '' };
  const shots: PipelineShot[] = [];
  let index = 0;
  for (const episode of episodes) {
    let sceneNo = 0;
    for (const sceneId of episode.scenes) {
      const scene = project.scenes[sceneId];
      if (!scene) continue;
      sceneNo++;
      const sceneName = [scene.setting, locationName(project, scene), scene.time].filter(Boolean).join(' ');
      for (const shot of shotsOf(project, scene)) {
        index++;
        const template = templates.t2v || templates.i2v ? templateFor(project, shot, { promptTemplates: templates }) : '';
        const prompt = shot.prompt.trim() || (template ? composeShotPrompt(project, shot, template, blockTypes) : '');
        shots.push({
          index,
          episode: episode.title || `第 ${project.episodes.indexOf(episode) + 1} 集`,
          scene: scene.title || sceneName,
          sceneNo,
          duration: shot.duration,
          size: shot.size,
          sizeEn: SIZE_EN[shot.size] ?? shot.size,
          angle: shot.angle,
          movement: shot.movement,
          visual: shot.visual,
          dialogue: shot.dialogue,
          sfx: shot.sfx,
          music: shot.music,
          transition: shot.transition,
          prompt,
          negative: shot.negative,
          status: shot.status,
          refs: refsOf(project, shot.refs, assetPath),
          firstFrame: shot.firstFrame && project.assets[shot.firstFrame]
            ? { id: shot.firstFrame, file: assetPath(shot.firstFrame) }
            : undefined,
          lastFrame: shot.lastFrame && project.assets[shot.lastFrame]
            ? { id: shot.lastFrame, file: assetPath(shot.lastFrame) }
            : undefined,
        });
      }
    }
  }
  return {
    schema: 'storydesk/pipeline@1',
    title: project.title,
    aspect: project.settings.aspect,
    maxShotSeconds: project.settings.maxShotSeconds,
    fps: 24,
    generatedAt: new Date().toISOString(),
    shots,
  };
}
