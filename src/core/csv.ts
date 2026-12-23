// Storyboard CSV with a UTF-8 BOM so Excel opens Chinese text correctly on Windows.
import { locationName } from './selectors';
import { refName } from './selectors';
import { shotsOf } from './selectors';
import { SHOT_STATUS_LABEL } from './types';
import type { Episode, Project } from './types';

export const CSV_BOM = '\uFEFF';

const HEADER = ['集', '场', '标题', '内/外', '地点', '时间', '镜号', '时长(秒)', '景别', '角度', '运镜', '画面', '台词/旁白', '音效', '音乐', '转场', '参考', '首帧', '提示词', '状态', '备注'];

function quote(value: string): string {
  // Excel wants CRLF line endings inside cells; always wrap so commas/quotes survive.
  const text = value.replace(/\r?\n/g, '\r\n');
  return `"${text.replace(/"/g, '""')}"`;
}

function refNames(project: Project, ids: string[]): string {
  return ids
    .map((id) => refName(project, id))
    .filter(Boolean)
    .join('、');
}

/** One row per shot across all episodes; scenes without shots appear as a single empty row. */
export function toStoryboardCsv(project: Project, episodes: Episode[]): string {
  const rows: string[][] = [HEADER];
  episodes.forEach((episode, epIndex) => {
    let sceneNo = 0;
    for (const sceneId of episode.scenes) {
      const scene = project.scenes[sceneId];
      if (!scene) continue;
      sceneNo++;
      const common = [
        episode.title || `第 ${epIndex + 1} 集`,
        String(sceneNo),
        scene.title,
        scene.setting,
        locationName(project, scene),
        scene.time,
      ];
      const shots = shotsOf(project, scene);
      if (!shots.length) {
        rows.push([...common, '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
        continue;
      }
      shots.forEach((shot, i) => {
        rows.push([
          ...common,
          String(i + 1),
          String(shot.duration),
          shot.size,
          shot.angle,
          shot.movement,
          shot.visual,
          shot.dialogue,
          shot.sfx,
          shot.music,
          shot.transition,
          refNames(project, shot.refs),
          shot.firstFrame ? project.assets[shot.firstFrame]?.label || project.assets[shot.firstFrame]?.name || '' : '',
          shot.prompt,
          SHOT_STATUS_LABEL[shot.status],
          shot.notes,
        ]);
      });
    }
  });
  return CSV_BOM + rows.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';
}
