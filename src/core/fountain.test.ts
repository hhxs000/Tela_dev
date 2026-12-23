import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from './ops';
import { createProject, DEFAULT_BLOCK_TYPES } from './defaults';
import { fountainOps, parseFountain, toFountain } from './fountain';
import { createSampleProject } from './sample';
import { locationName } from './selectors';
import type { BlockInput, Op } from './ops';
import type { Project } from './types';

const OPTS = { blockTypes: DEFAULT_BLOCK_TYPES };
const addScene = (op: Op): Extract<Op, { op: 'add_scene' }> => op as Extract<Op, { op: 'add_scene' }>;

test('parseFountain understands the Chinese 分场 heading forms', () => {
  const text = [
    '第 3 场 内 南港码头 黄昏',
    '3. 内景 老灯塔 夜',
    '场 7｜外景·码头｜深夜',
    '场号：9 地点：栈桥 时间：晨 内/外：外',
    'INT. DOCKS - DUSK',
    'EXT. 防波堤 - 夜',
  ].join('\n\n');
  const scenes = parseFountain(text);
  assert.equal(scenes.length, 6);
  const pick = (s: (typeof scenes)[number]) => ({ setting: s.setting, locationText: s.locationText, time: s.time });
  assert.deepEqual(pick(scenes[0]), { setting: '内', locationText: '南港码头', time: '黄昏' });
  assert.deepEqual(pick(scenes[1]), { setting: '内', locationText: '老灯塔', time: '夜' });
  assert.deepEqual(pick(scenes[2]), { setting: '外', locationText: '码头', time: '深夜' });
  assert.deepEqual(pick(scenes[3]), { setting: '外', locationText: '栈桥', time: '晨' });
  assert.deepEqual(pick(scenes[4]), { setting: '内', locationText: 'DOCKS', time: '黄昏' }); // DUSK → 黄昏
  assert.deepEqual(pick(scenes[5]), { setting: '外', locationText: '防波堤', time: '夜' });
});

test('parseFountain: a bare 第 N 场 heading opens a scene, meta lines follow the spec', () => {
  const text = ['第 1 场', '', '地点：南港码头', '时间：黄昏', '人物：小满、老陈', '摘要：小满抵达码头。', '', '△ 小满走下跳板。'].join('\n');
  const scenes = parseFountain(text);
  assert.equal(scenes.length, 1);
  const s = scenes[0];
  assert.equal(s.synopsis, '小满抵达码头。');
  assert.deepEqual(
    s.blocks.filter((b) => b.type === 'note').map((b) => b.text),
    ['地点：南港码头', '时间：黄昏', '人物：小满、老陈'],
  );
  assert.deepEqual(s.blocks[s.blocks.length - 1], { type: 'action', text: '小满走下跳板。' });
});

test('parseFountain: dialogue in Chinese one-line forms and English cue form', () => {
  const text = [
    '第 1 场 内 船舱 夜',
    '',
    '小满（低声）：就是这里。',
    '老陈：坐吧。',
    '',
    'MAY',
    '(whispering)',
    'Where are you?',
    '',
    '@小满',
    '（笑）',
    '外婆，我来了。',
  ].join('\n');
  const s = parseFountain(text)[0];
  const dialogue = s.blocks.filter((b) => b.type === 'dialogue');
  assert.equal(dialogue.length, 4);
  assert.deepEqual(dialogue[0], { type: 'dialogue', text: '就是这里。', speakerLabel: '小满', aside: '低声' });
  assert.deepEqual(dialogue[1], { type: 'dialogue', text: '坐吧。', speakerLabel: '老陈' });
  assert.deepEqual(dialogue[2], { type: 'dialogue', text: 'Where are you?', speakerLabel: 'MAY', aside: 'whispering' });
  assert.deepEqual(dialogue[3], { type: 'dialogue', text: '外婆，我来了。', speakerLabel: '小满', aside: '笑' });
});

test('parseFountain: transitions, music, 字卡/super, notes, parentheticals, action prefixes, fallback action', () => {
  const text = [
    'CUT TO:',
    '▶ 转场：叠化',
    '转场：淡出',
    '♪ 海浪 ♪',
    '【字卡】三天前',
    'super: 三天后',
    '[[记得补空镜]]',
    '（雨声渐大）',
    '△ 他推门。',
    '▲ 灯亮了。',
    '! 汽笛长鸣。',
    '他站在码头上。',
  ].join('\n');
  const s = parseFountain(text)[0];
  assert.deepEqual(
    s.blocks.map((b) => [b.type, b.text]),
    [
      ['transition', 'CUT'],
      ['transition', '叠化'],
      ['transition', '淡出'],
      ['music', '海浪'],
      ['super', '三天前'],
      ['super', '三天后'],
      ['note', '记得补空镜'],
      ['action', '（雨声渐大）'],
      ['action', '他推门。'],
      ['action', '灯亮了。'],
      ['action', '汽笛长鸣。'],
      ['action', '他站在码头上。'],
    ],
  );
});

