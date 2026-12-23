import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError, StoryDeskApp } from './api';
import type { ProposalDraftView, ProposalView } from '../core/proposals';
import type { Project } from '../core/types';

type ProposeResult = {
  ok: true;
  proposal: ProposalView;
  defaultScope: string;
  projectUnchanged: boolean;
  revision: number;
  tasksStarted: number;
  generationStarted: boolean;
};
type PollResult = { ok: true; proposal: ProposalView | null; draft: ProposalDraftView | null; invalidated?: string };
type AcceptOnceResult = { ok: true; scope: 'once'; draft: ProposalDraftView; projectUnchanged: boolean; revision: number; tasksStarted: number; generationStarted: boolean };
type AcceptWriteResult = { ok: true; scope: 'write'; project: Project; path: string; changes: string[]; revision: number; tasksStarted: number; generationStarted: boolean };

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-prop-'));
  const app = new StoryDeskApp({ dataDir: join(base, 'data'), pluginRoot: base, workspace: join(base, 'ws') });
  const load = async (name: string) => {
    const res = (await app.handle('sample.load', { name })) as { ok: true; project: Project; path: string };
    return res;
  };
  return { base, app, load, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function isApiError(code: string, pattern?: RegExp) {
  return (error: unknown) => error instanceof ApiError && error.code === code && (!pattern || pattern.test(error.message));
}

async function proposeAt(app: StoryDeskApp, p: Project, sceneIndex: number, shotIndex: number, changes: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const ep = p.episodes[0];
  const sceneId = ep.scenes[sceneIndex];
  const shotId = p.scenes[sceneId].shots[shotIndex];
  const res = app.proposeShotChange({ shotId, baseRevision: p.revision, changes, ...extra }) as ProposeResult;
  return { ep, sceneId, shotId, res };
}

test('proposeShotChange: in-memory proposal with old→new, preview inputs and prompt; project.json untouched; no generation', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-main');
    const ep = p.episodes[0];
    const scene2 = ep.scenes[1];
    const shot21 = p.scenes[scene2].shots[0];
    const before = readFileSync(path, 'utf8');
    const revBefore = p.revision;

    await app.handle('selection.set', { viewId: 'v_main', kind: 'http', seq: 1, episodeId: ep.id, sceneId: scene2, shotId: shot21 });
    const res = app.proposeShotChange({
      changes: { movement: '缓慢推近' },
      summary: '镜头改为缓慢推近，其他内容不动。',
    }) as ProposeResult;

    assert.equal(res.ok, true);
    assert.equal(res.defaultScope, 'once');
    assert.equal(res.projectUnchanged, true);
    assert.equal(res.revision, revBefore);
    assert.equal(res.tasksStarted, 0);
    assert.equal(res.generationStarted, false);
    assert.equal(res.proposal.shotId, shot21);
    assert.equal(res.proposal.displayNo, '2-1');
    assert.equal(res.proposal.baseRevision, revBefore);
    assert.equal(res.proposal.summary, '镜头改为缓慢推近，其他内容不动。');
    assert.equal(res.proposal.changes.length, 1);
    assert.equal(res.proposal.changes[0].field, 'movement');
    assert.equal(res.proposal.changes[0].label, '运镜');
    assert.equal(res.proposal.changes[0].oldValue, '固定');
    assert.equal(res.proposal.changes[0].newValue, '缓慢推近');
    assert.equal(res.proposal.changes[0].oldText, '固定');
    assert.equal(res.proposal.changes[0].newText, '缓慢推近');
    assert.equal(res.proposal.firstFrame, null);
    assert.equal(res.proposal.preview.firstFrameId, null);
    assert.equal(res.proposal.preview.duration, 5);
    assert.equal(res.proposal.preview.aspect, '16:9');
    assert.equal(res.proposal.preview.durationOverLimit, false);
    assert.equal(res.proposal.preview.promptSource, 'template');
    assert.match(res.proposal.preview.finalPrompt, /缓慢推近/);
    assert.equal(res.proposal.changedSinceProposed, false);

    // proposing never writes the project file or bumps its revision
    assert.equal(readFileSync(path, 'utf8'), before, 'proposing must not modify project.json');
    assert.equal(app.store.activeProject?.revision, revBefore);

    // panel poll returns the proposal for the shot; the model snapshot flags it too
    const poll = (await app.handle('proposal.poll', { viewId: 'v_main', shotId: shot21 })) as PollResult;
    assert.equal(poll.proposal?.id, res.proposal.id);
    assert.equal(poll.draft, null);
    assert.equal(poll.invalidated, undefined);
    const snap = app.selectionSnapshot();
    assert.equal(snap.pendingProposal?.id, res.proposal.id);
    assert.equal(snap.acceptedDraft, undefined);
  } finally {
    cleanup();
  }
});

