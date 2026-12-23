// Shapes of the data the server sends to the panel (mirrors src/server/api.ts).
import type { Custom, Project } from '../../core/types';

export interface ProviderCfg {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  kind: 'openai-compatible';
  /** only present in the UI's local copy of what the user typed; the server never echoes keys */
  apiKey?: string;
  hasKey?: boolean;
}

export interface StudioSettings {
  baseUrl: string;
  installDir: string;
  modelDir: string;
}

export interface PublicConfig {
  dataDir: string;
  projectsRoot: string;
  workspace: string | null;
  ai: { providers: ProviderCfg[]; activeProviderId: string | null };
  studio: StudioSettings;
  lastProject: string | null;
}

export interface ProjectListItem {
  name: string;
  path: string;
  title: string;
  updatedAt: string;
  revision: number;
  episodes: number;
  scenes: number;
}

export interface Bootstrap {
  config: PublicConfig;
  custom: Custom;
  projects: ProjectListItem[];
  active: { path: string } | null;
  webUrl: string | null;
  version: string;
}

export interface AiResult {
  skill: string;
  summary: string;
  ops?: unknown[];
  report?: string;
  raw?: string;
}

export interface LintIssue {
  rule: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  episodeId?: string;
  sceneId?: string;
  blockId?: string;
  shotId?: string;
}

export interface SnapshotItem {
  id: string;
  note: string;
  savedAt: string;
  revision?: number;
  bytes?: number;
}

export interface ExportedFile {
  format: string;
  path: string;
  name: string;
  bytes: number;
}

export type Loaded = { project: Project; path: string };
