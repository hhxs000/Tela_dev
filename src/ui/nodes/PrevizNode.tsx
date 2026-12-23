// 预演台 card: an independent canvas card bound to one scene's storyboard by a wire.
// Lists the scene's shots in order; each tile shows the previs still (hover plays the clip), its
// state (未预演 / 排队中 / 建模渲染中 / 已预演 / 已过期 / 失败) and generate / cancel actions.
// Clicking a tile opens the big 预演台 review panel.
import { useState } from 'preact/hooks';
import { failedTaskForShot, openTaskForShot, previzDrift } from '../../core/previz';
import type { NodeBox, PrevizShot, Project, Scene } from '../../core/types';
import { shotSummary, shotsOf } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { Btn, Spinner } from '../chrome/fields';
import { MenuItem, NodeFrame } from '../canvas/CanvasView';
import { S, episode, sceneNo } from '../state/store';
import { cancelPrevizTask, createPrevizTask, previzTasks } from '../state/previz';
import { HoverVideo, ImgThumb, adoptAllFrames, adoptPlan, assetById, shotDisplayNo } from '../components/PrevizShared';
import { PrevizTaskBar, openPrevizStage } from '../components/PrevizStage';

function ShotTile({
  project,
  sceneId,
  scene,
  shotId,
  ps,
}: {
  project: Project;
  sceneId: string;
  scene: Scene;
  shotId: string;
  ps: PrevizShot | undefined;
}) {
  const shot = project.shots[shotId];
  const [hover, setHover] = useState(false);
  if (!shot) return null;
  const firstAsset = ps?.firstFrame ? assetById(project, ps.firstFrame) : undefined;
  const videoAsset = ps?.video ? assetById(project, ps.video) : undefined;
  let order: {
    openTask: ReturnType<typeof openTaskForShot>;
    failedTask: ReturnType<typeof failedTaskForShot>;
    drift: string[];
    showFailure: boolean;
  };
  {
    const tasks = previzTasks.value;
    const openTask = openTaskForShot(tasks, sceneId, shotId);
    const failedTask = !openTask ? failedTaskForShot(tasks, sceneId, shotId) : null;
    const drift = ps ? previzDrift(ps, shot) : [];
    const showFailure = !!failedTask && failedTask.shots[shotId]?.status === 'failed' && (!ps || failedTask.updatedAt > (ps.renderedAt ?? ''));
    order = { openTask, failedTask, drift, showFailure };
  }
  const { openTask, failedTask, drift, showFailure } = order;
  const shotTask = openTask?.shots[shotId];
  const no = shotDisplayNo(project, scene, shotId);
  const open = () => openPrevizStage(sceneId, shotId);
  const generate = () => void createPrevizTask(sceneId, [shotId]);
  const note = shotTask?.message || shotTask?.error || (showFailure ? failedTask?.shots[shotId]?.error || failedTask?.error || '生成失败' : '');

  return (
    <div
      class={`previz-tile${openTask ? ' is-busy' : ''}${hover ? ' is-hover' : ''}`}
      role="button"
      tabIndex={0}
      data-shot={shotId}
      data-shot-no={no}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <div class="previz-tile-media">
        {hover && videoAsset ? (
          <HoverVideo asset={videoAsset} />
        ) : firstAsset ? (
          <ImgThumb asset={firstAsset} class="previz-tile-img" alt="" />
        ) : (
          <span class="previz-tile-placeholder">
            <Icon name="stage" size={22} />
            <span>{ps ? '预演文件缺失' : '未预演'}</span>
          </span>
        )}
        {ps?.video && videoAsset ? <span class="previz-play-badge" title="悬停播放预演视频"><Icon name="video" size={12} /></span> : null}
        {ps?.video && !videoAsset ? <span class="badge bad previz-tile-badge">视频缺失</span> : null}
      </div>
      <div class="previz-tile-main">
        <div class="previz-tile-head">
          <span class="previz-tile-no">{no}</span>
          <span class="previz-tile-visual">{shotSummary(shot)}</span>
        </div>
        <div class="previz-tile-meta">
          <span class="num">{shot.duration} 秒</span>
          {[shot.size, shot.angle, shot.movement].filter(Boolean).join(' · ') || '—'}
        </div>
        <div class="previz-tile-status">
          {openTask ? (
            shotTask?.status === 'working' ? (
              <span class="badge info">
                <Spinner size={11} /> 建模渲染中
              </span>
            ) : (
              <span class="badge info">排队中</span>
            )
          ) : ps ? (
            drift.length ? (
              <span class="badge warn">预演已过期</span>
            ) : (
              <span class="badge ok">已预演</span>
            )
          ) : showFailure ? (
            <span class="badge bad">生成失败</span>
          ) : (
            <span class="badge neutral">未预演</span>
          )}
          {drift.length && !openTask ? <span class="previz-tile-note">镜头改过：{drift.join('、')}</span> : null}
          {note && !openTask ? <span class="previz-tile-note is-err">{note}</span> : null}
          {note && openTask ? <span class="previz-tile-note">{note}</span> : null}
        </div>
        <div class="previz-tile-actions" onClick={(e) => e.stopPropagation()}>
          {openTask ? (
            <Btn sm kind="ghost" onClick={() => void cancelPrevizTask(openTask.id)}>
              取消
            </Btn>
          ) : (
            <Btn sm kind={ps ? 'ghost' : 'outline'} icon="stage" onClick={generate}>
              {ps ? '重新生成' : showFailure ? '重试' : '生成'}
            </Btn>
          )}
        </div>
      </div>
    </div>
  );
}

