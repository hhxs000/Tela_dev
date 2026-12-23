// 「AI 服务」section of the 自定义中心: the providers as one inset grouped list. A row shows name,
// model and status; clicking it opens its fields, one row at a time. The API key only lives in the
// panel until it is saved; activate / test / delete persist through saveConfig.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ProviderCfg } from '../../lib/types';
import { draftIsDirty, syncDrafts, type ProviderDraft } from '../../lib/providerDraft';
import { Icon } from '../../chrome/icons';
import { Btn, IconBtn } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { errorMessage, toast } from '../../chrome/Toast';
import { call, RpcError } from '../../lib/transport';
import { saveConfig, S } from '../../state/store';
import { Group, SaveBtn, Section } from './shared';
import { rand } from './shared';

/** 服务端默认自带的接口（见 src/server/config.ts），不允许删除 */
const BUILT_IN_PROVIDERS = new Set(['glm', 'deepseek', 'ollama']);
const EMPTY_PROVIDERS: ProviderCfg[] = [];

const without = (drafts: Record<string, ProviderDraft>, id: string) => {
  const next = { ...drafts };
  delete next[id];
  return next;
};

export function AiSection() {
  const boot = S.boot.value;
  const providers = boot?.config.ai.providers ?? EMPTY_PROVIDERS;
  const activeId = boot?.config.ai.activeProviderId ?? null;
  const [drafts, setDrafts] = useState<Record<string, ProviderDraft>>(() => syncDrafts({}, providers));
  // the provider in use opens first: pasting its key is what most people come here for
  const [openId, setOpenId] = useState<string | null>(activeId);
  const [busy, setBusy] = useState(false);
  const lastSaved = useRef(providers);

  useEffect(() => {
    // the server's copy moved (another panel, the agent, our own save): untouched rows follow it
    setDrafts((d) => syncDrafts(d, providers, lastSaved.current));
    lastSaved.current = providers;
  }, [boot]);

  const patch = (id: string, part: Partial<ProviderDraft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...part } }));

  /** the saved providers that have a draft, then the ones typed in here but not on the server yet */
  const shown: { id: string; draft: ProviderDraft; saved?: ProviderCfg }[] = [
    ...providers.filter((p) => drafts[p.id]).map((p) => ({ id: p.id, draft: drafts[p.id], saved: p })),
    ...Object.keys(drafts)
      .filter((id) => !providers.some((p) => p.id === id))
      .map((id) => ({ id, draft: drafts[id] })),
  ];
  const anyDirty = shown.some((s) => draftIsDirty(s.draft, s.saved));

  /** persist every changed row; the server's copy then replaces them and the keys leave the panel */
  const persist = async (quiet: boolean) => {
    const sent = Object.fromEntries(shown.filter((s) => draftIsDirty(s.draft, s.saved)).map((s) => [s.id, s.draft]));
    if (!Object.keys(sent).length) return;
    const config = await saveConfig({ ai: { providers: sent } });
    setDrafts((d) => syncDrafts(d, config.ai.providers, lastSaved.current, sent));
    if (!quiet) toast('已保存接口设置（密钥留空则保留原值）');
  };

  /** run one request with the buttons held back and a failure toasted */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  /** put a provider in use; what was typed in any row is saved first, so it goes live as it reads on screen */
  const activate = (id: string) =>
    run(async () => {
      await persist(true);
      await saveConfig({ ai: { activeProviderId: id } });
      toast(`已启用「${drafts[id]?.label || id}」`);
    });

  const test = (id: string) =>
    run(async () => {
      // the probe reads the saved config, so typed changes travel first
      await persist(true);
      try {
        const r = await call<{ message: string; latencyMs: number; model: string }>('ai.test', { providerId: id });
        toast(`${r.message}（${r.latencyMs} ms，${r.model}）`);
      } catch (e) {
        // a failed probe answers with what it did reach: show that, not a bare code
        const detail = e instanceof RpcError ? (e.detail as { message?: string; latencyMs?: number; model?: string } | undefined) : undefined;
        if (!detail?.message) throw e;
        toast(`${detail.message}（${detail.latencyMs} ms，${detail.model}）`, 'err');
      }
    });

  const addProvider = () => {
    const id = `custom_${rand()}`;
    setDrafts((d) => ({ ...d, [id]: { label: '自定义接口', baseUrl: '', model: '', apiKey: '' } }));
    setOpenId(id);
  };

  const removeProvider = async (id: string) => {
    const name = drafts[id]?.label || id;
    const ok = await confirmDialog({ title: `删除接口「${name}」？`, body: '只影响接口配置，不碰项目内容。', okLabel: '删除', danger: true });
    if (!ok) return;
    if (!providers.some((p) => p.id === id)) {
      setDrafts((d) => without(d, id));
      return;
    }
    await run(async () => {
      // a null entry deletes the provider; the server refuses while it is the one in use (message says so)
      await saveConfig({ ai: { providers: { [id]: null } } });
      setDrafts((d) => without(d, id));
      toast(`已删除接口「${name}」`);
    });
  };

  return (
    <Section
      title="AI 服务（使用自配 API）"
      actions={<Btn sm icon="plus" onClick={addProvider}>添加自定义接口</Btn>}
      note="默认由右下角 ZCode 对话直接给镜头修改提案，不需要在这里填 Key；创作台顶部可随时切换「ZCode 对话（默认）」和「使用自配 API」。这里的接口用于「使用自配 API」模式和 run_skill；「测试连接」和「使用这个」都会先保存你改过的内容。"
    >
      <Group>
        {shown.map(({ id, draft, saved }) => {
          const isActive = activeId === id;
          const dirty = draftIsDirty(draft, saved);
          const builtIn = !!saved && BUILT_IN_PROVIDERS.has(id);
          const open = openId === id;
          return (
            <div key={id} class={`prov${open ? ' is-open' : ''}`}>
              <button type="button" class="prov-row" aria-expanded={open} onClick={() => setOpenId(open ? null : id)}>
                <span class="prov-main">
                  <span class="prov-name">{draft.label || id}</span>
                  {draft.model && <span class="prov-model">{draft.model}</span>}
                </span>
                {/* in use (green dot + grey text), unsaved, built-in — each only when it holds */}
                {(isActive || dirty || builtIn) && (
                  <span class="prov-state">
                    {isActive && (
                      <span class="prov-on">
                        <i class="prov-dot" />
                        使用中
                      </span>
                    )}
                    {dirty ? <span class="prov-mark is-dirty">未保存</span> : !isActive && builtIn ? <span class="prov-mark">内置</span> : null}
                  </span>
                )}
                <Icon name="chevron-down" size={14} stroke={1.5} class="prov-chev" />
              </button>
              {open && (
                <div class="prov-body">
                  <div class="prov-grid">
                    <label class="field">
                      <span class="field-label">名称</span>
                      <input class="input" value={draft.label} onInput={(e) => patch(id, { label: (e.currentTarget as HTMLInputElement).value })} />
                    </label>
                    <label class="field">
                      <span class="field-label">模型</span>
                      <input class="input" placeholder="模型名" value={draft.model} onInput={(e) => patch(id, { model: (e.currentTarget as HTMLInputElement).value })} />
                    </label>
                    <label class="field prov-wide">
                      <span class="field-label">接口地址</span>
                      <input class="input" placeholder="https://…" spellcheck={false} value={draft.baseUrl} onInput={(e) => patch(id, { baseUrl: (e.currentTarget as HTMLInputElement).value })} />
                    </label>
                    <label class="field prov-wide">
                      <span class="field-label">API Key</span>
                      <input
                        type="password"
                        class="input"
                        autocomplete="off"
                        spellcheck={false}
                        placeholder={saved?.hasKey ? '已保存（留空则不修改）' : '粘贴密钥'}
                        value={draft.apiKey}
                        onInput={(e) => patch(id, { apiKey: (e.currentTarget as HTMLInputElement).value })}
                      />
                      <span class="field-note">
                        <Icon name="lock" size={12} stroke={1.8} />
                        密钥只保存在本机配置文件，不进项目。
                      </span>
                    </label>
                  </div>
                  <div class="prov-actions">
                    <Btn sm kind="soft" icon="activity" disabled={busy} onClick={() => void test(id)}>
                      测试连接
                    </Btn>
                    <SaveBtn dirty={anyDirty} disabled={busy} onClick={() => void run(() => persist(false))} />
                    <span class="spacer" />
                    {!isActive && (
                      <Btn sm icon="check" disabled={busy} onClick={() => void activate(id)}>
                        使用这个
                      </Btn>
                    )}
                    {!builtIn && <IconBtn icon="trash" danger small title="删除这个接口" disabled={busy} onClick={() => void removeProvider(id)} />}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {!shown.length && (
          <div class="set-row">
            <span class="set-label muted">还没有接口，点右上角「添加自定义接口」。</span>
          </div>
        )}
      </Group>
    </Section>
  );
}
