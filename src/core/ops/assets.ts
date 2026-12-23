// Asset ops: update_asset (label / tags) and remove_asset, which also scrubs every dangling
// reference — characters, locations, scenes, shot refs and shot first / last frames.
import type { Asset } from '../types';
import { fail, listOf, str } from './shared';
import type { OpContext } from './shared';

export function updateAsset(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const asset = p.assets[str(o.id)];
  if (!asset) fail(index, `找不到素材 ${str(o.id)}`);
  const patch = (o.patch ?? {}) as Partial<Asset>;
  if (patch.label != null) asset.label = str(patch.label);
  if (patch.tags !== undefined) asset.tags = listOf(patch.tags);
  changes.push(`更新了素材「${asset.label || asset.name}」`);
}

export function removeAsset(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const asset = p.assets[str(o.id)];
  if (!asset) fail(index, `找不到素材 ${str(o.id)}`);
  delete p.assets[asset.id];
  for (const c of Object.values(p.characters)) c.refs = c.refs.filter((id) => id !== asset.id);
  for (const l of Object.values(p.locations)) l.refs = l.refs.filter((id) => id !== asset.id);
  for (const scene of Object.values(p.scenes)) {
    scene.refs = scene.refs?.filter((id) => id !== asset.id);
    if (scene.previz) {
      for (const ps of Object.values(scene.previz.shots)) {
        if (ps.video === asset.id) delete ps.video;
        if (ps.firstFrame === asset.id) delete ps.firstFrame;
        if (ps.lastFrame === asset.id) delete ps.lastFrame;
      }
    }
  }
  for (const s of Object.values(p.shots)) {
    s.refs = s.refs.filter((id) => id !== asset.id);
    if (s.firstFrame === asset.id) delete s.firstFrame;
    if (s.lastFrame === asset.id) delete s.lastFrame;
  }
  changes.push(`删除了素材「${asset.label || asset.name}」`);
}