test('proposeShotChange: defaults to the selected shot; no selection, ambiguity and explicit viewId / shotId', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('prop-select');
    const ep = p.episodes[0];
    const s1 = ep.scenes[0];
    const s2 = ep.scenes[1];
    const shot11 = p.scenes[s1].shots[0];
    const shot21 = p.scenes[s2].shots[0];

    assert.throws(() => app.proposeShotChange({ changes: { movement: '缓慢推近' } }), isApiError('no-selection', /当前没有选中镜头/));

    await app.handle('selection.set', { viewId: 'va', kind: 'http', seq: 1, episodeId: ep.id, sceneId: s1, shotId: shot11 });
    await app.handle('selection.set', { viewId: 'vb', kind: 'http', seq: 1, episodeId: ep.id, sceneId: s2, shotId: shot21 });
    assert.throws(() => app.proposeShotChange({ changes: { movement: '缓慢推近' } }), isApiError('ambiguous', /多个视图/));

    // explicit viewId resolves the ambiguity
    const forB = app.proposeShotChange({ viewId: 'vb', changes: { movement: '环绕' } }) as ProposeResult;
    assert.equal(forB.proposal.shotId, shot21);
    assert.equal(forB.proposal.displayNo, '2-1');

    // explicit shotId works even while another view has a different selection
    const for11 = app.proposeShotChange({ shotId: shot11, changes: { duration: 3 } }) as ProposeResult;
    assert.equal(for11.proposal.shotId, shot11);
    assert.equal(for11.proposal.changes[0].label, '时长');
    assert.equal(for11.proposal.changes[0].oldValue, 5);
    assert.equal(for11.proposal.changes[0].newValue, 3);
    assert.equal(for11.proposal.changes[0].newText, '3 秒');

    // a newer proposal for the same shot replaces the old pending one
    app.proposeShotChange({ shotId: shot11, changes: { size: '特写' } });
    const poll11 = (await app.handle('proposal.poll', { viewId: 'va', shotId: shot11 })) as PollResult;
    assert.equal(poll11.proposal?.changes[0].field, 'size');
  } finally {
    cleanup();
  }
});

test('proposeShotChange: validates fields, values, frames, refs and no-op changes', async () => {
  const { app, load, base, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-validate');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];

    assert.throws(() => app.proposeShotChange({ shotId, changes: {} }), isApiError('params', /不能为空/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: [] as unknown as Record<string, unknown> }), isApiError('params', /必须是对象/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { id: 'sh_x' } }), isApiError('params', /不支持修改字段/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { status: 'done' } }), isApiError('params', /不支持修改字段/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { duration: 'abc' } }), isApiError('params', /数字秒数/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { visual: 123 } }), isApiError('params', /必须是文字/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { firstFrame: 'a_missing' } }), isApiError('params', /不存在/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { refs: ['nobody'] } }), isApiError('params', /不存在/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { refs: 'c1' } }), isApiError('params', /数组/));
    assert.throws(() => app.proposeShotChange({ shotId, changes: { movement: '固定' } }), isApiError('params', /没有任何实际改动/));
    // a non-image asset cannot be a first frame
    const txt = join(base, 'notes.txt');
    writeFileSync(txt, 'hello');
    const imported = (await app.handle('assets.importPaths', { paths: [txt] })) as { ok: true; assets: { id: string }[] };
    assert.throws(() => app.proposeShotChange({ shotId, changes: { firstFrame: imported.assets[0].id } }), isApiError('params', /只能选图片素材/));
    const bytes = readFileSync(path, 'utf8');

    // duration is clamped to the legal range like update_shot
    const clamped = app.proposeShotChange({ shotId, changes: { duration: 9999 } }) as ProposeResult;
    assert.equal(clamped.proposal.changes[0].newValue, 600);
    const low = app.proposeShotChange({ shotId, changes: { duration: 0 } }) as ProposeResult;
    assert.equal(low.proposal.changes[0].newValue, 0.5);

    // none of the rejected / valid proposals changed the project
    assert.equal(readFileSync(path, 'utf8'), bytes);
  } finally {
    cleanup();
  }
});

