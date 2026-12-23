// ProjectStore: every way a project file gets created, opened, committed, replaced or rolled back.
// project.json is the source of truth (atomic writes); script.md is a regenerated mirror; snapshots
// are full copies under snapshots/.
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { applyOps, OpError, remapUnknownIdsWithMap, applyIdAliases } from '../core/ops';
import { createProject, defaultSettings } from '../core/defaults';
import { SCHEMA_VERSION, MAX_SHOT_SECONDS, MIN_SHOT_SECONDS } from '../core/types';
import { toScriptMarkdown } from '../core/markdown';
import { normalizeScenePreviz } from '../core/previz';
import { newId } from '../core/ids';
import type { Asset, Custom, Episode, Project, Scene } from '../core/types';
import type { Paths } from './env';
import { ApiError, asciiSlug, displayPath, ensureDir, readJson, stamp, writeJsonAtomic } from './env';
import { assetAbsolutePath } from './assets';

export interface ProjectListItem {
  name: string;
  path: string;
  title: string;
  updatedAt: string;
  revision: number;
  episodes: number;
  scenes: number;
}

export interface SnapshotInfo {
  id: string;
  note: string;
  savedAt: string;
  revision: number;
  bytes: number;
}

export interface OpenResult {
  project: Project;
  path: string;
}

