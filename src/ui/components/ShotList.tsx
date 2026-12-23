// 镜头模式: the compact rows inside a board card. One row per Shot — the very same project.shots
// record the table edits — with a first-frame thumbnail, shot number, short visual line, seconds
// and status. Clicking a row selects that shot; it never scrolls horizontally and creates no nodes.
import { useEffect, useRef } from 'preact/hooks';
import type { JSX } from 'preact';
import { newId } from '../../core/ids';
import { isOverLimit, shotSummary, shotsOf } from '../../core/selectors';
import { SHOT_STATUS_LABEL, type Scene, type Shot, type ShotStatus } from '../../core/types';
import { Icon } from '../chrome/icons';
import { Btn } from '../chrome/fields';
import { S, commit, sceneNo } from '../state/store';
import { selectShot } from '../state/shotSelection';
import { fmtSeconds } from '../lib/format';
import { useThumb } from '../state/assets';
import { STATUS_CUE } from './ShotTable';
import { scrollRowIntoView } from './shotScroll';

const asStyle = (obj: Record<string, string>) => obj as unknown as JSX.CSSProperties;

function ShotThumb({ shot }: { shot: Shot }) {
  const project = S.project.value!;
  const asset = shot.firstFrame ? project.assets[shot.firstFrame] : undefined;
  const image = asset && asset.kind === 'image' ? asset : undefined;
  const { url } = useThumb(image);
  return (
    <span class="shot-thumb" aria-hidden="true">
      {url ? (
        <img src={url} alt="" />
      ) : (
        <span class="shot-thumb-empty">
          <Icon name={shot.firstFrame ? 'image' : 'plus'} size={14} />
          <span>{shot.firstFrame ? '首帧不可用' : '缺首帧'}</span>
        </span>
      )}
    </span>
  );
}

export function ShotList({ scene }: { scene: Scene }) {
  const project = S.project.value!;
  const shots = shotsOf(project, scene);
  const no = sceneNo(project, scene.id);
  const max = project.settings.maxShotSeconds;
  const list = useRef<HTMLDivElement>(null);
  const focus = S.focus.value;
  const selectedId = S.selectedShotId.value;

  // arrived here through "jump to shot" (lint report, panel 定位): scroll the row into view and flash it
  useEffect(() => {
    if (!focus?.shotId || !shots.some((s) => s.id === focus.shotId)) return;
    S.focus.value = null;
    const row = list.current?.querySelector<HTMLElement>(`[data-shot="${focus.shotId}"]`);
    scrollRowIntoView(row, 'center');
    if (row) {
      row.classList.remove('flash');
      void row.offsetWidth;
      row.classList.add('flash');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  // switching back to 镜头 mode (or returning to the canvas) keeps the picked row in view
  useEffect(() => {
    if (!selectedId || !shots.some((s) => s.id === selectedId)) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-shot="${selectedId}"]`);
    scrollRowIntoView(row, 'nearest');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const addShot = () => {
    const id = newId('shot');
    commit([{ op: 'add_shot', sceneId: scene.id, afterShotId: shots[shots.length - 1]?.id, shot: { id, size: '中景', movement: '固定', duration: max, visual: '' } }]);
    selectShot(id);
  };

  return (
    <div ref={list} class="shot-list" onClick={(e) => e.stopPropagation()}>
      {shots.map((shot, i) => {
        const selected = selectedId === shot.id;
        const over = isOverLimit(project, shot);
        return (
          <button
            key={shot.id}
            type="button"
            class={`shot-row${selected ? ' is-selected' : ''}${over ? ' is-over' : ''}`}
            data-shot={shot.id}
            data-shot-no={`${no}-${i + 1}`}
            aria-pressed={selected}
            onClick={() => selectShot(shot.id)}
          >
            <ShotThumb shot={shot} />
            <span class="shot-row-main">
              <span class="shot-row-head">
                <span class="shot-row-no">{no}-{i + 1}</span>
                <span class="shot-row-title">{shotSummary(shot)}</span>
              </span>
              <span class="shot-row-meta">
                <span class="shot-row-dur num">{fmtSeconds(shot.duration)} 秒</span>
                {shot.movement && <span class="shot-row-move">{shot.movement}</span>}
                <span class="shot-row-tags">
                  <span class={`shot-status is-${shot.status}`} style={asStyle({ '--cue': STATUS_CUE[shot.status as ShotStatus] })}>
                    {SHOT_STATUS_LABEL[shot.status]}
                  </span>
                  {over && <span class="badge bad">超时</span>}
                  {!shot.firstFrame && <span class="badge warn">缺首帧</span>}
                </span>
              </span>
            </span>
          </button>
        );
      })}
      <div class="shot-list-foot">
        {!shots.length && <span class="small muted">这场还没有分镜</span>}
        <Btn sm kind="ghost" icon="plus" onClick={addShot}>
          镜头
        </Btn>
      </div>
    </div>
  );
}
