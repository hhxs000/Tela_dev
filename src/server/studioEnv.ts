// Environment probe for round 05: read-only checks of the local machine and the Tela Studio
// service. Nothing here installs, downloads, starts, or stops a process; the only network call is
// GET {baseUrl}/api/status, and only loopback addresses are accepted. The report carries just the
// fields the 环境与模型 page shows — Studio's raw status (which contains an LLM key) is never
// stored or written to the log.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync, statfsSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildStudioEnvReport, emptyEnvFacts, isCompatibleStudioVersion, STUDIO_SUPPORTED } from '../core/studioEnv';
import type { StudioEnvFacts, StudioEnvReport } from '../core/studioEnv';
import type {
  ModelCatalogItem,
  ModelExtraDir,
  ModelGpuDevice,
  ModelIncompatibleItem,
  ModelPrecision,
  StudioModelSnapshot,
} from '../core/modelPlan';

export const DEFAULT_STUDIO_URL = 'http://127.0.0.1:17860';
const DEFAULT_TIMEOUT_MS = 8000;
const PROBE_CMD_TIMEOUT_MS = 1800;

export interface StudioEnvOptions {
  baseUrl?: string;
  installDir?: string;
  modelDir?: string;
  timeoutMs?: number;
  now?: Date;
  fetchImpl?: typeof fetch;
  /** runs a read-only probe command; resolves to stdout or null when it is missing / fails */
  runImpl?: (file: string, args: string[], timeoutMs: number) => Promise<string | null>;
  /** free space in GB for the drive/folder that holds `path`, or null */
  statfsImpl?: (path: string) => { freeGb: number; path: string } | null;
  totalmemImpl?: () => number;
  env?: Record<string, string | undefined>;
  homeDir?: string;
  simulated?: boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const round1 = (n: number): number => Math.round(n * 10) / 10;

export function normalizeBaseUrl(raw?: string): string {
  const value = (raw ?? '').trim() || DEFAULT_STUDIO_URL;
  const withScheme = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  try {
    const u = new URL(withScheme);
    return `${u.protocol}//${u.host}`;
  } catch {
    return value.replace(/\/+$/, '');
  }
}

/** Only the local loopback may be probed: the environment page is about this machine. */
export function parseLoopbackUrl(baseUrl: string): URL | null {
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

function looksLikeStudioStatus(body: unknown): body is Record<string, unknown> {
  const o = obj(body);
  if (typeof o.version !== 'string' || !o.version.trim()) return false;
  const env = obj(o.env);
  if (!Object.keys(env).length) return false;
  return 'config' in o || 'models' in o || 'doctor' in env;
}

export function describeFetchError(err: unknown): string {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return '请求超时';
  const code = e?.cause?.code ?? e?.code;
  if (code === 'ECONNREFUSED') return '连接被拒绝（端口没有服务在监听）';
  if (code === 'ECONNRESET') return '连接被重置';
  if (code === 'ENOTFOUND') return '地址解析失败';
  if (code === 'EACCES') return '没有权限访问该端口';
  const msg = e?.cause?.message ?? e?.message ?? '';
  return (msg || '请求失败').split('\n')[0].slice(0, 160);
}

type StatusFetch =
  | { kind: 'studio'; status: Record<string, unknown> }
  | { kind: 'conflict'; detail: string }
  | { kind: 'down'; detail: string };

async function fetchStudioStatus(baseUrl: string, opts: StudioEnvOptions): Promise<StatusFetch> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/api/status`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status !== 200) {
      return { kind: 'conflict', detail: `HTTP ${res.status}（期望 200 JSON，不能确认是 Tela Studio）` };
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { kind: 'conflict', detail: 'HTTP 200 但不是 JSON（可能是其他程序占用了这个端口）' };
    }
    if (!looksLikeStudioStatus(body)) {
      return { kind: 'conflict', detail: 'HTTP 200 JSON 缺少 Studio 状态字段（version / env / config），不是 Tela Studio' };
    }
    return { kind: 'studio', status: body };
  } catch (err) {
    return { kind: 'down', detail: describeFetchError(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** 12080 → 12.8 (CUDA driver/runtime versions arrive as integers like 12080). */
function formatCuda(value: number): string {
  if (value >= 1000) return `${Math.floor(value / 1000)}.${Math.floor((value % 1000) / 10)}`;
  return String(value);
}

function readConnectedFacts(status: Record<string, unknown>, modelDirCfg?: string): StudioEnvFacts & { modelDirFromStatus: string | null } {
  const env = obj(status.env);
  const doctor = obj(env.doctor);
  const cfg = obj(status.config);
  const gpus = Array.isArray(env.gpus) ? env.gpus.map(obj) : [];
  const activeRaw = num(env.active_gpu_device);
  const activeIdx = activeRaw == null ? 0 : Math.max(0, Math.min(gpus.length - 1, activeRaw));
  const gpu = gpus[activeIdx] ?? {};
  const driver = obj(env.driver);
  const version = str(status.version) || null;
  const facts: StudioEnvFacts = {
    studioVersion: version,
    engineVersion: doctor.tela_exists === false ? null : str(doctor.tela_version) || null,
    gpu: str(gpu.name) || str(doctor.gpu_name) || str(driver.gpu_name) || null,
    vramTotalGb: num(gpu.vram_total_gb) ?? num(doctor.vram_total_gb),
    vramFreeGb: num(gpu.vram_free_gb) ?? num(doctor.vram_free_gb),
    ramTotalGb: num(env.ram_total_gb) ?? num(doctor.ram_total_gb),
    driver: str(gpu.driver_version) || str(doctor.driver_version) || str(driver.driver_version) || null,
    cuda: null,
    cudaOk: null,
    ffmpeg: null,
    ffmpegOk: null,
    modelDir: null,
    diskFreeGb: null,
    diskPath: null,
  };
  const cublasOk = env.cublas_ok;
  const cudaNumber = num(doctor.cuda_runtime_version) || num(doctor.cuda_driver_version);
  if (cublasOk === false) {
    facts.cuda = '缺少运行库';
    facts.cudaOk = false;
  } else if (cudaNumber && cudaNumber > 0) {
    facts.cuda = formatCuda(cudaNumber);
    facts.cudaOk = true;
  } else if (str(doctor.cuda_toolkit) || str(env.cuda_toolkit)) {
    facts.cuda = str(doctor.cuda_toolkit) || str(env.cuda_toolkit);
    facts.cudaOk = cublasOk === true ? true : null;
  } else if (cublasOk === true) {
    facts.cuda = '可用';
    facts.cudaOk = true;
  }
  if (env.ffmpeg_ok === true) {
    facts.ffmpegOk = true;
    const ff = str(env.ffmpeg_version);
    if (ff) {
      // Studio sends the whole first line of `ffmpeg -version`; keep just the version token.
      const token = /ffmpeg version\s+(\S+)/i.exec(ff)?.[1] ?? ff.split(/\s+/)[0] ?? ff;
      facts.ffmpeg = token.startsWith('v') ? token : `v${token}`;
    } else {
      facts.ffmpeg = '可用';
    }
  } else if (env.ffmpeg_ok === false) {
    facts.ffmpegOk = false;
    facts.ffmpeg = '不可用';
  }
  const modelDirFromStatus = str(cfg.models_dir) || null;
  facts.modelDir = modelDirFromStatus || modelDirCfg || null;
  return { ...facts, modelDirFromStatus };
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const precisionOf = (raw: unknown, fallback: ModelPrecision): ModelPrecision => (raw === 'nvfp4' || raw === 'int4' || raw === 'int8' ? raw : fallback);

function parseGpuDevices(status: Record<string, unknown>, facts: StudioEnvFacts): ModelGpuDevice[] {
  const env = obj(status.env);
  const doctor = obj(env.doctor);
  const rawGpus = arr(env.gpus);
  const devices: ModelGpuDevice[] = [];
  rawGpus.forEach((raw, index) => {
    const g = obj(raw);
    const name = str(g.name);
    if (!name) return;
    const cc = num(g.gpu_cc) ?? 0;
    const isBlackwell = g.is_blackwell === true || cc >= 120;
    const ccSupported = typeof g.cc_supported === 'boolean' ? g.cc_supported : cc > 0 ? cc >= 86 : true;
    devices.push({
      index,
      name,
      vramTotalGb: num(g.vram_total_gb),
      vramFreeGb: num(g.vram_free_gb),
      gpuCc: cc,
      ccSupported,
      isBlackwell,
      recommendedPrecision: precisionOf(g.recommended_precision, isBlackwell ? 'nvfp4' : 'int4'),
    });
  });
  if (devices.length > 0) return devices;
  const name = str(doctor.gpu_name) || facts.gpu || '';
  if (!name) return [];
  const cc = num(doctor.gpu_cc) ?? 0;
  const isBlackwell = doctor.is_blackwell === true || cc >= 120;
  const ccSupported = typeof doctor.cc_supported === 'boolean' ? doctor.cc_supported : cc > 0 ? cc >= 86 : true;
  return [
    {
      index: 0,
      name,
      vramTotalGb: num(doctor.vram_total_gb) ?? facts.vramTotalGb,
      vramFreeGb: num(doctor.vram_free_gb) ?? facts.vramFreeGb,
      gpuCc: cc,
      ccSupported,
      isBlackwell,
      recommendedPrecision: precisionOf(doctor.recommended_precision, isBlackwell ? 'nvfp4' : 'int4'),
    },
  ];
}

function parseCatalogItem(raw: unknown): ModelCatalogItem | null {
  const c = obj(raw);
  const id = str(c.id);
  const filename = str(c.filename);
  const sizeGb = num(c.size_gb);
  if (!id || !filename || sizeGb == null || sizeGb < 0) return null;
  const out: ModelCatalogItem = {
    id,
    name: str(c.name) || id,
    category: str(c.category) || 'other',
    filename,
    sizeGb,
    installed: c.installed === true,
  };
  const group = str(c.group);
  if (group) out.group = group;
  const precision = str(c.precision);
  if (precision) out.precision = precision;
  const role = str(c.role);
  if (role) out.role = role;
  if (c.has_download_cache === true) out.hasDownloadCache = true;
  if (c.from_fallback === true) out.fromExtraDir = true;
  return out;
}

/**
 * Round 07: pick only the whitelisted read-only fields the model plan needs out of Studio's
 * /api/status (catalog, incompatible files, extra roots, GPUs, dirs, download source).
 * Never copies config.llm_api_key / mcp_lan_token or any raw config / paths of files.
 */
export function parseModelSnapshot(status: Record<string, unknown>, opts: { facts?: StudioEnvFacts; simulated?: boolean } = {}): StudioModelSnapshot {
  const env = obj(status.env);
  const cfg = obj(status.config);
  const models = obj(status.models);
  const facts = opts.facts;
  const catalog = arr(models.catalog)
    .map(parseCatalogItem)
    .filter((x): x is ModelCatalogItem => !!x);
  const incompatible: ModelIncompatibleItem[] = arr(models.incompatible_dit)
    .map((raw) => {
      const x = obj(raw);
      const filename = str(x.filename);
      if (!filename) return null;
      const item: ModelIncompatibleItem = { filename, sizeGb: num(x.size_gb) ?? 0, reason: str(x.reason) || '不兼容或残缺' };
      const role = str(x.role);
      if (role) item.role = role;
      const precision = str(x.precision);
      if (precision) item.precision = precision;
      return item;
    })
    .filter((x): x is ModelIncompatibleItem => !!x);
  const devices = parseGpuDevices(status, facts ?? emptyEnvFacts());
  const activeRaw = num(env.active_gpu_device) ?? num(obj(env.doctor).gpu_device) ?? 0;
  const activeDevice = devices.length ? Math.max(0, Math.min(devices.length - 1, Math.trunc(activeRaw))) : 0;
  const summaryByPath = new Map<string, Record<string, unknown>>();
  for (const raw of arr(models.extra_roots_summary)) {
    const s = obj(raw);
    const p = str(s.path);
    if (p) summaryByPath.set(p.toLowerCase(), s);
  }
  const extraPaths = arr(cfg.extra_models_dirs).map((x) => str(x)).filter(Boolean);
  const extraDirs: ModelExtraDir[] = extraPaths.map((path) => {
    const s = summaryByPath.get(path.toLowerCase());
    return {
      path,
      exists: s ? s.exists !== false : true,
      installedCount: num(s?.installed_count) ?? 0,
      checkpointCount: num(s?.checkpoint_count) ?? 0,
    };
  });
  const catalogAvailable = catalog.length > 0;
  const downloadRaw = str(cfg.model_download_source).toLowerCase().slice(0, 24);
  return {
    available: true,
    catalogAvailable,
    reason: catalogAvailable ? undefined : 'Studio 状态里没有模型目录清单（models.catalog）；先不估算下载量，避免猜错',
    catalog,
    incompatible,
    modelsDir: str(cfg.models_dir) || str(models.models_dir) || facts?.modelDir || null,
    extraDirs,
    devices,
    activeDevice,
    diskFreeGb: facts?.diskFreeGb ?? null,
    diskPath: facts?.diskPath ?? null,
    downloadSource: downloadRaw || 'auto',
    simulated: opts.simulated || undefined,
  };
}

/**
 * Round 08: lightweight rescan of Studio's model catalog (GET /api/status only).
 * Used after a download task disappears from Studio's task slot, to see which confirmed files exist.
 */
export async function probeStudioModelSnapshot(
  baseUrl: string,
  opts: StudioEnvOptions = {},
): Promise<{ ok: true; models: StudioModelSnapshot } | { ok: false; detail: string }> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, detail: 'Studio 地址必须是本机回环地址' };
  const probe = await fetchStudioStatus(baseUrl, opts);
  if (probe.kind === 'studio') return { ok: true, models: parseModelSnapshot(probe.status) };
  return { ok: false, detail: probe.detail };
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** A folder is a Tela Studio install when it holds the upstream layout (studio/app.py …). */
export function looksLikeStudioInstall(dir: string): boolean {
  if (!dir || !isDir(dir)) return false;
  if (existsSync(join(dir, 'studio', 'app.py')) || existsSync(join(dir, 'studio', 'mcp_server.py'))) return true;
  // a user may point straight at the inner studio/ folder
  const appPy = join(dir, 'app.py');
  if (existsSync(appPy)) {
    try {
      const head = readFileSync(appPy, 'utf8').slice(0, 8192);
      if (/STUDIO_VERSION/.test(head) && /Tela Studio/i.test(head)) return true;
    } catch {
      /* unreadable file is not an install */
    }
  }
  return false;
}

/** Read `STUDIO_VERSION = "x.y.z"` from a Studio folder (used for install verification / existing-jar checks). */
export function readStudioInstallVersion(dir: string): string | null {
  for (const file of [join(dir, 'studio', 'app.py'), join(dir, 'app.py')]) {
    try {
      if (!existsSync(file)) continue;
      const head = readFileSync(file, 'utf8').slice(0, 16 * 1024);
      const m = /STUDIO_VERSION\s*=\s*["']([^"']+)["']/.exec(head);
      if (m) return m[1].trim();
    } catch {
      /* unreadable file */
    }
  }
  return null;
}

function readInstallModelDir(dir: string): string | null {
  for (const file of [join(dir, 'studio_config.json'), join(dirname(dir), 'studio_config.json')]) {
    try {
      const cfg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const models = str(cfg.models_dir);
      if (models) return models;
    } catch {
      /* missing / invalid config */
    }
  }
  return null;
}

function candidateInstallDirs(env: Record<string, string | undefined>, home: string): string[] {
  const localApp = env.LOCALAPPDATA || (process.platform === 'win32' ? join(home, 'AppData', 'Local') : '');
  const progFiles = env.ProgramFiles || (process.platform === 'win32' ? 'C:\\Program Files' : '');
  const raw = [
    env.STORYDESK_STUDIO_DIR,
    env.TELA_STUDIO_DIR,
    env.TELA_DIR,
    join(home, 'Tela'),
    join(home, 'Tela Studio'),
    join(home, 'Tela-H3-Studio'),
    localApp ? join(localApp, 'Tela Studio') : '',
    localApp ? join(localApp, 'Programs', 'Tela Studio') : '',
    localApp ? join(localApp, 'Tela') : '',
    progFiles ? join(progFiles, 'Tela Studio') : '',
    progFiles ? join(progFiles, 'Tela') : '',
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const dir = item?.trim();
    if (!dir) continue;
    let key = dir;
    try {
      key = resolve(dir).toLowerCase();
    } catch {
      /* keep as-is */
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(dir);
  }
  return out;
}

function findStudioInstall(opts: StudioEnvOptions, env: Record<string, string | undefined>, home: string, log: string[]): { dir: string; modelDir: string | null } | null {
  const explicit = opts.installDir?.trim() || env.STORYDESK_STUDIO_DIR?.trim() || '';
  if (explicit) {
    if (!isDir(explicit)) {
      log.push(`配置的 Studio 安装目录不存在：${explicit}`);
    } else if (!looksLikeStudioInstall(explicit)) {
      log.push(`配置的 Studio 安装目录里没有找到 studio/app.py：${explicit}`);
    } else {
      log.push(`发现 Studio 安装目录：${explicit}`);
      return { dir: explicit, modelDir: readInstallModelDir(explicit) };
    }
  }
  for (const dir of candidateInstallDirs(env, home)) {
    if (looksLikeStudioInstall(dir)) {
      log.push(`发现 Studio 安装目录：${dir}`);
      return { dir, modelDir: readInstallModelDir(dir) };
    }
  }
  return null;
}

function runCommand(file: string, args: string[], timeoutMs: number): Promise<string | null> {
  return new Promise((resolvePromise) => {
    try {
      execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
        if (err) resolvePromise(null);
        else resolvePromise(String(stdout ?? ''));
      });
    } catch {
      resolvePromise(null);
    }
  });
}

export function defaultStatfs(path: string): { freeGb: number; path: string } | null {
  let current = resolve(path);
  for (let i = 0; i < 8; i++) {
    try {
      if (existsSync(current)) {
        const st = statfsSync(current);
        const free = (Number(st.bavail) * Number(st.bsize)) / 1024 ** 3;
        if (Number.isFinite(free)) return { freeGb: round1(free), path: current };
        return null;
      }
    } catch {
      /* try the parent */
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/** Local, best-effort hardware facts when Studio is not connected (read-only commands only). */
async function collectLocalFacts(facts: StudioEnvFacts, opts: StudioEnvOptions, log: string[]): Promise<void> {
  const run = opts.runImpl ?? runCommand;
  if (facts.ramTotalGb == null) {
    const total = (opts.totalmemImpl ?? totalmem)() / 1024 ** 3;
    if (Number.isFinite(total) && total > 0) facts.ramTotalGb = round1(total);
  }
  const [smiQuery, ffmpegOut] = await Promise.all([
    facts.gpu || facts.vramTotalGb != null ? Promise.resolve(null) : run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits'], PROBE_CMD_TIMEOUT_MS),
    facts.ffmpegOk == null ? run('ffmpeg', ['-version'], PROBE_CMD_TIMEOUT_MS) : Promise.resolve(null),
  ]);
  if (smiQuery) {
    const first = smiQuery.trim().split(/\r?\n/)[0] ?? '';
    const parts = first.split(',').map((x) => x.trim());
    if (parts.length >= 4) {
      facts.gpu = facts.gpu || parts[0] || null;
      const memTotal = Number(parts[1]);
      const memFree = Number(parts[2]);
      if (facts.vramTotalGb == null && Number.isFinite(memTotal) && memTotal > 0) facts.vramTotalGb = round1(memTotal / 1024);
      if (facts.vramFreeGb == null && Number.isFinite(memFree) && memFree >= 0) facts.vramFreeGb = round1(memFree / 1024);
      facts.driver = facts.driver || parts[3] || null;
    }
    if (facts.cuda == null) {
      const plain = await run('nvidia-smi', [], PROBE_CMD_TIMEOUT_MS);
      const m = plain ? /CUDA Version:\s*([\d.]+)/.exec(plain) : null;
      if (m) {
        facts.cuda = m[1];
        facts.cudaOk = true;
      }
    }
  } else if (!facts.gpu && facts.vramTotalGb == null) {
    log.push('本机 nvidia-smi 没有返回显卡信息');
  }
  if (ffmpegOut) {
    const line = ffmpegOut.split(/\r?\n/)[0] ?? '';
    const v = /ffmpeg version\s+(\S+)/i.exec(line)?.[1] ?? '';
    facts.ffmpeg = v ? (v.startsWith('v') ? v : `v${v}`) : '可用';
    facts.ffmpegOk = true;
  } else if (facts.ffmpegOk == null) {
    facts.ffmpegOk = false;
    log.push('本机未找到 FFmpeg（ffmpeg -version 无法运行）');
  }
}

export async function probeStudioEnv(opts: StudioEnvOptions = {}): Promise<StudioEnvReport> {
  const env = opts.env ?? process.env;
  const home = opts.homeDir ?? homedir();
  const baseUrl = normalizeBaseUrl(opts.baseUrl || env.STORYDESK_STUDIO_URL || env.TELA_STUDIO_URL);
  const log: string[] = [];
  const modelDirCfg = (opts.modelDir || env.STORYDESK_MODEL_DIR || '').trim();
  const now = opts.now ?? new Date();
  let facts: StudioEnvFacts = {
    studioVersion: null,
    engineVersion: null,
    gpu: null,
    vramTotalGb: null,
    vramFreeGb: null,
    ramTotalGb: null,
    driver: null,
    cuda: null,
    cudaOk: null,
    ffmpeg: null,
    ffmpegOk: null,
    modelDir: null,
    diskFreeGb: null,
    diskPath: null,
  };
  let state: StudioEnvReport['state'] = 'not-found';
  let version: string | null = null;
  let compatible: boolean | null = null;
  let installDir: string | null = null;
  let models: StudioModelSnapshot | null = null;

  const url = parseLoopbackUrl(baseUrl);
  if (!url) {
    log.push(`Studio 地址必须是本机回环地址（当前：${baseUrl}）；没有发出请求`);
  } else {
    log.push(`GET ${baseUrl}/api/status`);
    const probe = await fetchStudioStatus(baseUrl, opts);
    if (probe.kind === 'studio') {
      const parsed = readConnectedFacts(probe.status, modelDirCfg);
      const { modelDirFromStatus, ...connectedFacts } = parsed;
      facts = connectedFacts;
      const studioRoot = str(obj(probe.status.env).root_dir);
      if (studioRoot) installDir = studioRoot;
      else if (opts.installDir && looksLikeStudioInstall(opts.installDir)) installDir = opts.installDir;
      version = str(probe.status.version) || null;
      compatible = isCompatibleStudioVersion(version);
      log.push(`Studio 响应正常：version=${version ?? '未知'}`);
      if (!compatible) {
        state = 'incompatible';
        log.push(`版本 ${version ?? '未知'} 不在已核对范围 ${STUDIO_SUPPORTED} 内；只展示诊断，不继续使用其接口`);
      } else {
        state = 'connected';
        log.push(`已核对版本范围：${STUDIO_SUPPORTED}`);
        models = parseModelSnapshot(probe.status, { facts, simulated: opts.simulated });
        if (models.catalogAvailable) {
          const installedCount = models.catalog.filter((c) => c.installed).length;
          log.push(`模型目录：共 ${models.catalog.length} 项，已安装 ${installedCount} 项，不兼容 ${models.incompatible.length} 项`);
        } else {
          log.push('Studio 没有返回模型目录清单；模型方案先不估算下载量');
        }
      }
    } else if (probe.kind === 'conflict') {
      state = 'port-conflict';
      log.push(`端口有响应但不是 Tela Studio：${probe.detail}`);
      log.push('没有结束、重启或改动任何进程');
    } else {
      log.push(`Studio 没有响应：${probe.detail}`);
      const match = findStudioInstall(opts, env, home, log);
      if (match) {
        state = 'installed-not-running';
        installDir = match.dir;
        const installedVersion = readStudioInstallVersion(match.dir);
        if (installedVersion) {
          version = installedVersion;
          log.push(`安装目录里的版本：${installedVersion}`);
        }
        if (!facts.modelDir && !modelDirCfg && match.modelDir) facts.modelDir = match.modelDir;
      } else {
        state = 'not-found';
        log.push('没有找到 Tela Studio 安装目录（已检查配置路径与常见位置）');
      }
    }
  }

  if (state !== 'connected') {
    if (state === 'incompatible') {
      // status already filled hardware facts; only fill gaps locally
      if (!facts.gpu || facts.ffmpegOk == null) await collectLocalFacts(facts, opts, log);
    } else {
      await collectLocalFacts(facts, opts, log);
    }
  } else {
    // connected but a field was absent from status: fill it from the local machine
    if (!facts.gpu || facts.ffmpegOk == null || facts.ramTotalGb == null) await collectLocalFacts(facts, opts, log);
  }

  if (!facts.modelDir && modelDirCfg) facts.modelDir = modelDirCfg;
  const diskTarget = facts.modelDir || installDir;
  let diskResult: { freeGb: number; path: string } | null = null;
  if (diskTarget) {
    const statfs = opts.statfsImpl ?? defaultStatfs;
    const disk = statfs(diskTarget);
    if (disk) {
      diskResult = disk;
      facts.diskFreeGb = disk.freeGb;
      facts.diskPath = disk.path;
      log.push(`磁盘检查：${disk.path} 可用 ${disk.freeGb} GB`);
    }
  }
  if (models) {
    if (diskResult) {
      models.diskFreeGb = diskResult.freeGb;
      models.diskPath = diskResult.path;
    }
    if (!models.modelsDir && facts.modelDir) models.modelsDir = facts.modelDir;
  }

  return buildStudioEnvReport({
    state,
    baseUrl,
    installDir,
    version,
    compatible,
    facts,
    models,
    log,
    checkedAt: now,
    simulated: opts.simulated,
  });
}
