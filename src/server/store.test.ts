import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defaultCustom } from '../core/defaults';
import { createSampleProject } from '../core/sample';
import type { Project } from '../core/types';
import { applyConfigPatch, defaultConfig } from './config';
import { normalizeProject, ProjectStore } from './store';
import { displayPath } from './env';
import type { Paths } from './env';

function scratch(): { paths: Paths; root: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-store-test-'));
  const paths: Paths = { dataDir: join(base, 'data'), pluginRoot: join(base, 'plugin'), workspace: base };
  const root = join(base, 'projects');
  return { paths, root, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** every optional field filled in, so a field that normalizeProject forgets shows up as a diff */
function kitchenSink(): Project {
  const project = createSampleProject();
  const episode = project.episodes[0];
  episode.layout.viewport = { x: 12, y: -30, zoom: 0.75 };
  const [first, second] = episode.scenes;
  const scene = project.scenes[first];
  scene.refs = ['a_frame'];
  scene.tag = '闪回';
  const block = scene.blocks[0];
  block.aside = '压低声音';
  block.note = '可删';
  block.speakerLabel = '路人';
  const shot = project.shots[scene.shots[0]];
  shot.firstFrame = 'a_frame';
  shot.lastFrame = 'a_frame';
  shot.negative = '模糊';
  shot.prompt = '提示词';
  shot.dialogueBlockId = block.id;
  shot.status = 'rework';
  const asset = { id: 'a_frame', file: 'frame.png', name: 'frame.png', kind: 'image' as const, label: '首帧', tags: ['灯塔'], bytes: 12, width: 8, height: 8 };
  project.assets[asset.id] = asset;
  const other = project.scenes[second];
  other.shots = [];
  project.settings = { ...project.settings, padSeconds: 0.4, targetSeconds: 90 };
  return project;
}

test('normalizeProject keeps every field of the current project shape (a new field not handled here would be erased on the first save)', () => {
  const full = kitchenSink();
  // compare what would be written to disk: explicit undefined properties are not persisted
  const json = (p: unknown) => JSON.parse(JSON.stringify(p));
  const round = normalizeProject(json(full));
  assert.deepEqual(json(round), json(full));
  // and it is idempotent
  assert.deepEqual(json(normalizeProject(json(round))), json(round));
});

test('normalizeProject carries unknown fields from a newer build instead of erasing them on save', () => {
  const raw = JSON.parse(JSON.stringify(kitchenSink())) as Record<string, any>;
  const episode = raw.episodes[0];
  const sceneId = episode.scenes[0];
  const shotId = raw.scenes[sceneId].shots[0];
  const characterId = Object.keys(raw.characters)[0];
  const locationId = Object.keys(raw.locations)[0];
  raw.futureTop = { enabled: true };
  raw.settings.futureSetting = 5;
  raw.characters[characterId].futureVoice = { id: 'v1' };
  raw.locations[locationId].futureGeo = [1, 2, 3];
  raw.assets.a_frame.futureHash = 'abc';
  raw.shots[shotId].futureBeats = ['a', 'b'];
  raw.scenes[sceneId].futureStage = { beat: 1 };
  raw.scenes[sceneId].blocks[0].futureCue = 'fade';
  episode.futureCut = 'act';
  episode.layout.futureLayout = 'strip';
  episode.layout.viewport.futureViewport = 1;
  episode.layout.nodes.futureNode = { x: 1, y: 2, sceneId, futurePin: true };

  const round = normalizeProject(raw);
  const out = JSON.parse(JSON.stringify(round));
  assert.deepEqual(out.futureTop, { enabled: true });
  assert.equal(out.settings.futureSetting, 5);
  assert.deepEqual(out.characters[characterId].futureVoice, { id: 'v1' });
  assert.deepEqual(out.locations[locationId].futureGeo, [1, 2, 3]);
  assert.equal(out.assets.a_frame.futureHash, 'abc');
  assert.deepEqual(out.shots[shotId].futureBeats, ['a', 'b']);
  assert.deepEqual(out.scenes[sceneId].futureStage, { beat: 1 });
  assert.equal(out.scenes[sceneId].blocks[0].futureCue, 'fade');
  assert.equal(out.episodes[0].futureCut, 'act');
  assert.equal(out.episodes[0].layout.futureLayout, 'strip');
  assert.equal(out.episodes[0].layout.viewport.futureViewport, 1);
  assert.deepEqual(out.episodes[0].layout.nodes.futureNode, { x: 1, y: 2, sceneId, futurePin: true });
  // and it stays idempotent
  assert.deepEqual(JSON.parse(JSON.stringify(normalizeProject(out))), out);
});

test('ProjectStore keeps unknown fields through a disk adoption + commit round-trip', () => {
  const { paths, root, cleanup } = scratch();
  try {
    const store = new ProjectStore(paths, () => root, () => defaultCustom());
    const created = store.create('Future', 'Future');
    const onDisk = JSON.parse(readFileSync(created.path, 'utf8')) as Record<string, any>;
    const sceneId = onDisk.episodes[0].scenes[0];
    onDisk.scenes[sceneId].futureField = { keep: true };
    onDisk.revision += 1;
    writeFileSync(created.path, JSON.stringify(onDisk));
    assert.equal(store.refreshIfStale(), true);
    store.commit([{ op: 'set_project', patch: { title: '改名之后' } }]);
    const saved = JSON.parse(readFileSync(created.path, 'utf8')) as Record<string, any>;
    assert.equal(saved.title, '改名之后');
    assert.deepEqual(saved.scenes[sceneId].futureField, { keep: true });
  } finally {
    cleanup();
  }
});

test('ProjectStore: external writes are adopted, snapshots round-trip, invented ids stay usable', () => {
  const { paths, root, cleanup } = scratch();
  try {
    const store = new ProjectStore(paths, () => root, () => defaultCustom());
    const created = store.create(' Alias 测试 ', '别名测试');
    // the store hands out real (long) paths — compare against the real form of the root, which on
    // this machine may be reached through a Windows 8.3 short name (D:\TRAEWO~1\…)
    assert.ok(resolve(created.path).startsWith(displayPath(root)), `${created.path} under ${root}`);

    // an id the agent invented is reported with its real id, and the invented name keeps working later
    const sceneId = created.project.episodes[0].scenes[0];
    const added = store.commit([{ op: 'add_block', sceneId, block: { id: 'b_opening_line', type: 'sound', text: '浪声。' } }], { remap: true });
    const realId = added.ids?.b_opening_line;
    assert.match(String(realId), /^b_[a-z0-9]{8}$/);
    const removed = store.commit([{ op: 'remove_block', id: 'b_opening_line' }], { remap: true });
    assert.ok(!JSON.stringify(removed.project).includes('浪声。'), 'removed through the invented name');

    // snapshot → more edits → the snapshot restores the earlier state
    const before = store.activeProject!.revision;
    const snap = store.createSnapshot('之前');
    assert.equal(typeof snap.savedAt, 'string');
    assert.ok(!Number.isNaN(Date.parse(snap.savedAt)), 'savedAt is a date the panel can show');
    store.commit([{ op: 'set_project', patch: { title: '改名之后' } }]);
    const listed = store.listSnapshots();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, snap.id);
    assert.equal(listed[0].revision, before);
    const restored = store.restoreSnapshot(snap.id);
    assert.equal(restored.project.title, '别名测试');

    // another process writes the file: the store notices and builds on top of it instead of overwriting it
    const onDisk = JSON.parse(readFileSync(created.path, 'utf8')) as Project;
    onDisk.title = '别的窗口改的';
    onDisk.revision += 1;
    writeFileSync(created.path, JSON.stringify(onDisk));
    assert.equal(store.refreshIfStale(), true, 'the newer file is adopted');
    assert.equal(store.activeProject!.title, '别的窗口改的');
    store.commit([{ op: 'set_project', patch: { genre: '治愈' } }]);
    const after = JSON.parse(readFileSync(created.path, 'utf8')) as Project;
    assert.equal(after.title, '别的窗口改的', 'the external edit survives our next save');
    assert.equal(after.genre, '治愈');
    assert.equal(store.refreshIfStale(), false, 'nothing newer: no reload');
    assert.equal(store.list().length, 1);
  } finally {
    cleanup();
  }
});

test('applyConfigPatch: a null provider deletes it, unless it is in use or the last one', () => {
  const config = applyConfigPatch(defaultConfig(), { ai: { providers: { extra: { label: '临时', baseUrl: 'https://x', model: 'm', apiKey: 'k' } } } });
  assert.ok(config.ai.providers.some((p) => p.id === 'extra'));
  const removed = applyConfigPatch(config, { ai: { providers: { extra: null } } });
  assert.ok(!removed.ai.providers.some((p) => p.id === 'extra'));
  const active = config.ai.activeProviderId;
  assert.throws(() => applyConfigPatch(config, { ai: { providers: { [active]: null } } }), /使用中/);
  const only = config.ai.providers[0];
  const single = { ...config, ai: { ...config.ai, providers: [only], activeProviderId: 'not-configured' } };
  assert.throws(() => applyConfigPatch(single, { ai: { providers: { [only.id]: null } } }), /至少/);
});
