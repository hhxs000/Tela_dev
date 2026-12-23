// The canvas's mutable view-state and viewport commands: the vp signal, the live gesture offsets,
// measured card sizes, the debounced viewport save, and the placement / reveal helpers used by the
// stage, the add menu, the dock and other views (revealOnCanvas, fitView, zoomBy, openAddAtCenter).
import { signal } from '@preact/signals';
import { NODE_H, NODE_W, consoleNode, freeSpot, nextNumber, nodeKind, noteNode, previzNode, sceneNode } from '../../core/layout';
import { newId } from '../../core/ids';
import type { Episode, NodeBox, Viewport } from '../../core/types';
import { commit, episode, setLayout, S } from '../state/store';
import { vp } from '../state/state';
import { hostReserve } from '../state/canvasPrefs';
import { clearViewportTimer, setViewportTimer } from '../state/viewportTimer';
import { nw } from './geometry';
import type { Gesture } from './geometry';

export { vp };
export const gesture = signal<Gesture | null>(null);
/** live offsets while dragging / resizing (keeps re-renders to the moved cards) */
export const dragLive = signal<{ ids: string[]; dx: number; dy: number } | null>(null);
export const resizeLive = signal<{ id: string; w: number; h: number | null } | null>(null);
/**
 * Card sizes for layout decisions (tidy / fit / reveal / marquee): the *expanded* size, so it stays
 * the same when semantic zoom collapses the card's body at far zoom. The far card body is laid out
 * out-of-flow (see nodes.css), so its expanded height can still be measured while zoomed out.
 */
export const measured = signal<Record<string, { w: number; h: number }>>({});
/** Card sizes as actually painted right now (compact while zoomed out) — wires anchor to these. */
export const rendered = signal<Record<string, { w: number; h: number }>>({});
export const addMenu = signal<{ x: number; y: number } | null>(null);

export const nh = (box: NodeBox | undefined, id: string) => box?.h ?? measured.value[id]?.h ?? NODE_H[nodeKind(id) ?? 'scene'] ?? 240;

/** Height a card has in its normal (expanded) state, even while it is rendered compact at far zoom. */
export function expandedHeight(node: HTMLElement): number {
  const inline = parseFloat(node.style.height);
  if (Number.isFinite(inline) && inline > 0) return Math.round(inline);
  const head = node.querySelector<HTMLElement>('.node-head');
  const body = node.querySelector<HTMLElement>('.node-body');
  const foot = node.querySelector<HTMLElement>('.node-foot');
  const border = node.offsetHeight - node.clientHeight;
  return Math.max(0, Math.round((head?.offsetHeight ?? 0) + (body?.offsetHeight ?? 0) + (foot?.offsetHeight ?? 0) + border));
}

/** Fresh expanded sizes straight from the DOM (also refreshes the measured signal). */
export function measureExpanded(el: HTMLElement | null): Record<string, { w: number; h: number }> {
  const out: Record<string, { w: number; h: number }> = {};
  if (!el) return out;
  for (const node of el.querySelectorAll<HTMLElement>('.node[data-node]')) {
    const id = node.dataset.node;
    if (!id) continue;
    out[id] = { w: node.offsetWidth, h: expandedHeight(node) };
  }
  measured.value = { ...measured.value, ...out };
  return out;
}

export function scheduleViewportSave() {
  clearViewportTimer();
  // capture both: the episode may be switched, and `vp` reloaded, before the timer fires
  const epId = episode.value?.id;
  const viewport = vp.value;
  const id = window.setTimeout(() => {
    setViewportTimer(0);
    if (epId) setLayout(epId, {}, viewport);
  }, 700);
  setViewportTimer(id);
}

