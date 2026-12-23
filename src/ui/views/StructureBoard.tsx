// 结构板: index cards per scene, laid out under the beats of a story framework.
import { useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { castOf, estimateSceneSeconds, locationName, orderedScenes, shotsOf } from '../../core/selectors';
import type { FrameworkDef, Scene } from '../../core/types';
import { Icon } from '../chrome/icons';
import { Btn, Select } from '../chrome/fields';
import { confirmDialog } from '../chrome/Modal';
import { toneStyle } from '../lib/ink';
import { fmtSeconds } from '../lib/format';
import { S, addEpisode, blockTypes, commit, episode, sceneNo } from '../state/store';

function useDragOrder(sceneIds: string[]) {
  const [dragNo, setDragNo] = useState<number | null>(null);
  const [dropNo, setDropNo] = useState<number | null>(null);
  const onOver = (e: JSX.TargetedDragEvent<HTMLElement>, index: number) => {
    if (dragNo == null) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    setDropNo(e.clientY - r.top < r.height / 2 ? index : index + 1);
  };
  const onDrop = () => {
    const from = dragNo;
    const to = dropNo; // an insert position in the current order (before card `to`, after card `to-1`)
    setDragNo(null);
    setDropNo(null);
    if (from == null || to == null) return;
    // dropped straight onto itself (its top or bottom edge) — nothing would change
    if (to === from || to === from + 1) return;
    commit([{ op: 'move_scene', id: sceneIds[from], afterSceneId: to === 0 ? null : sceneIds[to - 1] }]);
  };
  return { dragNo, dropNo, setDragNo, setDropNo, onOver, onDrop };
}

/** Spread scenes over the beats by where each scene's midpoint falls on the runtime axis. */
function lanesFor(fw: FrameworkDef, scenes: Scene[], seconds: number[]): Scene[][] {
  const lanes: Scene[][] = fw.beats.map(() => []);
  const bounds: number[] = [];
  let acc = 0;
  for (const b of fw.beats) {
    acc += b.percent;
    bounds.push(acc);
  }
  const unit = seconds.map((s) => s || 1);
  const total = unit.reduce((a, b) => a + b, 0) || 1;
  let cum = 0;
  scenes.forEach((scene, i) => {
    const mid = ((cum + unit[i] / 2) / total) * 100;
    cum += unit[i];
    let lane = bounds.findIndex((b) => mid <= b);
    if (lane < 0) lane = lanes.length - 1;
    lanes[lane].push(scene);
  });
  return lanes;
}

export function StructureBoard() {
  const project = S.project.value;
  const ep = episode.value;
  const frameworks = S.custom.value.frameworks;
  const [fwId, setFwId] = useState(frameworks[0]?.id ?? '');
  const scenes = project && ep ? orderedScenes(project, ep) : [];
  const order = useDragOrder(scenes.map((s) => s.id));
  if (!project || !ep) return null;
  const fw = frameworks.find((f) => f.id === fwId) ?? frameworks[0];
  const types = blockTypes();
  const seconds = scenes.map((s) => estimateSceneSeconds(project, s, types));
  const total = seconds.reduce((a, b) => a + b, 0);
  const lanes = fw ? lanesFor(fw, scenes, seconds) : [];
  const target = project.settings.targetSeconds || total || 60;

  const applyFramework = async () => {
    if (!fw) return;
    if (scenes.length) {
      await confirmDialog({
        title: '套用结构模板',
        body: `本集已经有 ${scenes.length} 场戏。套用「${fw.label}」只会按节拍把现有场次归栏显示，不会改动剧本内容。`,
        okLabel: '知道了',
        cancelLabel: '关闭',
      });
      return;
    }
    const ops = fw.beats.map((b) => ({ op: 'add_scene' as const, episodeId: ep.id, scene: { title: b.name, synopsis: b.hint, blocks: [] } }));
    commit(ops);
  };

  return (
    <div class="page page-wide">
      <div class="page-head">
        <h1 class="page-title">结构板</h1>
        <p class="page-desc">每一列是一个节拍，按本集时长比例分宽。拖动卡片调整场次顺序；点卡片进剧本页细改。</p>
        <div class="page-actions">
          {project.episodes.map((e, i) => (
            <button key={e.id} class={`chip chip-selectable${e.id === ep.id ? ' is-on' : ''}`} onClick={() => (S.episodeId.value = e.id)} title={e.title}>
              {e.title || `第 ${i + 1} 集`}
            </button>
          ))}
          <button class="chip" title="加一集：新建并切换过去" onClick={addEpisode}>
            <Icon name="plus" size={12} /> 加一集
          </button>
        </div>
      </div>
      <div class="card">
        <div class="card-body row wrap" style={{ gap: 10 }}>
          <span class="small muted">结构模板</span>
          <Select aria-label="结构模板" style={{ width: 'auto', minWidth: 180 }} value={fw?.id ?? ''} options={frameworks.map((f) => ({ value: f.id, label: f.label }))} onChange={setFwId} />
          <span class="small muted grow ellipsis">{fw?.description}</span>
          <Btn kind="soft" icon="grid" onClick={() => void applyFramework()} disabled={!fw}>
            套用到本集
          </Btn>
        </div>
      </div>
      {fw && (
        <div class="lanes" onDragEnd={() => (order.setDragNo(null), order.setDropNo(null))}>
          {fw.beats.map((beat, li) => (
            <section key={beat.name} class="lane" style={{ '--lane-grow': Math.max(14, beat.percent) } as JSX.CSSProperties}>
              <header class="lane-head">
                <div class="row">
                  <b>{beat.name}</b>
                  <span class="spacer" />
                  <span class="small muted num">
                    {beat.percent}% · ≈ {Math.round((beat.percent / 100) * target)} 秒
                  </span>
                </div>
                <div class="small faint">{beat.hint}</div>
              </header>
              <div class="lane-body">
                {lanes[li].map((scene) => {
                  const index = scenes.indexOf(scene);
                  const shots = shotsOf(project, scene);
                  const cast = castOf(project, scene);
                  return (
                    <article
                      key={scene.id}
                      class={`beat-card${order.dragNo === index ? ' is-dragging' : ''}${order.dropNo === index ? ' is-drop-before' : ''}`}
                      /* the whole card starts the drag (the grip is the visual cue); a native drag
                         keeps its own movement threshold, so buttons and the card's click still work */
                      draggable
                      onDragStart={(e: JSX.TargetedDragEvent<HTMLElement>) => {
                        order.setDragNo(index);
                        if (e.dataTransfer) {
                          e.dataTransfer.setData('text/plain', scene.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }
                      }}
                      onDragOver={(e: JSX.TargetedDragEvent<HTMLElement>) => order.onOver(e, index)}
                      onDrop={(e: JSX.TargetedDragEvent<HTMLElement>) => {
                        e.preventDefault();
                        order.onDrop();
                      }}
                      onClick={() => {
                        S.focus.value = { episodeId: ep.id, sceneId: scene.id, nonce: Date.now() };
                        S.view.value = 'script';
                      }}
                    >
                      <div class="row">
                        <span class="beat-no">{sceneNo(project, scene.id)}</span>
                        <b class="grow ellipsis">{scene.title || [scene.setting + '景', locationName(project, scene)].filter(Boolean).join(' · ') || '未命名'}</b>
                        <span class="grip" title="拖动排序">
                          <Icon name="grip" size={13} />
                        </span>
                      </div>
                      <div class="small muted">{[scene.setting + '景', locationName(project, scene), scene.time, scene.tag].filter(Boolean).join(' · ')}</div>
                      {scene.synopsis && <div class="small faint truncate-2">{scene.synopsis}</div>}
                      <div class="row small muted" style={{ marginTop: 4 }}>
                        <span class="num">{fmtSeconds(seconds[index])} 秒</span>
                        <span>·</span>
                        <span>{shots.length} 镜</span>
                        {shots.length === 0 && <span class="badge warn">未拆分镜</span>}
                        <span class="spacer" />
                        {cast.slice(0, 3).map((id) => (
                          <span key={id} class="avatar" style={toneStyle('character', { width: 20, height: 20, fontSize: 12 })} title={project.characters[id]?.name}>
                            {project.characters[id]?.name.slice(0, 1)}
                          </span>
                        ))}
                      </div>
                    </article>
                  );
                })}
                {lanes[li].length === 0 && <div class="lane-empty">还没有场次</div>}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
