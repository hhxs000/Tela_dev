import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSampleProject } from './sample';
import { DEFAULT_BLOCK_TYPES } from './defaults';
import { NODE_H, NODE_W } from './layout';

test('createSampleProject: the 雨夜灯塔 first-run demo is complete and consistent', () => {
  const p = createSampleProject();
  assert.equal(p.title, '雨夜灯塔');
  assert.ok(p.logline);
  assert.ok(p.genre);
  assert.ok(p.format);

  const ep = p.episodes[0];
  assert.equal(ep.title, '第 1 集');
  assert.ok(ep.hook);
  assert.equal(p.settings.targetSeconds, 60);
  assert.equal(p.settings.maxShotSeconds, 5);

  // exactly 3 scenes, 6 shots (2+2+2), every shot ≤ 5 s and fully filled
  assert.equal(ep.scenes.length, 3);
  const shots = Object.values(p.shots);
  assert.equal(shots.length, 6);
  for (const id of ep.scenes) {
    assert.equal(p.scenes[id].shots.length, 2, '2+2+2 shots');
  }
  for (const shot of shots) {
    assert.ok(shot.duration <= 5, `shot ≤ 5 s, got ${shot.duration}`);
    assert.ok(shot.size);
    assert.ok(shot.movement);
    assert.ok(shot.visual);
    assert.ok(shot.dialogue, 'every shot carries its line');
    assert.ok(shot.sfx);
    assert.ok(shot.refs.length > 0);
  }

  // at least one sound, one music and one transition block
  const kinds = ep.scenes.flatMap((id) => p.scenes[id].blocks).map((b) => DEFAULT_BLOCK_TYPES.find((t) => t.id === b.type)?.kind);
  assert.ok(kinds.includes('sound'));
  assert.ok(kinds.includes('music'));
  assert.ok(kinds.includes('transition'));

  // 2 characters + 1 location, fully described
  const chars = Object.values(p.characters);
  assert.equal(chars.length, 2);
  for (const c of chars) {
    assert.ok(c.look);
    assert.ok(c.wardrobe);
    assert.ok(c.personality);
    assert.ok(c.voice);
  }
  const xiaoman = chars.find((c) => c.name === '小满');
  const lao = chars.find((c) => c.name === '老陈');
  assert.ok(xiaoman && lao);
  const locations = Object.values(p.locations);
  assert.equal(locations.length, 1);
  assert.equal(locations[0].name, '南港码头');
  assert.ok(locations[0].look);
  assert.ok(locations[0].mood);

  // dialogues reference characters by id; one shot references both characters without a firstFrame
  const blocks = ep.scenes.flatMap((id) => p.scenes[id].blocks);
  for (const b of blocks) {
    if (b.type === 'dialogue') {
      assert.ok(b.speaker && p.characters[b.speaker], 'dialogue uses speaker ids');
      assert.ok(b.text);
    }
  }
  assert.ok(shots.some((s) => s.refs.includes(xiaoman.id) && s.refs.includes(lao.id) && !s.firstFrame));

  // no assets: the demo ships without files on disk
  assert.deepEqual(Object.keys(p.assets), []);

  // ---- canvas layout ----
  const nodes = ep.layout.nodes;
  const [s1, s2, s3] = ep.scenes;
  assert.deepEqual([nodes[`scene:${s1}`].x, nodes[`scene:${s2}`].x, nodes[`scene:${s3}`].x], [60, 540, 1020]);
  assert.ok([s1, s2, s3].every((id) => nodes[`scene:${id}`].y === 40));
  assert.ok([s1, s2, s3].every((id) => nodes[`board:${id}`]), 'a board card per scene');
  assert.equal(nodes['console:1'].x, 1140);
  assert.equal(nodes['console:1'].y, 1000);
  assert.equal(nodes[`character:${xiaoman.id}`].y, 1000);
  assert.equal(nodes[`character:${lao.id}`].y, 1000);
  assert.equal(nodes[`location:${locations[0].id}`].y, 1000);
  // boards sit directly under their own scene column, same 400 px width (no wide 780 px tables
  // pushing scene 3 off screen anymore) and below the tallest scene card (539px)
  assert.ok([s1, s2, s3].every((id) => nodes[`board:${id}`].y === 620));
  assert.ok([s1, s2, s3].every((id) => nodes[`board:${id}`].w === 400));
  assert.deepEqual([nodes[`board:${s1}`].x, nodes[`board:${s2}`].x, nodes[`board:${s3}`].x], [60, 540, 1020]);

  // and nothing overlaps (using the same defaults the canvas uses for unwritten heights)
  const dims = (id: string) => {
    const kind = id.slice(0, id.indexOf(':'));
    const box = nodes[id];
    return { x: box.x, y: box.y, w: box.w ?? NODE_W[kind] ?? 400, h: box.h ?? NODE_H[kind] ?? 320 };
  };
  const ids = Object.keys(nodes);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = dims(ids[i]);
      const b = dims(ids[j]);
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, `${ids[i]} and ${ids[j]} overlap`);
    }
  }
});
