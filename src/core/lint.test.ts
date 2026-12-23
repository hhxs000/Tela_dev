import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBlock, createCharacter, createEpisode, createProject, createScene, createShot, defaultSettings, DEFAULT_BLOCK_TYPES } from './defaults';
import { LINT_RULES, runLint } from './lint';
import type { Location, Project } from './types';

const OPTS = { blockTypes: DEFAULT_BLOCK_TYPES };
const RANK = { error: 0, warning: 1, info: 2 } as const;

function scenesOf(p: Project) {
  return p.scenes[p.episodes[0].scenes[0]];
}

function issuesOf(p: Project, rule: string, opts = OPTS) {
  return runLint(p, opts).filter((i) => i.rule === rule);
}

test('scene.heading: missing location or time is an error, complete heading is clean', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.locationText = '';
  scene.time = '';
  let issues = issuesOf(p, 'scene.heading');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'error');
  assert.match(issues[0].message, /第 1 场/);
  assert.match(issues[0].message, /地点和时间/);
  assert.equal(issues[0].sceneId, scene.id);

  scene.locationText = '南港码头';
  issues = issuesOf(p, 'scene.heading');
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /时间/);

  scene.time = '黄昏';
  assert.equal(issuesOf(p, 'scene.heading').length, 0);
});

test('scene.empty: a scene with no blocks is a warning', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.blocks = [];
  const issues = issuesOf(p, 'scene.empty');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'warning');
  assert.match(issues[0].message, /第 1 场/);
});

test('scene.no_shots: only fires once the storyboard has started elsewhere in scope', () => {
  const p = createProject('测试');
  const ep = p.episodes[0];
  const s1 = scenesOf(p);
  s1.locationText = '码头';
  s1.blocks = [createBlock('action', '他来了。')];
  const s2 = createScene({ locationText: '灯塔', time: '夜' });
  ep.scenes.push(s2.id);
  p.scenes[s2.id] = s2;

  assert.equal(issuesOf(p, 'scene.no_shots').length, 0, 'silent before anyone has shots');

  const shot = createShot(s1.id, { duration: 4, visual: '码头全景' });
  p.shots[shot.id] = shot;
  s1.shots.push(shot.id);
  const issues = issuesOf(p, 'scene.no_shots');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'info');
  assert.equal(issues[0].sceneId, s2.id);
});

test('block.dialogue_no_speaker / block.dialogue_empty', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.blocks = [createBlock('dialogue', '')];

  const empty = issuesOf(p, 'block.dialogue_empty');
  assert.equal(empty.length, 1);
  assert.equal(empty[0].severity, 'error');
  assert.equal(empty[0].blockId, scene.blocks[0].id);

  const noSpeaker = issuesOf(p, 'block.dialogue_no_speaker');
  assert.equal(noSpeaker.length, 1);
  assert.equal(noSpeaker[0].severity, 'warning');

  scene.blocks = [createBlock('dialogue', '你好。', { speakerLabel: '小满' })];
  assert.equal(issuesOf(p, 'block.dialogue_no_speaker').length, 0);
  assert.equal(issuesOf(p, 'block.dialogue_empty').length, 0);
});

test('block.long_action: action or environment text over 120 chars', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.blocks = [createBlock('action', '浪'.repeat(121))];
  let issues = issuesOf(p, 'block.long_action');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'warning');
  assert.match(issues[0].message, /121 字/);

  scene.blocks = [createBlock('environment', '雨'.repeat(121))];
  assert.equal(issuesOf(p, 'block.long_action').length, 1);
  scene.blocks = [createBlock('action', '浪'.repeat(120))];
  assert.equal(issuesOf(p, 'block.long_action').length, 0);
});

test('block.unfilmable: mental-state words in action/environment only', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.blocks = [createBlock('action', '他想起母亲的信。')];
  let issues = issuesOf(p, 'block.unfilmable');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'warning');
  assert.match(issues[0].message, /「想起」/);

  scene.blocks = [createBlock('environment', '屋子里他觉得冷。')];
  assert.equal(issuesOf(p, 'block.unfilmable').length, 1);
  scene.blocks = [createBlock('dialogue', '我记得你。', { speakerLabel: '小满' })];
  assert.equal(issuesOf(p, 'block.unfilmable').length, 0, 'dialogue may speak about feelings');
});

test('dialogue.too_long_for_clip: speech-rate estimate beats the single-shot cap', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.blocks = [createBlock('dialogue', '很长'.repeat(10), { speakerLabel: '小满' })]; // 20 chars → 5.5 s
  const issues = issuesOf(p, 'dialogue.too_long_for_clip');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'warning');
  assert.match(issues[0].message, /约需 5\.5 秒/);
  assert.match(issues[0].message, /上限 5 秒/);
  assert.equal(p.settings.maxShotSeconds, 5);
});

