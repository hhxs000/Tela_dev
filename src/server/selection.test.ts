import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoryDeskApp, SELECTION_TTL_MS } from './api';
import type { Project } from '../core/types';

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-sel-'));
  const app = new StoryDeskApp({ dataDir: join(base, 'data'), pluginRoot: base, workspace: join(base, 'ws') });
  const load = async (name: string) => {
    const res = (await app.handle('sample.load', { name })) as { ok: true; project: Project; path: string };
    return res;
  };
  return { base, app, load, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

type Snapshot = ReturnType<StoryDeskApp['selectionSnapshot']>;

async function setShot(app: StoryDeskApp, viewId: string, p: Project, sceneIndex: number, shotIndex: number, seq = 1) {
  const ep = p.episodes[0];
  const sceneId = ep.scenes[sceneIndex];
  const shotId = p.scenes[sceneId].shots[shotIndex];
  const res = (await app.handle('selection.set', {
    viewId,
    kind: 'test',
    seq,
    episodeId: ep.id,
    sceneId,
    shotId,
  })) as { ok: true; selected: { displayNo: string } };
  return { episodeId: ep.id, sceneId, shotId, res };
}

test('selection.set: in-memory pick with project identity, revision, fields, first-frame summary and selected-version summary (project.json untouched)', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('sel-main');
    const ep = p.episodes[0];
    const sceneId = ep.scenes[0];
    const shotId = p.scenes[sceneId].shots[0];
    const before = readFileSync(path, 'utf8');

    const res = (await app.handle('selection.set', {
      viewId: 'v_main',
      kind: 'http',
      seq: 1,
      episodeId: ep.id,
      sceneId,
      shotId,
    })) as { ok: true; selected: { displayNo: string; projectKey: string }; seq: number; revision: number };
    assert.equal(res.ok, true);
    assert.equal(res.selected.displayNo, '1-1');
    assert.ok(res.selected.projectKey.length >= 8);
    assert.equal(res.revision, p.revision);

    // picking a shot never writes the project file or changes its revision
    assert.equal(readFileSync(path, 'utf8'), before, 'selecting must not modify project.json');

    const snap = app.selectionSnapshot() as Snapshot;
    assert.equal(snap.ok, true);
    assert.equal(snap.selected, true);
    assert.equal(snap.project?.id, p.id);
    assert.equal(snap.project?.title, '雨夜灯塔');
    assert.equal(snap.project?.revision, p.revision);
    assert.equal(snap.revision, p.revision);
    assert.equal(snap.episode?.id, ep.id);
    assert.equal(snap.episode?.index, 1);
    assert.equal(snap.episode?.title, '第 1 集');
    assert.equal(snap.scene?.id, sceneId);
    assert.equal(snap.scene?.no, 1);
    assert.equal(snap.scene?.title, '码头');
    assert.equal(snap.scene?.setting, '外');
    assert.equal(snap.scene?.location, '南港码头');
    assert.equal(snap.shot?.id, shotId);
    assert.equal(snap.shot?.displayNo, '1-1');
    const rawShot = p.shots[shotId];
    assert.equal(snap.shot?.duration, rawShot.duration);
    assert.equal(snap.shot?.size, rawShot.size);
    assert.equal(snap.shot?.movement, rawShot.movement);
    assert.equal(snap.shot?.visual, rawShot.visual);
    assert.equal(snap.shot?.dialogue, rawShot.dialogue);
    assert.equal(snap.shot?.status, rawShot.status);
    assert.equal(snap.shot?.statusLabel, '待生成');
    assert.equal(snap.shot?.firstFrame, null, 'sample shot 1-1 starts without a first frame');
    assert.equal(snap.shot?.lastFrame, null);
    assert.ok((snap.shot?.refs.length ?? 0) > 0);
    assert.equal(snap.selection?.viewId, 'v_main');
    assert.equal(snap.selection?.viewKind, 'http');
    assert.equal(snap.selection?.selectedRevision, p.revision);
    assert.equal(snap.changedSinceSelected, false);
    assert.equal(snap.selectedVersion?.basis, 'shot-fields');
    assert.equal(snap.selectedVersion?.status, rawShot.status);
    assert.equal(snap.selectedVersion?.firstFrame, null);
    assert.equal(snap.selectedVersion?.takeId, null);
    assert.deepEqual(snap.selectedVersion?.availableVersions, []);
    assert.ok(snap.selectedVersion?.note);
    assert.match(snap.message, /1-1/);
  } finally {
    cleanup();
  }
});

