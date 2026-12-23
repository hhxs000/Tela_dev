// 「画布」 section of the 自定义中心: the space kept clear for the host chat composer floating over
// the bottom-right corner. A local display preference (localStorage), not project data.
import { setHostReserve, hostReserve } from '../../state/canvasPrefs';
import { Group, NumInput, Row, Section } from './shared';

export function CanvasSection() {
  const pref = hostReserve.value;
  return (
    <Section
      title="画布"
      note="右下角留给 ZCode 的对话输入框。开着避让时，「整理画布」「适配画布」和定位卡片会把内容留在它上方；它只影响取景，不改卡片坐标。关掉后内容可以使用整个右下角。"
    >
      <Group>
        <Row label="避让宿主对话">
          <input
            type="checkbox"
            class="set-check"
            aria-label="避让宿主对话"
            checked={pref.enabled}
            onChange={(e) => setHostReserve({ enabled: (e.currentTarget as HTMLInputElement).checked })}
          />
        </Row>
        <Row label="预留宽度（px）">
          <NumInput value={pref.width} step={20} min={0} max={2000} onCommit={(n) => setHostReserve({ width: n })} />
        </Row>
        <Row label="预留高度（px）">
          <NumInput value={pref.height} step={10} min={0} max={800} onCommit={(n) => setHostReserve({ height: n })} />
        </Row>
      </Group>
    </Section>
  );
}
