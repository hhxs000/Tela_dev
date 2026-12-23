// Inline icon set (24×24, stroked) in the spirit of Lucide — no runtime dependency.
import { h } from 'preact';
import type { VNode } from 'preact';

const PATHS = {
  plus: [<path d="M5 12h14" />, <path d="M12 5v14" />],
  x: [<path d="M18 6 6 18" />, <path d="m6 6 12 12" />],
  check: [<path d="M20 6 9 17l-5-5" />],
  'chevron-down': [<path d="m6 9 6 6 6-6" />],
  'chevron-up': [<path d="m18 15-6-6-6 6" />],
  'chevron-right': [<path d="m9 18 6-6-6-6" />],
  'chevron-left': [<path d="m15 18-6-6 6-6" />],
  'arrow-right': [<path d="M5 12h14" />, <path d="m12 5 7 7-7 7" />],
  'arrow-up': [<path d="M12 19V5" />, <path d="m5 12 7-7 7 7" />],
  'arrow-down': [<path d="M12 5v14" />, <path d="m19 12-7 7-7-7" />],
  settings: [
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />,
    <circle cx="12" cy="12" r="3" />,
  ],
  undo: [<path d="M3 7v6h6" />, <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />],
  redo: [<path d="M21 7v6h-6" />, <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13" />],
  history: [<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />, <path d="M3 3v5h5" />, <path d="M12 7v5l4 2" />],
  trash: [
    <path d="M3 6h18" />,
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />,
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />,
    <path d="M10 11v6" />,
    <path d="M14 11v6" />,
  ],
  copy: [<rect x="8" y="8" width="14" height="14" rx="2" />, <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />],
  more: [<circle cx="12" cy="12" r="1" />, <circle cx="19" cy="12" r="1" />, <circle cx="5" cy="12" r="1" />],
  grip: [
    <circle cx="9" cy="5" r="1" />,
    <circle cx="9" cy="12" r="1" />,
    <circle cx="9" cy="19" r="1" />,
    <circle cx="15" cy="5" r="1" />,
    <circle cx="15" cy="12" r="1" />,
    <circle cx="15" cy="19" r="1" />,
  ],
  'zoom-in': [<circle cx="11" cy="11" r="8" />, <path d="m21 21-4.3-4.3" />, <path d="M11 8v6" />, <path d="M8 11h6" />],
  'zoom-out': [<circle cx="11" cy="11" r="8" />, <path d="m21 21-4.3-4.3" />, <path d="M8 11h6" />],
  fit: [
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />,
    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />,
    <path d="M3 16v3a2 2 0 0 0 2 2h3" />,
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />,
  ],
  download: [<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />, <path d="m7 10 5 5 5-5" />, <path d="M12 15V3" />],
  upload: [<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />, <path d="m17 8-5-5-5 5" />, <path d="M12 3v12" />],
  folder: [<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />],
  'external-link': [<path d="M15 3h6v6" />, <path d="M10 14 21 3" />, <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />],
  link: [
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />,
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />,
  ],
  alert: [<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />, <path d="M12 9v4" />, <path d="M12 17h.01" />],
  info: [<circle cx="12" cy="12" r="10" />, <path d="M12 16v-4" />, <path d="M12 8h.01" />],
  sparkle: [
    <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />,
  ],
  wand: [
    <path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72" />,
    <path d="m14 7 3 3" />,
    <path d="M5 6v4" />,
    <path d="M19 14v4" />,
    <path d="M10 2v2" />,
    <path d="M7 8H3" />,
    <path d="M21 16h-4" />,
    <path d="M11 3H9" />,
  ],
  stage: [<path d="M12 2 3 7v10l9 5 9-5V7z" />, <path d="m3 7 9 5 9-5" />, <path d="M12 12v10" />],
  film: [
    <path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z" />,
    <path d="m6.2 5.3 3.1 3.9" />,
    <path d="m12.4 3.4 3.1 4" />,
    <path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  ],
  script: [
    <path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4" />,
    <path d="M2 6h4" />,
    <path d="M2 10h4" />,
    <path d="M2 14h4" />,
    <path d="M2 18h4" />,
    <path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" />,
  ],
  grid: [<rect x="3" y="3" width="7" height="7" rx="1" />, <rect x="14" y="3" width="7" height="7" rx="1" />, <rect x="14" y="14" width="7" height="7" rx="1" />, <rect x="3" y="14" width="7" height="7" rx="1" />],
  table: [<rect x="3" y="3" width="18" height="18" rx="2" />, <path d="M3 9h18" />, <path d="M9 21V9" />],
  image: [<rect x="3" y="3" width="18" height="18" rx="2" />, <circle cx="9" cy="9" r="2" />, <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />],
  video: [<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />, <rect x="2" y="6" width="14" height="12" rx="2" />],
  audio: [<path d="M9 18V5l12-2v13" />, <circle cx="6" cy="18" r="3" />, <circle cx="18" cy="16" r="3" />],
  'map-pin': [<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />, <circle cx="12" cy="10" r="3" />],
  users: [<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />, <circle cx="9" cy="7" r="4" />, <path d="M22 21v-2a4 4 0 0 0-3-3.87" />, <path d="M16 3.13a4 4 0 0 1 0 7.75" />],
  user: [<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />, <circle cx="12" cy="7" r="4" />],
  clock: [<circle cx="12" cy="12" r="10" />, <path d="M12 6v6l4 2" />],
  scissors: [<circle cx="6" cy="6" r="3" />, <circle cx="6" cy="18" r="3" />, <path d="M20 4 8.12 15.88" />, <path d="M14.47 14.48 20 20" />, <path d="M8.12 9.12 12 13" />],
  layers: [
    <path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />,
    <path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" />,
    <path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />,
  ],
  'tally-3': [<path d="M4 4v16" />, <path d="M9 4v16" />, <path d="M14 5v14" />, <path d="M17 5l4 14" />],
  sticky: [<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11l5-5V5a2 2 0 0 0-2-2z" />, <path d="M15 3v4a2 2 0 0 0 2 2h4" />],
  type: [<path d="M4 7V4h16v3" />, <path d="M9 20h6" />, <path d="M12 4v16" />],
  refresh: [<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />, <path d="M21 3v5h-5" />],
  'file-text': [<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />, <path d="M14 2v4a2 2 0 0 0 2 2h4" />, <path d="M16 13H8" />, <path d="M16 17H8" />],
  activity: [<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />],
  maximize: [<path d="M8 3H5a2 2 0 0 0-2 2v3" />, <path d="M21 8V5a2 2 0 0 0-2-2h-3" />, <path d="M3 16v3a2 2 0 0 0 2 2h3" />, <path d="M16 21h3a2 2 0 0 0 2-2v-3" />],
  panel: [<rect x="3" y="3" width="18" height="18" rx="2" />, <path d="M15 3v18" />],
  save: [
    <path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />,
    <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" />,
    <path d="M7 3v4a1 1 0 0 0 1 1h7" />,
  ],
  blocks: [<rect x="3" y="12" width="7" height="9" rx="1" />, <rect x="14" y="12" width="7" height="9" rx="1" />, <rect x="8.5" y="3" width="7" height="7" rx="1" />],
  lock: [<rect x="3" y="11" width="18" height="11" rx="2" ry="2" />, <path d="M7 11V7a5 5 0 0 1 10 0v4" />],
  timer: [<path d="M10 2h4" />, <path d="m12 14 3-3" />, <circle cx="12" cy="14" r="8" />],
  columns: [<rect x="3" y="3" width="18" height="18" rx="2" />, <path d="M12 3v18" />, <path d="M8 3v18" />, <path d="M16 3v18" />],
  book: [<path d="M12 7v14" />, <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />],
  structure: [<path d="M21 12h-8" />, <path d="M21 6H8" />, <path d="M21 18h-8" />, <path d="M3 6v4c0 1.1.9 2 2 2h3" />, <path d="M3 10v6c0 1.1.9 2 2 2h3" />],
  storage: [<ellipse cx="12" cy="5" rx="9" ry="3" />, <path d="M3 5v14a9 3 0 0 0 18 0V5" />, <path d="M3 12a9 3 0 0 0 18 0" />],
} satisfies Record<string, VNode[]>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, stroke = 1.7, class: cls }: { name: IconName; size?: number; stroke?: number; class?: string }) {
  return (
    <svg
      class={`icon${cls ? ` ${cls}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={stroke}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {h('g', {}, PATHS[name])}
    </svg>
  );
}
