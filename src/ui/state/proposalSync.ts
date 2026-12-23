// Keeps the panel's proposal card in step with the server's in-memory proposals for the selected
// shot (round 04). The panel polls `proposal.poll` while a shot is selected; the server validates
// the proposal against the latest project on every poll and drops stale ones (field edited, shot
// deleted, project switched, expired). Nothing here writes the project — accepting is an explicit
// RPC from the proposal card.
import { effect, signal } from '@preact/signals';
import type { ProposalDraftView, ProposalView } from '../../core/proposals';
import { toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import { viewId } from './selectionSync';
import { selectedShot } from './shotSelection';
import { S } from './state';

export const proposal = signal<ProposalView | null>(null);
export const draft = signal<ProposalDraftView | null>(null);

const POLL_MS = 1200;
let started = false;
let seq = 0;
let lastKey = '';
let inFlight = false;

/** One poll for the currently selected shot; safe to call from tool-result nudges and the timer. */
export async function pollProposalNow(): Promise<void> {
  const project = S.project.value;
  const path = S.projectPath.value;
  const info = selectedShot.value;
  const shotId = S.selectedShotId.value;
  if (!project || !path || !info || !shotId || S.mode.value !== 'ready') {
    seq++;
    proposal.value = null;
    draft.value = null;
    lastKey = '';
    return;
  }
  const key = `${path}|${shotId}`;
  if (key !== lastKey) {
    lastKey = key;
    proposal.value = null;
    draft.value = null;
  }
  if (inFlight) return;
  inFlight = true;
  const my = ++seq;
  try {
    const res = await call<{ proposal: ProposalView | null; draft: ProposalDraftView | null; invalidated?: string }>('proposal.poll', {
      viewId: viewId(),
      shotId,
      episodeId: info.episodeId,
      sceneId: info.sceneId,
    });
    if (my !== seq) return;
    // the shot or project changed while the request was in flight: never show an old card on a new target
    if (`${S.projectPath.value}|${S.selectedShotId.value}` !== key) return;
    const hadProposal = !!proposal.value;
    proposal.value = res.proposal ?? null;
    draft.value = res.draft ?? null;
    if (res.invalidated && hadProposal && !res.proposal) {
      toast(
        res.invalidated === 'stale'
          ? '提案已失效：这一镜在你核对后已被改动，请让对话重新读取后再提案'
          : res.invalidated === 'target-missing'
            ? '提案已失效：镜头已不存在，请让对话重新读取后再提案'
            : '提案已失效，请让对话重新生成',
      );
    }
  } catch {
    /* offline between requests — keep the current card; the next tick retries */
  } finally {
    inFlight = false;
  }
}

export function startProposalSync(): void {
  if (started) return;
  started = true;
  effect(() => {
    const project = S.project.value;
    const path = S.projectPath.value;
    const shotId = S.selectedShotId.value;
    const key = project && path && shotId ? `${path}|${shotId}` : '';
    if (key === lastKey) return;
    lastKey = key;
    proposal.value = null;
    draft.value = null;
    if (key) void pollProposalNow();
  });
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void pollProposalNow();
  }, POLL_MS);
  window.addEventListener('focus', () => void pollProposalNow());
}