/** The part of the canvas not hidden behind the top bar, the bottom dock / zoom pill or the mock badge. */
function safeArea(el: HTMLElement, r: DOMRect) {
  const gap = 12;
  let top = 16;
  for (const sel of ['.topbar', '.mock-banner']) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const b = node.getBoundingClientRect();
    if (b.height > 0) top = Math.max(top, b.bottom - r.top + gap);
  }
  let bottom = r.height - 16;
  for (const sel of ['.dock', '.zoom']) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const b = node.getBoundingClientRect();
    if (b.width > 0 && b.height > 0 && b.top >= r.top && b.top <= r.bottom) bottom = Math.min(bottom, b.top - r.top - gap);
  }
  return { left: 24, right: Math.max(48, r.width - 24), top, bottom: Math.max(top + 80, bottom) };
}

/** The bottom-right area kept clear for the host chat composer (null when avoidance is off). */
function hostBox(r: DOMRect) {
  const pref = hostReserve.value;
  if (!pref.enabled || pref.width <= 0 || pref.height <= 0) return null;
  return { left: r.width - pref.width, top: r.height - pref.height, right: r.width, bottom: r.height, gap: 12 };
}

/** Compute the fitted camera for a layout without touching the DOM — used by fitView and by 整理. */
export function fitFor(
  el: HTMLElement | null,
  layout: { nodes: Record<string, NodeBox> },
  sizes: Record<string, { w?: number; h?: number }> = measured.value,
): Viewport | null {
  if (!el) return null;
  const ids = Object.keys(layout.nodes);
  if (!ids.length) return { x: 60, y: 40, zoom: 1 };
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const id of ids) {
    const box = layout.nodes[id];
    const w = box.w ?? sizes[id]?.w ?? NODE_W[nodeKind(id) ?? 'scene'] ?? 400;
    const h = box.h ?? sizes[id]?.h ?? NODE_H[nodeKind(id) ?? 'scene'] ?? 320;
    x1 = Math.min(x1, box.x);
    y1 = Math.min(y1, box.y);
    x2 = Math.max(x2, box.x + w);
    y2 = Math.max(y2, box.y + h);
  }
  const r = el.getBoundingClientRect();
  const area = safeArea(el, r);
  const fitInto = (right: number, bottom: number): Viewport => {
    const availW = Math.max(1, right - area.left);
    const availH = Math.max(1, bottom - area.top);
    const zoom = Math.max(0.2, Math.min(1, availW / Math.max(1, x2 - x1), availH / Math.max(1, y2 - y1)));
    const cx = (area.left + right) / 2;
    const cy = (area.top + bottom) / 2;
    return { zoom, x: cx - ((x1 + x2) / 2) * zoom, y: cy - ((y1 + y2) / 2) * zoom };
  };
  let view = fitInto(area.right, area.bottom);
  const host = hostBox(r);
  if (host) {
    const screen = { left: view.x + x1 * view.zoom, right: view.x + x2 * view.zoom, top: view.y + y1 * view.zoom, bottom: view.y + y2 * view.zoom };
    const hits = screen.right > host.left - host.gap && screen.left < host.right + host.gap && screen.bottom > host.top - host.gap && screen.top < host.bottom + host.gap;
    if (hits && host.top - host.gap < area.bottom) view = fitInto(area.right, Math.max(area.top + 80, host.top - host.gap));
  }
  return view;
}

export function fitView(el: HTMLElement | null, layout: { nodes: Record<string, NodeBox> }) {
  if (!el) return;
  const ids = Object.keys(layout.nodes);
  if (!ids.length) {
    vp.value = { x: 60, y: 40, zoom: 1 };
    return;
  }
  const sizes = ids.some((id) => !measured.value[id]) ? measureExpanded(el) : measured.value;
  const view = fitFor(el, layout, sizes);
  if (!view) return;
  vp.value = view;
  scheduleViewportSave();
}

export function zoomBy(factor: number, el: HTMLElement | null) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const v = vp.value;
  const zoom = Math.min(2.5, Math.max(0.2, v.zoom * factor));
  const cx = r.width / 2;
  const cy = r.height / 2;
  vp.value = { zoom, x: cx - ((cx - v.x) * zoom) / v.zoom, y: cy - ((cy - v.y) * zoom) / v.zoom };
  scheduleViewportSave();
}

