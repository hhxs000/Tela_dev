import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBlock, createCharacter, createProject, createScene, createShot } from './defaults';
import {
  assetUsage,
  castOf,
  dialogueSeconds,
  dialogueShare,
  episodeOfScene,
  estimateSceneSeconds,
  locationName,
  orderedScenes,
  sceneHeading,
  sceneNumber,
  sceneSummary,
  shotsOf,
  spokenChars,
  totals,
} from './selectors';
import { DEFAULT_BLOCK_TYPES } from './defaults';
import type { Project } from './types';

test('sceneSummary: the synopsis first, else the first written block (with who says it), else a note', () => {
  const p = createProject('摘要');
  const s = createScene();
  assert.equal(sceneSummary(p, s), '还没有内容');
  s.synopsis = ' \n 雨夜，小满来到码头。 second line';
  assert.equal(sceneSummary(p, s), '雨夜，小满来到码头。 second line');
  s.synopsis = '';
  s.blocks = [createBlock('action', '  \n '), createBlock('dialogue', '就是这里。', { speaker: 'c9' })];
  p.characters.c9 = createCharacter({ name: '小满' });
  assert.equal(sceneSummary(p, s), '小满：就是这里。');
  s.blocks = [];
  s.shots.push('shot1');
  assert.equal(sceneSummary(p, s), '1 个镜头，还没写积木');
});

const BT = DEFAULT_BLOCK_TYPES;
const DIALOGUE = '十二字的台词来一个测试'; // 11 CJK chars → 11/4 + 0.5 = 3.25 s

interface F {
  p: Project;
  s1: ReturnType<typeof createScene>;
  s2: ReturnType<typeof createScene>;
  s3: ReturnType<typeof createScene>;
  shot1: ReturnType<typeof createShot>;
  shot2: ReturnType<typeof createShot>;
  cA: ReturnType<typeof createCharacter>;
  cB: ReturnType<typeof createCharacter>;
}

function fixture(): F {
  const p = createProject('测试');
  const ep = p.episodes[0];
  const cA = createCharacter({ name: '小满' });
  const cB = createCharacter({ name: '老陈' });
  p.characters[cA.id] = cA;
  p.characters[cB.id] = cB;

  const s1 = createScene({ setting: '外', locationText: '南港码头', time: '黄昏', cast: [cA.id] });
  const shot1 = createShot(s1.id, { duration: 3, size: '特写', angle: '平拍', visual: '信纸' });
  const shot2 = createShot(s1.id, { duration: 9, size: '远景', angle: '俯拍', visual: '码头' });
  s1.shots.push(shot1.id, shot2.id);
  s1.blocks = [createBlock('action', '他推门。'), createBlock('dialogue', DIALOGUE, { speaker: cA.id })];

  const s2 = createScene({ setting: '内', locationText: '船舱', time: '夜', cast: [cB.id] });
  s2.blocks = [
    createBlock('action', '灯晃了一下。'),
    createBlock('dialogue', DIALOGUE, { speaker: cA.id }),
    createBlock('transition', '叠化'),
    createBlock('note', '这里要补空镜'),
    createBlock('sound', '雨声'),
    createBlock('music', '弦乐'),
    createBlock('environment', '木头缝里渗水。'),
  ];

  const s3 = createScene({ setting: '外', locationText: '甲板', time: '晨' });
  s3.blocks = [];

  ep.scenes = [s1.id, s2.id, s3.id];
  p.scenes = { [s1.id]: s1, [s2.id]: s2, [s3.id]: s3 };
  p.shots = { [shot1.id]: shot1, [shot2.id]: shot2 };
  return { p, s1, s2, s3, shot1, shot2, cA, cB };
}

test('ordering and numbering follow the episode scene list', () => {
  const { p, s1, s2, s3 } = fixture();
  const ep = p.episodes[0];
  assert.deepEqual(orderedScenes(p, ep).map((s) => s.id), [s1.id, s2.id, s3.id]);
  assert.equal(sceneNumber(p, s1), 1);
  assert.equal(sceneNumber(p, s2), 2);
  assert.equal(sceneNumber(p, s3), 3);
  ep.scenes = [s3.id, s1.id, s2.id];
  assert.equal(sceneNumber(p, s1), 2);
  assert.equal(sceneHeading(p, s1), '第 2 场 · 外 · 南港码头 · 黄昏');
  assert.equal(episodeOfScene(p, s1.id), ep);
});

