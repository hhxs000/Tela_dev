// RPC wrappers for everything that is not a plain op batch: file uploads (chunked), customisation
// save, provider / config save, AI skills + draft application, lint, export, snapshots, and
// replaceCall — the guarded "answer replaces the whole project" helper.
import type { Asset, Custom, Project } from '../../core/types';
import { toast, toastChanges } from '../chrome/Toast';
import { call } from '../lib/transport';
import type { AiResult, ExportedFile, LintIssue, ProviderCfg, PublicConfig, SnapshotItem } from '../lib/types';
import { remember } from './history';
import { adoptServer } from './live';
import { commit, whenSaved } from './queue';
import { S, withDefaults } from './state';

function base64Of(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/** File-picker import (panel and full-page modes): chunked upload; the server records the asset and returns the project. */
export async function uploadFiles(files: File[]): Promise<Asset[]> {
  const out: Asset[] = [];
  for (const file of files) {
    const begin = await call<{ uploadId: string }>('assets.upload.begin', { name: file.name, size: file.size });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const step = 384 * 1024;
    for (let offset = 0; offset < bytes.length; offset += step) {
      await call('assets.upload.chunk', { uploadId: begin.uploadId, offset, dataBase64: base64Of(bytes.subarray(offset, Math.min(bytes.length, offset + step))) });
    }
    const done = await call<{ asset: Asset; project?: Project; path?: string }>('assets.upload.finish', { uploadId: begin.uploadId });
    out.push(done.asset);
    if (done.project) {
      adoptServer(done.project);
      S.serverRevision.value = done.project.revision;
    }
  }
  if (out.length) toast(`已导入 ${out.length} 个素材`);
  return out;
}

export async function saveCustom(custom: Custom): Promise<Custom> {
  const r = await call<{ custom: Custom }>('custom.save', { custom });
  S.custom.value = withDefaults(r.custom);
  return S.custom.value;
}

export async function saveConfig(patch: { ai?: { providers?: Record<string, Partial<ProviderCfg> | null> | ProviderCfg[]; activeProviderId?: string }; projectsRoot?: string }): Promise<PublicConfig> {
  const r = await call<{ config: PublicConfig }>('config.save', { patch });
  if (S.boot.value) S.boot.value = { ...S.boot.value, config: r.config };
  return r.config;
}

export async function runSkill(params: { skill: string; instruction?: string; episodeId?: string; sceneId?: string }): Promise<AiResult> {
  S.aiBusy.value = true;
  try {
    const r = await call<{ result: AiResult }>('ai.run', params);
    return r.result;
  } finally {
    S.aiBusy.value = false;
  }
}

export function applyDraft(ops: unknown[]): boolean {
  if (!ops.length) return false;
  const changes = commit(ops);
  if (changes) toastChanges(changes);
  return !!changes;
}

export async function runLint(episodeId?: string): Promise<LintIssue[]> {
  const r = await call<{ issues: LintIssue[] }>('lint.run', episodeId ? { episodeId } : {});
  S.lint.value = r.issues;
  return r.issues;
}

export async function runExport(formats: string[], episodeId?: string) {
  return call<{ files: ExportedFile[]; inline: Record<string, string> }>('export.run', { formats, ...(episodeId ? { episodeId } : {}) });
}

export async function listSnapshots(): Promise<SnapshotItem[]> {
  return (await call<{ snapshots: SnapshotItem[] }>('snapshot.list')).snapshots;
}

export async function createSnapshot(note?: string) {
  await call('snapshot.create', { note });
}

/**
 * A request whose answer replaces the whole project (snapshot restore, asset removal). It is sent only
 * after everything typed has been saved — an older edit landing after it would silently reappear — and
 * the answer is adopted like any other server state. The state before it becomes an undo step.
 */
export async function replaceCall<T extends { project?: Project }>(method: string, params: Record<string, unknown>): Promise<T> {
  await whenSaved();
  const res = await call<T>(method, params);
  if (res.project) {
    if (S.project.value) remember(S.project.value);
    adoptServer(res.project);
    S.serverRevision.value = res.project.revision;
    S.externalVersion.value++;
  }
  return res;
}

export async function restoreSnapshot(id: string): Promise<void> {
  await replaceCall('snapshot.restore', { id });
}
