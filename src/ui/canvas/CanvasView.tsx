// The infinite canvas stage: the outer CanvasView (one instance per episode) with all pointer
// gestures (pan / drag / resize / marquee / link), wheel zoom, keyboard shortcuts, the command
// bridge from other views, and the NodeCard switch. Everything else lives in geometry.ts (pure),
// viewport.ts (view-state + placement), WireLayer.tsx and chrome.tsx (node shell + add menu) —
// this file is also the folder facade, re-exporting the names other modules import from here.
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { JSX } from 'preact';
import { nodeKey, nodeKind } from '../../core/layout';
import type { Episode, NodeBox, Project } from '../../core/types';
import { Icon } from '../chrome/icons';
import { confirmDialog } from '../chrome/Modal';
import { toast } from '../chrome/Toast';
import { AssetNode } from '../nodes/AssetNode';
import { BoardNode } from '../nodes/BoardNode';
import { CharacterNode } from '../nodes/CharacterNode';
import { ConsoleNode } from '../nodes/ConsoleNode';
import { LocationNode } from '../nodes/LocationNode';
import { NoteNode } from '../nodes/NoteNode';
import { SceneNode } from '../nodes/SceneNode';
import { PrevizNode } from '../nodes/PrevizNode';
import { ShotPanel } from '../components/ShotPanel';
import { selectedShot } from '../state/shotSelection';
import { commit, episode, loadSample, S, sceneNo } from '../state/store';
import { AddMenu, CanvasCtx, hintHidden, HINT_KEY, MenuItem, NodeFrame, tipAppears } from './chrome';
import type { CanvasApi } from './chrome';
import { entityFor, FAR_ZOOM, nodesInRect, nw, PORT_Y } from './geometry';
import { WireLayer } from './WireLayer';
import {
  addMenu,
  addSceneAt,
  addSimple,
  dragLive,
  fitFor,
  fitView,
  gesture,
  measureExpanded,
  measured,
  openAddAtCenter,
  rendered,
  revealNode,
  revealOnCanvas,
  resizeLive,
  scheduleViewportSave,
  vp,
  zoomBy,
} from './viewport';

export { PORT_Y };
export { fitFor, fitView, measureExpanded, zoomBy, vp, openAddAtCenter, revealOnCanvas };
export { NodeFrame, MenuItem };
export { AddMenu };

// ---------------------------------------------------------------------------

/** Bind a previz card (`previz:<n>`) to the scene of a storyboard / scene card; asks before rebinding. */
async function bindPrevizCard(nodeId: string, sceneId: string) {
  const project = S.project.value;
  const ep = episode.value;
  if (!project || !ep || !ep.layout.nodes[nodeId]) return;
  const scene = project.scenes[sceneId];
  if (!scene || !ep.scenes.includes(sceneId)) {
    toast('请连到当前这一集里的某一场分镜表卡（或场次卡）', 'err');
    return;
  }
  const box = ep.layout.nodes[nodeId];
  if (box.sceneId && box.sceneId !== sceneId) {
    const prev = project.scenes[box.sceneId];
    const ok = await confirmDialog({
      title: '换绑预演台？',
      body: `这张预演台现在连着第 ${sceneNo(project, box.sceneId)} 场${prev?.title ? `「${prev.title}」` : ''}。换绑到第 ${sceneNo(project, sceneId)} 场${scene.title ? `「${scene.title}」` : ''} 后，卡片会显示新场次的镜头；旧场次的预演数据不会删除。`,
      okLabel: '换绑',
    });
    if (!ok) return;
  }
  if (box.sceneId === sceneId) return;
  commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [nodeId]: { ...box, sceneId } } }]);
  S.selection.value = [nodeId];
  toast(`预演台已绑定第 ${sceneNo(project, sceneId)} 场${scene.title ? `「${scene.title}」` : ''}`);
}

