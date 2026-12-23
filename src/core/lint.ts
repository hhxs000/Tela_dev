// Deterministic lint over a project: script hygiene, storyboard sanity, 设定库 coverage, budget.
// Every message is actionable Chinese and mentions 第 N 场 / 镜头 M so panels can deep-link.
// Pure read-only: nothing here mutates the project.
import {
  castOf,
  dialogueSeconds,
  estimateSceneSeconds,
  isOverLimit,
  locationName,
  orderedScenes,
  round1,
  sceneNumber,
  shotsOf,
} from './selectors';
import type { Block, BlockKind, BlockTypeDef, Project } from './types';

export type Severity = 'error' | 'warning' | 'info';

export interface LintIssue {
  rule: string;
  severity: Severity;
  message: string;
  episodeId?: string;
  sceneId?: string;
  blockId?: string;
  shotId?: string;
}

/** One entry per rule, so panels can show a checklist and offer per-rule toggles. */
export const LINT_RULES: { rule: string; severity: Severity; label: string }[] = [
  { rule: 'scene.heading', severity: 'error', label: '场景标题不全' },
  { rule: 'scene.empty', severity: 'warning', label: '空场景' },
  { rule: 'scene.no_shots', severity: 'info', label: '未分镜' },
  { rule: 'block.dialogue_no_speaker', severity: 'warning', label: '台词缺说话人' },
  { rule: 'block.dialogue_empty', severity: 'error', label: '空台词' },
  { rule: 'block.long_action', severity: 'warning', label: '动作块过长' },
  { rule: 'block.unfilmable', severity: 'warning', label: '不可拍描写' },
  { rule: 'dialogue.too_long_for_clip', severity: 'warning', label: '台词超单镜' },
  { rule: 'shot.over_limit', severity: 'error', label: '镜头超时' },
  { rule: 'shot.no_visual', severity: 'error', label: '镜头无画面' },
  { rule: 'shot.multi_action', severity: 'warning', label: '一镜多事' },
  { rule: 'shot.monotony', severity: 'info', label: '景别重复' },
  { rule: 'shot.no_refs', severity: 'warning', label: '镜头缺参考' },
  { rule: 'shot.dialogue_overflow', severity: 'warning', label: '台词超时长' },
  { rule: 'bible.speaker_unknown', severity: 'info', label: '说话人未入库' },
  { rule: 'bible.location_unknown', severity: 'info', label: '地点未入库' },
  { rule: 'episode.no_hook', severity: 'info', label: '缺集尾钩子' },
  { rule: 'budget.over', severity: 'warning', label: '超出时长目标' },
  { rule: 'budget.under', severity: 'info', label: '未达时长目标' },
];

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const MENTAL_WORDS = /想起|觉得|意识到|心情|回忆起|感到|心想|明白|决定|记得|不知道/;
const SEQUENCE_WORDS = /然后|接着|随后|之后|再|紧接着|同时/;
const LONG_ACTION_CHARS = 120;

