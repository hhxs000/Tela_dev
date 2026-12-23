// 素材库：导入（文件 / 文件夹 / 拖拽）、搜索、筛选、详情面板（改名、标签、用法、放画布、删除）。
// 素材文件由服务端复制进项目目录并改成英文名；这里的所有操作都走既有 RPC 与项目操作。
import { useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { ASSET_KIND_LABEL } from '../../core/types';
import type { Asset, AssetKind } from '../../core/types';
import { assetNode, placeNode } from '../../core/layout';
import { assetUsage } from '../../core/selectors';
import { Btn, IconBtn } from '../chrome/fields';
import { confirmDialog } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { Icon } from '../chrome/icons';
import { S, commit, commitLive, episode, flushLive, uploadFiles, replaceCall } from '../state/store';
import { fmtSeconds } from '../lib/format';
import { useFullUrl } from '../state/assets';
import { AssetPreview, formatBytes } from '../nodes/AssetNode';

const KINDS: AssetKind[] = ['image', 'video', 'audio', 'text'];
const ACCEPT = 'image/*,video/*,audio/*,.md,.txt,.json,.csv,.srt';
const ALLOWED_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'mp4', 'mov', 'webm', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'md', 'txt', 'json', 'csv', 'srt']);

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
const splitTags = (s: string) => s.split(/[,，、;]/).map((x) => x.trim()).filter(Boolean);

function AssetDetail({ id, usage, onClose }: { id: string; usage: Record<string, string[]>; onClose: () => void }) {
  const asset = S.project.value?.assets[id];
  const big = useFullUrl(asset?.kind === 'image' ? asset : undefined);
  const [tagsText, setTagsText] = useState(asset?.tags.join('，') ?? '');
  if (!asset) return null;
  const live = (key: string, patch: { label?: string; tags?: string[] }) => commitLive(`asset:${id}:${key}`, [{ op: 'update_asset', id, patch }]);
  const meta = [asset.width && asset.height ? `${asset.width}×${asset.height}` : '', asset.duration ? `${fmtSeconds(asset.duration)} 秒` : '', formatBytes(asset.bytes)].filter(Boolean).join(' · ');
  const used = usage[asset.id] ?? [];

  const place = () => {
    const ep = episode.value;
    if (!ep) {
      toast('先打开一个项目，再把素材放上画布', 'err');
      return;
    }
    const nodeId = assetNode(asset.id);
    const layout = structuredClone(ep.layout);
    const box = placeNode(layout, nodeId, 260);
    commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [nodeId]: box } }]);
    S.view.value = 'canvas';
    S.canvasCommand.value = { type: 'focus', nodeId };
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: `删除素材「${asset.label || asset.name}」？`,
      body: '文件会移到项目的回收站（.trash），用到它的地方会自动解除引用。',
      okLabel: '删除素材',
      danger: true,
    });
    if (!ok) return;
    try {
      await replaceCall('assets.remove', { id: asset.id });
      onClose();
      toast('素材已删除');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  return (
    <div class="card">
      <div class="card-head">
        <h3 class="ellipsis">{asset.label || asset.name}</h3>
        <IconBtn icon="x" title="收起" onClick={onClose} />
      </div>
      <div class="card-body">
        <div class="detail-preview">
          {asset.kind === 'image' ? big.url ? <img src={big.url} alt={asset.label || asset.name} /> : <span class="spin" /> : <AssetPreview asset={asset} large />}
        </div>
        <div class="field">
          <span class="field-label">名称</span>
          <input
            class="input"
            value={asset.label}
            placeholder="给素材起个名字"
            onInput={(e) => live('label', { label: (e.currentTarget as HTMLInputElement).value })}
            onBlur={() => flushLive()}
          />
        </div>
        <div class="field">
          <span class="field-label">标签（逗号分隔，失焦保存）</span>
          <input class="input" value={tagsText} onInput={(e) => setTagsText((e.currentTarget as HTMLInputElement).value)} onBlur={() => live('tags', { tags: splitTags(tagsText) })} />
        </div>
        <span class="small muted">{meta || ASSET_KIND_LABEL[asset.kind]}</span>
        <div class="field">
          <span class="field-label">用于 {used.length} 处</span>
          {used.length ? (
            <div class="usage-list">
              {used.map((line) => (
                <div key={line} class="small muted ellipsis" title={line}>
                  {line}
                </div>
              ))}
            </div>
          ) : (
            <span class="small faint">还没有被人物、地点或镜头引用。</span>
          )}
        </div>
        <div class="row">
          <Btn sm kind="primary" icon="layers" onClick={place}>
            放到画布
          </Btn>
          <span class="spacer" />
          <Btn sm kind="danger" icon="trash" onClick={() => void remove()}>
            删除
          </Btn>
        </div>
      </div>
    </div>
  );
}

