// Modal dialogs: project info, new/open project, export, lint report, Fountain import.
import { useEffect, useState } from 'preact/hooks';
import { fountainOps, parseFountain } from '../../core/fountain';
import { applyOps } from '../../core/ops';
import { Icon } from '../chrome/icons';
import { AutoGrow, Btn, Select, Spinner } from '../chrome/fields';
import { confirmDialog, pushModal } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { fmtTime } from '../lib/format';
import type { ExportedFile, LintIssue } from '../lib/types';
import {
  S,
  blockTypes,
  commit,
  commitLive,
  createProject,
  episode,
  flushLive,
  goTo,
  listProjects,
  loadSample,
  openProject,
  runExport,
  runLint,
} from '../state/store';

// ---------------------------------------------------------------------------
// project info
// ---------------------------------------------------------------------------

const PROJECT_FORMATS = ['短剧', '短片', 'MV', 'PV / 预告', '动画', '纪录片', '其它'];

function ProjectInfoForm() {
  const p = S.project.value!;
  const live = (patch: Record<string, string>) => commitLive(`proj:${Object.keys(patch)[0]}`, [{ op: 'set_project', patch }]);
  return (
    <div class="col">
      <label class="field">
        <span>片名</span>
        <input class="input" value={p.title} autoFocus onInput={(e) => live({ title: (e.currentTarget as HTMLInputElement).value })} onBlur={() => flushLive()} />
      </label>
      <label class="field">
        <span>一句话故事（AI 创作时最重要的输入）</span>
        <AutoGrow value={p.logline} placeholder="例如：雨夜，守塔人和离家出走的少女在码头相遇，一盏旧灯把两人的秘密照亮。" onInput={(v) => live({ logline: v })} onBlur={() => flushLive()} />
      </label>
      <div class="row">
        <label class="field" style={{ flex: 1 }}>
          <span>题材</span>
          <input class="input" value={p.genre} placeholder="都市 / 悬疑 / 治愈 …" onInput={(e) => live({ genre: (e.currentTarget as HTMLInputElement).value })} onBlur={() => flushLive()} />
        </label>
        <label class="field" style={{ flex: 1 }}>
          <span>形式</span>
          <Select aria-label="形式" value={p.format} options={PROJECT_FORMATS.map((f) => ({ value: f, label: f }))} onChange={(format) => commit([{ op: 'set_project', patch: { format } }])} />
        </label>
      </div>
    </div>
  );
}

export function openProjectInfo() {
  if (!S.project.value) return;
  pushModal({
    title: '项目信息',
    render: (close) => ({
      body: <ProjectInfoForm />,
      foot: (
        <>
          <span class="spacer" />
          <Btn kind="primary" onClick={close}>
            完成
          </Btn>
        </>
      ),
    }),
  });
}

// ---------------------------------------------------------------------------
// new / open project
// ---------------------------------------------------------------------------

export function openProjectDialog() {
  pushModal({
    title: '项目',
    render: (close) => ({ body: <ProjectDialogForm close={close} /> }),
  });
}

