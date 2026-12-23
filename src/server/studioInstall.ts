// Guided install for round 06: build a read-only plan, then (only after an explicit confirmation)
// download the pinned upstream main-program archive, verify SHA-256 + structure, extract into an
// isolated staging directory next to the target and move it into place. Nothing here starts, stops
// or restarts any Studio process; existing folders are never overwritten.
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { portOfUrl } from '../core/studioEnv';
import { buildStudioInstallPlan, buildStudioUpdatePlan, compareStudioVersions, formatBytes, UPSTREAM_STUDIO } from '../core/studioInstall';
import type {
  StudioInstallPlan,
  StudioInstallResult,
  StudioInstallSource,
  StudioInstallTargetCheck,
  StudioUpdatePlan,
  StudioUpdateResult,
  StudioUpdateTargetCheck,
} from '../core/studioInstall';
import { defaultStatfs, looksLikeStudioInstall, readStudioInstallVersion } from './studioEnv';

const DOWNLOAD_TIMEOUT_MS = 120_000;
const CHECKSUM_TIMEOUT_MS = 20_000;
const MAX_ARCHIVE_ENTRIES = 5000;
const MAX_EXTRACTED_BYTES = 128 * 1024 * 1024;
const MAX_ZIP_BYTES = 64 * 1024 * 1024;

export interface StudioPlanOptions {
  dataDir: string;
  workspace: string;
  studio: { baseUrl: string; installDir: string; modelDir: string };
  targetDir?: string;
  source?: StudioInstallSource;
  now?: Date;
  statfsImpl?: (path: string) => { freeGb: number; path: string } | null;
  simulated?: boolean;
}

export interface StudioInstallOptions {
  plan: StudioInstallPlan;
  dataDir: string;
  workspace: string;
  source?: StudioInstallSource;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  log?: string[];
}

/** Default isolated folder for a plugin-managed install: under StoryDesk's own data dir. */
export function defaultStudioInstallTarget(dataDir: string, source: StudioInstallSource = UPSTREAM_STUDIO): string {
  return join(resolve(dataDir), 'studio', `TelaStudio-${source.version}`);
}

export function resolveInstallTarget(raw: string, workspace: string): string {
  const value = raw.trim();
  if (!value) return '';
  return isAbsolute(value) ? resolve(value) : resolve(workspace, value);
}

