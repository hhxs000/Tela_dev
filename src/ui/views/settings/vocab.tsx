// 「词表」section of the 自定义中心: the comma-separated word lists (景别 / 角度 / 运镜 / 转场 /
// 时间) that feed the shot table's dropdown suggestions, saved on blur through editCustom.
import { useState } from 'preact/hooks';
import { splitList } from '../../../core/text';
import { S } from '../../state/store';
import { editCustom, Group, Row, Section } from './shared';

const VOCAB_FIELDS: { key: 'sizes' | 'angles' | 'movements' | 'transitions' | 'times'; label: string }[] = [
  { key: 'sizes', label: '景别' },
  { key: 'angles', label: '角度' },
  { key: 'movements', label: '运镜' },
  { key: 'transitions', label: '转场' },
  { key: 'times', label: '时间' },
];

function VocabField({ field, label, value }: { field: 'sizes' | 'angles' | 'movements' | 'transitions' | 'times'; label: string; value: string[] }) {
  const [text, setText] = useState(value.join('，'));
  return (
    <Row label={label} class="is-grow">
      <input
        class="input"
        value={text}
        onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
        onBlur={() => {
          const list = splitList(text);
          if (list.join('，') !== value.join('，')) editCustom((c) => ({ ...c, vocab: { ...c.vocab, [field]: list } }));
        }}
      />
    </Row>
  );
}

export function VocabSection() {
  const vocab = S.custom.value.vocab;
  return (
    <Section title="词表" note="每行用逗号分隔，输入框失焦后保存；这些词会出现在分镜表的下拉建议里。">
      <Group>
        {VOCAB_FIELDS.map((f) => (
          <VocabField key={f.key} field={f.key} label={f.label} value={vocab[f.key]} />
        ))}
      </Group>
    </Section>
  );
}