function ProjectDialogForm({ close }: { close: () => void }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Awaited<ReturnType<typeof listProjects>> | null>(null);
  const config = S.boot.value?.config;
  useEffect(() => {
    void listProjects().then(setItems, () => setItems([]));
  }, []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      close();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="col">
      <div class="callout">
        每个项目是一个文件夹，里面是人类可读的剧本、素材和导出文件。
        {config && (
          <div class="small" style={{ marginTop: 4 }}>
            存放位置：{config.projectsRoot}
          </div>
        )}
      </div>
      <div class="field">
        <label>新建项目：片名</label>
        <div class="row">
          <input class="input" placeholder="例如：雨夜灯塔" value={title} autoFocus onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && title.trim() && void run(() => createProject(title.trim(), title.trim()))} />
          <Btn kind="primary" icon="plus" disabled={!title.trim() || busy} onClick={() => void run(() => createProject(title.trim(), title.trim()))}>
            新建
          </Btn>
        </div>
      </div>
      <Btn kind="outline" icon="sparkle" disabled={busy} onClick={() => void run(() => loadSample())}>
        载入示例《雨夜灯塔》（3 场戏 · 6 个镜头）
      </Btn>
      <div>
        <div class="field-label" style={{ marginBottom: 6 }}>
          打开已有项目
        </div>
        {items === null ? (
          <Spinner />
        ) : items.length === 0 ? (
          <div class="empty">还没有其它项目</div>
        ) : (
          <div class="menu">
            {items.map((p) => {
              // same-titled projects must be tellable apart: folder name, size and time on each row,
              // and the full path stays visible (the user wants to know where the files are)
              const when = fmtTime(p.updatedAt);
              return (
                <button key={p.path} class={`menu-item${p.path === S.projectPath.value ? ' is-on' : ''}`} disabled={busy} onClick={() => void run(() => openProject(p.path))}>
                  <Icon name="film" size={14} />
                  <span class="col" style={{ flex: 1, minWidth: 0, gap: 1, alignItems: 'stretch' }}>
                    <span class="row" style={{ minWidth: 0 }}>
                      <span class="ellipsis" style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>
                        {p.title || p.name}
                      </span>
                      <span class="hint">
                        {p.scenes} 场 · {p.episodes} 集
                      </span>
                    </span>
                    <span class="small muted ellipsis">
                      {p.name}
                      {when ? ` · ${when}` : ''}
                    </span>
                    <span class="small faint ellipsis" title={p.path}>
                      {p.path}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// export
// ---------------------------------------------------------------------------

const FORMATS = [
  { id: 'markdown', label: '剧本 · Markdown', desc: '人类可读的剧本文档，随手就能看', ext: 'md', mime: 'text/markdown' },
  { id: 'fountain', label: '剧本 · Fountain', desc: '专业编剧软件（Highland、Final Draft 等）通用格式', ext: 'fountain', mime: 'text/plain' },
  { id: 'csv', label: '分镜表 · CSV', desc: '表格软件直接打开', ext: 'csv', mime: 'text/csv' },
  { id: 'xlsx', label: '分镜表 · Excel', desc: '带列宽与表头样式的工作簿', ext: 'xlsx', mime: 'application/octet-stream' },
  { id: 'pipeline', label: '流水线数据 · JSON（高级）', desc: '每个镜头的提示词、时长、参考图路径，给 ComfyUI / Tela 等生成流程用', ext: 'json', mime: 'application/json' },
];

function ExportForm() {
  const [formats, setFormats] = useState<string[]>(['markdown', 'csv', 'xlsx']);
  const [scope, setScope] = useState<'episode' | 'all'>('episode');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<ExportedFile[]>([]);
  const [inline, setInline] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const multi = !!S.project.value && S.project.value.episodes.length > 1;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await runExport(formats, scope === 'episode' ? episode.value?.id : undefined);
      setFiles(r.files);
      setInline(r.inline ?? {});
      if (r.files.length) toast(`已导出 ${r.files.length} 个文件`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="col">
      <div class="col" style={{ gap: 6 }}>
        {FORMATS.map((f) => (
          <label key={f.id} class="card" style={{ padding: '10px 14px', cursor: 'pointer', flexDirection: 'row', alignItems: 'center', gap: 10, display: 'flex' }}>
            <input type="checkbox" class="checkbox-input" checked={formats.includes(f.id)} onChange={(e) => {
              const on = (e.currentTarget as HTMLInputElement).checked;
              setFormats(on ? [...formats, f.id] : formats.filter((x) => x !== f.id));
            }} style={{ accentColor: 'var(--key)', width: 16, height: 16 }} />
            <span class="grow">
              <b style={{ fontSize: 'var(--text-body)' }}>{f.label}</b>
              <div class="small muted">{f.desc}</div>
            </span>
          </label>
        ))}
      </div>
      {multi && (
        <div class="tabs" style={{ alignSelf: 'flex-start' }}>
          <button class={`tab${scope === 'episode' ? ' is-active' : ''}`} onClick={() => setScope('episode')}>
            只导出本集
          </button>
          <button class={`tab${scope === 'all' ? ' is-active' : ''}`} onClick={() => setScope('all')}>
            整部（所有集）
          </button>
        </div>
      )}
      <div class="row wrap">
        <Btn kind="primary" icon="download" disabled={busy || !formats.length} onClick={() => void run()}>
          {busy ? <Spinner size={14} /> : null}
          导出到项目文件夹
        </Btn>
        <span class="small muted">文件会写进项目的 exports 文件夹，文件名是英文。</span>
      </div>
      {error && <div class="callout danger">{error}</div>}
      {files.length > 0 && (
        <div class="col" style={{ gap: 4 }}>
          <div class="field-label">已导出</div>
          {files.map((f) => (
            <div key={f.path} class="row small">
              <Icon name="file-text" size={14} />
              <span class="grow ellipsis" title={f.path}>
                {f.name}
              </span>
              <button class="link" onClick={() => void navigator.clipboard?.writeText(f.path).then(() => toast('路径已复制'))}>
                复制路径
              </button>
              {inline[f.format] != null && (
                <button class="link" onClick={() => void S.transport?.download(f.name, FORMATS.find((x) => x.id === f.format)?.mime ?? 'text/plain', inline[f.format])}>
                  下载
                </button>
              )}
            </div>
          ))}
          <div class="small muted">位置：{files[0].path.replace(/[\\/][^\\/]+$/, '')}</div>
        </div>
      )}
    </div>
  );
}

export function openExportDialog() {
  if (!S.project.value) return;
  pushModal({ title: '导出', render: () => ({ body: <ExportForm /> }) });
}

// ---------------------------------------------------------------------------
// lint
// ---------------------------------------------------------------------------

const SEV: Record<string, { label: string; cls: string }> = {
  error: { label: '错误', cls: 'bad' },
  warning: { label: '提醒', cls: 'warn' },
  info: { label: '建议', cls: 'info' },
};

function LintForm({ close }: { close: () => void }) {
  const issues = S.lint.value;
  useEffect(() => {
    S.lint.value = null;
    void runLint(episode.value?.id).catch((e) => toast(errorMessage(e), 'err'));
  }, []);
  const count = (sev: string) => issues?.filter((i) => i.severity === sev).length ?? 0;
  const jump = (issue: LintIssue) => {
    const episodeId = issue.episodeId ?? episode.value?.id;
    if (!episodeId) return;
    if (issue.blockId) goTo({ episodeId, sceneId: issue.sceneId, blockId: issue.blockId, view: 'script' });
    else if (issue.shotId) goTo({ episodeId, sceneId: issue.sceneId, shotId: issue.shotId, view: 'board' });
    else if (issue.sceneId) goTo({ episodeId, sceneId: issue.sceneId, view: 'script' });
    else S.view.value = 'structure';
    close();
  };
  return (
    <div class="col">
      <div class="row wrap">
        {Object.entries(SEV).map(([sev, s]) => (
          <span key={sev} class={`badge ${s.cls}`}>
            {count(sev)} {s.label}
          </span>
        ))}
        <span class="spacer" />
        <Btn kind="soft" icon="refresh" onClick={() => void runLint(episode.value?.id)}>
          重新检查
        </Btn>
      </div>
      {issues === null ? (
        <div class="row">
          <Spinner /> 正在检查…
        </div>
      ) : issues.length === 0 ? (
        <div class="callout">没有发现问题。想让 AI 做更深的剧本体检（潜台词、节奏、钩子），用创作台里的「剧本体检」。</div>
      ) : (
        <div class="col" style={{ gap: 4 }}>
          {issues.map((issue, i) => (
            <div key={i} class="row" style={{ alignItems: 'flex-start', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
              <span class={`badge ${SEV[issue.severity]?.cls ?? 'info'}`} style={{ flex: 'none' }}>
                {SEV[issue.severity]?.label ?? issue.severity}
              </span>
              <span class="grow" style={{ fontWeight: 400, minWidth: 0, flex: 1 }}>
                {issue.message}
              </span>
              {(issue.blockId || issue.shotId || issue.sceneId) && (
                <button class="link" style={{ whiteSpace: 'nowrap', flex: 'none' }} onClick={() => jump(issue)}>
                  定位
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function openLintDialog() {
  if (!S.project.value) return;
  pushModal({ title: '剧本体检', size: 'lg', render: (close) => ({ body: <LintForm close={close} /> }) });
}

// ---------------------------------------------------------------------------
// Fountain / 分场剧本 import
// ---------------------------------------------------------------------------

function FountainForm({ close }: { close: () => void }) {
  const [text, setText] = useState('');
  const preview = (() => {
    if (!text.trim()) return null;
    try {
      const ops = fountainOps(episode.value!.id, parseFountain(text));
      return { ops, changes: applyOps(S.project.value!, ops, { blockTypes: blockTypes(), presets: S.custom.value.presets }).changes };
    } catch (e) {
      return { error: errorMessage(e) };
    }
  })();
  const apply = async () => {
    if (!preview || 'error' in preview) return;
    if (S.project.value!.episodes.flatMap((e) => e.scenes).length) {
      const ok = await confirmDialog({ title: '追加到本集末尾？', body: `会把 ${preview.changes.length} 场戏加在本集最后。导入后可用 Ctrl+Z 撤销。`, okLabel: '追加' });
      if (!ok) return;
    }
    commit(preview.ops);
    close();
  };
  return (
    <div class="col">
      <div class="callout">支持 Fountain 语法和常见中文分场格式，例如：<br />
        <code style={{ fontSize: 'var(--text-xs)' }}>第 3 场　内　南港码头　黄昏</code>、<code style={{ fontSize: 'var(--text-xs)' }}>名字（情绪）：台词</code>、<code style={{ fontSize: 'var(--text-xs)' }}>△ 动作</code>
      </div>
      <AutoGrow value={text} minHeight={180} placeholder="把剧本粘贴到这里…" onInput={setText} />
      {preview && 'error' in preview && <div class="callout danger">{preview.error}</div>}
      {preview && !('error' in preview) && (
        <div class="small muted">
          识别到 {preview.changes.length} 场戏：
          {preview.changes.slice(0, 6).map((c, i) => (
            <div key={i}>· {c}</div>
          ))}
          {preview.changes.length > 6 && <div>…</div>}
        </div>
      )}
      <div class="row">
        <span class="spacer" />
        <Btn kind="ghost" onClick={close}>
          取消
        </Btn>
        <Btn kind="primary" icon="download" disabled={!preview || 'error' in preview} onClick={() => void apply()}>
          导入到本集
        </Btn>
      </div>
    </div>
  );
}

export function openFountainImport() {
  if (!S.project.value || !episode.value) return;
  pushModal({ title: '导入剧本（Fountain / 分场文本）', size: 'lg', render: (close) => ({ body: <FountainForm close={close} /> }) });
}
