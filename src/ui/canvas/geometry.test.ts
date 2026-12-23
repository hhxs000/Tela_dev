// Unit tests for the pure canvas geometry (computeWires / nodesInRect) — no DOM, no signals.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCharacter, createProject, createScene } from '../../core/defaults';
import { sceneNode } from '../../core/layout';
import { bezier, computeWires, nodesInRect } from './geometry';
import type { WireView } from './geometry';

/** A project with two scenes side by side (60,40 and 600,40), default 400px card width. */
function twoScenes() {
  const p = createProject('画布测试');
  const ep = p.episodes[0];
  delete ep.layout.nodes['console:1']; // keep the fixture to just the two scene cards
  const s1 = ep.scenes[0];
  const s2 = createScene();
  p.scenes[s2.id] = s2;
  ep.scenes.push(s2.id);
  ep.layout.nodes[sceneNode(s2.id)] = { x: 600, y: 40, w: 400 };
  return { p, ep, s1, s2 };
}

const NO_VIEW: WireView = { gesture: null, live: null, resize: null, measured: {} };

test('order wire runs from the previous scene out port to the next scene in port', () => {
  const { p, ep, s1, s2 } = twoScenes();
  const wires = computeWires(p, ep, NO_VIEW);
  const order = wires.filter((w) => w.cls === 'is-order');
  assert.equal(order.length, 1);
  // out port of scene:s1 (60+400, 40+26) → in port of scene:s2 (600, 66)
  assert.equal(order[0].d, 'M 460 66 C 530 66, 530 66, 600 66');
  assert.equal(order[0].key, `o${s2.id}`);
  assert.ok(s1);
});

test('wire endpoints follow a card while it is dragged (live offsets)', () => {
  const { p, ep, s2 } = twoScenes();
  const wires = computeWires(p, ep, { ...NO_VIEW, live: { ids: [sceneNode(ep.scenes[0])], dx: 50, dy: 10 } });
  const order = wires.find((w) => w.cls === 'is-order');
  assert.ok(order);
  // out port moved to (510, 76); the curve's control points follow (bezier b clamps at 55 here)
  assert.equal(order.d, 'M 510 76 C 565 76, 545 66, 600 66');
  assert.equal(order.key, `o${s2.id}`);
});

test('cast / location / asset wires are ref wires from the card to the scene', () => {
  const { p, ep, s1 } = twoScenes();
  const scene = p.scenes[s1];
  p.characters['c1'] = createCharacter(); // castOf only lists characters that exist
  scene.cast = ['c1'];
  scene.locationId = 'loc1';
  scene.refs = ['a1'];
  ep.layout.nodes['character:c1'] = { x: 60, y: 500, w: 300 };
  ep.layout.nodes['location:loc1'] = { x: 400, y: 500, w: 300 };
  ep.layout.nodes['asset:a1'] = { x: 740, y: 500, w: 260 };
  const wires = computeWires(p, ep, NO_VIEW);
  const cast = wires.find((w) => w.key === `c${s1}c1`);
  const loc = wires.find((w) => w.key === `l${s1}`);
  const asset = wires.find((w) => w.key === `a${s1}a1`);
  assert.ok(cast && loc && asset);
  assert.equal(cast.cls, 'is-ref');
  // the wire starts at the character card's out port and ends at the scene's in port
  assert.ok(cast.d.startsWith('M 360 526 C'));
  assert.ok(cast.d.endsWith(', 60 66'));
  assert.equal(cast.from, 'character:c1');
  assert.equal(cast.to, sceneNode(s1));
});

test('a wire climbing far up from a card below sweeps in one curve: its handles reach beyond the horizontal gap', () => {
  assert.equal(bezier(360, 1026, 540, 66), 'M 360 1026 C 600 1026, 300 66, 540 66');
  assert.equal(bezier(460, 66, 600, 66), 'M 460 66 C 530 66, 530 66, 600 66');
});

