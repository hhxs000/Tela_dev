// 模型下载任务卡 (round 08): current file, overall count, downloaded amount, failure reason.
// The job lives on the server (persisted) and in Tela Studio, so leaving this page or reopening
// StoryDesk keeps it visible. No global stop button: stopping belongs to Studio's interface.
import { Btn, Bar } from '../chrome/fields';
import {
  DOWNLOAD_SOURCE_LABELS,
  downloadJobStatusLabel,
  downloadProgress,
  formatElapsedSec,
  jobItemStateLabel,
} from '../../core/modelDownload';
import { formatGb1 } from '../../core/modelPlan';
import {
  downloadJob,
  downloadStudioDetail,
  downloadStudioReachable,
  probeEnv,
  refreshDownloadStatus,
} from '../state/env';
import { openDownloadDialog } from './DownloadDialog';

export function DownloadJobCard() {
  const job = downloadJob.value;
  if (!job) return null;
  const prog = downloadProgress(job);
  const running = job.status === 'running';
  const simulated = job.simulated === true;
  const currentText = running
    ? prog.currentItem
      ? prog.currentStage === 'verifying'
        ? `正在校验：${prog.currentItem.name}`
        : prog.currentStage === 'downloading'
          ? `正在下载：${prog.currentItem.name}`
          : `等待开始：${prog.currentItem.name}`
      : '等待 Studio 开始…'
    : job.progressText ?? downloadJobStatusLabel(job.status);
  const elapsed = formatElapsedSec(job.elapsedSec);
  const badgeClass = job.status === 'done' ? 'ok' : job.status === 'running' ? 'info' : 'warn';

  const manualRefresh = async () => {
    await refreshDownloadStatus();
    if (downloadJob.value && downloadJob.value.status !== 'running') await probeEnv();
  };

  return (
    <section class={`card env-download-job is-${job.status}`} data-download-job data-job-id={job.id} data-job-status={job.status} aria-label="模型下载任务">
      <div class="card-head">
        <h3>
          模型下载任务
          {simulated && <span class="badge neutral dl-sim-tag">模拟</span>}
        </h3>
        <span class={`badge ${badgeClass}`} data-download-job-status={job.status}>
          {downloadJobStatusLabel(job.status)}
        </span>
      </div>
      <div class="download-job-body">
        <p class="download-job-current" data-download-current>
          {currentText}
        </p>
        <div class="download-progress-row">
          <Bar value={prog.installedCount} max={Math.max(1, prog.totalCount)} />
          <span class="small muted num" data-download-count>
            {prog.installedCount}/{prog.totalCount} 项
          </span>
        </div>
        <div class="model-stats download-stats">
          <div class="model-stat">
            <span class="small muted">当前文件</span>
            <b data-download-current-file>{prog.currentItem ? prog.currentItem.name : running ? '准备中' : '—'}</b>
          </div>
          <div class="model-stat">
            <span class="small muted">整体进度</span>
            <b data-download-progress-count>
              已下好 {prog.installedCount} / {prog.totalCount} 项
            </b>
          </div>
          <div class="model-stat">
            <span class="small muted">已下载量</span>
            <b data-download-downloaded-gb>
              {formatGb1(prog.downloadedGb)} / {formatGb1(prog.totalGb)} GB
            </b>
          </div>
          <div class="model-stat">
            <span class="small muted">耗时</span>
            <b data-download-elapsed>{elapsed || '—'}</b>
          </div>
        </div>
        <p class="small muted download-job-meta">
          下载源：{DOWNLOAD_SOURCE_LABELS[job.source]} · 交给 Tela Studio
          {job.sourceChanged ? '（已按确认写入下载源偏好）' : '（保持原偏好）'}
          {job.finishedAt ? ' · 已结束' : ''}
        </p>

        {!downloadStudioReachable.value && (
          <div class="callout warn" role="status" data-download-unreachable>
            暂时连不上 Tela Studio{downloadStudioDetail.value ? `（${downloadStudioDetail.value}）` : ''}；下载可能还在 Studio 里继续，恢复后点「刷新进度」。
          </div>
        )}

        {job.error && (
          <div class="callout danger" role="alert" data-download-error-text>
            {job.error}
          </div>
        )}

        <ul class="download-job-list" data-download-job-list>
          {job.items.map((item) => (
            <li class={`download-job-item is-${item.state}`} key={item.id} data-download-job-item={item.id} data-item-state={item.state}>
              <div class="download-job-item-main">
                <span class="download-job-item-name">{item.name}</span>
                <span class="small muted mono">
                  {item.category}/{item.filename}
                </span>
              </div>
              <div class="download-job-item-side">
                <span class="small muted num">{formatGb1(item.sizeGb)} GB</span>
                <span class={`badge ${item.state === 'installed' ? 'ok' : item.state === 'failed' || item.state === 'cancelled' ? 'bad' : item.state === 'downloading' || item.state === 'verifying' ? 'info' : 'neutral'}`}>
                  {jobItemStateLabel(item, job.status)}
                </span>
                {item.source && <span class="small muted">{item.source}</span>}
              </div>
            </li>
          ))}
        </ul>

        <div class="download-job-actions">
          <Btn sm kind="outline" icon="refresh" data-download-refresh onClick={() => void manualRefresh()}>
            刷新进度
          </Btn>
          {!running && prog.missingCount > 0 && (
            <Btn kind="primary" icon="download" data-download-retry onClick={openDownloadDialog}>
              只重试缺失项（{prog.missingCount} 项）
            </Btn>
          )}
          {!running && prog.missingCount === 0 && (
            <span class="small muted" data-download-rescanned>
              已重新扫描模型目录：{prog.installedCount} 个文件都已就绪。
            </span>
          )}
        </div>
        <p class="small muted download-job-foot">
          下载在 Tela Studio 里进行，离开这页也会继续；回来后可在这里或顶栏的下载标记查看。本页不提供全局停止按钮，要停止请到 Studio 界面操作。
        </p>
      </div>
    </section>
  );
}
