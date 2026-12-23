// 安装前核对 (round 06): read-only install preview in a modal. Shows upstream source, version,
// licence, target path, estimated space, dependencies, env vars and download items; the install
// happens only after its own 确认 button. 返回 closes without changing anything.
import { useEffect, useState } from 'preact/hooks';
import { Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { formatBytes } from '../../core/studioInstall';
import {
  confirmInstall,
  envConnectError,
  envInstallBusy,
  envInstallError,
  envInstallLoading,
  envInstallPlan,
  fetchInstallPlan,
  resetInstallPreview,
  saveStudioSettings,
} from '../state/env';
import { S } from '../state/store';

export function openInstallDialog(): void {
  resetInstallPreview();
  pushModal({
    title: '安装前核对',
    size: 'lg',
    render: (close) => ({ body: <InstallPlanBody onClose={close} /> }),
  });
}

function InstallPlanBody({ onClose }: { onClose: () => void }) {
  const plan = envInstallPlan.value;
  const loading = envInstallLoading.value;
  const busy = envInstallBusy.value;
  const error = envInstallError.value;
  const connectError = envConnectError.value;
  const [target, setTarget] = useState('');
  const [simFail, setSimFail] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const p = await fetchInstallPlan();
      if (alive && p) setTarget(p.targetPath);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const recheck = async () => {
    const next = await fetchInstallPlan(target);
    if (next) setTarget(next.targetPath);
  };

  const normPath = (p: string) => p.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  /** the input was edited after the last check: the old plan must not be confirmed against the new path */
  const targetDirty = !!plan && target.trim() !== '' && normPath(target) !== normPath(plan.targetPath);

  const confirm = async () => {
    if (!plan || !plan.installable || busy || targetDirty) return;
    const res = await confirmInstall(plan, { simulateFailure: plan.simulated === true && simFail });
    if (res) onClose();
    else setSimFail(false);
  };

  const connectExisting = async () => {
    if (!plan) return;
    const base = S.boot.value?.config.studio.baseUrl || plan.startUrl;
    const ok = await saveStudioSettings({ baseUrl: base, installDir: plan.targetCheck.path });
    if (ok) onClose();
  };

  return (
    <div class="install-dialog" data-install-dialog>
      {!plan && loading && (
        <div class="install-loading" data-install-loading>
          <Spinner size={16} />
          <span>正在核对目标目录与上游信息（只读，不会改动电脑）…</span>
        </div>
      )}
      {!plan && !loading && error && (
        <div class="callout danger" role="alert" data-install-error>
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
            从上游发行版安装一份独立的 Tela Studio 主程序。这一步只装主程序：不下载模型、不装引擎、不改系统环境变量；点「返回」前不会改动电脑。
          </p>

          <div class="install-facts">
            <div class="install-fact" data-install-source>
              <span class="install-k">来源</span>
              <div class="install-v">
                <span>{plan.source.repo}（GitHub 上游发行版 {plan.source.releaseTag}）</span>
                <span class="small muted mono">{plan.source.repoUrl}</span>
              </div>
            </div>
            <div class="install-fact" data-install-version>
              <span class="install-k">版本与许可</span>
              <div class="install-v">
                <span>
                  v{plan.version} · {plan.source.licenseShort}
                </span>
                <span class="small muted">{plan.source.licenseName} · 使用前请先看上游 LICENSE</span>
                <span class="small muted mono">{plan.source.licenseUrl}</span>
              </div>
            </div>
          </div>

          <div class="install-target">
            <label class="install-k" for="install-target-input">
              目标路径（只装在这里）
            </label>
            <div class="install-target-row">
              <input
                id="install-target-input"
                class="input mono"
                data-install-target
                value={target}
                spellcheck={false}
                disabled={busy}
                onInput={(e) => setTarget((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === 'Enter' && !loading && !busy && void recheck()}
              />
              <Btn sm kind="outline" icon="refresh" data-install-check disabled={loading || busy} onClick={() => void recheck()}>
                {loading ? '核对中…' : '重新核对'}
              </Btn>
            </div>
            {targetDirty && (
              <div class="install-status is-invalid" data-install-target-dirty>
                目标路径已修改：先点「重新核对」，确认按钮才会启用。
              </div>
            )}
            {plan.installable ? (
              <div class={`install-status is-${plan.targetCheck.status}`} data-install-target-status data-install-status={plan.targetCheck.status}>
                <span>{plan.targetCheck.message}</span>
              </div>
            ) : (
              plan.blockReason && (
                <div class="callout warn install-block" role="status" data-install-block data-install-target-status data-install-status={plan.targetCheck.status}>
                  <span>{plan.blockReason}</span>
                  {plan.targetCheck.status === 'existing-studio' && (
                    <Btn sm kind="outline" icon="link" data-install-connect-existing disabled={busy} onClick={() => void connectExisting()}>
                      连接这个目录并检测
                    </Btn>
                  )}
                  {connectError && (
                    <span class="install-connect-err" data-install-connect-error>
                      {connectError}
                    </span>
                  )}
                </div>
              )
            )}
          </div>

          <div class="install-section" data-install-space>
            <h4>预计空间</h4>
            <p>
              {plan.estimated.note}
              {plan.estimated.diskFreeGb != null
                ? ` 目标盘可用 ${plan.estimated.diskFreeGb} GB${plan.estimated.diskPath ? `（${plan.estimated.diskPath}）` : ''}。`
                : ' 目标盘可用空间未读到。'}
            </p>
          </div>

          <div class="install-columns">
            <div class="install-section" data-install-downloads>
              <h4>下载项（只下主程序）</h4>
              <ul class="install-list">
                {plan.downloads.map((d) => (
                  <li key={d.name}>
                    <span class="mono">{d.name}</span> <span class="small muted">（{formatBytes(d.bytes)}）</span>
                    <div class="small muted">{d.purpose}</div>
                  </li>
                ))}
              </ul>
              <p class="small muted">不含模型权重、Tela 引擎、Python 运行环境，也不捆绑旧画布。</p>
            </div>
            <div class="install-section" data-install-env>
              <h4>环境变量</h4>
              <ul class="install-list">
                {plan.envVars.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>

          <div class="install-section" data-install-deps>
            <h4>依赖（本步不安装，装好后按页面提示单独确认）</h4>
            <ul class="install-list">
              {plan.dependencies.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          <div class="install-section" data-install-warnings>
            <h4>确认后会发生什么</h4>
            <ul class="install-list">
              {plan.warnings.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          <div class="install-section" data-install-steps>
            <h4>安装后（手动启动 + 重新检测）</h4>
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
                data-install-sim-fail
                checked={simFail}
                disabled={busy}
                onChange={(e) => setSimFail((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>模拟一次下载失败（仅浏览器预览，用来看失败回退和重试）</span>
            </label>
          )}

          <div class="install-foot">
            {error && (
              <div class="callout danger install-foot-error" role="alert" data-install-error>
                没有装成：{error}
              </div>
            )}
            <span class="small muted">只写入上面的目标目录；不会启动、结束或重启任何 Studio 进程。</span>
            <div class="install-foot-btns">
              <Btn kind="ghost" data-install-cancel disabled={busy} onClick={onClose}>
                返回
              </Btn>
              <Btn kind="primary" icon={busy ? undefined : 'check'} data-install-confirm disabled={busy || loading || !plan.installable || targetDirty} onClick={() => void confirm()}>
                {busy ? '正在校验并安装…' : plan.simulated ? '模拟安装并检查' : '确认安装并检查'}
              </Btn>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
