// Scene building blocks: heading fields, cast row and the block editor (shared by the scene card and the script page).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type { Block, Scene } from '../../core/types';
import { newId } from '../../core/ids';
import { castOf, locationName } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { AutoGrow } from '../chrome/fields';
import { Popover } from '../chrome/Modal';
import { MenuItem } from '../canvas/CanvasView';
import { EntityPicker } from '../components/EntityPicker';
import { cueStyle } from '../lib/ink';
import { S, blockDef, blockTypes, commit, commitLive, episode, flushLive } from '../state/store';

const TAGS = ['闪回', '梦境', '回忆', '想象', '序章', '尾声'];

// ---------------------------------------------------------------------------
// heading: 内/外 · 地点 · 时间 · 标签
// ---------------------------------------------------------------------------

export function SceneMeta({ scene }: { scene: Scene }) {
  const vocab = S.custom.value.vocab;
  const patch = (p: Record<string, unknown>) => commit([{ op: 'update_scene', id: scene.id, patch: p }]);
  const loc = locationName(S.project.value!, scene);
  return (
    <div class="scene-meta">
      <Popover
        trigger={(open) => (
          <button class="meta-btn" onClick={open} title="内景 / 外景">
            {scene.setting}景 <Icon name="chevron-down" size={11} />
          </button>
        )}
      >
        {(close) => (
          <div class="menu">
            {(['内', '外', '内外'] as const).map((s) => (
              <MenuItem key={s} on={scene.setting === s} onClick={() => (patch({ setting: s }), close())}>
                {s}景
              </MenuItem>
            ))}
          </div>
        )}
      </Popover>
      <Popover
        trigger={(open) => (
          <button class={`meta-btn meta-loc${loc ? '' : ' is-empty'}`} onClick={open} title="地点（可从设定库选择，或直接输入）">
            <Icon name="map-pin" size={11} /> <span class="ellipsis">{loc || '地点…'}</span>
          </button>
        )}
      >
        {(close) => (
          <EntityPicker
            kinds={['location']}
            value={scene.locationId ?? ''}
            allowFree
            onChange={(v) => {
              const id = v as string;
              patch(id ? { locationId: id, locationText: S.project.value!.locations[id]?.name ?? '' } : { locationId: '', locationText: '' });
              if (id) close();
            }}
            onFree={(text) => (patch({ locationId: '', locationText: text }), close())}
          />
        )}
      </Popover>
      <Popover
        trigger={(open) => (
          <button class="meta-btn" onClick={open} title="时间">
            {scene.time || '时间'} <Icon name="chevron-down" size={11} />
          </button>
        )}
      >
        {(close) => (
          <div class="menu">
            {vocab.times.map((t) => (
              <MenuItem key={t} on={scene.time === t} onClick={() => (patch({ time: t }), close())}>
                {t}
              </MenuItem>
            ))}
          </div>
        )}
      </Popover>
      <Popover
        trigger={(open) => (
          <button class={`meta-btn${scene.tag ? '' : ' is-empty'}`} onClick={open} title="标签：闪回 / 梦境 …">
            <span class="ellipsis">{scene.tag || '标签'}</span>
          </button>
        )}
      >
        {(close) => (
          <div class="menu">
            {TAGS.map((t) => (
              <MenuItem key={t} on={scene.tag === t} onClick={() => (patch({ tag: t }), close())}>
                {t}
              </MenuItem>
            ))}
            <div class="menu-sep" />
            <MenuItem icon="x" onClick={() => (patch({ tag: '' }), close())}>
              清除标签
            </MenuItem>
          </div>
        )}
      </Popover>
    </div>
  );
}

/** One-line synopsis (the AI reads it when writing or revising the scene). */
export function SceneTextFields({ scene }: { scene: Scene }) {
  return (
    <input
      class="synopsis"
      placeholder="一句话：这场戏发生了什么（AI 会用到）"
      value={scene.synopsis}
      onInput={(e) => commitLive(`scene:${scene.id}:synopsis`, [{ op: 'update_scene', id: scene.id, patch: { synopsis: (e.currentTarget as HTMLInputElement).value } }])}
      onBlur={() => flushLive()}
    />
  );
}

export function CastRow({ scene }: { scene: Scene }) {
  const project = S.project.value!;
  const cast = castOf(project, scene);
  return (
    <div class="scene-cast">
      {cast.map((id) => {
        const c = project.characters[id];
        const explicit = scene.cast.includes(id);
        return (
          <span key={id} class="row" style={{ gap: 2 }}>
            <span class="avatar">{c.name.slice(0, 1)}</span>
            <span class="name">{c.name}</span>
            {explicit && (
              <button
                class="x"
                title="从本场人物里移除"
                onClick={() => commit([{ op: 'update_scene', id: scene.id, patch: { cast: scene.cast.filter((x) => x !== id) } }])}
              >
                <Icon name="x" size={10} />
              </button>
            )}
          </span>
        );
      })}
      <Popover
        trigger={(open) => (
          <button class="chip" onClick={open} title="添加本场人物">
            <Icon name="plus" size={11} /> 人物
          </button>
        )}
      >
        {() => <EntityPicker kinds={['character']} value={scene.cast} onChange={(v) => commit([{ op: 'update_scene', id: scene.id, patch: { cast: v } }], { history: false })} />}
      </Popover>
    </div>
  );
}

