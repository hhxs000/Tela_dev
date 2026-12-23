// Environment check page state (round 05) + round 06 connection settings and guided install:
// the last probe report, returning to the same shot, the browser-preview state switcher, the
// read-only install plan preview and the single confirmed install call.
import { computed, signal } from '@preact/signals';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import type { StudioInstallPlan, StudioInstallResult, StudioUpdatePlan, StudioUpdateResult } from '../../core/studioInstall';
import type { StudioEnvReport, StudioEnvState } from '../../core/studioEnv';
import { applyModelFixToOverrides, buildModelPlan } from '../../core/modelPlan';
import type { ModelFix, ModelOverrides, ModelPlan, ModelPrecisionChoice, ModelPurposeId } from '../../core/modelPlan';
import { normalizeDownloadSource } from '../../core/modelDownload';
import type { DownloadJob, DownloadPreview, DownloadSource } from '../../core/modelDownload';
import { S } from './state';
import type { ViewId } from './state';

export const envReport = signal<StudioEnvReport | null>(null);
export const envLoading = signal(false);
export const envError = signal<string | null>(null);
export const envReturnView = signal<ViewId>('canvas');
/** set when the page was opened by clicking 生成 on a shot: its display number (e.g. 1-2) */
export const envFromShotNo = signal<string | null>(null);

/** install preview (modal) state */
export const envInstallPlan = signal<StudioInstallPlan | null>(null);
export const envInstallLoading = signal(false);
export const envInstallBusy = signal(false);
export const envInstallError = signal<string | null>(null);

/** 连接现有 Studio form state */
export const envConnectBusy = signal(false);
export const envConnectError = signal<string | null>(null);

/** 下载 / 更新 Tela Studio (update preview modal) state */
export const envUpdatePlan = signal<StudioUpdatePlan | null>(null);
export const envUpdateLoading = signal(false);
export const envUpdateBusy = signal(false);
export const envUpdateError = signal<string | null>(null);

/** 模型方案 (round 07): purposes / precision / GPU estimate / manual catalog overrides; all local, no writes */
export type ModelMockPreset = 'fresh' | 'core-vaes' | 'video';
export const modelMockPreset = signal<ModelMockPreset>('fresh');
export const modelPurposes = signal<ModelPurposeId[]>(['video']);
export const modelPrecision = signal<ModelPrecisionChoice>('auto');
export const modelGpuIndex = signal<number | null>(null);
export const modelOverrides = signal<ModelOverrides>({ include: [], exclude: [] });
export const modelPlan = computed<ModelPlan | null>(() => {
  const snap = envReport.value?.models;
  if (!snap) return null;
  return buildModelPlan({
    snapshot: snap,
    purposes: modelPurposes.value,
    precision: modelPrecision.value,
    gpuIndex: modelGpuIndex.value,
    overrides: modelOverrides.value,
  });
});

export function resetModelPlanSelection(): void {
  modelMockPreset.value = 'fresh';
  modelPurposes.value = ['video'];
  modelPrecision.value = 'auto';
  modelGpuIndex.value = null;
  modelOverrides.value = { include: [], exclude: [] };
  downloadSourceChoice.value = null;
  downloadPreview.value = null;
  downloadPreviewError.value = null;
  downloadConfirmError.value = null;
}

/** 确认变化再下载 (round 08): source choice, change preview, confirm and the persisted job */
export const downloadSourceChoice = signal<DownloadSource | null>(null);
export const downloadPreview = signal<DownloadPreview | null>(null);
export const downloadPreviewLoading = signal(false);
export const downloadPreviewError = signal<string | null>(null);
export const downloadConfirmBusy = signal(false);
export const downloadConfirmError = signal<string | null>(null);
export const downloadJob = signal<DownloadJob | null>(null);
export const downloadStudioReachable = signal(true);
export const downloadStudioDetail = signal<string | null>(null);

/** null source choice = follow Studio's current preference (snapshot.downloadSource). */
export function effectiveDownloadSource(): DownloadSource {
  return downloadSourceChoice.value ?? normalizeDownloadSource(envReport.value?.models?.downloadSource);
}

