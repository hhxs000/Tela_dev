// 环境与模型 (round 05 先只检测，给出下一步): read-only status of Tela Studio and the local machine.
// One highlighted next step, hardware facts, technical log collapsed by default, and 先写剧本 to
// leave without changing anything. In ?mock=1 the five detection states can be tried in place.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../chrome/icons';
import type { IconName } from '../chrome/icons';
import { Btn, Spinner } from '../chrome/fields';
import type { StudioEnvReport, StudioEnvState } from '../../core/studioEnv';
import {
  closeEnvView,
  envConnectBusy,
  envConnectError,
  envError,
  envFromShotNo,
  envLoading,
  envReport,
  probeEnv,
  refreshDownloadStatus,
  saveStudioSettings,
  setMockEnvState,
} from '../state/env';
import { S } from '../state/store';
import { DownloadJobCard } from './DownloadJobCard';
import { openInstallDialog } from './InstallDialog';
import { ModelPlanCard } from './ModelPlanCard';
import { openUpdateDialog } from './UpdateDialog';

const MOCK_LABEL: Record<StudioEnvState, string> = {
  connected: '环境齐全',
  'installed-not-running': '已装未启动',
  'not-found': '未安装',
  'port-conflict': '端口被占用',
  incompatible: '版本不兼容',
};

const MOCK_ORDER: StudioEnvState[] = ['connected', 'installed-not-running', 'not-found', 'port-conflict', 'incompatible'];

function clock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const gb = (n: number | null): string => (n == null ? '' : String(Math.round(n * 10) / 10));

function factValues(report: StudioEnvReport) {
  const f = report.facts;
  return {
    studio: report.state === 'installed-not-running' ? '未启动' : f.studioVersion ? `v${f.studioVersion}` : '未连接',
    engine: f.engineVersion ? `tela ${f.engineVersion}` : '未检测到',
    gpu: f.gpu ?? '未检测到',
    vram: f.vramTotalGb == null ? '未检测到' : `${gb(f.vramTotalGb)} GB${f.vramFreeGb != null ? `（可用 ${gb(f.vramFreeGb)} GB）` : ''}`,
    ram: f.ramTotalGb == null ? '未检测到' : `${gb(f.ramTotalGb)} GB`,
    driver: f.driver ?? '未检测到',
    cuda: f.cuda ?? (f.cudaOk === false ? '缺少运行库' : '未检测到'),
    ffmpeg: f.ffmpeg ?? (f.ffmpegOk === false ? '不可用' : '未检测到'),
    modelDir: f.modelDir ?? '未设置',
    disk: f.diskFreeGb == null ? '—' : `${gb(f.diskFreeGb)} GB 可用${f.diskPath ? `（${f.diskPath}）` : ''}`,
    cudaWarn: f.cudaOk === false,
    ffmpegWarn: f.ffmpegOk === false,
  };
}

function EnvFact({
  k,
  label,
  value,
  warn,
  wide,
}: {
  k: string;
  label: string;
  value: string;
  warn?: boolean;
  wide?: boolean;
}) {
  return (
    <div class={`env-fact${warn ? ' is-warn' : ''}${wide ? ' is-wide' : ''}`} data-env-fact={k}>
      <span class="env-fact-label">{label}</span>
      <span class="env-fact-value">{value}</span>
    </div>
  );
}

