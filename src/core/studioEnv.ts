// Shared shapes and copy for the environment check (round 05 先只检测，给出下一步).
// The server probes the local machine + Tela Studio; the mock transport returns simulated
// reports with the exact same shape so the UI and tests exercise one contract.
import type { StudioModelSnapshot } from './modelPlan';

export type StudioEnvState = 'connected' | 'installed-not-running' | 'not-found' | 'port-conflict' | 'incompatible';

/** Studio versions whose API this build was checked against (see docs/ROUND-05-ENV.md). */
export const STUDIO_SUPPORTED = '0.5.x';

export interface StudioEnvFacts {
  studioVersion: string | null;
  engineVersion: string | null;
  gpu: string | null;
  vramTotalGb: number | null;
  vramFreeGb: number | null;
  ramTotalGb: number | null;
  driver: string | null;
  cuda: string | null;
  cudaOk: boolean | null;
  ffmpeg: string | null;
  ffmpegOk: boolean | null;
  modelDir: string | null;
  diskFreeGb: number | null;
  diskPath: string | null;
}

export interface StudioEnvNextStep {
  title: string;
  detail: string;
  actionLabel: string;
  action: 'recheck' | 'write-script' | 'install-plan' | 'update-plan' | 'model-plan';
}

export interface StudioEnvReport {
  state: StudioEnvState;
  stateLabel: string;
  summary: string;
  checkedAt: string;
  baseUrl: string;
  installDir: string | null;
  version: string | null;
  compatible: boolean | null;
  /** true only when Studio is connected, compatible, and every required environment field is present */
  ready: boolean;
  supported: string;
  facts: StudioEnvFacts;
  nextStep: StudioEnvNextStep;
  log: string[];
  /** sanitized catalog/hardware/dir snapshot for the model plan; only for a connected, compatible Studio */
  models: StudioModelSnapshot | null;
  /** true for the browser preview's simulated states (?mock=1) */
  simulated?: boolean;
}

export function emptyEnvFacts(): StudioEnvFacts {
  return {
    studioVersion: null,
    engineVersion: null,
    gpu: null,
    vramTotalGb: null,
    vramFreeGb: null,
    ramTotalGb: null,
    driver: null,
    cuda: null,
    cudaOk: null,
    ffmpeg: null,
    ffmpegOk: null,
    modelDir: null,
    diskFreeGb: null,
    diskPath: null,
  };
}

/** Studio 0.5.x is the range whose status / preview / generate contract was checked. */
export function isCompatibleStudioVersion(version: string | null | undefined): boolean {
  const m = /^\s*v?(\d+)\.(\d+)(?:\.(\d+))?([\w.+-]*)\s*$/.exec(version ?? '');
  if (!m) return false;
  // only the exact 0.5 line is verified; any other version shows diagnostics instead of guessing
  return m[1] === '0' && m[2] === '5' && !m[4];
}

export function portOfUrl(baseUrl: string): number | null {
  try {
    const u = new URL(baseUrl);
    if (u.port) return Number(u.port);
    return u.protocol === 'https:' ? 443 : u.protocol === 'http:' ? 80 : null;
  } catch {
    return null;
  }
}

export interface StudioEnvReportInput {
  state: StudioEnvState;
  baseUrl: string;
  installDir?: string | null;
  version?: string | null;
  compatible?: boolean | null;
  facts?: Partial<StudioEnvFacts>;
  models?: StudioModelSnapshot | null;
  log?: string[];
  checkedAt?: string | Date;
  simulated?: boolean;
}