test('proposeShotChange: baseRevision mismatch is refused as stale; matching revision passes', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('prop-base');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];
    app.proposeShotChange({ shotId, baseRevision: p.revision, changes: { duration: 4 } });
    assert.throws(() => app.proposeShotChange({ shotId, baseRevision: p.revision - 1, changes: { duration: 4 } }), isApiError('stale', /重新调用 get_selected_shot/));
    // after an edit, an old baseRevision no longer passes
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { notes: '手改' } }] });
    assert.throws(() => app.proposeShotChange({ shotId, baseRevision: p.revision, changes: { duration: 4 } }), isApiError('stale', /第/));
  } finally {
    cleanup();
  }
});

test('editing the same field invalidates the proposal (poll + accept); unrelated edits keep it valid with a note', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-stale');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];
    const first = await proposeAt(app, p, 1, 0, { movement: '缓慢推近' });
    // unrelated field edited: still valid, flagged changedSinceProposed
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { notes: '只改备注' } }] });
    const pollOk = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollOk.proposal?.id, first.res.proposal.id);
    assert.equal(pollOk.proposal?.changedSinceProposed, true);

    // user edits the SAME field (movement) by hand: poll drops it and reports stale
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { movement: '横移' } }] });
    const pollStale = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollStale.proposal, null);
    assert.equal(pollStale.invalidated, 'stale');

    // direct accept without polling first also refuses stale proposals and leaves the project alone
    const projNow = app.store.activeProject!;
    const second = await proposeAt(app, projNow, 1, 0, { movement: '跟拍' });
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { movement: '环绕' } }] });
    const bytes = readFileSync(path, 'utf8');
    await assert.rejects(
      () => app.handle('proposal.accept', { viewId: 'v1', proposalId: second.res.proposal.id, shotId, scope: 'once' }),
      isApiError('stale', /已经改动/),
    );
    assert.equal(readFileSync(path, 'utf8'), bytes, 'a refused stale accept must not touch project.json');
  } finally {
    cleanup();
  }
});

test('accept once: session draft only, project.json bytes identical, per-view, clearDraft removes it', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-once');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];
    const before = readFileSync(path, 'utf8');
    const rev = p.revision;
    const { res } = await proposeAt(app, p, 1, 0, { movement: '缓慢推近' }, { summary: '改成慢推' });

    const accepted = (await app.handle('proposal.accept', { viewId: 'v1', proposalId: res.proposal.id, shotId, scope: 'once' })) as AcceptOnceResult;
    assert.equal(accepted.ok, true);
    assert.equal(accepted.scope, 'once');
    assert.equal(accepted.projectUnchanged, true);
    assert.equal(accepted.tasksStarted, 0);
    assert.equal(accepted.generationStarted, false);
    assert.equal(accepted.revision, rev);
    assert.equal(accepted.draft.scope, 'once');
    assert.equal(accepted.draft.shotId, shotId);
    assert.equal(accepted.draft.changes[0].newValue, '缓慢推近');
    assert.equal(accepted.draft.preview.promptSource, 'template');
    assert.match(accepted.draft.preview.finalPrompt, /缓慢推近/);

    // original shot and the whole project file stay untouched
    assert.equal(readFileSync(path, 'utf8'), before, 'accepting 仅本次 must not modify project.json');
    assert.equal(app.store.activeProject?.shots[shotId].movement, '固定');
    assert.equal(app.store.activeProject?.revision, rev);

    // the accepting view sees the draft; another view sees neither proposal nor draft
    const pollA = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollA.proposal, null);
    assert.equal(pollA.draft?.id, accepted.draft.id);
    const pollB = (await app.handle('proposal.poll', { viewId: 'v2', shotId })) as PollResult;
    assert.equal(pollB.proposal, null);
    assert.equal(pollB.draft, null);

    // get_selected_shot surfaces the accepted draft (read-only hint for the conversation)
    await app.handle('selection.set', { viewId: 'v1', kind: 'http', seq: 1, episodeId: ep.id, sceneId: ep.scenes[1], shotId });
    const snap = app.selectionSnapshot();
    assert.equal(snap.acceptedDraft?.id, accepted.draft.id);
    assert.equal(snap.pendingProposal, undefined);

    // clearDraft only removes the session draft, project untouched
    const cleared = (await app.handle('proposal.clearDraft', { viewId: 'v1', shotId })) as { ok: true; cleared: boolean };
    assert.equal(cleared.cleared, true);
    const pollAfter = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollAfter.draft, null);
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally {
    cleanup();
  }
});

