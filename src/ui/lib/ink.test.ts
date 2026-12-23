// Unit tests for capsule ink and the block type colour migration — pure functions, no DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_BLOCK_TYPES, withCurrentBlockColors } from '../../core/defaults';
import { capsuleInk, contrast, rgbOf } from './ink';

type Rgb = [number, number, number];
const LIGHT: Rgb = [255, 255, 255];
const DARK: Rgb = [0x16, 0x18, 0x1d];
/** the capsule background: its colour at 12 % over a sheet */
const tinted = (color: string, sheet: Rgb): Rgb => sheet.map((v, i) => v + (rgbOf(color)![i] - v) * 0.12) as Rgb;

test('rgbOf reads short and long hex, drops alpha, rejects the rest', () => {
  assert.deepEqual(rgbOf('#abc'), [170, 187, 204]);
  assert.deepEqual(rgbOf('#30B0C7'), [48, 176, 199]);
  assert.deepEqual(rgbOf('#ff950080'), [255, 149, 0]);
  assert.equal(rgbOf('var(--faint)'), null);
  assert.equal(rgbOf('red'), null);
});

test('a value that is not a hex colour gets no ink, so --cue-ink falls back to the colour', () => {
  assert.equal(capsuleInk('var(--faint)'), '');
});

test('every built-in type colour reads as text on its own tint, in light and in dark', () => {
  for (const t of DEFAULT_BLOCK_TYPES) {
    const [onLight, onDark] = capsuleInk(t.color).match(/#[0-9a-f]{6}/g)!;
    assert.ok(contrast(rgbOf(onLight)!, tinted(t.color, LIGHT)) >= 4.5, `${t.id} on the light sheet`);
    assert.ok(contrast(rgbOf(onDark)!, tinted(t.color, DARK)) >= 4.5, `${t.id} on the dark sheet`);
  }
});

test('the ink moves the shortest way: a colour that already reads stays, a light one goes darker', () => {
  assert.equal(capsuleInk('#8e8e93'), 'light-dark(#6c6c70, #8e8e93)');
  assert.equal(capsuleInk('#ff9500'), 'light-dark(#9e5c00, #ff9500)');
  assert.equal(capsuleInk('#123456').startsWith('light-dark(#123456,'), true);
});

test('a saved built-in still in its pre-palette colour follows the default; a chosen colour and custom types stay', () => {
  const environment = DEFAULT_BLOCK_TYPES.find((t) => t.id === 'environment')!;
  const dialogue = DEFAULT_BLOCK_TYPES.find((t) => t.id === 'dialogue')!;
  const saved = [
    { ...environment, color: '#107461' },
    { ...dialogue, color: '#B0266A' },
    { id: 'custom_1', label: '新类型', kind: 'custom' as const, color: '#107461', builtIn: false },
  ];
  const out = withCurrentBlockColors(saved)!;
  assert.equal(out[0].color, environment.color);
  assert.equal(out[1].color, '#B0266A');
  assert.equal(out[2].color, '#107461');
  assert.equal(withCurrentBlockColors(undefined), undefined);
});