function existingStudioAncestor(targetPath: string): string | null {
  let cur = dirname(resolve(targetPath));
  for (let i = 0; i < 16; i++) {
    try {
      if (existsSync(cur) && statSync(cur).isDirectory() && looksLikeStudioInstall(cur)) return cur;
    } catch {
      /* unreadable ancestor: keep walking up */
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/** Classify the chosen target folder without writing anything. */
export function checkStudioInstallTarget(targetPath: string): StudioInstallTargetCheck {
  const path = resolve(targetPath);
  if (!targetPath.trim()) return { path, status: 'invalid', message: '缺少目标目录。' };
  let st: ReturnType<typeof statSync> | null = null;
  try {
    st = statSync(path);
  } catch {
    st = null;
  }
  if (st) {
    if (!st.isDirectory()) return { path, status: 'invalid', message: '这个路径是一个文件，不是目录；请换一个新的目录。' };
    if (looksLikeStudioInstall(path)) {
      const version = readStudioInstallVersion(path);
      return {
        path,
        status: 'existing-studio',
        message: `已有 Tela Studio${version ? ` v${version}` : ''} 安装：不会覆盖，可以直接连接它并重新检测。`,
        existingVersion: version,
      };
    }
    let entries: string[];
    try {
      entries = readdirSync(path);
    } catch (e) {
      return { path, status: 'invalid', message: `无法读取这个目录：${e instanceof Error ? e.message : String(e)}` };
    }
    if (entries.length === 0) {
      return { path, status: 'existing-empty', message: '目标是一个空目录：只把主程序装进去，不覆盖其他文件。' };
    }
    return {
      path,
      status: 'existing-nonempty',
      message: `目录已存在且不是空的（${entries.length} 项）：不会写入或覆盖，请换一个新的独立目录。`,
    };
  }
  const inside = existingStudioAncestor(path);
  if (inside) {
    return { path, status: 'inside-studio', message: `目标在已有 Studio 目录里面（${inside}）：不会改动它，请换一个独立的新目录。` };
  }
  // the nearest existing ancestor must be a folder, not a file
  let cur = dirname(path);
  for (let i = 0; i < 16; i++) {
    try {
      const s = statSync(cur);
      if (!s.isDirectory()) return { path, status: 'invalid', message: `上级路径不是目录：${cur}` };
      break;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return { path, status: 'new', message: '新目录：将创建为独立安装目录。' };
}

/** Read-only install preview: source, version, licence, target, estimated space, deps, env, downloads. */
export function planStudioInstall(opts: StudioPlanOptions): StudioInstallPlan {
  const source = opts.source ?? UPSTREAM_STUDIO;
  const configured = (opts.studio.installDir || '').trim();
  const rawTarget = (opts.targetDir ?? '').trim() || configured || defaultStudioInstallTarget(opts.dataDir, source);
  const targetPath = resolveInstallTarget(rawTarget, opts.workspace) || defaultStudioInstallTarget(opts.dataDir, source);
  const targetCheck = checkStudioInstallTarget(targetPath);
  const port = portOfUrl(opts.studio.baseUrl) ?? 17860;
  let disk: { freeGb: number; path: string } | null = null;
  try {
    disk = (opts.statfsImpl ?? defaultStatfs)(targetPath);
  } catch {
    disk = null;
  }
  return buildStudioInstallPlan({
    targetPath,
    targetCheck,
    port,
    diskFreeGb: disk?.freeGb ?? null,
    diskPath: disk?.path ?? null,
    source,
    now: opts.now,
    simulated: opts.simulated,
  });
}

export function parseChecksumFile(text: string, fileName: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(raw.trim());
    if (m && m[2] === fileName) return m[1].toLowerCase();
  }
  return null;
}

/**
 * GitHub direct downloads are unreachable on some networks (including mainland China).
 * For github.com URLs we keep the direct URL first and fall back to public GitHub mirrors;
 * the archive SHA-256 is pinned in this build, so a mirror cannot change what gets installed.
 */
export function githubDownloadCandidates(url: string): string[] {
  if (!/^https:\/\/github\.com\//i.test(url)) return [url];
  const custom = (process.env.STORYDESK_GITHUB_MIRROR ?? '').trim();
  const mirrors = [
    ...(custom ? [custom.endsWith('/') ? custom : `${custom}/`] : []),
    'https://gh-proxy.org/',
    'https://gh-proxy.com/',
  ];
  return [url, ...mirrors.map((m) => `${m}${url}`)];
}

async function downloadAttempt(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  maxBytes: number,
  what: string,
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, { method: 'GET', signal: controller.signal });
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new Error(`${what}超时（${Math.round(timeoutMs / 1000)} 秒）；目标目录没有改动，可以重试`);
      }
      const msg = (err?.message ?? String(e)).split('\n')[0].slice(0, 160);
      throw new Error(`${what}失败：${msg}；目标目录没有改动，可以重试`);
    }
    if (!res.ok) throw new Error(`${what}失败：HTTP ${res.status}；目标目录没有改动，可以重试`);
    let ab: ArrayBuffer;
    try {
      ab = await res.arrayBuffer();
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 160);
      throw new Error(`${what}中断：${msg}；目标目录没有改动，可以重试`);
    }
    const buf = Buffer.from(ab);
    if (buf.length > maxBytes) throw new Error(`${what}失败：文件太大（${formatBytes(buf.length)}）；目标目录没有改动，可以重试`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadBytes(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  maxBytes: number,
  log: string[],
  what: string,
): Promise<Buffer> {
  const candidates = githubDownloadCandidates(url);
  const failures: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const current = candidates[i]!;
    const mirror = i > 0;
    const attemptTimeout = !mirror && candidates.length > 1 ? Math.min(timeoutMs, 15_000) : timeoutMs;
    log.push(mirror ? `${what}：改用镜像 GET ${current}` : `${what}：GET ${current}`);
    try {
      return await downloadAttempt(current, fetchImpl, attemptTimeout, maxBytes, what);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(`${mirror || candidates.length > 1 ? current : ''}${msg}`);
      if (i === candidates.length - 1) {
        if (candidates.length === 1) throw e;
        const tail = failures.map((line, idx) => `第 ${idx + 1} 个地址：${line}`).join('；');
        throw new Error(`${what}没有成功（直连与镜像都失败）：${tail}`);
      }
      log.push(`${what}：这个地址没有成功（${msg.split('；')[0]}），换下一个下载地址`);
    }
  }
  throw new Error(`${what}失败；目标目录没有改动，可以重试`);
}

function safeEntryParts(name: string): string[] | null {
  const norm = name.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!norm) return null;
  if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) throw new Error(`压缩包里有不安全的路径（${name}）；已停止`);
  const parts = norm.split('/');
  if (parts.some((p) => !p || p === '..' || p === '.' || p.includes(':') || p.includes('\0'))) {
    throw new Error(`压缩包里有不安全的路径（${name}）；已停止`);
  }
  return parts;
}

