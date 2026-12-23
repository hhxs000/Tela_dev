// The storage pair of the 自定义中心: 「存储」 (data dir / projects root / project path / web mode
// link) and 「快照」 (list, create, restore through the snapshot RPCs).
import { useEffect, useState } from 'preact/hooks';
import { Btn, IconBtn } from '../../chrome/fields';
import { Icon } from '../../chrome/icons';
import { confirmDialog } from '../../chrome/Modal';
import { errorMessage, toast } from '../../chrome/Toast';
import { call } from '../../lib/transport';
import type { SnapshotItem } from '../../lib/types';
import { createSnapshot, listSnapshots, restoreSnapshot, saveConfig, S } from '../../state/store';
import { Group, Row, Section } from './shared';

/** a read-only path: one click selects all of it, ready to copy */
const selectAll = (e: FocusEvent) => (e.currentTarget as HTMLInputElement).select();

export function StorageSection() {
  const cfg = S.boot.value?.config;
  const [root, setRoot] = useState(cfg?.projectsRoot ?? '');
  useEffect(() => {
    setRoot(cfg?.projectsRoot ?? '');
  }, [cfg]);
  const saveRoot = async () => {
    if (root.trim() === (cfg?.projectsRoot ?? '')) return;
    try {
      await saveConfig({ projectsRoot: root.trim() });
      toast('已保存项目目录');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const copyPath = async () => {
    const path = S.projectPath.value;
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      toast('已复制项目路径');
    } catch {
      toast('复制失败：浏览器不允许访问剪贴板', 'err');
    }
  };
  const openWeb = async () => {
    try {
      const r = await call<{ url: string | null }>('web.url', {});
      if (r.url) await S.transport?.openLink(r.url);
      else toast('没有可用的整页地址', 'err');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <Section title="存储" note="数据目录放配置与快照，只读；项目根目录在失焦或回车后保存，新项目会建在它下面。">
      <Group>
        <Row label="数据目录" class="is-grow">
          <input class="input" title={cfg?.dataDir ?? ''} value={cfg?.dataDir ?? ''} readOnly onFocus={selectAll} />
        </Row>
        <Row label="项目根目录" class="is-grow">
          <input
            class="input"
            value={root}
            placeholder="新项目会建在这个目录下"
            onInput={(e) => setRoot((e.currentTarget as HTMLInputElement).value)}
            onBlur={() => void saveRoot()}
            onKeyDown={(e) => e.key === 'Enter' && void saveRoot()}
          />
        </Row>
        <Row label="当前项目路径" class="is-grow">
          <input class="input" title={S.projectPath.value ?? ''} value={S.projectPath.value ?? '（没有打开项目）'} readOnly onFocus={selectAll} />
          <Btn sm icon="copy" disabled={!S.projectPath.value} onClick={() => void copyPath()}>
            复制
          </Btn>
        </Row>
        <button type="button" class="set-row is-btn" onClick={() => void openWeb()}>
          <Icon name="external-link" size={15} />
          在浏览器中整页打开
        </button>
      </Group>
    </Section>
  );
}

const EMPTY_SNAPSHOTS: SnapshotItem[] = [];

export function SnapshotsSection() {
  const [items, setItems] = useState<SnapshotItem[]>(EMPTY_SNAPSHOTS);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const refresh = async () => {
    setLoading(true);
    try {
      setItems(await listSnapshots());
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const create = async () => {
    try {
      await createSnapshot(note.trim() || undefined);
      setNote('');
      toast('已创建快照');
      await refresh();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const restore = async (s: SnapshotItem) => {
    const ok = await confirmDialog({
      title: '恢复这份快照？',
      body: `当前项目内容会被替换成 ${new Date(s.savedAt).toLocaleString()} 的版本${s.note ? `（${s.note}）` : ''}。可以用 Ctrl+Z 撤销。`,
      okLabel: '恢复',
    });
    if (!ok) return;
    try {
      await restoreSnapshot(s.id);
      toast('已恢复到这份快照');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <Section
      title="快照"
      actions={<IconBtn icon="refresh" title="刷新列表" onClick={() => void refresh()} />}
      note="改动不满意时，可以回到这里存档的任何一刻。"
    >
      <Group>
        <Row label="备注" class="is-grow">
          <input class="input snap-note" placeholder="新建快照的备注（可留空）" value={note} onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)} />
          <Btn sm kind="primary" icon="plus" onClick={() => void create()}>
            新建快照
          </Btn>
        </Row>
        {loading ? (
          <div class="set-row">
            <span class="set-label muted">正在读取快照…</span>
          </div>
        ) : items.length === 0 ? (
          <div class="set-row">
            <span class="set-label muted">还没有快照。</span>
          </div>
        ) : (
          items.map((s) => (
            <div key={s.id} class="set-row">
              <span class="num set-when">{new Date(s.savedAt).toLocaleString()}</span>
              <span class="set-desc ellipsis" title={s.note}>
                {s.note || '（无备注）'}
              </span>
              <Btn sm icon="history" onClick={() => void restore(s)}>
                恢复
              </Btn>
            </div>
          ))
        )}
      </Group>
    </Section>
  );
}
