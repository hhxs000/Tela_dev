// Minimal OpenAI-compatible chat client over fetch (Node 24 has it global).
// POST {baseUrl}/chat/completions; errors are normalised to a Chinese message that carries
// the HTTP status and a ≤300-char response snippet so the panel can show what went wrong.
import type { ProviderCfg } from './config';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
}

export class AiError extends Error {
  constructor(message: string, public readonly status?: number, public readonly snippet?: string) {
    super(message);
    this.name = 'AiError';
  }
}

const DEFAULT_TIMEOUT_MS = 120_000;

function snippetOf(text: string, max = 300): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max)}…`;
}

/** One chat completion → the assistant message text. Throws AiError with a user-ready message. */
export async function chatCompletion(provider: ProviderCfg, messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  const baseUrl = provider.baseUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) throw new AiError(`供应商「${provider.label}」还没有配置接口地址（baseUrl）`);
  if (!provider.model.trim()) throw new AiError(`供应商「${provider.label}」还没有配置模型名（model）`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: provider.model,
        messages,
        stream: false,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      }),
      signal: controller.signal,
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'AbortError' ? `请求超时（${Math.round((opts.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)} 秒）` : `网络错误：${error instanceof Error ? error.message : String(error)}`;
    throw new AiError(`连接「${provider.label}」失败：${reason}`);
  } finally {
    clearTimeout(timer);
  }
  const bodyText = await response.text().catch(() => '');
  if (!response.ok) {
    throw new AiError(
      `「${provider.label}」返回 HTTP ${response.status}：${snippetOf(bodyText) || response.statusText || '无响应体'}`,
      response.status,
      snippetOf(bodyText),
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    throw new AiError(`「${provider.label}」返回的不是 JSON：${snippetOf(bodyText)}`, response.status, snippetOf(bodyText));
  }
  const choice = (payload as { choices?: unknown[] })?.choices?.[0] as { message?: { content?: unknown } } | undefined;
  const content = choice?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError(`「${provider.label}」没有返回内容：${snippetOf(bodyText)}`, response.status, snippetOf(bodyText));
  }
  return content;
}

export interface TestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  model: string;
}

/** One tiny completion to prove the provider answers. Never throws. */
export async function testProvider(provider: ProviderCfg): Promise<TestResult> {
  const started = Date.now();
  try {
    const reply = await chatCompletion(
      provider,
      [
        { role: 'system', content: '你是连接测试助手，只回复两个字：正常' },
        { role: 'user', content: 'ping' },
      ],
      { timeoutMs: 20_000, maxTokens: 16 },
    );
    return { ok: true, message: `连接成功：${snippetOf(reply, 40)}`, latencyMs: Date.now() - started, model: provider.model };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message, latencyMs: Date.now() - started, model: provider.model };
  }
}
