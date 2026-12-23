// 预演台 shared bits: frame thumbnails, lazy hover video, shot numbering, and the "adopt keyframes
// into the shot" flow (preview old → new, confirm overwrite, write via update_shot).
import type { Asset, PrevizShot, Project, Scene, Shot } from '../../core/types';
import { shotsOf } from '../../core/selectors';
import { confirmDialog } from '../chrome/Modal';
import { toast } from '../chrome/Toast';
import { Icon } from '../chrome/icons';
import { commit } from '../state/store';
import { useFullUrl, useThumb } from '../state/assets';

export type FrameWhich = 'first' | 'last' | 'both';

export function assetById(project: Project, id: string | undefined): Asset | undefined {
  return id ? project.assets[id] : undefined;
}

export function frameLabel(project: Project, id: string | undefined): string {
  if (!id) return '（空）';
  const a = project.assets[id];
  return a ? a.label || a.name : '（素材已删除）';
}

/** 3-1 style shot number inside a scene (sceneNo is 1-based). */
export function shotDisplayNo(project: Project, scene: Scene | undefined, shotId: string): string {
  if (!scene) return shotId;
  const ep = project.episodes.find((e) => e.scenes.includes(scene.id));
  const sceneNo = ep ? ep.scenes.indexOf(scene.id) + 1 : 0;
  const i = scene.shots.indexOf(shotId);
  return i >= 0 ? `${sceneNo}-${i + 1}` : shotId;
}

export function ImgThumb({ asset, alt, class: cls }: { asset: Asset | undefined; alt?: string; class?: string }) {
  const image = asset && asset.kind === 'image' ? asset : undefined;
  const { url, error } = useThumb(image);
  if (!image) return null;
  if (url) return <img class={cls} src={url} alt={alt ?? ''} />;
  if (error) {
    return (
      <span class="previz-missing">
        <Icon name="alert" size={14} /> 文件缺失
      </span>
    );
  }
  return <span class="spin" />;
}

/** The video is only fetched / decoded while the tile is hovered (mounted on demand). */
export function HoverVideo({ asset }: { asset: Asset }) {
  const { url, error } = useFullUrl(asset.kind === 'video' ? asset : undefined);
  if (url) return <video class="previz-hover-video" src={url} muted loop autoPlay playsInline preload="auto" />;
  if (error) return <span class="previz-missing"><Icon name="alert" size={14} /> 视频不可用</span>;
  return null;
}

export interface AdoptPlan {
  patch: Record<string, string>;
  overwrites: { label: string; oldLabel: string; newLabel: string }[];
  missing: string[];
  unchanged: string[];
}

export function adoptPlan(project: Project, shot: Shot, ps: PrevizShot, which: FrameWhich): AdoptPlan {
  const plan: AdoptPlan = { patch: {}, overwrites: [], missing: [], unchanged: [] };
  const keys: ('first' | 'last')[] = which === 'both' ? ['first', 'last'] : [which];
  for (const key of keys) {
    const label = key === 'first' ? '首帧' : '尾帧';
    const field = key === 'first' ? 'firstFrame' : 'lastFrame';
    const next = ps[field];
    if (!next || !project.assets[next]) {
      plan.missing.push(label);
      continue;
    }
    const current = shot[field];
    if (current === next) {
      plan.unchanged.push(label);
      continue;
    }
    plan.patch[field] = next;
    if (current) {
      plan.overwrites.push({ label, oldLabel: frameLabel(project, current), newLabel: frameLabel(project, next) });
    }
  }
  return plan;
}

function overwriteList(items: { label: string; oldLabel: string; newLabel: string }[]) {
  return (
    <div class="previz-confirm-list">
      {items.map((o, i) => (
        <div key={i} class="previz-confirm-row">
          <span class="previz-confirm-tag">{o.label}</span>
          <span class="previz-confirm-old">{o.oldLabel}</span>
          <span class="previz-confirm-arrow">→</span>
          <span class="previz-confirm-new">{o.newLabel}</span>
        </div>
      ))}
    </div>
  );
}

