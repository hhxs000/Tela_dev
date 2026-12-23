// 模型方案 (round 07 按创作用途组合模型，先不下载): the model planning card on the
// 环境与模型 page. Shows purposes (default only 按首帧生成视频) with plugin-readiness labels,
// recommended precision + rationale + compatible alternatives, GPU estimate switch, installed /
// missing / shared-once counts, net new size, disk shortfall, conflicts with one-click fixes,
// file details, incompatible files, model dirs, and an advanced per-file picker.
// Read-only: nothing here downloads files, changes Studio settings, or touches a GPU.
import { useState } from 'preact/hooks';
import { Btn } from '../chrome/fields';
import {
  MODEL_PURPOSES,
  formatGb1,
  formatGb2,
  purposeSubtitle,
} from '../../core/modelPlan';
import type { ModelPlan, StudioModelSnapshot } from '../../core/modelPlan';
import { DOWNLOAD_SOURCE_LABELS, normalizeDownloadSource } from '../../core/modelDownload';
import {
  applyModelConflictFix,
  effectiveDownloadSource,
  envReport,
  modelGpuIndex,
  modelMockPreset,
  modelOverrides,
  modelPlan,
  resetModelOverrides,
  setMockModelPreset,
  setModelGpuIndex,
  setModelPrecision,
  toggleModelCatalogItem,
  toggleModelPurpose,
  verifyAndReturn,
} from '../state/env';
import type { ModelMockPreset } from '../state/env';
import { openDownloadDialog } from './DownloadDialog';

const MOCK_PRESETS: { id: ModelMockPreset; label: string }[] = [
  { id: 'fresh', label: '全新空目录' },
  { id: 'core-vaes', label: '已有 3 个 VAE' },
  { id: 'video', label: '已有首帧视频全套' },
];

const CATEGORY_ORDER = ['text_encoders', 'vae', 'diffusion_models', 'loras', 'latent_upscale_models', 'model_patches'];
const CATEGORY_LABELS: Record<string, string> = {
  text_encoders: '文本编码器',
  vae: 'VAE',
  diffusion_models: '扩散主模型',
  loras: '加速 LoRA',
  latent_upscale_models: '潜空间放大',
  model_patches: '结构控制',
};

const shortName = (s: string): string => s.split(' (')[0];
const deviceLabel = (name: string): string => name.replace(/（示例.*）$/, '');

export function ModelPlanCard() {
  const report = envReport.value;
  const snapshot = report?.models ?? null;
  const plan = modelPlan.value;
  const simulated = report?.simulated === true;
  const activeGpu = modelGpuIndex.value ?? snapshot?.activeDevice ?? 0;
  const hasOverrides = modelOverrides.value.include.length > 0 || modelOverrides.value.exclude.length > 0;
  const preset = modelMockPreset.value;

  return (
    <section class="card env-model" data-model-plan aria-label="模型方案">
      <div class="card-head">
        <h3>模型方案（先核对，不下载）</h3>
        <span class="small muted">按创作用途组合 · 只估算</span>
      </div>
      <div class="model-body">
        {!snapshot || !snapshot.available ? (
          <p class="small muted" data-model-unavailable>
            连接 Tela Studio 后才能读取模型目录与已安装文件。
            {report?.state === 'installed-not-running'
              ? '先启动 Studio 并重新检测。'
              : report && report.state !== 'connected'
                ? '先按上面的推荐下一步处理，再回来核对模型。'
                : ''}
            这一步只读，不会下载或改写任何文件。
          </p>
        ) : !snapshot.catalogAvailable || !plan ? (
          <div class="callout warn" data-model-no-catalog>
            {snapshot.reason ?? '没有从 Studio 读到可用的模型目录清单；先不估算下载量，避免猜错。'}
          </div>
        ) : (
          <PlanBody
            snapshot={snapshot}
            plan={plan}
            simulated={simulated}
            activeGpu={activeGpu}
            hasOverrides={hasOverrides}
            preset={preset}
          />
        )}
      </div>
    </section>
  );
}