export function setDownloadSourceChoice(source: DownloadSource): void {
  downloadSourceChoice.value = source;
}

export function resetDownloadPreview(): void {
  downloadPreview.value = null;
  downloadPreviewLoading.value = false;
  downloadPreviewError.value = null;
  downloadConfirmBusy.value = false;
  downloadConfirmError.value = null;
}

export function downloadRequestParams(): Record<string, unknown> {
  return {
    purposes: modelPurposes.value,
    precision: modelPrecision.value,
    gpuIndex: modelGpuIndex.value,
    overrides: modelOverrides.value,
    source: effectiveDownloadSource(),
  };
}

/** Read-only change list: writes / new files / reused files / dependency installs. Never downloads. */
export async function fetchDownloadPreview(): Promise<DownloadPreview | null> {
  downloadPreviewLoading.value = true;
  downloadPreviewError.value = null;
  try {
    const res = await call<{ preview: DownloadPreview }>('env.download.preview', downloadRequestParams());
    downloadPreview.value = res.preview;
    return res.preview;
  } catch (e) {
    downloadPreview.value = null;
    downloadPreviewError.value = errorMessage(e);
    return null;
  } finally {
    downloadPreviewLoading.value = false;
  }
}

/** The one confirmed download call: sends confirm + planId; Studio runs the download from here. */
export async function confirmDownload(preview: DownloadPreview, opts: { simulateFailure?: boolean } = {}): Promise<boolean> {
  if (downloadConfirmBusy.value) return false;
  downloadConfirmBusy.value = true;
  downloadConfirmError.value = null;
  try {
    const params: Record<string, unknown> = { ...downloadRequestParams(), planId: preview.planId, confirm: true };
    if (opts.simulateFailure) params.simulateFailure = true;
    const res = await call<{ started: boolean; allInstalled: boolean; job: DownloadJob | null }>('env.download.start', params);
    if (res.job) downloadJob.value = res.job;
    downloadStudioReachable.value = true;
    downloadStudioDetail.value = null;
    downloadSourceChoice.value = null;
    if (res.started) {
      toast('已交给 Tela Studio 下载；离开这页也会继续');
      setTimeout(() => {
        const el = document.querySelector<HTMLElement>('[data-download-job]');
        const scroller = document.querySelector<HTMLElement>('.view-env');
        if (!el || !scroller) return;
        const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 78;
        scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }, 120);
    } else if (res.allInstalled) {
      toast('模型文件已全部安装，不需要重复下载');
      await probeEnv();
    }
    return true;
  } catch (e) {
    downloadConfirmError.value = errorMessage(e);
    return false;
  } finally {
    downloadConfirmBusy.value = false;
  }
}

let downloadingStatus = false;

/** Poll the persisted job from the server; on running → finished, rescan the model catalog once. */
export async function refreshDownloadStatus(): Promise<void> {
  if (downloadingStatus) return;
  downloadingStatus = true;
  try {
    const res = await call<{ job: DownloadJob | null; studio: { reachable: boolean; detail?: string } }>('env.download.status');
    const prev = downloadJob.value;
    downloadJob.value = res.job;
    downloadStudioReachable.value = res.studio?.reachable !== false;
    downloadStudioDetail.value = res.studio?.detail ?? null;
    if (res.job && prev && prev.id === res.job.id && prev.status === 'running' && res.job.status !== 'running') {
      await probeEnv();
    }
  } catch {
    /* transient failure: keep the last known job; the next poll will refresh it */
  } finally {
    downloadingStatus = false;
  }
}

/** All wanted files installed: re-verify with a fresh probe and go back to where the user came from. */
export async function verifyAndReturn(): Promise<void> {
  const report = await probeEnv();
  const snap = report?.models;
  const planNow = snap
    ? buildModelPlan({
        snapshot: snap,
        purposes: modelPurposes.value,
        precision: modelPrecision.value,
        gpuIndex: modelGpuIndex.value,
        overrides: modelOverrides.value,
      })
    : null;
  if (planNow && planNow.items.length > 0 && planNow.missingCount === 0) {
    toast('重新验证通过：模型文件已齐全');
    const back = envReturnView.value === 'env' ? 'canvas' : envReturnView.value;
    envFromShotNo.value = null;
    S.view.value = back;
  } else {
    toast(planNow ? `重新验证后还缺 ${planNow.missingCount} 项，请看方案` : '重新检测没有读到模型目录');
  }
}

