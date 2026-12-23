// The set_layout op: canvas node boxes (partial patches, null clears a field, null node removes it)
// and the episode viewport (zoom clamped to 0.1–4), validated but otherwise lenient.
import { clamp } from './shared';
import type { OpContext } from './shared';
import type { NodeBox, Viewport } from '../types';

export function setLayout(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { episodeOf } = ctx;
  const episode = episodeOf(index, o.episodeId);
  if (o.nodes && typeof o.nodes === 'object') {
    for (const [nodeId, box] of Object.entries(o.nodes as Record<string, Partial<NodeBox> | null>)) {
      if (box === null) delete episode.layout.nodes[nodeId];
      else {
        // null / undefined on a field (h: null = back to automatic height) clears that field
        const next: Record<string, unknown> = { ...(episode.layout.nodes[nodeId] ?? { x: 0, y: 0 }) };
        for (const [field, value] of Object.entries(box)) {
          if (value == null) delete next[field];
          else next[field] = value;
        }
        episode.layout.nodes[nodeId] = next as unknown as NodeBox;
      }
    }
  }
  const v = o.viewport as Viewport | undefined;
  if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.zoom)) {
    episode.layout.viewport = { x: v.x, y: v.y, zoom: clamp(v.zoom, 0.1, 4) };
  }
}