test('first-frame summary follows the same Shot.firstFrame and reports a missing file', async () => {
  const { base, app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-frame');
    const ep = p.episodes[0];
    const sceneId = ep.scenes[0];
    const shotId = p.scenes[sceneId].shots[0];
    const png = join(base, 'frame.png');
    writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const imported = (await app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: { id: string }[] };
    const frameId = imported.assets[0].id;
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { firstFrame: frameId } }] });
    await setShot(app, 'v_frame', p, 0, 0);

    const snap = app.selectionSnapshot();
    assert.equal(snap.selected, true);
    assert.equal(snap.shot?.firstFrame?.id, frameId);
    assert.equal(snap.shot?.firstFrame?.available, true);
    assert.ok(snap.shot?.firstFrame?.label);
    assert.equal(snap.selectedVersion?.firstFrame?.id, frameId);

    // deleting the file on disk does not crash or drop the selection: it is flagged unavailable
    const asset = (await app.handle('project.load', {})) as { project: Project };
    unlinkSync(join(base, 'ws', 'storydesk', 'sel-frame', asset.project.assets[frameId].file));
    const after = app.selectionSnapshot();
    assert.equal(after.selected, true);
    assert.equal(after.shot?.firstFrame?.available, false);
  } finally {
    cleanup();
  }
});

test('switching shot, deselecting and out-of-order seq handling', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-switch');
    const ep = p.episodes[0];
    const s2 = ep.scenes[1];
    const shot21 = p.scenes[s2].shots[0];

    const first = await setShot(app, 'v1', p, 0, 0, 5);
    assert.equal(first.res.selected.displayNo, '1-1');

    // an older set arriving late must not replace the newer pick
    const stale = (await app.handle('selection.set', {
      viewId: 'v1',
      seq: 4,
      episodeId: ep.id,
      sceneId: s2,
      shotId: shot21,
    })) as { ok: true; stale?: boolean; seq: number };
    assert.equal(stale.stale, true);
    assert.equal(stale.seq, 5);
    assert.equal(app.selectionSnapshot().shot?.displayNo, '1-1');

    // a newer set switches to 2-1 in scene 2 「值班室」
    const second = await setShot(app, 'v1', p, 1, 0, 6);
    assert.equal(second.res.selected.displayNo, '2-1');
    let snap = app.selectionSnapshot();
    assert.equal(snap.selected, true);
    assert.equal(snap.shot?.displayNo, '2-1');
    assert.equal(snap.scene?.no, 2);
    assert.equal(snap.scene?.title, '值班室');

    // stale clear ignored, newer clear wins
    const staleClear = (await app.handle('selection.clear', { viewId: 'v1', seq: 5 })) as { ok: true; cleared: boolean; stale?: boolean };
    assert.equal(staleClear.cleared, false);
    assert.equal(staleClear.stale, true);
    assert.equal(app.selectionSnapshot().selected, true);
    const clear = (await app.handle('selection.clear', { viewId: 'v1', seq: 7 })) as { ok: true; cleared: boolean };
    assert.equal(clear.cleared, true);
    snap = app.selectionSnapshot();
    assert.equal(snap.selected, false);
    assert.equal(snap.reason, 'no-selection');
    assert.match(snap.message, /先.*点选/);
  } finally {
    cleanup();
  }
});

test('selection.set validates target and requires an open project', async () => {
  const { app, load, cleanup } = setup();
  try {
    const empty = app.selectionSnapshot();
    assert.equal(empty.selected, false);
    assert.equal(empty.reason, 'no-project');

    const { project: p } = await load('sel-validate');
    const ep = p.episodes[0];
    const s1 = ep.scenes[0];
    const s2 = ep.scenes[1];
    const shot21 = p.scenes[s2].shots[0];
    await assert.rejects(
      () => app.handle('selection.set', { viewId: 'v', seq: 1, episodeId: ep.id, sceneId: s1, shotId: shot21 }),
      /不属于这一场/,
    );
    await assert.rejects(
      () => app.handle('selection.set', { viewId: 'v', seq: 1, episodeId: ep.id, sceneId: s1, shotId: 'sh_missing' }),
      /找不到镜头/,
    );
    await assert.rejects(
      () => app.handle('selection.set', { viewId: 'v', seq: 1, episodeId: 'ep_missing', sceneId: s1, shotId: p.scenes[s1].shots[0] }),
      /找不到集/,
    );
    await assert.rejects(() => app.handle('selection.clear', {}), /viewId/);
    assert.equal(app.selectionSnapshot().selected, false);
  } finally {
    cleanup();
  }
});

test('target deletion invalidates the pick; a same-project reload keeps it', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-delete');
    const ep = p.episodes[0];
    const s1 = ep.scenes[0];
    const shotId = p.scenes[s1].shots[0];
    await setShot(app, 'v1', p, 0, 0);

    // project.load is the same project (another panel polling): selection stays
    await app.handle('project.load', {});
    assert.equal(app.selectionSnapshot().selected, true);

    await app.handle('project.commit', { ops: [{ op: 'remove_shot', id: shotId }] });
    const snap = app.selectionSnapshot();
    assert.equal(snap.selected, false);
    assert.equal(snap.reason, 'target-missing');
    assert.match(snap.message, /重新点选/);
    // pruned for good
    assert.equal((app.selectionSnapshot() as Snapshot).reason, 'no-selection');
  } finally {
    cleanup();
  }
});

