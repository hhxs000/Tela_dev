// Capsule ink: the text colour for a chip tinted with a type colour.
// Type colours are data (a block type carries its own hex and the user may pick any), so the
// "same colour, darkened until it reads" rule is computed here rather than written in CSS.
import type { JSX } from 'preact';

/** `#rgb` / `#rrggbb` (a value with alpha keeps its first three channels) → [r, g, b]; null for anything else */
export function rgbOf(color: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length <= 4) h = [...h.slice(0, 3)].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
type Rgb = [number, number, number];
/** the sheets of --sheet in tokens.css: light, dark */
const SHEET: [Rgb, Rgb] = [
  [255, 255, 255],
  [0x16, 0x18, 0x1d],
];
/** the capsule background is its colour at 12 % over the sheet */
const TINT = 0.12;
/** WCAG AA for small text, with a hair to spare */
const READABLE = 4.6;

const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** WCAG contrast ratio between two colours */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `a` with `share` of `b` in it */
const mix = (a: Rgb, b: Rgb, share: number): Rgb => a.map((v, i) => v + (b[i] - v) * share) as Rgb;

/** the colour moved the shortest way towards `target` that still reads on its own tint over `sheet` */
function towards(color: Rgb, sheet: Rgb, target: Rgb): Rgb {
  const bg = mix(sheet, color, TINT);
  for (let t = 0; t <= 1; t += 0.02) {
    const cand = mix(color, target, t);
    if (contrast(cand, bg) >= READABLE) return cand;
  }
  return target;
}

const hex = (rgb: Rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

const cache = new Map<string, string>();

/** `color` darkened (light mode) or lightened (dark mode) just enough to be text on its 12 % tint; '' when it is not a hex colour */
export function capsuleInk(color: string): string {
  let ink = cache.get(color);
  if (ink === undefined) {
    const rgb = rgbOf(color);
    ink = rgb ? `light-dark(${hex(towards(rgb, SHEET[0], BLACK))}, ${hex(towards(rgb, SHEET[1], WHITE))})` : '';
    cache.set(color, ink);
  }
  return ink;
}

/** inline style tinting an element with a block type colour through --cue; the ink comes along when the colour is a real hex */
export function cueStyle(color: string): JSX.CSSProperties {
  const ink = capsuleInk(color);
  return { '--cue': color, ...(ink ? { '--cue-ink': ink } : {}) } as JSX.CSSProperties;
}

/** inline style tinting an element with the tone of a character / location / asset card (--tone-* in tokens.css carry their own ink) */
export function toneStyle(kind: 'character' | 'location' | 'asset', extra?: JSX.CSSProperties): JSX.CSSProperties {
  return { '--cue': `var(--tone-${kind})`, '--cue-ink': `var(--tone-${kind}-ink)`, ...extra } as JSX.CSSProperties;
}