test('accept write: applies only the proposed fields via update_shot, bumps revision, keeps one undoable change, no generation', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-write');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];
    const beforeShot = structuredClone(p.shots[shotId]);
    const rev = p.revision;
    const { res } = await proposeAt(app, p, 1, 0, { movement: '缓慢推近', duration: 4 });

    const accepted = (await app.handle('proposal.accept', { viewId: 'v1', proposalId: res.proposal.id, shotId, scope: 'write' })) as AcceptWriteResult;
    assert.equal(accepted.ok, true);
    assert.equal(accepted.scope, 'write');
    assert.equal(accepted.tasksStarted, 0);
    assert.equal(accepted.generationStarted, false);
    assert.equal(accepted.revision, rev + 1);
    assert.equal(accepted.project.revision, rev + 1);
    assert.ok(accepted.changes.length >= 1);
    const shot = accepted.project.shots[shotId];
    assert.equal(shot.movement, '缓慢推近');
    assert.equal(shot.duration, 4);
    // untouched fields stay exactly as they were
    assert.equal(shot.visual, beforeShot.visual);
    assert.equal(shot.dialogue, beforeShot.dialogue);
    assert.equal(shot.size, beforeShot.size);
    assert.deepEqual(shot.refs, beforeShot.refs);
    // written to disk, and the proposal is consumed
    const saved = JSON.parse(readFileSync(path, 'utf8')) as Project;
    assert.equal(saved.shots[shotId].movement, '缓慢推近');
    const poll = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(poll.proposal, null);
    assert.equal(poll.draft, null);
  } finally {
    cleanup();
  }
});

test('accept cannot apply an old proposal to a different shot (target switch)', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-switch');
    const ep = p.episodes[0];
    const s1 = ep.scenes[0];
    const s2 = ep.scenes[1];
    const shot11 = p.scenes[s1].shots[0];
    const shot21 = p.scenes[s2].shots[0];
    const before = readFileSync(path, 'utf8');
    const { res } = await proposeAt(app, p, 1, 0, { movement: '缓慢推近' });

    // the panel now shows 1-1; a stale click carrying the old proposal must not touch 1-1 nor 2-1
    await assert.rejects(
      () => app.handle('proposal.accept', { viewId: 'v1', proposalId: res.proposal.id, shotId: shot11, scope: 'write' }),
      isApiError('stale', /不是当前选中的镜头/),
    );
    assert.equal(readFileSync(path, 'utf8'), before);
    assert.equal(app.store.activeProject?.shots[shot21].movement, '固定');
    assert.equal(app.store.activeProject?.shots[shot11].movement, p.shots[shot11].movement);

    // the proposal for 2-1 is still pending and can be accepted with the right target
    const poll = (await app.handle('proposal.poll', { viewId: 'v1', shotId: shot21 })) as PollResult;
    assert.equal(poll.proposal?.id, res.proposal.id);
    const okOnce = (await app.handle('proposal.accept', { viewId: 'v1', proposalId: res.proposal.id, shotId: shot21, scope: 'once' })) as AcceptOnceResult;
    assert.equal(okOnce.scope, 'once');
    assert.equal(app.store.activeProject?.shots[shot21].movement, '固定');
  } finally {
    cleanup();
  }
});

