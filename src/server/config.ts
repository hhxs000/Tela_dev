// User config (providers + keys, projectsRoot, lastProject) and customisation (自定义中心 data).
// API keys live only in <dataDir>/config.json and never leave the process except to the provider itself.
import { join } from 'node:path';
import { defaultCustom, PALETTE } from '../core/defaults';
import { ApiError, readJson, writeJsonAtomic } from './env';
import type { Paths } from './env';
import type { ColumnDef, Custom, DurationPreset, FrameworkDef, BlockTypeDef } from '../core/types';

export interface ProviderCfg {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  kind: 'openai-compatible';
}

export interface StudioCfg {
  /** local Tela Studio address (loopback only); default 127.0.0.1:17860 */
  baseUrl: string;
  /** optional install folder; empty = search common locations */
  installDir: string;
  /** optional model folder override; empty = Studio's own models_dir when connected */
  modelDir: string;
}

export interface Config {
  ai: { providers: ProviderCfg[]; activeProviderId: string };
  studio: StudioCfg;
  projectsRoot?: string;
  lastProject?: string;
}

export const DEFAULT_STUDIO_BASE_URL = 'http://127.0.0.1:17860';

export function defaultStudio(): StudioCfg {
  return { baseUrl: DEFAULT_STUDIO_BASE_URL, installDir: '', modelDir: '' };
}

function normalizeStudio(raw: unknown): StudioCfg {
  const value = (raw ?? {}) as Record<string, unknown>;
  const baseUrl = asStr(value.baseUrl).trim().replace(/\/+$/, '');
  return {
    baseUrl: baseUrl || DEFAULT_STUDIO_BASE_URL,
    installDir: asStr(value.installDir).trim(),
    modelDir: asStr(value.modelDir).trim(),
  };
}

export interface ProviderPublic {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  kind: 'openai-compatible';
}

export interface PublicConfig {
  dataDir: string;
  projectsRoot: string;
  workspace: string;
  ai: { providers: ProviderPublic[]; activeProviderId: string };
  /** Studio address / install folder / optional model folder — local paths only, no secrets */
  studio: StudioCfg;
  lastProject?: string;
}

