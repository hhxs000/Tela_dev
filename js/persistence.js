// Canvas persistence helpers: storage writes, save-state labels, and JSON backup.
// DOM-free so save failures and restores can be exercised in Node.
//
// 存档安全层：加载结果分级（EMPTY / VALID / INVALID_JSON / INVALID_STRUCTURE / READ_FAILED），
// 损坏时进入粘性写入保护，所有写入入口都不再触碰原始键，原始字符串可逐字节导出。

import { workflowMediaFields } from "./workflows.js";

export const STORAGE_KEY = "telaBoards";
export const RECOVERY_KEY = "telaBoards.recovery";
// 存档版本元数据放在独立键：画布数据本身保持原结构，旧版页面读到的仍是纯 db。
export const META_KEY = "telaBoards.meta";
// 冲突落败方（本页）的快照，避免旧标签页关闭后修改彻底丢失。
export const CONFLICT_KEY = "telaBoards.conflict";
export const CONFLICT_KIND = "tela-canvas-conflict";
export const BACKUP_KIND = "tela-canvas-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_NOTE =
  "仅备份画布结构、节点参数和素材引用路径，不包含图片、视频、音频等媒体文件。";

export const LOAD_STATUS = Object.freeze({
  EMPTY: "EMPTY",
  VALID: "VALID",
  INVALID_JSON: "INVALID_JSON",
  INVALID_STRUCTURE: "INVALID_STRUCTURE",
  READ_FAILED: "READ_FAILED",
});

const PROTECTED_STATUSES = new Set([
  LOAD_STATUS.INVALID_JSON,
  LOAD_STATUS.INVALID_STRUCTURE,
  LOAD_STATUS.READ_FAILED,
]);

// 只有读不到、读坏了才禁止写；EMPTY/VALID 都是可写状态。
export function isWriteProtected(status) {
  return PROTECTED_STATUSES.has(status);
}

export function writeBoards(storage, db) {
  return writeArchive(storage, db, STORAGE_KEY);
}

export function saveLabel(savedAt = 0) {
  if (!savedAt) return "本地保存";
  const date = new Date(savedAt);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `已保存 ${hh}:${mm}`;
}

// ---------- 存档版本（多标签页） ----------
// 版本号独立保存；缺失、损坏或旧版页面从未写过时一律按 0 处理，
// 真正决定能否写入的仍然是"读取基线 raw 是否被外部改动"。

export function readArchiveMeta(storage, key = META_KEY) {
  const read = readRawArchive(storage, key);
  if (!read.ok) return { revision: 0, savedAt: 0, tab: "", raw: null, ok: false };
  if (read.raw === null) return { revision: 0, savedAt: 0, tab: "", raw: null, ok: true };
  try {
    const data = JSON.parse(read.raw);
    const revision = finiteOr(data?.revision, 0);
    return {
      revision: revision > 0 ? Math.trunc(revision) : 0,
      savedAt: Math.max(0, finiteOr(data?.savedAt, 0)),
      tab: typeof data?.tab === "string" ? data.tab : "",
      raw: read.raw,
      ok: true,
    };
  } catch {
    // 版本元数据坏了不影响画布本身：退回 0，写入仍由 raw 基线把关。
    return { revision: 0, savedAt: 0, tab: "", raw: read.raw, ok: true };
  }
}

// 读取冲突副本（仅当本页写入被拦截且已保留快照时存在）。
export function readConflictCopy(storage, key = CONFLICT_KEY) {
  const read = readRawArchive(storage, key);
  if (!read.ok) return { ok: false, reason: "READ_FAILED", error: read.error };
  if (read.raw === null) return { ok: false, reason: "NONE" };
  try {
    const data = JSON.parse(read.raw);
    if (!data || data.kind !== CONFLICT_KIND || !Array.isArray(data.boards)) {
      return { ok: false, reason: "INVALID" };
    }
    return { ok: true, ...data };
  } catch {
    return { ok: false, reason: "INVALID" };
  }
}

// Include nested takes, audio and cut references without embedding media.
// Workflow-owned fields come from the same workflow table the payload uses, so
// a new official workflow cannot forget to stage its own media.
export const MEDIA_FIELDS = Object.freeze([
    ...workflowMediaFields(),
    "audio_file",
    "control_media",
    "guide_video",
    "role_image",
    "extra_ref_images",
    "input_path",
    "ref_mask",
  ]);

