// Storyboard card: the shots of one scene (or the whole episode). 镜头 mode shows a compact,
// selectable row per Shot; 表格 keeps the complete editable table. The duration cap stays in the header.
import { orderedScenes, totals } from '../../core/selectors';
import type { NodeBox } from '../../core/types';
import { boardNode, nodeKey } from '../../core/layout';
import { Btn } from '../chrome/fields';
import { Popover } from '../chrome/Modal';
import { MenuItem, NodeFrame } from '../canvas/CanvasView';
import { ShotList } from '../components/ShotList';
import { ShotTable } from '../components/ShotTable';
import { boardModes, setBoardMode } from '../state/boardPrefs';
import { S, blockTypes, commit, episode, sceneNo } from '../state/store';
import { fmtSeconds } from '../lib/format';
import { openConsoleModal } from './ConsoleNode';

export function BoardNode({ id, box }: { id: string; box: NodeBox }) {
  const key = nodeKey(id);
  const project = S.project.value!;
  const ep = episode.value!;
  const mode = boardModes.value[id] ?? 'shots';
  const sceneId = key === 'episode' ? null : key;
  const scene = sceneId ? project.scenes[sceneId] : null;
  if (sceneId && !scene) return null;
  const scenes = scene ? [scene] : orderedScenes(project, ep);
  const t = totals(project, scenes, blockTypes());
  const max = project.settings.maxShotSeconds;
  const overShots = scenes.flatMap((s) => s.shots.map((sid) => project.shots[sid]).filter((sh) => sh && sh.duration > max + 1e-6 && sh.duration - max >= 0.5));
  const fixAll = () => commit(overShots.map((sh) => ({ op: 'split_shot', id: sh.id, atSeconds: max })));

  const rebind = (next: string) => {
    commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: null, [boardNode(next)]: { ...box } } }]);
    S.selection.value = [boardNode(next)];
  };

  return (
    <NodeFrame
      id={id}
      box={box}
      icon="table"
      summary={scene ? `${t.shots} 镜 · ${fmtSeconds(t.seconds)} 秒${t.overLimit ? ` · ${t.overLimit} 镜超时` : ''}` : `${scenes.length} 场 · ${t.shots} 镜 · ${fmtSeconds(t.seconds)} 秒`}
      title={scene ? `分镜 · 第 ${sceneNo(project, scene.id)} 场${scene.title ? ` · ${scene.title}` : ''}` : '分镜 · 整集'}
      menu={
        <Popover
          align="right"
          trigger={(open) => (
            <button class="menu-item" onClick={open}>
              换绑其它场次…
            </button>
          )}
        >
          {(close) => (
            <div class="menu">
              {ep.scenes.map((sid, i) => (
                <MenuItem key={sid} on={sid === key} onClick={() => (rebind(sid), close())}>
                  第 {i + 1} 场 · {project.scenes[sid]?.title || project.scenes[sid]?.locationText || '未命名'}
                </MenuItem>
              ))}
            </div>
          )}
        </Popover>
      }
    >
      <div class="board-tools">
        <span class="meta">
          {t.shots} 镜 · {fmtSeconds(t.seconds)} 秒 {t.overLimit > 0 ? <span class="badge bad">{t.overLimit} 镜超过 {max} 秒</span> : <span class="badge info">上限 {max} 秒 / 镜</span>}
        </span>
        <div class="seg-toggle" role="group" aria-label="分镜卡显示方式">
          <button type="button" class={mode === 'shots' ? 'is-on' : ''} aria-pressed={mode === 'shots'} title="镜头模式：缩略图、镜号、描述、秒数、状态" onClick={() => setBoardMode(id, 'shots')}>
            镜头
          </button>
          <button type="button" class={mode === 'table' ? 'is-on' : ''} aria-pressed={mode === 'table'} title="表格模式：完整可编辑分镜表" onClick={() => setBoardMode(id, 'table')}>
            表格
          </button>
        </div>
        {overShots.length > 0 && (
          <Btn sm kind="ghost" icon="scissors" title={`把每个超时镜头在 ${max} 秒处拆成两镜`} onClick={fixAll}>
            一键拆镜
          </Btn>
        )}
        <Btn sm kind="ai" icon="sparkle" onClick={() => openConsoleModal({ skill: 'breakdown', sceneId: sceneId ?? undefined })}>
          AI 拆分镜
        </Btn>
      </div>
      {scenes.map((s) => (
        <div key={s.id} class="board-scene" style={{ marginBottom: 8 }}>
          {!scene && (
            <div class="small muted" style={{ margin: '2px 0 4px', fontWeight: 600 }}>
              第 {sceneNo(project, s.id)} 场 · {[s.setting + '景', s.locationText, s.time].filter(Boolean).join(' · ')}
            </div>
          )}
          {mode === 'shots' ? <ShotList scene={s} /> : <ShotTable scene={s} />}
        </div>
      ))}
    </NodeFrame>
  );
}
