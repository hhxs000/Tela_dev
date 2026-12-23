// 下载 / 更新 Tela Studio: read-only update preview in a modal. Shows the current install,
// upstream source/version/licence, preserved user files, program files to replace, space and
// downloads; the update happens only after its own 确认 button. 返回 closes without changing anything.
import { useEffect, useState } from 'preact/hooks';
import { Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { formatBytes } from '../../core/studioInstall';
import {
  confirmUpdate,
  envUpdateBusy,
  envUpdateError,
  envUpdateLoading,
  envUpdatePlan,
  fetchUpdatePlan,
  resetUpdatePreview,
} from '../state/env';

export function openUpdateDialog(targetDir?: string): void {
  resetUpdatePreview();
  pushModal({
    title: '下载 / 更新 Tela Studio',
    size: 'lg',
    render: (close) => ({ body: <UpdatePlanBody targetDir={targetDir} onClose={close} /> }),
  });
}

function UpdatePlanBody({ targetDir, onClose }: { targetDir?: string; onClose: () => void }) {
  const plan = envUpdatePlan.value;
  const loading = envUpdateLoading.value;
  const busy = envUpdateBusy.value;
  const error = envUpdateError.value;
  const [target, setTarget] = useState('');
  const [simFail, setSimFail] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const p = await fetchUpdatePlan(targetDir);
      if (alive && p) setTarget(p.targetPath);
    })();
    return () => {
      alive = false;
    };
  }, [targetDir]);

  const recheck = async () => {
    const next = await fetchUpdatePlan(target);
    if (next) setTarget(next.targetPath);
  };

  const normPath = (p: string) => p.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const targetDirty = !!plan && target.trim() !== '' && normPath(target) !== normPath(plan.targetPath);

  const confirm = async () => {
    if (!plan || !plan.updatable || busy || targetDirty) return;
    const res = await confirmUpdate(plan, { simulateFailure: plan.simulated === true && simFail });
    if (res) onClose();
    else setSimFail(false);
  };

  return (
    <div class="install-dialog" data-update-dialog>
      {!plan && loading && (
        <div class="install-loading" data-update-loading>
          <Spinner size={16} />
          <span>正在核对已有安装与上游版本（只读，不会改动电脑）…</span>
        </div>
      )}
      {!plan && !loading && error && (
        <div class="callout danger" role="alert" data-update-error>
          核对没有完成：{error}
        </div>
      )}
      {!plan && !loading && (
        <div class="install-loading">
          {!error && <span class="muted">还没有核对结果。</span>}
          <Btn sm kind="outline" icon="refresh" onClick={() => void recheck()}>
            重新核对
          </Btn>
        </div>
      )}

      {plan && (
        <>
          <p class="install-lead">
            从上游仓库 panxxpan/Tela-H3-Studio 下载新版 Tela Studio 主程序，替换已有安装目录里的程序文件。只更新主程序：保留模型、输出、配置和 Python 环境；点「返回」前不会改动电脑。
          </p>

          <div class="install-facts">
            <div class="install-fact" data-update-source>
              <span class="install-k">来源</span>
              <div class="install-v">
                <span>{plan.source.repo}（main 分支 · GitHub 上游发行版 {plan.source.releaseTag}）</span>
                <span class="small muted mono">{plan.source.repoBranchUrl ?? plan.source.repoUrl}</span>
              </div>
            </div>
            <div class="install-fact" data-update-version>
              <span class="install-k">版本与许可</span>
              <div class="install-v">
                <span>
                  当前 {plan.currentVersion ? `v${plan.currentVersion}` : '未知版本'} → 目标 v{plan.version} · {plan.source.licenseShort}
                </span>
                <span class="small muted">{plan.source.licenseName} · 使用前请先看上游 LICENSE</span>
                <span class="small muted mono">{plan.source.licenseUrl}</span>
              </div>
            </div>
          </div>

          <div class="install-target">
            <label class="install-k" for="update-target-input">
              要更新的 Studio 安装目录
            </label>
            <div class="install-target-row">
              <input
                id="update-target-input"
                class="input mono"
                data-update-target
                value={target}
                spellcheck={false}
                disabled={busy}
                onInput={(e) => setTarget((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === 'Enter' && !loading && !busy && void recheck()}
              />
              <Btn sm kind="outline" icon="refresh" data-update-check disabled={loading || busy} onClick={() => void recheck()}>
                {loading ? '核对中…' : '重新核对'}
              </Btn>
            </div>
            {targetDirty && (
              <div class="install-status is-invalid" data-update-target-dirty>
                目标路径已修改：先点「重新核对」，确认按钮才会启用。
              </div>
            )}
            {plan.updatable ? (
              <div class={`install-status is-${plan.targetCheck.status}`} data-update-target-status data-update-status={plan.targetCheck.status}>
                <span>{plan.targetCheck.message}</span>
              </div>
            ) : (
              plan.blockReason && (
                <div class="callout warn install-block" role="status" data-update-block data-update-target-status data-update-status={plan.targetCheck.status}>
                  <span>{plan.blockReason}</span>
                </div>
              )
            )}
          </div>

          <div class="install-columns">
            <div class="install-section" data-update-preserve>
              <h4>会保留（不改动）</h4>
              <ul class="install-list">
                {plan.preserve.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
            <div class="install-section" data-update-replace>
              <h4>会被替换</h4>
              <ul class="install-list">
                {plan.replace.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>

          <div class="install-section" data-update-space>
            <h4>预计空间</h4>
            <p>
              {plan.estimated.note}
              {plan.estimated.diskFreeGb != null
                ? ` 目标盘可用 ${plan.estimated.diskFreeGb} GB${plan.estimated.diskPath ? `（${plan.estimated.diskPath}）` : ''}。`
                : ' 目标盘可用空间未读到。'}
            </p>
          </div>

          <div class="install-columns">
            <div class="install-section" data-update-downloads>
              <h4>下载项（只下主程序）</h4>
              <ul class="install-list">
                {plan.downloads.map((d) => (
                  <li key={d.name}>
                    <span class="mono">{d.name}</span> <span class="small muted">（{formatBytes(d.bytes)}）</span>
                    <div class="small muted">{d.purpose}</div>
                  </li>
                ))}
              </ul>
              <p class="small muted">不含模型权重、Tela 引擎或 Python 运行环境；不捆绑旧画布。</p>
            </div>
            <div class="install-section" data-update-env>
              <h4>环境变量</h4>
              <ul class="install-list">
                {plan.envVars.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>

          <div class="install-section" data-update-deps>
            <h4>依赖（本步不安装）</h4>
            <ul class="install-list">
              {plan.dependencies.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          <div class="install-section" data-update-warnings>
            <h4>确认后会发生什么</h4>
            <ul class="install-list">
              {plan.warnings.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          <div class="install-section" data-update-steps>
            <h4>更新后（手动重启 + 重新检测）</h4>
            <ol class="install-list">
              {plan.steps.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </div>

          {plan.simulated && (
            <label class="install-sim-opt">
              <input
                type="checkbox"
                data-update-sim-fail
                checked={simFail}
                disabled={busy}
                onChange={(e) => setSimFail((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>模拟一次下载失败（仅浏览器预览，用来看失败回退和重试）</span>
            </label>
          )}

          <div class="install-foot">
            {error && (
              <div class="callout danger install-foot-error" role="alert" data-update-error>
                没有更新成功：{error}
              </div>
            )}
            <span class="small muted">只替换更新包里的程序文件；不会启动、结束或重启任何 Studio 进程。</span>
            <div class="install-foot-btns">
              <Btn kind="ghost" data-update-cancel disabled={busy} onClick={onClose}>
                返回
              </Btn>
              <Btn kind="primary" icon={busy ? undefined : 'download'} data-update-confirm disabled={busy || loading || !plan.updatable || targetDirty} onClick={() => void confirm()}>
                {busy ? '正在校验并更新…' : plan.simulated ? '模拟下载并更新' : '确认下载并更新'}
              </Btn>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
