// Canvas node ids and automatic placement.
// A node id is `<kind>:<key>` — the canvas is a *view* of the project, so layout only stores where cards sit.
import type { Layout, NodeBox } from './types';

export const NODE_W: Record<string, number> = {
  scene: 400,
  board: 780,
  character: 300,
  location: 300,
  asset: 260,
  previz: 720,
  console: 420,
  note: 240,
};

/** Rough heights used only for overlap tests when placing new cards. */
export const NODE_H: Record<string, number> = {
  scene: 320,
  board: 380,
  character: 260,
  location: 240,
  asset: 280,
  previz: 380,
  console: 320,
  note: 160,
};

export type NodeKind = 'scene' | 'board' | 'character' | 'location' | 'asset' | 'previz' | 'console' | 'note';

const KINDS = new Set(Object.keys(NODE_W));

export function nodeKind(nodeId: string): NodeKind | null {
  const kind = nodeId.slice(0, nodeId.indexOf(':'));
  return KINDS.has(kind) ? (kind as NodeKind) : null;
}

export const sceneNode = (sceneId: string) => `scene:${sceneId}`;
export const boardNode = (sceneId: string | 'episode') => `board:${sceneId}`;
export const characterNode = (id: string) => `character:${id}`;
export const locationNode = (id: string) => `location:${id}`;
export const assetNode = (id: string) => `asset:${id}`;
export const previzNode = (n: number) => `previz:${n}`;
export const consoleNode = (n: number) => `console:${n}`;
export const noteNode = (n: number) => `note:${n}`;

export function nodeKey(nodeId: string): string {
  return nodeId.slice(nodeId.indexOf(':') + 1);
}