const SEED_PROVIDERS: ProviderCfg[] = [
  { id: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6', apiKey: '', kind: 'openai-compatible' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '', kind: 'openai-compatible' },
  { id: 'ollama', label: 'Ollama（本机）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3', apiKey: '', kind: 'openai-compatible' },
  { id: 'custom', label: '自定义', baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' },
];

const asStr = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

function normalizeProvider(value: unknown, fallbackId: string): ProviderCfg {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    id: asStr(raw.id, fallbackId) || fallbackId,
    label: asStr(raw.label, fallbackId),
    baseUrl: asStr(raw.baseUrl).replace(/\/+$/, ''),
    model: asStr(raw.model),
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
    kind: 'openai-compatible',
  };
}

export function defaultConfig(): Config {
  return { ai: { providers: structuredClone(SEED_PROVIDERS), activeProviderId: 'glm' }, studio: defaultStudio() };
}

/** Stored providers override the seeds by id; unknown stored ids are kept at the end. */
export function mergeProviders(stored: unknown): ProviderCfg[] {
  const out: ProviderCfg[] = SEED_PROVIDERS.map((seed) => structuredClone(seed));
  if (Array.isArray(stored)) {
    for (const raw of stored) {
      const provider = normalizeProvider(raw, 'custom');
      const at = out.findIndex((p) => p.id === provider.id);
      if (at >= 0) out[at] = { ...out[at], ...provider };
      else out.push(provider);
    }
  }
  return out;
}

export function normalizeConfig(value: unknown): Config {
  const raw = (value ?? {}) as Record<string, unknown>;
  const ai = (raw.ai ?? {}) as Record<string, unknown>;
  const config: Config = {
    ai: {
      providers: mergeProviders(ai.providers),
      activeProviderId: asStr(ai.activeProviderId, 'glm'),
    },
    studio: normalizeStudio(raw.studio),
  };
  if (typeof raw.projectsRoot === 'string' && raw.projectsRoot.trim()) config.projectsRoot = raw.projectsRoot;
  if (typeof raw.lastProject === 'string' && raw.lastProject.trim()) config.lastProject = raw.lastProject;
  return config;
}

export function loadConfig(paths: Paths): Config {
  return normalizeConfig(readJson(joinData(paths, 'config.json')));
}

export function saveConfig(paths: Paths, config: Config): void {
  writeJsonAtomic(joinData(paths, 'config.json'), config);
}

/** Provider patch: array form or per-id record; `apiKey: ''` keeps the stored key, `null` clears it,
 *  a whole `null` value deletes that provider (refused while active or when it is the last one). */
export function applyConfigPatch(config: Config, patch: unknown): Config {
  const raw = (patch ?? {}) as Record<string, unknown>;
  const out: Config = structuredClone(config);
  if (typeof raw.projectsRoot === 'string') out.projectsRoot = raw.projectsRoot.trim() || undefined;
  if (raw.studio && typeof raw.studio === 'object' && !Array.isArray(raw.studio)) {
    out.studio = normalizeStudio({ ...out.studio, ...(raw.studio as Record<string, unknown>) });
  }
  const ai = (raw.ai ?? {}) as Record<string, unknown>;
  if (ai.activeProviderId != null) out.ai.activeProviderId = asStr(ai.activeProviderId, out.ai.activeProviderId);
  if (ai.providers !== undefined) {
    const updates: { id: string; value: Record<string, unknown> | null }[] = [];
    if (Array.isArray(ai.providers)) {
      ai.providers.forEach((p, i) => updates.push({ id: asStr((p as Record<string, unknown>)?.id, `p${i}`), value: (p ?? {}) as Record<string, unknown> }));
    } else if (ai.providers && typeof ai.providers === 'object') {
      for (const [id, value] of Object.entries(ai.providers as Record<string, unknown>)) {
        updates.push({ id, value: value === null ? null : { ...(value as Record<string, unknown>), id } });
      }
    }
    for (const { id, value } of updates) {
      if (value === null) {
        const at = out.ai.providers.findIndex((p) => p.id === id);
        if (at < 0) continue;
        if (out.ai.activeProviderId === id) throw new ApiError('invalid', `供应商「${id}」正在使用中——先把可用供应商切换到别的再删除`);
        if (out.ai.providers.length <= 1) throw new ApiError('invalid', '至少要保留一个 AI 供应商');
        out.ai.providers.splice(at, 1);
        continue;
      }
      let provider = out.ai.providers.find((p) => p.id === id);
      if (!provider) {
        provider = { id, label: asStr(value.label, id), baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' };
        out.ai.providers.push(provider);
      }
      if (value.label != null) provider.label = asStr(value.label, provider.label);
      if (value.baseUrl != null) provider.baseUrl = asStr(value.baseUrl).replace(/\/+$/, '');
      if (value.model != null) provider.model = asStr(value.model);
      if (value.kind != null) provider.kind = 'openai-compatible';
      if ('apiKey' in value) {
        if (value.apiKey === null) provider.apiKey = '';
        else if (typeof value.apiKey === 'string' && value.apiKey !== '') provider.apiKey = value.apiKey;
        // empty string keeps the stored key
      }
    }
  }
  return out;
}

/** The config the panel may see: no keys, only hasKey flags. */
export function publicConfig(paths: Paths, config: Config, projectsRoot: string): PublicConfig {
  return {
    dataDir: paths.dataDir,
    projectsRoot,
    workspace: paths.workspace,
    ai: {
      providers: config.ai.providers.map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, model: p.model, hasKey: !!p.apiKey, kind: p.kind })),
      activeProviderId: config.ai.activeProviderId,
    },
    studio: { ...config.studio },
    lastProject: config.lastProject,
  };
}

export function providerById(config: Config, id?: string): ProviderCfg | undefined {
  const wanted = id?.trim() || config.ai.activeProviderId;
  return config.ai.providers.find((p) => p.id === wanted);
}

// ---------------------------------------------------------------------------
// Custom (自定义中心)
// ---------------------------------------------------------------------------

const BLOCK_KINDS = new Set(['action', 'environment', 'dialogue', 'transition', 'sound', 'music', 'lyric', 'super', 'shot', 'note', 'custom']);
const COLUMN_IDS = new Set(['no', 'duration', 'size', 'angle', 'movement', 'visual', 'dialogue', 'sfx', 'music', 'transition', 'refs', 'firstFrame', 'prompt', 'status', 'notes']);

