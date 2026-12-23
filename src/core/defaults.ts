// Built-in defaults: block types, storyboard columns, duration presets, vocabulary, prompt templates,
// story frameworks, and factory functions for every entity. Everything here is user-editable in 自定义中心
// except the factories.
import { newId } from './ids';
import { SCHEMA_VERSION } from './types';
import type {
  Block,
  BlockTypeDef,
  Character,
  ColumnDef,
  Custom,
  DurationPreset,
  Episode,
  FrameworkDef,
  Location,
  Project,
  ProjectSettings,
  Scene,
  Shot,
} from './types';

/** The palette (Apple's system colours) — the same values as --kind-* in tokens.css. */
export const PALETTE = {
  /** places, and what the camera sees */
  picture: '#30b0c7',
  /** characters, and words said or shown */
  people: '#ff2d55',
  /** sound and music */
  sound: '#ff9500',
  /** the console and the ✧ buttons only */
  ai: '#af52de',
  /** transitions, scene / storyboard cards, time and setting */
  neutral: '#8e8e93',
} as const;

export const DEFAULT_BLOCK_TYPES: BlockTypeDef[] = [
  { id: 'action', label: '动作', kind: 'action', color: PALETTE.picture, builtIn: true, hint: '镜头看得到的动作与画面，一行一件事' },
  { id: 'environment', label: '环境', kind: 'environment', color: PALETTE.picture, builtIn: true, hint: '这场戏的场景氛围、光线、天气' },
  { id: 'dialogue', label: '对白', kind: 'dialogue', color: PALETTE.people, builtIn: true, hint: '某人说的一句话' },
  { id: 'transition', label: '转场', kind: 'transition', color: PALETTE.neutral, builtIn: true, hint: '硬切 / 叠化 / 淡出…' },
  { id: 'sound', label: '声音', kind: 'sound', color: PALETTE.sound, builtIn: true, hint: '音效、环境声' },
  { id: 'music', label: '音乐', kind: 'music', color: PALETTE.sound, builtIn: true, hint: '配乐提示 ♪' },
  { id: 'lyric', label: '歌词', kind: 'lyric', color: PALETTE.people, builtIn: true, hint: 'MV / 歌曲字幕' },
  { id: 'super', label: '字卡', kind: 'super', color: PALETTE.people, builtIn: true, hint: '字幕、标题、地点字卡' },
  { id: 'shot', label: '镜头', kind: 'shot', color: PALETTE.picture, builtIn: true, hint: '给导演的镜头指示' },
  { id: 'note', label: '备注', kind: 'note', color: PALETTE.neutral, builtIn: true, hint: '只给自己看，不导出' },
];

/** What the built-in types wore before the palette. A saved type still in it never had its colour picked on purpose, so it follows the default again. */
const PRE_PALETTE_COLORS: Record<string, string> = {
  action: '#49596d',
  environment: '#107461',
  dialogue: '#215eb5',
  transition: '#ad3b63',
  sound: '#975b03',
  music: '#6d4fc4',
  lyric: '#b03a8c',
  super: '#0b7fa8',
  shot: '#4a4fa8',
  note: '#6e6e73',
};

/** Saved block types with a built-in's pre-palette colour swapped for the current one; a colour the user chose stays. */
export function withCurrentBlockColors(saved: BlockTypeDef[] | undefined): BlockTypeDef[] | undefined {
  if (!saved) return saved;
  return saved.map((t) => {
    const def = DEFAULT_BLOCK_TYPES.find((d) => d.id === t.id);
    return def && PRE_PALETTE_COLORS[t.id]?.toLowerCase() === t.color?.trim().toLowerCase() ? { ...t, color: def.color } : t;
  });
}

export const DEFAULT_COLUMNS: ColumnDef[] = [
  { id: 'no', label: '镜号', width: 48, on: false },
  { id: 'duration', label: '时长(秒)', width: 68, on: true },
  { id: 'size', label: '景别', width: 84, on: true },
  { id: 'angle', label: '角度', width: 84, on: false },
  { id: 'movement', label: '运镜', width: 108, on: true },
  { id: 'visual', label: '画面', width: 200, on: true },
  { id: 'dialogue', label: '台词 / 旁白', width: 140, on: true },
  { id: 'sfx', label: '音效', width: 84, on: true },
  { id: 'music', label: '音乐', width: 96, on: false },
  { id: 'transition', label: '转场', width: 84, on: false },
  { id: 'refs', label: '参考', width: 84, on: true },
  { id: 'firstFrame', label: '首帧', width: 84, on: true },
  { id: 'prompt', label: '提示词', width: 220, on: false },
  { id: 'status', label: '状态', width: 84, on: true },
  { id: 'notes', label: '备注', width: 140, on: false },
];

