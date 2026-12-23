import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyIdAliases, applyOps, OpError, remapUnknownIds, remapUnknownIdsWithMap } from './ops';
import type { WarnField } from './ops';
import { createProject, DEFAULT_BLOCK_TYPES, DEFAULT_PRESETS } from './defaults';
import { idKind } from './ids';
import type { Episode, Project } from './types';

const OPTS = { blockTypes: DEFAULT_BLOCK_TYPES };

function fresh(): Project {
  return createProject('测试项目');
}

/** One batch: two extra scenes A and B (plus the starter scene), each with one action block. */
function twoScenes(): { p: Project; ep: Episode; idA: string; idB: string } {
  const p = fresh();
  const ep = p.episodes[0];
  const { project } = applyOps(
    p,
    [
      { op: 'add_scene', episodeId: ep.id, scene: { id: 'sc_a0000001', title: 'A', locationText: '码头', time: '日', blocks: [{ id: 'b_a00000001', type: 'action', text: '第一句' }] } },
      { op: 'add_scene', episodeId: ep.id, scene: { id: 'sc_b0000001', title: 'B', locationText: '灯塔', time: '夜', blocks: [{ id: 'b_b00000001', type: 'action', text: '第二句' }] } },
    ],
    OPTS,
  );
  return { p: project, ep: project.episodes[0], idA: 'sc_a0000001', idB: 'sc_b0000001' };
}

test('add_scene with nested blocks + shots, auto-placed node and change log', () => {
  const p = fresh();
  const ep = p.episodes[0];
  const { project, changes } = applyOps(
    p,
    [
      {
        op: 'add_scene',
        episodeId: ep.id,
        scene: {
          title: '码头',
          setting: '外',
          locationText: '南港码头',
          time: '黄昏',
          blocks: [
            { type: 'dialogue', text: '就是这里。', speakerLabel: '小满', aside: '自言自语' },
            { type: 'action', text: '她跳下渔船。' },
          ],
          shots: [{ duration: 5, size: '特写', angle: '平拍', movement: '固定', visual: '小满的脸' }],
        },
      },
    ],
    OPTS,
  );
  const ep2 = project.episodes[0];
  assert.equal(ep2.scenes.length, 2);
  const sceneId = ep2.scenes[1];
  const scene = project.scenes[sceneId];
  assert.equal(scene.title, '码头');
  assert.equal(scene.blocks.length, 2);
  assert.ok(scene.blocks.every((b) => b.id));
  assert.equal(scene.blocks[0].speakerLabel, '小满');
  assert.equal(scene.blocks[0].aside, '自言自语');
  assert.equal(scene.shots.length, 1);
  const shot = project.shots[scene.shots[0]];
  assert.equal(shot.sceneId, sceneId);
  assert.equal(shot.duration, 5);
  assert.equal(shot.size, '特写');
  assert.ok(ep2.layout.nodes[`scene:${sceneId}`], 'new scene lands on the canvas');
  assert.ok(changes.some((c) => c.includes('第 2 场') && c.includes('1 个镜头')));
});

test('afterSceneId semantics: omitted = end, null = start, id = after that scene', () => {
  const p = fresh();
  const ep = p.episodes[0];
  const { project } = applyOps(
    p,
    [
      { op: 'add_scene', episodeId: ep.id, scene: { id: 'sc_end00001', title: '甲' } }, // omitted → end
      { op: 'add_scene', episodeId: ep.id, afterSceneId: null, scene: { title: '乙' } }, // null → start
      { op: 'add_scene', episodeId: ep.id, afterSceneId: 'sc_end00001', scene: { title: '丙' } }, // id → after 甲
    ],
    OPTS,
  );
  assert.deepEqual(
    project.episodes[0].scenes.map((id) => project.scenes[id].title),
    ['乙', '', '甲', '丙'],
  );
});

test('add_scene with a missing afterSceneId anchor throws OpError', () => {
  const p = fresh();
  const ep = p.episodes[0];
  assert.throws(
    () => applyOps(p, [{ op: 'add_scene', episodeId: ep.id, afterSceneId: 'sc_no000001', scene: { title: '丁' } }], OPTS),
    (err: unknown) => err instanceof OpError && err.message.includes('场次锚点'),
  );
});