export interface CommitResult extends OpenResult {
  changes: string[];
  /** values that were dropped because they are not an existing id (refs / cast / frames) */
  warnings: string[];
  /** only for remapped commits: invented id → the id it was saved under */
  ids?: Record<string, string>;
  /** only when a shot was split in the batch: first-half id → the new second-half id */
  splits?: Record<string, string>;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strList = (v: unknown): string[] => arr(v).map((x) => str(x)).filter(Boolean);
const optStr = (v: unknown): string | undefined => (v == null ? undefined : str(v));
const optNum = (v: unknown): number | undefined => (v == null ? undefined : num(v));
/** mtime of a file in ms, 0 when it cannot be read. */
function fileStamp(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

const SHOT_STATUSES = ['draft', 'ready', 'generating', 'done', 'rework'] as const;
const ASSET_KINDS = ['image', 'video', 'audio', 'text'] as const;
const SETTINGS = ['内', '外', '内外'] as const;

/**
 * Carry keys written by a newer build (unknown to this one) through normalization.
 * Without this, an older server process silently erases new fields such as scene.previz on its next save.
 */
function keepUnknown(target: object, source: Record<string, unknown>, known: readonly string[]): void {
  const out = target as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    if (!known.includes(key) && !(key in out)) out[key] = source[key];
  }
}

const PROJECT_KEYS = [
  'schema', 'id', 'title', 'createdAt', 'updatedAt', 'revision', 'logline', 'genre', 'format',
  'settings', 'characters', 'locations', 'assets', 'scenes', 'shots', 'episodes',
] as const;
const CHARACTER_KEYS = ['id', 'name', 'aliases', 'look', 'wardrobe', 'personality', 'voice', 'refs'] as const;
const LOCATION_KEYS = ['id', 'name', 'look', 'mood', 'refs'] as const;
const ASSET_KEYS = ['id', 'file', 'name', 'kind', 'label', 'tags', 'bytes', 'width', 'height', 'duration', 'text'] as const;
const SHOT_KEYS = [
  'id', 'sceneId', 'duration', 'size', 'angle', 'movement', 'visual', 'dialogue', 'dialogueBlockId',
  'sfx', 'music', 'transition', 'prompt', 'negative', 'refs', 'firstFrame', 'lastFrame', 'status', 'notes',
] as const;
const SCENE_KEYS = [
  'id', 'title', 'setting', 'locationId', 'locationText', 'time', 'tag', 'synopsis', 'cast', 'refs',
  'previz', 'blocks', 'shots',
] as const;
const BLOCK_KEYS = ['id', 'type', 'text', 'speaker', 'speakerLabel', 'aside', 'note'] as const;
const EPISODE_KEYS = ['id', 'title', 'synopsis', 'hook', 'scenes', 'layout'] as const;
const LAYOUT_KEYS = ['nodes', 'viewport'] as const;
const NODE_KEYS = ['x', 'y', 'w', 'h', 'text', 'sceneId'] as const;
const VIEWPORT_KEYS = ['x', 'y', 'zoom'] as const;

/** Turn anything JSON-ish into a safe Project; throws when the shape is hopeless. */
export function normalizeProject(value: unknown): Project {
  const raw = obj(value);
  if (raw.schema !== undefined && raw.schema !== SCHEMA_VERSION) {
    throw new ApiError('params', `不支持的工程格式（schema ${String(raw.schema)}，需要 ${SCHEMA_VERSION}）`);
  }
  const now = new Date().toISOString();
  const settings = { ...defaultSettings(), ...cleanSettings(raw.settings) };
  keepUnknown(settings, obj(raw.settings), Object.keys(settings));
  const project: Project = {
    schema: SCHEMA_VERSION,
    id: str(raw.id) || newId('project'),
    title: str(raw.title, '未命名'),
    createdAt: str(raw.createdAt, now),
    updatedAt: str(raw.updatedAt, now),
    revision: Math.max(0, Math.round(num(raw.revision))),
    logline: str(raw.logline),
    genre: str(raw.genre),
    format: str(raw.format, '短剧'),
    settings,
    characters: {},
    locations: {},
    assets: {},
    scenes: {},
    shots: {},
    episodes: [],
  };
  keepUnknown(project, raw, PROJECT_KEYS);

  for (const [id, c] of Object.entries(obj(raw.characters))) {
    const character = obj(c);
    const clean = {
      id,
      name: str(character.name, '未命名'),
      aliases: strList(character.aliases),
      look: str(character.look),
      wardrobe: str(character.wardrobe),
      personality: str(character.personality),
      voice: str(character.voice),
      refs: strList(character.refs),
    };
    keepUnknown(clean, character, CHARACTER_KEYS);
    project.characters[id] = clean;
  }
  for (const [id, l] of Object.entries(obj(raw.locations))) {
    const location = obj(l);
    const clean = {
      id,
      name: str(location.name, '未命名'),
      look: str(location.look),
      mood: str(location.mood),
      refs: strList(location.refs),
    };
    keepUnknown(clean, location, LOCATION_KEYS);
    project.locations[id] = clean;
  }
  for (const [id, a] of Object.entries(obj(raw.assets))) {
    const asset = obj(a);
    const clean = {
      id,
      file: str(asset.file),
      name: str(asset.name, id),
      kind: ASSET_KINDS.includes(asset.kind as Asset['kind']) ? (asset.kind as Asset['kind']) : 'image',
      label: str(asset.label),
      tags: strList(asset.tags),
      bytes: Math.max(0, Math.round(num(asset.bytes))),
      width: optNum(asset.width),
      height: optNum(asset.height),
      duration: optNum(asset.duration),
      text: optStr(asset.text),
    } as Asset;
    keepUnknown(clean, asset, ASSET_KEYS);
    project.assets[id] = clean;
  }
  for (const [id, s] of Object.entries(obj(raw.shots))) {
    const shot = obj(s);
    const clean = {
      id,
      sceneId: str(shot.sceneId),
      duration: Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, num(shot.duration, 5))),
      size: str(shot.size),
      angle: str(shot.angle),
      movement: str(shot.movement),
      visual: str(shot.visual),
      dialogue: str(shot.dialogue),
      dialogueBlockId: optStr(shot.dialogueBlockId),
      sfx: str(shot.sfx),
      music: str(shot.music),
      transition: str(shot.transition),
      prompt: str(shot.prompt),
      negative: str(shot.negative),
      refs: strList(shot.refs),
      firstFrame: optStr(shot.firstFrame),
      lastFrame: optStr(shot.lastFrame),
      status: SHOT_STATUSES.includes(shot.status as Project['shots'][string]['status'])
        ? (shot.status as Project['shots'][string]['status'])
        : 'draft',
      notes: str(shot.notes),
    };
    keepUnknown(clean, shot, SHOT_KEYS);
    project.shots[id] = clean;
  }
  for (const [id, s] of Object.entries(obj(raw.scenes))) {
    const scene = obj(s);
    const previz = normalizeScenePreviz(scene.previz);
    const clean = {
      id,
      title: str(scene.title),
      setting: SETTINGS.includes(scene.setting as Scene['setting']) ? (scene.setting as Scene['setting']) : '内',
      locationId: optStr(scene.locationId),
      locationText: str(scene.locationText),
      time: str(scene.time, '日') || '日',
      tag: str(scene.tag),
      synopsis: str(scene.synopsis),
      cast: strList(scene.cast),
      // optional in the type: keep it absent rather than storing an empty list on every scene
      ...(arr(scene.refs).length ? { refs: strList(scene.refs) } : {}),
      ...(previz ? { previz } : {}),
      blocks: arr(scene.blocks).map((b) => {
        const block = obj(b);
        const cleanBlock: Scene['blocks'][number] = {
          id: str(block.id) || newId('block'),
          type: str(block.type, 'action') || 'action',
          text: str(block.text),
          speaker: optStr(block.speaker),
          speakerLabel: optStr(block.speakerLabel),
          aside: optStr(block.aside),
          note: optStr(block.note),
        };
        keepUnknown(cleanBlock, block, BLOCK_KEYS);
        return cleanBlock;
      }),
      shots: strList(scene.shots),
    } as Scene;
    keepUnknown(clean, scene, SCENE_KEYS);
    project.scenes[id] = clean;
  }
  for (const e of arr(raw.episodes)) {
    const episode = obj(e);
    const layoutRaw = obj(episode.layout);
    const nodes: Episode['layout']['nodes'] = {};
    for (const [nodeId, box] of Object.entries(obj(layoutRaw.nodes))) {
      const b = obj(box);
      const cleanBox: Episode['layout']['nodes'][string] = {
        x: num(b.x),
        y: num(b.y),
        w: optNum(b.w),
        h: optNum(b.h),
        text: optStr(b.text),
        sceneId: optStr(b.sceneId),
      };
      keepUnknown(cleanBox, b, NODE_KEYS);
      nodes[nodeId] = cleanBox;
    }
    const viewportRaw = obj(layoutRaw.viewport);
    const viewport: Episode['layout']['viewport'] = {
      x: num(viewportRaw.x, 60),
      y: num(viewportRaw.y, 40),
      zoom: Math.max(0.1, Math.min(4, num(viewportRaw.zoom, 1))),
    };
    keepUnknown(viewport, viewportRaw, VIEWPORT_KEYS);
    const layout: Episode['layout'] = { nodes, viewport };
    keepUnknown(layout, layoutRaw, LAYOUT_KEYS);
    const cleanEpisode = {
      id: str(episode.id) || newId('episode'),
      title: str(episode.title, '未命名'),
      synopsis: str(episode.synopsis),
      hook: str(episode.hook),
      scenes: strList(episode.scenes),
      layout,
    };
    keepUnknown(cleanEpisode, episode, EPISODE_KEYS);
    project.episodes.push(cleanEpisode);
  }
  if (!project.episodes.length) {
    throw new ApiError('params', '工程里没有任何集（episodes）——不是有效的 StoryDesk 工程');
  }
  return project;
}

