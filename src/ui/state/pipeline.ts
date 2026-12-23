// The low-level write pipeline: the commit queue, the seq guard (a batch only adopts the server's
// answer if no newer local edit happened since it was produced) and the flush loop with its retry
// / reload error handling. live.ts feeds it through enqueue(); because flush must replay unflushed
// typing sessions (which live in live.ts) the adopt step is injected via setServerAdopt — the store
// facade wires it once at import time, keeping these modules free of cycles.
import { errorMessage, toast } from '../chrome/Toast';
import type { Project } from '../../core/types';
import { call, RpcError } from '../lib/transport';
import type { Loaded } from '../lib/types';
import { S } from './state';

export interface Batch {
  ops: unknown[];
  replace?: Project;
  /** value of `seq` right after this batch was produced locally */
  seq: number;
}

let seq = 0;
let queue: Batch[] = [];
let flushing = false;

/**
 * Called with the server's project after a batch whose seq is still current. Defaults to plain
 * adoption; the facade registers live.ts's adoptServer so unflushed keystrokes are replayed on top.
 */
let adoptServer: (project: Project) => void = (project) => {
  S.project.value = project;
};
export function setServerAdopt(fn: (project: Project) => void) {
  adoptServer = fn;
}

export function bumpSeq(): number {
  return ++seq;
}

export function seqValue(): number {
  return seq;
}

/** a flush is running or batches are waiting — syncNow / whenSaved must not race it */
export const isBusy = () => flushing || queue.length > 0;

export function resetPipeline() {
  queue.length = 0;
  seq++;
}

export function enqueue(batch: Batch) {
  queue.push(batch);
  S.saveState.value = 'saving';
  void flush();
}

const isNetworkError = (e: unknown) => e instanceof RpcError && (e.code === 'network' || e.code === 'bad-response') || e instanceof TypeError;

export async function reloadFromServer() {
  if (!S.projectPath.value) return;
  const res = await call<Loaded>('projects.open', { path: S.projectPath.value });
  adoptServer(res.project);
  S.serverRevision.value = res.project.revision;
  S.externalVersion.value++;
}

async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    while (queue.length) {
      const batch = queue[0];
      try {
        const res = batch.replace
          ? await call<Loaded>('project.replace', { project: batch.replace, expectedRevision: S.serverRevision.value })
          : await call<Loaded & { changes?: string[] }>('project.commit', { ops: batch.ops });
        queue.shift();
        S.serverRevision.value = res.project.revision;
        if (batch.seq === seq) adoptServer(res.project);
      } catch (e) {
        if (isNetworkError(e)) {
          S.saveState.value = 'error';
          setTimeout(() => void flush(), 3000);
          return;
        }
        queue.splice(0);
        await reloadFromServer().catch(() => undefined);
        toast(`这一步没有保存成功，已重新载入最新内容：${errorMessage(e)}`, 'err');
      }
    }
  } finally {
    flushing = false;
  }
  S.saveState.value = queue.length ? 'saving' : 'saved';
  if (!queue.length) S.lastSavedAt.value = Date.now();
}
