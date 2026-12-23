// Video-prompt composition: fill a user-editable {{placeholder}} template from one shot.
// Pure and deterministic so exports and the 提示词撰写 skill agree byte for byte.
import { SIZE_EN } from './defaults';
import { findBlock, refName } from './selectors';
import type { BlockTypeDef, Project, Shot } from './types';

/** Used when a shot has no negative of its own — tuned against the usual AI-video failure modes. */
export const DEFAULT_NEGATIVE = '文字, 水印, 字幕, 多余的手指, 肢体畸变, 人脸变形, 画面撕裂, 多人物重叠';

export interface PromptContext extends Record<string, string> {
  size: string;
  sizeEn: string;
  angle: string;
  movement: string;
  visual: string;
  /** first clause of the visual — for i2v, where the still already carries most of the picture */
  visualShort: string;
  dialogue: string;
  sfx: string;
  music: string;
  transition: string;
  aspect: string;
  duration: string;
  /** character look sentences, e.g. 林晚（齐肩黑发，米色风衣） */
  looks: string;
  /** character names in the shot */
  cast: string;
  location: string;
  /** one spoken/audio sentence assembled from dialogue + sfx + music */
  audio: string;
  negative: string;
  notes: string;
  /** names of every referenced asset / character / location */
  refs: string;
}

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

/** First sentence / clause of the visual description, ≤ 40 chars. */
export function shortVisual(visual: string): string {
  const first = visual
    .trim()
    .split(/[。！？；;.\n]/)
    .map((s) => s.trim())
    .find(Boolean);
  return clip(first ?? visual, 40);
}

/** shot.size → English, e.g. 特写 → close-up; unknown sizes pass through unchanged. */
export function sizeEnOf(size: string): string {
  return SIZE_EN[size] ?? size;
}

function looksOf(project: Project, shot: Shot): string[] {
  const out: string[] = [];
  for (const id of shot.refs) {
    const c = project.characters[id];
    if (!c) continue;
    const parts = [c.look, c.wardrobe].map((s) => s.trim()).filter(Boolean);
    out.push(parts.length ? `${c.name}（${parts.join('，')}）` : c.name);
  }
  return out;
}

function audioSentence(shot: Shot, fallbackDialogue: string): string {
  const parts: string[] = [];
  const line = (shot.dialogue || fallbackDialogue).trim();
  if (line) parts.push(`台词「${clip(line, 60)}」`);
  if (shot.sfx.trim()) parts.push(`音效：${clip(shot.sfx, 40)}`);
  if (shot.music.trim()) parts.push(`音乐：${clip(shot.music, 40)}`);
  return parts.length ? `${parts.join('，')}。` : '';
}

function refNames(project: Project, shot: Shot): string[] {
  const names: string[] = [];
  for (const id of shot.refs) {
    names.push(refName(project, id, id));
  }
  return names.filter(Boolean);
}

/** Dialogue text pulled from the linked script block when the shot's own line is empty. */
function dialogueOf(project: Project, shot: Shot, blockTypes: BlockTypeDef[]): string {
  if (shot.dialogue.trim()) return shot.dialogue;
  if (!shot.dialogueBlockId) return '';
  const found = findBlock(project, shot.dialogueBlockId);
  if (!found) return '';
  const kind = blockTypes.find((t) => t.id === found.block.type)?.kind ?? 'action';
  return kind === 'dialogue' || kind === 'lyric' ? found.block.text : '';
}

/** Build every placeholder value for one shot (the scene must exist in the project). */
export function promptContext(project: Project, shot: Shot, blockTypes: BlockTypeDef[]): PromptContext {
  const scene = project.scenes[shot.sceneId];
  const location = scene ? (project.locations[scene.locationId ?? '']?.name || scene.locationText) : '';
  const dialogue = dialogueOf(project, shot, blockTypes);
  return {
    size: shot.size,
    sizeEn: sizeEnOf(shot.size),
    angle: shot.angle,
    movement: shot.movement,
    visual: shot.visual,
    visualShort: shortVisual(shot.visual),
    dialogue,
    sfx: shot.sfx,
    music: shot.music,
    transition: shot.transition,
    aspect: project.settings.aspect,
    duration: `${shot.duration} 秒`,
    looks: looksOf(project, shot).join('；'),
    cast: shot.refs.map((id) => project.characters[id]?.name).filter(Boolean).join('、'),
    location,
    audio: audioSentence(shot, dialogue),
    negative: shot.negative.trim() || DEFAULT_NEGATIVE,
    notes: shot.notes,
    refs: refNames(project, shot).join('、'),
  };
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;
const LEFTOVER = /\{\{\s*[a-zA-Z]+\s*\}\}/g;

const SEPARATOR_RUN = /[，。、；：]+/g;
/** A short "标签：" clause header; dropped when its value is empty (a separator follows) or when the
 *  next clause's own header follows directly — the chain then keeps only the last label. */
const DANGLING_LABEL = /[A-Za-z0-9\u4e00-\u9fff]{1,8}：(?=[，。、；：\s]|[A-Za-z0-9\u4e00-\u9fff]{1,8}：|$)/g;

/**
 * Empty fields must not leave punctuation garbage (`固定，medium shot。，陈默…`): a run of
 * separators collapses to the strongest one (。 > ； > ， > 、 > ：), "标签：" clauses whose value
 * vanished are removed, and the result never starts or ends with a separator.
 */
function tidyPunctuation(text: string): string {
  let out = text;
  for (let pass = 0; pass < 4; pass++) {
    const next = out
      .replace(new RegExp(DANGLING_LABEL.source, 'g'), '')
      .replace(SEPARATOR_RUN, (run) => (run.includes('。') ? '。' : run.includes('；') ? '；' : run.includes('，') ? '，' : run.includes('、') ? '、' : '：'));
    if (next === out) break;
    out = next;
  }
  return out
    .replace(new RegExp(`^[\\s。，、；：]+`), '')
    .replace(new RegExp(`[\\s，、；：]+$`), '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Fill the template with the shot's values; unknown placeholders and empty-field garbage are removed. */
export function composeShotPrompt(project: Project, shot: Shot, template: string, blockTypes: BlockTypeDef[]): string {
  const ctx = promptContext(project, shot, blockTypes);
  const filled = template.replace(PLACEHOLDER, (_, key: string) => {
    const value = (ctx as unknown as Record<string, string>)[key];
    return value == null ? '' : String(value);
  });
  return tidyPunctuation(filled.replace(LEFTOVER, ''));
}

/** Template choice: with image references → i2v (keep-consistent), else t2v. */
export function templateFor(project: Project, shot: Shot, custom: { promptTemplates: { t2v: string; i2v: string } }): string {
  const hasImageRef = shot.refs.some((id) => project.assets[id]) || shot.firstFrame || shot.lastFrame;
  return hasImageRef ? custom.promptTemplates.i2v : custom.promptTemplates.t2v;
}
