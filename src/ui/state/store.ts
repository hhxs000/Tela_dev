// Panel state facade — the one module every view imports. Everything is re-exported unchanged from
// the sibling modules (state / history / pipeline / live / queue / config); what lives here is only
// the bootstrap: start() and the project open / create / sample loaders, the live sync with agent
// edits (syncNow), episode navigation (addEpisode / goTo) and the wiring of setServerAdopt.
import { newId } from '../../core/ids';
import { toast } from '../chrome/Toast';
import { call, setTransport } from '../lib/transport';
import type { Transport } from '../lib/transport';
import type { Bootstrap, Loaded, ProjectListItem } from '../lib/types';
import { updateHistoryFlags, resetHistory, clearHistory } from './history';
import { adoptServer, hasLiveSession } from './live';
import { resetPipeline, isBusy, setServerAdopt } from './pipeline';
import { commit } from './queue';
import { pollProposalNow, startProposalSync } from './proposalSync';
import { startSelectionSync } from './selectionSync';
import { startPrevizSync } from './previz';
import { S, VIEWS, withDefaults } from './state';
import type { ViewId } from './state';

export type { Signal } from '@preact/signals';
export type { ViewId, SaveState, FocusTarget } from './state';
export { S, VIEWS, episode, totals, settings, hasAi, blockTypes, blockDef, sceneNo, refKind } from './state';
export { commit, commitQuiet, setLayout, undo, redo, whenSaved, adoptServerWrite } from './queue';
export { commitLive, flushLive } from './live';
export {
  uploadFiles,
  saveCustom,
  saveConfig,
  runSkill,
  applyDraft,
  runLint,
  runExport,
  listSnapshots,
  createSnapshot,
  replaceCall,
  restoreSnapshot,
} from './config';

// flush() adopts server answers through this hook so the pipeline does not need to import live.ts
setServerAdopt(adoptServer);

// ---------------------------------------------------------------------------
// start / projects
// ---------------------------------------------------------------------------

const PREFS_KEY = 'storydesk:prefs:v1';

function readPrefs(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function writePrefs(patch: Record<string, unknown>) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch {
    /* storage may be unavailable */
  }
}

export async function start(transport: Transport): Promise<void> {
  S.transport = transport;
  setTransport(transport);
  startSelectionSync();
  startProposalSync();
  startPrevizSync();
  const boot = await call<Bootstrap>('bootstrap');
  S.boot.value = boot;
  S.custom.value = withDefaults(boot.custom);
  if (boot.active) {
    await openProject(boot.active.path);
    const prefs = readPrefs();
    const savedView = prefs.view as ViewId | undefined;
    if (savedView && VIEWS.some((v) => v.id === savedView)) S.view.value = savedView;
    const savedEpisode = prefs['ep:' + boot.active.path] as string | undefined;
    if (savedEpisode && S.project.value?.episodes.some((e) => e.id === savedEpisode)) S.episodeId.value = savedEpisode;
  }
  S.mode.value = 'ready';
  transport.onExternalChange(() => {
    void syncNow();
    void pollProposalNow();
  });
}

function adopt(res: Loaded) {
  S.project.value = res.project;
  S.projectPath.value = res.path;
  S.serverRevision.value = res.project.revision;
  S.episodeId.value = res.project.episodes[0]?.id ?? null;
  S.selection.value = [];
  S.selectedShotId.value = null;
  S.focus.value = null;
  S.lint.value = null;
  resetHistory();
  resetPipeline();
  updateHistoryFlags();
  S.saveState.value = 'saved';
}

export async function openProject(path: string) {
  const res = await call<Loaded>('projects.open', { path });
  adopt(res);
  writePrefs({ lastProject: path });
  return res;
}

export async function createProject(name: string, title?: string) {
  const res = await call<Loaded>('projects.create', { name, title });
  adopt(res);
  await refreshBoot();
  return res;
}

export async function loadSample() {
  const res = await call<Loaded>('sample.load', {});
  adopt(res);
  await refreshBoot();
  return res;
}

export async function refreshBoot() {
  const boot = await call<Bootstrap>('bootstrap');
  S.boot.value = boot;
  return boot;
}

export async function listProjects(): Promise<ProjectListItem[]> {
  return (await call<{ projects: ProjectListItem[] }>('projects.list')).projects;
}

// ---------------------------------------------------------------------------
// live sync with edits made by the agent (or another panel)
// ---------------------------------------------------------------------------

let syncing = false;

export async function syncNow(): Promise<void> {
  if (syncing || !S.projectPath.value) return;
  syncing = true;
  try {
    if (isBusy() || hasLiveSession()) return;
    const check = await call<{ revision: number | null; path: string | null }>('project.check');
    if (check.revision == null || check.revision === S.serverRevision.value) return;
    const res = await call<Loaded>('project.load');
    if (res.path !== S.projectPath.value) {
      // this server instance switched to another project; keep showing ours
      const mine = await call<Loaded>('projects.open', { path: S.projectPath.value });
      S.serverRevision.value = mine.project.revision;
      return;
    }
    S.serverRevision.value = res.project.revision;
    adoptServer(res.project);
    S.externalVersion.value++;
    // history entries are whole-project snapshots from before the agent's edit: undoing to one
    // would silently delete the agent's work, so undo starts again from here
    clearHistory();
  } catch {
    /* offline or between requests — the next tick will retry */
  } finally {
    syncing = false;
  }
}

/**
 * 加一集: create it, switch to it, and say so — a button that commits but shows nothing looks broken.
 * Used by the top-bar episode menu and the structure board alike.
 */
export function addEpisode(): void {
  const project = S.project.value;
  if (!project) return;
  const id = newId('episode');
  const no = project.episodes.length + 1;
  commit([{ op: 'add_episode', episode: { id } }]);
  S.episodeId.value = id;
  toast(`已新建第 ${no} 集，已切换过去`);
}

// ---------------------------------------------------------------------------
// navigation
// ---------------------------------------------------------------------------

let focusNonce = 0;

export function goTo(target: { episodeId: string; sceneId?: string; blockId?: string; shotId?: string; view?: ViewId }) {
  S.episodeId.value = target.episodeId;
  S.focus.value = { episodeId: target.episodeId, sceneId: target.sceneId, blockId: target.blockId, shotId: target.shotId, nonce: ++focusNonce };
  if (target.view) S.view.value = target.view;
}
