// How the panel talks to its server.
//   surface : inside ZCode's side panel — MCP Apps bridge (ext-apps) → one hidden MCP tool `storydesk_app`
//   http    : the same UI opened in a browser tab from the plugin's local web server
//   mock    : in-memory fake used for development and screenshot tests (?mock=1)

export type TransportMode = 'surface' | 'http' | 'mock';

export class RpcError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

export interface Envelope<T = unknown> {
  ok: boolean;
  error?: { code: string; message: string; detail?: unknown };
  [key: string]: unknown;
}

export interface Transport {
  readonly mode: TransportMode;
  call<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** subscribe to "something outside this panel changed the project" nudges (agent edits) */
  onExternalChange(cb: () => void): () => void;
  openLink(url: string): Promise<void>;
  requestFullscreen(): Promise<void>;
  download(name: string, mime: string, data: Blob | string): Promise<void>;
  /** Add a user message to the host conversation (ZCode chat). True when the host accepted it. */
  sendMessage(text: string): Promise<boolean>;
}

let active: Transport | null = null;

/** The panel talks to exactly one transport; the store installs it at boot. */
export function setTransport(t: Transport) {
  active = t;
}

export function unwrap<T>(env: Envelope): T {
  if (!env || typeof env !== 'object') throw new RpcError('bad-response', '服务端返回了无法识别的内容');
  if (env.ok === false) throw new RpcError(env.error?.code ?? 'unknown', env.error?.message ?? '操作失败', env.error?.detail);
  return env as T;
}

// ---------------------------------------------------------------------------
// surface (MCP Apps bridge)
// ---------------------------------------------------------------------------

async function createSurfaceTransport(version: string): Promise<Transport> {
  const { App } = await import('@modelcontextprotocol/ext-apps');
  const app = new App({ name: 'storydesk', version }, { availableDisplayModes: ['inline', 'fullscreen'] }, { autoResize: false });
  await app.connect(); // default transport: postMessage to window.parent

  const theme = app.getHostContext()?.theme;
  if (theme) document.documentElement.dataset.theme = theme;

  const listeners = new Set<() => void>();
  app.addEventListener('toolresult', () => listeners.forEach((cb) => cb()));
  app.addEventListener('hostcontextchanged', (e) => {
    const next = e.theme;
    if (next) document.documentElement.dataset.theme = next;
  });

  const call = async <T>(method: string, params?: Record<string, unknown>): Promise<T> => {
    const result = await app.callServerTool(
      { name: 'storydesk_app', arguments: { method, params: params ?? {} } },
      { timeout: method.startsWith('ai.') ? 240_000 : 60_000 },
    );
    const structured = (result as { structuredContent?: unknown }).structuredContent;
    if (structured && typeof structured === 'object' && 'ok' in (structured as object)) return unwrap<T>(structured as Envelope);
    const text = result.content?.find((c) => c.type === 'text')?.text;
    if (result.isError) {
      let message = text ?? '操作失败';
      try {
        const parsed = JSON.parse(text ?? '');
        if (parsed?.error?.message) message = parsed.error.message;
      } catch {
        /* keep raw text */
      }
      throw new RpcError('tool-error', message);
    }
    if (!text) throw new RpcError('bad-response', '服务端没有返回内容');
    return unwrap<T>(JSON.parse(text));
  };

  return {
    mode: 'surface',
    call,
    onExternalChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    openLink: (url) => app.openLink({ url }).then(() => undefined),
    requestFullscreen: async () => {
      await app.requestDisplayMode({ mode: 'fullscreen' });
    },
    sendMessage: async (text) => {
      try {
        const result = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
        return !result?.isError;
      } catch {
        return false;
      }
    },
    download: async (name, mime, data) => {
      await app.downloadFile({
        contents: [
          {
            type: 'resource',
            resource:
              typeof data === 'string'
                ? { uri: `storydesk://${name}`, mimeType: mime, text: data }
                : {
                    uri: `storydesk://${name}`,
                    mimeType: mime,
                    blob: await new Promise<string>((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
                      reader.onerror = () => reject(reader.error);
                      reader.readAsDataURL(data);
                    }),
                  },
          },
        ],
      });
    },
  };
}

// ---------------------------------------------------------------------------
// http (full-page mode)
// ---------------------------------------------------------------------------

function createHttpTransport(): Transport {
  const key = new URLSearchParams(location.hash.replace(/^#/, '')).get('k') ?? '';
  const call = async <T>(method: string, params?: Record<string, unknown>): Promise<T> => {
    const res = await fetch(`/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-storydesk-key': key },
      body: JSON.stringify(params ?? {}),
    });
    let env: Envelope;
    try {
      env = (await res.json()) as Envelope;
    } catch {
      throw new RpcError('network', `服务没有应答（HTTP ${res.status}）`);
    }
    return unwrap<T>(env);
  };
  return {
    mode: 'http',
    call,
    onExternalChange() {
      return () => undefined;
    },
    openLink: (url) => {
      open(url, '_blank', 'noopener');
      return Promise.resolve();
    },
    requestFullscreen: () => Promise.resolve(),
    sendMessage: () => Promise.resolve(false),
    download: (name, mime, data) => {
      const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return Promise.resolve();
    },
  };
}

export function detectMode(): TransportMode {
  const params = new URLSearchParams(location.search);
  if (params.get('mock') === '1') return 'mock';
  if (location.protocol === 'zcode-sandbox:' || params.get('surface') === '1' || window.parent !== window) return 'surface';
  return 'http';
}

export async function createTransport(version: string): Promise<Transport> {
  const mode = detectMode();
  if (mode === 'surface') return createSurfaceTransport(version);
  if (mode === 'mock') {
    const { createMockTransport } = await import('../dev/mock');
    const params = new URLSearchParams(location.search);
    // ?mock=1&noai=1 → the "no AI key yet" state; &env=<state> picks a simulated environment state
    return createMockTransport({ noAi: params.get('noai') === '1', envState: params.get('env') ?? undefined });
  }
  return createHttpTransport();
}

/** Call an RPC method on the active transport. */
export function call<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>): Promise<T> {
  if (!active) return Promise.reject(new RpcError('not-ready', '面板还没连上服务'));
  return active.call<T>(method, params);
}
