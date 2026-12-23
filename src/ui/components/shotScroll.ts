// Scroll a shot row into view inside its own card / page. Using row.scrollIntoView() directly on
// the canvas can scroll the overflow:hidden .canvas sideways (inline: nearest) and shift the whole
// stage — so for canvas cards only the card body's scrollTop changes, never scrollLeft.
export function scrollRowIntoView(row: HTMLElement | null | undefined, block: 'center' | 'nearest' = 'nearest'): void {
  if (!row) return;
  const scrollIn = (box: HTMLElement) => {
    const r = row.getBoundingClientRect();
    const s = box.getBoundingClientRect();
    if (block === 'center') box.scrollTop += r.top + r.height / 2 - (s.top + s.height / 2);
    else if (r.top < s.top) box.scrollTop -= s.top - r.top;
    else if (r.bottom > s.bottom) box.scrollTop += r.bottom - s.bottom;
  };
  const card = row.closest<HTMLElement>('.node-body, .shots-wrap');
  if (card) {
    scrollIn(card);
    return;
  }
  for (let a = row.parentElement; a; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && a.scrollHeight > a.clientHeight + 1) {
      scrollIn(a);
      return;
    }
  }
  row.scrollIntoView({ block, inline: 'nearest' });
}