test('shot.over_limit / shot.no_visual / shot.multi_action', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  const shot = createShot(scene.id, { duration: 8, visual: '' });
  p.shots[shot.id] = shot;
  scene.shots.push(shot.id);

  const over = issuesOf(p, 'shot.over_limit');
  assert.equal(over.length, 1);
  assert.equal(over[0].severity, 'error');
  assert.equal(over[0].shotId, shot.id);
  assert.match(over[0].message, /镜头 1/);
  assert.match(over[0].message, /超过单镜上限 5 秒/);

  const noVisual = issuesOf(p, 'shot.no_visual');
  assert.equal(noVisual.length, 1);
  assert.equal(noVisual[0].severity, 'error');

  shot.visual = '他转身。然后走向门口。';
  shot.duration = 5;
  const multi = issuesOf(p, 'shot.multi_action');
  assert.equal(multi.length, 1);
  assert.equal(multi[0].severity, 'warning');
  assert.match(multi[0].message, /「然后」/);
});

test('shot.monotony: consecutive shots with same size AND angle', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  const a = createShot(scene.id, { duration: 3, size: '特写', angle: '平拍', visual: '手' });
  const b = createShot(scene.id, { duration: 3, size: '特写', angle: '平拍', visual: '脸' });
  p.shots[a.id] = a;
  p.shots[b.id] = b;
  scene.shots.push(a.id, b.id);
  const issues = issuesOf(p, 'shot.monotony');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'info');
  assert.equal(issues[0].shotId, b.id);
  assert.match(issues[0].message, /镜头 2/);

  b.size = '近景';
  assert.equal(issuesOf(p, 'shot.monotony').length, 0);
});

test('shot.no_refs: cast present but shot without references', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  const char = createCharacter({ name: '小满' });
  p.characters[char.id] = char;
  scene.cast = [char.id];
  const shot = createShot(scene.id, { duration: 3, visual: '她回头' });
  p.shots[shot.id] = shot;
  scene.shots.push(shot.id);

  const issues = issuesOf(p, 'shot.no_refs');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'warning');
  assert.match(issues[0].message, /镜头 1/);

  shot.refs = [char.id];
  assert.equal(issuesOf(p, 'shot.no_refs').length, 0);
});

test('shot.dialogue_overflow: spoken seconds exceed the shot duration', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  const shot = createShot(scene.id, { duration: 3, visual: '雨', dialogue: '很长'.repeat(6) }); // 12 chars → 3.5 s
  p.shots[shot.id] = shot;
  scene.shots.push(shot.id);
  const issues = issuesOf(p, 'shot.dialogue_overflow');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'warning');
  assert.match(issues[0].message, /约需 3\.5 秒/);
  assert.match(issues[0].message, /镜头时长 3 秒/);
});

test('bible.speaker_unknown: free-label speaker outside the 设定库', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.blocks = [createBlock('dialogue', '让开。', { speakerLabel: '王老板' })];
  const issues = issuesOf(p, 'bible.speaker_unknown');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'info');
  assert.match(issues[0].message, /把「王老板」加入设定库/);

  const char = createCharacter({ name: '王老板' });
  p.characters[char.id] = char;
  assert.equal(issuesOf(p, 'bible.speaker_unknown').length, 0, 'known names are fine');
});

test('bible.location_unknown: free-text location outside the 设定库', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.locationText = '老灯塔';
  const issues = issuesOf(p, 'bible.location_unknown');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'info');
  assert.match(issues[0].message, /「老灯塔」/);

  const loc: Location = { id: 'l_light0001', name: '老灯塔', look: '', mood: '', refs: [] };
  p.locations[loc.id] = loc;
  scene.locationId = loc.id;
  scene.locationText = '随便写的别名';
  assert.equal(issuesOf(p, 'bible.location_unknown').length, 0, 'a known locationId makes the scene clean');
  scene.locationId = undefined;
  scene.locationText = '老灯塔';
  assert.equal(issuesOf(p, 'bible.location_unknown').length, 0, 'a matching name in the bible is also clean');
});

test('episode.no_hook: only in multi-episode projects', () => {
  const p = createProject('测试');
  const ep1 = p.episodes[0];
  ep1.hook = '灯灭了。';
  assert.equal(issuesOf(p, 'episode.no_hook').length, 0, 'single episode → no rule');

  const ep2 = createEpisode({ title: '第 2 集' });
  p.episodes.push(ep2);
  const issues = issuesOf(p, 'episode.no_hook');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'info');
  assert.equal(issues[0].episodeId, ep2.id);
  assert.match(issues[0].message, /第 2 集/);
});