test('switching project clears every view pick', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-a');
    await setShot(app, 'v1', p, 0, 0);
    assert.equal(app.selectionSnapshot().selected, true);

    const other = await load('sel-b');
    assert.notEqual(other.project.id, p.id);
    const snap = app.selectionSnapshot();
    assert.equal(snap.selected, false);
    assert.equal(snap.reason, 'no-selection');

    // closing the project drops it too
    await setShot(app, 'v1', other.project, 0, 0);
    await app.handle('projects.close', {});
    assert.equal(app.selectionSnapshot().selected, false);
    assert.equal(app.selectionSnapshot().reason, 'no-project');
  } finally {
    cleanup();
  }
});

test('two views on different shots are ambiguous; disambiguate by viewId; same shot is not ambiguous', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-views');
    await setShot(app, 'vA', p, 0, 0, 1);
    await setShot(app, 'vB', p, 1, 0, 1);
    let snap = app.selectionSnapshot();
    assert.equal(snap.selected, false);
    assert.equal(snap.ambiguous, true);
    assert.equal(snap.reason, 'ambiguous');
    assert.deepEqual(snap.candidates?.map((c) => c.displayNo).sort(), ['1-1', '2-1']);
    assert.match(snap.message, /明确/);

    // explicit viewId resolves to that view's pick
    const picked = app.selectionSnapshot({ viewId: 'vA' });
    assert.equal(picked.selected, true);
    assert.equal(picked.shot?.displayNo, '1-1');

    // the other view deselecting leaves one clear pick
    await app.handle('selection.clear', { viewId: 'vB', seq: 9 });
    snap = app.selectionSnapshot();
    assert.equal(snap.selected, true);
    assert.equal(snap.shot?.displayNo, '1-1');

    // both views picking the same shot is one target, not ambiguity
    await setShot(app, 'vB', p, 0, 0, 1);
    snap = app.selectionSnapshot();
    assert.equal(snap.selected, true);
    assert.equal(snap.ambiguous, undefined);
    assert.equal(snap.shot?.displayNo, '1-1');
  } finally {
    cleanup();
  }
});

test('ping keeps a view alive; a silent view expires after SELECTION_TTL_MS', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-ttl');
    await setShot(app, 'v1', p, 0, 0);
    const ping = (await app.handle('selection.ping', { viewId: 'v1' })) as { ok: true; alive: boolean };
    assert.equal(ping.alive, true);
    assert.equal(((await app.handle('selection.ping', { viewId: 'nope' })) as { alive: boolean }).alive, false);

    // still inside the window
    assert.equal(app.selectionSnapshot({ now: Date.now() + SELECTION_TTL_MS - 1000 }).selected, true);
    // past the window -> dropped as disconnected
    const expired = app.selectionSnapshot({ now: Date.now() + SELECTION_TTL_MS + 1000 });
    assert.equal(expired.selected, false);
    assert.equal(expired.reason, 'stale');
    assert.equal(app.selectionSnapshot().reason, 'no-selection');
  } finally {
    cleanup();
  }
});

test('an agent edit after selecting updates the current content and revision, flagging changedSinceSelected', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('sel-rev');
    const { shotId } = await setShot(app, 'v1', p, 0, 0);
    const selectedRevision = p.revision;
    const saved = (await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { visual: '改过的画面：灯塔熄灭了' } }] })) as { project: Project };
    const snap = app.selectionSnapshot();
    assert.equal(snap.selected, true);
    assert.equal(snap.shot?.visual, '改过的画面：灯塔熄灭了');
    assert.equal(snap.revision, saved.project.revision);
    assert.equal(snap.project?.revision, saved.project.revision);
    assert.equal(snap.selection?.selectedRevision, selectedRevision);
    assert.equal(snap.changedSinceSelected, true);
  } finally {
    cleanup();
  }
});

test('two independent app instances (two ZCode tasks) do not share selections', async () => {
  const a = setup();
  const b = setup();
  try {
    const pa = (await a.load('task-a')).project;
    const pb = (await b.load('task-b')).project;
    await setShot(a.app, 'vA', pa, 0, 0);
    assert.equal(a.app.selectionSnapshot().selected, true);
    const snapB = b.app.selectionSnapshot();
    assert.equal(snapB.selected, false);
    assert.equal(snapB.reason, 'no-selection');
    assert.equal(snapB.project?.id, pb.id);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});