function PlanBody({
  snapshot,
  plan,
  simulated,
  activeGpu,
  hasOverrides,
  preset,
}: {
  snapshot: StudioModelSnapshot;
  plan: ModelPlan;
  simulated: boolean;
  activeGpu: number;
  hasOverrides: boolean;
  preset: ModelMockPreset;
}) {
  const sharedNames = plan.items.filter((i) => i.shared).map((i) => shortName(i.name));
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [incompatOpen, setIncompatOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const cats: string[] = [];
  for (const c of snapshot.catalog) if (!cats.includes(c.category)) cats.push(c.category);
  const orderedCats = [...CATEGORY_ORDER.filter((c) => cats.includes(c)), ...cats.filter((c) => !CATEGORY_ORDER.includes(c))];
  const disabledReasons = plan.precision.options.filter((o) => !o.allowed && o.reason);
  const allInstalled = plan.items.length > 0 && plan.missingCount === 0;
  const errorConflict = plan.conflicts.find((c) => c.severity === 'error');
  const downloadBlock = plan.emptySelection
    ? null
    : !plan.available
      ? (plan.reason ?? '模型方案当前不可用')
      : plan.unsupportedGpu
        ? '当前显卡不受 Tela Studio 支持，不能下载'
        : errorConflict
          ? `还有冲突没解决：${errorConflict.message}`
          : plan.space.ok === false
            ? `空间不够：还差 ${formatGb1(plan.space.shortfallGb)} GB`
            : !snapshot.modelsDir
              ? 'Studio 还没有设置模型存放目录'
              : null;
  const effectiveSource = effectiveDownloadSource();
  const studioSource = normalizeDownloadSource(snapshot.downloadSource);

  return (
    <>
      <p class="model-lead" data-model-headline>
        {plan.headline}
      </p>

      {simulated && (
        <div class="env-sim model-sim" aria-label="模拟已装情况">
          <div class="env-sim-head">
            <span class="env-sim-tag">模拟状态</span>
            <span class="small muted">仅浏览器预览：切换已装预设，看已装、缺少与共享依赖怎么变。</span>
          </div>
          <div class="env-sim-opts" role="group" aria-label="模拟已装情况">
            {MOCK_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                class={`env-sim-opt${preset === p.id ? ' is-on' : ''}`}
                aria-pressed={preset === p.id}
                data-model-mock-preset={p.id}
                onClick={() => void setMockModelPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div class="model-section" data-model-purposes>
        <div class="model-section-head">
          <h4>创作用途</h4>
          <span class="small muted">可多选；标注「插件内首版」的会先在插件里接通，其余目前可先在 Studio 界面使用</span>
        </div>
        <div class="model-purpose-grid">
          {MODEL_PURPOSES.map((p) => {
            const on = plan.purposes.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                class={`model-purpose${on ? ' is-on' : ''}`}
                role="checkbox"
                aria-checked={on}
                data-model-purpose={p.id}
                onClick={() => toggleModelPurpose(p.id)}
              >
                <span class="model-purpose-top">
                  <span class="model-purpose-title">{p.title}</span>
                  <span class={`badge ${p.plugin === 'first' ? 'ok' : 'neutral'}`}>{p.pluginLabel}</span>
                </span>
                <span class="model-purpose-sub">{purposeSubtitle(p.id, plan.precision.effective)}</span>
                <span class="model-purpose-desc">{p.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div class="model-section" data-model-device>
        <div class="model-section-head">
          <h4>显卡与精度</h4>
          <span class="small muted">换显卡或精度会立即重新估算</span>
        </div>
        {snapshot.devices.length > 1 && (
          <div class="model-gpu-row">
            <span class="small muted">{simulated ? '模拟显卡' : '估算显卡（只按它估算，不改 Studio 设置）'}</span>
            <div class="model-chip-row" role="group" aria-label={simulated ? '模拟显卡' : '估算显卡'}>
              {snapshot.devices.map((d) => {
                const on = d.index === activeGpu;
                return (
                  <button
                    key={d.index}
                    type="button"
                    class={`model-chip${on ? ' is-on' : ''}`}
                    aria-pressed={on}
                    data-model-gpu={d.index}
                    onClick={() => setModelGpuIndex(d.index)}
                  >
                    {deviceLabel(d.name)} · sm_{d.gpuCc || '?'}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div class="model-device-line" data-model-device-line>
          <span>{plan.device.name}</span>
          <span class="small muted">
            {plan.device.vramTotalGb != null ? `显存 ${formatGb1(plan.device.vramTotalGb)} GB` : '显存未知'} · sm_{plan.device.gpuCc || '?'}
            {plan.device.isBlackwell ? ' · 50 系' : ''}
          </span>
        </div>
        <div class="model-prec-row" role="group" aria-label="精度">
          {plan.precision.options.map((o) => (
            <button
              key={o.id}
              type="button"
              class={`model-prec-btn${plan.precision.effective === o.id && o.allowed ? ' is-on' : ''}${o.recommended && o.allowed ? ' is-rec' : ''}`}
              aria-pressed={plan.precision.effective === o.id && o.allowed}
              data-model-prec={o.id}
              disabled={!o.allowed}
              title={o.reason ?? (o.allowed ? `切到 ${o.label}` : '')}
              onClick={() => setModelPrecision(o.id)}
            >
              <span>{o.label}</span>
              {o.recommended && o.allowed && <span class="model-prec-tag">推荐</span>}
            </button>
          ))}
          {plan.precision.selected !== 'auto' && (
            <button type="button" class="model-prec-follow" data-model-prec-follow onClick={() => setModelPrecision('auto')}>
              跟随推荐
            </button>
          )}
        </div>
        {disabledReasons.length > 0 && (
          <p class="small muted model-prec-hint" data-model-prec-disabled-reason>
            {disabledReasons.map((o) => `${o.label} 不可用：${o.reason}`).join('；')}
          </p>
        )}
        <p class="small muted model-prec-rationale" data-model-prec-rationale>
          {plan.precision.rationale}
        </p>
      </div>

      <div class="model-stats" data-model-summary>
        <div class="model-stat">
          <span class="small muted">已安装复用</span>
          <b data-model-installed>{plan.installedCount} 项</b>
        </div>
        <div class="model-stat">
          <span class="small muted">缺少</span>
          <b data-model-missing>{plan.missingCount} 项</b>
        </div>
        <div class="model-stat">
          <span class="small muted">共享依赖</span>
          <b data-model-shared>{plan.sharedCount} 项</b>
        </div>
        <div class="model-stat">
          <span class="small muted">净新增</span>
          <b data-model-netgb data-net-exact={String(plan.netNewGb)}>
            {formatGb1(plan.netNewGb)} GB
          </b>
        </div>
      </div>

      {plan.emptySelection ? (
        <p class="model-note" data-model-space="empty">
          空选不会下载默认包：净新增 0 GB。勾选上面的用途后再看还缺哪些文件。
        </p>
      ) : plan.space.ok === false ? (
        <div class="callout danger model-space" role="status" data-model-space="short" data-model-shortfall={String(plan.space.shortfallGb)}>
          空间不够：还差 {formatGb1(plan.space.shortfallGb)} GB（需要 {formatGb1(plan.space.neededGb)} GB，目标盘
          {plan.space.path ? ` ${plan.space.path}` : ''} 可用 {formatGb1(plan.space.freeGb ?? 0)} GB）。
        </div>
      ) : plan.space.ok === true ? (
        <p class="model-note" data-model-space="ok" data-model-shortfall="0">
          目标盘{plan.space.path ? ` ${plan.space.path}` : ''} 可用 {formatGb1(plan.space.freeGb ?? 0)} GB，预计够用
          {plan.space.neededGb > 0 ? `（装完还余约 ${formatGb1((plan.space.freeGb ?? 0) - plan.space.neededGb)} GB）` : ''}。
        </p>
      ) : (
        <p class="model-note" data-model-space="unknown">
          还没读到目标盘可用空间；净新增 {formatGb1(plan.netNewGb)} GB。
        </p>
      )}

      {plan.sharedCount > 0 && (
        <p class="model-note" data-model-shared-note>
          共享依赖：{sharedNames.join('、')} 被多个用途共用，净新增只算一次。
        </p>
      )}

      {plan.conflicts.length > 0 && (
        <div class="model-conflicts" data-model-conflicts>
          {plan.conflicts.map((c) => (
            <div
              key={c.id}
              class={`callout ${c.severity === 'error' ? 'danger' : 'warn'} model-conflict`}
              role="status"
              data-model-conflict={c.kind}
              data-conflict-id={c.id}
            >
              <span>{c.message}</span>
              {c.fix && c.fixLabel && (
                <Btn sm kind="outline" icon="check" data-model-fix={c.kind} onClick={() => applyModelConflictFix(c.fix!)}>
                  {c.fixLabel}
                </Btn>
              )}
            </div>
          ))}
        </div>
      )}

      <details class="model-details" data-model-details open={detailsOpen}>
        <summary
          onClick={(e) => {
            e.preventDefault();
            setDetailsOpen((v) => !v);
          }}
        >
          <span>文件明细</span>
          <span class="small muted">
            共 {plan.items.length} 个：缺 {plan.missingCount} · 已装 {plan.installedCount}
          </span>
        </summary>
        <div class="model-files">
          {plan.items.map((item) => (
            <div
              key={item.id}
              class={`model-file${item.missing ? ' is-missing' : ' is-installed'}`}
              data-model-file={item.id}
              data-installed={item.installed ? '1' : '0'}
              data-shared={item.shared ? '1' : '0'}
              data-required={item.required ? '1' : '0'}
            >
              <div class="model-file-main">
                <span class="model-file-name">{item.name}</span>
                <span class="small muted mono model-file-path">
                  {item.category}/{item.filename}
                </span>
                {item.note && <span class="small muted model-file-note">{item.note}</span>}
              </div>
              <div class="model-file-side">
                <span class="model-file-size">{formatGb2(item.sizeGb)} GB</span>
                {item.missing ? <span class="badge warn">缺少</span> : <span class="badge ok">已安装{item.fromExtraDir ? ' · 附加目录' : ''}</span>}
                {item.shared && <span class="badge info">共享 ×{item.purposeCount} · 只计一次</span>}
                {item.required && <span class="badge neutral">必需</span>}
                {item.manual && <span class="badge neutral">手选</span>}
              </div>
            </div>
          ))}
          {plan.items.length === 0 && <p class="small muted">还没有需要核对的模型文件。</p>}
        </div>
      </details>

      {snapshot.incompatible.length > 0 && (
        <details class="model-incompat" data-model-incompatible open={incompatOpen}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              setIncompatOpen((v) => !v);
            }}
          >
            <span>不兼容或残缺文件</span>
            <span class="small muted">{snapshot.incompatible.length} 个 · 不会用于方案</span>
          </summary>
          <ul class="install-list">
            {snapshot.incompatible.map((x) => (
              <li key={x.filename}>
                <span class="mono">{x.filename}</span>
                {x.sizeGb > 0 ? `（${formatGb2(x.sizeGb)} GB）` : ''} — {x.reason}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div class="model-dirs" data-model-dirs>
        <h4>模型目录</h4>
        <div class="model-dir-row" data-model-dir="primary">
          <span class="small muted">主目录（新增文件写这里）</span>
          <span class="mono">{snapshot.modelsDir ?? '未设置'}</span>
        </div>
        {snapshot.extraDirs.length > 0 ? (
          snapshot.extraDirs.map((d) => (
            <div class="model-dir-row" data-model-dir="extra" key={d.path}>
              <span class="small muted">附加目录（只读复用）</span>
              <span class="mono">{d.path}</span>
              <span class="small muted">{d.exists ? `已识别 ${d.installedCount} 项 / ${d.checkpointCount} 主模型` : '目录不存在'}</span>
            </div>
          ))
        ) : (
          <div class="model-dir-row">
            <span class="small muted">附加目录</span>
            <span class="small muted">还没有添加</span>
          </div>
        )}
        <p class="small muted model-dir-note">
          附加目录里的文件算已安装；更换主目录或增删附加目录会在下一步「确认变化」里单独列出并确认。这里只读，不改 Studio 设置。
        </p>
      </div>

      <details class="model-advanced" data-model-advanced open={advancedOpen}>
        <summary
          onClick={(e) => {
            e.preventDefault();
            setAdvancedOpen((v) => !v);
          }}
        >
          <span>高级选择</span>
          <span class="small muted">手动勾选具体模型文件 · 兼容组合可自由搭配</span>
        </summary>
        <div class="model-adv-body">
          <div class="model-adv-tools">
            <p class="small muted">
              去掉必需项、或手选与当前精度不一致的模型时会提示，并可一键修复；手选只影响本页估算，不改 Studio 设置、不开始下载。
            </p>
            <Btn sm kind="outline" icon="refresh" data-model-reset disabled={!hasOverrides} onClick={() => resetModelOverrides()}>
              恢复推荐组合
            </Btn>
          </div>
          {orderedCats.map((cat) => (
            <div class="model-cat-group" key={cat}>
              <h5>{CATEGORY_LABELS[cat] ?? cat}</h5>
              {snapshot.catalog
                .filter((c) => c.category === cat)
                .map((c) => {
                  const wanted = plan.wantedIds.includes(c.id);
                  const required = plan.requiredIds.includes(c.id);
                  return (
                    <label class={`model-cat-row${wanted ? ' is-on' : ''}`} key={c.id} data-model-cat-row={c.id}>
                      <input type="checkbox" data-model-cat={c.id} checked={wanted} onChange={() => toggleModelCatalogItem(c.id)} />
                      <span class="model-cat-main">
                        <span class="model-cat-name">{c.name}</span>
                        <span class="small muted mono model-cat-file">{c.filename}</span>
                      </span>
                      <span class="small muted model-cat-size">{formatGb2(c.sizeGb)} GB</span>
                      {required && <span class="badge neutral">必需</span>}
                      {c.installed && <span class="badge ok">已安装</span>}
                      {c.precision && <span class="badge neutral">{c.precision.toUpperCase()}</span>}
                    </label>
                  );
                })}
            </div>
          ))}
        </div>
      </details>

      <div class="model-action" data-model-action>
        {plan.emptySelection ? (
          <p class="small muted model-action-note">还没有勾选用途：空选不会下载默认包，勾选后再核对变化。</p>
        ) : plan.items.length === 0 ? (
          <p class="small muted model-action-note">当前用途组合没有要下载或复用的模型文件。</p>
        ) : (
          <>
            <div class="model-action-row">
              <div class="model-action-text">
                <p class="small muted" data-model-source-hint>
                  下载源：{DOWNLOAD_SOURCE_LABELS[effectiveSource]}（Studio 当前设置：{DOWNLOAD_SOURCE_LABELS[studioSource]}）· 可在确认弹窗里更换
                </p>
                {allInstalled ? (
                  <p class="small">方案里的 {plan.items.length} 个文件都已安装，不会重复下载；点一下重新检测并返回原处。</p>
                ) : downloadBlock ? (
                  <p class="small muted" data-model-download-block>
                    暂时不能下载：{downloadBlock}
                  </p>
                ) : (
                  <p class="small muted">
                    下一步会先把「写入路径和偏好 / 新增文件 / 已有复用 / 将运行的依赖安装」分开列给你核对，确认后才交给 Tela Studio。
                  </p>
                )}
              </div>
              {allInstalled ? (
                <Btn kind="primary" icon="check" data-model-verify-return onClick={() => void verifyAndReturn()}>
                  验证并返回
                </Btn>
              ) : (
                <Btn
                  kind="primary"
                  icon="download"
                  data-model-download-open
                  disabled={!!downloadBlock}
                  title={downloadBlock ?? ''}
                  onClick={openDownloadDialog}
                >
                  核对变化并下载（{plan.missingCount} 项 · {formatGb1(plan.netNewGb)} GB）
                </Btn>
              )}
            </div>
          </>
        )}
      </div>

      <p class="small muted model-foot">
        这一步只估算和核对：点下载会先打开变化核对，确认后才交给 Studio；本页不直接下载、不改 Studio 设置、不占用显卡。
      </p>
    </>
  );
}