test('parseFountain is tolerant: empty input and content before any heading', () => {
  assert.deepEqual(parseFountain(''), []);
  assert.deepEqual(parseFountain('\n\n  \n'), []);
  const scenes = parseFountain('一些没有场次标题的动作。');
  assert.equal(scenes.length, 1);
  assert.deepEqual(scenes[0].blocks, [{ type: 'action', text: '一些没有场次标题的动作。' } as BlockInput]);
});

test('toFountain keeps Chinese text Chinese and exports the expected decorations', () => {
  const project = createSampleProject();
  const episode = project.episodes[0];
  const text = toFountain(project, episode, DEFAULT_BLOCK_TYPES);
  assert.ok(text.startsWith('Title: 雨夜灯塔'));
  assert.ok(text.includes('Logline:'));
  assert.ok(text.includes('EXT. 南港码头 - 黄昏'));
  assert.ok(text.includes('INT. 老灯塔 - 夜'));
  assert.ok(text.includes('@小满'));
  assert.ok(text.includes('（自言自语）'));
  assert.ok(text.includes('♪ 弦乐轻轻进入，钢琴独奏 ♪'));
  assert.ok(text.includes('【字卡】雨夜灯塔'));
  assert.ok(text.includes('淡出 TO:'));
  assert.ok(text.includes('[[场次：码头]]'));
  assert.ok(text.includes('[[摘要：'));
  // note-kind blocks would appear as [[…]] with their own text — the sample has none
  const notes = project.episodes[0].scenes.flatMap((id) => project.scenes[id].blocks).filter((b) => b.type === 'note');
  assert.equal(notes.length, 0);
});

test('round-trip toFountain → parseFountain → fountainOps → applyOps preserves everything that matters', () => {
  const project = createSampleProject();
  const episode = project.episodes[0];
  const text = toFountain(project, episode, DEFAULT_BLOCK_TYPES);
  const scenes = parseFountain(text);
  assert.equal(scenes.length, 3);

  const base = createSampleProject(); // fresh instance: same characters by name, new ids
  const baseEp = base.episodes[0];
  const { project: applied } = applyOps(base, fountainOps(baseEp.id, scenes), OPTS);
  const ep2 = applied.episodes[0];
  assert.equal(ep2.scenes.length, 6);

  const dialogueOf = (p: Project, sceneId: string) =>
    p.scenes[sceneId].blocks
      .filter((b) => b.type === 'dialogue')
      .map((b) => [(b.speaker && p.characters[b.speaker]?.name) || b.speakerLabel || '', b.aside ?? '', b.text]);
  const transitionsOf = (p: Project, sceneId: string) =>
    p.scenes[sceneId].blocks.filter((b) => b.type === 'transition').map((b) => b.text);

  for (let i = 0; i < 3; i++) {
    const srcId = episode.scenes[i];
    const dstId = ep2.scenes[3 + i];
    const src = project.scenes[srcId];
    const dst = applied.scenes[dstId];
    assert.equal(dst.setting, src.setting, `scene ${i} setting`);
    assert.equal(dst.time, src.time, `scene ${i} time`);
    assert.equal(locationName(applied, dst), locationName(project, src), `scene ${i} location`);
    assert.equal(dst.title, src.title, `scene ${i} title`);
    assert.equal(dst.synopsis, src.synopsis, `scene ${i} synopsis`);
    assert.deepEqual(dialogueOf(applied, dstId), dialogueOf(project, srcId), `scene ${i} dialogue`);
    assert.deepEqual(transitionsOf(applied, dstId), transitionsOf(project, srcId), `scene ${i} transitions`);
  }
});

test('fountainOps chains add_scene ops so order survives, honouring the afterSceneId convention', () => {
  const ops = fountainOps('ep_chain01', [
    { locationText: '头', blocks: [] },
    { locationText: '中', blocks: [] },
    { locationText: '尾', blocks: [] },
  ], null);
  assert.equal(ops.length, 3);
  const [first, second, third] = ops.map(addScene);
  assert.equal(first.afterSceneId, null); // null → insert at the very start
  assert.equal(second.afterSceneId, first.scene.id);
  assert.equal(third.afterSceneId, second.scene.id);

  const appended = fountainOps('ep_chain01', [{ locationText: '追加', blocks: [] }]);
  assert.equal(addScene(appended[0]).afterSceneId, undefined); // omitted → append at the end

  // end-to-end: with a null anchor the first scene lands at the very start, the rest chain behind it
  const p = createProject('测试');
  const ep = p.episodes[0];
  const { project } = applyOps(p, fountainOps(ep.id, [
    { locationText: '头', blocks: [] },
    { locationText: '尾', blocks: [] },
  ], null), OPTS);
  assert.deepEqual(
    project.episodes[0].scenes.map((id) => project.scenes[id].locationText),
    ['头', '尾', ''],
  );
});
