// Canvas chrome shared by every node kind: the gesture context (CanvasCtx) that the stage provides,
// the NodeFrame shell (drag / resize / ports / card menu), the MenuItem building block and the
// add menu (double-click / right-click on empty canvas, or the dock's 添加卡片 button).
import { signal } from '@preact/signals';
import { createContext } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import {
  NODE_W,
  assetNode,
  boardNode,
  characterNode,
  locationNode,
  nodeKind,
} from '../../core/layout';
import type { NodeKind } from '../../core/layout';
import { newId } from '../../core/ids';
import type { NodeBox } from '../../core/types';
import { Icon } from '../chrome/icons';
import type { IconName } from '../chrome/icons';
import { Popover } from '../chrome/Modal';
import { commit, episode, S, uploadFiles } from '../state/store';
import { addSceneAt, addSimple, dragLive, expandedHeight, freeBox, gesture, measured, rendered, revealOnCanvas, resizeLive } from './viewport';

// the gesture tip above the dock: gone for good once 懂了 was clicked — or after it has shown three times
export const HINT_KEY = 'storydesk:canvas-hint-v2';
const HINT_SEEN_KEY = 'storydesk:canvas-hint-seen';
const HINT_SHOWS = 3;
const hintSeen = () => Number(localStorage.getItem(HINT_SEEN_KEY) || 0);
export const hintHidden = signal(localStorage.getItem(HINT_KEY) === '1' || hintSeen() >= HINT_SHOWS);

/** Called each time a canvas with cards opens: counts one appearance of the tip and says whether it shows now. */
export function tipAppears(): boolean {
  const seen = hintSeen();
  if (!hintHidden.value && seen < HINT_SHOWS) {
    localStorage.setItem(HINT_SEEN_KEY, String(seen + 1));
    return true;
  }
  hintHidden.value = true;
  return false;
}

export interface CanvasApi {
  startDrag(e: JSX.TargetedPointerEvent<HTMLElement>, id: string): void;
  startResize(e: JSX.TargetedPointerEvent<HTMLElement>, id: string): void;
  startLink(e: JSX.TargetedPointerEvent<HTMLElement>, id: string): void;
  openAdd(e: { clientX: number; clientY: number }): void;
}

export const CanvasCtx = createContext<CanvasApi | null>(null);