/** Lowest free number for `console:<n>` / `note:<n>` / `previz:<n>` ids. */
export function nextNumber(layout: Layout, kind: 'console' | 'note' | 'previz'): number {
  const used = new Set(Object.keys(layout.nodes).filter((id) => id.startsWith(`${kind}:`)).map((id) => Number(nodeKey(id))));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

function widthOf(layout: Layout, nodeId: string): number {
  const box = layout.nodes[nodeId];
  return box?.w ?? NODE_W[nodeKind(nodeId) ?? 'scene'];
}

function heightOf(layout: Layout, nodeId: string): number {
  const box = layout.nodes[nodeId];
  return box?.h ?? NODE_H[nodeKind(nodeId) ?? 'scene'];
}

function overlaps(layout: Layout, x: number, y: number, w: number, h: number, ignore?: string): boolean {
  for (const [id, box] of Object.entries(layout.nodes)) {
    if (id === ignore) continue;
    if (x < box.x + widthOf(layout, id) && box.x < x + w && y < box.y + heightOf(layout, id) && box.y < y + h) return true;
  }
  return false;
}

/** Bounding box of everything on the canvas (empty canvas → null). */
export function contentBounds(layout: Layout): { x: number; y: number; w: number; h: number } | null {
  const ids = Object.keys(layout.nodes);
  if (!ids.length) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const id of ids) {
    const box = layout.nodes[id];
    x1 = Math.min(x1, box.x);
    y1 = Math.min(y1, box.y);
    x2 = Math.max(x2, box.x + widthOf(layout, id));
    y2 = Math.max(y2, box.y + heightOf(layout, id));
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/**
 * Put a new card somewhere sensible: right of `prevNodeId` when that slot is free, else below it,
 * else on a fresh row under everything. Returns the box (already written into the layout).
 */
export function placeNode(layout: Layout, nodeId: string, w?: number, prevNodeId?: string): NodeBox {
  const kind = nodeKind(nodeId) ?? 'scene';
  const width = w ?? NODE_W[kind];
  const height = NODE_H[kind];
  const gap = 80;
  const candidates: { x: number; y: number }[] = [];
  const prev = prevNodeId ? layout.nodes[prevNodeId] : undefined;
  if (prev) {
    candidates.push({ x: prev.x + widthOf(layout, prevNodeId!) + gap, y: prev.y });
    candidates.push({ x: prev.x, y: prev.y + heightOf(layout, prevNodeId!) + 40 });
  }
  const bounds = contentBounds(layout);
  const left = bounds ? bounds.x : 60;
  const bottom = bounds ? bounds.y + bounds.h + 60 : 40;
  candidates.push({ x: left, y: bottom });
  let chosen = candidates.find((c) => !overlaps(layout, c.x, c.y, width, height, nodeId));
  if (!chosen) {
    // everything overlaps: walk down in rows until a free one appears
    let y = bottom;
    while (overlaps(layout, left, y, width, height, nodeId)) y += height + 60;
    chosen = { x: left, y };
  }
  const box: NodeBox = { x: Math.round(chosen.x), y: Math.round(chosen.y), w: width };
  layout.nodes[nodeId] = box;
  return box;
}

/**
 * Nearest free spot for a new card at an intended point: the anchor is kept when nothing overlaps
 * there, otherwise the search nudges right (a card + gap at a time, a few tries) and then down a
 * row, until a free rectangle is found. Pure — the caller writes the result into the layout.
 */
export function freeSpot(layout: Layout, x: number, y: number, w: number, h: number, ignore?: string): { x: number; y: number } {
  const stepX = w + 80;
  const stepY = h + 60;
  const triesPerRow = 4;
  for (let attempt = 0; attempt < triesPerRow * 60; attempt++) {
    const row = Math.floor(attempt / triesPerRow);
    const col = attempt % triesPerRow;
    const cx = Math.round(x + col * stepX);
    const cy = Math.round(y + row * stepY);
    if (!overlaps(layout, cx, cy, w, h, ignore)) return { x: cx, y: cy };
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export interface TidySizes {
  [nodeId: string]: { w?: number; h?: number };
}

/**
 * Grid auto-arrangement ("整理画布"): scenes in story order flow left→right in columns, wrapping
 * after `columns` columns; everything attached to a scene (board, characters, locations, assets) is
 * stacked under it inside the same column. A column is as wide as its widest card (a 780px board
 * next to a 400px scene) and as tall as the sum of every card's expanded height, so cards never
 * overlap at 100%. A card attached to several scenes (a character who appears in every scene) is
 * placed once, under the first scene that uses it. Unattached cards go in rows below.
 *
 * `sizes` carries the measured expanded sizes from the canvas (the layout box's own w / h wins);
 * the pure fallback keeps unit tests and early renders deterministic.
 */
export function tidyLayout(layout: Layout, order: string[], related: Record<string, string[]>, columns = 3, sizes: TidySizes = {}): void {
  const colGap = 80;
  const rowGap = 60;
  const firstGap = 40;
  const stackGap = 24;
  const width = (id: string) => layout.nodes[id]?.w ?? sizes[id]?.w ?? NODE_W[nodeKind(id) ?? 'scene'] ?? 400;
  const height = (id: string) => layout.nodes[id]?.h ?? sizes[id]?.h ?? NODE_H[nodeKind(id) ?? 'scene'] ?? 320;
  const cols = Math.max(1, Math.floor(columns));
  const seen = new Set<string>();
  const groups: { ids: string[]; width: number; height: number }[] = [];
  for (const sceneId of order) {
    const id = `scene:${sceneId}`;
    if (!layout.nodes[id] || seen.has(id)) continue;
    seen.add(id);
    const ids = [id];
    for (const rel of related[sceneId] ?? []) {
      if (rel === id || seen.has(rel) || !layout.nodes[rel]) continue;
      seen.add(rel);
      ids.push(rel);
    }
    let w = 0;
    let h = 0;
    ids.forEach((nid, i) => {
      w = Math.max(w, width(nid));
      h += (i === 0 ? 0 : i === 1 ? firstGap : stackGap) + height(nid);
    });
    groups.push({ ids, width: w, height: h });
  }
  let x = 60;
  let y = 40;
  let column = 0;
  let rowHeight = 0;
  for (const group of groups) {
    let below = y;
    group.ids.forEach((nid, i) => {
      if (i > 0) below += i === 1 ? firstGap : stackGap;
      layout.nodes[nid] = { ...layout.nodes[nid], x: Math.round(x), y: Math.round(below) };
      below += height(nid);
    });
    rowHeight = Math.max(rowHeight, group.height);
    x += group.width + colGap;
    column++;
    if (column >= cols) {
      column = 0;
      x = 60;
      y += rowHeight + rowGap;
      rowHeight = 0;
    }
  }
  // leftovers (notes, console, unattached references) start on a fresh row under the scene grid
  if (groups.length && column !== 0) {
    y += rowHeight + rowGap;
  } else if (!groups.length) {
    y = 40;
  }
  x = 60;
  column = 0;
  rowHeight = 0;
  for (const id of Object.keys(layout.nodes)) {
    if (seen.has(id)) continue;
    seen.add(id);
    layout.nodes[id] = { ...layout.nodes[id], x: Math.round(x), y: Math.round(y) };
    x += width(id) + colGap;
    rowHeight = Math.max(rowHeight, height(id));
    if (++column >= cols) {
      column = 0;
      x = 60;
      y += rowHeight + rowGap;
      rowHeight = 0;
    }
  }
}