function cleanSettings(value: unknown): Partial<Project['settings']> {
  const raw = obj(value);
  const out: Partial<Project['settings']> = {};
  if (raw.presetId != null) out.presetId = str(raw.presetId);
  if (raw.maxShotSeconds != null) out.maxShotSeconds = Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, num(raw.maxShotSeconds, 5)));
  if (raw.speechRate != null) out.speechRate = Math.max(1, Math.min(12, num(raw.speechRate, 4)));
  if (raw.padSeconds != null) out.padSeconds = Math.max(0, Math.min(5, num(raw.padSeconds)));
  if (raw.targetSeconds != null) out.targetSeconds = Math.max(0, num(raw.targetSeconds));
  if (raw.aspect != null) out.aspect = str(raw.aspect);
  return out;
}

/** Accept either a folder or a direct path to project.json. */
export function projectFileOf(path: string): string {
  const abs = resolve(path.trim());
  return basename(abs).toLowerCase() === 'project.json' ? abs : join(abs, 'project.json');
}

export function isAbsolutePath(path: string): boolean {
  return isAbsolute(path);
}

export class ProjectStore {
  private activePathValue: string | null = null;
  private activeProjectValue: Project | null = null;
  /** mtime of project.json as this process last wrote it; anything newer on disk came from another process */
  private diskStamp = 0;
  /** ids the agent invented for the active project → the real ids they were saved under */
  private idAliases = new Map<string, string>();

  constructor(
    paths: Paths,
    private readonly getProjectsRoot: () => string,
    private readonly getCustom: () => Custom,
    private readonly onActive: (path: string | null) => void = () => {},
  ) {}

  get activePath(): string | null {
    return this.activePathValue;
  }

  get activeProject(): Project | null {
    return this.activeProjectValue;
  }

  get custom(): Custom {
    return this.getCustom();
  }

  /** Folder that holds the active project.json (assets/, exports/, snapshots/ live beside it). */
  projectDir(): string | null {
    return this.activePathValue ? dirname(this.activePathValue) : null;
  }

  /** Resolve an asset id to an absolute file path for exports and agent answers. */
  assetAbsolutePath(id: string): string | null {
    const asset = this.activeProjectValue?.assets[id];
    if (!asset || !this.activePathValue) return null;
    return assetAbsolutePath(dirname(this.activePathValue), asset);
  }