test('budget.over / budget.under against settings.targetSeconds', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.locationText = '码头';
  scene.blocks = [createBlock('action', '他来了。')];
  const shot = createShot(scene.id, { duration: 6, visual: '码头' });
  p.shots[shot.id] = shot;
  scene.shots.push(shot.id);
  const shot2 = createShot(scene.id, { duration: 6, visual: '海' });
  p.shots[shot2.id] = shot2;
  scene.shots.push(shot2.id);
  p.settings = { ...defaultSettings(), maxShotSeconds: 10, targetSeconds: 10 };

  const over = issuesOf(p, 'budget.over');
  assert.equal(over.length, 1);
  assert.equal(over[0].severity, 'warning');
  assert.match(over[0].message, /12 秒/);
  assert.match(over[0].message, /目标 10 秒/);

  p.settings = { ...defaultSettings(), maxShotSeconds: 10, targetSeconds: 60 };
  const under = issuesOf(p, 'budget.under');
  assert.equal(under.length, 1);
  assert.equal(under[0].severity, 'info');
  assert.match(under[0].message, /12 秒/);

  p.settings = { ...defaultSettings(), maxShotSeconds: 10, targetSeconds: 20 };
  assert.equal(issuesOf(p, 'budget.under').length, 0, 'under 30 s target the rule stays silent');
  p.settings = { ...defaultSettings(), maxShotSeconds: 10, targetSeconds: 0 };
  assert.equal(issuesOf(p, 'budget.over').length, 0, 'no budget → no rule');
});

test('issues are sorted by severity, then keep scene/shot order', () => {
  const p = createProject('测试');
  const ep = p.episodes[0];
  const s1 = scenesOf(p); // errors: missing heading
  s1.blocks = [];
  const s2 = createScene({ locationText: '灯塔', time: '夜' });
  ep.scenes.push(s2.id);
  p.scenes[s2.id] = s2;
  s2.blocks = [createBlock('dialogue', '', { speakerLabel: '小满' })];
  const shot = createShot(s2.id, { duration: 9, visual: '' });
  p.shots[shot.id] = shot;
  s2.shots.push(shot.id);
  const s3 = createScene({ locationText: '甲板', time: '晨' });
  ep.scenes.push(s3.id);
  p.scenes[s3.id] = s3;

  const issues = runLint(p, OPTS);
  assert.ok(issues.length >= 6);
  for (let i = 1; i < issues.length; i++) {
    assert.ok(RANK[issues[i - 1].severity] <= RANK[issues[i].severity], `severity order broken at ${i}`);
  }
  assert.ok(issues.some((i) => i.severity === 'error'));
  assert.ok(issues.some((i) => i.severity === 'warning'));
  assert.ok(issues.some((i) => i.severity === 'info'));
  const errors = issues.filter((i) => i.severity === 'error');
  assert.equal(errors[0].rule, 'scene.heading', 'scene order kept within a severity');
});

test('opts.episodeId scopes the run to one episode', () => {
  const p = createProject('测试');
  const ep1 = p.episodes[0];
  ep1.hook = '钩子。';
  scenesOf(p).locationText = '码头';
  const ep2 = createEpisode({ title: '第 2 集' });
  p.episodes.push(ep2);
  const s2 = createScene({ locationText: '' });
  p.scenes[s2.id] = s2;
  ep2.scenes.push(s2.id);

  const scoped = runLint(p, { ...OPTS, episodeId: ep1.id });
  assert.ok(scoped.every((i) => !i.episodeId || i.episodeId === ep1.id), 'budget issues are scope-level, the rest belong to episode 1');
  assert.ok(!scoped.some((i) => i.rule === 'episode.no_hook'), 'episode 2 is out of scope');

  const all = runLint(p, OPTS);
  assert.ok(all.some((i) => i.rule === 'episode.no_hook' && i.episodeId === ep2.id));
  assert.ok(all.some((i) => i.sceneId === s2.id));
});

test('every emitted rule is declared in LINT_RULES with a label', () => {
  const p = createProject('测试');
  const scene = scenesOf(p);
  scene.locationText = '';
  scene.blocks = [];
  const issues = runLint(p, OPTS);
  const declared = new Set(LINT_RULES.map((r) => r.rule));
  assert.equal(declared.size, LINT_RULES.length, 'no duplicate rule entries');
  for (const issue of issues) {
    assert.ok(declared.has(issue.rule), `rule ${issue.rule} missing from LINT_RULES`);
  }
  for (const r of LINT_RULES) {
    assert.ok(r.label.length > 0);
  }
  assert.equal(LINT_RULES.length, 19);
});