/** Unpack into `staging` after validating every entry, then check the expected Studio layout + version. */
function extractVerifiedZip(bytes: Uint8Array, staging: string, source: StudioInstallSource, log: string[]): void {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch (e) {
    throw new Error(`解压失败：${e instanceof Error ? e.message : String(e)}；目标目录没有改动，可以重试`);
  }
  const names = Object.keys(entries);
  if (names.length > MAX_ARCHIVE_ENTRIES) throw new Error(`压缩包文件数过多（${names.length}）；已停止`);
  // validate all names and sizes before writing anything
  const files: { parts: string[]; data: Uint8Array }[] = [];
  let total = 0;
  for (const name of names) {
    if (name.endsWith('/')) continue;
    const data = entries[name]!;
    const parts = safeEntryParts(name);
    if (!parts) continue;
    total += data.length;
    if (total > MAX_EXTRACTED_BYTES) throw new Error('压缩包解压后体积异常；已停止');
    files.push({ parts, data });
  }
  const root = resolve(staging);
  for (const { parts, data } of files) {
    const dest = resolve(root, ...parts);
    if (dest !== root && !dest.startsWith(root + sep)) throw new Error('压缩包里有不安全的路径；已停止');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
  }
  log.push(`已解压 ${files.length} 个文件到临时目录（${formatBytes(total)}）`);
  if (!existsSync(join(root, 'studio', 'app.py'))) throw new Error('上游包里没有找到 studio/app.py，已停止；目标目录没有改动');
  if (!existsSync(join(root, 'LICENSE'))) throw new Error('上游包里没有找到 LICENSE，已停止；目标目录没有改动');
  if (!looksLikeStudioInstall(root)) throw new Error('解压后的目录不像 Tela Studio，已停止；目标目录没有改动');
  const version = readStudioInstallVersion(root);
  if (version !== source.version) {
    throw new Error(`上游包里的版本是 ${version ?? '未知'}，与核对的 v${source.version} 不一致，已停止；目标目录没有改动`);
  }
  log.push(`已核对主程序：studio/app.py STUDIO_VERSION=${version}`);
}

/** Create missing parent directories and return the ones we created (for rollback). */
function ensureDirTracked(dir: string): string[] {
  const created: string[] = [];
  const missing: string[] = [];
  let cur = resolve(dir);
  while (!existsSync(cur)) {
    missing.push(cur);
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const d of missing.reverse()) {
    mkdirSync(d);
    created.push(d);
  }
  return created;
}