  list(): ProjectListItem[] {
    const root = this.getProjectsRoot();
    const items: ProjectListItem[] = [];
    let entries: string[] = [];
    try {
      entries = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
    for (const name of entries) {
      const file = join(root, name, 'project.json');
      if (!existsSync(file)) continue;
      const data = readJson<Record<string, unknown>>(file);
      if (!data) continue;
      const episodes = arr(data.episodes);
      let scenes = 0;
      for (const e of episodes) scenes += arr(obj(e).scenes).length;
      items.push({
        name,
        path: displayPath(file),
        title: str(data.title, name),
        updatedAt: str(data.updatedAt) || new Date(statSync(file).mtimeMs).toISOString(),
        revision: Math.round(num(data.revision)),
        episodes: episodes.length,
        scenes,
      });
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  create(name: string, title?: string): OpenResult {
    const root = this.getProjectsRoot();
    ensureDir(root);
    const fallback = `${stamp()}-${newId('project').slice(-4)}`;
    const folder = asciiSlug(name, fallback);
    let attempt = folder;
    let n = 2;
    while (existsSync(join(root, attempt))) attempt = `${folder}-${n++}`;
    const dir = join(root, attempt);
    ensureDir(dir);
    const project = createProject(title?.trim() || name.trim() || '未命名');
    this.setActive(project, join(dir, 'project.json'));
    return { project, path: this.activePathValue! };
  }

  /** Open a project.json (or its folder) and make it active. */
  open(path: string): OpenResult {
    const file = projectFileOf(path);
    const data = readJson<unknown>(file);
    if (!data) throw new ApiError('not_found', `打不开工程文件：${file}`);
    const project = normalizeProject(data);
    this.setActive(project, file);
    // echo the real (long) active path — a caller may have passed an 8.3 short form
    return { project, path: this.activePathValue! };
  }

  /** Re-read the active project from disk (another panel may have written it). */
  load(): OpenResult {
    if (!this.activePathValue) throw new ApiError('no-project', '请先打开一个项目');
    return this.open(this.activePathValue);
  }

  /** Load a project.json from anywhere the user picked — no copying, it stays where it is. */
  importFile(path: string): OpenResult {
    return this.open(path);
  }

  /**
   * Replace the whole project (undo / redo / sample loads). Minimal shape validation, revision bumped
   * so watching panels notice. `expectedRevision` guards against stale writes.
   */
  replace(value: unknown, expectedRevision?: number): OpenResult {
    if (!this.activePathValue) throw new ApiError('no-project', '请先打开一个项目');
    this.refreshIfStale();
    const current = this.activeProjectValue!;
    if (expectedRevision !== undefined && Math.round(num(expectedRevision, -1)) !== current.revision) {
      throw new ApiError('conflict', `版本冲突：面板持有第 ${expectedRevision} 版，服务器已是第 ${current.revision} 版，请刷新后重试`);
    }
    const project = normalizeProject(value);
    project.revision = current.revision + 1;
    project.updatedAt = new Date().toISOString();
    this.setActive(project, this.activePathValue);
    return { project, path: this.activePathValue };
  }

  /** Apply operations to the active project and persist. `remap` rewrites AI-invented ids first. */
  commit(ops: unknown[], opts: { remap?: boolean } = {}): CommitResult {
    if (!this.activePathValue || !this.activeProjectValue) {
      throw new ApiError('no-project', '请先打开一个项目（open_board）；还没有工程时，请让用户在面板里点「新建工程」');
    }
    if (!Array.isArray(ops)) throw new OpError('操作列表必须是数组', -1);
    this.refreshIfStale();
    const custom = this.getCustom();
    let prepared = ops;
    let ids: Record<string, string> | undefined;
    if (opts.remap) {
      const remapped = remapUnknownIdsWithMap(this.activeProjectValue, applyIdAliases(ops, this.idAliases));
      prepared = remapped.ops;
      ids = remapped.ids;
      for (const [invented, real] of Object.entries(ids)) this.idAliases.set(invented, real);
    }
    const { project, changes, warnings, splits } = applyOps(this.activeProjectValue, prepared, {
      blockTypes: custom.blockTypes,
      presets: custom.presets,
    });
    this.setActive(project, this.activePathValue);
    return { project, path: this.activePathValue, changes, warnings, ...(ids ? { ids } : {}), ...(splits ? { splits } : {}) };
  }

  /** Assets have no op (their bytes live on disk); the record is added directly and saved. */
  addAsset(asset: Asset): OpenResult {
    return this.addAssets([asset]);
  }

  /** Batch form of addAsset — one save, one revision bump for any number of files. */
  addAssets(assets: Asset[]): OpenResult {
    if (!this.activePathValue || !this.activeProjectValue) throw new ApiError('no-project', '请先打开一个项目');
    if (!assets.length) return { project: this.activeProjectValue, path: this.activePathValue };
    this.refreshIfStale();
    const project = structuredClone(this.activeProjectValue);
    for (const asset of assets) project.assets[asset.id] = asset;
    project.updatedAt = new Date().toISOString();
    project.revision += 1;
    this.setActive(project, this.activePathValue);
    return { project, path: this.activePathValue };
  }

  /** Drop the active project without writing (used when its folder is deleted). */
  forgetActive(): void {
    this.activePathValue = null;
    this.activeProjectValue = null;
    this.onActive(null);
  }

  setActive(project: Project, path: string): void {
    // the active path is kept in its real (long) form so users never see Windows 8.3 short
    // names like TRAEWO~1 — every echo (open / check / list) then shows the same real path.
    // The *directory* is resolved because project.json itself may not exist yet (create).
    const file = resolve(path);
    const real = resolve(displayPath(dirname(file)), basename(file));
    if (this.activePathValue !== real) this.idAliases.clear();
    this.activeProjectValue = project;
    this.activePathValue = real;
    writeJsonAtomic(this.activePathValue, project);
    this.diskStamp = fileStamp(this.activePathValue);
    this.writeMirror();
    this.onActive(this.activePathValue);
  }

  /**
   * Adopt the on-disk copy when another process (a second ZCode session, the panel's web mode)
   * has written since our last save. Every change is written at once, so a newer file is always
   * ahead of memory; an unreadable or half-replaced file is simply left alone until the next check.
   */
  refreshIfStale(): boolean {
    if (!this.activePathValue || !this.activeProjectValue) return false;
    const stamp = fileStamp(this.activePathValue);
    if (stamp === 0 || stamp === this.diskStamp) return false;
    const disk = readJson<unknown>(this.activePathValue);
    if (!disk) return false;
    this.activeProjectValue = normalizeProject(disk);
    this.diskStamp = fileStamp(this.activePathValue);
    return true;
  }

  /** Regenerate the human-readable script.md mirror next to project.json. */
  writeMirror(): void {
    if (!this.activePathValue || !this.activeProjectValue) return;
    const project = this.activeProjectValue;
    const text = toScriptMarkdown(project, project.episodes, this.getCustom().blockTypes);
    const file = join(dirname(this.activePathValue), 'script.md');
    ensureDir(dirname(file));
    writeFileSync(file, text, 'utf8');
  }

  // ---------------------------------------------------------------------------
  // Snapshots
  // ---------------------------------------------------------------------------

  private snapshotsDir(): string {
    return join(dirname(this.activePathValue!), 'snapshots');
  }

  createSnapshot(note?: string): SnapshotInfo {
    if (!this.activePathValue || !this.activeProjectValue) throw new ApiError('no-project', '请先打开一个项目');
    const id = `${stamp()}-${asciiSlug(note ?? '手动快照', 'snapshot')}-${newId('asset').slice(-4)}`;
    const file = join(this.snapshotsDir(), `${id}.json`);
    const payload = {
      savedAt: new Date().toISOString(),
      note: note ?? '',
      revision: this.activeProjectValue.revision,
      project: this.activeProjectValue,
    };
    writeJsonAtomic(file, payload);
    return { id, note: note ?? '', savedAt: payload.savedAt, revision: payload.revision, bytes: statSync(file).size };
  }

  listSnapshots(): SnapshotInfo[] {
    if (!this.activePathValue) return [];
    const dir = this.snapshotsDir();
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      return [];
    }
    const out: SnapshotInfo[] = [];
    for (const name of names) {
      const file = join(dir, name);
      const data = readJson<Record<string, unknown>>(file);
      if (!data) continue;
      out.push({
        id: name.slice(0, -'.json'.length),
        note: str(data.note),
        savedAt: str(data.savedAt),
        revision: Math.round(num(data.revision)),
        bytes: statSync(file).size,
      });
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id));
  }

  restoreSnapshot(id: string): OpenResult {
    if (!this.activePathValue) throw new ApiError('no-project', '请先打开一个项目');
    const safe = basename(id);
    const file = join(this.snapshotsDir(), `${safe}.json`);
    const data = readJson<Record<string, unknown>>(file);
    if (!data) throw new ApiError('not_found', `找不到快照：${id}`);
    const project = normalizeProject(data.project);
    project.revision = this.activeProjectValue!.revision + 1;
    project.updatedAt = new Date().toISOString();
    this.setActive(project, this.activePathValue);
    return { project, path: this.activePathValue };
  }
}