// ---------------------------------------------------------------------------
// block editor
// ---------------------------------------------------------------------------

const smartType = (block: Block): string => (blockDef(block.type)?.kind === 'dialogue' ? 'dialogue' : 'action');
const isTypingTarget = (e: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) => (e.target as Element).tagName === 'TEXTAREA';

/** Insert a new block and put the cursor in it. `atEnd` appends; otherwise it goes right after `after` (or to the very start). */
export function addBlockTo(sceneId: string, after: Block | null, atEnd = true): string {
  const id = newId('block');
  const type = after ? smartType(after) : 'action';
  commit([
    {
      op: 'add_block',
      sceneId,
      ...(atEnd ? {} : { afterBlockId: after?.id ?? null }),
      block: { id, type, ...(type === 'dialogue' && after?.speaker ? { speaker: after.speaker } : {}) },
    },
  ]);
  S.focus.value = { episodeId: episode.value!.id, sceneId, blockId: id, nonce: Date.now() };
  return id;
}

export function BlockEditor({ sceneId, page }: { sceneId: string; page?: boolean }) {
  const project = S.project.value!;
  const scene = project.scenes[sceneId];
  const types = blockTypes();
  const list = useRef<HTMLDivElement>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const focus = S.focus.value;

  useEffect(() => {
    if (!focus || focus.sceneId !== sceneId || !focus.blockId) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-block="${focus.blockId}"]`);
    if (!el) return;
    S.focus.value = null;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.classList.remove('is-highlight');
    void el.offsetWidth;
    el.classList.add('is-highlight');
    el.querySelector<HTMLTextAreaElement>('textarea.block-text')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  if (!scene) return null;

  const patchBlock = (block: Block, patch: Record<string, unknown>, live = false) => {
    const ops = [{ op: 'update_block', id: block.id, patch }];
    if (live) commitLive(`blk:${block.id}`, ops);
    else commit(ops);
  };

  const addBlock = (after: Block | null, atEnd = true) => addBlockTo(sceneId, after, atEnd);

  const cycleType = (block: Block, dir: number) => {
    const i = types.findIndex((t) => t.id === block.type);
    patchBlock(block, { type: types[(i + dir + types.length) % types.length].id });
  };

  /** swap with the neighbour (one operation: "place me right after X", or at the very start) */
  const moveBlock = (block: Block, index: number, dir: number) => {
    const last = scene.blocks.length - 1;
    if (dir < 0 ? index === 0 : index === last) return;
    commit([{ op: 'move_block', id: block.id, afterBlockId: dir < 0 ? (scene.blocks[index - 2]?.id ?? null) : scene.blocks[index + 1].id }]);
    S.focus.value = { episodeId: episode.value!.id, sceneId, blockId: block.id, nonce: Date.now() };
  };

  const onKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>, block: Block, index: number) => {
    if (!isTypingTarget(e) || e.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      addBlock(block, false);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      cycleType(block, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Backspace' && !block.text) {
      e.preventDefault();
      flushLive();
      commit([{ op: 'remove_block', id: block.id }]);
      const prev = scene.blocks[index - 1] ?? scene.blocks[index + 1];
      if (prev) S.focus.value = { episodeId: episode.value!.id, sceneId, blockId: prev.id, nonce: Date.now() };
      else addBlock(null);
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveBlock(block, index, e.key === 'ArrowUp' ? -1 : 1);
    }
  };

  const dragOver = (e: JSX.TargetedDragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    const row = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const before = (e.clientY - row.top) / row.height < 0.5;
    setDropAt(before ? index : index + 1);
  };

  const drop = () => {
    const from = scene.blocks.findIndex((b) => b.id === dragId);
    let to = dropAt;
    setDragId(null);
    setDropAt(null);
    if (!dragId || from < 0 || to == null) return;
    if (to > from) to--;
    if (to === from) return;
    const anchor = to === 0 ? null : scene.blocks[to - 1].id;
    commit([{ op: 'move_block', id: dragId, afterBlockId: anchor }]);
  };

  return (
    <div
      ref={list}
      class="blocks"
      onDragOver={(e) => {
        if (dragId) e.preventDefault();
      }}
      onDrop={drop}
      onDragEnd={() => (setDragId(null), setDropAt(null))}
    >
      {scene.blocks.map((block, index) => {
        const def = blockDef(block.type);
        const kind = def?.kind ?? 'action';
        const cue = def?.color ?? 'var(--faint)';
        const speaker = block.speaker ? project.characters[block.speaker]?.name : block.speakerLabel;
        const dialogue = kind === 'dialogue';
        return (
          <div
            key={block.id}
            data-block={block.id}
            class={`block${dialogue ? ' is-dialogue' : ''}${page ? ' is-page' : ''}${dropAt === index ? ' is-drop-before' : ''}`}
            style={cueStyle(cue)}
            draggable={dragId === block.id}
            onDragStart={(e) => {
              if (e.dataTransfer) {
                e.dataTransfer.setData('text/plain', block.id);
                e.dataTransfer.effectAllowed = 'move';
              }
            }}
            onDragOver={(e) => dragOver(e, index)}
            onDragLeave={() => setDropAt(null)}
          >
            {!dialogue && (
              <span
                class="grip"
                title="拖动排序"
                onPointerDown={() => setDragId(block.id)}
                onClick={() => setDragId(null)}
              >
                <Icon name="grip" size={12} />
              </span>
            )}
            <Popover
              anchorClass="a-tag"
              trigger={(open) => (
                <button class="tag" onClick={open} title="换一种积木 (Tab)">
                  {def?.label ?? block.type}
                </button>
              )}
            >
              {(close) => (
                <div class="menu" style={{ minWidth: 200 }}>
                  {types.map((t) => (
                    <MenuItem key={t.id} on={t.id === block.type} onClick={() => (patchBlock(block, { type: t.id }), close())}>
                      {/* the capsule the block will wear */}
                      <span class="tag" style={cueStyle(t.color)}>
                        {t.label}
                      </span>
                      {t.hint && <small>{t.hint}</small>}
                    </MenuItem>
                  ))}
                </div>
              )}
            </Popover>
            {dialogue && (
              <>
                <Popover
                  anchorClass="a-speaker"
                  trigger={(open) => (
                    <button class={`speaker${speaker ? '' : ' is-empty'}`} onClick={open} title="谁在说">
                      {speaker || '谁在说…'}
                    </button>
                  )}
                >
                  {(close) => (
                    <EntityPicker
                      kinds={['character']}
                      value={block.speaker ?? ''}
                      allowFree
                      onChange={(v) => patchBlock(block, { speaker: v as string, speakerLabel: '' })}
                      onFree={(text) => (patchBlock(block, { speaker: '', speakerLabel: text }), close())}
                    />
                  )}
                </Popover>
                <input
                  class="aside"
                  placeholder="括注 / 情绪"
                  value={block.aside ?? ''}
                  onInput={(e) => patchBlock(block, { aside: (e.currentTarget as HTMLInputElement).value }, true)}
                  onBlur={() => flushLive()}
                />
              </>
            )}
            <AutoGrow
              class="block-text"
              value={block.text}
              placeholder={dialogue ? '台词…' : def?.hint ?? ''}
              minHeight={22}
              // on a card a long block stands three lines tall; the full-page editor shows it whole
              clamp={page ? undefined : 3}
              onKeyDown={(e) => onKeyDown(e, block, index)}
              onInput={(text) => patchBlock(block, { text }, true)}
              onBlur={() => flushLive()}
            />
            <div class="acts">
              <button class="icon-btn icon-btn-sm" title="在下面加一块 (Enter)" onClick={() => addBlock(block, false)}>
                <Icon name="plus" size={13} />
              </button>
              <Popover
                trigger={(open) => (
                  <button class="icon-btn icon-btn-sm" onClick={open} title="更多">
                    <Icon name="more" size={13} />
                  </button>
                )}
              >
                {(close) => (
                  <div class="menu">
                    <MenuItem icon="arrow-up" onClick={() => (moveBlock(block, index, -1), close())}>
                      上移
                    </MenuItem>
                    <MenuItem icon="arrow-down" onClick={() => (moveBlock(block, index, 1), close())}>
                      下移
                    </MenuItem>
                    <MenuItem icon="sticky" onClick={() => (patchBlock(block, { note: block.note ? '' : '备注：' }), close())}>
                      {block.note ? '去掉备注' : '加备注（不导出）'}
                    </MenuItem>
                    <div class="menu-sep" />
                    <MenuItem icon="trash" danger onClick={() => (commit([{ op: 'remove_block', id: block.id }]), close())}>
                      删除这块
                    </MenuItem>
                  </div>
                )}
              </Popover>
            </div>
            {block.note && (
              <AutoGrow
                class="block-note"
                style={{ gridColumn: '1 / -1' }}
                value={block.note}
                placeholder="备注（只给自己看）"
                minHeight={20}
                onInput={(text) => patchBlock(block, { note: text }, true)}
                onBlur={() => flushLive()}
              />
            )}
          </div>
        );
      })}
      {scene.blocks.length === 0 && <div class="blocks-empty" onClick={() => addBlock(null)}>这场还没有内容，点这里写第一行</div>}
    </div>
  );
}