export function PrevizNode({ id, box }: { id: string; box: NodeBox }) {
  const project = S.project.value!;
  const ep = episode.value!;
  const tasks = previzTasks.value;
  const sceneId = box.sceneId && ep.scenes.includes(box.sceneId) && project.scenes[box.sceneId] ? box.sceneId : null;
  const scene = sceneId ? project.scenes[sceneId] : null;
  const shots = scene ? shotsOf(project, scene) : [];
  const previz = scene?.previz;
  const no = scene ? sceneNo(project, scene.id) : 0;

  const done = shots.filter((s) => !!previz?.shots[s.id]).length;
  const stale = shots.filter((s) => {
    const ps = previz?.shots[s.id];
    return !!ps && previzDrift(ps, s).length > 0;
  }).length;
  const openTasks = sceneId ? tasks.filter((t) => t.sceneId === sceneId && (t.status === 'pending' || t.status === 'active')) : [];
  const missing = shots.filter((s) => !previz?.shots[s.id] && !openTaskForShot(tasks, sceneId ?? '', s.id));
  const adoptable = shots.filter((s) => {
    const ps = previz?.shots[s.id];
    return !!ps && Object.keys(adoptPlan(project, s, ps, 'both').patch).length > 0;
  }).length;

  const generateAll = () => {
    if (!sceneId || !missing.length) return;
    void createPrevizTask(
      sceneId,
      missing.map((s) => s.id),
    );
  };

  const openStage = () => {
    if (!sceneId || !shots.length) return;
    const firstMissing = missing[0] ?? shots[0];
    openPrevizStage(sceneId, firstMissing.id);
  };

  const title = scene ? `预演台 · 第 ${no} 场${scene.title ? ` · ${scene.title}` : ''}` : '预演台';
  const summary = !scene
    ? '把分镜表卡连过来'
    : shots.length
      ? `已预演 ${done}/${shots.length}${stale ? ` · ${stale} 过期` : ''}${openTasks.length ? ` · 任务 ${openTasks.length}` : ''}`
      : '这一场还没有分镜';

  return (
    <NodeFrame
      id={id}
      box={box}
      icon="stage"
      title={title}
      summary={summary}
      menu={
        scene && shots.length ? (
          <MenuItem icon="stage" onClick={openStage}>
            {missing.length ? '打开预演台（下一镜未预演）' : '打开预演台'}
          </MenuItem>
        ) : undefined
      }
      foot={
        scene && adoptable > 0 ? (
          <>
            <span class="meta">白模预演只提供空间 / 运动参考 · {adoptable} 镜可回写首尾帧</span>
            <span class="spacer" style={{ flex: 1 }} />
            <Btn sm kind="ghost" icon="check" onClick={() => void adoptAllFrames(project, scene)}>
              采用本场全部首尾帧
            </Btn>
          </>
        ) : undefined
      }
    >
      {!scene ? (
        <div class="previz-empty">
          <Icon name="stage" size={30} />
          <div class="previz-empty-title">把分镜表卡连过来</div>
          <p class="small muted">从某一场的分镜表卡（或场次卡）右侧圆点拖一条线到这张卡，或从这张卡拖到分镜表卡，即可绑定该场。绑定后这里按镜头 1-1、1-2… 列出分镜，并按描述生成白模预演。</p>
        </div>
      ) : !shots.length ? (
        <div class="previz-empty">
          <Icon name="film" size={28} />
          <div class="previz-empty-title">这一场还没有分镜</div>
          <p class="small muted">先在分镜表里加上镜头，再回来生成白模预演。</p>
        </div>
      ) : (
        <>
          <div class="previz-tools">
            <span class="meta">
              {done}/{shots.length} 镜{stale ? ` · ${stale} 过期` : ''}
            </span>
            <Btn sm kind="primary" icon="stage" disabled={!missing.length} onClick={generateAll}>
              生成未预演{missing.length ? ` (${missing.length})` : ''}
            </Btn>
          </div>
          {openTasks.map((t) => (
            <PrevizTaskBar key={t.id} task={t} />
          ))}
          <div class="previz-tiles">
            {shots.map((s) => (
              <ShotTile key={s.id} project={project} sceneId={sceneId!} scene={scene} shotId={s.id} ps={previz?.shots[s.id]} />
            ))}
          </div>
        </>
      )}
    </NodeFrame>
  );
}