/** Max clip length by target model. These move fast in the market — keep them editable. */
export const DEFAULT_PRESETS: DurationPreset[] = [
  { id: 'wan22', label: 'Wan 2.2（5B / A14B）', seconds: 5, note: '单镜 5 秒，720p' },
  { id: 'h3-6', label: 'MiniMax H3 · 6 秒', seconds: 6, note: '本机 H3 的常用档' },
  { id: 'h3-10', label: 'MiniMax H3 · 10 秒', seconds: 10, note: '' },
  { id: 'h3-15', label: 'MiniMax H3 · 15 秒', seconds: 15, note: '接口上限' },
  { id: 'kling-5', label: 'Kling · 5 秒', seconds: 5, note: '' },
  { id: 'kling-10', label: 'Kling · 10 秒', seconds: 10, note: '' },
  { id: 'sora', label: 'Sora 2 · 20 秒', seconds: 20, note: '' },
  { id: 'custom', label: '自定义', seconds: 8, note: '按你的模型填' },
];

export const DEFAULT_PRESET_ID = 'wan22';

export const DEFAULT_VOCAB = {
  sizes: ['大远景', '远景', '全景', '中景', '中近景', '近景', '特写', '大特写'],
  angles: ['平拍', '俯拍', '仰拍', '过肩', '主观', '顶视', '斜角'],
  movements: ['固定', '缓慢推近', '缓慢拉远', '摇镜', '俯仰摇', '横移', '升降', '跟拍', '手持', '环绕', '变焦', '甩镜', '变焦点'],
  transitions: ['硬切', '叠化', '淡入', '淡出', '黑场', '白闪', '匹配剪辑'],
  times: ['日', '夜', '晨', '黄昏', '深夜'],
};

/** 景别中文 → 英文缩写, used when composing video prompts. */
export const SIZE_EN: Record<string, string> = {
  大远景: 'extreme long shot',
  远景: 'long shot',
  全景: 'full shot',
  中景: 'medium shot',
  中近景: 'medium close-up',
  近景: 'close-up',
  特写: 'close-up',
  大特写: 'extreme close-up',
};

export const DEFAULT_PROMPT_TEMPLATES = {
  t2v: '{{movement}}，{{sizeEn}}，{{angle}}。{{looks}}。{{visual}}场景：{{location}}。{{audio}}画幅 {{aspect}}。',
  i2v: '保持画面中人物与场景和参考图完全一致。运动：{{visualShort}}镜头：{{movement}}，{{sizeEn}}。声音：{{audio}}',
};

export const DEFAULT_FRAMEWORKS: FrameworkDef[] = [
  {
    id: 'three_act',
    label: '三幕式',
    description: '建置 / 对抗 / 结局。长片、十分钟以上短片的标准骨架。',
    beats: [
      { name: '第一幕 · 建置', percent: 25, hint: '交代人物、世界与欲望，结尾出现催化事件' },
      { name: '第二幕 · 对抗', percent: 60, hint: '障碍升级，中点反转，一切尽失' },
      { name: '第三幕 · 结局', percent: 15, hint: '最终对决与新的常态' },
    ],
  },
  {
    id: 'save_the_cat',
    label: 'Save the Cat 15 拍',
    description: ' Blake Snyder 的 15 个节拍，按片长百分比落位。',
    beats: [
      { name: '开场画面', percent: 1, hint: '定调的第一印象' },
      { name: '主题陈述', percent: 4, hint: '一句话点出主题' },
      { name: '铺垫', percent: 6, hint: '人物、缺陷、需要' },
      { name: '催化事件', percent: 4, hint: '打破日常的那件事' },
      { name: '争执', percent: 6, hint: '要不要走' },
      { name: '进入第二幕', percent: 2, hint: '做出选择' },
      { name: 'B 故事', percent: 5, hint: '常常是爱情线' },
      { name: '玩乐时光', percent: 12, hint: '兑现海报承诺' },
      { name: '中点', percent: 10, hint: '假胜利或假失败' },
      { name: '坏蛋逼近', percent: 10, hint: '内外压力同时收紧' },
      { name: '一切尽失', percent: 5, hint: '死亡的气息' },
      { name: '灵魂黑夜', percent: 7, hint: '最黑暗的领悟' },
      { name: '进入第三幕', percent: 3, hint: '找到答案' },
      { name: '结局', percent: 12, hint: '消化主题' },
      { name: '终场画面', percent: 8, hint: '与开场对照' },
    ],
  },
  {
    id: 'story_circle',
    label: '故事圈（Dan Harmon）',
    description: '8 步角色循环，适合单集、MV、单主角短片。',
    beats: [
      { name: '1 你', percent: 12.5, hint: '舒适区' },
      { name: '2 需要', percent: 12.5, hint: '想要什么' },
      { name: '3 出发', percent: 12.5, hint: '进入陌生世界' },
      { name: '4 探索', percent: 12.5, hint: '适应新环境' },
      { name: '5 找到', percent: 12.5, hint: '得到想要的' },
      { name: '6 付出', percent: 12.5, hint: '付出沉重代价' },
      { name: '7 回归', percent: 12.5, hint: '回到熟悉的世界' },
      { name: '8 改变', percent: 12.5, hint: '已脱胎换骨' },
    ],
  },
  {
    id: 'short_drama',
    label: '短剧单集',
    description: '黄金 3 秒钩子 + 每 10 秒一个情绪锚点 + 结尾卡点。',
    beats: [
      { name: '黄金 3 秒', percent: 5, hint: '开场即冲突或悬念' },
      { name: '建置', percent: 15, hint: '最少信息交代人物关系' },
      { name: '升级', percent: 35, hint: '每 10 秒一个情绪锚点' },
      { name: '反转', percent: 25, hint: '本集最大反转' },
      { name: '卡点钩子', percent: 20, hint: '停在悬念最强的那一帧' },
    ],
  },
  {
    id: 'mv',
    label: 'MV / PV',
    description: '按歌曲段落分镜，副歌落在重拍上。',
    beats: [
      { name: '前奏', percent: 10, hint: '氛围与人物亮相' },
      { name: '主歌', percent: 30, hint: '叙事线' },
      { name: '副歌', percent: 25, hint: '每 2–4 秒一个画面' },
      { name: '桥段', percent: 15, hint: '情绪反转' },
      { name: '尾声', percent: 20, hint: '呼应开头' },
    ],
  },
];

