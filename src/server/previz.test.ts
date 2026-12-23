import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StoryDeskApp } from './api';
import type { Project } from '../core/types';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.from('not-a-real-mp4-but-the-importer-only-copies-the-bytes');

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-previz-'));
  const app = new StoryDeskApp({ dataDir: join(base, 'data'), pluginRoot: base, workspace: join(base, 'ws') });
  const load = async (name: string) => {
    const res = (await app.handle('sample.load', { name })) as { ok: true; project: Project; path: string };
    return res;
  };
  return { base, app, load, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** Sample scene with at least two shots, its ids and the first two shots. */
function pickScene(p: Project) {
  const ep = p.episodes[0];
  for (const id of ep.scenes) {
    const scene = p.scenes[id];
    if (scene.shots.length >= 2) {
      return { episodeId: ep.id, sceneId: id, scene, shotA: scene.shots[0], shotB: scene.shots[1] };
    }
  }
  throw new Error('sample scene with two shots not found');
}

interface ManifestShotInput {
  shotId: string;
  firstFrame?: string;
  lastFrame?: string;
  video?: string;
  visual?: string;
  lens?: number;
  cameraKeys?: { frame: number; position: [number, number, number] }[];
  actors?: { characterId?: string; name: string; proxy?: string }[];
}

function writeFixture(dir: string, sceneId: string, files: { name: string; bytes: Buffer }[]) {
  const folder = join(dir, 'previz', sceneId);
  mkdirSync(folder, { recursive: true });
  for (const f of files) writeFileSync(join(folder, f.name), f.bytes);
  return folder;
}

function writeManifest(folder: string, manifest: Record<string, unknown>): string {
  const file = join(folder, 'previz.json');
  writeFileSync(file, JSON.stringify(manifest, null, 2), 'utf8');
  return file;
}

test('turn a previz task into imported shots: assets registered, scene.previz written, task completed per shot, overview updated', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('previz-main');
    const { episodeId, sceneId, scene, shotA, shotB } = pickScene(p);
    const dir = dirname(path);

    // task created by the panel button
    const created = (await app.handle('previz.task.create', { sceneId, shotIds: [shotA, shotB] })) as {
      ok: true;
      task: { id: string; status: string; shotIds: string[] };
      tasks: { id: string }[];
    };
    assert.equal(created.task.status, 'pending');
    assert.deepEqual(created.task.shotIds, [shotA, shotB]);
    assert.equal(created.tasks.length, 1);
    // clicking again does not queue the same shots twice
    const again = (await app.handle('previz.task.create', { sceneId, shotIds: [shotA] })) as { ok: true; task: null; skipped: string[] };
    assert.equal(again.task, null);
    assert.deepEqual(again.skipped, [shotA]);

    // agent renders its files under previz/<sceneId>/
    const fixtureFiles = [
      { name: 'a_first.png', bytes: PNG },
      { name: 'a_last.png', bytes: PNG },
      { name: 'a_clip.mp4', bytes: MP4 },
      { name: 'b_first.png', bytes: PNG },
      { name: 'b_last.png', bytes: PNG },
      { name: 'b_clip.mp4', bytes: MP4 },
      { name: 'build.py', bytes: Buffer.from('print("white model")\n') },
      { name: 'scene.blend', bytes: Buffer.from('blend') },
    ];
    const folder = writeFixture(dir, sceneId, fixtureFiles);
    const manifestFile = writeManifest(folder, {
      schema: 'storydesk.previz@1',
      projectId: p.id,
      episodeId,
      sceneId,
      fps: 24,
      resolution: [960, 540],
      keyframeResolution: [1280, 720],
      blockout: { kind: 'procedural-white-model', script: 'build.py', blend: 'scene.blend', scale: 'meters', upAxis: 'Z' },
      notes: '白模预演只提供空间与时序参考',
      shots: [
        { shotId: shotA, firstFrame: 'a_first.png', lastFrame: 'a_last.png', video: 'a_clip.mp4', lens: 28, cameraKeys: [{ frame: 1, position: [1, 2, 3] }], actors: [{ name: '小满', proxy: 'ProxyXiaoman' }] },
        { shotId: shotB, firstFrame: 'b_first.png', lastFrame: 'b_last.png', video: 'b_clip.mp4', lens: 26 },
      ] satisfies ManifestShotInput[],
    });

    const result = app.importPrevizManifest(manifestFile);
    assert.deepEqual(result.shots.map((s) => s.shotId), [shotA, shotB]);
    assert.equal(result.assets.length, 6);
    assert.ok(result.assets.every((a) => a.label.startsWith('预演 · ')));
    assert.deepEqual(result.skipped, []);
    assert.equal(result.source.dir, `previz/${sceneId}`);
    assert.equal(result.source.manifest, `previz/${sceneId}/previz.json`);
    assert.equal(result.source.script, `previz/${sceneId}/build.py`);
    assert.equal(result.source.blend, `previz/${sceneId}/scene.blend`);

    const saved = JSON.parse(readFileSync(path, 'utf8')) as Project;
    const previz = saved.scenes[sceneId].previz!;
    assert.equal(previz.schema, 'storydesk.previz@1');
    assert.equal(previz.fps, 24);
    assert.equal(previz.blockout?.script, 'build.py');
    assert.equal(previz.source?.manifest, `previz/${sceneId}/previz.json`);
    assert.equal(previz.notes, '白模预演只提供空间与时序参考');
    const a = previz.shots[shotA];
    assert.equal(a.firstFrame, result.shots[0].firstFrame);
    assert.equal(a.files?.video, 'a_clip.mp4');
    assert.equal(a.lens, 28);
    assert.equal(a.cameraKeys?.[0].position[2], 3);
    assert.equal(a.actors?.[0].name, '小满');
    assert.equal(a.snapshot.visual, p.shots[shotA].visual);
    assert.equal(a.snapshot.duration, p.shots[shotA].duration);
    assert.ok(saved.assets[a.firstFrame!].kind === 'image');
    assert.ok(saved.assets[a.video!].kind === 'video');
    assert.equal(saved.assets[a.firstFrame!].width, 1);

    // the open task completed per shot
    const req = app.previzRequests();
    assert.equal(req.tasks.length, 1);
    assert.equal(req.tasks[0].status, 'done');
    assert.equal(req.tasks[0].shots[shotA].status, 'done');
    assert.equal(req.tasks[0].shots[shotB].status, 'done');

    // overview reports previz coverage and goes stale when a shot changes afterwards
    const ov1 = app.overview();
    const ovScene1 = ov1.episodes[0].scenes.find((s) => s.id === sceneId)!;
    assert.equal(ovScene1.previz.done, 2);
    assert.equal(ovScene1.previz.stale, 0);
    assert.equal(ovScene1.previz.total, scene.shots.length);
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotA, patch: { visual: '改过的画面' } }] });
    const ovScene2 = app.overview().episodes[0].scenes.find((s) => s.id === sceneId)!;
    assert.equal(ovScene2.previz.stale, 1);
  } finally {
    cleanup();
  }
});

