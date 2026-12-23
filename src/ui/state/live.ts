// Typing sessions: every keystroke is applied locally at once; the burst is written to the server
// (and becomes one undo step) once the user pauses (350 ms) or leaves the field. Also owns
// adoptServer — the replay of still-unflushed sessions on top of whatever the server sends back.
import { applyOps } from '../../core/ops';
import type { Project } from '../../core/types';
import { errorMessage, toast } from '../chrome/Toast';
import { remember } from './history';
import { bumpSeq, enqueue, seqValue } from './pipeline';
import { S, blockTypes } from './state';

// every keystroke is applied locally at once; the burst is written to the server
// (and becomes one undo step) once the user pauses or leaves the field
let live: { key: string; ops: unknown[]; before: Project } | null = null;
let liveTimer = 0;

export function commitLive(key: string, ops: unknown[]) {
  const current = S.project.value;
  if (!current) return;
  let result;
  try {
    result = applyOps(current, ops, { blockTypes: blockTypes(), presets: S.custom.value.presets });
  } catch (e) {
    toast(errorMessage(e), 'err');
    return;
  }
  // moving to another field starts a new typing session — the old one must go out first, in queue
  // order, or its keystrokes never reach the server and silently revert on the next adoption
  if (live && live.key !== key) flushLive();
  if (!live || live.key !== key) live = { key, ops: [], before: current };
  live.ops.push(...ops);
  bumpSeq();
  S.project.value = result.project;
  S.saveState.value = 'saving';
  clearTimeout(liveTimer);
  liveTimer = window.setTimeout(flushLive, 350);
}

export function flushLive() {
  clearTimeout(liveTimer);
  const l = live;
  live = null;
  if (!l || !l.ops.length) return;
  remember(l.before);
  enqueue({ ops: l.ops, seq: seqValue() });
}

/** whether keystrokes are still pending in an unflushed typing session */
export const hasLiveSession = () => live !== null;

/**
 * Adopt a project that came back from the server. Keystrokes that are still in a typing session
 * have not been sent yet, so they are replayed on top: a slow answer (a layout save, an upload,
 * an agent edit) must never wipe or reset the field the user is writing in — with a Chinese IME
 * that would even break the composition in progress.
 */
export function adoptServer(project: Project): void {
  if (!live) {
    S.project.value = project;
    return;
  }
  try {
    S.project.value = applyOps(project, live.ops, { blockTypes: blockTypes(), presets: S.custom.value.presets }).project;
  } catch {
    // the block being edited no longer exists in the server copy (edited elsewhere at the same time):
    // show the latest version rather than keep text that could never be saved
    toast('你正在编辑的内容在别处被改动了，已显示最新版本', 'err');
    S.project.value = project;
  }
}