export function defaultCustom(): Custom {
  return {
    blockTypes: structuredClone(DEFAULT_BLOCK_TYPES),
    columns: structuredClone(DEFAULT_COLUMNS),
    presets: structuredClone(DEFAULT_PRESETS),
    vocab: structuredClone(DEFAULT_VOCAB),
    promptTemplates: { ...DEFAULT_PROMPT_TEMPLATES },
    frameworks: structuredClone(DEFAULT_FRAMEWORKS),
  };
}

export function defaultSettings(): ProjectSettings {
  return {
    presetId: DEFAULT_PRESET_ID,
    maxShotSeconds: DEFAULT_PRESETS[0].seconds,
    speechRate: 4,
    padSeconds: 0.5,
    targetSeconds: 60,
    aspect: '16:9',
  };
}

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

export function createBlock(type = 'action', text = '', extra: Partial<Block> = {}): Block {
  return { id: newId('block'), type, text, ...extra };
}

export function createShot(sceneId: string, extra: Partial<Shot> = {}): Shot {
  return {
    id: newId('shot'),
    sceneId,
    duration: 5,
    size: '',
    angle: '',
    movement: '固定',
    visual: '',
    dialogue: '',
    sfx: '',
    music: '',
    transition: '硬切',
    prompt: '',
    negative: '',
    refs: [],
    status: 'draft',
    notes: '',
    ...extra,
  };
}

export function createScene(extra: Partial<Scene> = {}): Scene {
  return {
    id: newId('scene'),
    title: '',
    setting: '内',
    locationText: '',
    time: '日',
    tag: '',
    synopsis: '',
    cast: [],
    blocks: [createBlock('action')],
    shots: [],
    ...extra,
  };
}

export function createEpisode(extra: Partial<Episode> = {}): Episode {
  return {
    id: newId('episode'),
    title: '第 1 集',
    synopsis: '',
    hook: '',
    scenes: [],
    layout: { nodes: {}, viewport: { x: 60, y: 40, zoom: 1 } },
    ...extra,
  };
}

export function createCharacter(extra: Partial<Character> = {}): Character {
  return { id: newId('character'), name: '', aliases: [], look: '', wardrobe: '', personality: '', voice: '', refs: [], ...extra };
}

export function createLocation(extra: Partial<Location> = {}): Location {
  return { id: newId('location'), name: '', look: '', mood: '', refs: [], ...extra };
}

/** A brand-new project: one episode holding one empty scene, plus a 创作台 card next to it. */
export function createProject(title: string): Project {
  const episode = createEpisode();
  const scene = createScene();
  episode.scenes = [scene.id];
  episode.layout.nodes = {
    [`scene:${scene.id}`]: { x: 60, y: 40, w: 400 },
    'console:1': { x: 520, y: 40, w: 400 },
  };
  const now = new Date().toISOString();
  return {
    schema: SCHEMA_VERSION,
    id: newId('project'),
    title,
    createdAt: now,
    updatedAt: now,
    revision: 0,
    logline: '',
    genre: '',
    format: '短剧',
    settings: defaultSettings(),
    characters: {},
    locations: {},
    assets: {},
    scenes: { [scene.id]: scene },
    shots: {},
    episodes: [episode],
  };
}