test('update / move / remove block', () => {
  const { p, idA, idB } = twoScenes();
  const { project } = applyOps(
    p,
    [
      { op: 'update_block', id: 'b_a00000001', patch: { text: '改过的句子' } },
      { op: 'move_block', id: 'b_b00000001', toSceneId: idA, afterBlockId: null },
      { op: 'remove_block', id: 'b_a00000001' },
    ],
    OPTS,
  );
  const a = project.scenes[idA];
  assert.equal(a.blocks.length, 1, 'only the moved block remains in A');
  assert.equal(a.blocks[0].id, 'b_b00000001');
  assert.equal(a.blocks[0].text, '第二句');
  assert.equal(project.scenes[idB].blocks.length, 0);
});

test('update / move / remove shot', () => {
  const { p, idA, idB } = twoScenes();
  const { project } = applyOps(
    p,
    [
      { op: 'add_shot', sceneId: idA, shot: { id: 'sh_a0000001', duration: 5, visual: 'v1' } },
      { op: 'add_shot', sceneId: idB, shot: { id: 'sh_b0000001', duration: 4, visual: 'v2' } },
      { op: 'update_shot', id: 'sh_a0000001', patch: { duration: 3, visual: '新画面' } },
      { op: 'move_shot', id: 'sh_a0000001', toSceneId: idB, afterShotId: null },
    ],
    OPTS,
  );
  const moved = project.shots['sh_a0000001'];
  assert.equal(moved.duration, 3);
  assert.equal(moved.visual, '新画面');
  assert.equal(moved.sceneId, idB);
  assert.deepEqual(project.scenes[idB].shots, ['sh_a0000001', 'sh_b0000001']);
  assert.deepEqual(project.scenes[idA].shots, []);

  const { project: afterRemove } = applyOps(project, [{ op: 'remove_shot', id: 'sh_a0000001' }], OPTS);
  assert.ok(!afterRemove.shots['sh_a0000001']);
  assert.deepEqual(afterRemove.scenes[idB].shots, ['sh_b0000001']);
});

test('split_shot: valid point yields draft second half, invalid point throws', () => {
  const { p, idA } = twoScenes();
  const { project, splits } = applyOps(
    p,
    [
      { op: 'add_shot', sceneId: idA, shot: { id: 'sh_split001', duration: 10, visual: '他推门进屋。' } },
      { op: 'split_shot', id: 'sh_split001', atSeconds: 4 },
    ],
    OPTS,
  );
  const scene = project.scenes[idA];
  assert.equal(scene.shots.length, 2);
  const first = project.shots[scene.shots[0]];
  const second = project.shots[scene.shots[1]];
  assert.equal(first.duration, 4);
  assert.equal(second.duration, 6);
  assert.equal(second.status, 'draft');
  assert.ok(second.visual.includes('承接上一镜'));
  assert.ok(!second.dialogue);

  // the second half's id is reported so the agent can touch it without re-reading
  assert.deepEqual(splits, { sh_split001: second.id });
  assert.equal(scene.shots[1], splits?.sh_split001);

  const { project: withShot } = applyOps(
    p,
    [{ op: 'add_shot', sceneId: idA, shot: { id: 'sh_split002', duration: 5, visual: 'x' } }],
    OPTS,
  );
  assert.throws(
    () => applyOps(withShot, [{ op: 'split_shot', id: 'sh_split002', atSeconds: 4.8 }], OPTS),
    (err: unknown) => err instanceof OpError && err.message.includes('拆分点'),
  );
  assert.throws(
    () => applyOps(withShot, [{ op: 'split_shot', id: 'sh_split002', atSeconds: 0.2 }], OPTS),
    (err: unknown) => err instanceof OpError && err.message.includes('拆分点'),
  );
});

