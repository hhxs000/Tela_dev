// 单镜制作面板: opens on the canvas while one shot is selected. Wide screens dock it on the right
// (closable, clear of the host chat reserve and the dock); below 800px the same content becomes a
// full-width detail with 返回画布 (styles in nodes.css). Round 04 adds the ZCode proposal card:
// review old → new, first frame / duration / aspect / final prompt, choose 仅本次 (default) or
// 写回分镜, or 忽略. Accepting never starts generation.
import { useEffect, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { shotSummary } from '../../core/selectors';
import { SHOT_STATUS_LABEL, type Project, type ShotStatus } from '../../core/types';
import { Icon } from '../chrome/icons';
import { Btn } from '../chrome/fields';
import { toast, errorMessage } from '../chrome/Toast';
import { Popover } from '../chrome/Modal';
import { EntityPicker } from './EntityPicker';
import { STATUS_CUE } from './ShotTable';
import { S, adoptServerWrite, commit, episode, sceneNo, whenSaved } from '../state/store';
import { locateShot, selectShot, selectedShot } from '../state/shotSelection';
import { proposal, draft, pollProposalNow } from '../state/proposalSync';
import { openEnvView, probeEnv } from '../state/env';
import { viewId } from '../state/selectionSync';
import { hostReserve } from '../state/canvasPrefs';
import { fmtSeconds } from '../lib/format';
import { call } from '../lib/transport';
import { useThumb } from '../state/assets';

const asStyle = (obj: Record<string, string>) => obj as unknown as JSX.CSSProperties;

function aspectCss(aspect: string): string {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect);
  return m ? `${m[1]} / ${m[2]}` : '16 / 9';
}

function frameLine(frame: { label?: string; name?: string; available?: boolean } | null): string {
  if (!frame) return '没有首帧';
  return `${frame.label ?? frame.name ?? '未命名'}${frame.available === false ? '（素材文件缺失）' : ''}`;
}

