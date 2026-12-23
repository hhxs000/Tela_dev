// Episode ops: add / update / remove_episode (a removed episode takes its scenes, shots and canvas
// nodes with it; at least one episode always remains).
import { createEpisode } from '../defaults';
import { fail, removeSceneCascade, str, usableId } from './shared';
import type { EpisodeInput, OpContext } from './shared';

export function addEpisode(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, anchorPos, insertAt } = ctx;
  const input = (o.episode ?? {}) as EpisodeInput;
  const episode = createEpisode({ title: `第 ${p.episodes.length + 1} 集` });
  if (usableId(input.id) && !p.episodes.some((e) => e.id === input.id)) episode.id = input.id;
  if (input.title) episode.title = str(input.title);
  if (input.synopsis != null) episode.synopsis = str(input.synopsis);
  if (input.hook != null) episode.hook = str(input.hook);
  const at = o.afterId === undefined ? p.episodes.length : anchorPos(index, p.episodes.map((e) => e.id), o.afterId, '集');
  insertAt(p.episodes, episode, at);
  taken.add(episode.id);
  changes.push(`新增「${episode.title}」`);
}

export function updateEpisode(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { changes, episodeOf } = ctx;
  const episode = episodeOf(index, o.id);
  const patch = (o.patch ?? {}) as Record<string, unknown>;
  for (const key of ['title', 'synopsis', 'hook'] as const) {
    if (patch[key] != null) episode[key] = str(patch[key]);
  }
  changes.push(`更新了「${episode.title}」的信息`);
}

export function removeEpisode(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, episodeOf } = ctx;
  if (p.episodes.length <= 1) fail(index, '至少要保留一集');
  const episode = episodeOf(index, o.id);
  const count = episode.scenes.length;
  for (const sceneId of [...episode.scenes]) removeSceneCascade(p, sceneId);
  p.episodes = p.episodes.filter((e) => e !== episode);
  changes.push(`删除了「${episode.title}」及其 ${count} 场戏`);
}
