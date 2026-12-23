// 「关于」section of the 自定义中心: version line, a five-step usage recap and the keyboard
// shortcut list. Pure display, nothing interactive beyond reading S.boot.
import type { ComponentChildren } from 'preact';
import { S } from '../../state/store';
import { Group, Row, Section } from './shared';

const STEPS = [
  '在「画布」把场次卡片摆开，双击空白处可以直接加卡。',
  '「剧本页」里用积木块写戏：动作、对白、转场，一行一件事。',
  '「结构板 / 分镜表」把每场拆成 5 秒左右的镜头，填画面与声音。',
  '「设定」里给人物和地点写死外形，AI 生成时才不会走样。',
  '「创作台」让 AI 起草整段剧本或分镜，草稿先预览、再应用。',
];

const key = (k: string) => <span class="kbd">{k}</span>;

const SHORTCUTS: { label: string; keys: ComponentChildren }[] = [
  { label: '撤销 / 重做', keys: <>{key('Ctrl')}+{key('Z')} / {key('Ctrl')}+{key('Shift')}+{key('Z')}</> },
  { label: '新积木', keys: key('Enter') },
  { label: '换类型', keys: key('Tab') },
  { label: '移动积木', keys: <>{key('Alt')}+{key('↑')} {key('↓')}</> },
  { label: '移除选中卡片', keys: key('Delete') },
  { label: '添加卡片', keys: '双击空白处' },
  { label: '适配画布', keys: key('0') },
];

export function AboutSection() {
  return (
    <>
      <Section title="关于" sub="剧本分镜台">
        <Group>
          <Row label="版本">
            <span class="num set-value">{S.boot.value?.version || '—'}</span>
          </Row>
        </Group>
      </Section>
      <Section title="怎么用">
        <Group>
          {STEPS.map((text, i) => (
            <div key={i} class="set-row">
              <span class="set-no">{i + 1}</span>
              <span class="set-label">{text}</span>
            </div>
          ))}
        </Group>
      </Section>
      <Section title="快捷键">
        <Group>
          {SHORTCUTS.map((s) => (
            <Row key={s.label} label={s.label}>
              <span class="kbd-row">{s.keys}</span>
            </Row>
          ))}
        </Group>
      </Section>
    </>
  );
}
