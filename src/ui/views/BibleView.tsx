// 设定库：人物与地点的设定卡。AI 靠这里的设定保持人物形象、地点氛围前后一致；
// 参考图会进入视频提示词。所有编辑通过 upsert_character / upsert_location 操作即时保存。
import { useState } from 'preact/hooks';
import { newId } from '../../core/ids';
import { characterNode, locationNode, placeNode } from '../../core/layout';
import { dialogueShare } from '../../core/selectors';
import { splitList } from '../../core/text';
import type { Character, Location } from '../../core/types';
import { AutoGrow, Bar, Btn, IconBtn } from '../chrome/fields';
import { confirmDialog } from '../chrome/Modal';
import { toneStyle } from '../lib/ink';
import { toast } from '../chrome/Toast';
import { S, commit, commitLive, episode, flushLive } from '../state/store';
import { useThumb } from '../state/assets';
import { RefStrip } from '../nodes/CharacterNode';
import { openConsoleModal } from '../nodes/ConsoleNode';

function uniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** 把一张设定卡放上画布：在当前集画布的克隆上算出空位，再提交。 */
function placeEntity(nodeId: string, width: number) {
  const ep = episode.value;
  if (!ep) {
    toast('先打开一个项目，再把设定放上画布', 'err');
    return;
  }
  const layout = structuredClone(ep.layout);
  const box = placeNode(layout, nodeId, width);
  commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [nodeId]: box } }]);
  S.view.value = 'canvas';
  S.canvasCommand.value = { type: 'focus', nodeId };
}

