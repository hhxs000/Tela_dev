// 分镜大表: every shot of the episode, grouped by scene, with the duration budget on top.
import { newId } from '../../core/ids';
import { sceneNode } from '../../core/layout';
import { durationLabel, estimateSceneSeconds, isOverLimit, orderedScenes, shotsOf } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { Bar, Btn } from '../chrome/fields';
import { ShotTable } from '../components/ShotTable';
import { S, blockTypes, commit, episode, sceneNo } from '../state/store';
import { fmtSeconds } from '../lib/format';
import { openConsoleModal } from '../nodes/ConsoleNode';
import { openExportDialog } from './dialogs';

export function BoardTableView() {
  const project = S.project.value;
  const ep = episode.value;
  if (!project || !ep) return null;
  const scenes = orderedScenes(project, ep);
  const types = blockTypes();
  const settings = project.settings;
  const shots = scenes.flatMap((s) => shotsOf(project, s));
  const seconds = shots.reduce((n, s) => n + s.duration, 0);
  const over = shots.filter((s) => isOverLimit(project, s)).length;
  const unbroken = scenes.filter((s) => !s.shots.length);
  const max = settings.targetSeconds || seconds || 1;

  return (
    <div class="page page-wide">
      <div class="page-head">
        <h1 class="page-title">分镜表</h1>
        <p class="page-desc">
          一个镜头 = 一段 AI 生成的视频。单镜上限 {settings.maxShotSeconds} 秒，超过会标红；点剪刀把一镜拆成两镜。
        </p>
        <div class="page-actions">
          {unbroken.length > 0 && (
            <Btn kind="ai" icon="sparkle" onClick={() => openConsoleModal({ skill: 'breakdown', sceneId: unbroken[0].id })}>
              AI 拆分镜（还有 {unbroken.length} 场未拆）
            </Btn>
          )}
          <Btn kind="primary" icon="download" onClick={openExportDialog}>
            导出
          </Btn>
        </div>
      </div>
      <div class="card">
        <div class="card-body row wrap" style={{ flexWrap: 'wrap' }}>
          <span class="num" style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>
            {durationLabel(seconds)}
          </span>
          <span class="small muted">
            {shots.length} 个镜头 · 目标 {settings.targetSeconds ? durationLabel(settings.targetSeconds) : '未设定'} · 画幅 {settings.aspect}
          </span>
          <span style={{ flex: 1, minWidth: 160, display: 'inline-flex' }}>
            <Bar value={seconds} max={max} over={!!settings.targetSeconds && seconds > settings.targetSeconds} />
          </span>
          {over > 0 && <span class="badge bad">{over} 镜超过 {settings.maxShotSeconds} 秒</span>}
        </div>
      </div>
      {scenes.map((scene) => {
        const list = shotsOf(project, scene);
        const secs = list.length ? estimateSceneSeconds(project, scene, types) : 0;
        return (
          <section key={scene.id} class="card">
            <div class="card-head">
              <span class="badge neutral">第 {sceneNo(project, scene.id)} 场</span>
              <h3>
                {[scene.title || scene.setting + '景', scene.locationText, scene.time].filter(Boolean).join(' · ')}
              </h3>
              <span class="small muted num">
                {list.length} 镜 · {fmtSeconds(secs)} 秒
              </span>
              <button class="icon-btn icon-btn-sm" title="在画布上查看" onClick={() => (S.canvasCommand.value = { type: 'focus', nodeId: sceneNode(scene.id) }, (S.view.value = 'canvas'))}>
                <Icon name="layers" size={14} />
              </button>
            </div>
            <div style={{ overflow: 'auto', padding: '0 8px 8px' }}>
              {list.length ? (
                <ShotTable scene={scene} />
              ) : (
                <div class="empty" style={{ margin: 8 }}>
                  这场还没有分镜
                  <div class="row">
                    <Btn sm kind="ai" icon="sparkle" onClick={() => openConsoleModal({ skill: 'breakdown', sceneId: scene.id })}>
                      AI 拆分镜
                    </Btn>
                    <Btn sm kind="outline" icon="plus" onClick={() => commit([{ op: 'add_shot', sceneId: scene.id, shot: { id: newId('shot'), size: '中景', movement: '固定', duration: settings.maxShotSeconds } }])}>
                      手动加镜头
                    </Btn>
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
