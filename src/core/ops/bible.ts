// 设定库 ops: upsert / remove for characters and locations. Upserts match by id or name, honour the
// caller's invented id on creation, re-link speakers by name and keep scene.locationText in sync.
import { createCharacter, createLocation } from '../defaults';
import { fail, filterIds, linkSpeakers, listOf, str, usableId } from './shared';
import type { CharacterInput, LocationInput, OpContext } from './shared';

export function upsertCharacter(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, warn } = ctx;
  const input = (o.character ?? {}) as CharacterInput;
  const name = str(input.name).trim();
  let character = input.id ? p.characters[input.id] : undefined;
  if (!character && name) {
    const key = name.toLowerCase();
    character = Object.values(p.characters).find((c) => c.name.toLowerCase() === key);
  }
  const fresh = !character;
  character ??= createCharacter();
  // honour the caller's id on creation (same convention as add_scene/add_block) so batch
  // references — e.g. a remapped draft's dialogue speaker — keep pointing at this character
  if (fresh && usableId(input.id) && !p.characters[input.id] && !taken.has(input.id)) character.id = input.id;
  if (name) character.name = name;
  else if (!character.name) fail(index, '人物需要名字');
  if (input.aliases !== undefined) character.aliases = listOf(input.aliases);
  for (const key of ['look', 'wardrobe', 'personality', 'voice'] as const) {
    if (input[key] != null) character[key] = str(input[key]);
  }
  if (input.refs !== undefined) character.refs = filterIds('refs', input.refs, (id) => !!p.assets[id], warn);
  p.characters[character.id] = character;
  taken.add(character.id);
  const linked = linkSpeakers(p, character);
  changes.push(`${fresh ? '新增人物' : '更新人物'}「${character.name}」${linked ? `，并关联了 ${linked} 句对白` : ''}`);
}

export function removeCharacter(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const character = p.characters[str(o.id)];
  if (!character) fail(index, `找不到人物 ${str(o.id)}`);
  delete p.characters[character.id];
  for (const scene of Object.values(p.scenes)) {
    scene.cast = scene.cast.filter((id) => id !== character.id);
    for (const block of scene.blocks) {
      if (block.speaker === character.id) {
        delete block.speaker;
        block.speakerLabel = character.name;
      }
    }
  }
  for (const shot of Object.values(p.shots)) shot.refs = shot.refs.filter((id) => id !== character.id);
  changes.push(`删除了人物「${character.name}」`);
}

export function upsertLocation(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, warn } = ctx;
  const input = (o.location ?? {}) as LocationInput;
  const name = str(input.name).trim();
  let location = input.id ? p.locations[input.id] : undefined;
  if (!location && name) location = Object.values(p.locations).find((l) => l.name === name);
  const fresh = !location;
  location ??= createLocation();
  // honour the caller's id on creation, same as upsert_character above
  if (fresh && usableId(input.id) && !p.locations[input.id] && !taken.has(input.id)) location.id = input.id;
  if (name) location.name = name;
  else if (!location.name) fail(index, '地点需要名字');
  if (input.look != null) location.look = str(input.look);
  if (input.mood != null) location.mood = str(input.mood);
  if (input.refs !== undefined) location.refs = filterIds('refs', input.refs, (id) => !!p.assets[id], warn);
  p.locations[location.id] = location;
  taken.add(location.id);
  for (const scene of Object.values(p.scenes)) {
    if (scene.locationId === location.id && scene.locationText !== location.name) scene.locationText = location.name;
  }
  changes.push(`${fresh ? '新增地点' : '更新地点'}「${location.name}」`);
}

export function removeLocation(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const location = p.locations[str(o.id)];
  if (!location) fail(index, `找不到地点 ${str(o.id)}`);
  delete p.locations[location.id];
  for (const scene of Object.values(p.scenes)) {
    if (scene.locationId === location.id) {
      delete scene.locationId;
      scene.locationText = location.name;
    }
  }
  for (const shot of Object.values(p.shots)) shot.refs = shot.refs.filter((id) => id !== location.id);
  changes.push(`删除了地点「${location.name}」`);
}
