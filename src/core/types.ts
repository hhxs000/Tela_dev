// StoryDesk domain model (schema v1).
// Pure types only: shared by the server (file storage, agent tools), the panel UI and exports.

export const SCHEMA_VERSION = 1 as const;

/** Hard bounds for a shot's duration in seconds; the project's own cap can only be lower. */
export const MIN_SHOT_SECONDS = 0.5;
export const MAX_SHOT_SECONDS = 600;

/** 内 / 外 / 内外 — the INT / EXT / INT-EXT of a scene heading. */
export type Setting = '内' | '外' | '内外';

/**
 * Behaviour class of a block type. Users can define extra block types in 自定义中心;
 * every custom type still sits on one of these kinds so exports know how to serialise it.
 */
export type BlockKind =
  | 'action' // 动作 / 画面 (△)
  | 'environment' // 环境描写
  | 'dialogue' // 对白 (has speaker + aside)
  | 'transition' // 转场
  | 'sound' // 音效
  | 'music' // 音乐 / 配乐 (♪)
  | 'lyric' // 歌词
  | 'super' // 字幕 / 字卡
  | 'shot' // 镜头指示
  | 'note' // 备注 (never exported to the screenplay)
  | 'custom';

export interface BlockTypeDef {
  id: string;
  label: string;
  kind: BlockKind;
  /** any CSS color; the tint of the block's type capsule (ink.ts derives the text colour from it) */
  color: string;
  builtIn: boolean;
  /** one-line hint shown in the type picker */
  hint?: string;
}

/** One building block of a scene. `type` refers to a BlockTypeDef id. */
export interface Block {
  id: string;
  type: string;
  text: string;
  /** character id when the speaker is in the 设定库 */
  speaker?: string;
  /** free-text speaker name when it is not (AI drafts often use plain names) */
  speakerLabel?: string;
  /** 括注 / 情绪提示 */
  aside?: string;
  /** private note, not exported */
  note?: string;
}

export type ShotStatus = 'draft' | 'ready' | 'generating' | 'done' | 'rework';

export const SHOT_STATUS_LABEL: Record<ShotStatus, string> = {
  draft: '待生成',
  ready: '就绪',
  generating: '生成中',
  done: '已生成',
  rework: '需返工',
};

/** One generated clip. Always belongs to a scene; order is `scene.shots`. */
export interface Shot {
  id: string;
  sceneId: string;
  /** seconds; must not exceed settings.maxShotSeconds */
  duration: number;
  /** 景别 e.g. 特写 / CU */
  size: string;
  /** 角度 e.g. 俯拍 / 低角度 */
  angle: string;
  /** 运镜 e.g. 缓慢推近 / 跟拍 */
  movement: string;
  /** 画面内容 — what we see */
  visual: string;
  /** 台词 / 旁白 text spoken or heard in this shot */
  dialogue: string;
  /** when the dialogue comes from a script block */
  dialogueBlockId?: string;
  /** 音效 */
  sfx: string;
  /** 音乐 */
  music: string;
  /** 转场 into the next shot */
  transition: string;
  /** final video prompt (generated from the template or written by hand) */
  prompt: string;
  /** negative prompt */
  negative: string;
  /** asset ids / character ids / location ids used as references */
  refs: string[];
  /** asset ids for first / last frame (I2V, FL2V) */
  firstFrame?: string;
  lastFrame?: string;
  status: ShotStatus;
  notes: string;
}

export interface Scene {
  id: string;
  /** optional short title, e.g. 码头诀别 */
  title: string;
  setting: Setting;
  locationId?: string;
  /** free text location (used when it is not in the 设定库) */
  locationText: string;
  /** 日 / 夜 / 晨 / 黄昏 … */
  time: string;
  /** 闪回 / 梦境 / 想象 … */
  tag: string;
  synopsis: string;
  /** character ids that appear (explicit; dialogue speakers are derived too) */
  cast: string[];
  /** asset ids used as the look reference for this scene (set, mood, lighting) */
  refs?: string[];
  /** current white-model previz of this scene (imported from `previz/<sceneId>/`, written by the agent) */
  previz?: ScenePreviz;
  blocks: Block[];
  /** ordered shot ids */
  shots: string[];
}

export const PREVIZ_SCHEMA = 'storydesk.previz@1' as const;

/** Three coordinates in meters (Blender: Z up). */
export type PrevizVec3 = [number, number, number];

/** One camera / target key of a shot's move; frame numbers are 1-based at the manifest fps. */
export interface PrevizKey {
  frame: number;
  position: PrevizVec3;
}

/** A stand-in mannequin placed for a character in the blockout. */
export interface PrevizActor {
  characterId?: string;
  name: string;
  proxy?: string;
}

/** The shot fields as they were when this previz was rendered (drift = current shot differs). */
export interface PrevizShotSnapshot {
  size: string;
  angle: string;
  movement: string;
  duration: number;
  visual: string;
}

/** One shot's previz outputs. Asset ids point at `project.assets`; `files` keeps the source names. */
export interface PrevizShot {
  shotId: string;
  snapshot: PrevizShotSnapshot;
  /** asset id of the previs video (mp4) */
  video?: string;
  /** asset ids of the first / last keyframe stills (png) */
  firstFrame?: string;
  lastFrame?: string;
  /** original file names inside `previz/<sceneId>/` */
  files?: { video?: string; firstFrame?: string; lastFrame?: string };
  lens?: number;
  actors?: PrevizActor[];
  cameraKeys?: PrevizKey[];
  targetKeys?: PrevizKey[];
  renderedAt?: string;
}