test('remove_scene cascades: shots gone, layout nodes gone', () => {
  const p = fresh();
  const ep = p.episodes[0];
  const { project } = applyOps(
    p,
    [
      { op: 'add_scene', episodeId: ep.id, scene: { id: 'sc_gone0001', title: '要删的', shots: [{ id: 'sh_gone0001', duration: 4, visual: 'x' }] } },
      { op: 'set_layout', episodeId: ep.id, nodes: { 'board:sc_gone0001': { x: 10, y: 500 } } },
      { op: 'remove_scene', id: 'sc_gone0001' },
    ],
    OPTS,
  );
  assert.ok(!project.scenes['sc_gone0001']);
  assert.ok(!project.shots['sh_gone0001']);
  assert.ok(!project.episodes[0].scenes.includes('sc_gone0001'));
  assert.ok(!project.episodes[0].layout.nodes['scene:sc_gone0001']);
  assert.ok(!project.episodes[0].layout.nodes['board:sc_gone0001']);
});

test('remove_character cascades: speakers become labels, refs stripped', () => {
  const { p, idA } = twoScenes();
  const { project } = applyOps(
    p,
    [
      { op: 'upsert_character', character: { id: 'c_xm000001', name: '小满', look: '少女', wardrobe: '雨衣', personality: '倔强', voice: '清亮' } },
      { op: 'update_scene', id: idA, patch: { cast: ['c_xm000001'] } },
      { op: 'add_block', sceneId: idA, block: { type: 'dialogue', text: '你好呀。', speaker: 'c_xm000001' } },
      { op: 'add_shot', sceneId: idA, shot: { duration: 4, visual: '她回头', refs: ['c_xm000001'] } },
      { op: 'remove_character', id: 'c_xm000001' },
    ],
    OPTS,
  );
  const scene = project.scenes[idA];
  const dlg = scene.blocks.find((b) => b.type === 'dialogue');
  assert.ok(dlg);
  assert.ok(!dlg.speaker);
  assert.equal(dlg.speakerLabel, '小满');
  assert.deepEqual(scene.cast, []);
  const shot = Object.values(project.shots).find((s) => s.visual === '她回头');
  assert.ok(shot);
  assert.deepEqual(shot.refs, []);
  assert.ok(!project.characters['c_xm000001']);
});

test('remove_location cascades: scenes keep the name as free text', () => {
  const { p, idA } = twoScenes();
  const { project } = applyOps(
    p,
    [
      { op: 'upsert_location', location: { id: 'l_dock00001', name: '南港码头', look: '旧', mood: '潮' } },
      { op: 'update_scene', id: idA, patch: { locationId: 'l_dock00001' } },
      { op: 'remove_location', id: 'l_dock00001' },
    ],
    OPTS,
  );
  const scene = project.scenes[idA];
  assert.ok(!scene.locationId);
  assert.equal(scene.locationText, '南港码头');
});

test('remove_asset cascades: refs and first/last frames stripped', () => {
  const { p, idA } = twoScenes();
  p.assets['a_rain00001'] = { id: 'a_rain00001', file: 'assets/a_rain00001.png', name: 'rain.png', kind: 'image', label: '雨', tags: [], bytes: 8 };
  const { project } = applyOps(
    p,
    [
      { op: 'upsert_character', character: { name: '小满', refs: ['a_rain00001'] } },
      { op: 'add_shot', sceneId: idA, shot: { id: 'sh_frame001', duration: 4, visual: '雨', refs: ['a_rain00001'], firstFrame: 'a_rain00001', lastFrame: 'a_rain00001' } },
      { op: 'remove_asset', id: 'a_rain00001' },
    ],
    OPTS,
  );
  assert.ok(!project.assets['a_rain00001']);
  const shot = project.shots['sh_frame001'];
  assert.deepEqual(shot.refs, []);
  assert.ok(!shot.firstFrame);
  assert.ok(!shot.lastFrame);
  const char = Object.values(project.characters).find((c) => c.name === '小满');
  assert.ok(char);
  assert.deepEqual(char.refs, []);
});

test('upsert_character links dialogue written with plain names', () => {
  const { p, idA } = twoScenes();
  const { project, changes } = applyOps(
    p,
    [
      { op: 'add_block', sceneId: idA, block: { type: 'dialogue', text: '跟我来。', speakerLabel: '老陈' } },
      { op: 'upsert_character', character: { name: '老陈', look: '老者', wardrobe: '褂子', personality: '寡言', voice: '低沉' } },
    ],
    OPTS,
  );
  const dlg = project.scenes[idA].blocks.find((b) => b.type === 'dialogue');
  assert.ok(dlg);
  const char = Object.values(project.characters).find((c) => c.name === '老陈');
  assert.ok(char);
  assert.equal(dlg.speaker, char.id);
  assert.ok(!dlg.speakerLabel);
  assert.ok(changes.some((c) => c.includes('关联了 1 句对白')));
});