export function toggleModelPurpose(id: ModelPurposeId): void {
  const cur = modelPurposes.value;
  modelPurposes.value = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
}

export function setModelPrecision(p: ModelPrecisionChoice): void {
  modelPrecision.value = p;
}

export function setModelGpuIndex(i: number | null): void {
  modelGpuIndex.value = i;
}

export function toggleModelCatalogItem(id: string): void {
  const plan = modelPlan.value;
  if (!plan) return;
  const overrides = modelOverrides.value;
  const include = new Set(overrides.include);
  const exclude = new Set(overrides.exclude);
  const isRequired = plan.requiredIds.includes(id);
  const isWanted = plan.wantedIds.includes(id);
  if (isWanted) {
    if (isRequired) {
      exclude.add(id);
      include.delete(id);
    } else {
      include.delete(id);
    }
  } else if (isRequired) {
    exclude.delete(id);
  } else {
    include.add(id);
    exclude.delete(id);
  }
  modelOverrides.value = { include: [...include], exclude: [...exclude] };
}

export function applyModelConflictFix(fix: ModelFix): void {
  if (fix.setPrecision) modelPrecision.value = fix.setPrecision;
  modelOverrides.value = applyModelFixToOverrides(modelOverrides.value, fix);
}

export function resetModelOverrides(): void {
  modelOverrides.value = { include: [], exclude: [] };
}

/** Browser preview only: swap the simulated installed-files preset and re-render the same snapshot shape. */
export async function setMockModelPreset(preset: ModelMockPreset): Promise<void> {
  try {
    const res = await call<{ report: StudioEnvReport }>('env.setMockModelPreset', { preset });
    envReport.value = res.report;
    modelMockPreset.value = preset;
    await refreshDownloadStatus();
  } catch (e) {
    toast(errorMessage(e));
  }
}

let probing = false;

export function openEnvView(opts: { fromShotNo?: string } = {}): void {
  const current = S.view.value;
  if (current !== 'env') envReturnView.value = current;
  envFromShotNo.value = opts.fromShotNo ?? null;
  S.view.value = 'env';
}

export function closeEnvView(): void {
  const back = envReturnView.value === 'env' ? 'canvas' : envReturnView.value;
  envFromShotNo.value = null;
  S.view.value = back;
}

export async function probeEnv(): Promise<StudioEnvReport | null> {
  if (probing) return envReport.value;
  probing = true;
  envLoading.value = true;
  envError.value = null;
  try {
    const res = await call<{ report: StudioEnvReport }>('env.probe');
    envReport.value = res.report;
    return res.report;
  } catch (e) {
    envError.value = errorMessage(e);
    return null;
  } finally {
    probing = false;
    envLoading.value = false;
  }
}

/** Browser preview only: swap the simulated environment state and re-render the same report shape. */
export async function setMockEnvState(state: StudioEnvState): Promise<void> {
  envLoading.value = true;
  envError.value = null;
  try {
    const res = await call<{ report: StudioEnvReport }>('env.setMockState', { state });
    envReport.value = res.report;
    resetModelPlanSelection();
    downloadJob.value = null;
    downloadStudioReachable.value = true;
    downloadStudioDetail.value = null;
  } catch (e) {
    envError.value = errorMessage(e);
  } finally {
    envLoading.value = false;
  }
}

export function resetInstallPreview(): void {
  envInstallPlan.value = null;
  envInstallLoading.value = false;
  envInstallBusy.value = false;
  envInstallError.value = null;
}

/** Read-only install plan (no files written, nothing downloaded). */
export async function fetchInstallPlan(targetDir?: string): Promise<StudioInstallPlan | null> {
  envInstallLoading.value = true;
  envInstallError.value = null;
  try {
    const params: Record<string, unknown> = {};
    if (targetDir && targetDir.trim()) params.targetDir = targetDir.trim();
    const res = await call<{ plan: StudioInstallPlan }>('env.install.plan', params);
    envInstallPlan.value = res.plan;
    return res.plan;
  } catch (e) {
    envInstallError.value = errorMessage(e);
    return null;
  } finally {
    envInstallLoading.value = false;
  }
}