function EntityCard({ kind, id }: { kind: 'character' | 'location'; id: string }) {
  const project = S.project.value;
  const isChar = kind === 'character';
  const c: Character | undefined = project?.characters[id];
  const l: Location | undefined = isChar ? undefined : project?.locations[id];
  const coverId = [...(c?.refs ?? l?.refs ?? [])].find((rid) => project?.assets[rid]?.kind === 'image');
  const cover = coverId ? project?.assets[coverId] : undefined;
  const { url } = useThumb(cover?.kind === 'image' ? cover : undefined);
  if (!project || (!c && !l)) return null;
  const name = c?.name ?? l?.name ?? '';
  const refs = c?.refs ?? l?.refs ?? [];
  const opName = isChar ? 'upsert_character' : 'upsert_location';
  const live = (patch: Record<string, unknown>) => commitLive(`${kind}:${id}:${Object.keys(patch)[0]}`, [{ op: opName, [isChar ? 'character' : 'location']: { id, ...patch } }]);
  const tone = toneStyle(isChar ? 'character' : 'location');

  const remove = async () => {
    const ok = await confirmDialog({
      title: `删除${isChar ? '人物' : '地点'}「${name}」？`,
      body: isChar ? 'TA 的台词会保留，说话人变成普通文字。' : '用到这个地点的场次会保留地点文字。',
      okLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    commit([{ op: isChar ? 'remove_character' : 'remove_location', id }]);
  };

  const field = (key: 'look' | 'wardrobe' | 'personality' | 'voice' | 'mood', label: string, hint: string) => (
    <label class="entity-field">
      <span>{label}</span>
      <AutoGrow
        class="textarea"
        value={((isChar ? c : l) as unknown as Record<string, string> | undefined)?.[key] ?? ''}
        placeholder={hint}
        minHeight={26}
        onInput={(v) => live({ [key]: v })}
        onBlur={() => flushLive()}
      />
    </label>
  );

  return (
    <div class="entity-card">
      <div class="entity-head">
        <span class="avatar avatar-lg" style={tone} title={isChar ? '人物封面（第一张参考图）' : '地点封面'}>
          {url ? <img src={url} alt="" /> : name.slice(0, 1) || '?'}
        </span>
        <div class="col" style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <input class="input entity-name" value={name} placeholder={isChar ? '人物名字' : '地点名字'} onInput={(e) => live({ name: (e.currentTarget as HTMLInputElement).value })} onBlur={() => flushLive()} />
          {isChar && <input class="input entity-alias" value={c!.aliases.join('，')} placeholder="别名 / 昵称（逗号分隔）" onInput={(e) => live({ aliases: splitList((e.currentTarget as HTMLInputElement).value) })} onBlur={() => flushLive()} />}
        </div>
      </div>
      <div class="entity-fields">
        {field('look', '外形', isChar ? '脸、发型、体型（身份锁定）' : '场景长什么样：空间、材质、光线')}
        {isChar && field('wardrobe', '服装', '服装 / 道具')}
        {isChar && field('personality', '性格', '性格')}
        {isChar && field('voice', '说话', '说话方式 / 口音')}
        {!isChar && field('mood', '氛围', '安静 / 压抑 / 热闹 …')}
      </div>
      <RefStrip ids={refs} onChange={(ids) => commit([{ op: opName, [isChar ? 'character' : 'location']: { id, refs: ids } }])} />
      <div class="row">
        <Btn sm icon="layers" onClick={() => placeEntity(isChar ? characterNode(id) : locationNode(id), 300)}>
          放到画布
        </Btn>
        <span class="spacer" />
        <IconBtn icon="trash" danger title={isChar ? '删除人物' : '删除地点'} onClick={() => void remove()} />
      </div>
    </div>
  );
}

export function BibleView() {
  const project = S.project.value;
  const [query, setQuery] = useState('');

  const head = (
    <div class="page-head">
      <h1 class="page-title">设定库</h1>
      <p class="page-desc">人物与地点的设定卡——AI 靠它们保持前后一致；参考图会进入视频提示词。</p>
      <div class="page-actions">
        <input class="input" placeholder="搜索名字或设定…" value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
        <Btn kind="primary" icon="sparkle" onClick={() => openConsoleModal({ skill: 'bible' })}>
          AI 从剧本提取设定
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
            <div class="empty">先打开一个项目，设定卡会和剧本、镜头一起存在项目里。</div>
          </div>
        </div>
      </div>
    );
  }

  const needle = query.trim().toLowerCase();
  const hit = (...texts: string[]) => !needle || texts.some((t) => t.toLowerCase().includes(needle));
  const chars = Object.values(project.characters).filter((c) => hit(c.name, c.aliases.join(' '), c.look, c.personality));
  const locs = Object.values(project.locations).filter((l) => hit(l.name, l.look, l.mood));
  const share = dialogueShare(project);
  const maxChars = Math.max(1, ...share.map((s) => s.chars));

  const addCharacter = () => {
    commit([{ op: 'upsert_character', character: { id: newId('character'), name: uniqueName('新人物', new Set(Object.values(project.characters).map((x) => x.name))) } }]);
  };
  const addLocation = () => {
    commit([{ op: 'upsert_location', location: { id: newId('location'), name: uniqueName('新地点', new Set(Object.values(project.locations).map((x) => x.name))) } }]);
  };

  return (
    <div class="page page-wide">
      {head}
      <div class="grid-2">
        <section class="card">
          <div class="card-head">
            <h3>
              人物 <span class="muted small">{Object.keys(project.characters).length}</span>
            </h3>
            <Btn sm icon="plus" onClick={addCharacter}>
              新增人物
            </Btn>
          </div>
          <div class="card-body">
            {chars.length === 0 ? (
              <div class="empty">
                {needle ? '没有符合搜索的人物。' : '还没有人物。点右上角「新增人物」，或让 AI 从剧本里提取。'}
              </div>
            ) : (
              chars.map((c) => <EntityCard key={c.id} kind="character" id={c.id} />)
            )}
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <h3>
              地点 <span class="muted small">{Object.keys(project.locations).length}</span>
            </h3>
            <Btn sm icon="plus" onClick={addLocation}>
              新增地点
            </Btn>
          </div>
          <div class="card-body">
            {locs.length === 0 ? (
              <div class="empty">{needle ? '没有符合搜索的地点。' : '还没有地点。常驻的场景建议入库，方便复用光线与氛围。'}</div>
            ) : (
              locs.map((l) => <EntityCard key={l.id} kind="location" id={l.id} />)
            )}
          </div>
        </section>
      </div>
      <section class="card">
        <div class="card-head">
          <h3>台词占比</h3>
        </div>
        <div class="card-body">
          {share.length === 0 ? (
            <div class="empty">还没有带说话人的台词；给对白块选上说话人后，这里会按字数统计。</div>
          ) : (
            <div class="share-rows">
              {share.map((row) => (
                <div key={row.name} class="share-row">
                  <span class="small ellipsis" title={row.name}>
                    {row.name}
                  </span>
                  <Bar value={row.chars} max={maxChars} />
                  <span class="small muted" style={{ textAlign: 'right' }}>
                    {row.lines} 句
                  </span>
                </div>
              ))}
            </div>
          )}
          <span class="settings-hint">按台词字数统计；不在设定库里的说话人也会计入。</span>
        </div>
      </section>
    </div>
  );
}
