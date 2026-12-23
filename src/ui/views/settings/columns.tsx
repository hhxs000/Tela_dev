// 「分镜列」section of the 自定义中心: the shot table's columns (visible / label / width / order),
// edited row by row and persisted through editCustom.
import { useState } from 'preact/hooks';
import { defaultCustom } from '../../../core/defaults';
import { IconBtn } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { toast } from '../../chrome/Toast';
import { S } from '../../state/store';
import { editCustom, Group, NumInput, Section } from './shared';

const COLUMNS = '110px minmax(80px, 1fr) 80px 60px';

export function ColumnsSection() {
  const columns = S.custom.value.columns;
  const move = (index: number, delta: number) =>
    editCustom((c) => {
      const cols = [...c.columns];
      const to = index + delta;
      if (to < 0 || to >= cols.length) return c;
      [cols[index], cols[to]] = [cols[to], cols[index]];
      return { ...c, columns: cols };
    });
  return (
    <Section
      title="分镜列"
      actions={
        <IconBtn
          icon="undo"
          title="恢复默认"
          onClick={() =>
            void confirmDialog({ title: '恢复默认分镜列？', body: '列的顺序、宽度和开关都会还原。', okLabel: '恢复' }).then((ok) => {
              if (ok) editCustom((c) => ({ ...c, columns: defaultCustom().columns }), () => toast('已恢复默认分镜列'));
            })
          }
        />
      }
    >
      <Group>
        <div class="set-th" style={{ gridTemplateColumns: COLUMNS }}>
          <span>显示</span>
          <span>列名</span>
          <span>宽度</span>
          <span>排序</span>
        </div>
        {columns.map((col, i) => (
          <ColumnRow key={col.id} id={col.id} on={col.on} label={col.label} width={col.width} index={i} last={i === columns.length - 1} onPatch={patchColumn} onMove={move} />
        ))}
      </Group>
    </Section>
  );
}

function patchColumn(id: string, part: Partial<{ on: boolean; label: string; width: number }>) {
  editCustom((c) => ({ ...c, columns: c.columns.map((x) => (x.id === id ? { ...x, ...part } : x)) }));
}

function ColumnRow({
  id,
  on,
  label,
  width,
  index,
  last,
  onPatch,
  onMove,
}: {
  id: string;
  on: boolean;
  label: string;
  width: number;
  index: number;
  last: boolean;
  onPatch: (id: string, part: Partial<{ on: boolean; label: string; width: number }>) => void;
  onMove: (index: number, delta: number) => void;
}) {
  const [name, setName] = useState(label);
  return (
    <div class="edit-row" style={{ gridTemplateColumns: COLUMNS }}>
      <input type="checkbox" class="set-check" title="显示这一列" aria-label="显示这一列" checked={on} onChange={(e) => onPatch(id, { on: (e.currentTarget as HTMLInputElement).checked })} />
      <input class="input" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={() => name !== label && onPatch(id, { label: name })} />
      <NumInput value={width} step={10} min={40} max={600} onCommit={(n) => onPatch(id, { width: n })} />
      <span class="row" style={{ gap: 2 }}>
        <IconBtn icon="arrow-up" small title="上移" disabled={index === 0} onClick={() => onMove(index, -1)} />
        <IconBtn icon="arrow-down" small title="下移" disabled={last} onClick={() => onMove(index, 1)} />
      </span>
    </div>
  );
}