function dropLink(from: string, target: string) {
  const project = S.project.value;
  if (!project) return;
  const fromKind = nodeKind(from);
  const targetKind = nodeKind(target);
  // previz cards bind to a scene by dragging from (or to) its storyboard card / scene card
  if (targetKind === 'previz') {
    if (fromKind === 'board' || fromKind === 'scene') {
      const srcKey = nodeKey(from);
      if (fromKind === 'board' && srcKey === 'episode') {
        toast('请连到某一场的分镜表卡，预演台按场生成', 'err');
        return;
      }
      void bindPrevizCard(target, srcKey);
    } else {
      toast('把分镜表卡或场次卡拉到预演台上', 'err');
    }
    return;
  }
  if (fromKind === 'previz') {
    if (targetKind === 'scene' || targetKind === 'board') {
      const srcKey = nodeKey(target);
      if (targetKind === 'board' && srcKey === 'episode') {
        toast('请连到某一场的分镜表卡，预演台按场生成', 'err');
        return;
      }
      void bindPrevizCard(from, srcKey);
    } else {
      toast('把预演台连到某一场的分镜表卡或场次卡', 'err');
    }
    return;
  }
  const fromKey = nodeKey(from);
  const sceneId = nodeKey(target);
  if (fromKind === 'scene' && targetKind === 'scene' && from !== target) {
    commit([{ op: 'move_scene', id: fromKey, afterSceneId: sceneId }]);
    return;
  }
  const scene = project.scenes[sceneId];
  if (!scene) {
    toast('整集分镜表不能直接连线，请连到具体的场次卡', 'err');
    return;
  }
  if (fromKind === 'character') commit([{ op: 'update_scene', id: sceneId, patch: { cast: [...scene.cast, fromKey] } }]);
  else if (fromKind === 'location') commit([{ op: 'update_scene', id: sceneId, patch: { locationId: fromKey, locationText: project.locations[fromKey]?.name ?? '' } }]);
  else if (fromKind === 'asset') commit([{ op: 'update_scene', id: sceneId, patch: { refs: [...(scene.refs ?? []), fromKey] } }]);
  else toast('从卡片右侧的圆点拖线，连到一张场次卡的左侧');
}

async function removeSelected() {
  const ids = S.selection.value;
  const ep = episode.value;
  if (!ids.length || !ep) return;
  const hasScene = ids.some((id) => nodeKind(id) === 'scene');
  const ok =
    !hasScene ||
    (await confirmDialog({
      title: '从画布移除这些卡片？',
      body: '只是把卡片从画布上拿掉，剧本里的场次和分镜都还在，随时可以从「添加卡片」加回来。要彻底删除某场戏，请用卡片菜单里的「删除这场戏」。',
      okLabel: '移除卡片',
    }));
  if (!ok) return;
  const nodes: Record<string, null> = {};
  ids.forEach((id) => (nodes[id] = null));
  commit([{ op: 'set_layout', episodeId: ep.id, nodes }]);
  S.selection.value = [];
}

// ---------------------------------------------------------------------------

export function CanvasView() {
  const project = S.project.value;
  const ep = episode.value;
  if (!project || !ep) return null;
  return <CanvasInner key={ep.id} project={project} ep={ep} />;
}

