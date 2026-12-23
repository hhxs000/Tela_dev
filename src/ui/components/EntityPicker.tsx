// Entity picker (characters / locations / assets) used inside popovers all over the panel.
import { useState } from 'preact/hooks';
import type { Asset } from '../../core/types';
import { Icon } from '../chrome/icons';
import { S, refKind } from '../state/store';
import { toneStyle } from '../lib/ink';
import { useThumb } from '../state/assets';

export type RefKind = 'character' | 'location' | 'asset';

export function RefThumb({ id, size = 22 }: { id: string; size?: number }) {
  const project = S.project.value!;
  const kind = refKind(project, id);
  const asset = kind === 'asset' ? project.assets[id] : undefined;
  const image = asset?.kind === 'image' ? asset : undefined;
  const firstRef = kind !== 'asset' && !image ? Object.values(project.assets).find((a) => a.kind === 'image') : undefined;
  void firstRef;
  const { url } = useThumb(image);
  const name = kind === 'character' ? project.characters[id]?.name : kind === 'location' ? project.locations[id]?.name : asset?.label || asset?.name || '?';
  const style = toneStyle(kind ?? 'asset', { width: size, height: size });
  if (url) return <span class="ref-chip" style={style} title={name}><img src={url} alt="" /></span>;
  return (
    <span class="ref-chip" style={style} title={name}>
      {kind === 'asset' && asset?.kind === 'video' ? <Icon name="video" size={size - 8} /> : kind === 'asset' && asset?.kind === 'audio' ? <Icon name="audio" size={size - 8} /> : (name ?? '?').slice(0, 1)}
    </span>
  );
}

export function EntityPicker({
  kinds,
  value,
  onChange,
  allowFree,
  onFree,
  imagesOnly,
  exclude,
}: {
  kinds: RefKind[];
  /** string = single select, string[] = multi select */
  value: string | string[];
  onChange: (value: string | string[]) => void;
  /** show a free-text input; Enter calls onFree (single select only) */
  allowFree?: boolean;
  onFree?: (text: string) => void;
  imagesOnly?: boolean;
  exclude?: string[];
}) {
  const [q, setQ] = useState('');
  const project = S.project.value!;
  const multi = Array.isArray(value);
  const selected = multi ? value : value ? [value] : [];
  const needle = q.trim().toLowerCase();
  const rows: { kind: RefKind; id: string; label: string; hint: string }[] = [];
  if (kinds.includes('character')) for (const c of Object.values(project.characters)) rows.push({ kind: 'character', id: c.id, label: c.name, hint: c.look.slice(0, 24) });
  if (kinds.includes('location')) for (const l of Object.values(project.locations)) rows.push({ kind: 'location', id: l.id, label: l.name, hint: l.look.slice(0, 24) });
  if (kinds.includes('asset')) {
    for (const a of Object.values(project.assets) as Asset[]) {
      if (imagesOnly && a.kind !== 'image') continue;
      rows.push({ kind: 'asset', id: a.id, label: a.label || a.name, hint: a.kind === 'text' ? (a.text ?? '').slice(0, 30) : `${a.kind}${a.tags.length ? ' · ' + a.tags.join(' ') : ''}` });
    }
  }
  const exact = rows.find((r) => r.label.toLowerCase() === needle);
  const shown = rows.filter((r) => !needle || r.label.toLowerCase().includes(needle)).filter((r) => !exclude?.includes(r.id)).slice(0, 60);

  const toggle = (id: string) => {
    if (multi) onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
    else onChange(selected.includes(id) && allowFree ? '' : id);
  };

  return (
    <div class="picker" style={{ minWidth: 220 }} onPointerDown={(e) => e.stopPropagation()}>
      <input
        class="input"
        style={{ minHeight: 30, marginBottom: 4, fontSize: 'var(--text-xs)' }}
        placeholder={allowFree ? '搜索，或直接输入名字后回车' : '搜索…'}
        value={q}
        autoFocus
        onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && allowFree && needle && !exact) {
            e.preventDefault();
            onFree?.(q.trim());
          }
        }}
      />
      <div class="menu">
        {allowFree && needle && !exact && (
          <button class="menu-item" onClick={() => onFree?.(q.trim())}>
            <Icon name="plus" size={14} /> 用「{q.trim()}」
          </button>
        )}
        {shown.map((r) => (
          <button key={r.kind + r.id} class={`menu-item${selected.includes(r.id) ? ' is-on' : ''}`} onClick={() => toggle(r.id)}>
            <RefThumb id={r.id} />
            <span class="grow ellipsis">{r.label}</span>
            <span class="hint">{r.kind === 'character' ? '人物' : r.kind === 'location' ? '地点' : r.hint}</span>
          </button>
        ))}
        {!shown.length && !needle && <div class="menu-label">{kinds.length === 1 && kinds[0] !== 'asset' ? '还没有条目，先在「设定」里添加' : '还没有素材，先到「素材」里导入'}</div>}
        {!allowFree && !multi && selected[0] && (
          <button class="menu-item" onClick={() => onChange('')}>
            <Icon name="x" size={14} /> 清除选择
          </button>
        )}
      </div>
    </div>
  );
}