/** Fill in the labels, one-line conclusion and the single highlighted next step for a state. */
export function buildStudioEnvReport(input: StudioEnvReportInput): StudioEnvReport {
  const facts: StudioEnvFacts = { ...emptyEnvFacts(), ...(input.facts ?? {}) };
  const version = input.version ?? facts.studioVersion ?? null;
  const checkedAt = input.checkedAt instanceof Date ? input.checkedAt.toISOString() : (input.checkedAt ?? new Date().toISOString());
  const baseUrl = input.baseUrl;
  const port = portOfUrl(baseUrl);
  let stateLabel = '';
  let summary = '';
  let nextStep: StudioEnvNextStep;
  let compatible = input.compatible ?? null;
  let ready = false;
  switch (input.state) {
    case 'connected': {
      compatible = input.compatible ?? true;
      stateLabel = 'Studio 已连接';
      const issues: { text: string; fix: boolean }[] = [];
      if (!facts.engineVersion) issues.push({ text: '没检测到 tela 引擎', fix: true });
      if (!facts.gpu) issues.push({ text: '没检测到 NVIDIA 显卡', fix: true });
      if (facts.ffmpegOk === false || !facts.ffmpeg) issues.push({ text: 'FFmpeg 不可用', fix: true });
      if (!facts.modelDir) issues.push({ text: '还没设置模型目录', fix: false });
      ready = compatible === true && issues.length === 0;
      if (issues.length) {
        summary = `Studio${version ? ` v${version}` : ''} 已连接，但${issues.map((i) => i.text).join('、')}。`;
        const first = issues[0];
        nextStep = first.fix
          ? {
              title: `先处理：${first.text}`,
              detail: '处理完后点「重新检测」。本页只做检测，不会启动、结束或改动任何程序。',
              actionLabel: '重新检测',
              action: 'recheck',
            }
          : {
              title: `下一步：${first.text}`,
              detail: '可在下方「模型方案」先核对要装哪些文件；更换目录和下载会在下一步单独说明并确认，现在不会改动任何文件。',
              actionLabel: '查看模型方案',
              action: 'model-plan',
            };
      } else {
        summary = `Studio${version ? ` v${version}` : ''} 与 tela 引擎都可用，环境齐全。`;
        nextStep = {
          title: '查看模型方案：按用途核对还缺哪些文件（先不下载）',
          detail: '默认先看「按首帧生成视频」，可多选生图、多参考、放大等；共享的文件只算一次。这一步只估算，不下载、不改设置、不占用显卡。',
          actionLabel: '查看模型方案',
          action: 'model-plan',
        };
      }
      break;
    }
    case 'installed-not-running': {
      stateLabel = '已安装，未启动';
      if (version && !isCompatibleStudioVersion(version)) {
        summary = `检测到已安装的 Tela Studio v${version}，但没有运行；当前已核对的版本是 ${STUDIO_SUPPORTED}，可以下载更新主程序（保留模型、配置和 Python 环境）。`;
        nextStep = {
          title: `下载并更新 Tela Studio（当前 v${version} → 已核对 ${STUDIO_SUPPORTED}）`,
          detail: '从上游仓库 panxxpan/Tela-H3-Studio 下载新版主程序，替换安装目录里的程序文件；保留 models/、outputs/、studio_config.json 和 studio/.venv/。先看更新计划，确认前不会改动电脑；本页不会启动、结束或重启任何进程。',
          actionLabel: '查看更新计划',
          action: 'update-plan',
        };
      } else {
        summary = input.installDir
          ? `检测到 Tela Studio 安装目录，但没有运行中的服务。启动 Studio 后点「重新检测」即可，不需要重新安装。`
          : '检测到已安装的 Tela Studio，但没有运行中的服务。启动 Studio 后点「重新检测」即可，不需要重新安装。';
        nextStep = {
          title: '启动 Tela Studio，然后重新检测',
          detail: '已检测到安装，不会引导重装；本页也不会启动或结束任何程序。',
          actionLabel: '重新检测',
          action: 'recheck',
        };
      }
      break;
    }
    case 'incompatible': {
      compatible = false;
      stateLabel = 'Studio 版本不兼容';
      summary = `检测到 Tela Studio${version ? ` v${version}` : '（未知版本）'}，当前已核对的版本是 ${STUDIO_SUPPORTED}。`;
      nextStep = {
        title: `下载并更新 Tela Studio（当前${version ? ` v${version}` : '未知版本'} → 已核对 ${STUDIO_SUPPORTED}）`,
        detail: '从上游仓库 panxxpan/Tela-H3-Studio 下载新版主程序并替换安装目录里的程序文件；保留模型、输出、配置和 Python 环境。先看更新计划，确认前不会改动电脑；更新前请先手动关闭正在运行的 Studio，本页不会结束或重启它。',
        actionLabel: '查看更新计划',
        action: 'update-plan',
      };
      break;
    }
    case 'port-conflict': {
      stateLabel = '端口被其他程序占用';
      summary = `端口${port ? ` ${port} ` : ''}有响应，但不是 Tela Studio；没有改动或结束任何程序。`;
      nextStep = {
        title: '确认占用端口的程序，再重新检测',
        detail: '本页不会结束任何进程；如果占用的是别的程序，请先关闭它，或稍后更换 Studio 端口。',
        actionLabel: '重新检测',
        action: 'recheck',
      };
      break;
    }
    default: {
      stateLabel = '还没找到 Tela Studio';
      summary = '没有检测到运行中的 Studio，也没有找到安装目录。可以先核对安装计划，在本机装一份独立主程序；也可以先用 ZCode 写剧本，出片前再来配置。';
      nextStep = {
        title: '先安装 Tela Studio 主程序（不下载模型）',
        detail: '先看安装前核对：来源、版本、许可、目标目录、空间与下载项；确认前不会改动电脑。已有 Studio 的话，在下面「连接现有 Studio」填目录和端口即可。',
        actionLabel: '查看安装计划',
        action: 'install-plan',
      };
      break;
    }
  }
  return {
    state: input.state,
    stateLabel,
    summary,
    checkedAt,
    baseUrl,
    installDir: input.installDir ?? null,
    version,
    compatible,
    ready,
    supported: STUDIO_SUPPORTED,
    facts,
    nextStep,
    log: input.log ?? [],
    models: input.models ?? null,
    simulated: input.simulated || undefined,
  };
}