function CanvasInner({ project, ep }: { project: Project; ep: Episode }) {
  const root = useRef<HTMLDivElement>(null);
  const drag = gesture.value;
  const nodes = Object.entries(ep.layout.nodes).filter(([id]) => entityFor(project, id));

  const toWorld = (clientX: number, clientY: number) => {
    const r = root.current!.getBoundingClientRect();
    return { x: (clientX - r.left - vp.value.x) / vp.value.zoom, y: (clientY - r.top - vp.value.y) / vp.value.zoom };
  };

  const capture = (e: JSX.TargetedPointerEvent<HTMLElement>) => root.current?.setPointerCapture(e.pointerId);

  const api = useMemo<CanvasApi>(
    () => ({
      startDrag(e, id) {
        if (e.button !== 0 || gesture.value) return;
        const sel = S.selection.value;
        const ids = sel.includes(id) ? [...sel] : [id];
        if (!sel.includes(id)) S.selection.value = e.shiftKey ? [...sel, id] : [id];
        gesture.value = { type: 'drag', ids, sx: e.clientX, sy: e.clientY, moved: false };
        capture(e);
      },
      startResize(e, id) {
        if (e.button !== 0 || gesture.value) return;
        e.stopPropagation();
        const box = ep.layout.nodes[id];
        if (!box) return;
        gesture.value = { type: 'resize', id, sx: e.clientX, sy: e.clientY, w0: nw(box, id), h0: box.h ?? null };
        capture(e);
      },
      startLink(e, id) {
        if (e.button !== 0 || gesture.value) return;
        e.stopPropagation();
        const w = toWorld(e.clientX, e.clientY);
        gesture.value = { type: 'link', from: id, x: w.x, y: w.y, over: null };
        capture(e);
      },
      openAdd(e) {
        addMenu.value = { x: e.clientX, y: e.clientY };
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ep],
  );

  // viewport follows the episode; first open → fit everything. Opening a canvas that has cards
  // counts as one appearance of the gesture tip.
  useEffect(() => {
    if (ep.layout.viewport) vp.value = ep.layout.viewport;
    else requestAnimationFrame(() => fitView(root.current, ep.layout));
    if (Object.keys(ep.layout.nodes).length) tipAppears();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // non-passive wheel: mouse wheel / pinch zoom around the cursor, trackpad scroll pans
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = vp.value;
      const wantsZoom = e.ctrlKey || e.shiftKey || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);
      if (wantsZoom) {
        const zoom = Math.min(2.5, Math.max(0.2, v.zoom * Math.exp(-(e.deltaY || e.deltaX) * 0.0015)));
        const cx = e.clientX - r.left;
        const cy = e.clientY - r.top;
        vp.value = { zoom, x: cx - ((cx - v.x) * zoom) / v.zoom, y: cy - ((cy - v.y) * zoom) / v.zoom };
      } else vp.value = { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY };
      scheduleViewportSave();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // commands from other views ("show this scene on the canvas" / "fit")
  useEffect(
    () =>
      S.canvasCommand.subscribe((cmd) => {
        if (!cmd) return;
        if (cmd.type === 'fit') fitView(root.current, ep.layout);
        else {
          const box = ep.layout.nodes[cmd.nodeId];
          if (box) {
            revealNode(root.current, cmd.nodeId, box);
            S.selection.value = [cmd.nodeId];
          }
        }
        S.canvasCommand.value = null;
      }),
    [ep],
  );

  // the stage itself never scrolls: a stray scrollIntoView from a card's input or row must not
  // shift the whole canvas sideways (the view moves via vp, not via scrollLeft)
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const pin = () => {
      if (el.scrollLeft) el.scrollLeft = 0;
      if (el.scrollTop) el.scrollTop = 0;
    };
    el.addEventListener('scroll', pin);
    return () => el.removeEventListener('scroll', pin);
  }, []);

  // a shot picked in another episode / deleted from the project can no longer stay selected
  useEffect(() => {
    const id = S.selectedShotId.value;
    if (!id) return;
    const info = selectedShot.value;
    if (!info || info.episodeId !== ep.id) S.selectedShotId.value = null;
  }, [ep.id, S.selectedShotId.value, project]);

  // drop layout entries whose entity no longer exists
  const orphans = Object.keys(ep.layout.nodes)
    .filter((id) => !entityFor(project, id))
    .join('|');
  useEffect(() => {
    if (!orphans) return;
    const timer = setTimeout(() => {
      const patch: Record<string, null> = {};
      orphans.split('|').forEach((id) => (patch[id] = null));
      commit([{ op: 'set_layout', episodeId: ep.id, nodes: patch }], { history: false });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orphans]);

  const onPointerDown = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (gesture.value) return;
    const el = e.target as Element;
    if (el.closest('[data-node], button, input, textarea, select, .pop, .shot-panel')) return;
    root.current?.focus();
    if (e.button !== 0) return;
    if (e.ctrlKey || e.metaKey) gesture.value = { type: 'marquee', sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY };
    else gesture.value = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: vp.value.x, vy: vp.value.y, moved: false };
    capture(e);
  };

  const onPointerMove = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    const g = gesture.value;
    if (!g) return;
    if (g.type === 'pan') {
      const dx = e.clientX - g.sx;
      const dy = e.clientY - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      vp.value = { x: g.vx + dx, y: g.vy + dy, zoom: vp.value.zoom };
    } else if (g.type === 'drag') {
      const dx = (e.clientX - g.sx) / vp.value.zoom;
      const dy = (e.clientY - g.sy) / vp.value.zoom;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) < 3 / vp.value.zoom) return;
      g.moved = true;
      dragLive.value = { ids: g.ids, dx, dy };
    } else if (g.type === 'resize') {
      const dx = (e.clientX - g.sx) / vp.value.zoom;
      const dy = (e.clientY - g.sy) / vp.value.zoom;
      resizeLive.value = { id: g.id, w: Math.max(220, Math.round(g.w0 + dx)), h: g.h0 == null ? null : Math.max(150, Math.round(g.h0 + dy)) };
    } else if (g.type === 'marquee') {
      gesture.value = { ...g, x: e.clientX, y: e.clientY };
    } else {
      const w = toWorld(e.clientX, e.clientY);
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node]')?.getAttribute('data-node') ?? null;
      const kind = hit ? nodeKind(hit) : null;
      const fromKind = nodeKind(g.from);
      let valid = !!hit && hit !== g.from;
      if (valid) {
        if (fromKind === 'previz') valid = kind === 'scene' || kind === 'board';
        else if (kind === 'previz') valid = fromKind === 'scene' || fromKind === 'board';
        else valid = kind === 'scene' || kind === 'board';
      }
      gesture.value = { ...g, x: w.x, y: w.y, over: valid ? hit : null };
    }
  };

  const onPointerUp = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    const g = gesture.value;
    gesture.value = null;
    if (!g) return;
    if (g.type === 'pan') {
      if (g.moved) scheduleViewportSave();
      else if (!(e.target as Element).closest('[data-node]')) S.selection.value = [];
    } else if (g.type === 'drag') {
      const live = dragLive.value;
      dragLive.value = null;
      if (!live) return;
      const patch: Record<string, NodeBox> = {};
      for (const id of g.ids) {
        const box = ep.layout.nodes[id];
        if (box) patch[id] = { ...box, x: Math.round(box.x + live.dx), y: Math.round(box.y + live.dy) };
      }
      commit([{ op: 'set_layout', episodeId: ep.id, nodes: patch }]);
    } else if (g.type === 'resize') {
      const live = resizeLive.value;
      resizeLive.value = null;
      const box = ep.layout.nodes[g.id];
      if (live && box) commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [g.id]: { ...box, w: live.w, ...(live.h != null ? { h: live.h } : {}) } } }]);
    } else if (g.type === 'marquee') {
      const r = root.current!.getBoundingClientRect();
      const v = vp.value;
      const x1 = Math.min(g.sx, g.x) - r.left;
      const y1 = Math.min(g.sy, g.y) - r.top;
      const x2 = Math.max(g.sx, g.x) - r.left;
      const y2 = Math.max(g.sy, g.y) - r.top;
      S.selection.value = nodesInRect(ep.layout, v, { x1, y1, x2, y2 }, { ...measured.value, ...rendered.value });
    } else if (g.over) dropLink(g.from, g.over);
  };

  // canvas shortcuts work whenever the canvas view is up — clicking a dock or zoom button must not
  // kill them — but never while a text field, a menu or a dialog has the keyboard. Ctrl+Z / Y stay
  // with the app-wide handler in main.tsx.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as Element | null;
      if (t && t.closest?.('input, textarea, select, [contenteditable]')) return;
      if (document.querySelector('.modal, .pop')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape' && S.selectedShotId.value) {
        e.preventDefault();
        S.selectedShotId.value = null;
        return;
      }
      if (t && t.closest?.('.shot-panel')) return;
      const patch: Record<string, NodeBox> = {};
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          if (!S.selection.value.length) return;
          e.preventDefault();
          void removeSelected();
          break;
        case 'Escape':
          if (!S.selection.value.length) return;
          S.selection.value = [];
          break;
        case '+':
        case '=':
          zoomBy(1.2, root.current);
          break;
        case '-':
          zoomBy(1 / 1.2, root.current);
          break;
        case '0':
        case '1':
          fitView(root.current, ep.layout);
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          if (!S.selection.value.length) return;
          const [dx, dy] = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
          for (const id of S.selection.value) {
            const box = ep.layout.nodes[id];
            if (box) patch[id] = { ...box, x: box.x + dx, y: box.y + dy };
          }
          e.preventDefault();
          commit([{ op: 'set_layout', episodeId: ep.id, nodes: patch }]);
          break;
        }
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep]);

  const menu = addMenu.value;
  // semantic zoom: far out a card is its icon, title and one line (see nodes.css)
  const far = vp.value.zoom < FAR_ZOOM;

  return (
    <CanvasCtx.Provider value={api}>
      <div
        ref={root}
        class={`canvas${far ? ' is-far' : ''}${drag?.type === 'pan' ? ' is-panning' : drag?.type === 'drag' ? ' is-dragging' : ''}`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => {
          e.preventDefault();
          api.openAdd(e);
        }}
        onDblClick={(e) => {
          if (!(e.target as Element).closest('[data-node]')) api.openAdd(e);
        }}
      >
        {/* --zoom: things that keep one on-screen size inside the scaled world (ports, the hover lift) read it */}
        <div class="world" style={{ '--zoom': String(vp.value.zoom), transform: `translate(${vp.value.x}px, ${vp.value.y}px) scale(${vp.value.zoom})` } as JSX.CSSProperties}>
          <WireLayer project={project} ep={ep} />
          {nodes.map(([id, box]) => (
            <NodeCard key={id} id={id} box={box} />
          ))}
        </div>
        {drag?.type === 'marquee' && (
          <div class="marquee" style={{ position: 'fixed', left: Math.min(drag.sx, drag.x), top: Math.min(drag.sy, drag.y), width: Math.abs(drag.x - drag.sx), height: Math.abs(drag.y - drag.sy) }} />
        )}
        {nodes.length === 0 && (
          <div class="canvas-guide">
            <h2>从一个镜头开始</h2>
            <p>场次是一张卡，卡里每一行是一块积木；分镜表、人物、素材各是一张卡，用线连起来。</p>
            <div class="row">
              <button class="btn btn-primary" onClick={() => addSceneAt({ x: 60, y: 40 })}>
                <Icon name="plus" size={15} /> 加一场戏
              </button>
              <button class="btn btn-outline" onClick={() => addSimple('console', { x: 520, y: 40 })}>
                <Icon name="sparkle" size={15} /> 创作台（AI）
              </button>
              <button class="btn btn-ghost" onClick={() => void loadSample()}>
                载入示例
              </button>
            </div>
            <div class="steps">
              <div>
                <b>1 · 搭积木</b>
                在场次卡里按 Enter 加一行，Tab 换类型，拖左边的点点排序。
              </div>
              <div>
                <b>2 · 拆分镜</b>
                点场次卡的「分镜表」，一个镜头一行，超过时长上限会标红。
              </div>
              <div>
                <b>3 · 连起来</b>
                把人物卡、地点卡的右侧圆点拖到场次卡上，AI 就知道谁在哪。
              </div>
            </div>
          </div>
        )}
        {!hintHidden.value && nodes.length > 0 && (
          <div class="canvas-hint">
            <span>拖动空白平移，滚轮缩放；双击空白处添加卡片。</span>
            <button
              class="btn btn-outline btn-sm"
              onClick={() => {
                hintHidden.value = true;
                localStorage.setItem(HINT_KEY, '1');
              }}
            >
              懂了
            </button>
          </div>
        )}
        <ShotPanel />
      </div>
      {menu && <AddMenu x={menu.x} y={menu.y} toWorld={toWorld} close={() => (addMenu.value = null)} />}
    </CanvasCtx.Provider>
  );
}

// ---------------------------------------------------------------------------
// node card shell dispatch
// ---------------------------------------------------------------------------

export function NodeCard({ id, box }: { id: string; box: NodeBox }) {
  switch (nodeKind(id)) {
    case 'scene':
      return <SceneNode id={id} box={box} />;
    case 'board':
      return <BoardNode id={id} box={box} />;
    case 'character':
      return <CharacterNode id={id} box={box} />;
    case 'location':
      return <LocationNode id={id} box={box} />;
    case 'asset':
      return <AssetNode id={id} box={box} />;
    case 'previz':
      return <PrevizNode id={id} box={box} />;
    case 'console':
      return <ConsoleNode id={id} box={box} />;
    default:
      return <NoteNode id={id} box={box} />;
  }
}
