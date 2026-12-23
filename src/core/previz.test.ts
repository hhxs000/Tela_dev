import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, OpError } from './ops';
import { createProject, DEFAULT_BLOCK_TYPES } from './defaults';
import { normalizeScenePreviz, previzDrift, snapshotOfShot } from './previz';
import type { Project, ScenePreviz } from './types';

const OPTS = { blockTypes: DEFAULT_BLOCK_TYPES };

/** A project with one scene, two shots and two image assets. */
function fixture() {
  const p0 = createProject('预演测试');
  const ep = p0.episodes[0];
  const sceneId = ep.scenes[0];
  p0.assets['a_one00001'] = { id: 'a_one00001', file: 'assets/one.png', name: 'one.png', kind: 'image', label: '首帧图', tags: [], bytes: 10 };
  p0.assets['a_two00001'] = { id: 'a_two00001', file: 'assets/two.png', name: 'two.png', kind: 'image', label: '尾帧图', tags: [], bytes: 10 };
  p0.assets['a_vid00001'] = { id: 'a_vid00001', file: 'assets/v.mp4', name: 'v.mp4', kind: 'video', label: '预演视频', tags: [], bytes: 10 };
  const { project } = applyOps(
    p0,
    [
      { op: 'add_shot', sceneId, shot: { id: 'sh_one00001', size: '全景', angle: '仰拍', movement: '环绕', duration: 5, visual: '两人并肩站在塔顶' } },
      { op: 'add_shot', sceneId, shot: { id: 'sh_two00001', size: '大远景', angle: '俯拍', movement: '缓慢拉远', duration: 4, visual: '灯塔光束扫过海面' } },
    ],
    OPTS,
  );
  return { project, ep, sceneId };
}

function previzOf(p: Project, sceneId: string): ScenePreviz {
  const one = p.shots['sh_one00001'];
  const two = p.shots['sh_two00001'];
  return {
    schema: 'storydesk.previz@1',
    updatedAt: '2026-12-23T00:00:00.000Z',
    fps: 24,
    resolution: [960, 540],
    keyframeResolution: [1280, 720],
    blockout: { kind: 'procedural-white-model', script: 'build.py', blend: 'scene.blend', scale: 'meters', upAxis: 'Z' },
    source: { dir: 'previz/' + sceneId, manifest: `previz/${sceneId}/previz.json`, script: `previz/${sceneId}/build.py`, blend: `previz/${sceneId}/scene.blend` },
    notes: '白模预演只提供空间与时序参考',
    shots: {
      'sh_one00001': {
        shotId: 'sh_one00001',
        snapshot: snapshotOfShot(one),
        firstFrame: 'a_one00001',
        lastFrame: 'a_two00001',
        video: 'a_vid00001',
        files: { firstFrame: 'first.png', lastFrame: 'last.png', video: 'clip.mp4' },
        lens: 28,
        actors: [{ characterId: 'c_gone0001', name: '小满', proxy: 'ProxyXiaoman' }],
        cameraKeys: [{ frame: 1, position: [1, 2, 3] }, { frame: 24, position: [2, 3, 4] }],
        targetKeys: [{ frame: 1, position: [0, 0, 10] }],
        renderedAt: '2026-12-23T00:00:00.000Z',
      },
      'sh_two00001': {
        shotId: 'sh_two00001',
        snapshot: snapshotOfShot(two),
        firstFrame: 'a_one00001',
        lastFrame: 'a_missing01',
        video: 'a_missing02',
        renderedAt: '2026-12-23T00:00:00.000Z',
      },
    },
  };
}

test('previzDrift: same snapshot → no drift; changed shot fields are listed in Chinese', () => {
  const { project, sceneId } = fixture();
  const shot = project.shots['sh_one00001'];
  const ps = previzOf(project, sceneId).shots['sh_one00001'];
  assert.deepEqual(previzDrift({ ...ps, snapshot: snapshotOfShot(shot) }, shot), []);
  const { project: changed } = applyOps(project, [{ op: 'update_shot', id: shot.id, patch: { visual: '改过的画面', duration: 3 } }], OPTS);
  assert.deepEqual(previzDrift(ps, changed.shots[shot.id]).sort(), ['画面', '时长'].sort());
});

test('normalizeScenePreviz: keeps valid camera keys / actors, rejects wrong schema', () => {
  assert.equal(normalizeScenePreviz({ schema: 'other@1', shots: {} }), null);
  const n = normalizeScenePreviz({
    schema: 'storydesk.previz@1',
    fps: 24,
    shots: {
      sh_1: {
        snapshot: { size: '中景', duration: 5.5 },
        cameraKeys: [{ frame: 1, position: [1, 2, 3] }, { frame: 'x', position: [1, 2, 3] }, { frame: 2, position: [1, 2] }],
        actors: [{ name: '小满', proxy: 'P' }, { name: '' }],
      },
    },
  });
  assert.ok(n);
  assert.equal(n!.shots.sh_1.cameraKeys?.length, 1);
  assert.equal(n!.shots.sh_1.snapshot.duration, 5.5);
  assert.equal(n!.shots.sh_1.actors?.length, 1);
  assert.equal(n!.shots.sh_1.actors?.[0].proxy, 'P');
});

