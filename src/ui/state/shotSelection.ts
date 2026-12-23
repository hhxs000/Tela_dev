// The shot currently picked on the canvas. Leaf-ish state module: only reads S and core selectors,
// so the board card, the production panel and the table can all share one selection.
import { computed } from '@preact/signals';
import { boardNode, sceneNode } from '../../core/layout';
import { episodeOfScene } from '../../core/selectors';
import type { Scene, Shot } from '../../core/types';
import { setBoardMode } from './boardPrefs';
import { S } from './state';

export interface SelectedShotInfo {
  shot: Shot;
  scene: Scene;
  sceneId: string;
  episodeId: string;
  /** 0-based position inside the scene */
  index: number;
  /** display number such as 1-2 (scene-shot) */
  no: string;
}

export const selectedShot = computed<SelectedShotInfo | null>(() => {
  const project = S.project.value;
  const id = S.selectedShotId.value;
  if (!project || !id) return null;
  const shot = project.shots[id];
  if (!shot) return null;
  const scene = project.scenes[shot.sceneId];
  if (!scene) return null;
  const ep = episodeOfScene(project, scene.id);
  if (!ep) return null;
  const index = scene.shots.indexOf(id);
  const sceneIndex = ep.scenes.indexOf(scene.id);
  if (index < 0 || sceneIndex < 0) return null;
  return { shot, scene, sceneId: scene.id, episodeId: ep.id, index, no: `${sceneIndex + 1}-${index + 1}` };
});

export function selectShot(id: string | null): void {
  S.selectedShotId.value = id;
}

/**
 * 同场定位: bring the selected shot back into view on the canvas — reveal the board card bound to
 * its scene, switch that card to the requested mode and flash its row. Only moves the camera; it
 * never rewrites node positions or adds cards.
 */
let locateNonce = 0;

export function locateShot(shotId: string, opts: { table?: boolean } = {}): void {
  const project = S.project.value;
  if (!project) return;
  const shot = project.shots[shotId];
  if (!shot) return;
  const scene = project.scenes[shot.sceneId];
  if (!scene) return;
  const ep = episodeOfScene(project, scene.id);
  if (!ep) return;
  // switch episode first so selection sync never sees a pick from another episode
  if (S.episodeId.value !== ep.id) S.episodeId.value = ep.id;
  S.selectedShotId.value = shotId;
  const boardId = boardNode(scene.id);
  setBoardMode(boardId, opts.table ? 'table' : 'shots');
  // the canvas has the scene's board card when it exists there, otherwise the scene card itself
  const target = ep.layout.nodes[boardId] ? boardId : sceneNode(scene.id);
  S.view.value = 'canvas';
  S.canvasCommand.value = { type: 'focus', nodeId: target };
  S.focus.value = { episodeId: ep.id, sceneId: scene.id, shotId, nonce: ++locateNonce };
}