test('set_settings: a preset sets maxShotSeconds; a manual max switches to custom', () => {
  const p = fresh();
  const { project } = applyOps(p, [{ op: 'set_settings', patch: { presetId: 'h3-10' } }], {
    blockTypes: DEFAULT_BLOCK_TYPES,
    presets: DEFAULT_PRESETS,
  });
  assert.equal(project.settings.presetId, 'h3-10');
  assert.equal(project.settings.maxShotSeconds, 10);

  const { project: p2 } = applyOps(p, [{ op: 'set_settings', patch: { maxShotSeconds: 8 } }], OPTS);
  assert.equal(p2.settings.maxShotSeconds, 8);
  assert.equal(p2.settings.presetId, 'custom');
});

test('remapUnknownIds consistently replaces invented ids and keeps existing ones', () => {
  const { p, ep } = twoScenes();
  const batch: unknown[] = [
    { op: 'upsert_character', character: { id: 'c_draft0001', name: '阿海' } },
    {
      op: 'add_scene',
      episodeId: ep.id,
      scene: { id: 'sc_draft001', locationText: '礁石', time: '日', blocks: [{ type: 'dialogue', text: '出发。', speaker: 'c_draft0001' }] },
    },
    { op: 'add_shot', sceneId: 'sc_draft001', shot: { id: 'sh_draft001', duration: 5, visual: '浪' } },
    { op: 'add_scene', episodeId: ep.id, afterSceneId: 'sc_draft001', scene: { id: 'sc_draft002', locationText: '浮灯', time: '夜' } },
  ];
  const remapped = remapUnknownIds(p, batch) as Array<Record<string, any>>;
  const json = JSON.stringify(remapped);
  for (const invented of ['c_draft0001', 'sc_draft001', 'sc_draft002', 'sh_draft001']) {
    assert.ok(!json.includes(invented), `${invented} should have been remapped`);
  }
  const sceneId = remapped[1].scene.id;
  assert.equal(remapped[3].afterSceneId, sceneId, 'afterSceneId remapped to the same fresh id');
  assert.equal(remapped[2].sceneId, sceneId, 'shot → scene link remapped to the same fresh id');
  assert.equal(remapped[0].character.id, remapped[1].scene.blocks[0].speaker, 'dialogue speaker remapped to the same fresh id');
  assert.equal(idKind(sceneId), 'scene');
  assert.equal(idKind(remapped[2].shot.id), 'shot', 'invented shot ids remap to shot-prefixed ids');
  assert.equal(idKind(remapped[0].character.id), 'character');
  assert.ok(json.includes(ep.id), 'existing ids are untouched');

  // the remapped batch applies end-to-end and keeps every link
  const { project } = applyOps(p, remapped, OPTS);
  const scene = project.scenes[sceneId];
  assert.ok(scene);
  const shot = Object.values(project.shots).find((s) => s.visual === '浪');
  assert.ok(shot);
  assert.equal(shot.sceneId, sceneId);
  const dlg = scene.blocks.find((b) => b.type === 'dialogue');
  assert.ok(dlg);
  assert.equal(dlg.speaker, remapped[0].character.id);
  const order = project.episodes[0].scenes.map((id) => project.scenes[id].locationText);
  assert.ok(order.indexOf('礁石') >= 0 && order.indexOf('礁石') < order.indexOf('浮灯'), 'chained add_scene order preserved');
});

