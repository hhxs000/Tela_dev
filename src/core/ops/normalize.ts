// Normalisation of (possibly AI-written) op inputs: blocks and shots are built through the factory
// defaults, speaker names are resolved against the 设定库 and ids-only fields drop unknown values
// (reported through warn). Used by the scene / block / shot families in this folder.
import { createBlock, createShot } from '../defaults';
import { findBlock, round1 } from '../selectors';
import { MAX_SHOT_SECONDS, MIN_SHOT_SECONDS } from '../types';
import type { Block, BlockTypeDef, Project, Shot } from '../types';
import { clamp, filterIds, isKnownRef, num, SHOT_TEXT_FIELDS, STATUSES, str, usableId } from './shared';
import type { BlockInput, ShotInput, WarnField } from './shared';

export function knownType(type: string, blockTypes: BlockTypeDef[]): string {
  return blockTypes.some((t) => t.id === type) ? type : 'action';
}

/** Resolve a speaker reference: an existing id, or a name / alias in the 设定库, else a free label. */
export function resolveSpeaker(project: Project, speaker: unknown, label: unknown): { speaker?: string; speakerLabel?: string } {
  const raw = str(speaker).trim();
  if (raw && project.characters[raw]) return { speaker: raw };
  const name = (raw || str(label)).trim();
  if (!name) return {};
  const key = name.toLowerCase();
  const hit = Object.values(project.characters).find((c) => c.name.toLowerCase() === key || c.aliases.some((a) => a.toLowerCase() === key));
  return hit ? { speaker: hit.id } : { speakerLabel: name };
}

export function normalizeBlock(project: Project, input: BlockInput, blockTypes: BlockTypeDef[], taken: Set<string>): Block {
  const block = createBlock(knownType(str(input.type), blockTypes), str(input.text));
  if (usableId(input.id) && !taken.has(input.id) && !findBlock(project, input.id)) block.id = input.id;
  taken.add(block.id);
  const sp = resolveSpeaker(project, input.speaker, input.speakerLabel);
  if (sp.speaker) block.speaker = sp.speaker;
  if (sp.speakerLabel) block.speakerLabel = sp.speakerLabel;
  if (input.aside) block.aside = str(input.aside);
  if (input.note) block.note = str(input.note);
  return block;
}

export function normalizeShot(project: Project, sceneId: string, input: ShotInput, taken: Set<string>, warn?: (field: WarnField, value: string) => void): Shot {
  const shot = createShot(sceneId);
  if (usableId(input.id) && !taken.has(input.id) && !project.shots[input.id]) shot.id = input.id;
  taken.add(shot.id);
  shot.duration = round1(clamp(num(input.duration) || project.settings.maxShotSeconds, MIN_SHOT_SECONDS, MAX_SHOT_SECONDS));
  for (const key of SHOT_TEXT_FIELDS) {
    if (input[key] != null) shot[key] = str(input[key]);
  }
  shot.refs = filterIds('refs', input.refs, (id) => isKnownRef(project, id), warn);
  if (input.firstFrame != null) {
    if (project.assets[str(input.firstFrame)]) shot.firstFrame = str(input.firstFrame);
    else if (str(input.firstFrame)) warn?.('firstFrame', str(input.firstFrame));
  }
  if (input.lastFrame != null) {
    if (project.assets[str(input.lastFrame)]) shot.lastFrame = str(input.lastFrame);
    else if (str(input.lastFrame)) warn?.('lastFrame', str(input.lastFrame));
  }
  shot.dialogueBlockId = str(input.dialogueBlockId) || undefined;
  shot.status = STATUSES.has(str(input.status)) ? (str(input.status) as Shot['status']) : 'draft';
  return shot;
}