export function mediaPaths(boards) {
  const paths = new Set();
  const pending = [...boards];
  const seen = new Set();
  while (pending.length) {
    const item = pending.pop();
    if (!item || typeof item !== "object" || seen.has(item)) continue;
    seen.add(item);
    for (const [key, value] of Object.entries(item)) {
      if (MEDIA_FIELDS.includes(key) || /path$/i.test(key)) {
        for (const path of Array.isArray(value) ? value : [value]) {
          if (typeof path === "string" && path) paths.add(path);
        }
      }
      if (value && typeof value === "object") pending.push(value);
    }
  }
  return [...paths];
}

export function createBackup(db, now = Date.now()) {
  return {
    app: "TelaCanvas",
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    note: BACKUP_NOTE,
    mediaPaths: mediaPaths(db.boards),
    index: db.index || 0,
    boards: structuredClone(db.boards),
  };
}

function invalid(message) {
  return { ok: false, error: message };
}

export function parseBackup(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return invalid("不是有效的 JSON 文件");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return invalid("备份内容不是画布对象");
  }
  if (data.kind !== BACKUP_KIND) {
    return invalid("不是 Tela 画布备份，未找到匹配的 kind");
  }
  if (data.version !== undefined && data.version !== BACKUP_VERSION) {
    return invalid("当前版本无法读取此备份，请使用导出时的版本");
  }
  if (!Array.isArray(data.boards) || !data.boards.length) {
    return invalid("备份中没有画布");
  }
  const boards = [];
  for (const [index, board] of data.boards.entries()) {
    const label = `第 ${index + 1} 个画布`;
    if (!board || typeof board !== "object" || !Array.isArray(board.nodes)) {
      return invalid(`${label}缺少节点列表`);
    }
    for (const node of board.nodes) {
      if (
        !node ||
        typeof node !== "object" ||
        typeof node.id !== "string" ||
        /[\s"'<>&]/.test(node.id) ||
        typeof node.k !== "string" ||
        /[\s"'<>&]/.test(node.k) ||
        !Array.isArray(node.links)
      ) {
        return invalid(`${label}含无法识别的节点`);
      }
    }
    boards.push({
      ...structuredClone(board),
      title: String(board.title || `导入画布 ${index + 1}`),
      x: Number.isFinite(board.x) ? board.x : 0,
      y: Number.isFinite(board.y) ? board.y : 0,
      z: Number.isFinite(board.z) && board.z > 0 ? board.z : 1,
      nodes: board.nodes.map((node) => ({
        ...structuredClone(node),
        links: [...node.links],
        p: node.p && typeof node.p === "object" ? node.p : {},
        x: Number.isFinite(node.x) ? node.x : 0,
        y: Number.isFinite(node.y) ? node.y : 0,
      })),
    });
  }
  if (!validateBoardArchive(data).ok) return invalid("画布节点重复或参数格式错误");
  const normalized = normalizeBoardArchive({ boards, index: data.index }).db;
  return { ok: true, ...normalized, exportedAt: data.exportedAt || "" };
}

// ---------- 存档读取与状态分类 ----------

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.length > 0;

function describe(error) {
  if (!error) return "unknown error";
  return error.message || String(error);
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function finiteOr(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// 每个 storage + 键记录最近一次加载/写入的状态，用于粘性写入保护。
const archiveStates = new WeakMap();

function stateOf(storage, key) {
  if (!storage || typeof storage !== "object") return null;
  return archiveStates.get(storage)?.get(key) ?? null;
}

function rememberState(storage, key, status, raw = null, revision = 0) {
  if (!storage || typeof storage !== "object") return;
  let byKey = archiveStates.get(storage);
  if (!byKey) {
    byKey = new Map();
    archiveStates.set(storage, byKey);
  }
  byKey.set(key, { status, raw, revision });
}

function protectionError(status, detail) {
  const base =
    {
      [LOAD_STATUS.INVALID_JSON]: "本地存档不是有效 JSON，已暂停自动保存以保护原始内容",
      [LOAD_STATUS.INVALID_STRUCTURE]: "本地存档结构异常，已暂停自动保存以保护原始内容",
      [LOAD_STATUS.READ_FAILED]: "无法读取本地存档，已暂停保存",
    }[status] || "本地存档不可写";
  const error = Object.assign(new Error(detail ? `${base}（${detail}）` : base), {
    reason: "PROTECTED",
    status,
  });
  return error;
}

// 原样返回 getItem 的字符串；只有键不存在（null/undefined）才算 EMPTY。
export function readRawArchive(storage, key = STORAGE_KEY) {
  const target = resolveStorage(storage);
  if (!target || typeof target.getItem !== "function") {
    return { ok: false, raw: null, error: "storage-unavailable" };
  }
  let raw;
  try {
    raw = target.getItem(key);
  } catch (error) {
    return { ok: false, raw: null, error: describe(error) };
  }
  return { ok: true, raw: raw === null || raw === undefined ? null : String(raw), error: null };
}

// 只拦无法安全表示的损坏；可修复问题交给 normalizeBoardArchive。
export function validateBoardArchive(value) {
  if (!isPlainObject(value)) return { ok: false, issues: ["root-not-object"] };
  if (!Array.isArray(value.boards)) return { ok: false, issues: ["boards-not-array"] };
  // 空 boards 无法区分"写了一半"和"用户清空"，一旦放行会被默认画布覆盖并丢未知顶层字段。
  if (!value.boards.length) return { ok: false, issues: ["boards-empty"] };
  for (let i = 0; i < value.boards.length; i += 1) {
    const board = value.boards[i];
    if (!isPlainObject(board)) return { ok: false, issues: [`board-${i}-not-object`] };
    if (!Array.isArray(board.nodes)) return { ok: false, issues: [`board-${i}-nodes-not-array`] };
    const seen = new Set();
    for (let j = 0; j < board.nodes.length; j += 1) {
      const node = board.nodes[j];
      const at = `board-${i}-node-${j}`;
      if (!isPlainObject(node)) return { ok: false, issues: [`${at}-not-object`] };
      if (!isText(node.id)) return { ok: false, issues: [`${at}-id-missing`] };
      if (seen.has(node.id)) return { ok: false, issues: [`${at}-id-duplicate`] };
      seen.add(node.id);
      for (const field of ["shots", "targets", "auditLog"]) {
        if (node[field] != null && !Array.isArray(node[field])) {
          return { ok: false, issues: [at + "-" + field + "-not-array"] };
        }
      }
      if (node.targets?.some((target) => !isPlainObject(target))) {
        return { ok: false, issues: [at + "-invalid-target"] };
      }
      if (node.batch && (!Array.isArray(node.batch.queue) ||
          (node.batch.audit != null && !Array.isArray(node.batch.audit)))) {
        return { ok: false, issues: [at + "-invalid-batch"] };
      }
      if (!isText(node.k)) return { ok: false, issues: [`${at}-kind-missing`] };
      if (node.links !== undefined && node.links !== null && !Array.isArray(node.links)) {
        return { ok: false, issues: [`${at}-links-not-array`] };
      }
      if (node.p !== undefined && node.p !== null && !isPlainObject(node.p)) {
        return { ok: false, issues: [`${at}-p-not-object`] };
      }
    }
  }
  return { ok: true, issues: [] };
}

function normalizeNode(node, known, issues, at) {
  const out = { ...node };
  const x = finiteOr(out.x, null);
  const y = finiteOr(out.y, null);
  if (x !== out.x) issues.push(`${at}.x`);
  if (y !== out.y) issues.push(`${at}.y`);
  out.x = x ?? 0;
  out.y = y ?? 0;
  if (!isPlainObject(out.p)) {
    if (out.p !== undefined && out.p !== null) issues.push(`${at}.p`);
    out.p = {};
  }
  if (!Array.isArray(out.links)) {
    if (out.links !== undefined && out.links !== null) issues.push(`${at}.links`);
    out.links = [];
    return out;
  }
  const links = [];
  for (const id of out.links) {
    if (typeof id !== "string" || !known.has(id) || links.includes(id)) {
      issues.push(`${at}.links.dangling`);
      continue;
    }
    links.push(id);
  }
  out.links = links;
  return out;
}

function normalizeArtifacts(value, reservedIds, issues, at) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.push(`${at}.artifacts`);
    return [];
  }
  const out = [];
  const seen = new Set(reservedIds);
  value.forEach((item, index) => {
    if (!isPlainObject(item) || typeof item.id !== "string" || !item.id) {
      issues.push(`${at}.artifacts.${index}`);
      return;
    }
    if (seen.has(item.id)) {
      issues.push(`${at}.artifacts.${index}.duplicate`);
      return;
    }
    seen.add(item.id);
    out.push({ ...item });
  });
  return out;
}

function normalizeBoard(board, issues, i) {
  const reserved = new Set(board.nodes.map((n) => n.id));
  const artifacts = normalizeArtifacts(board.artifacts, reserved, issues, `board-${i}`);
  const known = new Set([...reserved, ...artifacts.map((item) => item.id)]);
  const out = {
    ...board,
    artifacts,
    nodes: board.nodes.map((n, j) => normalizeNode(n, known, issues, `board-${i}.node-${j}`)),
  };
  if (typeof out.title !== "string") {
    issues.push(`board-${i}.title`);
    out.title = "";
  }
  for (const key of ["z", "x", "y"]) {
    const v = finiteOr(out[key], null);
    if (v !== out[key]) issues.push(`board-${i}.${key}`);
    out[key] = v ?? (key === "z" ? 1 : 0);
  }
  return out;
}

// 返回新对象，未知字段原样保留，输入不被修改。
export function normalizeBoardArchive(value) {
  const issues = [];
  const db = { ...value, boards: value.boards.map((board, i) => normalizeBoard(board, issues, i)) };
  const rawIndex = finiteOr(db.index, null);
  const last = Math.max(0, db.boards.length - 1);
  const index = rawIndex === null ? 0 : Math.min(Math.max(0, Math.trunc(rawIndex)), last);
  if (index !== db.index) issues.push("index-normalized");
  db.index = index;
  return { db, issues, repaired: issues.length > 0 };
}

// raw 为 null 才是 EMPTY；空字符串/纯空白走 JSON 解析失败，JSON 合法但结构不对走结构错误。
export function inspectBoardArchive(raw) {
  if (raw === null || raw === undefined) {
    return { status: LOAD_STATUS.EMPTY, raw: null, db: null, issues: [], error: null };
  }
  const text = typeof raw === "string" ? raw : String(raw);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { status: LOAD_STATUS.INVALID_JSON, raw: text, db: null, issues: [], error: describe(error) };
  }
  const check = validateBoardArchive(parsed);
  if (!check.ok) {
    return {
      status: LOAD_STATUS.INVALID_STRUCTURE,
      raw: text,
      db: null,
      issues: check.issues,
      error: check.issues[0] || null,
    };
  }
  const { db, issues } = normalizeBoardArchive(parsed);
  return { status: LOAD_STATUS.VALID, raw: text, db, issues, error: null };
}

