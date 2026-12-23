// Structured shot-change proposals (round 04): the shape shared by the server's in-memory
// proposal store, the MCP propose_shot_change tool, the panel's proposal card and the dev mock.
// Pure data helpers only — no fs, no network, no generation side effects.
import { composeShotPrompt } from './prompts';
import type { Custom, Project, Shot } from './types';

export const PROPOSAL_FIELDS = [
  'movement',
  'size',
  'angle',
  'duration',
  'visual',
  'dialogue',
  'sfx',
  'music',
  'transition',
  'prompt',
  'negative',
  'notes',
  'firstFrame',
  'lastFrame',
  'refs',
] as const;

export type ProposalField = (typeof PROPOSAL_FIELDS)[number];

export const PROPOSAL_FIELD_LABEL: Record<ProposalField, string> = {
  movement: '运镜',
  size: '景别',
  angle: '角度',
  duration: '时长',
  visual: '画面',
  dialogue: '台词',
  sfx: '音效',
  music: '音乐',
  transition: '转场',
  prompt: '最终提示词',
  negative: '负面提示词',
  notes: '备注',
  firstFrame: '首帧',
  lastFrame: '尾帧',
  refs: '参考',
};

export const PROPOSAL_TEXT_FIELDS = new Set<ProposalField>(['size', 'angle', 'movement', 'visual', 'dialogue', 'sfx', 'music', 'transition', 'prompt', 'negative', 'notes']);

export type ProposalValue = string | number | string[];

export interface ProposalChange {
  field: ProposalField;
  label: string;
  oldValue: ProposalValue;
  newValue: ProposalValue;
  oldText: string;
  newText: string;
}

export interface ProposalPreview {
  firstFrameId: string | null;
  lastFrameId: string | null;
  duration: number;
  aspect: string;
  maxShotSeconds: number;
  durationOverLimit: boolean;
  /** what would be sent as the video prompt: hand-written shot.prompt, else the filled template */
  finalPrompt: string;
  promptSource: 'manual' | 'template';
  promptMode: 't2v' | 'i2v';
}

export interface ProposalFrameSummary {
  id: string;
  label?: string;
  name?: string;
  available?: boolean;
  missing?: boolean;
}

export interface ProposalView {
  id: string;
  shotId: string;
  episodeId: string;
  sceneId: string;
  displayNo: string;
  baseRevision: number;
  summary: string;
  createdAt: string;
  changes: ProposalChange[];
  preview: ProposalPreview;
  firstFrame: ProposalFrameSummary | null;
  changedSinceProposed: boolean;
}

export interface ProposalDraftView {
  id: string;
  proposalId: string;
  shotId: string;
  episodeId: string;
  sceneId: string;
  displayNo: string;
  acceptedAt: string;
  summary: string;
  changes: ProposalChange[];
  preview: ProposalPreview;
  firstFrame: ProposalFrameSummary | null;
  scope: 'once';
  changedSinceAccepted: boolean;
}

export function isProposalField(value: string): value is ProposalField {
  return (PROPOSAL_FIELDS as readonly string[]).includes(value);
}

/** Current value of one proposal-modifiable shot field (absent first/last frames read as ''). */
export function proposalValueOf(shot: Shot, field: ProposalField): ProposalValue {
  if (field === 'duration') return shot.duration;
  if (field === 'refs') return [...shot.refs];
  if (field === 'firstFrame') return shot.firstFrame ?? '';
  if (field === 'lastFrame') return shot.lastFrame ?? '';
  return String((shot as unknown as Record<string, unknown>)[field] ?? '');
}

export function proposalValueEquals(a: ProposalValue, b: ProposalValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}

/** Prettify one value for the old → new line and the model's answer. */
export function formatProposalValue(project: Project, field: ProposalField, value: ProposalValue): string {
  if (field === 'duration') return `${typeof value === 'number' ? value : Number(value) || 0} 秒`;
  if (field === 'firstFrame' || field === 'lastFrame') {
    const id = typeof value === 'string' ? value : '';
    if (!id) return '（无）';
    const asset = project.assets[id];
    if (!asset) return `素材缺失（${id}）`;
    return asset.label || asset.name || id;
  }
  if (field === 'refs') {
    const ids = Array.isArray(value) ? value : [];
    if (!ids.length) return '（无）';
    return ids
      .map((id) => project.characters[id]?.name ?? project.locations[id]?.name ?? project.assets[id]?.label ?? project.assets[id]?.name ?? id)
      .join('、');
  }
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.trim() ? text : '（空）';
}

/** Effective shot after applying the proposed changes (never mutates the original). */
export function applyProposalChanges(shot: Shot, changes: Pick<ProposalChange, 'field' | 'newValue'>[]): Shot {
  const next = structuredClone(shot);
  for (const change of changes) {
    if (change.field === 'duration') {
      next.duration = Math.round((Number(change.newValue) || next.duration) * 10) / 10;
    } else if (change.field === 'refs') {
      next.refs = Array.isArray(change.newValue) ? [...change.newValue] : [];
    } else if (change.field === 'firstFrame') {
      const id = typeof change.newValue === 'string' ? change.newValue : '';
      if (id) next.firstFrame = id;
      else delete next.firstFrame;
    } else if (change.field === 'lastFrame') {
      const id = typeof change.newValue === 'string' ? change.newValue : '';
      if (id) next.lastFrame = id;
      else delete next.lastFrame;
    } else {
      (next as unknown as Record<string, string>)[change.field] = typeof change.newValue === 'string' ? change.newValue : String(change.newValue ?? '');
    }
  }
  return next;
}

/** What this shot would send if the proposal were used: first frame, duration, aspect and final prompt. */
export function proposalPreview(project: Project, shot: Shot, changes: Pick<ProposalChange, 'field' | 'newValue'>[], custom: Pick<Custom, 'promptTemplates' | 'blockTypes'>): ProposalPreview {
  const effective = applyProposalChanges(shot, changes);
  const manual = effective.prompt.trim();
  const hasImageRef = effective.refs.some((id) => !!project.assets[id]) || !!effective.firstFrame || !!effective.lastFrame;
  const promptMode: 't2v' | 'i2v' = hasImageRef ? 'i2v' : 't2v';
  const composed = composeShotPrompt(project, effective, custom.promptTemplates[promptMode], custom.blockTypes);
  return {
    firstFrameId: effective.firstFrame ?? null,
    lastFrameId: effective.lastFrame ?? null,
    duration: effective.duration,
    aspect: project.settings.aspect,
    maxShotSeconds: project.settings.maxShotSeconds,
    durationOverLimit: effective.duration > project.settings.maxShotSeconds,
    finalPrompt: manual || composed,
    promptSource: manual ? 'manual' : 'template',
    promptMode,
  };
}

/** Short single-line form for the tool answer / summaries. */
export function clipProposalText(text: string, max = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max)}…`;
}
