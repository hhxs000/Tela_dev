// Top bar: brand, project & episode switchers, duration budget, save state, settings.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from './icons';
import { Popover, confirmDialog } from './Modal';
import { Bar, Spinner } from './fields';
import { S, addEpisode, commit, episode, loadSample, openProject, settings, totals } from '../state/store';
import { downloadJob, closeEnvView, openEnvView } from '../state/env';
import { downloadProgress } from '../../core/modelDownload';
import type { ProjectListItem } from '../lib/types';
import { call } from '../lib/transport';
import { fmtSeconds } from '../lib/format';
import { openProjectDialog, openProjectInfo } from '../views/dialogs';

const hhmm = (t: number) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function TopBar() {
  const project = S.project.value;
  const ep = episode.value;
  const save = S.saveState.value;
  const totalsNow = totals.value;
  const projectSettings = settings.value;
  const over = !!totalsNow && !!projectSettings?.targetSeconds && totalsNow.seconds > projectSettings.targetSeconds;
  const savedAt = S.lastSavedAt.value;
  const saveText = save === 'saving' ? '保存中…' : save === 'error' ? '未保存' : savedAt ? `已保存 ${hhmm(savedAt)}` : '已保存';
  const job = downloadJob.value;
  const jobProg = job ? downloadProgress(job) : null;
  const showJobChip = !!job && job.status !== 'done';
  const jobText = job
    ? job.status === 'running'
      ? `模型下载 ${jobProg?.installedCount ?? 0}/${jobProg?.totalCount ?? 0}`
      : job.status === 'partial'
        ? `下载缺 ${jobProg?.missingCount ?? 0} 项`
        : '下载未完成'
    : '';
  const openDownloadJob = () => {
    if (S.view.value !== 'env') openEnvView();
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>('[data-download-job]');
      const scroller = document.querySelector<HTMLElement>('.view-env');
      if (!el || !scroller) return;
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 78;
      scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }, 160);
  };

  return (
    <header class="topbar">
      <div class="brand" title="剧本分镜台 StoryDesk">
        <span class="brand-tile">
          <Icon name="script" size={16} />
        </span>
        <span class="brand-text">剧本分镜台</span>
      </div>
      {project && (
        <>
          <span class="sep" />
          <Popover
            trigger={(open) => (
              <button class="tb-btn" onClick={open} title={`切换 / 新建项目：${project.title || '未命名项目'}`}>
                <span class="ellipsis tb-project" style={{ maxWidth: 150 }}>
                  {project.title || '未命名项目'}
                </span>
                <Icon name="chevron-down" size={13} />
              </button>
            )}
          >
            {(close) => <ProjectMenu close={close} />}
          </Popover>
          {ep && (
            <Popover
              trigger={(open) => (
                <button class="tb-btn" onClick={open} title={`切换 / 管理集：${ep.title || '未命名集'}`}>
                  <span class="ellipsis" style={{ maxWidth: 84 }}>
                    {ep.title}
                  </span>
                  <Icon name="chevron-down" size={13} />
                </button>
              )}
            >
              {(close) => <EpisodeMenu close={close} />}
            </Popover>
          )}
        </>
      )}
      <span class="spacer" />
      {totalsNow && projectSettings && (
        <span
          class="budget"
          title={`本集 ${totalsNow.shots} 个镜头，约 ${fmtSeconds(totalsNow.seconds)} 秒；目标 ${fmtSeconds(projectSettings.targetSeconds)} 秒${totalsNow.overLimit ? `；${totalsNow.overLimit} 个镜头超过单镜上限` : ''}`}
        >
          <Icon name="clock" size={13} />
          <span class="num">{fmtSeconds(totalsNow.seconds)} 秒</span>
          {projectSettings.targetSeconds > 0 && (
            <>
              <Bar value={totalsNow.seconds} max={projectSettings.targetSeconds} over={over} />
              <span class="num muted budget-target">/ {fmtSeconds(projectSettings.targetSeconds)} 秒</span>
            </>
          )}
          {totalsNow.overLimit > 0 && <span class="badge bad">{totalsNow.overLimit} 镜超时</span>}
        </span>
      )}
      <span class={`save-state is-${save}`} title={save === 'error' ? '连接中断，正在重试' : save === 'saving' ? '正在保存…' : '所有改动都已写入项目文件'}>
        {saveText}
      </span>
      <span class="sep" />
      {showJobChip && job && (
        <button
          class={`tb-btn tb-download is-${job.status}`}
          title={job.error ?? (job.status === 'running' ? `模型下载进行中：已下好 ${jobProg?.installedCount ?? 0}/${jobProg?.totalCount ?? 0} 项，点一下查看` : `模型下载未完成：还缺 ${jobProg?.missingCount ?? 0} 项，点一下查看并只重试缺项`)}
          data-open-download
          onClick={openDownloadJob}
        >
          <Icon name="download" size={14} />
          <span class="tb-download-label">{jobText}</span>
        </button>
      )}
      <button
        class={`tb-btn tb-env${S.view.value === 'env' ? ' is-active' : ''}`}
        title="环境与模型：只读检测本机 Studio 与硬件，不安装不下载"
        data-open-env
        onClick={() => (S.view.value === 'env' ? closeEnvView() : openEnvView())}
      >
        <Icon name="activity" size={14} />
        <span class="tb-env-label">环境与模型</span>
      </button>
      <button class={`icon-btn${S.view.value === 'settings' ? ' is-active' : ''}`} title="设置与自定义" onClick={() => (S.view.value = S.view.value === 'settings' ? 'canvas' : 'settings')}>
        <Icon name="settings" size={17} />
      </button>
    </header>
  );
}

