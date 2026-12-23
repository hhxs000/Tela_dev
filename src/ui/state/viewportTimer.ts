// One timer slot for the debounced viewport save (canvas/viewport.ts). Kept in a leaf module so
// undo / redo (state/queue.ts) and 整理 can cancel a pending save without importing the canvas.
let timer = 0;

export function setViewportTimer(id: number): void {
  timer = id;
}

export function clearViewportTimer(): void {
  if (timer) {
    clearTimeout(timer);
    timer = 0;
  }
}
