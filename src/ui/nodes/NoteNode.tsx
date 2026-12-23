// Note card: a sticky note whose text lives in the layout.
import type { NodeBox } from '../../core/types';
import { firstLine } from '../../core/text';
import { NodeFrame } from '../canvas/CanvasView';
import { commitLive, episode, flushLive } from '../state/store';

export function NoteNode({ id, box }: { id: string; box: NodeBox }) {
  const ep = episode.value!;
  return (
    <NodeFrame id={id} box={box} icon="sticky" title="便签" hasIn={false} summary={firstLine(box.text) || '空便签'}>
      <textarea
        class="note-text"
        placeholder="随手记：灵感、待办、台词…"
        value={box.text ?? ''}
        onInput={(e) => commitLive(`note:${id}`, [{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: { text: (e.currentTarget as HTMLTextAreaElement).value } } }])}
        onBlur={() => flushLive()}
      />
    </NodeFrame>
  );
}