function ProjectMenu({ close }: { close: () => void }) {
  const [items, setItems] = useState<ProjectListItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const current = S.projectPath.value;
  // the menu is created fresh every time the popover opens, so one fetch per open is enough
  useEffect(() => {
    void call<{ projects: ProjectListItem[] }>('projects.list').then(
      (r) => setItems(r.projects),
      () => setItems([]),
    );
  }, []);
  return (
    <div class="menu" style={{ minWidth: 250 }}>
      <button class="menu-item" onClick={() => (openProjectInfo(), close())}>
        <Icon name="type" size={14} /> <span class="grow">项目信息</span>
      </button>
      <button class="menu-item" onClick={() => (openProjectDialog(), close())}>
        <Icon name="folder" size={14} /> <span class="grow">新建 / 打开项目…</span>
      </button>
      <div class="menu-sep" />
      <div class="menu-label">最近的项目</div>
      {items === null && <Spinner size={13} />}
      {items?.map((p) => (
        <button
          key={p.path}
          class={`menu-item${p.path === current ? ' is-on' : ''}`}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void openProject(p.path).then(close, () => setBusy(false));
          }}
        >
          <Icon name="film" size={14} />
          <span class="grow ellipsis">{p.title || p.name}</span>
          <span class="hint">
            {p.scenes} 场 · {p.episodes} 集
          </span>
        </button>
      ))}
      <div class="menu-sep" />
      <button
        class="menu-item"
        onClick={() => {
          close();
          void loadSample();
        }}
      >
        <Icon name="sparkle" size={14} /> 载入示例《雨夜灯塔》
      </button>
    </div>
  );
}

function EpisodeMenu({ close }: { close: () => void }) {
  const project = S.project.value!;
  const current = episode.value!;
  // 删除本集 wipes every scene and shot of the episode — it must ask first, with real counts.
  const removeEpisode = async () => {
    const shots = current.scenes.reduce((n, sceneId) => n + (project.scenes[sceneId]?.shots.length ?? 0), 0);
    const ok = await confirmDialog({
      title: `删除${epLabel(project, current.id)}？`,
      body: `这一集的 ${current.scenes.length} 场戏、${shots} 个镜头会一起删掉。之后可用 Ctrl+Z 撤销。`,
      okLabel: '删除本集',
      danger: true,
    });
    if (!ok) return;
    commit([{ op: 'remove_episode', id: current.id }]);
    close();
  };
  return (
    <div class="menu" style={{ minWidth: 240 }}>
      {project.episodes.map((e, i) => (
        <button key={e.id} class={`menu-item${e.id === current.id ? ' is-on' : ''}`} onClick={() => (S.episodeId.value = e.id, close())}>
          <span class="grow ellipsis">{e.title || `第 ${i + 1} 集`}</span>
          <span class="hint">{e.scenes.length} 场</span>
        </button>
      ))}
      <div class="menu-sep" />
      <button
        class="menu-item"
        onClick={() => {
          addEpisode();
          close();
        }}
      >
        <Icon name="plus" size={14} /> 加一集
      </button>
      <button class="menu-item" onClick={() => (S.view.value = 'structure', close())}>
        <Icon name="grid" size={14} /> 在结构板里管理
      </button>
      {project.episodes.length > 1 && (
        <button class="menu-item danger" onClick={() => void removeEpisode()}>
          <Icon name="trash" size={14} /> 删除本集
        </button>
      )}
    </div>
  );
}

/** 「第 2 集」 from the episode's title, or its 1-based position when untitled. */
function epLabel(project: { episodes: { id: string; title: string }[] }, id: string): string {
  const i = project.episodes.findIndex((e) => e.id === id);
  const e = project.episodes[i];
  return e?.title ? `「${e.title}」` : `第 ${i + 1} 集`;
}