test('deleting the shot invalidates; switching project clears proposals and drafts', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p } = await load('prop-target');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];
    const { res } = await proposeAt(app, p, 1, 0, { movement: '缓慢推近' });
    await app.handle('project.commit', { ops: [{ op: 'remove_shot', id: shotId }] });
    await assert.rejects(
      () => app.handle('proposal.accept', { viewId: 'v1', proposalId: res.proposal.id, shotId, scope: 'once' }),
      isApiError('stale', /不存在/),
    );

    // accepted draft then project switch: everything session-only is dropped and not restored
    const p2 = app.store.activeProject!;
    const scene2 = ep.scenes[1];
    const remaining = p2.scenes[scene2].shots[0];
    const r2 = app.proposeShotChange({ shotId: remaining, changes: { duration: 4 } }) as ProposeResult;
    await app.handle('proposal.accept', { viewId: 'v1', proposalId: r2.proposal.id, shotId: remaining, scope: 'once' });
    await load('prop-target-other');
    assert.equal((app as unknown as { proposals: Map<string, unknown> }).proposals.size, 0);
    assert.equal((app as unknown as { drafts: Map<string, unknown> }).drafts.size, 0);
    const pollNew = (await app.handle('proposal.poll', { viewId: 'v1', shotId: remaining })) as PollResult;
    assert.equal(pollNew.proposal, null);
    assert.equal(pollNew.draft, null);
    await assert.rejects(() => app.handle('proposal.accept', { viewId: 'v1', proposalId: r2.proposal.id, shotId: remaining, scope: 'once' }), isApiError('not_found'));
  } finally {
    cleanup();
  }
});

test('review: first frame summary, manual prompt overrides template, template prompt otherwise, duration over limit flag', async () => {
  const { app, load, base, cleanup } = setup();
  try {
    const { project: p } = await load('prop-review');
    const ep = p.episodes[0];
    const shot11 = p.scenes[ep.scenes[0]].shots[0];
    const png = join(base, 'frame.png');
    writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const imported = (await app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: { id: string; label?: string; name: string }[] };
    const frameId = imported.assets[0].id;

    const withFrame = app.proposeShotChange({ shotId: shot11, changes: { firstFrame: frameId, prompt: '手写最终提示词：雨夜码头缓慢推近', duration: 8 } }) as ProposeResult;
    assert.equal(withFrame.proposal.preview.firstFrameId, frameId);
    assert.equal(withFrame.proposal.preview.promptSource, 'manual');
    assert.equal(withFrame.proposal.preview.finalPrompt, '手写最终提示词：雨夜码头缓慢推近');
    assert.equal(withFrame.proposal.preview.promptMode, 'i2v');
    assert.equal(withFrame.proposal.preview.duration, 8);
    assert.equal(withFrame.proposal.preview.maxShotSeconds, 5);
    assert.equal(withFrame.proposal.preview.durationOverLimit, true);
    assert.equal(withFrame.proposal.firstFrame?.id, frameId);
    assert.equal(withFrame.proposal.firstFrame?.available, true);
    assert.equal(withFrame.proposal.firstFrame?.label, imported.assets[0].label || imported.assets[0].name);
    assert.equal(withFrame.proposal.changes.map((c) => c.field).join(','), 'duration,prompt,firstFrame');

    // the proposal above never wrote the shot: the frame is still absent until the user accepts/writes
    assert.equal(app.store.activeProject?.shots[shot11].firstFrame, undefined);
    assert.equal(app.store.activeProject?.shots[shot11].prompt, '');

    // put the frame on the shot for real, then propose clearing it
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shot11, patch: { firstFrame: frameId } }] });
    const afterFrame = app.store.activeProject!;
    const cleared = app.proposeShotChange({ shotId: shot11, changes: { firstFrame: '' }, baseRevision: afterFrame.revision }) as ProposeResult;
    assert.equal(cleared.proposal.preview.firstFrameId, null);
    assert.equal(cleared.proposal.firstFrame, null);
    assert.equal(cleared.proposal.changes[0].field, 'firstFrame');
    assert.equal(cleared.proposal.changes[0].newText, '（无）');
    assert.equal(cleared.proposal.changes[0].oldText, imported.assets[0].label || imported.assets[0].name);

    // refs change is resolved to readable names in old/new text
    const chars = Object.values(p.characters);
    const withRefs = app.proposeShotChange({ shotId: shot11, baseRevision: afterFrame.revision, changes: { refs: [chars[0].id] } }) as ProposeResult;
    const refsChange = withRefs.proposal.changes.find((c) => c.field === 'refs');
    assert.ok(refsChange);
    assert.equal(refsChange.newText, chars[0].name);

    // a manual shot.prompt wins over the template in the preview
    await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shot11, patch: { prompt: '真实手写提示词' } }] });
    const afterPrompt = app.store.activeProject!;
    const manual = app.proposeShotChange({ shotId: shot11, baseRevision: afterPrompt.revision, changes: { movement: '缓慢拉远' } }) as ProposeResult;
    assert.equal(manual.proposal.preview.finalPrompt, '真实手写提示词');
    assert.equal(manual.proposal.preview.promptSource, 'manual');
  } finally {
    cleanup();
  }
});

