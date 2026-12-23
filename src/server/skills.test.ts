import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractJson, parseSkillOutput, validateSkillOps } from './skills';
import { applyOps, OpError, remapUnknownIds } from '../core/ops';
import { createProject, DEFAULT_BLOCK_TYPES, DEFAULT_PRESETS } from '../core/defaults';
import type { Custom } from '../core/types';
import { defaultCustom } from '../core/defaults';

const OPTS = { blockTypes: DEFAULT_BLOCK_TYPES, presets: DEFAULT_PRESETS };

/** The exact pipeline store.commit uses for AI drafts: remap invented ids, then apply. */
function applyWithRemap(project: ReturnType<typeof createProject>, ops: unknown[]) {
  return applyOps(project, remapUnknownIds(project, ops), OPTS);
}

function withScene(): ReturnType<typeof createProject> {
  const base = createProject('技能解析');
  const { project } = applyOps(base, [{ op: 'add_scene', episodeId: base.episodes[0].id, scene: { id: 'sc_base0001', title: '车内', blocks: [{ id: 'b_base0001', type: 'action', text: '雨夜开车。' }] } }], OPTS);
  return project;
}

function customWith(partial: Partial<Custom>): Custom {
  return { ...defaultCustom(), ...partial };
}

test('parseSkillOutput accepts {"summary", "ops"} objects', () => {
  const parsed = parseSkillOutput('前言废话\n{"summary":"新增一场戏","ops":[{"op":"add_block","sceneId":"sc_base0001","block":{"type":"action","text":"他熄了火。"}}]}\n后记');
  assert.ok(parsed);
  assert.equal(parsed.summary, '新增一场戏');
  assert.equal(parsed.ops.length, 1);
  assert.equal((parsed.ops[0] as { op: string }).op, 'add_block');
});

test('parseSkillOutput strips markdown fences before parsing', () => {
  const parsed = parseSkillOutput('这是我的方案：\n```json\n{"summary":"s","ops":[{"op":"remove_block","id":"b_base0001"}]}\n```\n希望有帮助');
  assert.ok(parsed);
  assert.equal(parsed.ops.length, 1);
});

test('parseSkillOutput accepts a bare ops array and falls back to first text line as summary', () => {
  const parsed = parseSkillOutput('把这一场重写如下\n[{"op":"update_scene","id":"sc_base0001","patch":{"synopsis":"新的"}}]');
  assert.ok(parsed);
  assert.equal(parsed.summary, '把这一场重写如下');
  assert.equal(parsed.ops.length, 1);
});

test('parseSkillOutput returns null for prose-only or malformed answers', () => {
  assert.equal(parseSkillOutput('这场戏节奏拖沓，建议删掉一半台词。'), null, 'report-style answer has no JSON');
  assert.equal(parseSkillOutput('{"summary":"只有总结没有 ops"}'), null, 'object without ops array is rejected');
  assert.equal(parseSkillOutput('{"summary":"坏掉的","ops":[{"op":'), null, 'truncated JSON is rejected');
});

test('extractJson finds the first balanced literal and respects strings/escapes', () => {
  assert.equal(extractJson('x {"a":"包含 } 括号 \\" 的串"} y'), '{"a":"包含 } 括号 \\" 的串"}');
  assert.equal(extractJson('前 [1, [2, 3]] 后'), '[1, [2, 3]]');
  assert.equal(extractJson('没有 json'), null);
});

test('validateSkillOps accepts a valid batch and reports a failing op with its position', () => {
  const project = withScene();
  const good = validateSkillOps(project, [{ op: 'add_block', sceneId: 'sc_base0001', block: { type: 'dialogue', speakerLabel: '老周', text: '到了。' } }], customWith({}));
  assert.deepEqual(good, { ok: true });

  const bad = validateSkillOps(project, [
    { op: 'update_scene', id: 'sc_base0001', patch: { synopsis: 'ok' } },
    { op: 'remove_scene', id: 'sc_missing' },
  ], customWith({}));
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && /第 2 个操作/.test(bad.error), `error should point at op 2: ${!bad.ok && bad.error}`);
});

test('remapped invented ids keep the batch self-consistent (the dry run mirrors store.commit)', () => {
  const project = withScene();
  const custom = customWith({});
  const ops = [
    { op: 'add_scene', episodeId: project.episodes[0].id, scene: { id: 'sc_tmp00001', title: '新场', blocks: [{ id: 'b_tmp00001', type: 'action', text: '镜头一' }] } },
    { op: 'add_shot', sceneId: 'sc_tmp00001', shot: { id: 'sh_tmp00001', duration: 4, visual: '画面' } },
  ];
  assert.deepEqual(validateSkillOps(project, ops, custom), { ok: true });
  const { project: applied, changes } = applyWithRemap(project, ops);
  assert.match(changes[0], /新场/);
  const created = Object.values(applied.scenes).find((s) => s.title === '新场');
  assert.ok(created, 'the remapped scene landed');
  assert.equal(created.shots.length, 1, 'shot followed its renamed scene');
  const shot = applied.shots[created.shots[0]];
  assert.equal(shot.sceneId, created.id, 'shot.sceneId points at the final scene id');
});

test('a batch that fails validation never mutates the caller project', () => {
  const project = withScene();
  const before = structuredClone(project);
  assert.throws(() => applyWithRemap(project, [{ op: 'remove_episode', id: 'nope' }]), OpError);
  assert.deepEqual(project, before);
});
