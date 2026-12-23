// Per-board display mode (镜头 rows / 表格) — a local UI preference, never written to project.json.
// Existing projects open in shot mode without changing their node sizes or coordinates; the table
// stays one click away and keeps all of its editing, split and export behaviour.
import { signal } from '@preact/signals';

export type BoardMode = 'shots' | 'table';

const KEY = 'storydesk:board-mode:v1';

function load(): Record<string, BoardMode> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, BoardMode> = {};
    if (raw && typeof raw === 'object') {
      for (const [id, mode] of Object.entries(raw)) if (mode === 'shots' || mode === 'table') out[id] = mode;
    }
    return out;
  } catch {
    return {};
  }
}

export const boardModes = signal<Record<string, BoardMode>>(load());

export function boardModeOf(nodeId: string): BoardMode {
  return boardModes.value[nodeId] ?? 'shots';
}

export function setBoardMode(nodeId: string, mode: BoardMode): void {
  if (boardModes.value[nodeId] === mode) return;
  boardModes.value = { ...boardModes.value, [nodeId]: mode };
  try {
    localStorage.setItem(KEY, JSON.stringify(boardModes.value));
  } catch {
    /* storage may be unavailable */
  }
}