export function ShotPanel() {
  const project = S.project.value;
  const ep = episode.value;
  const sel = selectedShot.value;
  const shotId = S.selectedShotId.value;
  const pending = proposal.value;
  const accepted = draft.value;
  const [scope, setScope] = useState<'once' | 'write'>('once');
  const [busy, setBusy] = useState(false);
  const [genBusy, setGenBusy] = useState(false);

  // a new proposal always starts on the safe default: 仅本次
  const pendingId = pending?.id ?? '';
  useEffect(() => {
    setScope('once');
  }, [pendingId]);

  // leaving the episode / deleting the shot / replacing the project makes the old pick invalid
  useEffect(() => {
    if (!shotId) return;
    const info = selectedShot.value;
    if (!info || !ep || info.episodeId !== ep.id) S.selectedShotId.value = null;
  }, [shotId, ep?.id, project]);

  const asset = sel && project && sel.shot.firstFrame ? project.assets[sel.shot.firstFrame] : undefined;
  const image = asset && asset.kind === 'image' ? asset : undefined;
  const { url } = useThumb(image);
  const review = pending?.preview ?? accepted?.preview ?? null;
  const reviewFrameAsset = project && review?.firstFrameId ? project.assets[review.firstFrameId] : undefined;
  const { url: reviewFrameUrl } = useThumb(reviewFrameAsset);

  if (!project || !ep || !sel) return null;

  const { shot, scene } = sel;
  const pref = hostReserve.value;
  const hostH = pref.enabled ? pref.height : 0;
  const sceneTitle = `第 ${sceneNo(project, scene.id)} 场${scene.title ? ` · ${scene.title}` : ''}`;
  const meta = [shot.size, shot.angle, shot.movement].filter(Boolean).join(' · ') || '—';
  const episodeIndex = project.episodes.indexOf(ep) + 1;
  const refText = `镜头 ${sel.no}（第 ${episodeIndex} 集「${ep.title}」· 第 ${sceneNo(project, scene.id)} 场${scene.title ? `「${scene.title}」` : ''}）·《${project.title}》`;

  const pickFrame = (value: string | string[]) => {
    const id = typeof value === 'string' ? value : '';
    commit([{ op: 'update_shot', id: shot.id, patch: { firstFrame: id } }]);
  };

  const copyRef = () => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(refText)
        .then(() => toast(`已复制镜头引用：镜头 ${sel.no}`))
        .catch(() => toast(`复制失败，当前镜头是 ${sel.no}`, 'err'));
    } else {
      toast(`当前镜头：${refText}`);
    }
  };

  const acceptProposal = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await whenSaved();
      const res = await call<{ scope: 'once' | 'write'; project?: Project; changes?: string[] }>('proposal.accept', {
        viewId: viewId(),
        proposalId: pending.id,
        shotId: pending.shotId,
        scope,
      });
      if (res.scope === 'write' && res.project) {
        adoptServerWrite(res.project);
        toast('已写回分镜（可以撤销）；没有启动生成');
      } else {
        toast('已用作本次输入（仅本次），原分镜没有改动');
      }
      await pollProposalNow();
    } catch (e) {
      toast(errorMessage(e), 'err');
      await pollProposalNow();
    } finally {
      setBusy(false);
    }
  };

  const dismissProposal = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await call('proposal.dismiss', { viewId: viewId(), proposalId: pending.id });
      toast('已忽略提案，分镜没有改动');
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
      await pollProposalNow();
    }
  };

  const clearDraft = async () => {
    if (!accepted) return;
    try {
      await call('proposal.clearDraft', { viewId: viewId(), shotId: accepted.shotId });
      toast('已取消本次修改');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
    await pollProposalNow();
  };

  const mockPropose = async () => {
    try {
      await call('proposal.mockCreate', { shotId: shot.id });
      await pollProposalNow();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  // round 05: the first 生成 click checks the environment; not ready → the 环境与模型 page.
  // Nothing here submits a task or starts a model — real generation arrives in later rounds.
  const checkBeforeGenerate = async () => {
    if (genBusy) return;
    setGenBusy(true);
    try {
      const report = await probeEnv();
      if (!report || !report.ready) {
        openEnvView({ fromShotNo: sel.no });
        return;
      }
      if (!shot.firstFrame) {
        toast('环境已就绪；这一镜还没有首帧，请先选择首帧');
        return;
      }
      toast('环境已就绪；真正的出片流程会在后续步骤接入，现在不会启动任务');
    } finally {
      setGenBusy(false);
    }
  };

  const changedNote = pending?.changedSinceProposed ?? accepted?.changedSinceAccepted ?? false;
  const isMock = S.transport?.mode === 'mock';

  return (
    <aside
      class={`shot-panel${isMock ? ' is-mock' : ''}`}
      aria-label="单镜制作面板"
      data-shot-panel={shot.id}
      data-shot-panel-no={sel.no}
      style={asStyle({ '--shot-panel-host': `${hostH}px` })}
      onPointerDown={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <header class="shot-panel-head">
        <button class="btn btn-ghost btn-sm shot-panel-back" title="返回画布" aria-label="返回画布" onClick={() => selectShot(null)}>
          <Icon name="chevron-left" size={15} />
          返回画布
        </button>
        <div class="shot-panel-title">
          <span class="shot-panel-eyebrow">当前镜头</span>
          <h2>
            <span class="shot-panel-no">{sel.no}</span>{' '}
            <span class="shot-panel-name">{shotSummary(shot)}</span>
          </h2>
        </div>
        <button class="icon-btn shot-panel-close" title="关闭制作面板" aria-label="关闭制作面板" onClick={() => selectShot(null)}>
          <Icon name="x" size={16} />
        </button>
      </header>

      <div class="shot-panel-body">
        {pending && (
          <section class="proposal-card" data-proposal-id={pending.id} data-proposal-shot={pending.shotId} aria-label="ZCode 提案">
            <div class="proposal-head">
              <span class="proposal-tag">
                <Icon name="sparkle" size={13} /> ZCode 提案
              </span>
              <span class="proposal-scope-chip">{scope === 'once' ? '仅本次（默认）' : '写回分镜'}</span>
            </div>
            <p class="proposal-summary">{pending.summary}</p>
            <ul class="proposal-changes">
              {pending.changes.map((c) => (
                <li key={c.field} data-proposal-field={c.field}>
                  <span class="proposal-field">{c.label}</span>
                  <span class="proposal-old">{c.oldText}</span>
                  <Icon name="arrow-right" size={12} class="proposal-arrow" />
                  <span class="proposal-new">{c.newText}</span>
                </li>
              ))}
            </ul>
            <div class="proposal-review">
              <div class="shot-panel-label">本次将送出</div>
              <div class="shot-fact">
                <span>首帧</span>
                <b class="proposal-frame">
                  {reviewFrameUrl && pending.firstFrame && <img src={reviewFrameUrl} alt="" />}
                  {frameLine(pending.firstFrame)}
                </b>
              </div>
              <div class="shot-fact">
                <span>时长 / 画幅</span>
                <b class="num">
                  {pending.preview.duration} 秒 · {pending.preview.aspect}
                  {pending.preview.durationOverLimit ? `（超过单镜上限 ${pending.preview.maxShotSeconds} 秒）` : ''}
                </b>
              </div>
              <div class="shot-panel-label proposal-prompt-label">
                最终提示词 <span class="muted small">（{pending.preview.promptSource === 'manual' ? '手写提示词' : '按模板组合'}）</span>
              </div>
              <p class="shot-panel-text proposal-prompt" data-proposal-prompt>
                {pending.preview.finalPrompt || '（空）'}
              </p>
            </div>
            <div class="proposal-scope" role="radiogroup" aria-label="提案应用范围">
              <button
                type="button"
                role="radio"
                aria-checked={scope === 'once'}
                class={`proposal-opt${scope === 'once' ? ' is-on' : ''}`}
                data-proposal-scope="once"
                onClick={() => setScope('once')}
              >
                仅本次
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={scope === 'write'}
                class={`proposal-opt${scope === 'write' ? ' is-on' : ''}`}
                data-proposal-scope="write"
                onClick={() => setScope('write')}
              >
                写回分镜
              </button>
            </div>
            <p class="proposal-hint">
              {scope === 'once' ? '仅本次：不改原分镜，只作为这一镜本次生成的输入。' : '写回分镜：修改这一镜的字段（可以撤销）。'}
              接受提案不会启动生成。
            </p>
            <div class="proposal-actions">
              <Btn sm kind="primary" data-proposal-accept disabled={busy} onClick={() => void acceptProposal()}>
                {scope === 'once' ? '用作本次输入' : '写回分镜'}
              </Btn>
              <Btn sm kind="ghost" data-proposal-dismiss disabled={busy} onClick={() => void dismissProposal()}>
                忽略
              </Btn>
            </div>
            {pending.changedSinceProposed && <p class="small muted proposal-note">提案生成后工程其他内容有改动；上面是按最新工程算出的本次输入。</p>}
          </section>
        )}

        {accepted && !pending && (
          <section class="proposal-card is-draft" data-draft-id={accepted.id} data-draft-shot={accepted.shotId} aria-label="本次输入">
            <div class="proposal-head">
              <span class="proposal-tag">
                <Icon name="check" size={13} /> 本次输入已采用提案
              </span>
              <span class="proposal-scope-chip">仅本次</span>
            </div>
            <p class="proposal-summary">{accepted.summary}</p>
            <ul class="proposal-changes">
              {accepted.changes.map((c) => (
                <li key={c.field} data-draft-field={c.field}>
                  <span class="proposal-field">{c.label}</span>
                  <span class="proposal-old">{c.oldText}</span>
                  <Icon name="arrow-right" size={12} class="proposal-arrow" />
                  <span class="proposal-new">{c.newText}</span>
                </li>
              ))}
            </ul>
            <div class="proposal-review">
              <div class="shot-panel-label">本次将送出</div>
              <div class="shot-fact">
                <span>首帧</span>
                <b class="proposal-frame">
                  {reviewFrameUrl && accepted.firstFrame && <img src={reviewFrameUrl} alt="" />}
                  {frameLine(accepted.firstFrame)}
                </b>
              </div>
              <div class="shot-fact">
                <span>时长 / 画幅</span>
                <b class="num">
                  {accepted.preview.duration} 秒 · {accepted.preview.aspect}
                  {accepted.preview.durationOverLimit ? `（超过单镜上限 ${accepted.preview.maxShotSeconds} 秒）` : ''}
                </b>
              </div>
              <div class="shot-panel-label proposal-prompt-label">
                最终提示词 <span class="muted small">（{accepted.preview.promptSource === 'manual' ? '手写提示词' : '按模板组合'}）</span>
              </div>
              <p class="shot-panel-text proposal-prompt" data-draft-prompt>
                {accepted.preview.finalPrompt || '（空）'}
              </p>
            </div>
            <p class="proposal-hint">仅本次：原分镜没有改动，也没有启动生成。</p>
            <div class="proposal-actions">
              <Btn sm kind="ghost" data-draft-clear onClick={() => void clearDraft()}>
                取消本次修改
              </Btn>
            </div>
            {changedNote && <p class="small muted proposal-note">接受后工程其他内容有改动；上面是按最新工程算出的本次输入。</p>}
          </section>
        )}

        <section class="shot-panel-section">
          <div class="shot-panel-label">首帧</div>
          <div class="shot-preview" style={{ aspectRatio: aspectCss(project.settings.aspect) }}>
            {url ? (
              <img src={url} alt={`${sel.no} 首帧`} />
            ) : (
              <div class="shot-preview-empty">
                <Icon name="image" size={22} />
                <span>{shot.firstFrame ? '首帧素材不可用' : '还没有首帧'}</span>
              </div>
            )}
          </div>
          <div class="row wrap shot-panel-frame-row">
            <Popover
              trigger={(open) => (
                <Btn sm kind={shot.firstFrame ? 'outline' : 'primary'} icon="image" onClick={open}>
                  {shot.firstFrame ? '更换首帧' : '选择首帧'}
                </Btn>
              )}
            >
              {() => <EntityPicker kinds={['asset']} imagesOnly value={shot.firstFrame ?? ''} onChange={pickFrame} />}
            </Popover>
            <span class="small muted ellipsis">{asset ? asset.label || asset.name : '从素材里选一张图作为这一镜的开场画面'}</span>
          </div>
        </section>

        <section class="shot-panel-section shot-generate">
          <div class="shot-panel-label">出片</div>
          <div class="shot-generate-row">
            <Btn kind="primary" icon={genBusy ? undefined : 'video'} data-shot-generate disabled={genBusy} onClick={() => void checkBeforeGenerate()}>
              {genBusy ? '检查环境…' : '生成视频'}
            </Btn>
            <span class="small muted">第一次点会先只读检查环境；没就绪会打开「环境与模型」，不会启动任务或显卡。</span>
          </div>
        </section>

        <section class="shot-panel-section">
          <div class="shot-panel-label">镜头信息</div>
          <div class="shot-facts">
            <div class="shot-fact">
              <span>场次</span>
              <b>{sceneTitle}</b>
            </div>
            <div class="shot-fact">
              <span>时长</span>
              <b class="num">{fmtSeconds(shot.duration)} 秒</b>
            </div>
            <div class="shot-fact">
              <span>状态</span>
              <b>
                <span class={`shot-status is-${shot.status}`} style={asStyle({ '--cue': STATUS_CUE[shot.status as ShotStatus] })}>
                  {SHOT_STATUS_LABEL[shot.status]}
                </span>
              </b>
            </div>
            <div class="shot-fact">
              <span>景别 / 运镜</span>
              <b data-shot-meta>{meta}</b>
            </div>
          </div>
        </section>

        <div class="shot-panel-actions">
          <Btn sm kind="outline" icon="map-pin" title="在画布上定位这一镜" onClick={() => locateShot(shot.id)}>
            定位
          </Btn>
          <Btn sm kind="soft" icon="table" title="切换这一场的分镜卡到完整表格并定位到此镜" onClick={() => locateShot(shot.id, { table: true })}>
            在表格中编辑
          </Btn>
          <Btn sm kind="ghost" icon="copy" title="复制这一镜的可读镜号和短引用，可粘贴到对话里" onClick={copyRef}>
            引用此镜
          </Btn>
          {isMock && !pending && !accepted && (
            <Btn sm kind="ghost" icon="sparkle" title="开发预览：模拟 ZCode 对话给这一镜发来一份提案" data-mock-propose onClick={() => void mockPropose()}>
              模拟收到提案（预览）
            </Btn>
          )}
        </div>

        <section class="shot-panel-section">
          <div class="shot-panel-label">画面</div>
          <p class="shot-panel-text">{shot.visual || '还没写画面描述'}</p>
          {shot.dialogue && (
            <>
              <div class="shot-panel-label" style={{ marginTop: 10 }}>
                台词 / 旁白
              </div>
              <p class="shot-panel-text">{shot.dialogue}</p>
            </>
          )}
          <div class="shot-panel-label" style={{ marginTop: 10 }}>
            提示词
          </div>
          <p class="shot-panel-text muted">{shot.prompt || '还没写提示词；可切到表格或让 AI 补全。'}</p>
        </section>

        <p class="small muted shot-panel-note">
          右下角对话会只读读取当前选中的这一镜，并按你的要求生成修改提案：默认「仅本次」不改原分镜，也可以选「写回分镜」或「忽略」。也可点「引用此镜」把镜号贴进对话。
        </p>
      </div>
    </aside>
  );
}