test('proposal and draft expire; dismiss removes a pending proposal without touching the project', async () => {
  const { app, load, cleanup } = setup();
  try {
    const { project: p, path } = await load('prop-ttl');
    const ep = p.episodes[0];
    const shotId = p.scenes[ep.scenes[1]].shots[0];
    const before = readFileSync(path, 'utf8');
    const { res } = await proposeAt(app, p, 1, 0, { movement: '缓慢推近' });

    const dismissed = (await app.handle('proposal.dismiss', { viewId: 'v1', proposalId: res.proposal.id })) as { ok: true; dismissed: boolean };
    assert.equal(dismissed.dismissed, true);
    const pollGone = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollGone.proposal, null);
    assert.equal(readFileSync(path, 'utf8'), before);

    // TTL expiry: poll drops and reports expired; accept refuses stale
    const r2 = app.proposeShotChange({ shotId, changes: { movement: '缓慢推近' } }) as ProposeResult;
    const proposals = (app as unknown as { proposals: Map<string, { expiresAt: number }> }).proposals;
    proposals.get(shotId)!.expiresAt = Date.now() - 1;
    const pollExpired = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollExpired.proposal, null);
    assert.equal(pollExpired.invalidated, 'expired');
    await assert.rejects(() => app.handle('proposal.accept', { viewId: 'v1', proposalId: r2.proposal.id, shotId, scope: 'once' }), isApiError('not_found'));
    const r3 = app.proposeShotChange({ shotId, changes: { movement: '缓慢推近' } }) as ProposeResult;
    proposals.get(shotId)!.expiresAt = Date.now() - 1;
    await assert.rejects(() => app.handle('proposal.accept', { viewId: 'v1', proposalId: r3.proposal.id, shotId, scope: 'write' }), isApiError('stale', /过期/));
    assert.equal(readFileSync(path, 'utf8'), before);

    // draft TTL: an expired draft disappears from poll and cannot be accepted later
    const r4 = app.proposeShotChange({ shotId, changes: { movement: '缓慢推近' } }) as ProposeResult;
    await app.handle('proposal.accept', { viewId: 'v1', proposalId: r4.proposal.id, shotId, scope: 'once' });
    const drafts = (app as unknown as { drafts: Map<string, { expiresAt: number }> }).drafts;
    drafts.get(`v1::${shotId}`)!.expiresAt = Date.now() - 1;
    const pollDraftExpired = (await app.handle('proposal.poll', { viewId: 'v1', shotId })) as PollResult;
    assert.equal(pollDraftExpired.draft, null);
    assert.equal(pollDraftExpired.invalidated, 'expired');
  } finally {
    cleanup();
  }
});

test('two independent server app instances do not share proposals or drafts', async () => {
  const a = setup();
  const b = setup();
  try {
    const { project: pa } = await a.load('iso-a');
    const { project: pb } = await b.load('iso-b');
    const shotA = pa.scenes[pa.episodes[0].scenes[1]].shots[0];
    const shotB = pb.scenes[pb.episodes[0].scenes[1]].shots[0];
    const ra = a.app.proposeShotChange({ shotId: shotA, changes: { movement: '缓慢推近' } }) as ProposeResult;
    const pollB = (await b.app.handle('proposal.poll', { viewId: 'v1', shotId: shotB })) as PollResult;
    assert.equal(pollB.proposal, null);
    await assert.rejects(() => b.app.handle('proposal.accept', { viewId: 'v1', proposalId: ra.proposal.id, shotId: shotB, scope: 'once' }), isApiError('not_found'));
  } finally {
    a.cleanup();
    b.cleanup();
  }
});
