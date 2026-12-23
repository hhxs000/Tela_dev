// Panel entry: boot the transport, start the store, render the shell.
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { S, loadSample, redo, start, syncNow, undo } from './state/store';
import { createTransport } from './lib/transport';
import { ToastHost, errorMessage } from './chrome/Toast';
import { ModalHost } from './chrome/Modal';
import { TopBar } from './chrome/TopBar';
import { Dock } from './chrome/Dock';
import { Btn } from './chrome/fields';
import { CanvasView } from './canvas/CanvasView';
import { ScriptPage } from './views/ScriptPage';
import { StructureBoard } from './views/StructureBoard';
import { BoardTableView } from './views/BoardTableView';
import { AssetsView } from './views/AssetsView';
import { BibleView } from './views/BibleView';
import { SettingsView } from './views/SettingsView';
import { EnvView } from './views/EnvView';
import { downloadJob, refreshDownloadStatus } from './state/env';
import { openProjectDialog } from './views/dialogs';

import { VERSION } from '../version';
const LOADING = '正在打开剧本分镜台…';

function Welcome() {
  return (
    <div class="welcome">
      <div class="canvas-guide">
        <h2>开始一个剧本</h2>
        <p>场次是一张卡，卡里每一行是一块积木。先新建项目，或者载入示例照着改。</p>
        <div class="row">
          <Btn kind="primary" icon="plus" onClick={openProjectDialog}>
            新建 / 打开项目
          </Btn>
          <Btn kind="outline" icon="sparkle" onClick={() => void loadSample()}>
            看看示例《雨夜灯塔》
          </Btn>
        </div>
      </div>
    </div>
  );
}

function App() {
  const mode = S.mode.value;
  const view = S.view.value;
  const hasProject = !!S.project.value;
  const isMock = S.transport?.mode === 'mock';

  // pick up edits made elsewhere (another panel, the full-page tab). Agent edits in this session
  // arrive at once through the tool-result nudge, so this fallback can stay relaxed.
  useEffect(() => {
    const tick = setInterval(() => {
      if (document.visibilityState === 'visible') void syncNow();
    }, 2500);
    return () => clearInterval(tick);
  }, []);

  // round 08: model download job (persisted on the server) — load once at boot, then poll while running
  useEffect(() => {
    void refreshDownloadStatus();
    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (downloadJob.value?.status === 'running') void refreshDownloadStatus();
    }, 1200);
    return () => clearInterval(tick);
  }, []);

  // the window itself must never scroll — the panel is a fixed shell whose views scroll inside
  // `.view`. A stray programmatic scroll (scrollIntoView while a view is briefly wider than the
  // panel) used to shove the whole UI sideways with no scrollbar to come back by.
  useEffect(() => {
    const pin = () => {
      const el = document.scrollingElement ?? document.documentElement;
      if (el.scrollLeft !== 0 || el.scrollTop !== 0) {
        el.scrollLeft = 0;
        el.scrollTop = 0;
      }
    };
    pin();
    window.addEventListener('scroll', pin);
    return () => window.removeEventListener('scroll', pin);
  }, []);

  // switching views remounts the scroll container, but make sure no horizontal offset survives
  useEffect(() => {
    for (const el of document.querySelectorAll<HTMLElement>('.view')) el.scrollLeft = 0;
  }, [view]);

  // global undo/redo outside text fields (the canvas's own keys live in CanvasView). No dialog
  // guard on purpose: applying an AI draft in the open console modal is undone with Ctrl+Z.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as Element;
      if (t.closest?.('input, textarea, select, [contenteditable]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (mode === 'boot') {
    return (
      <div class="boot">
        <span>{LOADING}</span>
      </div>
    );
  }
  if (mode === 'error') {
    return (
      <div class="boot">
        <div class="boot-error">
          <h2>剧本分镜台没能启动</h2>
          <p>{S.error.value?.split('\n')[0]}</p>
          <pre>{S.error.value}</pre>
          <p class="small muted" style={{ marginTop: 8 }}>
            在 ZCode 右侧面板里看到这屏：请确认插件已启用，然后重新打开面板。整页模式：请确认本机服务在运行。
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <TopBar />
      {isMock && (
        <div class="mock-banner" role="status" title="当前是开发预览(?mock=1)：数据只在内存里，不会写入任何工程文件">
          示例 · 不保存到工程
        </div>
      )}
      {view === 'env' ? (
        <EnvView />
      ) : !hasProject ? (
        <Welcome />
      ) : (
        <>
          {view === 'canvas' && <CanvasView />}
          {view === 'script' && <ScriptPage />}
          {view === 'structure' && <StructureBoard />}
          {view === 'board' && <BoardTableView />}
          {view === 'assets' && (
            <main class="view">
              <AssetsView />
            </main>
          )}
          {view === 'bible' && (
            <main class="view">
              <BibleView />
            </main>
          )}
          {view === 'settings' && (
            <main class="view view-settings">
              <SettingsView />
            </main>
          )}
        </>
      )}
      {hasProject && view !== 'settings' && view !== 'env' && <Dock />}
      <ModalHost />
      <ToastHost />
    </>
  );
}

async function boot() {
  const mount = document.getElementById('root')!;
  render(<div class="boot">{LOADING}</div>, mount);
  try {
    await start(await createTransport(VERSION));
  } catch (e) {
    S.error.value = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : errorMessage(e);
    S.mode.value = 'error';
  }
  render(<App />, mount);
}

void boot();