export function runLint(project: Project, opts: { blockTypes: BlockTypeDef[]; episodeId?: string }): LintIssue[] {
  const issues: LintIssue[] = [];
  const blockTypes = opts.blockTypes;
  const kindOf = (block: Block): BlockKind => blockTypes.find((t) => t.id === block.type)?.kind ?? 'action';
  const episodes = opts.episodeId ? project.episodes.filter((e) => e.id === opts.episodeId) : project.episodes;
  const cap = project.settings.maxShotSeconds;
  const locationNames = new Set(Object.values(project.locations).map((l) => l.name));

  for (const episode of episodes) {
    const scenes = orderedScenes(project, episode);
    const storyboardStarted = scenes.some((s) => s.shots.length > 0);

    for (const scene of scenes) {
      const where = `第 ${sceneNumber(project, scene)} 场`;
      const base = { episodeId: episode.id, sceneId: scene.id };

      // ---- scene level -----------------------------------------------------
      const location = locationName(project, scene).trim();
      const time = scene.time.trim();
      if (!location || !time) {
        const missing = [location ? '' : '地点', time ? '' : '时间'].filter(Boolean).join('和');
        issues.push({
          rule: 'scene.heading',
          severity: 'error',
          message: `${where}缺少${missing}：补全场景标题（内/外 · 地点 · 时间），导出和生成提示词都要用到。`,
          ...base,
        });
      }
      if (scene.blocks.length === 0) {
        issues.push({ rule: 'scene.empty', severity: 'warning', message: `${where}一个块都没有：先写一个动作或对白。`, ...base });
      }
      if (storyboardStarted && scene.shots.length === 0) {
        issues.push({ rule: 'scene.no_shots', severity: 'info', message: `${where}还没有分镜：其他场次已经开始分镜，把它也拆成镜头吧。`, ...base });
      }
      const locationText = scene.locationText.trim();
      if (locationText && !(scene.locationId && project.locations[scene.locationId]) && !locationNames.has(locationText)) {
        issues.push({
          rule: 'bible.location_unknown',
          severity: 'info',
          message: `${where}的地点「${locationText}」不在设定库：加入设定库可以复用它的氛围与光线。`,
          ...base,
        });
      }

      // ---- script blocks ---------------------------------------------------
      for (const block of scene.blocks) {
        const kind = kindOf(block);
        const text = block.text;
        if (kind === 'dialogue') {
          if (!text.trim()) {
            issues.push({ rule: 'block.dialogue_empty', severity: 'error', message: `${where}有一个空的对白块：补上台词，或删掉这个块。`, blockId: block.id, ...base });
          }
          if (!block.speaker && !block.speakerLabel?.trim()) {
            issues.push({ rule: 'block.dialogue_no_speaker', severity: 'warning', message: `${where}有一句台词没写说话人：给这个块选择角色，或填一个名字。`, blockId: block.id, ...base });
          } else if (!block.speaker && block.speakerLabel) {
            const label = block.speakerLabel.trim();
            const key = label.toLowerCase();
            const known = Object.values(project.characters).some(
              (c) => c.name.toLowerCase() === key || c.aliases.some((a) => a.toLowerCase() === key),
            );
            if (!known) {
              issues.push({
                rule: 'bible.speaker_unknown',
                severity: 'info',
                message: `${where}台词的说话人「${label}」不在设定库：把「${label}」加入设定库，生成时才能锁住形象。`,
                blockId: block.id,
                ...base,
              });
            }
          }
          const need = dialogueSeconds(text, project);
          if (need > cap) {
            issues.push({
              rule: 'dialogue.too_long_for_clip',
              severity: 'warning',
              message: `${where}的一句台词念完约需 ${round1(need)} 秒，超过单镜上限 ${cap} 秒：拆成两个镜头，或缩短台词。`,
              blockId: block.id,
              ...base,
            });
          }
        } else if (kind === 'action' || kind === 'environment') {
          const what = kind === 'environment' ? '环境' : '动作';
          if (text.length > LONG_ACTION_CHARS) {
            issues.push({
              rule: 'block.long_action',
              severity: 'warning',
              message: `${where}有一个 ${text.length} 字的${what}块：拆成两个块（或两个镜头），一行只写一件事。`,
              blockId: block.id,
              ...base,
            });
          }
          const mental = text.match(MENTAL_WORDS);
          if (mental) {
            issues.push({
              rule: 'block.unfilmable',
              severity: 'warning',
              message: `${where}的${what}描写里有「${mental[0]}」这种拍不出来的心理活动：改成看得见、听得见的画面。`,
              blockId: block.id,
              ...base,
            });
          }
        }
      }

      // ---- storyboard ------------------------------------------------------
      const shots = shotsOf(project, scene);
      const cast = castOf(project, scene);
      shots.forEach((shot, index) => {
        const whereShot = `${where}的镜头 ${index + 1}`;
        const baseShot = { ...base, shotId: shot.id };
        if (isOverLimit(project, shot)) {
          issues.push({
            rule: 'shot.over_limit',
            severity: 'error',
            message: `${whereShot}时长 ${round1(shot.duration)} 秒，超过单镜上限 ${cap} 秒：拆分或压缩这个镜头。`,
            ...baseShot,
          });
        }
        if (!shot.visual.trim()) {
          issues.push({ rule: 'shot.no_visual', severity: 'error', message: `${whereShot}没有画面描述：写下这一镜能看见什么。`, ...baseShot });
        }
        const seq = shot.visual.match(SEQUENCE_WORDS);
        if (seq) {
          issues.push({
            rule: 'shot.multi_action',
            severity: 'warning',
            message: `${whereShot}的画面里有「${seq[0]}」：一个镜头只拍一个动作，其余挪到下一镜。`,
            ...baseShot,
          });
        }
        const prev = index > 0 ? shots[index - 1] : undefined;
        if (prev && shot.size && shot.angle && shot.size === prev.size && shot.angle === prev.angle) {
          issues.push({
            rule: 'shot.monotony',
            severity: 'info',
            message: `${whereShot}和上一镜的景别、角度完全相同（${shot.size}＋${shot.angle}）：换个机位，让画面有节奏。`,
            ...baseShot,
          });
        }
        if (cast.length > 0 && shot.refs.length === 0) {
          issues.push({
            rule: 'shot.no_refs',
            severity: 'warning',
            message: `${whereShot}没有任何参考：这场戏有出场人物，把人物或地点加进参考，形象才不会跑。`,
            ...baseShot,
          });
        }
        const spoken = dialogueSeconds(shot.dialogue, project);
        if (spoken > shot.duration) {
          issues.push({
            rule: 'shot.dialogue_overflow',
            severity: 'warning',
            message: `${whereShot}的台词约需 ${round1(spoken)} 秒，超过镜头时长 ${round1(shot.duration)} 秒：加长镜头或精简台词。`,
            ...baseShot,
          });
        }
      });
    }

    if (project.episodes.length > 1 && !episode.hook.trim()) {
      issues.push({
        rule: 'episode.no_hook',
        severity: 'info',
        message: `「${episode.title}」没有结尾钩子：短剧每一集都要停在悬念最强的那一帧。`,
        episodeId: episode.id,
      });
    }
  }

  // ---- budget -------------------------------------------------------------
  const scopeScenes = episodes.flatMap((e) => orderedScenes(project, e));
  const total = round1(scopeScenes.reduce((sum, s) => sum + estimateSceneSeconds(project, s, blockTypes), 0));
  const target = project.settings.targetSeconds;
  const scopeLabel = episodes.length === 1 ? `「${episodes[0].title}」` : '全片';
  if (target > 0 && total > target) {
    issues.push({ rule: 'budget.over', severity: 'warning', message: `${scopeLabel}预计总时长约 ${total} 秒，超出目标 ${target} 秒：删减镜头或压缩台词。` });
  } else if (target >= 30 && total < target * 0.7) {
    issues.push({
      rule: 'budget.under',
      severity: 'info',
      message: `${scopeLabel}预计总时长约 ${total} 秒，只有目标 ${target} 秒的 ${Math.round((total / target) * 100)}%：继续补镜头或剧本。`,
    });
  }

  // severity first; within one severity the generation order (集 → 场 → 块/镜头) is kept.
  return issues.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}