// ---------- 写入保护 ----------

function writeArchive(storage, db, key, state = stateOf(storage, key), options = {}) {
  const { metaKey = null, tab = "", now = Date.now() } = options;
  if (state && isWriteProtected(state.status)) {
    return { ok: false, reason: "PROTECTED", status: state.status, error: protectionError(state.status) };
  }
  // 未加载过也先看现有存档，损坏就绝不覆盖，并把保护态记下来。
  if (!state) {
    const read = readRawArchive(storage, key);
    if (!read.ok) {
      rememberState(storage, key, LOAD_STATUS.READ_FAILED);
      return {
        ok: false,
        reason: "PROTECTED",
        status: LOAD_STATUS.READ_FAILED,
        error: protectionError(LOAD_STATUS.READ_FAILED, read.error),
      };
    }
    if (read.raw !== null) {
      const inspected = inspectBoardArchive(read.raw);
      if (isWriteProtected(inspected.status)) {
        rememberState(storage, key, inspected.status);
        return {
          ok: false,
          reason: "PROTECTED",
          status: inspected.status,
          error: protectionError(inspected.status, inspected.error),
        };
      }
    }
  }
  const check = validateBoardArchive(db);
  if (!check.ok) {
    return {
      ok: false,
      reason: "INVALID_DB",
      status: state?.status ?? null,
      error: new Error(`画布结构不合法，未写入：${check.issues[0]}`),
    };
  }
  const target = resolveStorage(storage);
  if (!target || typeof target.setItem !== "function") {
    rememberState(storage, key, LOAD_STATUS.READ_FAILED);
    return {
      ok: false,
      reason: "PROTECTED",
      status: LOAD_STATUS.READ_FAILED,
      error: protectionError(LOAD_STATUS.READ_FAILED, "storage-unavailable"),
    };
  }
  let raw;
  let revision = null;
  let savedAt = 0;
  try {
    raw = JSON.stringify(db);
    // 版本号只是提示与排序依据；缺省为 0，旧版页面没有 meta 也能继续工作。
    const meta = metaKey ? readArchiveMeta(target, metaKey) : { revision: 0, savedAt: 0 };
    // Each instance owns its baseline. A second reader must never advance it.
    if (state) {
      const latest = readRawArchive(target, key);
      if (!latest.ok) return { ok: false, reason: "WRITE_FAILED", error: new Error(latest.error) };
      if (latest.raw !== state.raw) {
        const base = Number(state.revision) || 0;
        return {
          ok: false,
          reason: "CONFLICT",
          status: state.status ?? null,
          revision: base,
          latestRevision: meta.revision,
          latestSavedAt: meta.savedAt,
          // 本页读取的版本比磁盘上的旧：明确告诉调用方"落后"，而不是笼统冲突。
          behind: base < meta.revision,
          latestRaw: latest.raw,
        };
      }
    }
    target.setItem(key, raw);
    if (metaKey) {
      revision = Math.max(Number(state?.revision) || 0, meta.revision) + 1;
      savedAt = now;
      try {
        target.setItem(metaKey, JSON.stringify({ revision, savedAt, tab }));
      } catch {
        // 版本元数据写不进去只影响冲突提示的精度，主存档已落盘，不报保存失败。
        revision = null;
        savedAt = 0;
      }
    }
  } catch (error) {
    return { ok: false, reason: "WRITE_FAILED", status: state?.status ?? null, error };
  }
  rememberState(storage, key, LOAD_STATUS.VALID, raw, revision ?? 0);
  return { ok: true, status: LOAD_STATUS.VALID, raw, revision, savedAt };
}