export function AssetsView() {
  const project = S.project.value;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | AssetKind>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);

  const head = (
    <div class="page-head">
      <h1 class="page-title">素材库</h1>
      <p class="page-desc">导入的参考素材会复制进项目目录并改成英文名；对话里的 AI 能读到这份清单。</p>
      <div class="page-actions">
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ACCEPT}
          style={{ display: 'none' }}
          onChange={() => {
            const files = Array.from(fileRef.current?.files ?? []);
            if (files.length) void uploadFiles(files).catch((e: unknown) => toast(errorMessage(e), 'err'));
            if (fileRef.current) fileRef.current.value = '';
          }}
        />
        <input
          ref={dirRef}
          type="file"
          multiple
          {...({ webkitdirectory: 'true', directory: 'true' } as JSX.HTMLAttributes<HTMLInputElement>)}
          style={{ display: 'none' }}
          onChange={() => {
            const all = Array.from(dirRef.current?.files ?? []);
            const files = all.filter((f) => {
              const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
              return !f.name.startsWith('.') && f.name !== 'Thumbs.db' && ALLOWED_EXT.has(ext);
            });
            if (files.length) void uploadFiles(files).catch((e: unknown) => toast(errorMessage(e), 'err'));
            if (dirRef.current) dirRef.current.value = '';
          }}
        />
        <Btn kind="primary" icon="upload" onClick={() => fileRef.current?.click()}>
          导入文件
        </Btn>
        <Btn icon="folder" onClick={() => dirRef.current?.click()}>
          导入文件夹
        </Btn>
      </div>
    </div>
  );

  if (!project) {
    return (
      <div class="page page-wide">
        {head}
        <div class="card">
          <div class="card-body">
            <div class="empty">先打开一个项目——素材会复制进项目自己的目录里。</div>
          </div>
        </div>
      </div>
    );
  }

  const usage = assetUsage(project);
  const needle = query.trim().toLowerCase();
  const assets = Object.values(project.assets).filter((a) => {
    if (kind !== 'all' && a.kind !== kind) return false;
    if (!needle) return true;
    return (a.label || a.name).toLowerCase().includes(needle) || a.name.toLowerCase().includes(needle) || a.tags.some((tg) => tg.toLowerCase().includes(needle));
  });
  const selected = selectedId ? project.assets[selectedId] : undefined;

  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) void uploadFiles(files).catch((err: unknown) => toast(errorMessage(err), 'err'));
  };

  return (
    <div
      class={`page page-wide${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.target === e.currentTarget) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {head}
      {dragging && <div class="drop-overlay">松手，把文件导入这个项目</div>}
      {Object.keys(project.assets).length === 0 ? (
        <div class="card">
          <div class="card-body">
            <div class="drop-zone">
              <Icon name="upload" size={30} />
              <strong>把图片、视频、音频或文本文件拖到这里</strong>
              <span class="small muted">文件会被复制进项目目录并改成英文名，不会动你磁盘上的原文件</span>
              <Btn kind="primary" icon="upload" onClick={() => fileRef.current?.click()}>
                选择文件导入
              </Btn>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div class="toolbar">
            <input class="input" placeholder="搜索名称或标签…" value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
            {(['all', ...KINDS] as const).map((k) => (
              <button key={k} class={`chip chip-selectable${kind === k ? ' is-on' : ''}`} onClick={() => setKind(k)}>
                {k === 'all' ? '全部' : ASSET_KIND_LABEL[k]}
              </button>
            ))}
            <span class="spacer" />
            <span class="small muted">
              {assets.length} / {Object.keys(project.assets).length} 个
            </span>
          </div>
          <div class="assets-layout">
            <div class="card">
              <div class="card-body">
                {assets.length === 0 ? (
                  <div class="empty">没有符合条件的素材，换个关键词或筛选试试。</div>
                ) : (
                  <div class="asset-grid">
                    {assets.map((a: Asset) => (
                      <button key={a.id} class={`asset-card${selectedId === a.id ? ' is-on' : ''}`} onClick={() => setSelectedId(a.id)} title={a.label || a.name}>
                        <span class="asset-thumb">
                          <AssetPreview asset={a} />
                        </span>
                        <span class="asset-card-body">
                          <span class="row" style={{ minWidth: 0 }}>
                            <span class="ellipsis">{a.label || a.name}</span>
                            <span class="spacer" />
                            <span class="badge picture">{ASSET_KIND_LABEL[a.kind]}</span>
                          </span>
                          {a.tags.length > 0 && (
                            <span class="row wrap" style={{ gap: 4 }}>
                              {a.tags.map((tg) => (
                                <span key={tg} class="chip">
                                  {tg}
                                </span>
                              ))}
                            </span>
                          )}
                          <span class="small muted">{usage[a.id]?.length ? `用于 ${usage[a.id].length} 处` : '还没用到'}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {selected ? (
              <AssetDetail id={selected.id} usage={usage} onClose={() => setSelectedId(null)} />
            ) : (
              <div class="card">
                <div class="card-body">
                  <div class="empty">
                    {/* the detail panel sits to the right on wide layouts, below the grid on narrow ones */}
                    <span class="hint-side">在左边选中一张素材卡，可以改名、打标签、看它被用在哪些地方。</span>
                    <span class="hint-stack">在上方选中一张素材卡，可以改名、打标签、看它被用在哪些地方。</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
