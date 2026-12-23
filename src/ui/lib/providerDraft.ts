// Draft bookkeeping of the 「AI 服务」 section: what the user typed for each provider against what the
// server holds, and how a fresh server copy is folded back into the drafts. Pure, so it is unit-tested.
import type { ProviderCfg } from './types';

export interface ProviderDraft {
  label: string;
  baseUrl: string;
  model: string;
  /** only lives in the panel until it is saved — the server never echoes keys */
  apiKey: string;
}

const blank = (p: ProviderCfg): ProviderDraft => ({ label: p.label, baseUrl: p.baseUrl, model: p.model, apiKey: '' });

const same = (a: ProviderDraft, b: ProviderDraft) => a.label === b.label && a.baseUrl === b.baseUrl && a.model === b.model && a.apiKey === b.apiKey;

/** True while a draft differs from what the server holds; a provider the server does not know yet counts. */
export function draftIsDirty(draft: ProviderDraft, saved: ProviderCfg | undefined): boolean {
  return !saved || !same(draft, blank(saved));
}

/**
 * Fold a fresh server copy into the drafts.
 *  - a provider that appeared gets a draft;
 *  - a row nobody is typing in takes the server's copy: it was untouched (still what the server held
 *    before), or it is exactly what we just sent (the server normalises addresses and keeps the key
 *    out of sight);
 *  - a row with newer typing is left alone.
 * Returns the same object when nothing changes, so a state setter can bail out.
 */
export function syncDrafts(
  drafts: Record<string, ProviderDraft>,
  next: ProviderCfg[],
  before: ProviderCfg[] = [],
  sent: Record<string, ProviderDraft> = {},
): Record<string, ProviderDraft> {
  let out: Record<string, ProviderDraft> | null = null;
  const put = (id: string, draft: ProviderDraft) => {
    out ??= { ...drafts };
    out[id] = draft;
  };
  for (const p of next) {
    const d = drafts[p.id];
    if (!d) {
      put(p.id, blank(p));
      continue;
    }
    const fresh = blank(p);
    if (same(d, fresh)) continue;
    const was = before.find((x) => x.id === p.id);
    const untouched = !!was && same(d, blank(was));
    const justSent = !!sent[p.id] && same(d, sent[p.id]);
    if (untouched || justSent) put(p.id, fresh);
  }
  return out ?? drafts;
}