/** 连接现有 Studio (round 06): the saved address + install folder live in StoryDesk's own config. */
function ConnectCard() {
  const cfg = S.boot.value?.config.studio;
  const [baseUrl, setBaseUrl] = useState(cfg?.baseUrl ?? '');
  const [installDir, setInstallDir] = useState(cfg?.installDir ?? '');
  const saving = envConnectBusy.value;
  const err = envConnectError.value;

  useEffect(() => {
    setBaseUrl(cfg?.baseUrl ?? '');
    setInstallDir(cfg?.installDir ?? '');
  }, [cfg?.baseUrl, cfg?.installDir]);

  const save = async (e?: Event) => {
    e?.preventDefault();
    if (saving) return;
    await saveStudioSettings({ baseUrl, installDir });
  };

  return (
    <section class="card env-connect" data-env-connect aria-label="连接现有 Studio">
      <div class="card-head">
        <h3>连接现有 Studio</h3>
        <span class="small muted">已有安装时用：优先使用你填的目录和端口</span>
      </div>
      <form class="env-connect-body" onSubmit={(e) => void save(e)}>
        <label class="env-field">
          <span class="env-fact-label">Studio 地址</span>
          <input
            class="input mono"
            data-env-connect-url
            value={baseUrl}
            placeholder="http://127.0.0.1:17860"
            spellcheck={false}
            onInput={(e) => setBaseUrl((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label class="env-field">
          <span class="env-fact-label">安装目录（可留空，自动查找常见位置）</span>
          <input
            class="input mono"
            data-env-connect-dir
            value={installDir}
            placeholder="例如 D:\Apps\TelaStudio"
            spellcheck={false}
            onInput={(e) => setInstallDir((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        {err && (
          <div class="callout danger" role="alert" data-env-connect-error>
            {err}
          </div>
        )}
        <div class="env-connect-actions">
          <Btn kind="outline" icon="link" data-env-connect-save disabled={saving} onClick={() => void save()}>
            {saving ? '正在保存并检测…' : '保存并重新检测'}
          </Btn>
          <span class="small muted">只改 StoryDesk 自己的本机配置，不会启动或结束 Studio。</span>
        </div>
      </form>
    </section>
  );
}

/** 下载 / 更新 Tela Studio: shown whenever an install folder is known; opens the read-only update plan. */
function UpdateCard({ report }: { report: StudioEnvReport }) {
  if (!report.installDir) return null;
  const ver = report.version ?? report.facts.studioVersion;
  return (
    <section class="card env-update" data-env-update aria-label="下载或更新 Tela Studio">
      <div class="card-head">
        <h3>下载 / 更新 Tela Studio</h3>
        <span class="small muted">上游仓库 panxxpan/Tela-H3-Studio</span>
      </div>
      <div class="env-connect-body">
        <p class="small muted">
          当前安装目录：<span class="mono">{report.installDir}</span>
          {ver ? ` · 版本 v${ver}` : ''}。只替换程序文件，保留 models/、outputs/、studio_config.json 和 studio/.venv/；
          更新前请先手动关闭运行中的 Studio。
        </p>
        <div class="env-connect-actions">
          <Btn kind="outline" icon="download" data-env-update-open onClick={() => openUpdateDialog(report.installDir ?? undefined)}>
            核对更新
          </Btn>
          <span class="small muted">先看更新计划，确认前不会改动电脑；本页不会启动、结束或重启任何进程。</span>
        </div>
      </div>
    </section>
  );
}

/** Bring the model plan card below the floating top bar (the env page scrolls inside .view-env). */
function scrollToModelPlan(): void {
  const el = document.querySelector<HTMLElement>('[data-model-plan]');
  const scroller = document.querySelector<HTMLElement>('.view-env');
  if (!el) return;
  if (!scroller) {
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 78;
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

export function EnvView() {
  const loading = envLoading.value;
  const error = envError.value;
  const report = envReport.value;
  const simulated = report?.simulated === true;
  const fromShotNo = envFromShotNo.value;

  useEffect(() => {
    void probeEnv();
    void refreshDownloadStatus();
  }, []);

  const actionIcon = (reportNext: StudioEnvReport['nextStep']): IconName => {
    if (reportNext.action === 'recheck') return 'refresh';
    if (reportNext.action === 'install-plan') return 'download';
    if (reportNext.action === 'update-plan') return 'download';
    if (reportNext.action === 'model-plan') return 'layers';
    return 'script';
  };
  const runNext = (reportNext: StudioEnvReport['nextStep']) => {
    if (reportNext.action === 'recheck') void probeEnv();
    else if (reportNext.action === 'install-plan') openInstallDialog();
    else if (reportNext.action === 'update-plan') openUpdateDialog(report?.installDir ?? undefined);
    else if (reportNext.action === 'model-plan') scrollToModelPlan();
    else closeEnvView();
  };

  const facts = report ? factValues(report) : null;

  return (
    <main class="view view-env">
      <div class="page page-env">
        <div class="page-head">
          <h1 class="page-title">环境与模型</h1>
          <p class="page-desc">先检测 Tela Studio 和本机环境，再给出下一步：已有 Studio 可直接连接，版本不兼容时可下载更新主程序；没有时可先核对安装计划，只装独立主程序，不下载模型。连接后可按创作用途核对模型方案；下载前会先列出变化清单，确认后才交给 Studio。</p>
          <div class="page-actions">
            <Btn sm kind="outline" icon="refresh" data-env-recheck disabled={loading} onClick={() => void probeEnv()}>
              重新检测
            </Btn>
            <Btn sm kind="ghost" icon="chevron-left" data-env-back onClick={closeEnvView}>
              先写剧本
            </Btn>
          </div>
        </div>

        {simulated && (
          <section class="env-sim" aria-label="模拟环境状态">
            <div class="env-sim-head">
              <span class="env-sim-tag">模拟状态</span>
              <span class="small muted">仅浏览器预览：切换下面状态看页面怎么提示，不读取本机。</span>
            </div>
            <div class="env-sim-opts" role="group" aria-label="模拟状态">
              {MOCK_ORDER.map((state) => (
                <button
                  key={state}
                  type="button"
                  class={`env-sim-opt${report?.state === state ? ' is-on' : ''}`}
                  aria-pressed={report?.state === state}
                  data-env-mock={state}
                  disabled={loading}
                  onClick={() => void setMockEnvState(state)}
                >
                  {MOCK_LABEL[state]}
                </button>
              ))}
            </div>
          </section>
        )}

        {fromShotNo && (
          <p class="env-context" data-env-context>
            <Icon name="info" size={14} />
            <span>来自镜头 {fromShotNo} 的生成请求：先检查环境；这里不会启动生成。</span>
          </p>
        )}

        {error && (
          <div class="callout danger" role="alert" data-env-error>
            检测没有完成：{error}
          </div>
        )}

        {loading && !report && (
          <div class="env-loading card" data-env-loading>
            <Spinner size={16} />
            <span>正在只读检查本机环境与 Tela Studio…</span>
          </div>
        )}

        {!loading && !report && !error && (
          <div class="env-loading card">
            <span class="muted">还没有检测结果。</span>
            <Btn sm kind="outline" icon="refresh" onClick={() => void probeEnv()}>
              开始检测
            </Btn>
          </div>
        )}

        {report && facts && (
          <>
            <section class={`env-hero is-${report.state}`} data-env-state={report.state} aria-label="检测结论">
              <div class="env-hero-main">
                <span class="env-dot" aria-hidden="true" />
                <div class="env-hero-text">
                  <h2 data-env-state-label>{report.stateLabel}</h2>
                  <p data-env-summary>{report.summary}</p>
                </div>
              </div>
              <div class="env-hero-meta small muted">
                {loading && (
                  <span class="env-checking">
                    <Spinner size={12} /> 正在重新检测…
                  </span>
                )}
                <span>检查时间 {clock(report.checkedAt)}</span>
              </div>
            </section>

            <section class="env-next" data-env-next aria-label="推荐下一步">
              <div class="env-next-label">
                <Icon name="arrow-right" size={13} /> 推荐下一步
              </div>
              <div class="env-next-body">
                <div class="env-next-text">
                  <h3 data-env-next-title>{report.nextStep.title}</h3>
                  <p>{report.nextStep.detail}</p>
                </div>
                <Btn kind="primary" icon={actionIcon(report.nextStep)} data-env-next-action onClick={() => runNext(report.nextStep)}>
                  {report.nextStep.actionLabel}
                </Btn>
              </div>
            </section>

            <section class="card env-facts" aria-label="设备与依赖">
              <div class="card-head">
                <h3>设备与依赖</h3>
                <span class="small muted">Studio 未连接时，只显示本机能读到的信息</span>
              </div>
              <div class="env-fact-grid">
                <EnvFact k="studio" label="Studio 版本" value={facts.studio} />
                <EnvFact k="engine" label="引擎版本" value={facts.engine} />
                <EnvFact k="gpu" label="显卡" value={facts.gpu} />
                <EnvFact k="vram" label="显存" value={facts.vram} />
                <EnvFact k="ram" label="内存" value={facts.ram} />
                <EnvFact k="driver" label="驱动" value={facts.driver} />
                <EnvFact k="cuda" label="CUDA" value={facts.cuda} warn={facts.cudaWarn} />
                <EnvFact k="ffmpeg" label="FFmpeg" value={facts.ffmpeg} warn={facts.ffmpegWarn} />
                <EnvFact k="modelDir" label="模型目录" value={facts.modelDir} wide />
                <EnvFact k="disk" label="磁盘余量" value={facts.disk} wide />
              </div>
              <div class="env-targets">
                <div class="env-target">
                  <span class="env-fact-label">Studio 地址</span>
                  <span class="env-fact-value mono">{report.baseUrl}</span>
                </div>
                <div class="env-target">
                  <span class="env-fact-label">安装目录</span>
                  <span class="env-fact-value mono">{report.installDir ?? '未检测到'}</span>
                </div>
                <div class="env-target">
                  <span class="env-fact-label">已核对版本</span>
                  <span class="env-fact-value">{report.supported}</span>
                </div>
              </div>
            </section>

            <ModelPlanCard />

            <DownloadJobCard />

            <UpdateCard report={report} />

            <ConnectCard />

            <details class="card env-log" data-env-log>
              <summary>
                <span>技术日志</span>
                <span class="small muted">排查用，展开才看（不含密钥）</span>
              </summary>
              <pre data-env-log-text>{report.log.length ? report.log.join('\n') : '（无）'}</pre>
            </details>

            <p class="small muted env-foot">检测是只读的；安装只在「安装前核对」里单独确认后才写入目标目录；模型下载要先在「确认变化」里核对并确认，之后交给 Tela Studio 执行，可离开页面后在任务卡或顶栏下载标记看进度。本页不提供全局停止按钮，不启动、结束或重启任何 Studio 进程，也不触发生成。</p>
          </>
        )}
      </div>
    </main>
  );
}
