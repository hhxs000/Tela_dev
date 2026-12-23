// Keeps the server-side "this shot" selection in step with the canvas pick. The server holds it
// only in memory for the active user session (never in project.json); get_selected_shot reads it
// for the conversation. Every panel view has its own viewId and a monotonic seq so a late reply
// can never overwrite a newer pick; while a shot stays selected we ping to keep the record alive
// (a closed panel/tab stops pinging and the server lets the pick expire).
import { effect } from '@preact/signals';
import { call } from '../lib/transport';
import { selectedShot } from './shotSelection';
import { S } from './state';

const VIEW_KEY = 'storydesk:view-id:v1';
const PING_MS = 10_000;
let viewIdValue = '';
let started = false;
let seq = 0;
let lastKey = '__init__';
let pingTimer = 0;

export function viewId(): string {
  if (viewIdValue) return viewIdValue;
  let id = '';
  try {
    id = sessionStorage.getItem(VIEW_KEY) ?? '';
  } catch {
    /* storage may be unavailable */
  }
  if (!id) {
    id = `v_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    try {
      sessionStorage.setItem(VIEW_KEY, id);
    } catch {
      /* keep the in-memory id */
    }
  }
  viewIdValue = id;
  return id;
}

function setPing(on: boolean): void {
  if (on && !pingTimer) {
    pingTimer = window.setInterval(() => {
      void call('selection.ping', { viewId: viewId() }).catch(() => undefined);
    }, PING_MS);
  } else if (!on && pingTimer) {
    window.clearInterval(pingTimer);
    pingTimer = 0;
  }
}

export function startSelectionSync(): void {
  if (started) return;
  started = true;
  effect(() => {
    const path = S.projectPath.value;
    const project = S.project.value;
    const epId = S.episodeId.value;
    const selectedId = S.selectedShotId.value;
    const info = selectedShot.value;
    // the picked shot was deleted / moved away / the episode changed: drop the stale pick
    if (selectedId && (!info || (epId && info.episodeId !== epId))) {
      queueMicrotask(() => {
        if (S.selectedShotId.value === selectedId) S.selectedShotId.value = null;
      });
      return;
    }
    const key = project && path && info ? `${path}|${info.episodeId}|${info.sceneId}|${info.shot.id}` : '';
    if (key === lastKey) return;
    lastKey = key;
    const mySeq = ++seq;
    if (project && path && info) {
      setPing(true);
      const payload = {
        viewId: viewId(),
        kind: S.transport?.mode ?? 'panel',
        seq: mySeq,
        episodeId: info.episodeId,
        sceneId: info.sceneId,
        shotId: info.shot.id,
      };
      void call('selection.set', payload)
        .then(() => setPing(true))
        .catch(() => {
          setPing(false);
          if (lastKey === key) lastKey = '__retry__';
        });
    } else {
      setPing(false);
      void call('selection.clear', { viewId: viewId(), seq: mySeq }).catch(() => undefined);
    }
  });
}