test('re-importing one shot merges into scene.previz and keeps the other shot; old assets stay in the library', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('previz-merge');
    const { sceneId, scene, shotA, shotB } = pickScene(p);
    const dir = dirname(path);
    const folder = writeFixture(dir, sceneId, [
      { name: 'a.png', bytes: PNG },
      { name: 'b.png', bytes: PNG },
      { name: 'a2.png', bytes: PNG },
    ]);
    const manifestFile = writeManifest(folder, {
      schema: 'storydesk.previz@1',
      projectId: p.id,
      sceneId,
      shots: [{ shotId: shotA, firstFrame: 'a.png' }, { shotId: shotB, firstFrame: 'b.png' }],
    });
    app.importPrevizManifest(manifestFile);
    const firstAssetA = (app.store.activeProject!.scenes[sceneId].previz!.shots[shotA].firstFrame)!;
    const assetCountBefore = Object.keys(app.store.activeProject!.assets).length;

    writeManifest(folder, { schema: 'storydesk.previz@1', projectId: p.id, sceneId, shots: [{ shotId: shotA, firstFrame: 'a2.png' }] });
    const second = app.importPrevizManifest(manifestFile);
    assert.deepEqual(second.shots.map((s) => s.shotId), [shotA]);
    const previz = app.store.activeProject!.scenes[sceneId].previz!;
    assert.equal(previz.shots[shotA].firstFrame, second.shots[0].firstFrame);
    assert.notEqual(previz.shots[shotA].firstFrame, firstAssetA);
    assert.ok(previz.shots[shotB], 'shotB entry survives a single-shot re-import');
    assert.ok(previz.shots[shotB].firstFrame, 'shotB keeps its imported frame');
    assert.equal(previz.shots[shotB].files?.firstFrame, 'b.png');
    assert.ok(app.store.activeProject!.assets[firstAssetA], 'old asset file stays in the library');
    assert.equal(Object.keys(app.store.activeProject!.assets).length, assetCountBefore + 1);
    assert.ok(scene.shots.includes(shotA));
  } finally {
    cleanup();
  }
});

