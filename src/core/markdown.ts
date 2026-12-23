// Human-readable mirrors of a project: the screenplay (script.md) and the storyboard table.
// Pure string building only — writing files lives in the server store.
import { shotsOf } from './selectors';
import { locationName, refName, round1, sceneNumber } from './selectors';
import { SHOT_STATUS_LABEL } from './types';
import type { Block, BlockTypeDef, Episode, Project, Scene, Shot } from './types';

function renderBlock(project: Project, block: Block, blockTypes: BlockTypeDef[]): string | null {
  const type = blockTypes.find((t) => t.id === block.type);
  const kind = type?.kind ?? 'custom';
  const label = type?.label ?? block.type;
  const text = block.text.trim();
  if (kind === 'note' || (!text && kind !== 'dialogue')) return null;
  switch (kind) {
    case 'action':
      return text ? `△ ${text}` : null;
    case 'environment':
      return text;
    case 'dialogue': {
      if (!text) return null;
      const name = block.speaker ? (project.characters[block.speaker]?.name ?? block.speaker) : (block.speakerLabel ?? '');
      const aside = block.aside ? `（${block.aside}）` : '';
      return `**${name || '？'}**${aside}：${text}`;
    }
    case 'sound':
      return `🔊 ${text}`;
    case 'music':
    case 'lyric':
      return `♪ ${text}`;
    case 'transition':
      return `—— ${text || '切'} ——`;
    case 'super':
      return `【字卡】${text}`;
    case 'shot':
      return text ? `镜头：${text}` : null;
    default:
      // unknown / user-defined block types
      if (type && type.builtIn) return text;
      return text ? `【${label}】${text}` : null;
  }
}

function sceneHeadline(project: Project, scene: Scene): string {
  const no = sceneNumber(project, scene);
  const parts = [`第 ${no} 场`];
  if (scene.title) parts.push(`「${scene.title}」`);
  const headingBits = [scene.setting, locationName(project, scene), scene.time].filter(Boolean);
  if (headingBits.length) parts.push(headingBits.join(' · '));
  if (scene.tag) parts.push(`（${scene.tag}）`);
  return parts.join(' · ');
}

function sceneBody(project: Project, scene: Scene, blockTypes: BlockTypeDef[]): string[] {
  const lines: string[] = [];
  if (scene.synopsis.trim()) lines.push(`*${scene.synopsis.trim()}*`, '');
  for (const block of scene.blocks) {
    const line = renderBlock(project, block, blockTypes);
    if (line != null) lines.push(line, '');
  }
  return lines;
}

function episodeHead(project: Project, episode: Episode, index: number): string[] {
  const fallback = `第 ${index} 集`;
  const lines = [`## ${episode.title && episode.title !== fallback ? `${fallback} ${episode.title}` : fallback}`, ''];
  if (episode.synopsis.trim()) lines.push(episode.synopsis.trim(), '');
  if (episode.hook.trim()) lines.push(`> 结尾钩子：${episode.hook.trim()}`, '');
  return lines;
}

function projectHead(project: Project): string[] {
  const lines: string[] = [`# ${project.title}`, ''];
  if (project.logline.trim()) lines.push(`> ${project.logline.trim()}`, '');
  const meta = [project.format, project.genre].filter(Boolean).join(' · ');
  if (meta) lines.push(`**${meta}**`, '');
  return lines;
}

/** Readable Chinese screenplay for the given episodes (in order, no ids, notes skipped). */
export function toScriptMarkdown(project: Project, episodes: Episode[], blockTypes: BlockTypeDef[]): string {
  const lines = projectHead(project);
  episodes.forEach((episode, i) => {
    lines.push(...episodeHead(project, episode, i + 1));
    for (const sceneId of episode.scenes) {
      const scene = project.scenes[sceneId];
      if (!scene) continue;
      lines.push(`### ${sceneHeadline(project, scene)}`, '');
      lines.push(...sceneBody(project, scene, blockTypes));
    }
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

/** Same document, but every scene / block line carries an HTML comment with its real id so the agent can edit. */
export function toScriptMarkdownWithIds(project: Project, episodes: Episode[], blockTypes: BlockTypeDef[]): string {
  const lines = projectHead(project);
  episodes.forEach((episode, i) => {
    lines.push(...episodeHead(project, episode, i + 1));
    lines.push(`<!--episode:${episode.id}-->`, '');
    for (const sceneId of episode.scenes) {
      const scene = project.scenes[sceneId];
      if (!scene) continue;
      lines.push(`### ${sceneHeadline(project, scene)} <!--${scene.id}-->`, '');
      if (scene.synopsis.trim()) lines.push(`*${scene.synopsis.trim()}*`, '');
      for (const block of scene.blocks) {
        const line = renderBlock(project, block, blockTypes);
        if (line != null) lines.push(`${line} <!--${block.id}-->`, '');
      }
    }
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || ' ';
}

const STORYBOARD_COLUMNS = ['镜号', '时长', '景别', '角度', '运镜', '画面', '台词/旁白', '音效', '音乐', '转场', '参考', '状态'] as const;

function shotRow(project: Project, shot: Shot, no: number): string[] {
  const names = shot.refs
    .map((id) => refName(project, id))
    .filter(Boolean);
  const first = shot.firstFrame ? refName(project, shot.firstFrame) : '';
  return [
    String(no),
    `${shot.duration}s`,
    shot.size,
    shot.angle,
    shot.movement,
    shot.visual,
    shot.dialogue,
    shot.sfx,
    shot.music,
    shot.transition,
    [...names, first ? `首帧 ${first}` : ''].join('、'),
    SHOT_STATUS_LABEL[shot.status],
  ];
}

/** One markdown table for the episode's storyboard, grouped by scene with subtotals and a total row. */
export function toStoryboardMarkdown(project: Project, episode: Episode): string {
  const lines: string[] = [`# 分镜表 · ${project.title}${episode.title ? `（${episode.title}）` : ''}`, ''];
  let totalShots = 0;
  let totalSeconds = 0;
  let sceneNo = 0;
  for (const sceneId of episode.scenes) {
    const scene = project.scenes[sceneId];
    if (!scene) continue;
    sceneNo++;
    const shots = shotsOf(project, scene);
    const heading = [`第 ${sceneNo} 场`, scene.title ? `「${scene.title}」` : '', scene.setting, locationName(project, scene), scene.time]
      .filter(Boolean)
      .join(' · ');
    lines.push(`## ${heading}`, '');
    if (!shots.length) {
      lines.push('（本场还没有分镜）', '');
      continue;
    }
    lines.push(`| ${STORYBOARD_COLUMNS.join(' | ')} |`, `| ${STORYBOARD_COLUMNS.map(() => '---').join(' | ')} |`);
    let seconds = 0;
    shots.forEach((shot, i) => {
      seconds += shot.duration;
      lines.push(`| ${shotRow(project, shot, i + 1).map(cell).join(' | ')} |`);
    });
    lines.push('', `**小计**：${shots.length} 个镜头 · ${round1(seconds)} 秒`, '');
    totalShots += shots.length;
    totalSeconds += seconds;
  }
  lines.push(`**总计**：${totalShots} 个镜头 · ${round1(totalSeconds)} 秒`, '');
  return lines.join('\n');
}