export class BoardArchive {
  constructor(
    storage = null,
    {
      key = STORAGE_KEY,
      recoveryKey = RECOVERY_KEY,
      metaKey = META_KEY,
      conflictKey = CONFLICT_KEY,
      tab = "",
    } = {},
  ) {
    this.storage = storage;
    this.key = key;
    this.recoveryKey = recoveryKey;
    this.metaKey = metaKey;
    this.conflictKey = conflictKey;
    this.tab = tab;
    this.result = null;
    this.load();
  }

  get status() {
    return this.result?.status ?? null;
  }

  get issues() {
    return this.result?.issues ?? [];
  }

  get db() {
    return this.result?.db ?? null;
  }

  get raw() {
    return this.result?.raw ?? null;
  }

  get revision() {
    return this.result?.revision ?? 0;
  }

  get protected() {
    return isWriteProtected(this.status);
  }

  load() {
    const read = readRawArchive(this.storage, this.key);
    if (!read.ok) {
      this.result = {
        status: LOAD_STATUS.READ_FAILED,
        raw: null,
        db: null,
        issues: [],
        error: read.error,
      };
    } else {
      this.result = inspectBoardArchive(read.raw);
    }
    // 版本与时间戳不参与结构判定，只用于多标签页先后比较。
    const meta = readArchiveMeta(this.storage, this.metaKey);
    this.result = { ...this.result, revision: meta.revision, savedAt: meta.savedAt };
    rememberState(this.storage, this.key, this.result.status, this.result.raw, this.result.revision);
    return this.result;
  }