export interface PrevizBlockout {
  kind?: string;
  script?: string;
  blend?: string;
  scale?: string;
  upAxis?: string;
}

/** Where the sources of a scene's previz live, relative to the project folder. */
export interface PrevizSource {
  dir?: string;
  manifest?: string;
  script?: string;
  blend?: string;
}

export interface ScenePreviz {
  schema: typeof PREVIZ_SCHEMA;
  updatedAt: string;
  fps?: number;
  resolution?: [number, number];
  keyframeResolution?: [number, number];
  blockout?: PrevizBlockout;
  source?: PrevizSource;
  notes?: string;
  /** keyed by shotId (only shots of this scene) */
  shots: Record<string, PrevizShot>;
}

export type Viewport = { x: number; y: number; zoom: number };

/** Position and size of one card on the canvas. Node ids look like `scene:<id>`, `board:<sceneId|episode>`, `note:<id>` … */
export interface NodeBox {
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** note cards only */
  text?: string;
  /** board cards: which scene they show (absent = whole episode); previz cards: the bound scene */
  sceneId?: string;
}

export interface Layout {
  nodes: Record<string, NodeBox>;
  viewport?: Viewport;
}

export interface Episode {
  id: string;
  title: string;
  synopsis: string;
  /** the hook this episode ends on (短剧: every episode must end on one) */
  hook: string;
  /** ordered scene ids */
  scenes: string[];
  layout: Layout;
}

export interface Character {
  id: string;
  name: string;
  aliases: string[];
  /** 外形: face, hair, build — the identity lock for video prompts */
  look: string;
  /** 服装 / 道具 */
  wardrobe: string;
  personality: string;
  /** voice / speech style, for dubbing and dialogue writing */
  voice: string;
  /** asset ids of reference images */
  refs: string[];
}

export interface Location {
  id: string;
  name: string;
  look: string;
  mood: string;
  refs: string[];
}

export type AssetKind = 'image' | 'video' | 'audio' | 'text';

export const ASSET_KIND_LABEL: Record<AssetKind, string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
  text: '文本',
};

/** A reference file copied into `<project>/assets/`. */
export interface Asset {
  id: string;
  /** path relative to the project folder, ASCII only, e.g. `assets/a1b2c3d4-rain.png` */
  file: string;
  /** original file name as the user chose it */
  name: string;
  kind: AssetKind;
  /** user label shown on cards */
  label: string;
  tags: string[];
  bytes: number;
  width?: number;
  height?: number;
  /** seconds, for video / audio */
  duration?: number;
  /** first lines of a text asset so the agent can read it without opening the file */
  text?: string;
}

export interface ProjectSettings {
  /** id of the duration preset this project targets */
  presetId: string;
  /** hard cap for a single shot, in seconds */
  maxShotSeconds: number;
  /** 字/秒 used to estimate spoken duration */
  speechRate: number;
  /** extra silence padded to every spoken line */
  padSeconds: number;
  /** intended total runtime in seconds; 0 = no budget */
  targetSeconds: number;
  /** 16:9 / 9:16 / 1:1 … */
  aspect: string;
}

export type SettingsPatch = Partial<ProjectSettings>;

export interface Project {
  schema: typeof SCHEMA_VERSION;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** bumped by the server on every committed change; panels poll it to live-refresh */
  revision: number;
  /** 一句话故事 */
  logline: string;
  genre: string;
  /** 短剧 / MV / PV / 短片 … */
  format: string;
  settings: ProjectSettings;
  characters: Record<string, Character>;
  locations: Record<string, Location>;
  assets: Record<string, Asset>;
  scenes: Record<string, Scene>;
  shots: Record<string, Shot>;
  episodes: Episode[];
}

// ---------------------------------------------------------------------------
// Customisation (user-level, edited in 自定义中心)
// ---------------------------------------------------------------------------

export type ColumnId =
  | 'no'
  | 'duration'
  | 'size'
  | 'angle'
  | 'movement'
  | 'visual'
  | 'dialogue'
  | 'sfx'
  | 'music'
  | 'transition'
  | 'refs'
  | 'firstFrame'
  | 'prompt'
  | 'status'
  | 'notes';

export interface ColumnDef {
  id: ColumnId;
  label: string;
  /** width in px inside the table */
  width: number;
  on: boolean;
}

export interface DurationPreset {
  id: string;
  label: string;
  /** max seconds per clip */
  seconds: number;
  note: string;
}

export interface Vocab {
  sizes: string[];
  angles: string[];
  movements: string[];
  transitions: string[];
  times: string[];
}

export interface FrameworkDef {
  id: string;
  label: string;
  description: string;
  /** ordered beats; each gets a share of the runtime (percent, sums to 100) */
  beats: { name: string; percent: number; hint: string }[];
}

export interface Custom {
  blockTypes: BlockTypeDef[];
  columns: ColumnDef[];
  presets: DurationPreset[];
  vocab: Vocab;
  /** `{{...}}` placeholders are filled from the shot */
  promptTemplates: { t2v: string; i2v: string };
  frameworks: FrameworkDef[];
}