/**
 * The one confirmed install call: sends confirm:true with the plan id, then re-probes.
 * On failure the server has already rolled back; the plan stays on screen so the user can retry.
 */
export async function confirmInstall(plan: StudioInstallPlan, opts: { simulateFailure?: boolean } = {}): Promise<StudioInstallResult | null> {
  if (envInstallBusy.value) return null;
  envInstallBusy.value = true;
  envInstallError.value = null;
  try {
    const params: Record<string, unknown> = { targetDir: plan.targetPath, planId: plan.planId, confirm: true };
    if (opts.simulateFailure) params.simulateFailure = true;
    const res = await call<StudioInstallResult>('env.install', params);
    if (res.studio && S.boot.value) {
      S.boot.value = { ...S.boot.value, config: { ...S.boot.value.config, studio: res.studio } };
    }
    toast('Tela Studio 主程序已装好；按页面指引启动后重新检测');
    await probeEnv();
    return res;
  } catch (e) {
    envInstallError.value = errorMessage(e);
    return null;
  } finally {
    envInstallBusy.value = false;
  }
}

export function resetUpdatePreview(): void {
  envUpdatePlan.value = null;
  envUpdateLoading.value = false;
  envUpdateBusy.value = false;
  envUpdateError.value = null;
}

/** Read-only update plan (no files written, nothing downloaded). */
export async function fetchUpdatePlan(targetDir?: string): Promise<StudioUpdatePlan | null> {
  envUpdateLoading.value = true;
  envUpdateError.value = null;
  try {
    const params: Record<string, unknown> = {};
    if (targetDir && targetDir.trim()) params.targetDir = targetDir.trim();
    const res = await call<{ plan: StudioUpdatePlan }>('env.update.plan', params);
    envUpdatePlan.value = res.plan;
    return res.plan;
  } catch (e) {
    envUpdateError.value = errorMessage(e);
    return null;
  } finally {
    envUpdateLoading.value = false;
  }
}

/**
 * The one confirmed update call: sends confirm:true with the plan id, then re-probes.
 * On failure the server has already restored the old files; the plan stays on screen for a retry.
 */
export async function confirmUpdate(plan: StudioUpdatePlan, opts: { simulateFailure?: boolean } = {}): Promise<StudioUpdateResult | null> {
  if (envUpdateBusy.value) return null;
  envUpdateBusy.value = true;
  envUpdateError.value = null;
  try {
    const params: Record<string, unknown> = { targetDir: plan.targetPath, planId: plan.planId, confirm: true };
    if (opts.simulateFailure) params.simulateFailure = true;
    const res = await call<StudioUpdateResult>('env.update', params);
    if (res.studio && S.boot.value) {
      S.boot.value = { ...S.boot.value, config: { ...S.boot.value.config, studio: res.studio } };
    }
    toast(`Tela Studio 主程序已更新到 v${res.version}；请手动启动 Studio 后点「重新检测」`);
    await probeEnv();
    return res;
  } catch (e) {
    envUpdateError.value = errorMessage(e);
    return null;
  } finally {
    envUpdateBusy.value = false;
  }
}

/** 连接现有 Studio: validate on the server, persist only StoryDesk's own studio settings, then re-probe. */
export async function saveStudioSettings(input: { baseUrl: string; installDir: string }): Promise<boolean> {
  if (envConnectBusy.value) return false;
  envConnectBusy.value = true;
  envConnectError.value = null;
  try {
    const res = await call<{ studio: { baseUrl: string; installDir: string; modelDir: string } }>('env.studio.save', input);
    if (S.boot.value) {
      S.boot.value = { ...S.boot.value, config: { ...S.boot.value.config, studio: res.studio } };
    }
    toast('连接设置已保存');
    await probeEnv();
    return true;
  } catch (e) {
    envConnectError.value = errorMessage(e);
    return false;
  } finally {
    envConnectBusy.value = false;
  }
}