test('set_previz: stores a record, drops dangling asset / character ids, fills missing snapshot from the shot', () => {
  const { project, sceneId } = fixture();
  const raw = previzOf(project, sceneId);
  raw.shots['sh_two00001'].snapshot = { size: '', angle: '', movement: '', duration: 0, visual: '' };
  const { project: next } = applyOps(project, [{ op: 'set_previz', sceneId, previz: raw }], OPTS);
  const previz = next.scenes[sceneId].previz!;
  assert.equal(previz.schema, 'storydesk.previz@1');
  const one = previz.shots['sh_one00001'];
  assert.equal(one.firstFrame, 'a_one00001');
  assert.equal(one.lastFrame, 'a_two00001');
  assert.equal(one.video, 'a_vid00001');
  assert.equal(one.actors?.[0].characterId, undefined, 'unknown character id is dropped');
  assert.equal(one.lens, 28);
  const two = previz.shots['sh_two00001'];
  assert.equal(two.firstFrame, 'a_one00001');
  assert.equal(two.lastFrame, undefined, 'missing asset id is dropped');
  assert.equal(two.video, undefined);
  assert.equal(two.snapshot.visual, '灯塔光束扫过海面', 'empty snapshot falls back to the current shot');
  assert.equal(previz.source?.dir, `previz/${sceneId}`);
  assert.equal(previz.fps, 24);
});

test('set_previz rejects shots that are not in the scene and wrong schema; an empty shot map is allowed', () => {
  const { project, sceneId } = fixture();
  const raw = previzOf(project, sceneId);
  assert.throws(() => applyOps(project, [{ op: 'set_previz', sceneId, previz: { ...raw, shots: { sh_elsewhere: { snapshot: {} } } } }], OPTS), OpError);
  assert.throws(() => applyOps(project, [{ op: 'set_previz', sceneId, previz: { ...raw, schema: 'nope' } }], OPTS), OpError);
  const { project: empty } = applyOps(project, [{ op: 'set_previz', sceneId, previz: { ...raw, shots: {} } }], OPTS);
  assert.deepEqual(empty.scenes[sceneId].previz?.shots, {});
});

test('clear_previz removes the scene record', () => {
  const { project, sceneId } = fixture();
  const { project: withPreviz } = applyOps(project, [{ op: 'set_previz', sceneId, previz: previzOf(project, sceneId) }], OPTS);
  const { project: cleared } = applyOps(withPreviz, [{ op: 'clear_previz', sceneId }], OPTS);
  assert.equal(cleared.scenes[sceneId].previz, undefined);
});

test('remove_shot drops that shot entry from scene.previz', () => {
  const { project, sceneId } = fixture();
  const { project: withPreviz } = applyOps(project, [{ op: 'set_previz', sceneId, previz: previzOf(project, sceneId) }], OPTS);
  const { project: after } = applyOps(withPreviz, [{ op: 'remove_shot', id: 'sh_one00001' }], OPTS);
  assert.equal(after.scenes[sceneId].previz?.shots['sh_one00001'], undefined);
  assert.ok(after.scenes[sceneId].previz?.shots['sh_two00001']);
});

test('remove_asset scrubs previz video / firstFrame / lastFrame references', () => {
  const { project, sceneId } = fixture();
  const { project: withPreviz } = applyOps(project, [{ op: 'set_previz', sceneId, previz: previzOf(project, sceneId) }], OPTS);
  const { project: after } = applyOps(withPreviz, [{ op: 'remove_asset', id: 'a_vid00001' }], OPTS);
  const one = after.scenes[sceneId].previz!.shots['sh_one00001'];
  assert.equal(one.video, undefined);
  assert.equal(one.firstFrame, 'a_one00001');
  assert.equal(one.lastFrame, 'a_two00001');
});

test('remove_scene removes previz cards bound to it from every episode layout', () => {
  const { project, ep, sceneId } = fixture();
  const bound = structuredClone(project);
  bound.episodes[0].layout.nodes['previz:1'] = { x: 900, y: 900, w: 720, sceneId };
  bound.episodes[0].layout.nodes['previz:2'] = { x: 100, y: 100, w: 720, sceneId: 'sc_other001' };
  const { project: after } = applyOps(bound, [{ op: 'remove_scene', id: sceneId }], OPTS);
  assert.equal(after.episodes[0].layout.nodes['previz:1'], undefined);
  assert.ok(after.episodes[0].layout.nodes['previz:2'], 'a card bound to another scene stays');
  assert.equal(after.scenes[sceneId], undefined);
  assert.ok(ep.scenes.includes(sceneId));
});
