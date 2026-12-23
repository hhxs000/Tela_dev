// Fountain export/import: the one plain-text screenplay format every editor understands,
// plus the Chinese 分场 conventions (第 3 场 / △ / 名字：台词) local writers actually use.
// Chinese text stays Chinese — scene headings keep 中文地点/时间, cues are forced with @ so
// names without ASCII capitals still work in every Fountain tool.
import { newId } from './ids';
import type { BlockInput, Op, SceneInput } from './ops';
import { locationName, orderedScenes } from './selectors';
import type { Block, BlockTypeDef, Episode, Project, Setting } from './types';

/** Turn a parsed block into a full Block so it fits `SceneInput.blocks`; applyOps keeps the id. */
function toBlock(input: BlockInput): Block {
  return {
    id: newId('block'),
    type: typeof input.type === 'string' && input.type ? input.type : 'action',
    text: typeof input.text === 'string' ? input.text : '',
    ...(input.speaker !== undefined ? { speaker: input.speaker } : {}),
    ...(input.speakerLabel !== undefined ? { speakerLabel: input.speakerLabel } : {}),
    ...(input.aside !== undefined ? { aside: input.aside } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
  };
}

export interface FountainScene {
  setting?: string;
  locationText?: string;
  time?: string;
  title?: string;
  tag?: string;
  synopsis?: string;
  blocks: BlockInput[];
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const SETTING_EN: Record<Setting, string> = { '内': 'INT.', '外': 'EXT.', '内外': 'I/E.' };

export function toFountain(project: Project, episode: Episode, blockTypes: BlockTypeDef[]): string {
  const kindOf = (block: Block): string => blockTypes.find((t) => t.id === block.type)?.kind ?? 'action';
  const out: string[] = [];
  if (project.title.trim()) out.push(`Title: ${project.title.trim()}`);
  if (project.logline.trim()) out.push(`Logline: ${project.logline.trim()}`);
  if (out.length) out.push('');

  for (const scene of orderedScenes(project, episode)) {
    const location = locationName(project, scene).trim() || '未定地点';
    const time = scene.time.trim() || '日';
    out.push(`${SETTING_EN[scene.setting]} ${location} - ${time}`);
    if (scene.tag.trim()) out.push(`[[标签：${scene.tag.trim()}]]`);
    if (scene.title.trim()) out.push(`[[场次：${scene.title.trim()}]]`);
    if (scene.synopsis.trim()) out.push(`[[摘要：${scene.synopsis.trim()}]]`);

    for (const block of scene.blocks) {
      const kind = kindOf(block);
      const text = block.text.trim();
      if (kind === 'note' || !text) continue; // private notes never leave the app
      switch (kind) {
        case 'dialogue': {
          const name = (block.speaker && project.characters[block.speaker]?.name) || block.speakerLabel?.trim() || '？？？';
          out.push(`@${name}`);
          if (block.aside?.trim()) out.push(`（${block.aside.trim()}）`);
          for (const line of text.split('\n')) out.push(line);
          out.push('');
          break;
        }
        case 'transition':
          out.push(/TO:\s*$/.test(text) ? text : `${text} TO:`);
          out.push('');
          break;
        case 'music':
          out.push(`♪ ${text.replaceAll('♪', '').trim()} ♪`);
          out.push('');
          break;
        case 'super':
          out.push(`【字卡】${text}`);
          out.push('');
          break;
        default: // action / environment / sound / lyric / shot / custom → plain action lines
          for (const line of text.split('\n')) out.push(line);
          out.push('');
      }
    }
    out.push('');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// ---------------------------------------------------------------------------
// Import — tolerant, single pass
// ---------------------------------------------------------------------------

const TITLE_KEY = /^(title|credit|author|authors|source|draft date|contact|logline|notes|copyright)\s*:/i;
const META_KEY = /^(地点|时间|内\/外|内外|人物|摘要|场次|标签|场景|场号|演员|道具|音效)[：:]\s*(.*)$/;
const STD_HEADING = /^(INT\.\/EXT\.?|INT\/EXT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?|INTERIOR|EXTERIOR)\s+(.+)$/;
const SETTING_START = /^(内景|外景|内\/外|内外|内|外)([\s·・｜|]|$)/;
const CN_SETTING_TOKEN = new Set(['内', '内景', '外', '外景', '内外', '内/外']);
const CN_TIME_TOKEN = new Set(['日', '夜', '晨', '黄昏', '清晨', '凌晨', '深夜', '傍晚', '午夜', '上午', '下午', '正午', '日出', '日落']);
const EN_TIMES: Record<string, string> = {
  DAY: '日',
  NIGHT: '夜',
  DUSK: '黄昏',
  DAWN: '晨',
  MORNING: '晨',
  EVENING: '黄昏',
  SUNRISE: '晨',
  SUNSET: '黄昏',
  MIDNIGHT: '深夜',
  'PRE-DAWN': '凌晨',
};

function normSetting(raw: string): Setting | undefined {
  const t = raw.trim().toUpperCase();
  if (['内', '内景', 'INT', 'INT.', 'INTERIOR', 'EST', 'EST.'].includes(t)) return '内';
  if (['外', '外景', 'EXT', 'EXT.', 'EXTERIOR'].includes(t)) return '外';
  if (['内外', '内/外', 'I/E', 'I/E.', 'INT./EXT', 'INT./EXT.', 'INT/EXT', 'INT/EXT.'].includes(t)) return '内外';
  return undefined;
}

function normTime(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (CN_TIME_TOKEN.has(t)) return t;
  return EN_TIMES[t.toUpperCase()] ?? t;
}

interface HeadingFields {
  setting?: Setting;
  locationText?: string;
  time?: string;
  title?: string;
}

/** `内 南港码头 黄昏` / `外景·码头｜夜` → fields; tokens that are neither setting nor time are location. */
function tailFields(rest: string): HeadingFields {
  const out: HeadingFields = {};
  let work = rest.trim();
  const quoted = work.match(/[「『]([^」』]+)[」』]/);
  if (quoted) {
    out.title = quoted[1].trim();
    work = work.replace(quoted[0], ' ');
  }
  const locationParts: string[] = [];
  for (const token of work.split(/[\s·・｜|]+/)) {
    if (!token) continue;
    if (!out.setting && CN_SETTING_TOKEN.has(token)) {
      out.setting = normSetting(token);
      continue;
    }
    if (!out.time && CN_TIME_TOKEN.has(token)) {
      out.time = token;
      continue;
    }
    locationParts.push(token);
  }
  if (locationParts.length) out.locationText = locationParts.join(' ');
  return out;
}

function stdSetting(prefix: string): Setting {
  const t = prefix.toUpperCase();
  if (t.startsWith('I/E') || t.startsWith('INT./EXT') || t.startsWith('INT/EXT')) return '内外';
  if (t.startsWith('EXT') || t === 'EXTERIOR') return '外';
  return '内';
}

function tryCnHeading(line: string): HeadingFields | null {
  let m = line.match(/^场号\s*[：:]\s*(.+)$/);
  if (m) {
    const fields: HeadingFields = {};
    for (const token of m[1].split(/\s+/)) {
      const kv = token.match(/^(地点|时间|内\/外|内外|场景)[：:](.*)$/);
      if (!kv) continue;
      const value = kv[2].trim();
      if (!value) continue;
      if (kv[1] === '地点') fields.locationText = value;
      else if (kv[1] === '时间') fields.time = normTime(value) || undefined;
      else if (kv[1] === '场景') fields.title = value;
      else fields.setting = normSetting(value);
    }
    return fields.locationText || fields.time || fields.setting || fields.title ? fields : null;
  }
  m = line.match(/^第\s*\d+\s*场\s*(.*)$/);
  if (m) {
    const rest = m[1].trim();
    if (!rest) return {};
    // `第 3 场的灯亮了…` is action, not a heading
    if (/^[「『]/.test(rest) || SETTING_START.test(rest)) return tailFields(rest);
    return null;
  }
  m = line.match(/^场\s*\d*\s*[｜|]\s*(.+)$/);
  if (m) return tailFields(m[1]);
  m = line.match(/^\d+\s*[.、]\s*(.+)$/);
  if (m && SETTING_START.test(m[1].trim())) return tailFields(m[1]);
  m = line.match(/^(内景|外景|内\/外|内外|内|外)[\s·・｜|]\s*(.+)$/);
  if (m) {
    const fields = tailFields(m[2]);
    fields.setting = normSetting(m[1]);
    return fields;
  }
  return null;
}

function tryHeading(line: string): HeadingFields | null {
  const std = line.match(STD_HEADING);
  if (std) {
    const rest = std[2].trim();
    const cut = rest.lastIndexOf(' - ');
    const locationText = (cut >= 0 ? rest.slice(0, cut) : rest).trim();
    const time = cut >= 0 ? normTime(rest.slice(cut + 3)) : '';
    return { setting: stdSetting(std[1]), locationText: locationText || undefined, time: time || undefined };
  }
  return tryCnHeading(line);
}

/** `CUT TO:` / `> 叠化 TO:` / `▶ 转场：叠化` / `转场：淡出` → the bare transition word. */
function tryTransition(line: string): string | null {
  let rest = line;
  if (rest.startsWith('>') || rest.startsWith('▶')) rest = rest.slice(1).trim();
  const to = rest.match(/^(.{1,40}?)\s*TO:\s*$/);
  if (to && to[1].trim()) return to[1].trim();
  const zh = rest.match(/^转场\s*[：:]\s*(.{1,40})$/);
  if (zh) return zh[1].trim();
  return null;
}

interface Cue {
  name: string;
  aside?: string;
  lines: string[];
}

export function parseFountain(text: string): FountainScene[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const scenes: FountainScene[] = [];
  let cur: FountainScene | null = null;
  let cue: Cue | null = null;

  const ensure = (): FountainScene => {
    if (!cur) {
      cur = { blocks: [] };
      scenes.push(cur);
    }
    return cur;
  };
  const pushBlock = (block: BlockInput): void => {
    ensure().blocks.push(block);
  };
  const flushCue = (): void => {
    if (!cue) return;
    const spoken = cue.lines.join('\n').trim();
    if (cue.name && spoken) {
      pushBlock({ type: 'dialogue', text: spoken, speakerLabel: cue.name, ...(cue.aside ? { aside: cue.aside } : {}) });
    }
    cue = null;
  };

  // Skip a Fountain title page (Key: value lines up to the first blank line).
  let i = 0;
  if (lines.length && TITLE_KEY.test(lines[0].trim())) {
    i = 1;
    while (i < lines.length && lines[i].trim()) i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }

  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flushCue();
      continue;
    }

    // 1. scene headings (standard + Chinese 分场 forms)
    const heading = tryHeading(line);
    if (heading) {
      flushCue();
      cur = { blocks: [], ...heading };
      scenes.push(cur);
      continue;
    }

    // 2. continuation of a dialogue cue: parenthetical aside, then spoken lines
    if (cue) {
      const paren = line.match(/^[（(]([^（）()]{1,24})[）)]$/);
      if (paren && !cue.lines.length) {
        cue.aside = cue.aside ?? paren[1].trim();
        continue;
      }
      cue.lines.push(line);
      continue;
    }

    // 3. Chinese meta lines; 摘要 feeds the synopsis, everything else lands in a note block
    const meta = line.match(META_KEY);
    if (meta) {
      const scene = ensure();
      const value = meta[2].trim();
      if (value) {
        if (meta[1] === '摘要') scene.synopsis = value;
        else if (meta[1] === '场次' || meta[1] === '场景') scene.title = value;
        else if (meta[1] === '标签') scene.tag = value;
        else pushBlock({ type: 'note', text: `${meta[1]}：${value}` });
      }
      continue;
    }

    // 4. centered text `> 标题 <` → 字卡
    const centered = line.match(/^>\s*(.+?)\s*<$/);
    if (centered) {
      pushBlock({ type: 'super', text: centered[1].trim() });
      continue;
    }

    // 5. transitions
    const transition = tryTransition(line);
    if (transition) {
      pushBlock({ type: 'transition', text: transition });
      continue;
    }

    // 6. music
    if (line.startsWith('♪') || line.endsWith('♪')) {
      const t = line.replaceAll('♪', '').trim();
      if (t) pushBlock({ type: 'music', text: t });
      continue;
    }

    // 7. 字卡 / super
    const card = line.match(/^【(?:字卡|字幕|标题)】\s*(.*)$/) ?? line.match(/^super\s*[：:]\s*(.*)$/i);
    if (card) {
      if (card[1].trim()) pushBlock({ type: 'super', text: card[1].trim() });
      continue;
    }

    // 8. private notes `[[…]]` (摘要/场次/标签 special-cased to match our export)
    const note = line.match(/^\[\[(.+)\]\]$/);
    if (note) {
      const inner = note[1].trim();
      const special = inner.match(/^(摘要|场次|标签)\s*[：:]\s*(.*)$/);
      const scene = ensure();
      if (special && special[1] === '摘要' && special[2].trim()) scene.synopsis = special[2].trim();
      else if (special && special[1] === '场次' && special[2].trim()) scene.title = special[2].trim();
      else if (special && special[1] === '标签' && special[2].trim()) scene.tag = special[2].trim();
      else if (inner) pushBlock({ type: 'note', text: inner });
      continue;
    }

    // 9. forced action `△ / ▲ / !`
    const bang = line.match(/^[△▲!！]\s*(.*)$/);
    if (bang) {
      if (bang[1].trim()) pushBlock({ type: 'action', text: bang[1].trim() });
      continue;
    }

    // 9b. forced character cue `@名字` — the only reliable way to cue Chinese names
    if (line.startsWith('@') && line.length > 1) {
      flushCue();
      const name = line.slice(1).trim().replace(/\s*[（(][^（）()]{1,20}[）)]\s*$/, '').trim();
      if (name) cue = { name, lines: [] };
      continue;
    }

    // 10. one-line Chinese dialogue: 名字（情绪）：台词 / 名字：台词
    const withAside = line.match(/^([^：:（()）]{1,12})[（(]([^（）()]{1,24})[）)]\s*[：:]\s*(.+)$/);
    if (withAside) {
      pushBlock({ type: 'dialogue', text: withAside[3].trim(), speakerLabel: withAside[1].trim(), aside: withAside[2].trim() });
      continue;
    }
    const plain = line.match(/^([^：:]{1,12})[：:]\s*(.+)$/);
    if (plain && plain[1].trim() && !/[，。！？；…—「」『』"'（）[\]]/.test(plain[1])) {
      pushBlock({ type: 'dialogue', text: plain[2].trim(), speakerLabel: plain[1].trim() });
      continue;
    }

    // 11. English ALL-CAPS cue (fountain form) starting a dialogue
    if (line.length <= 40 && /^[A-Z0-9 .,'\-]+$/.test(line) && /[A-Z]/.test(line)) {
      const next = lines[i + 1]?.trim() ?? '';
      if (next) {
        flushCue();
        cue = { name: line.replace(/\s*[（(][^（）()]{1,20}[）)]\s*$/, '').trim(), lines: [] };
        continue;
      }
    }

    // 12. everything else — including bare `(情绪)` lines — is action
    pushBlock({ type: 'action', text: line });
  }
  flushCue();
  return scenes;
}

// ---------------------------------------------------------------------------
// Ops — one add_scene per parsed scene, chained so the order survives applyOps
// ---------------------------------------------------------------------------

export function fountainOps(episodeId: string, scenes: FountainScene[], afterSceneId?: string | null): Op[] {
  const ops: Op[] = [];
  let anchor = afterSceneId; // undefined → append at the end, null → very start, id → after it
  for (const scene of scenes) {
    const id = newId('scene');
    const input: SceneInput = {
      id,
      ...(scene.setting != null ? { setting: scene.setting as Setting } : {}),
      ...(scene.locationText != null ? { locationText: scene.locationText } : {}),
      ...(scene.time != null ? { time: scene.time } : {}),
      ...(scene.title != null ? { title: scene.title } : {}),
      ...(scene.tag != null ? { tag: scene.tag } : {}),
      ...(scene.synopsis != null ? { synopsis: scene.synopsis } : {}),
      blocks: scene.blocks.map(toBlock),
    };
    ops.push({ op: 'add_scene', episodeId, afterSceneId: anchor, scene: input });
    anchor = id;
  }
  return ops;
}