export async function executeStudioInstall(opts: StudioInstallOptions): Promise<StudioInstallResult> {
  const plan = opts.plan;
  const source = opts.source ?? plan.source ?? UPSTREAM_STUDIO;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? [];
  if (!plan.installable) throw new Error(plan.blockReason ?? '当前目标目录不能安装');
  const targetPath = resolve(plan.targetPath);
  const initial = checkStudioInstallTarget(targetPath);
  if (initial.status !== 'new' && initial.status !== 'existing-empty') {
    throw new Error(
      initial.status === 'existing-studio'
        ? '目标目录已有 Tela Studio，不会覆盖；请直接连接它并重新检测'
        : '目标目录现在不能写入（需要新目录或空目录）；请重新核对安装计划',
    );
  }
  const runTag = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const tmpBase = join(resolve(opts.dataDir), 'studio-install-tmp');
  const tmpRun = join(tmpBase, runTag);
  const staging = join(dirname(targetPath), `.${basename(targetPath)}.installing-${runTag}`);
  let createdParents: string[] = [];
  let moved = false;
  try {
    mkdirSync(tmpRun, { recursive: true });

    // 1. upstream checksum file (must list the package with the exact SHA-256 pinned in this build)
    const shaBytes = await downloadBytes(source.shaUrl, fetchImpl, CHECKSUM_TIMEOUT_MS, 64 * 1024, log, '校验文件下载');
    const listed = parseChecksumFile(shaBytes.toString('utf8'), source.zipName);
    if (!listed) throw new Error(`上游校验文件里没有 ${source.zipName}；目标目录没有改动，可以重试`);
    if (listed !== source.zipSha256.toLowerCase()) {
      throw new Error('上游校验文件与插件核对时的 SHA-256 不一致，已停止（没有下载或解压程序包）');
    }
    log.push(`校验文件核对通过：${source.zipName} → ${listed}`);

    // 2. main-program archive (pinned size + SHA-256)
    const zipBytes = await downloadBytes(source.zipUrl, fetchImpl, opts.timeoutMs ?? DOWNLOAD_TIMEOUT_MS, MAX_ZIP_BYTES, log, '程序包下载');
    const actualSha = createHash('sha256').update(zipBytes).digest('hex');
    if (actualSha !== source.zipSha256.toLowerCase()) {
      throw new Error('下载到的程序包 SHA-256 不一致，已停止；目标目录没有改动，可以重试');
    }
    log.push(`程序包 SHA-256 核对通过：${actualSha}`);

    // 3. unpack into a sibling staging folder (same drive → rename is atomic), verify structure + version
    createdParents = ensureDirTracked(dirname(targetPath));
    if (existsSync(staging)) throw new Error('临时目录名冲突，请重试；目标目录没有改动');
    mkdirSync(staging);
    extractVerifiedZip(new Uint8Array(zipBytes), staging, source, log);

    // 4. re-check the target right before moving the finished tree into place
    const before = checkStudioInstallTarget(targetPath);
    if (before.status === 'new') {
      renameSync(staging, targetPath);
      moved = true;
    } else if (before.status === 'existing-empty') {
      rmdirSync(targetPath);
      try {
        renameSync(staging, targetPath);
        moved = true;
      } catch (e) {
        // give the user's empty folder back if the move failed
        try {
          mkdirSync(targetPath);
        } catch {
          /* best effort */
        }
        throw e;
      }
    } else {
      throw new Error('目标目录在确认后发生了变化，已停止；请重新核对安装计划');
    }
    log.push(`已写入独立安装目录：${targetPath}`);
    log.push('没有启动、结束或重启任何 Studio 进程；没有下载模型，也没有修改系统环境变量');
    return { installDir: targetPath, targetPath, version: source.version, bytes: zipBytes.length, log };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const safe = /目标目录|没有改动|没有覆盖|可以重试|已停止/.test(msg) ? msg : `${msg}；目标目录没有改动，可以重试`;
    throw new Error(safe);
  } finally {
    try {
      rmSync(tmpRun, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    try {
      rmdirSync(tmpBase);
    } catch {
      /* not empty or missing */
    }
    try {
      if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    if (!moved && createdParents.length) {
      for (const d of [...createdParents].reverse()) {
        try {
          rmdirSync(d);
        } catch {
          /* non-empty or already gone */
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 下载 / 更新 Tela Studio（existing install, preserving user data）
// ---------------------------------------------------------------------------

/** Classify an existing Studio folder for update without writing anything. */
export function checkStudioUpdateTarget(targetPath: string, source: StudioInstallSource = UPSTREAM_STUDIO): StudioUpdateTargetCheck {
  const raw = targetPath.trim();
  if (!raw) {
    return {
      path: '',
      status: 'invalid',
      message: '缺少要更新的 Tela Studio 安装目录；请先填写安装目录，或在下面「连接现有 Studio」里填入已有目录。',
      currentVersion: null,
    };
  }
  const path = resolve(raw);
  let st: ReturnType<typeof statSync> | null = null;
  try {
    st = statSync(path);
  } catch {
    st = null;
  }
  if (!st) return { path, status: 'not-studio', message: `目录不存在：${path}；请检查路径后再核对。`, currentVersion: null };
  if (!st.isDirectory()) return { path, status: 'invalid', message: '这个路径是一个文件，不是目录；请填写 Tela Studio 的安装目录。', currentVersion: null };
  if (!looksLikeStudioInstall(path)) {
    return {
      path,
      status: 'not-studio',
      message: `这个目录里没有找到 Tela Studio（缺少 studio/app.py）：${path}；请填写已有 Studio 的安装目录。`,
      currentVersion: null,
    };
  }
  const currentVersion = readStudioInstallVersion(path);
  if (currentVersion && compareStudioVersions(currentVersion, source.version) >= 0) {
    const newer = compareStudioVersions(currentVersion, source.version) > 0;
    return {
      path,
      status: 'up-to-date',
      currentVersion,
      message: newer
        ? `已有 Tela Studio v${currentVersion}，比本插件核对的 v${source.version} 还新：不需要更新。`
        : `当前已是已核对的 v${source.version}，不需要更新。`,
    };
  }
  return {
    path,
    status: 'updatable',
    currentVersion,
    message: `将把 ${path} 从 ${currentVersion ? `v${currentVersion}` : '未知版本'} 更新到 v${source.version}；只替换程序文件，保留模型、输出、配置和 .venv。`,
  };
}

export interface StudioUpdatePlanOptions {
  dataDir: string;
  workspace: string;
  studio: { baseUrl: string; installDir: string; modelDir: string };
  targetDir?: string;
  source?: StudioInstallSource;
  now?: Date;
  statfsImpl?: (path: string) => { freeGb: number; path: string } | null;
  simulated?: boolean;
}

/** Read-only update preview: current → target version, preserved/replaced paths, space, downloads. */
export function planStudioUpdate(opts: StudioUpdatePlanOptions): StudioUpdatePlan {
  const source = opts.source ?? UPSTREAM_STUDIO;
  const rawTarget = (opts.targetDir ?? '').trim() || (opts.studio.installDir || '').trim();
  const targetPath = resolveInstallTarget(rawTarget, opts.workspace);
  const targetCheck = checkStudioUpdateTarget(targetPath, source);
  const port = portOfUrl(opts.studio.baseUrl) ?? 17860;
  let disk: { freeGb: number; path: string } | null = null;
  if (targetPath) {
    try {
      disk = (opts.statfsImpl ?? defaultStatfs)(targetPath);
    } catch {
      disk = null;
    }
  }
  return buildStudioUpdatePlan({
    targetPath: targetCheck.path || targetPath,
    targetCheck,
    port,
    diskFreeGb: disk?.freeGb ?? null,
    diskPath: disk?.path ?? null,
    source,
    now: opts.now,
    simulated: opts.simulated,
  });
}

function listStagingFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(relative(root, full).split(sep).join('/'));
    }
  };
  walk(root);
  out.sort();
  return out;
}

function pruneEmptyParents(startDir: string, stopAt: string): void {
  let cur = resolve(startDir);
  const stop = resolve(stopAt);
  for (let i = 0; i < 32; i++) {
    if (cur === stop || !cur.startsWith(stop + sep)) break;
    try {
      rmdirSync(cur);
    } catch {
      break;
    }
    cur = dirname(cur);
  }
}

export interface StudioUpdateOptions {
  plan: StudioUpdatePlan;
  dataDir: string;
  workspace: string;
  source?: StudioInstallSource;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  log?: string[];
}

/**
 * Download the pinned upstream archive, verify SHA-256 + structure, then replace only the files
 * contained in the archive inside the existing Studio folder. Everything else (models/, outputs/,
 * studio_config.json, studio/.venv/ …) stays untouched. Replaced files are backed up first; any
 * failure restores the target to its pre-update state. No process is started, stopped or restarted.
 */
export async function executeStudioUpdate(opts: StudioUpdateOptions): Promise<StudioUpdateResult> {
  const plan = opts.plan;
  const source = opts.source ?? plan.source ?? UPSTREAM_STUDIO;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? [];
  if (!plan.updatable) throw new Error(plan.blockReason ?? '当前目录不能更新');
  const targetPath = resolve(plan.targetPath);
  const initial = checkStudioUpdateTarget(targetPath, source);
  if (initial.status !== 'updatable' || (initial.currentVersion ?? null) !== (plan.currentVersion ?? null)) {
    throw new Error('目标目录或版本在确认后发生了变化，已停止；请重新核对更新计划后再确认');
  }
  const runTag = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const tmpBase = join(resolve(opts.dataDir), 'studio-update-tmp');
  const tmpRun = join(tmpBase, runTag);
  const staging = join(dirname(targetPath), `.${basename(targetPath)}.updating-${runTag}`);
  const backupBase = join(resolve(opts.dataDir), 'studio-update-backup');
  const backupDir = join(backupBase, runTag);
  const backups: { rel: string; dest: string; bak: string }[] = [];
  const created: string[] = [];
  const tmpFiles: string[] = [];
  let wrote = false;
  let keepBackup = false;
  try {
    mkdirSync(tmpRun, { recursive: true });

    // 1. upstream checksum file (must list the package with the exact SHA-256 pinned in this build)
    const shaBytes = await downloadBytes(source.shaUrl, fetchImpl, CHECKSUM_TIMEOUT_MS, 64 * 1024, log, '校验文件下载');
    const listed = parseChecksumFile(shaBytes.toString('utf8'), source.zipName);
    if (!listed) throw new Error(`上游校验文件里没有 ${source.zipName}；目标目录没有改动，可以重试`);
    if (listed !== source.zipSha256.toLowerCase()) {
      throw new Error('上游校验文件与插件核对时的 SHA-256 不一致，已停止（没有下载或解压程序包）');
    }
    log.push(`校验文件核对通过：${source.zipName} → ${listed}`);

    // 2. main-program archive (pinned size + SHA-256)
    const zipBytes = await downloadBytes(source.zipUrl, fetchImpl, opts.timeoutMs ?? DOWNLOAD_TIMEOUT_MS, MAX_ZIP_BYTES, log, '程序包下载');
    const actualSha = createHash('sha256').update(zipBytes).digest('hex');
    if (actualSha !== source.zipSha256.toLowerCase()) {
      throw new Error('下载到的程序包 SHA-256 不一致，已停止；目标目录没有改动，可以重试');
    }
    log.push(`程序包 SHA-256 核对通过：${actualSha}`);

    // 3. unpack into a sibling staging folder, verify structure + version
    if (existsSync(staging)) throw new Error('临时目录名冲突，请重试；目标目录没有改动');
    mkdirSync(staging);
    extractVerifiedZip(new Uint8Array(zipBytes), staging, source, log);

    // 4. transactionally overlay the archive files onto the existing install
    const files = listStagingFiles(staging);
    if (!files.length) throw new Error('更新包里没有文件；已停止；目标目录没有改动');
    mkdirSync(backupDir, { recursive: true });
    for (const rel of files) {
      const parts = rel.split('/');
      const src = join(staging, ...parts);
      const dest = resolve(targetPath, ...parts);
      if (dest !== targetPath && !dest.startsWith(targetPath + sep)) {
        throw new Error(`更新包里有不安全的路径（${rel}）；已停止`);
      }
      let exists = false;
      try {
        const s = statSync(dest);
        exists = true;
        if (!s.isFile()) throw new Error(`目标路径被目录占用（${rel}）；已停止`);
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code !== 'ENOENT') throw e;
      }
      if (exists) {
        const bak = join(backupDir, ...parts);
        mkdirSync(dirname(bak), { recursive: true });
        copyFileSync(dest, bak);
        backups.push({ rel, dest, bak });
      } else {
        created.push(dest);
      }
      mkdirSync(dirname(dest), { recursive: true });
      const tmp = `${dest}.storydesk-updating-${runTag}`;
      tmpFiles.push(tmp);
      writeFileSync(tmp, readFileSync(src));
      renameSync(tmp, dest);
      wrote = true;
      const ti = tmpFiles.indexOf(tmp);
      if (ti >= 0) tmpFiles.splice(ti, 1);
    }

    const afterVersion = readStudioInstallVersion(targetPath);
    if (afterVersion !== source.version) {
      throw new Error(`更新后版本核对失败（读到 ${afterVersion ?? '未知'}，期望 v${source.version}）`);
    }
    writeFileSync(
      join(backupDir, 'manifest.json'),
      `${JSON.stringify(
        {
          targetPath,
          fromVersion: plan.currentVersion,
          toVersion: source.version,
          createdAt: new Date().toISOString(),
          files,
        },
        null,
        2,
      )}\n`,
    );
    keepBackup = true;
    log.push(`已更新 ${files.length} 个文件：${targetPath}（${plan.currentVersion ? `v${plan.currentVersion}` : '未知版本'} → v${source.version}）`);
    log.push(`旧文件备份保存在：${backupDir}（需要手动回退时按 manifest.json 复制回去）`);
    log.push('models/、outputs/、studio_config.json、studio/.venv/ 等用户文件未被改动');
    log.push('没有启动、结束或重启任何 Studio 进程；没有下载模型，也没有修改系统环境变量');
    return {
      installDir: targetPath,
      targetPath,
      version: source.version,
      previousVersion: plan.currentVersion,
      backupDir,
      bytes: zipBytes.length,
      log,
    };
  } catch (e) {
    const base = e instanceof Error ? e.message : String(e);
    let rollbackOk = true;
    for (const item of [...backups].reverse()) {
      try {
        mkdirSync(dirname(item.dest), { recursive: true });
        copyFileSync(item.bak, item.dest);
      } catch {
        rollbackOk = false;
      }
    }
    for (const dest of created) {
      try {
        if (existsSync(dest)) unlinkSync(dest);
        pruneEmptyParents(dirname(dest), targetPath);
      } catch {
        rollbackOk = false;
      }
    }
    for (const tmp of tmpFiles) {
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
      } catch {
        /* best effort */
      }
    }
    if (rollbackOk) {
      try {
        if (!keepBackup) rmSync(backupDir, { recursive: true, force: true });
        rmdirSync(backupBase);
      } catch {
        /* best effort */
      }
    } else {
      keepBackup = true;
    }
    const note = rollbackOk
      ? wrote
        ? '；已恢复更新前的文件，可以重试'
        : '；目标目录没有改动，可以重试'
      : `；部分文件未能恢复，旧文件备份保留在 ${backupDir}`;
    throw new Error(/更新失败|已停止/.test(base) ? `${base}${note}` : `更新失败：${base}${note}`);
  } finally {
    try {
      rmSync(tmpRun, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    try {
      rmdirSync(tmpBase);
    } catch {
      /* not empty or missing */
    }
    try {
      if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