test('import_previz: unknown shots are skipped with a reason; a missing file fails before writing anything', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('previz-skips');
    const { sceneId, shotA } = pickScene(p);
    const dir = dirname(path);
    const folder = writeFixture(dir, sceneId, [{ name: 'a.png', bytes: PNG }]);
    const manifestFile = writeManifest(folder, {
      schema: 'storydesk.previz@1',
      projectId: p.id,
      sceneId,
      shots: [{ shotId: shotA, firstFrame: 'a.png' }, { shotId: 'sh_gone0000', firstFrame: 'a.png' }],
    });
    const result = app.importPrevizManifest(manifestFile);
    assert.deepEqual(result.shots.map((s) => s.shotId), [shotA]);
    assert.equal(result.skipped.length, 1);
    assert.equal(result.skipped[0].shotId, 'sh_gone0000');

    const revisionBefore = app.store.activeProject!.revision;
    writeManifest(folder, {
      schema: 'storydesk.previz@1',
      projectId: p.id,
      sceneId,
      shots: [{ shotId: shotA, firstFrame: 'missing.png' }],
    });
    assert.throws(() => app.importPrevizManifest(manifestFile), /预演文件缺失.*missing\.png/);
    assert.equal(app.store.activeProject!.revision, revisionBefore, 'a missing file writes nothing');
    assert.ok(existsSync(join(folder, 'a.png')));

    // wrong schema / wrong project are rejected clearly
    writeManifest(folder, { schema: 'nope', sceneId, shots: [] });
    assert.throws(() => app.importPrevizManifest(manifestFile), /schema/);
    writeManifest(folder, { schema: 'storydesk.previz@1', projectId: 'p_other000', sceneId, shots: [{ shotId: shotA, firstFrame: 'a.png' }] });
    assert.throws(() => app.importPrevizManifest(manifestFile), /另一个工程/);
  } finally {
    cleanup();
  }
});

test('task lifecycle: claim → progress → shot failure → failed; cancel is final; state survives a restart', async () => {
  const { base, app, load, cleanup } = setup();
  try {
    const { project: p } = await load('previz-tasks');
    const { sceneId, shotA, shotB } = pickScene(p);
    const created = (await app.handle('previz.task.create', { sceneId, shotIds: [shotA, shotB] })) as { ok: true; task: { id: string } };
    const id = created.task.id;

    const claimed = app.claimPrevizTask(id);
    assert.equal(claimed.status, 'active');
    const progress = app.updatePrevizTask({ id, shotId: shotA, status: 'working', message: '正在渲染 1-1' });
    assert.equal(progress.shots[shotA].status, 'working');
    assert.equal(progress.shots[shotA].message, '正在渲染 1-1');

    // a fresh app instance reads the persisted tasks from dataDir
    const restarted = new StoryDeskApp({ dataDir: join(base, 'data'), pluginRoot: base, workspace: join(base, 'ws') });
    assert.equal(restarted.previzTasks.get(id)?.status, 'active');

    const failed = app.updatePrevizTask({ id, shotId: shotB, status: 'failed', error: 'Blender 进程崩溃' });
    assert.equal(failed.shots[shotB].status, 'failed');
    // shotA is still working, so the task stays active
    assert.equal(failed.status, 'active');
    app.updatePrevizTask({ id, shotId: shotA, status: 'failed', error: '超时' });
    const afterAllFailed = app.previzRequests().tasks.find((t) => t.id === id)!;
    assert.equal(afterAllFailed.status, 'failed');
    assert.match(afterAllFailed.error ?? '', /超时|崩溃/);

    const second = (await app.handle('previz.task.create', { sceneId, shotIds: [shotA] })) as { ok: true; task: { id: string } };
    const cancelled = app.previzTasks.cancel(second.task.id);
    assert.equal(cancelled.status, 'cancelled');
    assert.throws(() => app.updatePrevizTask({ id: second.task.id, status: 'active' }), /已取消/);
    const list = (await app.handle('previz.tasks.list', {})) as { ok: true; tasks: { id: string }[] };
    assert.equal(list.tasks.length, 2);
  } finally {
    cleanup();
  }
});