test('a later batch can name an invented id as the agent wrote it: aliases map it back to the saved id', () => {
  const { p, ep } = twoScenes();
  const first = remapUnknownIdsWithMap(p, [{ op: 'add_block', sceneId: ep.scenes[0], block: { id: 'b_live_test', type: 'sound', text: '汽笛。' } }]);
  assert.deepEqual(Object.keys(first.ids), ['b_live_test']);
  const savedId = first.ids.b_live_test;
  assert.notEqual(savedId, 'b_live_test');

  // the store keeps invented → saved; "remove the block I just added" needs no real id
  const aliases = new Map(Object.entries(first.ids));
  const later = applyIdAliases([{ op: 'remove_block', id: 'b_live_test' }, { op: 'update_block', id: 'no-such-alias', patch: { note: '原样保留' } }], aliases) as Array<Record<string, any>>;
  assert.equal(later[0].id, savedId);
  assert.equal(later[1].id, 'no-such-alias', 'strings that are not aliases pass through untouched');

  // already-aliased ids are known to the project, so a second remap leaves them alone
  const { project } = applyOps(p, first.ops, OPTS);
  assert.ok(project.scenes[ep.scenes[0]].blocks.some((b) => b.id === savedId));
  const again = remapUnknownIdsWithMap(project, applyIdAliases([{ op: 'remove_block', id: 'b_live_test' }], aliases));
  assert.deepEqual(again.ids, {});
  assert.equal((again.ops as Array<Record<string, any>>)[0].id, savedId);
});

test('unknown op fails with a 1-based position in the message', () => {
  const p = fresh();
  const ep = p.episodes[0];
  assert.throws(
    () => applyOps(p, [{ op: 'add_scene', episodeId: ep.id, scene: { title: '好' } }, { op: 'teleport' }], OPTS),
    (err: unknown) => err instanceof OpError && err.message.includes('第 2 个操作') && err.message.includes('未知操作'),
  );
});

test('refs / cast / firstFrame / lastFrame keep valid ids and report the dropped ones', () => {
  const { p, idA } = twoScenes();
  p.assets['a_ok000001'] = { id: 'a_ok000001', file: 'assets/a_ok000001.png', name: 'ok.png', kind: 'image', label: '参考', tags: [], bytes: 8 };
  const seen: { field: WarnField; value: string }[] = [];
  const { project, warnings } = applyOps(
    p,
    [
      { op: 'upsert_character', character: { id: 'c_ref00001', name: '林晚', refs: ['a_ok000001', 'D:/pics/lin_ref.png'] } },
      { op: 'update_scene', id: idA, patch: { cast: ['c_ref00001', '林晚'] } },
      { op: 'add_shot', sceneId: idA, shot: { id: 'sh_warn0001', duration: 4, visual: 'v', refs: ['a_ok000001', 'ref.png'], firstFrame: 'a_ok000001', lastFrame: 'ref.png' } },
      { op: 'update_shot', id: 'sh_warn0001', patch: { refs: ['D:/x.png', '林晚'] } },
    ],
    { ...OPTS, warn: (field, value) => seen.push({ field, value }) },
  );
  const shot = project.shots['sh_warn0001'];
  assert.deepEqual(shot.refs, [], 'nothing that is not an id stays in refs');
  assert.equal(shot.firstFrame, 'a_ok000001', 'a valid firstFrame survives');
  assert.ok(!shot.lastFrame, 'a lastFrame pointing at a non-asset is cleared');
  const char = project.characters['c_ref00001'];
  assert.deepEqual(char.refs, ['a_ok000001'], 'the valid ref survives');
  assert.deepEqual(project.scenes[idA].cast, ['c_ref00001'], 'valid cast survives');

  // reported: once through the warn callback (raw), once as formatted lines in the result
  const dropped = seen.map((s) => `${s.field}:${s.value}`).sort();
  assert.deepEqual(dropped, [
    'cast:林晚',
    'lastFrame:ref.png',
    'refs:D:/pics/lin_ref.png',
    'refs:D:/x.png',
    'refs:ref.png',
    'refs:林晚',
  ]);
  assert.equal(warnings.length, 3);
  const refsLine = warnings.find((w) => w.includes('refs'));
  assert.ok(refsLine?.includes('已忽略') && refsLine.includes('「D:/x.png」'), `refs line names the dropped values: ${refsLine}`);
  assert.ok(warnings.some((w) => w.includes('cast 只接受人物的 id')), 'the cast line explains what is accepted');

  // a batch with nothing dropped reports no warnings
  const clean = applyOps(project, [{ op: 'update_shot', id: 'sh_warn0001', patch: { refs: ['a_ok000001'] } }], OPTS);
  assert.deepEqual(clean.warnings, []);
});
