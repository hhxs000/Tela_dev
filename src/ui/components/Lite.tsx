// Very small Markdown-ish renderer for AI reports: headings, lists, bold, code, [E]/[W]/[I] badges.
import { h } from 'preact';
import type { ComponentChild } from 'preact';

const BADGE: Record<string, string> = { '[E]': 'bad', '[W]': 'warn', '[I]': 'info' };

export function inline(text: string, keyPrefix = ''): ComponentChild[] {
  const out: ComponentChild[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[E\]|\[W\]|\[I\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (BADGE[tok]) out.push(h('span', { class: `badge ${BADGE[tok]}`, key: keyPrefix + i }, tok === '[E]' ? '错误' : tok === '[W]' ? '提醒' : '建议'));
    else if (tok.startsWith('**')) out.push(h('strong', { key: keyPrefix + i }, tok.slice(2, -2)));
    else out.push(h('code', { key: keyPrefix + i }, tok.slice(1, -1)));
    last = m.index + tok.length;
    i++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Lite({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out: ComponentChild[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    out.push(
      h(
        list.ordered ? 'ol' : 'ul',
        { key: `l${out.length}` },
        list.items.map((item, i) => h('li', { key: i }, inline(item, `i${i}`))),
      ),
    );
    list = null;
  };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      if (!list || list.ordered !== !!numbered) {
        flush();
        list = { ordered: !!numbered, items: [] };
      }
      list.items.push((bullet ?? numbered)![1]);
      return;
    }
    flush();
    if (!line.trim()) return;
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    if (head) out.push(h(head[1].length <= 2 ? 'h4' : 'h5', { key: `h${i}` }, inline(head[2], `h${i}`)));
    else out.push(h('p', { key: `p${i}` }, inline(line, `p${i}`)));
  });
  flush();
  return h('div', { class: 'lite' }, out);
}
