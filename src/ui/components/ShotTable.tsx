// Storyboard table for one scene: one row per generated clip, every cell editable, duration capped.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type { Asset, ColumnDef, Scene, Shot, ShotStatus } from '../../core/types';
import { SHOT_STATUS_LABEL } from '../../core/types';
import { newId } from '../../core/ids';
import { isOverLimit, shotsOf } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { AutoGrow, Btn } from '../chrome/fields';
import { Popover } from '../chrome/Modal';
import { EntityPicker, RefThumb } from './EntityPicker';
import { S, commit, commitLive, flushLive, sceneNo } from '../state/store';
import { selectShot } from '../state/shotSelection';
import { fmtSeconds } from '../lib/format';
import { useThumb } from '../state/assets';
import { scrollRowIntoView } from './shotScroll';

export const STATUS_CUE: Record<ShotStatus, string> = {
  draft: 'var(--faint)',
  ready: 'var(--info)',
  generating: 'var(--warning)',
  done: 'var(--success)',
  rework: 'var(--danger)',
};

const asStyle = (obj: Record<string, string>) => obj as unknown as JSX.CSSProperties;

function SplitForm({ shot, close }: { shot: Shot; close: () => void }) {
  const max = S.project.value!.settings.maxShotSeconds;
  const [at, setAt] = useState(Math.round((Math.min(max, shot.duration / 2) * 10)) / 10);
  return (
    <div class="col" style={{ padding: 8, width: 220 }} onPointerDown={(e) => e.stopPropagation()}>
      <div class="field">
        <label>第一镜多长？（当前 {fmtSeconds(shot.duration)} 秒）</label>
        <input class="input" type="number" step="0.5" min="0.5" max={Math.round((shot.duration - 0.5) * 10) / 10} value={at} onInput={(e) => setAt(Number((e.currentTarget as HTMLInputElement).value))} autoFocus />
      </div>
      <div class="row">
        <span class="muted small">
          {fmtSeconds(at)} 秒 + {fmtSeconds(shot.duration - at)} 秒
        </span>
        <span class="spacer" />
        <Btn sm kind="ghost" onClick={close}>
          取消
        </Btn>
        <Btn
          sm
          kind="primary"
          icon="scissors"
          disabled={!(at >= 0.5 && at <= shot.duration - 0.5)}
          onClick={() => {
            commit([{ op: 'split_shot', id: shot.id, atSeconds: at }]);
            close();
          }}
        >
          拆分
        </Btn>
      </div>
    </div>
  );
}

/** Below 760px the four inline row actions collapse into one always-visible 「⋯」 button whose
 *  menu carries the same handlers and disabled states (the popover portals to <body>, so the
 *  table's scroller cannot clip it). Above 760px this button stays hidden (see nodes.css). */
function RowMore({
  shot,
  index,
  count,
  onMove,
}: {
  shot: Shot;
  index: number;
  count: number;
  onMove: (dir: number) => void;
}) {
  const [stage, setStage] = useState<'menu' | 'split'>('menu');
  return (
    <Popover
      align="right"
      anchorClass="acts-more"
      trigger={(open) => (
        <button class="icon-btn icon-btn-sm" title="镜头操作" onClick={open}>
          <Icon name="more" size={14} />
        </button>
      )}
    >
      {(close) =>
        stage === 'split' ? (
          <SplitForm shot={shot} close={close} />
        ) : (
          <div class="menu">
            <button class="menu-item" onClick={() => setStage('split')}>
              <Icon name="scissors" size={14} /> <span class="grow">拆分镜头</span>
            </button>
            <button class="menu-item" disabled={index === 0} onClick={() => (onMove(-1), close())}>
              <Icon name="arrow-up" size={14} /> <span class="grow">上移</span>
            </button>
            <button class="menu-item" disabled={index === count - 1} onClick={() => (onMove(1), close())}>
              <Icon name="arrow-down" size={14} /> <span class="grow">下移</span>
            </button>
            <div class="menu-sep" />
            <button
              class="menu-item danger"
              onClick={() => {
                commit([{ op: 'remove_shot', id: shot.id }]);
                close();
              }}
            >
              <Icon name="trash" size={14} /> <span class="grow">删除镜头</span>
            </button>
          </div>
        )
      }
    </Popover>
  );
}

