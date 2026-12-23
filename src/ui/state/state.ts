// The panel's signals: the S record (mode / project / view / selection / …), the derived computeds
// (episode, totals, settings, hasAi) and the view registry + small lookup helpers. Leaf module —
// every other state module and the store facade import it, so it must not import any of them.
import { computed, signal } from '@preact/signals';
import { defaultCustom, withCurrentBlockColors } from '../../core/defaults';
import { episodeTotals } from '../../core/selectors';
import type { BlockTypeDef, Custom, Project, Viewport } from '../../core/types';
import type { IconName } from '../chrome/icons';
import type { Transport } from '../lib/transport';
import type { Bootstrap, LintIssue } from '../lib/types';

export type ViewId = 'canvas' | 'script' | 'structure' | 'board' | 'assets' | 'bible' | 'settings' | 'env';

export const VIEWS: { id: ViewId; label: string; short: string; icon: IconName }[] = [
  { id: 'canvas', label: '画布', short: '画布', icon: 'layers' },
  { id: 'script', label: '剧本页', short: '剧本', icon: 'script' },
  { id: 'structure', label: '结构板', short: '结构', icon: 'grid' },
  { id: 'board', label: '分镜表', short: '分镜', icon: 'table' },
  { id: 'assets', label: '素材', short: '素材', icon: 'image' },
  { id: 'bible', label: '设定', short: '设定', icon: 'users' },
];

export type SaveState = 'saved' | 'saving' | 'error';

export interface FocusTarget {
  episodeId: string;
  sceneId?: string;
  blockId?: string;
  shotId?: string;
  nonce: number;
}

export const S = {
  transport: null as Transport | null,
  mode: signal<'boot' | 'ready' | 'error'>('boot'),
  error: signal<string | null>(null),
  boot: signal<Bootstrap | null>(null),
  project: signal<Project | null>(null),
  projectPath: signal<string | null>(null),
  serverRevision: signal<number | null>(null),
  custom: signal<Custom>(defaultCustom()),
  view: signal<ViewId>('canvas'),
  episodeId: signal<string | null>(null),
  /** selected node ids on the canvas */
  selection: signal<string[]>([]),
  /** the shot picked inside a storyboard card (row / table row / production panel); null = none */
  selectedShotId: signal<string | null>(null),
  /** what the canvas should scroll to / highlight */
  focus: signal<FocusTarget | null>(null),
  /** bumps every time the project was replaced from outside (agent edit) */
  externalVersion: signal(0),
  saveState: signal<SaveState>('saved'),
  lastSavedAt: signal<number | null>(null),
  aiBusy: signal(false),
  lint: signal<LintIssue[] | null>(null),
  canUndo: signal(false),
  canRedo: signal(false),
  /** set by other views to ask the canvas to centre a node */
  canvasCommand: signal<{ type: 'focus'; nodeId: string } | { type: 'fit' } | null>(null),
};

/** the canvas camera (world → screen); lives here so undo / redo can restore a saved viewport */
export const vp = signal<Viewport>({ x: 60, y: 40, zoom: 1 });

export const episode = computed(() => {
  const p = S.project.value;
  if (!p) return null;
  return p.episodes.find((e) => e.id === S.episodeId.value) ?? p.episodes[0] ?? null;
});

export const totals = computed(() => {
  const p = S.project.value;
  const e = episode.value;
  return p && e ? episodeTotals(p, e, S.custom.value.blockTypes) : null;
});

export const settings = computed(() => S.project.value?.settings ?? null);

export const hasAi = computed(() => {
  const ai = S.boot.value?.config.ai;
  if (!ai) return false;
  const active = ai.providers.find((p) => p.id === ai.activeProviderId);
  return !!active?.hasKey || (active?.id === 'ollama');
});

// ---------------------------------------------------------------------------
// derived helpers
// ---------------------------------------------------------------------------

export const blockTypes = (): BlockTypeDef[] => S.custom.value.blockTypes;
export const blockDef = (id: string): BlockTypeDef | undefined => blockTypes().find((t) => t.id === id);
export const sceneNo = (project: Project, sceneId: string): number => {
  for (const e of project.episodes) {
    const i = e.scenes.indexOf(sceneId);
    if (i >= 0) return i + 1;
  }
  return 0;
};
export const refKind = (project: Project, id: string): 'character' | 'location' | 'asset' | null =>
  project.characters[id] ? 'character' : project.locations[id] ? 'location' : project.assets[id] ? 'asset' : null;

/** Merge saved customisations over the built-in defaults so a new built-in keeps appearing. */
export function withDefaults(custom: Custom | undefined): Custom {
  const d = defaultCustom();
  if (!custom) return d;
  const merge = <T extends { id: string }>(def: T[], got: T[] | undefined): T[] => [...(got ?? def), ...def.filter((x) => !got?.some((g) => g.id === x.id))];
  return {
    ...custom,
    blockTypes: merge(d.blockTypes, withCurrentBlockColors(custom.blockTypes)),
    columns: merge(d.columns, custom.columns),
    presets: merge(d.presets, custom.presets),
    vocab: { ...d.vocab, ...(custom.vocab ?? {}) },
    promptTemplates: { ...d.promptTemplates, ...(custom.promptTemplates ?? {}) },
    frameworks: merge(d.frameworks, custom.frameworks),
  };
}