function mergeById<T extends { id: string }>(stored: unknown, defaults: T[], normalize: (raw: Record<string, unknown>, fallbackId: string) => T | null): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  if (Array.isArray(stored)) {
    for (const raw of stored) {
      const item = normalize((raw ?? {}) as Record<string, unknown>, `x${out.length}`);
      if (item && !seen.has(item.id)) {
        out.push(item);
        seen.add(item.id);
      }
    }
  }
  // defaults the user has not overridden (or deleted) come last, so new built-ins always appear
  for (const d of defaults) {
    if (!seen.has(d.id)) out.push(d);
  }
  return out;
}

function normalizeBlockType(raw: Record<string, unknown>, fallbackId: string): BlockTypeDef | null {
  const kind = asStr(raw.kind);
  if (!BLOCK_KINDS.has(kind)) return null;
  return {
    id: asStr(raw.id, fallbackId),
    label: asStr(raw.label, '自定义'),
    kind: kind as BlockTypeDef['kind'],
    color: /^#[0-9a-fA-F]{3,8}$/.test(asStr(raw.color)) ? asStr(raw.color) : PALETTE.neutral,
    builtIn: raw.builtIn === true,
    hint: raw.hint === undefined ? undefined : asStr(raw.hint),
  };
}

function normalizeColumn(raw: Record<string, unknown>, fallbackId: string): ColumnDef | null {
  const id = asStr(raw.id, fallbackId);
  if (!COLUMN_IDS.has(id)) return null;
  return {
    id: id as ColumnDef['id'],
    label: asStr(raw.label, id),
    width: Math.max(30, Math.min(600, Number(raw.width) || 80)),
    on: raw.on !== false,
  };
}

function normalizePreset(raw: Record<string, unknown>, fallbackId: string): DurationPreset | null {
  const seconds = Number(raw.seconds);
  if (!(seconds >= 0.5 && seconds <= 600)) return null;
  return { id: asStr(raw.id, fallbackId), label: asStr(raw.label, '自定义'), seconds, note: asStr(raw.note) };
}

function normalizeFramework(raw: Record<string, unknown>, fallbackId: string): FrameworkDef | null {
  const beats = Array.isArray(raw.beats)
    ? raw.beats
        .map((b) => {
          const beat = (b ?? {}) as Record<string, unknown>;
          return { name: asStr(beat.name), percent: Number(beat.percent) || 0, hint: asStr(beat.hint) };
        })
        .filter((b) => b.name)
    : [];
  if (!beats.length) return null;
  return { id: asStr(raw.id, fallbackId), label: asStr(raw.label, '自定义'), description: asStr(raw.description), beats };
}

function normalizeVocab(raw: unknown, fallback: Custom['vocab']): Custom['vocab'] {
  const src = (raw ?? {}) as Record<string, unknown>;
  const list = (key: string): string[] => {
    const v = src[key];
    return Array.isArray(v) && v.some((x) => typeof x === 'string' && x.trim())
      ? v.map((x) => asStr(x).trim()).filter(Boolean)
      : fallback[key as keyof Custom['vocab']];
  };
  return { sizes: list('sizes'), angles: list('angles'), movements: list('movements'), transitions: list('transitions'), times: list('times') };
}

/** Stored customisation merged over the defaults: user edits win, new built-ins appear automatically. */
export function mergeCustom(stored: unknown): Custom {
  const d = defaultCustom();
  const raw = (stored ?? {}) as Record<string, unknown>;
  const templates = (raw.promptTemplates ?? {}) as Record<string, unknown>;
  return {
    blockTypes: mergeById(raw.blockTypes, d.blockTypes, normalizeBlockType),
    columns: mergeById(raw.columns, d.columns, normalizeColumn),
    presets: mergeById(raw.presets, d.presets, normalizePreset),
    frameworks: mergeById(raw.frameworks, d.frameworks, normalizeFramework),
    vocab: normalizeVocab(raw.vocab, d.vocab),
    promptTemplates: {
      t2v: asStr(templates.t2v, d.promptTemplates.t2v) || d.promptTemplates.t2v,
      i2v: asStr(templates.i2v, d.promptTemplates.i2v) || d.promptTemplates.i2v,
    },
  };
}

export function loadCustom(paths: Paths): Custom {
  return mergeCustom(readJson(joinData(paths, 'custom.json')));
}

/** Stores the user's object as-is (validated) and returns the merged view. */
export function saveCustom(paths: Paths, value: unknown): Custom {
  const merged = mergeCustom(value);
  writeJsonAtomic(joinData(paths, 'custom.json'), value ?? {});
  return merged;
}

function joinData(paths: Paths, name: string): string {
  return join(paths.dataDir, name);
}