  save(db) {
    const result = writeArchive(this.storage, db, this.key, this.result, {
      metaKey: this.metaKey,
      tab: this.tab,
    });
    if (result.ok) {
      this.result = {
        status: LOAD_STATUS.VALID,
        db,
        raw: result.raw,
        issues: [],
        error: null,
        revision: result.revision ?? this.result.revision ?? 0,
        savedAt: result.savedAt || this.result.savedAt || 0,
      };
    }
    return result;
  }

  // 原始字符串原样返回：不解析、不重排、不格式化、不截断。
  exportRaw() {
    const raw = this.result?.raw;
    return typeof raw === "string" ? raw : null;
  }

  // 冲突落败方的本页快照写到独立键：较新存档留在原键，两边都可取回。
  // 只有调用方在收到 CONFLICT 后显式触发，save() 本身绝不自动写第二个键。
  preserveConflictCopy(db, details = {}) {
    const target = resolveStorage(this.storage);
    if (!target || typeof target.setItem !== "function") {
      return { ok: false, reason: "READ_FAILED", error: "storage-unavailable" };
    }
    const revision = Number(details.revision) || 0;
    const latestRevision = Number(details.latestRevision) || 0;
    try {
      const payload = {
        app: "TelaCanvas",
        kind: CONFLICT_KIND,
        at: new Date(details.now ?? Date.now()).toISOString(),
        revision,
        latestRevision,
        behind: Boolean(details.behind ?? revision < latestRevision),
        index: db.index || 0,
        boards: structuredClone(db.boards),
      };
      target.setItem(this.conflictKey, JSON.stringify(payload));
    } catch (error) {
      return { ok: false, reason: "WRITE_FAILED", error: describe(error) };
    }
    return { ok: true, key: this.conflictKey, revision, latestRevision };
  }

