// The undo / redo snapshot stack: whole-project copies taken before each edit, capped at HISTORY_MAX.
// Pure stack mechanics — enqueueing the replace batch and flushing live sessions live in queue.ts /
// live.ts, which drive this module through its step helpers. Only state.ts is imported (leaf below live).
import { S } from './state';
import type { Project } from '../../core/types';

const HISTORY_MAX = 80;
let history: Project[] = [];
let cursor = -1;

export function updateHistoryFlags() {
  S.canUndo.value = cursor >= 0;
  S.canRedo.value = cursor < history.length - 1;
}

/** Push the project as it was before an edit, dropping any redo tail. */
export function remember(previous: Project) {
  history = [...history.slice(0, cursor + 1), previous].slice(-HISTORY_MAX);
  cursor = history.length - 1;
  updateHistoryFlags();
}

/** Forget everything without flag churn — used by adopt() together with resetPipeline(). */
export function resetHistory() {
  history.length = 0;
  cursor = -1;
}

/** Forget everything and refresh the flags — syncNow does this after an agent's edit. */
export function clearHistory() {
  history = [];
  cursor = -1;
  updateHistoryFlags();
}

export function backTarget(): Project | null {
  return cursor >= 0 ? history[cursor] : null;
}

export function forwardTarget(): Project | null {
  return cursor < history.length - 1 ? history[cursor + 1] : null;
}

export function stepBack() {
  cursor--;
  updateHistoryFlags();
}

export function stepForward() {
  cursor++;
  updateHistoryFlags();
}
