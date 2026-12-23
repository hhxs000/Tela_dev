// Toast messages: short, bottom-centre, Tela style. Errors stay longer.
import { signal } from '@preact/signals';

type ToastItem = { id: number; text: string; kind: 'info' | 'err' };

const items = signal<ToastItem[]>([]);
let seq = 0;

export function dismissToast(id: number) {
  items.value = items.value.filter((t) => t.id !== id);
}

export function toast(text: string, kind: 'info' | 'err' = 'info') {
  const id = ++seq;
  items.value = [...items.value.slice(-2), { id, text, kind }];
  setTimeout(() => dismissToast(id), kind === 'err' ? 8000 : 2800);
}

/** Collapses an applyOps change list into one toast. */
export function toastChanges(changes: string[]) {
  if (!changes.length) return;
  const unique = [...new Set(changes)];
  const shown = unique.slice(0, 4).join('\n') + (unique.length > 4 ? `\n…另有 ${unique.length - 4} 处` : '');
  toast(shown);
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export function ToastHost() {
  return (
    <div class="toast-wrap">
      {items.value.map((t) => (
        <div key={t.id} class={`toast${t.kind === 'err' ? ' err' : ''}`} onClick={() => dismissToast(t.id)}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