  readConflictCopy() {
    return readConflictCopy(this.storage, this.conflictKey);
  }

  // 仅保护态可用，且只在调用方显式触发时写独立键，绝不动原键。
  preserveProtectedCopy(raw = null) {
    if (!this.protected) return { ok: false, reason: "NOT_PROTECTED" };
    const payload = typeof raw === "string" ? raw : this.exportRaw();
    if (payload === null) return { ok: false, reason: "NO_RAW" };
    const target = resolveStorage(this.storage);
    if (!target || typeof target.setItem !== "function") {
      return { ok: false, reason: "READ_FAILED", error: "storage-unavailable" };
    }
    try {
      target.setItem(this.recoveryKey, payload);
    } catch (error) {
      return { ok: false, reason: "WRITE_FAILED", error: describe(error) };
    }
    return { ok: true, key: this.recoveryKey };
  }
}

export function loadBoardArchive(storage, options) {
  const archive = new BoardArchive(storage, options);
  return { ...archive.result, protected: archive.protected };
}

// Resolve before reading the archive. The browser also releases the lock if a tab crashes.
export async function acquireBoardWriter(locks) {
  return new Promise((resolve, reject) => {
    if (!locks?.request) return resolve({ reason: "unavailable" });
    locks
      .request("telaBoards.writer", { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve({ reason: "occupied" });
          return;
        }
        return new Promise((release) => resolve({ release }));
      })
      .catch(reject);
  }).catch(() => ({ reason: "unavailable" }));
}

export const pauseMessages = {
  occupied: [
    "另一页正在编辑画布",
    "本页暂不保存，也不能提交任务。请先导出本页修改，再关闭另一页，重新载入最新画布。",
  ],
  stale: [
    "存档已在其他位置更改",
    "为保留最新版本，本页已暂停保存和提交任务。请先导出本页的修改，再重新载入。",
  ],
  unavailable: [
    "浏览器无法协调多个标签页",
    "本页已暂停保存和提交任务。请先导出本页内容，再用支持 Web Locks 的浏览器打开本机画布。",
  ],
};

export function createBlockedStorage() {
  const blocked = () => {
    throw new DOMException("localStorage is not available", "SecurityError");
  };
  return { getItem: blocked, setItem: blocked, removeItem: blocked };
}

export function stripTempBoards(db) {
  if (!db?.boards?.some((b) => b.temp)) return db;
  const boards = db.boards.filter((b) => !b.temp);
  return { ...db, index: Math.max(0, Math.min(db.index || 0, boards.length - 1)), boards };
}

