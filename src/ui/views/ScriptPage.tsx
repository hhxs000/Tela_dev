// 剧本页: the whole episode as a linear document — script on the left, that scene's storyboard on the right.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { newId } from '../../core/ids';
import { sceneNode } from '../../core/layout';
import type { Scene } from '../../core/types';
import { estimateSceneSeconds, isOverLimit, orderedScenes, shotsOf } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { AutoGrow, Btn, IconBtn } from '../chrome/fields';
import { Popover, confirmDialog } from '../chrome/Modal';
import { MenuItem } from '../canvas/CanvasView';
import { ShotTable } from '../components/ShotTable';
import { S, blockTypes, commit, commitLive, episode, flushLive, sceneNo } from '../state/store';
import { fmtSeconds } from '../lib/format';
import { openConsoleModal } from '../nodes/ConsoleNode';
import { BlockEditor, CastRow, SceneMeta, SceneTextFields } from '../nodes/SceneParts';
import { openFountainImport } from './dialogs';

function flash(el: HTMLElement) {
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

export function ScriptPage() {
  const project = S.project.value;
  const ep = episode.value;
  const list = useRef<HTMLDivElement>(null);
  const [dragNo, setDragNo] = useState<number | null>(null);
  const [dropNo, setDropNo] = useState<number | null>(null);
  const focus = S.focus.value;

  useEffect(() => {
    if (!focus || focus.episodeId !== ep?.id || !focus.sceneId || focus.blockId || focus.shotId) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-scene="${focus.sceneId}"]`);
    if (!el) return;
    S.focus.value = null;
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    flash(el);
    el.querySelector<HTMLTextAreaElement>('textarea.block-text')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  if (!project || !ep) return null;
  const scenes = orderedScenes(project, ep);
  const types = blockTypes();
  const shotsTotal = scenes.reduce((n, s) => n + s.shots.length, 0);
  const seconds = scenes.reduce((n, s) => n + estimateSceneSeconds(project, s, types), 0);

  const addScene = () => {
    const id = newId('scene');
    commit([{ op: 'add_scene', episodeId: ep.id, scene: { id, blocks: [{}] } }]);
    S.focus.value = { episodeId: ep.id, sceneId: id, nonce: Date.now() };
  };

  const moveScene = (i: number, dir: number) => {
    const last = scenes.length - 1;
    if (dir < 0 ? i === 0 : i === last) return;
    commit([{ op: 'move_scene', id: scenes[i].id, afterSceneId: dir < 0 ? (scenes[i - 2]?.id ?? null) : scenes[i + 1].id }]);
  };

  const drop = () => {
    const from = dragNo;
    const to = dropNo; // an insert position in the current order (before card `to`, after card `to-1`)
    setDragNo(null);
    setDropNo(null);
    if (from == null || to == null) return;
    // dropped straight onto itself (its top or bottom edge) — nothing would change
    if (to === from || to === from + 1) return;
    commit([{ op: 'move_scene', id: scenes[from].id, afterSceneId: to === 0 ? null : scenes[to - 1].id }]);
  };

  const showOnCanvas = (sceneId: string) => {
    S.view.value = 'canvas';
    S.canvasCommand.value = { type: 'focus', nodeId: sceneNode(sceneId) };
  };

  const liveEpisode = (field: 'title' | 'synopsis' | 'hook', value: string) => commitLive(`ep:${ep.id}:${field}`, [{ op: 'update_episode', id: ep.id, patch: { [field]: value } }]);

  return (
    <div class="page script-page">
      <section class="card episode-head">
        <div class="card-body" style={{ gap: 8 }}>
          <div class="row wrap">
            <input class="input episode-title" value={ep.title} aria-label="集名" onInput={(e) => liveEpisode('title', (e.currentTarget as HTMLInputElement).value)} onBlur={() => flushLive()} />
            <span class="small muted num">
              {scenes.length} 场 · {shotsTotal} 镜 · 约 {fmtSeconds(seconds)} 秒
            </span>
            <span class="spacer" />
            <Btn kind="ghost" icon="upload" onClick={openFountainImport}>
              导入剧本
            </Btn>
            <Btn kind="ai" icon="sparkle" onClick={() => openConsoleModal({ skill: 'architect' })}>
              AI 写整集
            </Btn>
          </div>
          <div class="grid-2" style={{ gap: 8 }}>
            <AutoGrow class="textarea" value={ep.synopsis} minHeight={52} placeholder="本集大纲：发生了什么" onInput={(v) => liveEpisode('synopsis', v)} onBlur={() => flushLive()} />
            <AutoGrow class="textarea" value={ep.hook} minHeight={52} placeholder="结尾钩子：停在悬念最强的那一帧" onInput={(v) => liveEpisode('hook', v)} onBlur={() => flushLive()} />
          </div>
        </div>
      </section>

      <div ref={list} class="script-scenes" onDragEnd={() => (setDragNo(null), setDropNo(null))}>
        {scenes.map((scene, i) => (
          <SceneArticle
            key={scene.id}
            scene={scene}
            index={i}
            dragging={dragNo === i}
            dropBefore={dropNo === i}
            onDragStart={() => setDragNo(i)}
            onDragOver={(before) => setDropNo(before ? i : i + 1)}
            onDrop={drop}
            onMove={(dir) => moveScene(i, dir)}
            onShowCanvas={() => showOnCanvas(scene.id)}
          />
        ))}
        {dropNo === scenes.length && <div class="drop-line" />}
      </div>
      <div class="row">
        <Btn kind="primary" icon="plus" onClick={addScene}>
          加一场戏
        </Btn>
        <span class="small muted">Enter 加一块 · Tab 换类型 · Alt+↑↓ 移动 · 拖动左侧点点给场次排序</span>
      </div>
    </div>
  );
}

function SceneArticle({
  scene,
  index,
  dragging,
  dropBefore,
  onDragStart,
  onDragOver,
  onDrop,
  onMove,
  onShowCanvas,
}: {
  scene: Scene;
  index: number;
  dragging: boolean;
  dropBefore: boolean;
  onDragStart: () => void;
  onDragOver: (before: boolean) => void;
  onDrop: () => void;
  onMove: (dir: number) => void;
  onShowCanvas: () => void;
}) {
  const project = S.project.value!;
  const shots = shotsOf(project, scene);
  const secs = estimateSceneSeconds(project, scene, blockTypes());
  const over = shots.filter((s) => isOverLimit(project, s)).length;
  const no = sceneNo(project, scene.id);

  const remove = async () => {
    const ok = await confirmDialog({ title: `删除第 ${no} 场？`, body: '这场戏的积木和分镜会一起删除，可用 Ctrl+Z 撤销。', okLabel: '删除这场戏', danger: true });
    if (ok) commit([{ op: 'remove_scene', id: scene.id }]);
  };

  return (
    <article
      data-scene={scene.id}
      class={`card scene-art${dragging ? ' is-dragging' : ''}${dropBefore ? ' is-drop-before' : ''}`}
      draggable={dragging}
      onDragStart={(e: JSX.TargetedDragEvent<HTMLElement>) => {
        if (e.dataTransfer) {
          e.dataTransfer.setData('text/plain', scene.id);
          e.dataTransfer.effectAllowed = 'move';
        }
      }}
      onDragOver={(e: JSX.TargetedDragEvent<HTMLElement>) => {
        if (!dragging) e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onDragOver(e.clientY - r.top < r.height / 2);
      }}
      onDrop={(e: JSX.TargetedDragEvent<HTMLElement>) => {
        e.preventDefault();
        onDrop();
      }}
    >
      <header class="scene-art-head">
        <span class="grip" title="拖动给场次排序" onPointerDown={onDragStart}>
          <Icon name="grip" size={14} />
        </span>
        <h2 class="scene-art-no">第 {no} 场</h2>
        <div class="scene-art-meta">
          <SceneMeta scene={scene} />
        </div>
        <span class="spacer" />
        <span class="small muted num" style={{ whiteSpace: 'nowrap' }}>
          {shots.length ? `${shots.length} 镜 · ${fmtSeconds(secs)} 秒` : `约 ${fmtSeconds(secs)} 秒`}
          {over > 0 && <span class="badge bad">{over} 镜超时</span>}
        </span>
        <IconBtn small icon="layers" title="在画布上查看这场" onClick={onShowCanvas} />
        <Popover
          align="right"
          trigger={(open) => (
            <button class="icon-btn icon-btn-sm" title="场次菜单" onClick={open}>
              <Icon name="more" size={15} />
            </button>
          )}
        >
          {(close) => (
            <div class="menu">
              <MenuItem icon="arrow-up" onClick={() => (onMove(-1), close())}>
                上移一场
              </MenuItem>
              <MenuItem icon="arrow-down" onClick={() => (onMove(1), close())}>
                下移一场
              </MenuItem>
              <div class="menu-sep" />
              <MenuItem icon="wand" onClick={() => (openConsoleModal({ skill: 'scene_doctor', sceneId: scene.id }), close())}>
                AI 改写这场
              </MenuItem>
              <MenuItem icon="table" onClick={() => (openConsoleModal({ skill: 'breakdown', sceneId: scene.id }), close())}>
                AI 拆分镜
              </MenuItem>
              <div class="menu-sep" />
              <MenuItem icon="trash" danger onClick={() => (void remove(), close())}>
                删除这场戏
              </MenuItem>
            </div>
          )}
        </Popover>
      </header>
      <div class="scene-art-body">
        <div class="scene-art-script">
          <input
            class="scene-art-title"
            value={scene.title}
            placeholder="给这场起个名字（可选）"
            onInput={(e) => commitLive(`scene:${scene.id}:title`, [{ op: 'update_scene', id: scene.id, patch: { title: (e.currentTarget as HTMLInputElement).value } }])}
            onBlur={() => flushLive()}
          />
          <CastRow scene={scene} />
          <SceneTextFields scene={scene} />
          <BlockEditor sceneId={scene.id} page />
        </div>
        <div class="scene-art-board">
          {shots.length ? (
            <ShotTable scene={scene} />
          ) : (
            <div class="empty">
              这场还没有分镜
              <div class="row wrap" style={{ justifyContent: 'center' }}>
                <Btn sm kind="ai" icon="sparkle" onClick={() => openConsoleModal({ skill: 'breakdown', sceneId: scene.id })}>
                  AI 拆分镜
                </Btn>
                <Btn sm kind="outline" icon="plus" onClick={() => commit([{ op: 'add_shot', sceneId: scene.id, shot: { size: '中景', movement: '固定', duration: project.settings.maxShotSeconds } }])}>
                  手动加镜头
                </Btn>
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