export function ShotTable({ scene }: { scene: Scene }) {
  const project = S.project.value!;
  const custom = S.custom.value;
  // "#" is always the leading column; the column with the same id is only meaningful in exports
  const cols = custom.columns.filter((c) => c.on && c.id !== 'no');
  const max = project.settings.maxShotSeconds;
  const shots = shotsOf(project, scene);
  const no = sceneNo(project, scene.id);
  const listId = useMemo(() => `vocab-${scene.id}`, [scene.id]);
  const list = useRef<HTMLDivElement>(null);
  const focus = S.focus.value;

  // arrived here through "jump to shot" (lint report, structure board): scroll the row into view and flash it
  useEffect(() => {
    if (!focus?.shotId || !shots.some((s) => s.id === focus.shotId)) return;
    S.focus.value = null;
    selectShot(focus.shotId);
    const row = list.current?.querySelector<HTMLElement>(`[data-shot="${focus.shotId}"]`);
    scrollRowIntoView(row, 'center');
    row?.classList.remove('flash');
    if (row) {
      void row.offsetWidth;
      row.classList.add('flash');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const patch = (shot: Shot, p: Record<string, unknown>, live = false) =>
    live ? commitLive(`shot:${shot.id}`, [{ op: 'update_shot', id: shot.id, patch: p }]) : commit([{ op: 'update_shot', id: shot.id, patch: p }]);

  const addShot = (after?: Shot) => {
    const id = newId('shot');
    commit([{ op: 'add_shot', sceneId: scene.id, afterShotId: after?.id, shot: { id, size: '中景', movement: '固定', duration: max, visual: '' } }]);
  };

  const move = (shot: Shot, i: number, dir: number) => {
    const neighbour = shots[i + dir];
    if (!neighbour) return;
    commit([{ op: 'move_shot', id: shot.id, afterShotId: dir < 0 ? (shots[i - 2]?.id ?? null) : neighbour.id }]);
  };

  const cell = (c: ColumnDef, shot: Shot): JSX.Element => {
    switch (c.id) {
      case 'duration': {
        const over = isOverLimit(project, shot);
        return (
          <div class={`dur${over ? ' is-over' : ''}`} title={over ? `超过上限 ${max} 秒：点右侧剪刀拆成两镜` : `上限 ${max} 秒`}>
            <input type="number" step="0.5" min="0.5" value={shot.duration} onInput={(e) => patch(shot, { duration: Number((e.currentTarget as HTMLInputElement).value) }, true)} onBlur={() => flushLive()} />
            <span class="unit">秒</span>
            <span class="bar">
              <i style={asStyle({ '--w': `${Math.min(100, (shot.duration / max) * 100)}%` })} />
            </span>
          </div>
        );
      }
      case 'size':
      case 'angle':
      case 'movement':
      case 'transition':
        return <input class="cell" list={listId} value={shot[c.id]} placeholder="—" onInput={(e) => patch(shot, { [c.id]: (e.currentTarget as HTMLInputElement).value }, true)} onBlur={() => flushLive()} />;
      case 'visual':
      case 'dialogue':
      case 'sfx':
      case 'music':
      case 'notes':
      case 'prompt':
        return (
          <AutoGrow
            class="cell"
            value={shot[c.id]}
            minHeight={24}
            placeholder={c.id === 'visual' ? '镜头里看到什么…' : c.id === 'dialogue' ? '台词 / 旁白' : ''}
            onInput={(text) => patch(shot, { [c.id]: text }, true)}
            onBlur={() => flushLive()}
          />
        );
      case 'refs':
        return (
          <div class="ref-chips" onClick={(e) => e.stopPropagation()}>
            {shot.refs.map((id) => (
              <button key={id} class="ref-chip" style={{ padding: 0, background: 'transparent' }} title={`${S.project.value!.characters[id]?.name ?? S.project.value!.locations[id]?.name ?? S.project.value!.assets[id]?.label ?? ''}（点击移除）`} onClick={() => patch(shot, { refs: shot.refs.filter((x) => x !== id) })}>
                <RefThumb id={id} />
              </button>
            ))}
            <Popover
              trigger={(open) => (
                <button class="ref-chip is-add" title="添加参考（人物 / 地点 / 素材）" onClick={open}>
                  <Icon name="plus" size={12} />
                </button>
              )}
            >
              {() => <EntityPicker kinds={['character', 'location', 'asset']} value={shot.refs} onChange={(v) => patch(shot, { refs: v })} />}
            </Popover>
          </div>
        );
      case 'firstFrame': {
        const asset = shot.firstFrame ? project.assets[shot.firstFrame] : undefined;
        return <FrameCell asset={asset} onPick={(id) => patch(shot, { firstFrame: id })} />;
      }
      case 'status':
        return (
          <select class="status-select" style={asStyle({ '--cue': STATUS_CUE[shot.status] })} value={shot.status} onChange={(e) => patch(shot, { status: (e.currentTarget as HTMLSelectElement).value })} onClick={(e) => e.stopPropagation()}>
            {(Object.keys(SHOT_STATUS_LABEL) as ShotStatus[]).map((s) => (
              <option key={s} value={s}>
                {SHOT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        );
      default:
        return <span />;
    }
  };

  return (
    <div ref={list} class="shots-wrap" onClick={(e) => e.stopPropagation()}>
      <table class="shots">
        <thead>
          <tr>
            <th class="col-no">#</th>
            {cols.map((c) => (
              <th key={c.id} style={{ width: c.width }}>
                {c.label}
              </th>
            ))}
            <th class="col-acts" aria-label="操作" />
          </tr>
        </thead>
        <tbody>
          {shots.map((shot, i) => (
            <tr
              key={shot.id}
              data-shot={shot.id}
              class={`${isOverLimit(project, shot) ? 'is-over' : ''}${S.selectedShotId.value === shot.id ? ' is-selected' : ''}`}
              onClick={(e) => {
                const t = e.target as Element;
                if (t.closest('input, textarea, select, button, a, .pop')) return;
                selectShot(shot.id);
              }}
            >
              <td class="col-no">
                {no}-{i + 1}
              </td>
              {cols.map((c) => (
                <td key={c.id} class={`col-${c.id}`}>
                  {cell(c, shot)}
                </td>
              ))}
              <td class="col-acts" style={{ whiteSpace: 'nowrap' }}>
                <div class="row-acts">
                  <Popover
                    trigger={(open) => (
                      <button class="icon-btn icon-btn-sm" title="拆成两镜" onClick={open}>
                        <Icon name="scissors" size={12} />
                      </button>
                    )}
                  >
                    {(close) => <SplitForm shot={shot} close={close} />}
                  </Popover>
                  <button class="icon-btn icon-btn-sm" title="上移" disabled={i === 0} onClick={() => move(shot, i, -1)}>
                    <Icon name="arrow-up" size={12} />
                  </button>
                  <button class="icon-btn icon-btn-sm" title="下移" disabled={i === shots.length - 1} onClick={() => move(shot, i, 1)}>
                    <Icon name="arrow-down" size={12} />
                  </button>
                  <button class="icon-btn icon-btn-sm danger" title="删除镜头" onClick={() => commit([{ op: 'remove_shot', id: shot.id }])}>
                    <Icon name="x" size={12} />
                  </button>
                </div>
                <RowMore shot={shot} index={i} count={shots.length} onMove={(dir) => move(shot, i, dir)} />
              </td>
            </tr>
          ))}
          <tr>
            <td colSpan={cols.length + 2}>
              <Btn sm kind="ghost" icon="plus" onClick={() => addShot(shots[shots.length - 1])}>
                镜头
              </Btn>
            </td>
          </tr>
        </tbody>
      </table>
      <datalist id={listId}>
        {[...custom.vocab.sizes, ...custom.vocab.angles, ...custom.vocab.movements, ...custom.vocab.transitions].map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
    </div>
  );
}

function FrameCell({ asset, onPick }: { asset: Asset | undefined; onPick: (id: string) => void }) {
  const image = asset && asset.kind === 'image' ? (S.project.value!.assets[asset.id] ?? undefined) : undefined;
  const { url } = useThumb(image);
  return (
    <Popover
      trigger={(open) => (
        <button class="frame-chip" title={asset ? '首帧参考图（点击更换）' : '选一张图作首帧'} onClick={open}>
          {url ? <img src={url} alt="" /> : <Icon name="image" size={13} />}
        </button>
      )}
    >
      {() => <EntityPicker kinds={['asset']} imagesOnly value={asset?.id ?? ''} onChange={(v) => onPick(v as string)} />}
    </Popover>
  );
}