export function NodeFrame({
  id,
  box,
  icon,
  title,
  hasIn = true,
  summary,
  tile,
  children,
  foot,
  menu,
}: {
  id: string;
  box: NodeBox;
  icon: IconName;
  title: ComponentChildren;
  hasIn?: boolean;
  /** one line under the title that stands in for the whole card when the canvas is zoomed out (semantic zoom) */
  summary?: ComponentChildren;
  /** a picture that takes the header icon's place when the card is zoomed out (an asset, a character's cover) */
  tile?: ComponentChildren;
  children: ComponentChildren;
  foot?: ComponentChildren;
  /** extra items for the ⋯ menu; "remove from canvas" is appended automatically */
  menu?: ComponentChildren;
}) {
  const api = useContext(CanvasCtx);
  const el = useRef<HTMLElement>(null);
  const kind = nodeKind(id) ?? 'note';
  const live = dragLive.value?.ids.includes(id) ? dragLive.value : null;
  const rz = resizeLive.value?.id === id ? resizeLive.value : null;
  const link = gesture.value?.type === 'link' ? gesture.value : null;
  const width = rz?.w ?? box.w ?? NODE_W[kind] ?? 320;
  const height = rz?.h ?? box.h;

  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const measure = () => {
      const w = node.offsetWidth;
      const rh = node.offsetHeight;
      const prevR = rendered.value[id];
      if (!prevR || Math.abs(prevR.h - rh) >= 1 || Math.abs(prevR.w - w) >= 1) rendered.value = { ...rendered.value, [id]: { w, h: rh } };
      // layout size is the expanded card, never the compact far-zoom summary height
      const eh = expandedHeight(node);
      const prev = measured.value[id];
      if (prev && Math.abs(prev.h - eh) < 1 && Math.abs(prev.w - w) < 1) return;
      measured.value = { ...measured.value, [id]: { w, h: eh } };
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    // at far zoom the body is laid out out-of-flow, so its growth does not resize the card itself
    const body = node.querySelector('.node-body');
    if (body) ro.observe(body);
    return () => ro.disconnect();
  }, [id]);

  const removeFromCanvas = () => {
    const ep = episode.value;
    if (ep) commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: null } }]);
  };

  return (
    <article
      ref={el}
      data-node={id}
      data-kind={kind}
      class={`node${S.selection.value.includes(id) ? ' is-selected' : ''}${live ? ' is-dragging' : ''}${link?.over === id ? ' is-link-target' : ''}`}
      style={{ left: box.x + (live?.dx ?? 0), top: box.y + (live?.dy ?? 0), width, ...(height ? { height } : {}) }}
    >
      <header
        class="node-head"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('.port, .pop-anchor')) return;
          api?.startDrag(e, id);
        }}
      >
        {hasIn && <span class="port in" title="连线入口" />}
        <span class="node-tile">
          {tile}
          <Icon name={icon} size={16} />
        </span>
        <div class="node-title">{title}</div>
        <Popover
          align="right"
          trigger={(open) => (
            <button class="icon-btn icon-btn-sm" title="卡片菜单" onClick={open}>
              <Icon name="more" size={16} />
            </button>
          )}
        >
          {(close) => (
            <div class="menu">
              {menu}
              <div class="menu-sep" />
              <button
                class="menu-item"
                onClick={() => {
                  removeFromCanvas();
                  close();
                }}
              >
                <Icon name="x" size={14} /> 从画布移除
              </button>
            </div>
          )}
        </Popover>
        <span
          class={`port out${link?.from === id ? ' is-hot' : ''}`}
          title={
            kind === 'previz'
              ? '拖动连线：连到分镜表卡（绑定要预演的场次）'
              : kind === 'board'
                ? '拖动连线：连到预演台卡，或连到另一张场次卡调整顺序'
                : '拖动连线：连到另一张场次卡'
          }
          onPointerDown={(e) => api?.startLink(e, id)}
        />
      </header>
      {summary != null && <div class="node-summary">{summary}</div>}
      <div class="node-body">{children}</div>
      {foot && <div class="node-foot">{foot}</div>}
      <span
        class="resize"
        title="拖动调整大小（双击恢复自适应高度）"
        onPointerDown={(e) => api?.startResize(e, id)}
        onDblClick={() => {
          const ep = episode.value;
          const b = ep?.layout.nodes[id];
          // null clears the stored height (undefined would be dropped on the way to the server)
          if (ep && b?.h != null) commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: { ...b, h: null } as unknown as NodeBox } }]);
        }}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">
          <path d="M9 1 1 9" />
          <path d="M9 6 6 9" />
        </svg>
      </span>
    </article>
  );
}

