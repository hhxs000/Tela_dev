// DOM-free canvas geometry: wire path computation, node size fallbacks, the marquee hit test and
// the entity lookup behind "is this card still real". Pure functions over Project / Episode — no
// signals, no browser APIs — so the components in this folder stay thin and the wires get unit
// tests (geometry.test.ts) without a browser.
import {
  NODE_H,
  NODE_W,
  assetNode,
  boardNode,
  characterNode,
  locationNode,
  nodeKey,
  nodeKind,
  sceneNode,
} from '../../core/layout';
import { castOf } from '../../core/selectors';
import type { Episode, Layout, NodeBox, Project, Viewport } from '../../core/types';

export const PORT_Y = 26;
/** below this zoom a card shows as its icon, title and one line of summary (semantic zoom) */
export const FAR_ZOOM = 0.65;

export type Gesture =
  | { type: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { type: 'drag'; ids: string[]; sx: number; sy: number; moved: boolean }
  | { type: 'resize'; id: string; sx: number; sy: number; w0: number; h0: number | null }
  | { type: 'marquee'; sx: number; sy: number; x: number; y: number }
  | { type: 'link'; from: string; x: number; y: number; over: string | null };

export const nw = (box: NodeBox | undefined, id: string) => box?.w ?? NODE_W[nodeKind(id) ?? 'scene'] ?? 360;

/** One smooth cubic between two ports: horizontal handles, half the horizontal gap long — or longer
 *  when the cards are far apart vertically, so a wire climbing up from a card below sweeps in one
 *  curve instead of kinking at the ports. */
export function bezier(x1: number, y1: number, x2: number, y2: number): string {
  const b = Math.max(55, Math.abs(x2 - x1) * 0.5, Math.min(240, Math.abs(y2 - y1) * 0.3));
  return `M ${x1} ${y1} C ${x1 + b} ${y1}, ${x2 - b} ${y2}, ${x2} ${y2}`;
}

export interface Wire {
  cls: string;
  d: string;
  key: string;
  /** the two cards it joins (node ids) */
  from: string;
  to: string;
  /** joined to a selected card: drawn in the primary colour while the rest step back */
  lit: boolean;
}

/** Where cards are *right now*: the saved layout plus whatever the pointer is doing this frame. */
export interface WireView {
  gesture: Gesture | null;
  live: { ids: string[]; dx: number; dy: number } | null;
  resize: { id: string; w: number; h: number | null } | null;
  measured: Record<string, { w: number; h: number }>;
  /** the selected cards; their wires are the lit ones */
  focus?: string[];
}

export function computeWires(project: Project, ep: Episode, view: WireView): Wire[] {
  const n = ep.layout.nodes;
  // a card being dragged or resized sits where the pointer is, so its wires follow it live
  const moved = (id: string) => (view.live?.ids.includes(id) ? view.live : null);
  const xOf = (id: string) => n[id].x + (moved(id)?.dx ?? 0);
  const yOf = (id: string) => n[id].y + (moved(id)?.dy ?? 0);
  const wOf = (id: string) => (view.resize?.id === id ? view.resize.w : nw(n[id], id));
  const hOf = (id: string) =>
    view.resize?.id === id && view.resize.h != null ? view.resize.h : (n[id].h ?? view.measured[id]?.h ?? NODE_H[nodeKind(id) ?? 'scene'] ?? 240);
  const out = (id: string) => ({ x: xOf(id) + wOf(id), y: yOf(id) + PORT_Y });
  const inn = (id: string) => ({ x: xOf(id), y: yOf(id) + PORT_Y });
  const focus = view.focus ?? [];
  const wires: Wire[] = [];
  const link = (key: string, cls: string, from: string, to: string) => {
    const a = out(from);
    const b = inn(to);
    wires.push({ key, cls, from, to, lit: focus.includes(from) || focus.includes(to), d: bezier(a.x, a.y, b.x, b.y) });
  };
  const scenes = ep.scenes.filter((id) => project.scenes[id] && n[sceneNode(id)]);
  scenes.forEach((sceneId, i) => {
    const id = sceneNode(sceneId);
    const scene = project.scenes[sceneId];
    if (i > 0) link(`o${sceneId}`, 'is-order', sceneNode(scenes[i - 1]), id);
    for (const cid of castOf(project, scene)) if (n[characterNode(cid)]) link(`c${sceneId}${cid}`, 'is-ref', characterNode(cid), id);
    if (scene.locationId && n[locationNode(scene.locationId)]) link(`l${sceneId}`, 'is-ref', locationNode(scene.locationId), id);
    for (const aid of scene.refs ?? []) if (n[assetNode(aid)]) link(`a${sceneId}${aid}`, 'is-ref', assetNode(aid), id);
    const bid = boardNode(sceneId);
    if (n[bid]) {
      const x1 = xOf(id) + wOf(id) / 2;
      const y1 = yOf(id) + hOf(id) + 4;
      const x2 = xOf(bid) + wOf(bid) / 2;
      const y2 = yOf(bid) - 4;
      wires.push({ key: `b${sceneId}`, cls: 'is-child', from: id, to: bid, lit: focus.includes(id) || focus.includes(bid), d: `M ${x1} ${y1} C ${x1} ${y1 + 40}, ${x2} ${y2 - 40}, ${x2} ${y2}` });
    }
  });
  // previz cards are bound to a scene; the wire comes from its storyboard card (or the scene card)
  for (const [nodeId, box] of Object.entries(n)) {
    if (nodeKind(nodeId) !== 'previz') continue;
    const sceneId = box.sceneId;
    if (!sceneId) continue;
    const source = n[boardNode(sceneId)] ? boardNode(sceneId) : n[sceneNode(sceneId)] ? sceneNode(sceneId) : null;
    if (source) link(`p${sceneId}${nodeId}`, 'is-previz', source, nodeId);
  }
  const drag = view.gesture;
  if (drag?.type === 'link' && n[drag.from]) {
    const o = out(drag.from);
    wires.push({ key: 'temp', cls: 'is-temp', from: drag.from, to: drag.from, lit: true, d: bezier(o.x, o.y, drag.x, drag.y) });
  }
  return wires;
}

/** The entity a node id points at, or null when it is gone. */
export function entityFor(project: Project, id: string): unknown {
  const key = nodeKey(id);
  switch (nodeKind(id)) {
    case 'scene':
      return project.scenes[key];
    case 'board':
      return key === 'episode' || project.scenes[key];
    case 'character':
      return project.characters[key];
    case 'location':
      return project.locations[key];
    case 'asset':
      return project.assets[key];
    case 'previz':
      return true;
    default:
      return true;
  }
}

/** Node ids whose card intersects a marquee rectangle given in stage coordinates (element-relative, zoomed). */
export function nodesInRect(layout: Layout, v: Viewport, rect: { x1: number; y1: number; x2: number; y2: number }, measuredHeights: Record<string, { w: number; h: number }>): string[] {
  return Object.entries(layout.nodes)
    .filter(([id, box]) => {
      const nx = v.x + box.x * v.zoom;
      const ny = v.y + box.y * v.zoom;
      return nx < rect.x2 && nx + nw(box, id) * v.zoom > rect.x1 && ny < rect.y2 && ny + (box.h ?? measuredHeights[id]?.h ?? NODE_H[nodeKind(id) ?? 'scene'] ?? 240) * v.zoom > rect.y1;
    })
    .map(([id]) => id);
}