test('the wires joined to a selected card are lit, whichever end it is on', () => {
  const { p, ep, s1, s2 } = twoScenes();
  ep.layout.nodes[`board:${s1}`] = { x: 60, y: 600, w: 780 };
  assert.ok(computeWires(p, ep, NO_VIEW).every((w) => !w.lit));
  const wires = computeWires(p, ep, { ...NO_VIEW, focus: [sceneNode(s1)] });
  // the order wire (the scene is its sending end) and the board's child wire (its receiving end)
  assert.deepEqual(
    wires.filter((w) => w.lit).map((w) => w.key).sort(),
    [`o${s2.id}`, `b${s1}`].sort(),
  );
  assert.equal(wires.find((w) => w.key === `b${s1}`)?.from, sceneNode(s1));
  assert.equal(wires.find((w) => w.key === `b${s1}`)?.to, `board:${s1}`);
});

test('a board card gets a child wire from the scene bottom centre', () => {
  const { p, ep, s1 } = twoScenes();
  ep.layout.nodes[`board:${s1}`] = { x: 60, y: 600, w: 780 };
  const wires = computeWires(p, ep, NO_VIEW);
  const child = wires.find((w) => w.key === `b${s1}`);
  assert.ok(child);
  assert.equal(child.cls, 'is-child');
  assert.ok(child.d.startsWith('M 260 '));
});

test('an active link gesture adds a temp wire from the dragged port to the pointer', () => {
  const { p, ep } = twoScenes();
  const wires = computeWires(p, ep, { ...NO_VIEW, gesture: { type: 'link', from: sceneNode(ep.scenes[0]), x: 800, y: 300, over: null } });
  const temp = wires.find((w) => w.key === 'temp');
  assert.ok(temp);
  assert.equal(temp.cls, 'is-temp');
  assert.ok(temp.d.startsWith('M 460 66 C'));
  assert.ok(temp.d.endsWith(', 800 300'));
});

test('nodesInRect hits only the cards intersecting the marquee rectangle', () => {
  const { ep } = twoScenes();
  const v = { x: 0, y: 0, zoom: 1 };
  assert.deepEqual(nodesInRect(ep.layout, v, { x1: 580, y1: 0, x2: 700, y2: 100 }, {}), [sceneNode(ep.scenes[1])]);
  assert.deepEqual(nodesInRect(ep.layout, v, { x1: 0, y1: 0, x2: 1100, y2: 400 }, {}).sort(), [sceneNode(ep.scenes[0]), sceneNode(ep.scenes[1])].sort());
  assert.deepEqual(nodesInRect(ep.layout, v, { x1: 0, y1: 500, x2: 1100, y2: 600 }, {}), []);
});

test('a previz card gets a wire from its storyboard card (or the scene card when there is no board)', () => {
  const { p, ep, s1 } = twoScenes();
  ep.layout.nodes['previz:1'] = { x: 900, y: 600, w: 720, sceneId: s1 };
  const fromScene = computeWires(p, ep, NO_VIEW).find((w) => w.key === `p${s1}previz:1`);
  assert.ok(fromScene);
  assert.equal(fromScene.cls, 'is-previz');
  assert.equal(fromScene.from, sceneNode(s1));
  assert.equal(fromScene.to, 'previz:1');
  // with a storyboard card present the wire starts there instead
  ep.layout.nodes[`board:${s1}`] = { x: 60, y: 600, w: 780 };
  const fromBoard = computeWires(p, ep, NO_VIEW).find((w) => w.key === `p${s1}previz:1`);
  assert.equal(fromBoard?.from, `board:${s1}`);
  // no bound scene → no wire
  ep.layout.nodes['previz:2'] = { x: 900, y: 1100, w: 720 };
  assert.ok(!computeWires(p, ep, NO_VIEW).some((w) => w.key.includes('previz:2')));
});
