// Script-block ops: add / update / move / remove_block (the 积木块 that make up a scene's script page).
// Speakers are resolved through the shared resolver, block types through knownType.
import type { Block } from '../types';
import { findBlock } from '../selectors';
import { knownType, normalizeBlock, resolveSpeaker } from './normalize';
import { fail, str } from './shared';
import type { BlockInput, OpContext } from './shared';

export function addBlock(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, blockTypes, sceneOf, anchorPos, insertAt, label } = ctx;
  const scene = sceneOf(index, o.sceneId);
  const block = normalizeBlock(p, (o.block ?? {}) as BlockInput, blockTypes, taken);
  insertAt(scene.blocks, block, anchorPos(index, scene.blocks.map((b) => b.id), o.afterBlockId, '积木块锚点'));
  changes.push(`在${label(scene)}加了一个「${blockTypes.find((t) => t.id === block.type)?.label ?? block.type}」块`);
}

export function updateBlock(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, blockTypes, sceneOf, label } = ctx;
  const hit = o.sceneId ? { scene: sceneOf(index, o.sceneId), index: -1 } : null;
  const found = hit
    ? { scene: hit.scene, index: hit.scene.blocks.findIndex((b) => b.id === o.id) }
    : findBlock(p, str(o.id));
  if (!found || found.index < 0) fail(index, `找不到积木块 ${str(o.id)}`);
  const patch = (o.patch ?? {}) as Partial<Block>;
  const block = found.scene.blocks[found.index];
  if (patch.type != null) block.type = knownType(str(patch.type), blockTypes);
  if (patch.text != null) block.text = str(patch.text);
  if (patch.speaker !== undefined || patch.speakerLabel !== undefined) {
    const sp = resolveSpeaker(p, patch.speaker ?? '', patch.speakerLabel);
    delete block.speaker;
    delete block.speakerLabel;
    if (sp.speaker) block.speaker = sp.speaker;
    if (sp.speakerLabel) block.speakerLabel = sp.speakerLabel;
  }
  if (patch.aside !== undefined) block.aside = str(patch.aside) || undefined;
  if (patch.note !== undefined) block.note = str(patch.note) || undefined;
  changes.push(`修改了${label(found.scene)}里的一个块`);
}

export function moveBlock(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, sceneOf, anchorPos, insertAt, label } = ctx;
  const from = findBlock(p, str(o.id));
  if (!from) fail(index, `找不到积木块 ${str(o.id)}`);
  const [block] = from.scene.blocks.splice(from.index, 1);
  const target = o.toSceneId ? sceneOf(index, o.toSceneId) : from.scene;
  insertAt(target.blocks, block, anchorPos(index, target.blocks.map((b) => b.id), o.afterBlockId, '积木块锚点'));
  changes.push(`移动了一个块${target !== from.scene ? `到${label(target)}` : ''}`);
}

export function removeBlock(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, label } = ctx;
  const found = findBlock(p, str(o.id));
  if (!found) fail(index, `找不到积木块 ${str(o.id)}`);
  found.scene.blocks.splice(found.index, 1);
  changes.push(`删除了${label(found.scene)}里的一个块`);
}