/** Adopt first / last / both previz stills into a shot, asking before overwriting existing frames. */
export async function adoptFrames(project: Project, shot: Shot, ps: PrevizShot | undefined, which: FrameWhich): Promise<boolean> {
  if (!ps) {
    toast('这一镜还没有预演，先点「生成预演」');
    return false;
  }
  const plan = adoptPlan(project, shot, ps, which);
  if (!Object.keys(plan.patch).length) {
    if (plan.missing.length) toast(`这一镜没有可用的${plan.missing.join(' / ')}`);
    else toast(`这一镜已经用的是这一版预演的${plan.unchanged.join(' / ')}`);
    return false;
  }
  if (plan.overwrites.length) {
    const ok = await confirmDialog({
      title: '覆盖镜头已有的首尾帧？',
      body: (
        <div class="confirm-body">
          <p>这一镜已经有首尾帧，采用预演关键帧会把它们替换掉：</p>
          {overwriteList(plan.overwrites)}
          <p class="small muted">原素材文件不会删除，仍留在素材库里。</p>
        </div>
      ),
      okLabel: '覆盖并采用',
    });
    if (!ok) return false;
  }
  const changes = commit([{ op: 'update_shot', id: shot.id, patch: plan.patch }]);
  if (!changes) return false;
  toast(`已采用预演${Object.keys(plan.patch).map((k) => (k === 'firstFrame' ? '首帧' : '尾帧')).join('、')}`);
  return true;
}

/** Adopt every shot's previz keyframes in a scene at once; lists overwrites before touching anything. */
export async function adoptAllFrames(project: Project, scene: Scene): Promise<void> {
  const ep = project.episodes.find((e) => e.scenes.includes(scene.id));
  const sceneNo = ep ? ep.scenes.indexOf(scene.id) + 1 : 0;
  const shots = shotsOf(project, scene);
  const ops: unknown[] = [];
  const overwrites: { shotNo: string; label: string; oldLabel: string; newLabel: string }[] = [];
  shots.forEach((shot, i) => {
    const ps = scene.previz?.shots[shot.id];
    if (!ps) return;
    const plan = adoptPlan(project, shot, ps, 'both');
    if (!Object.keys(plan.patch).length) return;
    ops.push({ op: 'update_shot', id: shot.id, patch: plan.patch });
    for (const o of plan.overwrites) overwrites.push({ shotNo: `${sceneNo}-${i + 1}`, ...o });
  });
  if (!ops.length) {
    toast('没有可采用的预演首尾帧');
    return;
  }
  if (overwrites.length) {
    const ok = await confirmDialog({
      title: `覆盖 ${overwrites.length} 个已有首尾帧？`,
      body: (
        <div class="confirm-body">
          <p>将采用 {ops.length} 个镜头的预演首尾帧，其中这些已有帧会被覆盖：</p>
          <div class="previz-confirm-list">
            {overwrites.slice(0, 8).map((o, i) => (
              <div key={i} class="previz-confirm-row">
                <span class="previz-confirm-tag">
                  {o.shotNo} {o.label}
                </span>
                <span class="previz-confirm-old">{o.oldLabel}</span>
                <span class="previz-confirm-arrow">→</span>
                <span class="previz-confirm-new">{o.newLabel}</span>
              </div>
            ))}
            {overwrites.length > 8 && <div class="small muted">…另有 {overwrites.length - 8} 处</div>}
          </div>
          <p class="small muted">原素材文件不会删除，仍留在素材库里。</p>
        </div>
      ),
      okLabel: '覆盖并采用',
    });
    if (!ok) return;
  }
  const changes = commit(ops);
  if (changes) toast(`已采用 ${ops.length} 个镜头的预演首尾帧`);
}
