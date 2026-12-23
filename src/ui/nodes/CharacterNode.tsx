// Character and location cards (the 设定库 on the canvas).
import type { Character, Location, NodeBox } from '../../core/types';
import { nodeKey } from '../../core/layout';
import { firstLine, splitList } from '../../core/text';
import { AutoGrow } from '../chrome/fields';
import { Popover, confirmDialog } from '../chrome/Modal';
import { toneStyle } from '../lib/ink';
import { MenuItem, NodeFrame } from '../canvas/CanvasView';
import { EntityPicker } from '../components/EntityPicker';
import { S, commit, commitLive, flushLive, uploadFiles } from '../state/store';
import { useThumb } from '../state/assets';

/** Reference images of an entity: thumbs + add (pick from 素材库 or upload). */
export function RefStrip({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const project = S.project.value!;
  const upload = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = async () => {
      const assets = await uploadFiles(Array.from(input.files ?? []));
      onChange([...ids, ...assets.map((a) => a.id)]);
    };
    input.click();
  };
  return (
    <div class="ref-strip">
      {ids.map((id, i) => {
        const asset = project.assets[id];
        if (!asset) return null;
        const { url } = useThumb(asset.kind === 'image' ? asset : undefined);
        return (
          <button
            key={id}
            class="thumb"
            style={{ display: 'grid', placeItems: 'center', color: 'var(--faint)' }}
            title={`${asset.label || asset.name}\n点击移除${i === 0 ? '（封面）' : ''}`}
            onClick={() => onChange(i === 0 ? ids.slice(1) : ids.filter((x) => x !== id))}
          >
            {url ? <img src={url} alt="" /> : asset.kind}
          </button>
        );
      })}
      <Popover
        trigger={(open) => (
          <button class="ref-strip-add" title="添加参考图：从素材库选择或上传" onClick={open}>
            +
          </button>
        )}
      >
        {() => (
          <div onPointerDown={(e) => e.stopPropagation()} style={{ minWidth: 220 }}>
            <EntityPicker kinds={['asset']} imagesOnly value={ids} onChange={(v) => onChange(v as string[])} />
            <div class="menu">
              <MenuItem icon="upload" onClick={() => void upload()}>
                上传图片…
              </MenuItem>
            </div>
          </div>
        )}
      </Popover>
    </div>
  );
}

function EntityNode({ id, box, kind }: { id: string; box: NodeBox; kind: 'character' | 'location' }) {
  const key = nodeKey(id);
  const project = S.project.value!;
  const isChar = kind === 'character';
  const c: Character | undefined = isChar ? project.characters[key] : undefined;
  const l: Location | undefined = isChar ? undefined : project.locations[key];
  const entity = c ?? l;
  if (!entity) return null;
  const name = c?.name ?? l?.name ?? '';
  const refs = c?.refs ?? l?.refs ?? [];
  const opName = isChar ? 'upsert_character' : 'upsert_location';
  const live = (patch: Record<string, unknown>) => commitLive(`${kind}:${key}:${Object.keys(patch)[0]}`, [{ op: opName, [isChar ? 'character' : 'location']: { id: key, ...patch } }]);
  const cover = project.assets[refs[0]];
  const { url } = useThumb(cover?.kind === 'image' ? cover : undefined);
  const field = (keyName: 'look' | 'wardrobe' | 'personality' | 'voice' | 'mood', placeholder: string) => (
    <AutoGrow class="textarea" clamp={3} value={((c ?? l) as unknown as Record<string, string>)[keyName] ?? ''} placeholder={placeholder} minHeight={28} onInput={(v) => live({ [keyName]: v })} onBlur={() => flushLive()} />
  );
  const labelStyle = toneStyle(isChar ? 'character' : 'location');

  const remove = async () => {
    const ok = await confirmDialog({
      title: `删除${isChar ? '人物' : '地点'}「${name}」？`,
      body: isChar ? 'TA 说过的台词会保留，说话人变成普通文字。可用 Ctrl+Z 撤销。' : '用到这个地点的场次会保留地点文字。可用 Ctrl+Z 撤销。',
      okLabel: '删除',
      danger: true,
    });
    if (ok) commit([{ op: isChar ? 'remove_character' : 'remove_location', id: key }]);
  };

  return (
    <NodeFrame
      id={id}
      box={box}
      icon={isChar ? 'user' : 'map-pin'}
      hasIn={false}
      tile={url ? <img class="node-tile-img" src={url} alt="" /> : undefined}
      summary={isChar ? firstLine(c!.look) || firstLine(c!.personality) || '还没写外形' : firstLine(l!.look) || firstLine(l!.mood) || '还没写场景'}
      title={
        <input
          class="node-title-input"
          value={name}
          placeholder={isChar ? '人物名字' : '地点名字'}
          onInput={(e) => live({ name: (e.currentTarget as HTMLInputElement).value })}
          onBlur={() => flushLive()}
        />
      }
      menu={
        <>
          <MenuItem icon="users" onClick={() => (S.view.value = 'bible')}>
            在设定库里编辑
          </MenuItem>
          <div class="menu-sep" />
          <MenuItem icon="trash" danger onClick={() => void remove()}>
            删除{isChar ? '人物' : '地点'}
          </MenuItem>
        </>
      }
    >
      <div class="entity-form">
        {isChar ? (
          <div class="row" style={{ alignItems: 'flex-start' }}>
            <span class="avatar avatar-lg" style={labelStyle}>
              {url ? <img src={url} alt="" /> : name.slice(0, 1)}
            </span>
            <input class="input" placeholder="别名 / 昵称（逗号分隔）" value={c!.aliases.join('，')} onInput={(e) => live({ aliases: splitList((e.currentTarget as HTMLInputElement).value) })} onBlur={() => flushLive()} />
          </div>
        ) : null}
        {field('look', isChar ? '外形：脸型、发型、体型（视频提示词的身份锁定）' : '场景长什么样：空间、材质、光线')}
        {isChar && field('wardrobe', '服装 / 道具')}
        {isChar && field('personality', '性格')}
        {isChar && field('voice', '说话方式 / 口音')}
        {!isChar && field('mood', '氛围：安静 / 压抑 / 热闹 …')}
        <RefStrip ids={refs} onChange={(ids) => commit([{ op: opName, [isChar ? 'character' : 'location']: { id: key, refs: ids } }])} />
      </div>
    </NodeFrame>
  );
}

export function CharacterNode({ id, box }: { id: string; box: NodeBox }) {
  return <EntityNode id={id} box={box} kind="character" />;
}

export function LocationNode({ id, box }: { id: string; box: NodeBox }) {
  return <EntityNode id={id} box={box} kind="location" />;
}
