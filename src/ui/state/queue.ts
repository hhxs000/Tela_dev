// The commit orchestration on top of the pipeline: commit / commitQuiet (local-first apply + enqueue),
// the layout auto-save wrapper, undo / redo (whole-project replace batches) and whenSaved, the barrier
// every "replace the whole project" call waits behind.
import { applyOps } from '../../core/ops';
import type { Project } from '../../core/types';
import { errorMessage, toast } from '../chrome/Toast';
import { backTarget, forwardTarget, remember, stepBack, stepForward, updateHistoryFlags } from './history';
import { flushLive } from './live';
import { bumpSeq, enqueue, isBusy } from './pipeline';
import { S, blockTypes, vp } from './state';
import { clearViewportTimer } from './viewportTimer';
import { undoCameraFor } from './undoCamera';

/** Apply operations locally at once and persist them. Returns the human-readable change list. */
export function commit(ops: unknown[], opts: { history?: boolean } = {}): string[] | null {
  // anything typed but not sent yet goes out first, in order, before this change
  flushLive();
  const current = S.project.value;
  if (!current) return null;
  let result;
  try {
    result = applyOps(current, ops, { blockTypes: blockTypes(), presets: S.custom.value.presets });
  } catch (e) {
    toast(errorMessage(e), 'err');
    return null;
  }
  if (opts.history !== false) remember(current);
  S.project.value = result.project;
  enqueue({ ops, seq: bumpSeq() });
  return result.changes;
}

export function commitQuiet(ops: unknown[]) {
  return commit(ops, { history: false });
}

/**
 * Adopt a project the server already committed for us (proposal 「写回分镜」) while keeping one
 * undo step, so Ctrl+Z restores the shot as it was before the proposal was written back.
 */
export function adoptServerWrite(project: Project): void {
  const current = S.project.value;
  if (current) remember(current);
  S.project.value = project;
  S.serverRevision.value = project.revision;
  S.saveState.value = 'saved';
  updateHistoryFlags();
}

export function setLayout(episodeId: string, nodes: Record<string, unknown>, viewport?: { x: number; y: number; zoom: number }) {
  return commitQuiet([{ op: 'set_layout', episodeId, ...(nodes && Object.keys(nodes).length ? { nodes } : {}), ...(viewport ? { viewport } : {}) }]);
}

export function undo() {
  flushLive();
  if (!S.project.value) return;
  const target = backTarget();
  if (!target) return;
  stepBack();
  // only steps that explicitly marked a camera (整理) move the view back; other edits leave it alone
  const camera = undoCameraFor(target);
  if (camera) {
    clearViewportTimer();
    vp.value = { ...camera };
  }
  S.project.value = target;
  enqueue({ ops: [], replace: target, seq: bumpSeq() });
}

export function redo() {
  flushLive();
  const target = forwardTarget();
  if (!target) return;
  stepForward();
  S.project.value = target;
  enqueue({ ops: [], replace: target, seq: bumpSeq() });
}

/** Resolves once every pending edit has been written: the typing burst is flushed and the queue is drained. */
export function whenSaved(): Promise<void> {
  flushLive();
  if (!isBusy()) return Promise.resolve();
  return new Promise((resolve) => {
    const tick = () => {
      if (isBusy()) setTimeout(tick, 25);
      else resolve();
    };
    setTimeout(tick, 0);
  });
}
