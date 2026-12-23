// Metadata for the 12 built-in AI skills. The prompts and execution live in server/skills.ts;
// the panel reads this list to render the 技能 menu, so it must stay dependency-free.

export type SkillScope = 'episode' | 'scene' | 'project';
export type SkillOutput = 'ops' | 'report' | 'mixed';

export interface SkillDef {
  id: string;
  label: string;
  description: string;
  /** what the skill looks at — and what ui picks as its default target */
  scope: SkillScope;
  /** ops = returns operations to apply; report = returns a markdown document; mixed = critique + ops */
  output: SkillOutput;
  /** when true the panel blocks running until the user typed an instruction */
  needsInstruction: boolean;
}

export const SKILLS: SkillDef[] = [
  {
    id: 'normalize',
    label: '剧本规范化',
    description: '把大纲、草稿或纯文本整理成规范 typed 积木块（动作 / 对白 / 环境…），补齐场景标题。',
    scope: 'episode',
    output: 'ops',
    needsInstruction: true,
  },
  {
    id: 'architect',
    label: '故事架构师',
    description: '按三幕式 / 故事圈等框架搭出本集场景骨架（每场一句话简介 + 关键积木块）。',
    scope: 'episode',
    output: 'ops',
    needsInstruction: false,
  },
  {
    id: 'short_drama',
    label: '短剧规划',
    description: '按黄金 3 秒 + 每 10 秒情绪锚点 + 结尾卡点规划或扩写短剧集，可加新集。',
    scope: 'episode',
    output: 'ops',
    needsInstruction: false,
  },
  {
    id: 'scene_doctor',
    label: '场景医生',
    description: '诊断一场戏的节奏、目标与冲突，给出修改意见和可一键应用的重写操作。',
    scope: 'scene',
    output: 'mixed',
    needsInstruction: false,
  },
  {
    id: 'breakdown',
    label: '拆分镜',
    description: '把一场戏拆成镜头：每个视觉节拍一个镜头，时长不超过单镜上限，台词按语速估算。',
    scope: 'scene',
    output: 'ops',
    needsInstruction: false,
  },
  {
    id: 'prompt_writer',
    label: '提示词撰写',
    description: '为每个镜头补全视频生成提示词（正向 / 负向），套用项目模板或按镜头内容重写。',
    scope: 'scene',
    output: 'ops',
    needsInstruction: false,
  },
  {
    id: 'bible',
    label: '连续性圣经',
    description: '通读本集剧本，把出现的人物与地点收进设定库（外形、服装、声音、场景氛围）。',
    scope: 'episode',
    output: 'ops',
    needsInstruction: false,
  },
  {
    id: 'budget',
    label: '时长预算',
    description: '估算每场 / 每集时长与镜头数，对照目标片长给出超支或富余的调整建议。',
    scope: 'episode',
    output: 'report',
    needsInstruction: false,
  },
  {
    id: 'mv_mapper',
    label: 'MV 节拍映射',
    description: '把歌词 / 歌曲段落映射成画面节拍（主歌叙事、副歌快切），生成对应镜头。',
    scope: 'episode',
    output: 'ops',
    needsInstruction: true,
  },
  {
    id: 'audit',
    label: '剧本体检',
    description: '从 32 条标准深入体检本集剧本：钩子、人物动机、场景转换、台词口癖等，输出报告。',
    scope: 'episode',
    output: 'report',
    needsInstruction: false,
  },
  {
    id: 'clip_review',
    label: '成片质检',
    description: '把你观察到的成片问题（穿帮、跳变、节奏）粘进输入框，对照镜头表定位返工镜头。',
    scope: 'scene',
    output: 'report',
    needsInstruction: true,
  },
  {
    id: 'pack',
    label: '分集打包',
    description: '汇总整个项目：按人物 / 场景给出生成排期、镜头数、预估分钟数和缺失参考清单。',
    scope: 'project',
    output: 'report',
    needsInstruction: false,
  },
];

export function skillById(id: string): SkillDef | undefined {
  return SKILLS.find((s) => s.id === id);
}

/** Knowledge files (under skills/storydesk/references/) each skill's system prompt should carry. */
export const SKILL_KNOWLEDGE: Record<string, string[]> = {
  normalize: ['01-screenplay-blocks.md'],
  architect: ['02-story-frameworks.md'],
  short_drama: ['02-story-frameworks.md', '05-ai-video-practice.md'],
  scene_doctor: ['01-screenplay-blocks.md', '04-shot-language.md'],
  breakdown: ['01-screenplay-blocks.md', '04-shot-language.md'],
  prompt_writer: ['04-shot-language.md', '05-ai-video-practice.md'],
  bible: ['01-screenplay-blocks.md'],
  budget: ['03-lint-checklist.md'],
  mv_mapper: ['02-story-frameworks.md', '04-shot-language.md'],
  audit: ['03-lint-checklist.md'],
  clip_review: ['05-ai-video-practice.md'],
  pack: ['05-ai-video-practice.md'],
};

