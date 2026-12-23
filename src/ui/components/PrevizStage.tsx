// 预演台大面板: opened from a shot tile on the previz card. Big previs video + shot metadata +
// first/last frame comparison and "adopt" actions, plus the task status / generate buttons.
import { useState } from 'preact/hooks';
import { failedTaskForShot, openTaskForShot, previzDrift } from '../../core/previz';
import type { Asset } from '../../core/types';
import type { PrevizTask } from '../../core/previz';
import { shotSummary, shotsOf } from '../../core/selectors';
import { pushModal } from '../chrome/Modal';
import { Icon } from '../chrome/icons';
import { Btn, Spinner } from '../chrome/fields';
import { S, episode, sceneNo } from '../state/store';
import { useFullUrl } from '../state/assets';
import {
  cancelPrevizTask,
  copyPrevizInstruction,
  createPrevizTask,
  previzHandoffs,
  previzTasks,
  sendPrevizInstruction,
} from '../state/previz';
import { adoptFrames, assetById, ImgThumb, shotDisplayNo } from './PrevizShared';

function localStamp(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function StageVideo({ asset }: { asset: Asset }) {
  const { url, error } = useFullUrl(asset.kind === 'video' ? asset : undefined);
  if (url) return <video key={asset.id} class="previz-video-el" src={url} controls loop autoPlay playsInline preload="metadata" />;
  if (error) {
    return (
      <div class="previz-video-empty">
        <Icon name="alert" size={24} />
        <span>预演视频不可用：{error}</span>
      </div>
    );
  }
  return (
    <div class="previz-video-empty">
      <Spinner size={20} />
    </div>
  );
}

/** Status line + the hand-off hint for an open task (instruction shown when the host cannot take it). */
export function PrevizTaskBar({ task, shotId }: { task: PrevizTask; shotId?: string }) {
  const handoff = previzHandoffs.value[task.id];
  const shotTask = shotId ? task.shots[shotId] : undefined;
  const working = shotTask?.status === 'working';
  const msg = shotTask?.message || task.message || '';
  return (
    <div class="previz-taskbar">
      <div class="previz-taskbar-line">
        {task.status === 'pending' ? <Icon name="clock" size={13} /> : <Spinner size={12} />}
        <span>
          {task.status === 'pending' ? '排队中' : working ? 'ZCode 建模渲染中' : 'ZCode 处理中'}
          {msg ? ` · ${msg}` : ''}
        </span>
      </div>
      {handoff?.state === 'sent' && <div class="small muted">已把指令发到 ZCode 对话，等它处理；完成后这里会自动刷新。</div>}
      {handoff?.state === 'sending' && <div class="small muted">正在把指令发给 ZCode…</div>}
      {(handoff?.state === 'manual' || !handoff) && (
        <div class="previz-handoff">
          <div class="small muted">{handoff?.state === 'manual' ? '没能自动发到对话：复制指令，粘贴到右下角 ZCode 对话发送。' : '任务在等 ZCode 处理：'}</div>
          <pre class="previz-instruction">{handoff?.text ?? '点「发给 ZCode」重试发送，或复制指令到对话。'}</pre>
          <div class="row wrap">
            <Btn sm kind="primary" icon="sparkle" onClick={() => void sendPrevizInstruction(task)}>
              发给 ZCode
            </Btn>
            <Btn sm icon="copy" onClick={() => void copyPrevizInstruction(task)}>
              复制指令
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

export function PrevizStage({ sceneId, initialShotId }: { sceneId: string; initialShotId?: string }) {
  const project = S.project.value;
  const ep = episode.value;
  const tasks = previzTasks.value;
  void tasks;
  const [picked, setPicked] = useState<string | null>(initialShotId ?? null);
  if (!project || !ep) return null;
  const scene = project.scenes[sceneId];
  if (!scene) return <div class="previz-stage-empty">这一场已经被删除。</div>;
  const shots = shotsOf(project, scene);
  if (!shots.length) return <div class="previz-stage-empty">这一场还没有分镜。先在分镜表里加上镜头，再回来生成预演。</div>;
  let idx = picked ? shots.findIndex((s) => s.id === picked) : 0;
  if (idx < 0) idx = 0;
  const shot = shots[idx];
  const ps = scene.previz?.shots[shot.id];
  const openTask = openTaskForShot(tasks, sceneId, shot.id);
  const failedTask = !openTask ? failedTaskForShot(tasks, sceneId, shot.id) : null;
  const failedShot = failedTask?.shots[shot.id];
  const drift = ps ? previzDrift(ps, shot) : [];
  const videoAsset = ps?.video ? assetById(project, ps.video) : undefined;
  const firstAsset = ps?.firstFrame ? assetById(project, ps.firstFrame) : undefined;
  const lastAsset = ps?.lastFrame ? assetById(project, ps.lastFrame) : undefined;
  const firstAdopted = !!ps?.firstFrame && shot.firstFrame === ps.firstFrame;
  const lastAdopted = !!ps?.lastFrame && shot.lastFrame === ps.lastFrame;
  const no = shotDisplayNo(project, scene, shot.id);
  const showFailure = failedTask && failedShot?.status === 'failed' && (!ps || (failedTask.updatedAt > (ps.renderedAt ?? '')));

  const generate = () => void createPrevizTask(sceneId, [shot.id]);

  return (
    <div class="previz-stage">
      <div class="previz-stage-bar">
        <div class="previz-stage-nav">
          <Btn sm kind="ghost" title="上一镜" disabled={idx <= 0} onClick={() => setPicked(shots[idx - 1].id)}>
            上一镜
          </Btn>
          <span class="previz-stage-no">
            {no} · {idx + 1} / {shots.length}
          </span>
          <Btn sm kind="ghost" title="下一镜" disabled={idx >= shots.length - 1} onClick={() => setPicked(shots[idx + 1].id)}>
            下一镜
          </Btn>
        </div>
        <div class="previz-stage-title">
          预演 · 第 {sceneNo(project, scene.id)} 场{scene.title ? ` · ${scene.title}` : ''}
        </div>
        <div class="previz-stage-badges">
          {openTask ? (
            <span class="badge info">{openTask.status === 'pending' ? '排队中' : '生成中'}</span>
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
        </div>
      </div>

      <div class="previz-stage-main">
        <div class="previz-video">
          {videoAsset ? (
            <StageVideo asset={videoAsset} />
          ) : ps?.firstFrame && firstAsset ? (
            <div class="previz-video-empty">
              <ImgThumb asset={firstAsset} class="previz-video-still" alt="首帧" />
              <span class="small muted">这一镜没有预演视频，显示的是首帧</span>
            </div>
          ) : (
            <div class="previz-video-empty">
              <Icon name="stage" size={40} />
              <div>{ps ? '预演文件缺失' : '这一镜还没有预演'}</div>
              <div class="small muted previz-video-desc">{shotSummary(shot)}</div>
              {!openTask && (
                <Btn sm kind="primary" icon="stage" onClick={generate}>
                  生成预演
                </Btn>
              )}
            </div>
          )}
          {ps?.video && !videoAsset && (
            <div class="previz-missing-bar">
              <Icon name="alert" size={14} /> 预演视频素材已被删除
            </div>
          )}
        </div>

        <aside class="previz-info">
          <div class="previz-info-title">
            镜头 {no}
            {ps?.renderedAt && <span class="small muted">更新于 {localStamp(ps.renderedAt)}</span>}
          </div>
          <dl class="previz-meta-list">
            <div>
              <dt>景别</dt>
              <dd>{shot.size || '—'}</dd>
            </div>
            <div>
              <dt>角度</dt>
              <dd>{shot.angle || '—'}</dd>
            </div>
            <div>
              <dt>运镜</dt>
              <dd>{shot.movement || '—'}</dd>
            </div>
            <div>
              <dt>时长</dt>
              <dd>{shot.duration} 秒</dd>
            </div>
            <div>
              <dt>画面</dt>
              <dd>{shot.visual || '—'}</dd>
            </div>
            {ps?.lens ? (
              <div>
                <dt>镜头焦距</dt>
                <dd>{ps.lens} mm</dd>
              </div>
            ) : null}
            {ps?.actors?.length ? (
              <div>
                <dt>演员占位</dt>
                <dd>{ps.actors.map((a) => a.name).join('、')}</dd>
              </div>
            ) : null}
            {ps && (ps.cameraKeys?.length || ps.targetKeys?.length) ? (
              <div>
                <dt>机位关键帧</dt>
                <dd>
                  {ps.cameraKeys?.length ?? 0} 个位置 · {ps.targetKeys?.length ?? 0} 个目标
                </dd>
              </div>
            ) : null}
          </dl>
          {drift.length > 0 && (
            <div class="callout warn previz-drift">
              预演已过期：镜头改过{drift.join('、')}，这版预演是按旧描述生成的。可以点「重新生成」。
            </div>
          )}
          {showFailure && failedShot && (
            <div class="callout danger">上一次生成失败：{failedShot.error || failedTask.error || '原因未知'}</div>
          )}
          {openTask && <PrevizTaskBar task={openTask} shotId={shot.id} />}
          <div class="row wrap previz-info-actions">
            {openTask ? (
              <Btn sm kind="outline" onClick={() => void cancelPrevizTask(openTask.id)}>
                取消任务
              </Btn>
            ) : (
              <Btn sm kind="primary" icon="stage" onClick={generate}>
                {ps ? '重新生成' : '生成预演'}
              </Btn>
            )}
            <span class="small muted">由 ZCode 按分镜描述建模、Blender 渲染</span>
          </div>
        </aside>
      </div>

      <div class="previz-frames">
        <div class="previz-frame">
          <div class="previz-frame-head">
            <span>首帧</span>
            {firstAdopted ? <span class="badge ok">已采用</span> : ps?.firstFrame ? <span class="badge neutral">未采用</span> : null}
          </div>
          <div class="previz-frame-img">
            {firstAsset ? <ImgThumb asset={firstAsset} alt="首帧" /> : <span class="muted small">{ps ? '首帧缺失' : '未生成'}</span>}
          </div>
          <div class="previz-frame-foot small muted">当前镜头首帧：{shot.firstFrame ? (project.assets[shot.firstFrame]?.label || project.assets[shot.firstFrame]?.name || '（素材已删除）') : '（空）'}</div>
        </div>
        <div class="previz-frame">
          <div class="previz-frame-head">
            <span>尾帧</span>
            {lastAdopted ? <span class="badge ok">已采用</span> : ps?.lastFrame ? <span class="badge neutral">未采用</span> : null}
          </div>
          <div class="previz-frame-img">
            {lastAsset ? <ImgThumb asset={lastAsset} alt="尾帧" /> : <span class="muted small">{ps ? '尾帧缺失' : '未生成'}</span>}
          </div>
          <div class="previz-frame-foot small muted">当前镜头尾帧：{shot.lastFrame ? (project.assets[shot.lastFrame]?.label || project.assets[shot.lastFrame]?.name || '（素材已删除）') : '（空）'}</div>
        </div>
        <div class="previz-frame-actions">
          <div class="previz-frame-actions-title">采用为首尾帧</div>
          <div class="small muted">写回该镜头的首帧 / 尾帧（生成视频时使用）；覆盖已有帧前会确认。</div>
          <div class="row wrap">
            <Btn sm kind="outline" disabled={!firstAsset} onClick={() => void adoptFrames(project, shot, ps, 'first')}>
              用首帧
            </Btn>
            <Btn sm kind="outline" disabled={!lastAsset} onClick={() => void adoptFrames(project, shot, ps, 'last')}>
              用尾帧
            </Btn>
            <Btn sm kind="primary" disabled={!firstAsset && !lastAsset} onClick={() => void adoptFrames(project, shot, ps, 'both')}>
              首尾帧都用
            </Btn>
          </div>
          {ps?.files && (ps.files.firstFrame || ps.files.lastFrame) ? (
            <div class="small muted previz-frame-files">
              源文件：{ps.files.firstFrame || '—'}
              {ps.files.lastFrame ? ` · ${ps.files.lastFrame}` : ''}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function openPrevizStage(sceneId: string, shotId?: string): void {
  pushModal({
    title: '预演台',
    size: 'xl',
    render: () => ({ body: <PrevizStage sceneId={sceneId} initialShotId={shotId} /> }),
  });
}