export function MenuItem({ icon, children, onClick, danger, on }: { icon?: IconName; children: ComponentChildren; onClick: () => void; danger?: boolean; on?: boolean }) {
  return (
    <button
      class={`menu-item${danger ? ' danger' : ''}${on ? ' is-on' : ''}`}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={14} />}
      <span class="grow">{children}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// add menu (double-click / right-click on empty canvas, or the dock's 添加卡片 button)
// ---------------------------------------------------------------------------

const ADD_ITEMS: { kind: NodeKind; label: string; icon: IconName; hint: string }[] = [
  { kind: 'scene', label: '场次', icon: 'film', hint: '新建一场戏' },
  { kind: 'board', label: '分镜表', icon: 'table', hint: '绑定到某一场' },
  { kind: 'character', label: '人物', icon: 'user', hint: '谁在戏里' },
  { kind: 'location', label: '地点', icon: 'map-pin', hint: '场景在哪' },
  { kind: 'asset', label: '素材', icon: 'image', hint: '参考图 / 视频 / 音频' },
  { kind: 'previz', label: '预演台', icon: 'stage', hint: '连上分镜，按镜头生成白模预演' },
  { kind: 'console', label: '创作台', icon: 'sparkle', hint: 'AI 帮你写' },
  { kind: 'note', label: '便签', icon: 'sticky', hint: '随手记' },
];

export function AddMenu({ x, y, toWorld, close }: { x: number; y: number; toWorld: (x: number, y: number) => { x: number; y: number }; close: () => void }) {
  const [stage, setStage] = useState<NodeKind | null>(null);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const project = S.project.value!;
  const ep = episode.value!;
  const world = toWorld(x, y);

  // click elsewhere or Escape closes the menu
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pos = { x: Math.min(x, window.innerWidth - 256), y: Math.min(y, window.innerHeight - 380) };

  const place = (id: string) => {
    const box = freeBox(ep, id, world);
    commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: box } }]);
    revealOnCanvas(id, box);
    S.selection.value = [id];
    close();
  };

  const pick = (kind: NodeKind) => {
    if (kind === 'scene') {
      addSceneAt(world);
      close();
    } else if (kind === 'console' || kind === 'note' || kind === 'previz') {
      addSimple(kind, world);
      close();
    } else setStage(kind);
  };

  const list =
    stage === 'board'
      ? ep.scenes.map((id) => ({ id: boardNode(id), label: `第 ${ep.scenes.indexOf(id) + 1} 场 · ${project.scenes[id]?.title || project.scenes[id]?.locationText || '未命名'}`, on: !!ep.layout.nodes[boardNode(id)] }))
      : stage === 'character'
        ? Object.values(project.characters).map((c) => ({ id: characterNode(c.id), label: c.name, on: !!ep.layout.nodes[characterNode(c.id)] }))
        : stage === 'location'
          ? Object.values(project.locations).map((l) => ({ id: locationNode(l.id), label: l.name, on: !!ep.layout.nodes[locationNode(l.id)] }))
          : Object.values(project.assets).map((a) => ({ id: assetNode(a.id), label: a.label || a.name, on: !!ep.layout.nodes[assetNode(a.id)] }));

  const createNew = () => {
    if (stage === 'character') {
      const id = newId('character');
      commit([{ op: 'upsert_character', character: { id, name: '新人物' } }]);
      place(characterNode(id));
    } else if (stage === 'location') {
      const id = newId('location');
      commit([{ op: 'upsert_location', location: { id, name: '新地点' } }]);
      place(locationNode(id));
    }
  };

  const importAndPlace = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = 'image/*,video/*,audio/*,.md,.txt,.json,.csv,.srt';
    input.onchange = async () => {
      const assets = await uploadFiles(Array.from(input.files ?? []));
      if (!assets.length) return;
      const epNow = episode.value;
      if (!epNow) return;
      // each card claims its spot in order, so a batch dropped on one point spreads out
      const nodes: Record<string, NodeBox> = {};
      let first: { id: string; box: NodeBox } | null = null;
      for (const [i, a] of assets.entries()) {
        const nid = assetNode(a.id);
        const box = freeBox(epNow, nid, { x: world.x + i * 20, y: world.y + i * 20 });
        nodes[nid] = box;
        first ??= { id: nid, box };
      }
      commit([{ op: 'set_layout', episodeId: epNow.id, nodes }]);
      if (first) revealOnCanvas(first.id, first.box);
      close();
    };
    input.click();
  };

  return (
    <div ref={ref} class="pop add-menu" style={{ left: pos.x, top: pos.y, width: 250, position: 'fixed' }} onPointerDown={(e) => e.stopPropagation()}>
      {stage ? (
        <>
          <div class="pop-head">
            <button class="icon-btn icon-btn-sm" onClick={() => setStage(null)} title="返回">
              <Icon name="chevron-left" size={14} />
            </button>
            <input class="input" style={{ minHeight: 28, padding: '2px 8px', fontSize: 'var(--text-xs)' }} placeholder="搜索…" value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} autoFocus />
          </div>
          <div class="menu">
            {(stage === 'character' || stage === 'location') && (
              <MenuItem icon="plus" onClick={createNew}>
                新建{stage === 'character' ? '人物' : '地点'}
              </MenuItem>
            )}
            {stage === 'asset' && (
              <MenuItem icon="upload" onClick={() => void importAndPlace()}>
                导入素材…
              </MenuItem>
            )}
            {list
              .filter((i) => i.label.includes(query))
              .map((i) => (
                <button key={i.id} class={`menu-item${i.on ? ' is-on' : ''}`} disabled={i.on} onClick={() => place(i.id)}>
                  <span class="grow ellipsis">{i.label}</span>
                  {i.on && <Icon name="check" size={13} />}
                </button>
              ))}
          </div>
        </>
      ) : (
        <div class="menu">
          {ADD_ITEMS.map((it) => (
            <MenuItem key={it.kind} icon={it.icon} onClick={() => pick(it.kind)}>
              {it.label}
              <span class="hint">{it.hint}</span>
            </MenuItem>
          ))}
        </div>
      )}
    </div>
  );
}
