// Runtime environment: data dir, projects root, plugin root, and crash-safe file helpers.
// Everything the rest of the server needs to know about where it lives comes from here.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export { VERSION } from '../version';

/**
 * The one error shape every RPC failure uses. Defined here (not in api.ts) so store/assets can throw
 * it without import cycles; api.ts re-exports it.
 */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Paths {
  /** plugin data dir: user config + customisation (shared across projects) */
  dataDir: string;
  /** plugin installation root (contains package.json, skills/, dist/) */
  pluginRoot: string;
  /** the workspace zcode opened the plugin in */
  workspace: string;
}

function findPluginRoot(): string {
  // dist/server.mjs → plugin root is one level up; src/server/x.ts → three. Walk up until package.json appears.
  const start = dirname(fileURLToPath(import.meta.url));
  let dir = start;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dirname(start);
}

/** An env value that is empty, or still the literal `${TOKEN}` because the host had nothing to fill in, counts as unset. */
function envValue(name: string): string {
  const value = process.env[name]?.trim();
  return value && !value.includes('${') ? value : '';
}

/** Where projects live when the host did not name a workspace: the process folder, unless that is a system folder. */
function fallbackWorkspace(): string {
  const cwd = process.cwd();
  const systemRoot = (process.env.SystemRoot ?? 'C:\\Windows').toLowerCase();
  if (cwd && !cwd.toLowerCase().startsWith(systemRoot)) return cwd;
  return homedir();
}

export function resolvePaths(): Paths {
  const home = homedir();
  return {
    dataDir: envValue('STORYDESK_DATA') || join(home, '.zcode', 'storydesk'),
    pluginRoot: findPluginRoot(),
    workspace: envValue('STORYDESK_WORKSPACE') || fallbackWorkspace(),
  };
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

// ---------------------------------------------------------------------------
// Atomic JSON I/O — a torn project.json must never happen.
// ---------------------------------------------------------------------------

const WRITE_TAG = randomBytes(4).toString('hex');

export function writeJsonAtomic(path: string, value: unknown): void {
  ensureDir(dirname(path));
  const body = JSON.stringify(value, null, 2);
  const tmp = join(dirname(path), `.${WRITE_TAG}-${Date.now()}.tmp`);
  writeFileSync(tmp, body, 'utf8');
  try {
    renameSync(tmp, path);
  } catch {
    // rename across weird filesystems can fail; a direct write is better than losing the save
    try {
      writeFileSync(path, body, 'utf8');
    } finally {
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
      } catch {
        /* best effort cleanup */
      }
    }
  }
}

export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/**
 * Browser (--web) access token kept in the plugin data dir so the page URL stays bookmarkable
 * across server restarts. Only loopback clients can reach the web server; the token still guards
 * the RPC API from other local processes. Falls back to a fresh token if the file cannot be saved.
 */
export function loadOrCreateWebToken(dataDir: string): string {
  const file = join(dataDir, 'web-token');
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (/^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
  } catch {
    /* missing or unreadable */
  }
  const token = newToken();
  try {
    ensureDir(dataDir);
    writeFileSync(file, `${token}\n`, 'utf8');
  } catch {
    /* best effort: the server still runs with an in-memory token */
  }
  return token;
}

/**
 * Keep only [a-z0-9-] so folder and file names are ASCII and shell-safe; Chinese input collapses
 * to the fallback (e.g. a timestamp), never to an empty string.
 */
export function asciiSlug(text: string, fallback = 'item'): string {
  const slug = (text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || fallback;
}

/** yyyyMMdd-HHmmss — sortable, filesystem-safe, locale-free. */
export function stamp(date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/**
 * Paths shown to the user or the agent: Windows 8.3 short names (D:\TRAEWO~1\…) are meaningless,
 * so an existing path is resolved to its real form. Anything that cannot be resolved (a path that
 * does not exist yet, a vanished file) comes back unchanged.
 */
export function displayPath(p: string): string {
  if (!p) return p;
  try {
    const real = realpathSync.native(p);
    return real.startsWith('\\\\?\\') ? real.slice(4) : real;
  } catch {
    return p;
  }
}

// ---------------------------------------------------------------------------
// Panel HTML (shared by the MCP resource and the web server)
// ---------------------------------------------------------------------------

const PANEL_PLACEHOLDER = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" /><title>剧本分镜台</title></head>
<body style="font-family:system-ui;background:#141417;color:#e8e8ea;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1>剧本分镜台</h1><p>面板还没有构建——在插件目录运行 <code>npm run build</code>。</p></div>
</body></html>`;

/** Re-read dist/ui/panel.html on every request; in dev (before the UI is built) serve a placeholder. */
export function readPanel(pluginRoot: string): string {
  const file = join(pluginRoot, 'dist', 'ui', 'panel.html');
  if (existsSync(file)) {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      // fall through to the placeholder
    }
  }
  return PANEL_PLACEHOLDER;
}

export { tmpdir };