/**
 * Deep board persistence & multi-tab write-authority session.
 * @param {{
 *   storage?: any,
 *   safeStorage?: any,
 *   writer?: { reason?: string, release?: () => void },
 *   archive?: BoardArchive,
 *   getDb?: () => any,
 *   isCurrentTemp?: () => boolean,
 *   now?: () => number,
 *   onBeforeSave?: () => void,
 *   onRenderState?: (error?: any) => void,
 *   onPause?: () => void,
 *   onScheduleSnapshot?: () => void,
 *   onWarn?: (message: string) => void,
 * }} options
 */
export function createBoardSession({
  storage,
  safeStorage = null,
  writer = {},
  archive = new BoardArchive(storage || createBlockedStorage()),
  getDb = () => archive.db,
  isCurrentTemp = () => false,
  now = () => Date.now(),
  onBeforeSave = () => {},
  onRenderState = () => {},
  onPause = () => {},
  onScheduleSnapshot = () => {},
  onWarn = () => {},
} = {}) {
  const state = {
    paused: writer.reason || "",
    loadResult: archive.result,
    loadStatus: archive.status,
    saveFailed: false,
    saveBlocked: Boolean(archive.protected),
    blockedWrites: 0,
    lastSavedAt: 0,
    saveWarnedAt: 0,
    reloading: false,
    conflictInfo: null,
    booted: false,
  };

  function payload() {
    return stripTempBoards(getDb());
  }

  function isWriter() {
    return !state.paused && !archive.protected && !state.reloading && !isCurrentTemp();
  }

  function pauseWrites(reason = "stale") {
    if (state.paused || archive.protected) return false;
    state.paused = reason;
    writer.release?.();
    onRenderState();
    onPause();
    return true;
  }

  function handleStorageEvent(event) {
    if (event.storageArea !== safeStorage || (event.key && event.key !== archive.key)) return;
    if (event.key === null || event.newValue !== archive.raw) pauseWrites("stale");
  }

  function save() {
    onBeforeSave();
    if (state.reloading || state.paused) return false;
    const result = archive.save(payload());
    if (result.ok) {
      state.saveFailed = false;
      state.saveBlocked = false;
      state.lastSavedAt = now();
      if (state.booted && isWriter()) onScheduleSnapshot();
    } else if (result.reason === "CONFLICT") {
      const kept = archive.preserveConflictCopy(payload(), result);
      state.conflictInfo = {
        revision: result.revision ?? 0,
        latestRevision: result.latestRevision ?? 0,
        behind: Boolean(result.behind),
        preserved: kept.ok,
        key: kept.ok ? kept.key : "",
      };
      pauseWrites("stale");
      return false;
    } else if (result.reason === "PROTECTED") {
      state.saveFailed = false;
      state.saveBlocked = true;
      state.blockedWrites += 1;
      state.loadStatus = archive.status;
    } else {
      state.saveFailed = true;
      state.saveBlocked = false;
    }
    onRenderState(result.error);
    if (!result.ok && !state.saveBlocked && now() - state.saveWarnedAt > 15000) {
      state.saveWarnedAt = now();
      onWarn("本地保存失败，画布仍在当前页面 · 点顶栏「未保存」重试，或在画板菜单导出备份");
    }
    return result.ok;
  }

  function reload() {
    state.loadResult = archive.load();
    state.loadStatus = archive.status;
    if (archive.protected) return { ok: false, protected: true };
    state.saveFailed = false;
    state.saveBlocked = false;
    state.lastSavedAt = 0;
    state.blockedWrites = 0;
    state.conflictInfo = null;
    return { ok: true, db: archive.db, status: state.loadStatus };
  }

  function statusSnapshot(boards = getDb()?.boards || []) {
    return {
      load: state.loadStatus,
      protected: Boolean(archive.protected),
      blocked: state.saveBlocked || Boolean(state.paused),
      paused: state.paused,
      failed: state.saveFailed,
      blockedWrites: state.blockedWrites,
      revision: archive.revision,
      conflict: state.conflictInfo,
      tempBoards: boards.filter((b) => b.temp).length,
    };
  }

  return {
    archive,
    state,
    payload,
    isWriter,
    pauseWrites,
    handleStorageEvent,
    save,
    reload,
    release: () => writer.release?.(),
    markBooted: () => {
      state.booted = true;
      state.blockedWrites = 0;
    },
    statusSnapshot,
  };
}