test('sceneHeading without an episode drops the number; locationId wins over free text', () => {
  const { p, s3 } = fixture();
  const orphan = createScene({ setting: '内', locationText: '船舱', time: '夜' });
  p.scenes[orphan.id] = orphan;
  assert.equal(sceneNumber(p, orphan), 0);
  assert.equal(sceneHeading(p, orphan), '内 · 船舱 · 夜');
  const loc = { id: 'l_test0001', name: '南港码头', look: '', mood: '', refs: [] };
  p.locations[loc.id] = loc;
  s3.locationId = loc.id;
  s3.locationText = '随便写的';
  assert.equal(locationName(p, s3), '南港码头');
});

test('dialogueSeconds: CJK counts 1 per char, a Latin word ≈ 1.6, empty is 0', () => {
  const { p } = fixture();
  assert.equal(dialogueSeconds('你好世界', p), 1.5); // 4/4 + 0.5
  assert.equal(dialogueSeconds('hello world', p), 1.3); // round(2×1.6)=3 → 0.75 + 0.5, rounded to 1 decimal
  assert.equal(dialogueSeconds('你好 world', p), 1.5); // 2+2 → 4/4 + 0.5
  assert.equal(dialogueSeconds('', p), 0);
  assert.equal(spokenChars('hello world'), 3);
});

test('estimateSceneSeconds: storyboard sum when shots exist, script estimate otherwise', () => {
  const { p, s1, s2, shot1, shot2 } = fixture();
  assert.equal(estimateSceneSeconds(p, s1, BT), 12); // 3 + 9 shot durations
  // 2 (action) + 3.3 (dialogue, 11 chars at 4 字/s + 0.5 pad) + 0.5 (transition) + 0 + 0 + 0 + 2 (environment)
  assert.equal(estimateSceneSeconds(p, s2, BT), 7.8);
  // once a storyboard exists it replaces the estimate
  const storyboarded = createShot(s2.id, { duration: 6, visual: '灯' });
  p.shots[storyboarded.id] = storyboarded;
  s2.shots.push(storyboarded.id);
  assert.equal(estimateSceneSeconds(p, s2, BT), 6);
  assert.deepEqual(shotsOf(p, s1).map((s) => s.id), [shot1.id, shot2.id]);
});

test('castOf: explicit cast plus dialogue speakers, in order, deduped', () => {
  const { p, s1, s2, cA, cB } = fixture();
  assert.deepEqual(castOf(p, s1), [cA.id]); // explicit cast; speaker cA deduped
  assert.deepEqual(castOf(p, s2), [cB.id, cA.id]); // explicit first, then speaker in block order
});

test('totals: scenes, shots, seconds, overLimit, dialogueChars', () => {
  const { p, s1, s2, s3 } = fixture();
  const ep = p.episodes[0];
  const t = totals(p, orderedScenes(p, ep), BT);
  assert.equal(t.scenes, 3);
  assert.equal(t.shots, 2);
  assert.equal(t.seconds, 19.8); // 12 (s1 storyboard) + 7.8 (s2 estimate) + 0
  assert.equal(t.overLimit, 1); // the 9 s shot vs maxShotSeconds 5
  assert.equal(t.dialogueChars, 22); // 11 + 11 spoken chars
  const empty = totals(p, [s3], BT);
  assert.equal(empty.seconds, 0);
  assert.equal(empty.shots, 0);
  assert.equal(estimateSceneSeconds(p, s1, BT), 12);
  assert.equal(estimateSceneSeconds(p, s2, BT), 7.8);
});

test('assetUsage maps an asset to every place it is referenced', () => {
  const { p, s1, shot1, cA } = fixture();
  p.assets['a_usage001'] = { id: 'a_usage001', file: 'assets/a_usage001.png', name: 'dock.png', kind: 'image', label: '码头', tags: [], bytes: 1 };
  cA.refs = ['a_usage001'];
  shot1.refs = ['a_usage001'];
  const usage = assetUsage(p);
  assert.deepEqual(usage['a_usage001'], ['人物「小满」参考图', `${sceneHeading(p, s1)} · 镜头 1`]);
});

test('dialogueShare: per-speaker lines/chars, sorted by volume, labels kept', () => {
  const { p, cA } = fixture();
  const s3 = p.scenes[p.episodes[0].scenes[2]];
  s3.blocks = [createBlock('dialogue', '旁白也说话', { speakerLabel: '旁白' })];
  const share = dialogueShare(p);
  assert.deepEqual(share, [
    { name: '小满', lines: 2, chars: 22 },
    { name: '旁白', lines: 1, chars: 5 },
  ]);
  assert.equal(share[0].name, cA.name);
});
