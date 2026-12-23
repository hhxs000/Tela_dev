// Unit tests for the 「AI 服务」 draft bookkeeping — pure functions, no DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProviderCfg } from './types';
import { draftIsDirty, syncDrafts, type ProviderDraft } from './providerDraft';

const cfg = (id: string, patch: Partial<ProviderCfg> = {}): ProviderCfg => ({ id, label: id, baseUrl: `https://${id}.test/v1`, model: 'm', kind: 'openai-compatible', ...patch });
const draft = (label: string, patch: Partial<ProviderDraft> = {}): ProviderDraft => ({ label, baseUrl: `https://${label}.test/v1`, model: 'm', apiKey: '', ...patch });

test('a draft is dirty while it differs from the server copy — or the server does not know the provider yet', () => {
  const glm = cfg('glm');
  assert.equal(draftIsDirty(draft('glm'), glm), false);
  assert.equal(draftIsDirty(draft('glm', { model: 'glm-5' }), glm), true);
  assert.equal(draftIsDirty(draft('glm', { apiKey: 'k' }), glm), true);
  assert.equal(draftIsDirty(draft('custom_1'), undefined), true);
});

test('a provider that appeared gets a draft and the same object comes back when nothing else changes', () => {
  const drafts = { glm: draft('glm') };
  const out = syncDrafts(drafts, [cfg('glm'), cfg('deepseek')]);
  assert.deepEqual(out.deepseek, draft('deepseek'));
  assert.equal(syncDrafts(out, [cfg('glm'), cfg('deepseek')]), out);
});

test('an untouched row follows the server when it changes elsewhere; a row with typing in it wins', () => {
  const before = [cfg('glm'), cfg('deepseek')];
  const drafts = { glm: draft('glm', { apiKey: 'typed-while-there' }), deepseek: draft('deepseek') };
  const renamed = [cfg('glm', { label: '智谱' }), cfg('deepseek', { label: '别处改的' })];
  const out = syncDrafts(drafts, renamed, before);
  assert.deepEqual(out.glm, drafts.glm);
  assert.deepEqual(out.deepseek, draft('别处改的', { baseUrl: 'https://deepseek.test/v1' }));
});

test('a saved row is settled by the server copy: the normalised address, and the key gone from memory', () => {
  const before = [cfg('glm')];
  const sent = { glm: draft('glm', { baseUrl: 'https://glm.test/v1/', apiKey: 'secret' }) };
  const drafts = { glm: { ...sent.glm }, deepseek: draft('deepseek', { model: 'typed during the request' }) };
  const after = [cfg('glm', { label: 'glm', baseUrl: 'https://glm.test/v1' }), cfg('deepseek')];
  const out = syncDrafts(drafts, after, before, sent);
  assert.deepEqual(out.glm, draft('glm'));
  assert.equal(JSON.stringify(out).includes('secret'), false);
  // typed into while the request was in the air: kept
  assert.deepEqual(out.deepseek, drafts.deepseek);
});
