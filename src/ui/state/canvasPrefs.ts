// Local canvas display preferences (not project data): the space kept clear for the host chat
// composer that floats over the bottom-right corner. Used by fitView / revealNode; adjustable and
// switchable-off from 自定义中心 → 画布.
import { signal } from '@preact/signals';

export interface HostReserve {
  enabled: boolean;
  width: number;
  height: number;
}

export const HOST_RESERVE_DEFAULTS: HostReserve = { enabled: true, width: 576, height: 120 };

const KEY = 'storydesk:canvas-prefs:v1';

const clampNum = (n: unknown, min: number, max: number, fallback: number): number => {
  if (n == null || n === '') return fallback;
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
};

function load(): HostReserve {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<HostReserve>;
    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : HOST_RESERVE_DEFAULTS.enabled,
      width: clampNum(raw.width, 0, 2000, HOST_RESERVE_DEFAULTS.width),
      height: clampNum(raw.height, 0, 800, HOST_RESERVE_DEFAULTS.height),
    };
  } catch {
    return { ...HOST_RESERVE_DEFAULTS };
  }
}

export const hostReserve = signal<HostReserve>(load());

export function setHostReserve(patch: Partial<HostReserve>): void {
  const prev = hostReserve.value;
  const next: HostReserve = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : prev.enabled,
    width: patch.width != null ? clampNum(patch.width, 0, 2000, prev.width) : prev.width,
    height: patch.height != null ? clampNum(patch.height, 0, 800, prev.height) : prev.height,
  };
  hostReserve.value = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage may be unavailable */
  }
}