/** Box for a new card at the intended point, nudged to the nearest free rectangle when it is taken. */
export function freeBox(ep: Episode, nodeId: string, world: { x: number; y: number }, w?: number): NodeBox {
  const kind = nodeKind(nodeId) ?? 'scene';
  const width = Math.round(w ?? NODE_W[kind]);
  const spot = freeSpot(structuredClone(ep.layout), world.x, world.y, width, NODE_H[kind], nodeId);
  return { ...spot, w: width };
}

/**
 * Pan (zooming out just enough when the card is wider than the panel, never below 0.5) so a card
 * that was just added — or moved by a command — is fully visible, clear of the top bar, the dock
 * and the host chat reserve. Skipped when it already sits inside that area, so ordinary drags by
 * the user never yank the view around.
 */
export function revealNode(el: HTMLElement | null, nodeId: string, box: NodeBox) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const w = nw(box, nodeId);
  const h = nh(box, nodeId);
  const area = safeArea(el, r);
  const cur = vp.value;
  const sx = cur.x + box.x * cur.zoom;
  const sy = cur.y + box.y * cur.zoom;
  // a card that sits in the host chat's horizontal band must also stay above it
  let bottomLimit = area.bottom;
  const host = hostBox(r);
  if (host && sx + w * cur.zoom > host.left - host.gap) bottomLimit = Math.min(bottomLimit, host.top - host.gap);
  if (sx >= area.left && sy >= area.top && sx + w * cur.zoom <= area.right && sy + h * cur.zoom <= bottomLimit) return;
  const usableW = Math.max(120, area.right - area.left);
  const zoom = w * cur.zoom > usableW ? Math.max(0.5, usableW / w) : cur.zoom;
  const usableH = Math.max(80, bottomLimit - area.top);
  const x = w * zoom > usableW ? area.left - box.x * zoom : (area.left + area.right) / 2 - (box.x + w / 2) * zoom;
  const y = area.top - box.y * zoom + Math.max(0, (usableH - h * zoom) / 2);
  vp.value = { zoom, x, y };
  scheduleViewportSave();
}

/** Reveal a card from anywhere (add menu, scene card menu, libraries) — the canvas element is a singleton. */
export function revealOnCanvas(nodeId: string, box: NodeBox) {
  revealNode(document.querySelector('.canvas'), nodeId, box);
}

export function addSceneAt(world: { x: number; y: number }) {
  const ep = episode.value;
  if (!ep) return;
  const id = newId('scene');
  const box = freeBox(ep, sceneNode(id), world);
  commit([
    { op: 'add_scene', episodeId: ep.id, scene: { id, blocks: [{}] } },
    { op: 'set_layout', episodeId: ep.id, nodes: { [sceneNode(id)]: box } },
  ]);
  revealOnCanvas(sceneNode(id), box);
  S.selection.value = [sceneNode(id)];
  S.focus.value = { episodeId: ep.id, sceneId: id, nonce: Date.now() };
}

export function addSimple(kind: 'console' | 'note' | 'previz', world: { x: number; y: number }) {
  const ep = episode.value;
  if (!ep) return;
  const id = kind === 'console' ? consoleNode(nextNumber(ep.layout, 'console')) : kind === 'previz' ? previzNode(nextNumber(ep.layout, 'previz')) : noteNode(nextNumber(ep.layout, 'note'));
  const box = freeBox(ep, id, world);
  commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: box } }]);
  revealOnCanvas(id, box);
  S.selection.value = [id];
}

/** Opens the add menu in the middle of the visible canvas (used by the dock button). */
export function openAddAtCenter() {
  addMenu.value = { x: Math.max(12, window.innerWidth / 2 - 125), y: Math.max(70, window.innerHeight / 2 - 200) };
}
