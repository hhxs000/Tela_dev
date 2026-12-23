// 确认变化再下载 (round 08): read-only change list in a modal, split into
// 「写入路径和偏好 / 新增文件 / 已有复用 / 将运行的依赖安装」. The download is handed to Tela Studio
// only after its own 确认 button; changing the download source refreshes the preview first.
// No global stop button: stopping stays in Studio's own interface.
import { useEffect, useState } from 'preact/hooks';
import { Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import {
  DOWNLOAD_SOURCES,
  DOWNLOAD_SOURCE_LABELS,
} from '../../core/modelDownload';
import type { DownloadSource } from '../../core/modelDownload';
import { formatGb1, formatGb2 } from '../../core/modelPlan';
import {
  confirmDownload,
  downloadConfirmBusy,
  downloadConfirmError,
  downloadPreview,
  downloadPreviewError,
  downloadPreviewLoading,
  effectiveDownloadSource,
  fetchDownloadPreview,
  probeEnv,
  resetDownloadPreview,
  setDownloadSourceChoice,
} from '../state/env';

export function openDownloadDialog(): void {
  resetDownloadPreview();
  pushModal({
    title: '确认变化再下载',
    size: 'lg',
    render: (close) => ({ body: <DownloadDialogBody onClose={close} /> }),
  });
}

function DownloadDialogBody({ onClose }: { onClose: () => void }) {
  const preview = downloadPreview.value;
  const loading = downloadPreviewLoading.value;
  const error = downloadPreviewError.value;
  const busy = downloadConfirmBusy.value;
  const confirmError = downloadConfirmError.value;
  const selected = effectiveDownloadSource();
  const [simFail, setSimFail] = useState(false);

  useEffect(() => {
    void fetchDownloadPreview();
  }, []);

  const pickSource = (s: DownloadSource) => {
    if (busy || loading || s === selected) return;
    setDownloadSourceChoice(s);
    void fetchDownloadPreview();
  };

  const confirm = async () => {
    if (!preview || preview.blockedReason || busy || loading) return;
    const ok = await confirmDownload(preview, { simulateFailure: preview.simulated === true && simFail });
    if (ok) onClose();
  };

  const closeAndRecheck = async () => {
    if (busy) return;
    await probeEnv();
    onClose();
  };

  return (
    <div class="download-dialog" data-download-dialog>
      {!preview && loading && (
        <div class="install-loading" data-download-loading>
          <Spinner size={16} />
          <span>正在向 Tela Studio 重新核对已安装文件与变化清单（只读，不会下载）…</span>
        </div>
      )}
      {!preview && !loading && error && (
        <div class="callout danger" role="alert" data-download-error>
          核对没有完成：{error}
          <Btn sm kind="outline" icon="refresh" data-download-recheck onClick={() => void fetchDownloadPreview()}>
            重新核对
          </Btn>
        </div>
      )}
      {!preview && !loading && !error && (
        <div class="install-loading">
          <span class="muted">还没有核对结果。</span>
          <Btn sm kind="outline" icon="refresh" data-download-recheck onClick={() => void fetchDownloadPreview()}>
            重新核对
          </Btn>
        </div>
      )}

      {preview && (
        <>
          <p class="install-lead" data-download-headline>
            {preview.headline}
          </p>
          {preview.simulated && (
            <div class="env-sim-head">
              <span class="env-sim-tag">模拟预览</span>
              <span class="small muted">仅浏览器预览：不会真的下载，可勾选下方「模拟一项中断」来试失败与只重试缺项。</span>
            </div>
          )}
          {preview.blockedReason && (
            <div class="callout warn install-block" role="status" data-download-blocked>
              <span>{preview.blockedReason}</span>
              <span class="small muted">先关闭这里，回到「模型方案」按提示修复后再核对。</span>
            </div>
          )}

          <div class="install-section" data-download-source>
            <h4>下载源</h4>
            <div class="model-prec-row" role="group" aria-label="下载源">
              {DOWNLOAD_SOURCES.map((s) => (
                <button
                  key={s}
                  type="button"
                  class={`model-prec-btn${selected === s ? ' is-on' : ''}`}
                  aria-pressed={selected === s}
                  data-download-source-option={s}
                  disabled={busy || loading}
                  onClick={() => pickSource(s)}
                >
                  {DOWNLOAD_SOURCE_LABELS[s]}
                </button>
              ))}
            </div>
            <p class="small muted model-prec-hint">
              Studio 当前设置：{DOWNLOAD_SOURCE_LABELS[preview.existingSource]}
              {preview.sourceChanged ? ' · 改成别的源会写入 Studio 的下载源偏好（见下方第一项）' : ' · 保持当前偏好，不改设置'}
            </p>
          </div>

          <div class="install-section" data-download-writes>
            <h4>写入路径和偏好</h4>
            <div class="download-write-list">
              {preview.writes.map((w) => (
                <div class={`download-write${w.changed ? ' is-changed' : ''}`} key={w.id} data-download-write={w.id} data-changed={w.changed ? '1' : '0'}>
                  <div class="download-row-head">
                    <span class="download-row-title">{w.label}</span>
                    <span class={`badge ${w.changed ? 'warn' : 'neutral'}`}>{w.badge}</span>
                  </div>
                  <div class="small muted download-row-detail">{w.detail}</div>
                </div>
              ))}
            </div>
          </div>

          <div class="download-columns">
            <div class="install-section" data-download-new>
              <h4>
                新增文件（{preview.newCount} 个 · {formatGb1(preview.netNewGb)} GB）
              </h4>
              {preview.newItems.length > 0 ? (
                <ul class="install-list download-file-list">
                  {preview.newItems.map((it) => (
                    <li key={it.id} data-download-new-item={it.id}>
                      <div class="download-row-head">
                        <span>{it.name}</span>
                        <span class="download-row-size">{formatGb2(it.sizeGb)} GB</span>
                      </div>
                      <div class="small muted mono">
                        {it.category}/{it.filename}
                      </div>
                      {it.shared && <span class="badge info">共享 ×{it.purposeCount} · 只下一次</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p class="small muted">没有要新增的文件（方案里的文件都已存在）。</p>
              )}
            </div>
            <div class="install-section" data-download-reused>
              <h4>已有复用（{preview.reusedCount} 个 · 不重新下载）</h4>
              {preview.reusedItems.length > 0 ? (
                <ul class="install-list download-file-list">
                  {preview.reusedItems.map((it) => (
                    <li key={it.id} data-download-reused-item={it.id}>
                      <div class="download-row-head">
                        <span>{it.name}</span>
                        <span class="download-row-size">{formatGb2(it.sizeGb)} GB</span>
                      </div>
                      <div class="small muted mono">
                        {it.category}/{it.filename}
                      </div>
                      <span class="badge ok">已安装{it.fromExtraDir ? ' · 附加目录' : ''}</span>
                      {it.shared && <span class="badge info">共享 ×{it.purposeCount} · 只计一次</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p class="small muted">没有已安装文件可复用。</p>
              )}
            </div>
          </div>

          <div class="install-section" data-download-deps>
            <h4>将运行的依赖安装（由 Studio 在下载前自检）</h4>
            <div class="download-write-list">
              {preview.dependencies.map((d) => (
                <div class="download-write" key={d.id} data-download-dep={d.id} data-dep-state={d.state}>
                  <div class="download-row-head">
                    <span class="download-row-title">{d.title}</span>
                    <span class={`badge ${d.state === 'ready' ? 'ok' : d.state === 'will-run' ? 'warn' : 'neutral'}`}>
                      {d.state === 'ready' ? '已就绪' : d.state === 'will-run' ? '将运行' : '下载前检查'}
                    </span>
                  </div>
                  <div class="small muted download-row-detail">{d.detail}</div>
                </div>
              ))}
            </div>
          </div>

          {preview.space.ok === false ? (
            <div class="callout danger model-space" role="status" data-download-space="short">
              空间不够：还差 {formatGb1(preview.space.shortfallGb)} GB（需要 {formatGb1(preview.space.neededGb)} GB
              {preview.space.path ? `，目标盘 ${preview.space.path}` : ''} 可用 {formatGb1(preview.space.freeGb ?? 0)} GB）。
            </div>
          ) : preview.space.ok === true ? (
            <p class="small muted model-note" data-download-space="ok">
              本次新增 {formatGb1(preview.netNewGb)} GB；目标盘{preview.space.path ? ` ${preview.space.path}` : ''} 可用{' '}
              {formatGb1(preview.space.freeGb ?? 0)} GB，预计够用
              {preview.newCount > 0 ? `（装完还余约 ${formatGb1((preview.space.freeGb ?? 0) - preview.space.neededGb)} GB）` : ''}。
            </p>
          ) : (
            <p class="small muted model-note" data-download-space="unknown">
              本次新增 {formatGb1(preview.netNewGb)} GB；还没读到目标盘可用空间。
            </p>
          )}

          {preview.simulated && (
            <label class="install-sim-opt">
              <input
                type="checkbox"
                data-download-sim-fail
                checked={simFail}
                disabled={busy}
                onChange={(e) => setSimFail((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>模拟一项下载中断（仅浏览器预览，用来看失败原因和只重试缺失项）</span>
            </label>
          )}

          <div class="install-foot">
            {confirmError && (
              <div class="callout danger install-foot-error" role="alert" data-download-confirm-error>
                没有开始下载：{confirmError}
              </div>
            )}
            <span class="small muted">
              确认后由 Tela Studio 下载并校验；下载期间可以离开这页继续写剧本，回来或点顶栏下载标记都能看进度。要停止请到 Studio 界面操作，本页不提供全局停止按钮。
            </span>
            <div class="install-foot-btns">
              <Btn kind="ghost" data-download-cancel disabled={busy} onClick={onClose}>
                返回
              </Btn>
              {preview.allInstalled ? (
                <Btn kind="primary" icon="check" data-download-verify disabled={busy || loading} onClick={() => void closeAndRecheck()}>
                  关闭并重新检测
                </Btn>
              ) : (
                <Btn
                  kind="primary"
                  icon={busy ? undefined : 'download'}
                  data-download-confirm
                  disabled={busy || loading || !!preview.blockedReason || preview.newCount === 0}
                  onClick={() => void confirm()}
                >
                  {busy
                    ? '正在交给 Studio…'
                    : loading
                      ? '正在重新核对…'
                      : preview.blockedReason
                        ? '当前不能下载'
                        : `确认并交给 Studio 下载（${preview.newCount} 项 · ${formatGb1(preview.netNewGb)} GB）`}
                </Btn>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
