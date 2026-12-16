// TelaCanvas ESM View & Wiring Layer.
// Zero inline event handlers, zero global window function leaks.
// All pure graph math, engine adapters, and director batch logic live in deep modules.

import {
  DEEPSEEK_BASE,
  MIE_ORIGIN,
  modelIssue,
  NATIVE_ORIGIN,
  STUDIO_ORIGIN,
  api,
  callTool,
  isLocalUrl,
  libApi,
  prod,
  vaultApi,
} from "./api.js";
import {
  BASE_SCENE_BOXES,
  BoardStore,
  DEFAULT_VIDEO_SIZE_KEYS,
  MOTION_OPTIONS,
  NODE_GLYPHS,
  NODE_NAMES,
  PAINT_DEFAULTS,
  PAINT_GROUPS,
  PAINT_KEYS,
  PALETTES,
  buildSixPartDraft,
  cleanPaint,
  clipList,
  computeCustomVideoSize,
  computeLayout,
  computeNativeSize,
  contrastWarnings,
  createBoard,
  createNativeBoard,
  createNode,
  createRefBoard,
  defaultUid,
  duplicateBoard,
  fileTitle,
  formatPixels,
  imagesForNode,
  pictureIndex,
  isAllowedConnection,
  isGen,
  isMie,
  isSpecial,
  normalizePromptTags,
  reorderPicture,
  repairLegacyBoard,
  toggleConnection,
  validateClipEdits,
} from "./board-graph.js";
import {
  DirectorEngine,
  PREP_TABS,
  STORY_SKILL,
  childrenOf,
  createShotNodes,
  jsonAnswer,
  parseMarkdownImport,
  parseShots,
  placeShotPairs,
  prepRequest,
  referenceList,
  rememberStoryboard,
  shotRecord,
  shotSource,
} from "./director.js";
import {
  auditLine,
  auditShots,
  normalizeCarry,
  parseCast,
  parseScenes,
} from "./consistency.js";
import { describeBudget, exportClips } from "./export-check.js";
import { planLongVideo, SHOT_SECONDS, storyboardBriefing } from "./story-plan.js";
import {
  clipListWithTakes,
  completedTake,
  currentTakeIndex,
  pushTake,
  resolveTake,
  setTake,
  takeSettings,
  setTakeVerdict,
  switchTakeStack,
  takeCount,
  takeList,
  takeRefOf,
  takeVerdict,
} from "./takes.js";
import { compareTakes } from "./take-compare.js";
import { quickValue, insertionPoint, inspectorPan, overviewScale, takeTray } from "./inspector.js";
import {
  applyVoiceDurations,
  cuesFromTimeline,
  parseVoiceLines,
  shotNumberOf,
  voiceTimeline,
} from "./voice.js";
import {
  EngineStatusStore,
  estimateLocalPressure,
  getAdapter,
  validateUpstreamReady,
} from "./engines.js";
import { createSetupView } from "./setup-view.js";
import { acceptSubmission, pendingMessage, recoverSubmission, startSubmission } from "./submission.js";
import { BoardArchive, MEDIA_FIELDS, LOAD_STATUS, createBackup, mediaPaths, parseBackup, saveLabel } from "./persistence.js";
import { createWireRenderer } from "./wires.js";
import { createMediaImports, linkImportedFile, replaceFileMedia } from "./media-import.js";
import { activeHistoryJobs, createHistoryActions, historyDate as dateOf, historyPath, loadHistory } from "./history.js";
import { jobFeedback } from "./job-feedback.js";
import { visiblePoll } from "./visible-poll.js";
import { createCardRenderer, createIconRenderer } from "./card-renderer.js";
import { createSnapshotPanel } from "./snapshots.js";
import { acquireBoardWriter, pauseMessages } from "./board-writer.js";
import { mountRecoveryUI } from "./board-recovery-ui.js";
import {
  claimNotice,
  createCancellationGuard,
  createJobLoop,
  markSyncError,
  markSyncGone,
  markSyncOk,
  markSyncUnknown,
} from "./job-tracker.js";
import { TAIL_FRAME_AT, addTailFrameAsset, findTailFrameAsset } from "./frame-assets.js";
import { promptModeForTarget } from "./prompt-format.js";
import {
  builtinTemplateCatalog,
  searchPromptTemplates,
  templateText,
  templatesForTarget,
} from "./prompt-templates.js";
import { normalizeSourceUrl } from "./reference-meta.js";

const $ = (s) => document.querySelector(s);
const panel = $("aside");
const view = $("main");
const vault = $("#vault");
const choices = $("#choices");
const toolbar = $("nav");
const positions = $("#positions");
const rootUI = document.documentElement;

const names = { ...NODE_NAMES };
const glyph = { ...NODE_GLYPHS };

const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const icon = (n) => `<i data-lucide="${n}"></i>`;
const lucide = window.lucide;
const icons = createIconRenderer(lucide);
const uid = defaultUid;

function actionBtn(action, txt, iconName = "chevron-right", attrs = {}) {
  const extra = Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join("");
  return `<button data-action="${esc(action)}"${extra}>${icon(iconName)}${esc(txt)}</button>`;
}

function optionsHtml(obj, val) {
  return Object.entries(obj)
    .map(
      ([v, l]) =>
        `<option value="${esc(v)}" ${v == val ? "selected" : ""}>${esc(l)}</option>`,
    )
    .join("");
}

let toastTimer;
function toast(msg) {
  const elToast = $("#toast");
  delete elToast.dataset.importNotice;
  elToast.textContent = msg;
  elToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elToast.hidden = true;
  }, 5000);
}
window.addEventListener("unhandledrejection", (e) => {
  toast(e.reason?.message || String(e.reason || "未知错误"));
});

// ---------- Core Deep Module Instances ----------

const statusStore = new EngineStatusStore(api, names);

// ---------- Storage Boundary ----------
// 存档只有一条读写路径：加载分级与粘性写入保护都在 persistence.js 内完成。
// 保护态（INVALID_JSON / INVALID_STRUCTURE / READ_FAILED）下原始键一个字节都不落盘。
//
// window.localStorage 的**访问器本身**就可能抛 SecurityError（站点数据被禁用、
// 无 allow-same-origin 的沙箱 iframe）。拿不到真实 storage 时交给 BoardArchive
// 一个"三个方法全抛"的桩：加载分级落到 READ_FAILED，由恢复面板接管，
// 而不是整个模块停在 import 阶段（window.telaCanvas 缺失、无恢复入口）。
function getSafeStorage() {
  try {
    const storage = window.localStorage;
    storage.getItem("__tela_probe__");
    return storage;
  } catch {
    return null;
  }
}

function createBlockedStorage() {
  const blocked = () => {
    throw new DOMException("localStorage is not available", "SecurityError");
  };
  return { getItem: blocked, setItem: blocked, removeItem: blocked };
}

const safeStorage = getSafeStorage();

// 偏好读写统一走安全通道：读失败退回默认值，写失败只影响本次会话。
function readPref(key, fallback) {
  try {
    return safeStorage?.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    safeStorage?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

const boardStorage = safeStorage || createBlockedStorage();
const writer = await acquireBoardWriter(navigator.locks);
let paused = writer.reason;
const archive = new BoardArchive(boardStorage);
let loadResult = archive.result;
let loadStatus = archive.status;
const initialDb = loadStatus === LOAD_STATUS.VALID ? archive.db : null;
const store = new BoardStore(initialDb);
const needsInitialFit = new WeakSet(initialDb ? [] : store.db.boards);
const get = (id) => store.getNode(id);
const el = (n) => (n ? document.getElementById(n.id) : null);

let selected = null;
let marked = new Set();
let drag = null;
let temp = null;
let pendingMenu = null;
let gestureId = null;

// Decoupled persistence & pressure preflight via BoardStore change subscription.
// 所有写入口（fit / zoom / 拖动 / 增删 / 改参 / 异步回调 / pagehide / 启动修复）都汇聚到这里。
let saveFailed = false;
let saveBlocked = Boolean(archive.protected);
let blockedWrites = 0;
let lastSavedAt = 0;
let saveWarnedAt = 0;
let reloading = false;
let recoveryUI = null;
let booted = false;
const snapshots = createSnapshotPanel({
  api, modalStart, actionBtn, toast, appendBackup, isBoardWriter,
  getDb: archivePayload,
});

const currentIsTemp = () => Boolean(store.current?.temp);

// 临时画布不进存档：序列化前剔除，index 钳制到剩余画布范围。
function archivePayload() {
  const db = store.db;
  if (!db.boards.some((b) => b.temp)) return db;
  const boards = db.boards.filter((b) => !b.temp);
  return { ...db, index: Math.max(0, Math.min(db.index, boards.length - 1)), boards };
}

function renderSaveState(error) {
  const box = $("#saved");
  if (!box) return;
  if (paused && !archive.protected) {
    box.dataset.state = "paused";
    box.textContent = "本页未保存";
    box.title = pauseMessages[paused][0] + " · 点击查看选项";
    return;
  }
  const onTemp = currentIsTemp();
  box.dataset.state = saveBlocked ? "blocked" : onTemp ? "temp" : saveFailed ? "failed" : "saved";
  const text = saveBlocked
    ? "保护模式 · 未写入"
    : onTemp
      ? "临时画布 · 未写入"
      : saveFailed
        ? "未保存 · 重试"
        : saveLabel(lastSavedAt);
  if (box.textContent !== text) box.textContent = text;
  box.title = saveBlocked
    ? "本地存档无法读取，已暂停自动保存以保护原始数据；点此打开恢复选项"
    : saveFailed
      ? `本地保存失败${error?.message ? "：" + error.message : ""}。编辑仍在当前页面，可重试或在画板菜单导出 JSON 备份。`
      : "画布保存在当前浏览器，导出备份不包含媒体文件";
  syncRecovery();
}

function isBoardWriter() {
  return !paused && !archive.protected && !reloading && !currentIsTemp();
}

function showWritePause() {
  const [title, message] = pauseMessages[paused];
  modalStart("archiveDialog", title,
    '<p>' + message + '</p><div class="archiveActions">' +
    actionBtn("export-backup", "导出本页", "download") +
    actionBtn("close-dialog", "仅在本页编辑", "pencil") +
    actionBtn("reload-boards", "重新载入", "refresh-cw") + '</div>');
}

function pauseWrites() {
  if (paused || archive.protected) return;
  paused = "stale";
  writer.release?.();
  renderSaveState();
  showWritePause();
}

window.addEventListener("storage", (event) => {
  if (event.storageArea !== safeStorage || (event.key && event.key !== archive.key)) return;
  if (event.key === null || event.newValue !== archive.raw) pauseWrites();
});

function persistBoard() {
  updateHistoryJobs();
  if (reloading || paused) return false;
  const result = archive.save(archivePayload());
  if (result.ok) {
    saveFailed = false;
    saveBlocked = false;
    lastSavedAt = Date.now();
    if (booted && isBoardWriter()) snapshots.schedule();
  } else if (result.reason === "CONFLICT") {
    pauseWrites();
    return false;
  } else if (result.reason === "PROTECTED") {
    saveFailed = false;
    saveBlocked = true;
    blockedWrites += 1;
    loadStatus = archive.status;
  } else {
    saveFailed = true;
    saveBlocked = false;
  }
  renderSaveState(result.error);
  if (!result.ok && !saveBlocked && Date.now() - saveWarnedAt > 15000) {
    saveWarnedAt = Date.now();
    toast("本地保存失败，画布仍在当前页面 · 点顶栏「未保存」重试，或在画板菜单导出备份");
  }
  return result.ok;
}

function retrySave() {
  if (paused && !archive.protected) return showWritePause();
  if (saveBlocked || archive.protected) {
    destroyRecovery();
    ensureRecovery();
    toast("本地存档暂不可写 · 请先在恢复面板导出备份或打开临时画布");
    return;
  }
  if (persistBoard()) {
    queuePressure();
    return toast("已保存到当前浏览器");
  }
  return toast("仍未能保存 · 可在画板菜单导出 JSON 备份");
}

function persistAndCheck() {
  persistBoard();
  queuePressure();
}
store.onChange(persistAndCheck);

function save() {
  store.notify("edit");
}

// ---------- Recovery panel (js/board-recovery-ui.js) ----------

// app 拥有容器；D 只在容器内渲染，并自行注入 scoped <style>（不改 index.html）。
const recoveryHost = document.createElement("section");
recoveryHost.id = "tela-recovery";
recoveryHost.hidden = true;
document.body.append(recoveryHost);

const PROTECTION_TEXT = {
  INVALID_JSON: {
    title: "本地存档无法解析",
    message:
      "上次的画布存档不是合法 JSON。已停止自动保存，原始内容保持原样、没有被覆盖。建议先导出备份，再新建临时画布继续工作。",
  },
  INVALID_STRUCTURE: {
    title: "本地存档结构异常",
    message:
      "存档能解析，但不是画布数据结构。已停止自动保存以免覆盖原始内容。建议先导出备份，再新建临时画布继续工作。",
  },
  READ_FAILED: {
    title: "无法读取本地存储",
    message:
      "浏览器拒绝访问本地存储（可能被策略禁用或处于隐私模式）。当前改动只存在内存里，刷新会丢失。",
  },
};

function recoveryState() {
  const copy = PROTECTION_TEXT[loadStatus] || {
    title: "存档状态异常",
    message: "本地存档当前不可写，请先导出备份。",
  };
  const raw = archive.exportRaw();
  return {
    status: loadStatus,
    protected: Boolean(archive.protected),
    saveState: currentIsTemp() ? "temp" : saveBlocked ? "blocked" : saveFailed ? "quota" : "saved",
    title: copy.title,
    message: copy.message,
    detail: loadResult?.error || (loadResult?.issues || []).join(" / "),
    rawBytes: raw ? raw.length : 0,
    attempts: blockedWrites,
    tempBoards: store.db.boards.filter((b) => b.temp).length,
    canRetryRead: true,
    canExportRaw: Boolean(raw),
    canStartTempCanvas: true,
  };
}

let recoveryKey = "";

function ensureRecovery() {
  if (recoveryUI) return recoveryUI;
  recoveryUI = mountRecoveryUI({
    container: recoveryHost,
    state: recoveryState(),
    callbacks: {
      onRetryRead: reloadArchive,
      onExportRaw: exportRawArchive,
      onStartTempCanvas: openTempCanvas,
    },
  });
  recoveryKey = "";
  return recoveryUI;
}

// 只在状态指纹变化时 update()，避免轮询写入把面板反复重渲染。
function syncRecovery(force = false) {
  if (!recoveryUI) {
    if (archive.protected) ensureRecovery();
    return;
  }
  const next = recoveryState();
  const key = [
    next.status,
    next.protected,
    next.saveState,
    next.rawBytes,
    next.attempts,
    next.tempBoards,
  ].join("|");
  if (!force && key === recoveryKey) return;
  recoveryKey = key;
  recoveryUI.update(next);
}

function destroyRecovery() {
  if (!recoveryUI) return;
  recoveryUI.destroy();
  recoveryUI = null;
  recoveryKey = "";
}

// 原始串逐字节下载：不 parse、不 re-stringify、不 pretty-print。
function exportRawArchive() {
  const raw = archive.exportRaw();
  if (typeof raw !== "string" || !raw) throw new Error("没有可导出的原始存档");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([raw], { type: "text/plain;charset=utf-8" }));
  a.download = `tela-canvas-raw-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.json`;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}

function openTempCanvas() {
  if (!currentIsTemp()) {
    const board = createBoard("video", uid, names);
    board.temp = true;
    board.title = `${board.title} · 临时`;
    store.db.boards.push(board);
    changeBoard(store.db.boards.length - 1);
    fit();
  }
  renderSaveState();
  return true;
}

function swapBoardDb(db) {
  reloading = true;
  const fresh = new BoardStore(db);
  for (const b of fresh.db.boards) repairLegacyBoard(b);
  mediaImports.clear();
  store.db = fresh.db;
  selected = null;
  marked.clear();
  drag = temp = null;
  panel.hidden = true;
  draw();
  if (!db?.boards?.length) fit();
  reloading = false;
  lines();
}

async function reloadArchive() {
  loadResult = archive.load();
  loadStatus = archive.status;
  if (archive.protected) {
    syncRecovery(true);
    throw new Error("本地存档仍然无法读取");
  }
  swapBoardDb(archive.db);
  saveFailed = false;
  saveBlocked = false;
  lastSavedAt = 0;
  blockedWrites = 0;
  renderSaveState();
  destroyRecovery();
  toast(
    loadStatus === LOAD_STATUS.EMPTY ? "本地没有存档 · 已从空白画布继续" : "已重新载入本地存档",
  );
}

function snapshot() {
  store.snapshot();
}

function restoreEdit(direction) {
  if (!store[direction](director.isBusy)) {
    return toast(direction === "undo" ? "暂无可撤销操作，或任务正在运行" : "暂无可重做操作，或任务正在运行");
  }
  selected = null;
  marked.clear();
  if (panel.classList.contains("editor")) panel.hidden = true;
  draw();
}

function undo() {
  restoreEdit("undo");
}

function redo() {
  restoreEdit("redo");
}

// ---------- Card Sizing & Width Measurement ----------

const widthProbe = document.createElement("canvas").getContext("2d");

function sizeCard(cardEl, n) {
  if (!cardEl) return;
  if (n.width) {
    // Capture the title and action width before the first drag shrinks the card.
    if (!cardEl.style.minWidth) {
      const minimum = measureMinimum(cardEl);
      if (minimum) cardEl.style.minWidth = minimum;
    }
    cardEl.style.width = n.width + "px";
  }
  if (n.height) cardEl.style.minHeight = n.height + "px";
}

function measureMinimum(cardEl) {
  if (!cardEl || !widthProbe) return;
  const style = getComputedStyle(cardEl);
  const title = cardEl.querySelector(".title");
  if (!title) return;
  const head = getComputedStyle(title);
  widthProbe.font = head.font || `${head.fontSize} ${head.fontFamily}`;
  let min = parseFloat(head.paddingLeft) + parseFloat(head.paddingRight);
  for (const child of title.childNodes) {
    if (child.nodeType === 3) {
      min += widthProbe.measureText(child.textContent).width;
    } else if (!child.matches(".sp")) {
      min += child.offsetWidth || child.getBoundingClientRect().width / store.current.z;
    }
  }
  min += parseFloat(head.columnGap) * Math.max(0, title.childNodes.length - 1) + 8;
  for (const item of cardEl.querySelectorAll(
    ":scope > select, .workBtns button, .writeButtons button, .prepHeading button, .shotRow button, .workBtns label, .prepTabs button, :scope > .run, .nodeActions .run",
  )) {
    if (!item.offsetHeight) continue;
    const css = getComputedStyle(item);
    widthProbe.font = css.font || `${css.fontSize} ${css.fontFamily}`;
    const text = item.selectedOptions?.[0]?.textContent || item.textContent;
    const width =
      widthProbe.measureText(text.trim()).width +
      parseFloat(css.paddingLeft) +
      parseFloat(css.paddingRight) +
      (item.matches("select") || item.querySelector("svg,input") ? 36 : 6);
    min = Math.max(min, width);
  }
  const px = Math.ceil(min + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 4) + "px";
  return px;
}

// Keep layout reads together. A write between reads forces another layout.
function applyMinimums(elements) {
  const values = elements.map(card => {
    const px = measureMinimum(card);
    // A redundant min-width invalidates the layout just read for wire endpoints.
    if (px && !card.style.width && !card.style.minWidth && card.offsetWidth >= parseFloat(px)) return;
    return px;
  });
  elements.forEach((card, i) => {
    const px = values[i];
    if (px && card.style.minWidth !== px) card.style.minWidth = px;
  });
}

// ---------- Pressure Preflight (via Engine Adapters) ----------

let pressureTimer = null;
let pressureCache = new WeakMap();
let pressureSource = "";

function queuePressure(force = false) {
  clearTimeout(pressureTimer);
  if (force) pressureCache = new WeakMap();
  pressureTimer = setTimeout(() => {
    if (zoomTimer || drag) return queuePressure();
    if (!document.hidden) checkAllPressure(pressureCache);
  }, 480);
}

function allowPressure(n, report) {
  if (report.level !== "warn") return true;
  return confirm(
    `${names[n.k]} · 参数风险提示\n${[report.summary, ...report.messages].join("\n")}\n\n继续使用当前参数？取消后可在节点上应用建议。`,
  );
}

function showPressure(n, report) {
  const box = el(n)?.querySelector(".pressure");
  if (!box) return;
  if (report.offline) {
    // The workspace banner already explains how to reconnect.
    box.replaceChildren();
    box.removeAttribute("data-level");
    return;
  }
  const adapter = getAdapter(n.k);
  const key = JSON.stringify(adapter.buildInput(n, get));
  const title =
    report.level === "error"
      ? "预检未通过"
      : report.level === "warn"
        ? "参数风险"
        : report.local
          ? "默认档位内"
          : report.budget || "参数预检";
  box.dataset.level = report.level;
  box.innerHTML =
    `<details ${report.level === "ok" ? "" : "open"}><summary>${report.local ? "本地估算" : "Studio"} · ${title}</summary><div>${esc(report.summary)}</div>${report.messages.map((m) => `<p>${esc(m)}</p>`).join("")}</details>` +
    (report.fixes || [])
      .map(
        (f, idx) =>
          `<button data-fix-idx="${idx}" title="${esc(JSON.stringify(f.patch))}">一键设置 · ${esc(f.label)}</button>`,
      )
      .join("") +
    (report.needsModels
      ? '<button data-action="open-models-tab">查看模型检测</button>'
      : "");
  box.querySelectorAll("button[data-fix-idx]").forEach((btn) => {
    const idx = Number(btn.dataset.fixIdx);
    btn.addEventListener("click", () => {
      if (n.busy || n.job || n.submissionId || director.isBusy) return toast("请等待当前任务结束");
      if (key !== JSON.stringify(adapter.buildInput(n, get))) {
        return toast("参数已变化，正在重新检测");
      }
      snapshot();
      Object.assign(n.p, report.fixes[idx].patch);
      store.notify("pressure-fix");
      draw();
      if (!panel.hidden && panel.dataset.node === n.id) details(n.id);
      toast("已应用建议，正在复检 · 可撤销");
    });
  });
}

async function checkAllPressure(cache) {
  for (const n of store.current.nodes.filter(isGen)) {
    if (document.hidden || cache !== pressureCache) return;
    if (get(n.id) !== n || !el(n) || n.job || n.submissionId || n.busy) continue;
    const adapter = getAdapter(n.k);
    const payload = adapter.buildInput(n, get);
    const key = JSON.stringify(payload);
    const old = pressureCache.get(n);
    if (old?.key === key && !old.failed) {
      if (old.result && !el(n).querySelector(".pressure")?.hasChildNodes()) {
        showPressure(n, old.result);
      }
      continue;
    }
    const record = { key };
    pressureCache.set(n, record);
    const box = el(n)?.querySelector(".pressure");
    if (box) box.textContent = "检测参数中…";
    try {
      const result = await adapter.preview(n, payload, { api, statusStore });
      if (result.failed) record.failed = true;
      record.result = result;
    } catch (e) {
      record.failed = true;
      record.result = {
        offline: e.offline,
        level: e.offline ? "unknown" : "error",
        summary: "暂无法预检 · " + e.message,
        messages: [],
        fixes: [],
      };
    }
    if (
      pressureCache.get(n) === record &&
      get(n.id) === n &&
      key === JSON.stringify(adapter.buildInput(n, get))
    ) {
      showPressure(n, record.result);
    }
  }
  renderCanvasHints();
}

// ---------- Pixel Formatting Helpers (reading video dims from DOM at the edge) ----------

function getMediaDimsForSeed(n) {
  if (n.k !== "seedvr") return null;
  const source = get(n.links?.[0]);
  const videoEl = source && el(source)?.querySelector("video");
  if (videoEl?.videoWidth && videoEl?.videoHeight) {
    return { width: videoEl.videoWidth, height: videoEl.videoHeight };
  }
  return null;
}

function pixelsText(n, k, v) {
  return formatPixels(n, k, v, {
    getNode: get,
    studio: statusStore.studio,
    mediaDims: getMediaDimsForSeed(n),
  });
}

function pixelOption(n, k, x) {
  const [value, extra] = String(pixelsText(n, k, x)).split("（");
  return esc(value) + (extra ? `<span>（${esc(extra)}</span>` : "");
}

function pixelNote(n, k) {
  return ["mp", "megapixels", "target_mp", "resolution"].includes(k)
    ? `<small class="pixelNote" data-mp="${k}" data-id="${n.id}">${esc(pixelsText(n, k, n.p[k]))}</small>`
    : "";
}

function syncPixels(n) {
  const card = el(n);
  const out = card?.querySelector(".nativeSize");
  if (out) {
    const text = computeNativeSize(n, statusStore.studio);
    if (out.textContent !== text) out.textContent = text;
  }
  if (!isGen(n)) return;
  for (const summary of card?.querySelectorAll(".quickSummary") || []) {
    const control = summary.previousElementSibling;
    if (!(control instanceof HTMLSelectElement || control instanceof HTMLInputElement)) continue;
    const key = control.dataset.fieldKey;
    const text = quickValue(key, pixelsText(n, key, control.value));
    if (summary.textContent !== text) summary.textContent = text;
  }
  const roots = panel.dataset.node === n.id ? [card, panel] : [card];
  for (const root of roots) {
    if (!root) continue;
    for (const note of root.querySelectorAll("[data-mp]")) {
      if (!(note instanceof HTMLElement) || note.dataset.id !== n.id) continue;
      const k = note.dataset.mp;
      const text = pixelsText(n, k, n.p[k]);
      if (note.textContent !== text) note.textContent = text;
    }
    for (const s of root.querySelectorAll("select[data-field-key]")) {
      if (!(s instanceof HTMLSelectElement)) continue;
      const k = s.dataset.fieldKey;
      if (k !== "mp" && k !== "megapixels") continue;
      for (const option of s.options) {
        if (option.textContent !== String(pixelsText(n, k, option.value))) {
          option.innerHTML = pixelOption(n, k, option.value);
          // Chrome clones the selected option when selection changes, not when its label changes.
          const display = option.selected && s.querySelector("selectedcontent");
          if (display && display.textContent !== option.textContent) {
            display.replaceChildren(...Array.from(option.childNodes, child => child.cloneNode(true)));
          }
        }
      }
    }
  }
}

document.addEventListener(
  "loadedmetadata",
  (event) => {
    const cardEl = event.target.closest?.("#cards article");
    if (cardEl) {
      store.current.nodes
        .filter((n) => n.k === "seedvr" && n.links.includes(cardEl.id))
        .forEach(syncPixels);
    }
  },
  true,
);

// ---------- Toolbar Docking ----------

function togglePositions(open) {
  positions.hidden = !open;
  $("#dock").setAttribute("aria-expanded", String(open));
}

function dockToolbar(side) {
  toolbar.dataset.side = side;
  for (const item of positions.querySelectorAll("button")) {
    item.setAttribute("aria-pressed", String(item.dataset.side === side));
  }
  togglePositions(false);
}

dockToolbar(readPref("telaDock") || "bottom");
$("#dock").addEventListener("click", () => togglePositions(positions.hidden));
positions.addEventListener("click", (event) => {
  const side = event.target.closest("button")?.dataset.side;
  if (!side) return;
  writePref("telaDock", side);
  dockToolbar(side);
  $("#dock").focus({ preventScroll: true });
});
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#dock, #positions")) togglePositions(false);
  if (!e.target.closest("#choices")) dismissChoices();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !positions.hidden) {
    e.stopPropagation();
    togglePositions(false);
    $("#dock").focus({ preventScroll: true });
  }
});

// ---------- Side Panel & Modal Helpers ----------

function show(title, html, isBoards = false) {
  historyRequest?.abort();
  delete panel.dataset.node;
  panel.classList.remove("matrix", "historyView", "dockHistory", "library", "editor", "expanded");
  panel.classList.toggle("boards", isBoards);
  panel.hidden = false;
  panel.innerHTML = `<div class="title">${esc(title)}<div class="sp"></div><button aria-label="关闭侧栏" data-action="close-panel">${icon("x")}</button></div>${html}`;
  panel.scrollTop = 0;
  icons();
}

function modalStart(id, title, html) {
  const d = $("#" + id);
  d.innerHTML = `<div class="title"${id === "archiveDialog" ? ' id="archiveTitle"' : ""}>${esc(title)}<div class="sp"></div><button aria-label="关闭" data-action="close-dialog">${icon("x")}</button></div>${html}`;
  icons();
  if (!d.open) d.showModal();
  return d;
}

// ---------- Boards & Nodes Operations ----------

const nodePicker = $("#nodePicker");
const addButton = toolbar.querySelector('[data-action="menu"]');

function positionPicker() {
  const dock = toolbar.getBoundingClientRect();
  const anchor = addButton.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(nodePicker).paddingLeft);
  const vertical = dock.height > dock.width;
  nodePicker.style.maxWidth = vertical
    ? Math.max(dock.left, innerWidth - dock.right) - gap * 2 + "px" : "";
  const left = vertical
    ? (dock.left < innerWidth / 2 ? dock.right + gap : dock.left - nodePicker.offsetWidth - gap)
    : anchor.left;
  const top = vertical ? anchor.top
    : (dock.top < innerHeight / 2 ? dock.bottom + gap : dock.top - nodePicker.offsetHeight - gap);
  nodePicker.style.left = Math.max(gap, Math.min(left, innerWidth - nodePicker.offsetWidth - gap)) + "px";
  nodePicker.style.top = Math.max(gap, Math.min(top, innerHeight - nodePicker.offsetHeight - gap)) + "px";
}

nodePicker.addEventListener("beforetoggle", event => {
  if (event.newState !== "open") return;
  dismissChoices();
  togglePositions(false);
  nodePicker.innerHTML = Object.keys(names)
    .map(k => actionBtn("insert-node", names[k], glyph[k] || "box", { arg: k })).join("");
  icons();
  nodePicker.firstElementChild.autofocus = true;
  requestAnimationFrame(() => {
    if (nodePicker.matches(":popover-open")) positionPicker();
  });
});
nodePicker.addEventListener("focusout", e => {
  if (e.relatedTarget && !nodePicker.contains(e.relatedTarget)) nodePicker.hidePopover();
});
nodePicker.addEventListener("keydown", e => {
  e.stopPropagation();
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[e.key];
  if (!step) return;
  e.preventDefault();
  const buttons = Array.from(nodePicker.children);
  buttons.at((buttons.indexOf(e.target) + step) % buttons.length)?.focus();
});

function toggleBoardsMenu() {
  closeLib(false);
  if (!panel.hidden && panel.classList.contains("boards")) {
    panel.hidden = true;
    return;
  }
  const recent = store.recentBoards();
  const remaining = store.db.boards.map((_, i) => i).filter(i => !recent.includes(i));
  const entry = i => actionBtn("change-board", store.db.boards[i].title || "未命名画布",
    i === store.db.index ? "check" : "layers", { arg: i });
  show(
    "项目画布",
    '<div class="projectStart">' +
      actionBtn("create-board", "新建空白项目", "plus", { arg: "blank" }) +
      actionBtn("create-board", "视频", "film", { arg: "video" }) +
      actionBtn("create-board", "二阶段", "workflow", { arg: "mie" }) +
      actionBtn("create-board", "图片", "image", { arg: "image" }) +
      '</div><h3>当前项目</h3>' +
      entry(store.db.index) +
      '<div class="projectTools">' +
      actionBtn("rename-board", "重命名当前画布", "pencil") +
      actionBtn("duplicate-board", "复制当前画布", "copy") +
      '</div>' +
      (recent.length > 1 ? "<h3>最近打开</h3>" + recent.slice(1).map(entry).join("") : "") +
      (remaining.length ? "<h3>其他画布</h3>" + remaining.map(entry).join("") : "") +
      "<h3>工作流模板</h3>" +
      actionBtn("native-board", "Turbo 3+1 · 1080p 级", "zap", { arg: "turbo" }) +
      actionBtn("native-board", "Pika 4+2 · 多参考图", "images", { arg: "pika" }) +
      actionBtn("ref-board", "Ref 25 步 → SeedVR2", "workflow") +
      "<h3>备份与迁移</h3>" +
      actionBtn("snapshots", "本机备份与恢复", "history") +
      actionBtn("export-backup", "导出画布 JSON（不含媒体）", "download") +
      actionBtn("import-backup", "导入画布 JSON", "upload"),
    true,
  );
  panel.querySelector('[data-action="change-board"]').setAttribute("aria-current", "true");
  panel.querySelector(".projectStart button").focus({ preventScroll: true });
}

function renameBoard() {
  const t = prompt("画布名称", store.current.title);
  if (t && t !== store.current.title) {
    snapshot();
    store.current.title = t;
    store.notify("rename");
    draw();
    panel.hidden = true;
  }
}

function createNewBoard(k) {
  const board = createBoard(k, uid, names);
  const titles = new Set(store.db.boards.map(b => b.title));
  const base = board.title;
  for (let i = 2; titles.has(board.title); i++) board.title = base + " " + i;
  store.db.boards.push(board);
  changeBoard(store.db.boards.length - 1);
  fit();
}

function duplicateCurrentBoard() {
  store.db.boards.push(duplicateBoard(store.current));
  changeBoard(store.db.boards.length - 1);
}

function exportBackup() {
  panel.hidden = true;
  try {
    const data = createBackup(store.db);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    a.download = `Tela画布-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("已导出画布 JSON · 仅结构与素材引用，不含媒体文件");
  } catch (e) {
    toast("导出失败 · " + (e.message || "浏览器未允许下载"));
  }
}

async function importBackup(file) {
  if (!file) return;
  let text = "";
  try {
    text = await file.text();
  } catch {
    return toast("导入失败 · 无法读取文件");
  }
  try {
    appendBackup(text);
  } catch (error) {
    toast("导入失败 · " + error.message);
  }
}

function appendBackup(text) {
  const parsed = parseBackup(text);
  if (!parsed.ok) throw new Error(parsed.error);
  const boards = parsed.boards.map((board) => {
    const copy = structuredClone(board);
    copy.title = (copy.title || "画布") + " · 导入";
    delete copy.temp;
    for (const n of copy.nodes) {
      delete n.busy;
      if (n.job || n.submissionId) n.gate = true;
    }
    repairLegacyBoard(copy);
    return copy;
  });
  const start = store.db.boards.length;
  store.db.boards.push(...boards);
  changeBoard(start + parsed.index);
  if (!isBoardWriter() || saveFailed) {
    return toast("已在本页打开备份，尚未保存。关闭前请导出画布。");
  }
  const running = boards.reduce(
    (sum, board) => sum + board.nodes.filter((n) => n.job || n.submissionId).length,
    0,
  );
  toast(
    running
      ? `已导入 ${boards.length} 个画布 · 继续追踪 ${running} 个任务`
      : `已导入 ${boards.length} 个画布`,
  );
}

function changeBoard(i) {
  director.stopActive("切换画布，已暂停托管");
  marked.clear();
  selected = null;
  store.selectBoard(i);
  renderImportIssues();
  panel.hidden = true;
  draw();
  if (needsInitialFit.delete(store.current)) fit();
}

function openNativeBoard(mode) {
  const b = createNativeBoard(mode, statusStore.studio, uid);
  store.db.boards.push(b);
  changeBoard(store.db.boards.length - 1);
  fit();
  toast(
    mode === "turbo"
      ? "接入首帧，可再接尾帧。默认 141 帧，改为 5 秒可生成 124 帧。"
      : "接入角色参考图，按 picture1、picture2 排序。",
  );
}

function openRefBoard() {
  store.db.boards.push(createRefBoard(uid));
  changeBoard(store.db.boards.length - 1);
  fit();
}

function placeNearControl(n, pointer, source) {
  const board = store.current;
  const gap = parseFloat(getComputedStyle(document.body).getPropertyValue("--space-5"));
  const dock = toolbar.getBoundingClientRect();
  const horizontal = dock.width > dock.height;
  const area = {
    ...canvasLane(),
    top: (horizontal && dock.top < innerHeight / 2 ? dock : $("header").getBoundingClientRect()).bottom + gap,
    bottom: (horizontal && dock.top > innerHeight / 2 ? dock.top : $("footer").getBoundingClientRect().top) - gap,
  };
  const card = el(n);
  const rect = card.getBoundingClientRect();
  const occupied = board.nodes.filter(item => item !== n).map(item => el(item).getBoundingClientRect());
  // Keep a side dock within reach when repeatedly adding from its two-column picker.
  if (!horizontal && pointer.docked) pointer.x = toolbar.dataset.side === "right" ? area.right : area.left;
  const origin = source && el(source).getBoundingClientRect();
  const point = insertionPoint(area, rect, pointer, occupied, gap,
    origin && { top: origin.top, right: origin.right + gap * 3 });
  n.x += (point.x - rect.left) / board.z;
  n.y += (point.y - rect.top) / board.z;
  card.style.left = n.x + "px";
  card.style.top = n.y + "px";
  board.x += point.panX;
  board.y += point.panY;
  transform();
  lines();
  persistAndCheck();
}

function addNode(k, pointer) {
  if (k === "file") return pick();
  const B = store.current;
  snapshot();
  const a = get(selected);
  const n = createNode(
    k,
    a ? a.x + 470 : 100 - B.x / B.z,
    a ? a.y : 115 - B.y / B.z,
    a && (isGen({ k }) || k === "cut" || k === "story") && isAllowedConnection(a, k) ? [a.id] : [],
    uid,
  );
  while (B.nodes.some((m) => Math.abs(m.x - n.x) < 340 && Math.abs(m.y - n.y) < 215)) {
    n.y += 260;
  }
  B.nodes.push(n);
  selected = n.id;
  store.notify("add");
  draw();
  if (pointer && innerWidth > 760) placeNearControl(n, pointer, n.links.length ? a : null);
  else fit();
}

function removeNode(id) {
  const target = get(id);
  if (!target) return;
  if (target.batch) return toast("请先结束托管");
  if (target.submissionId) return toast("请先核对任务提交结果");
  if (target.job || target.busy) return toast("请先取消任务");
  snapshot();
  store.current.nodes = store.current.nodes.filter((n) => n.id !== id);
  store.current.nodes.forEach((n) => {
    n.links = n.links.filter((x) => x !== id);
  });
  if (panel.dataset.node === id && panel.classList.contains("editor")) panel.hidden = true;
  store.notify("remove");
  draw();
}

function duplicateNode(id) {
  dismissChoices();
  const orig = get(id);
  if (!orig) return;
  snapshot();
  const n = structuredClone(orig);
  n.id = uid();
  delete n.targets;
  delete n.shots;
  delete n.video;
  if (n.shot) n.links = n.links.filter((x) => x !== n.owner);
  delete n.shot;
  delete n.job;
  delete n.queued;
  delete n.submissionId;
  delete n.busy;
  delete n.managed;
  delete n.owner;
  delete n.batch;
  n.x += 38;
  n.y += 56;
  store.current.nodes.push(n);
  selected = n.id;
  store.notify("duplicate-node");
  draw();
}

function switchKind(id, k) {
  const updating =
    !panel.hidden && panel.classList.contains("editor") && panel.dataset.node === id;
  const n = get(id);
  if (n && n.k !== k && !n.job && !n.submissionId && !n.busy && !director.isBusy) {
    snapshot();
    switchTakeStack(n, k, store.current.nodes);
    Object.assign(n, createNode(k, n.x, n.y, n.links, uid), {
      id,
      msg: null,
      last: null,
      auto: false,
      review: false,
    });
    store.notify("switch-kind");
  }
  draw();
  if (updating) {
    details(id);
    const workflow = panel.querySelector(".workflow select");
    if (workflow instanceof HTMLSelectElement) workflow.focus({ preventScroll: true });
  }
}

function setVal(id, k, v) {
  const n = get(id);
  if (!n) return;
  const d = statusStore.schema[n.k]?.[k];
  const type = d?.type || d?.anyOf?.[0]?.type || typeof n.p[k];
  if (v === "" && type !== "string") delete n.p[k];
  else if (["integer", "number"].includes(type)) {
    n.p[k] = Number(v);
  } else if (["array", "object", "boolean"].includes(type)) {
    try {
      n.p[k] = JSON.parse(v);
    } catch {
      toast("JSON 格式无效，未修改");
      return;
    }
  } else {
    n.p[k] = v;
  }
  if (!panel.hidden && $("#fields") && panel.dataset.node === id) {
    const f = [...document.querySelectorAll("#fields [data-key]")].find((x) => x.dataset.key === k);
    if (f) f.value = v;
  }
  for (const control of el(n)?.querySelectorAll(".row [data-field-key]") || []) {
    if (!(control instanceof HTMLSelectElement || control instanceof HTMLInputElement)) continue;
    if (control.dataset.fieldKey !== k) continue;
    if (control instanceof HTMLSelectElement && ![...control.options].some(o => o.value === String(v))) {
      control.add(new Option(v, v));
    }
    if (control.value !== String(v)) control.value = v;
  }
  if (n.k === "video" && k === "aspect" && n.p.mp === "custom") {
    const customSize = computeCustomVideoSize(v);
    if (customSize) {
      n.p.size = customSize;
      const sizeEl = $('#fields [data-key="size"]');
      if (sizeEl && panel.dataset.node === id) sizeEl.value = n.p.size;
    }
  }
  if (n.k === "video" && k === "mp" && v === "custom" && !n.p.size) {
    n.p.size = "960x544";
  }
  store.notify("set-val");
  syncPixels(n);
  store.current.nodes
    .filter((m) => ["hd", "seedvr"].includes(m.k) && m.links.includes(n.id))
    .forEach(syncPixels);
  // The card observer updates wires if a label actually changes its dimensions.
}

// ---------- Card Rendering ----------

function mediaHtml(u) {
  if (!u) return "";
  const tag = /\.(mp4|webm|mov|mkv|avi)/i.test(u)
    ? "video"
    : /\.(mp3|wav|flac|ogg|m4a)/i.test(u)
      ? "audio"
      : "img";
  return `<${tag} class="media" controls src="${esc(u)}"></${tag}>`;
}

function fileMediaHtml(n) {
  if (!n.path && !n.url) {
    return `<button class="drop" data-action="pick" data-node="${n.id}">${icon("upload")}点击或拖入素材<small>图片 · 视频 · 音频</small></button>`;
  }
  const name = String(n.path || n.url).split(/[\\/]/).pop();
  return `${mediaHtml(n.url)}
    <div class="fileUnavailable" ${n.url ? "hidden" : ""}>
      ${icon("file-question")}<strong>素材预览不可用</strong>
      <small>检查服务连接或文件位置，<br>也可拖入素材库文件重新关联。</small>
      ${n.url ? actionBtn("reload-file", "刷新预览", "refresh-cw", { node: n.id }) : ""}
    </div>
    <div class="fileFoot"><span title="${esc(n.path)}">${esc(name)}</span><button data-action="pick" data-node="${n.id}">${n.url ? "替换" : "重新关联"}</button></div>`;
}

// A decode error can mean a temporary outage. Preserve the saved reference.
function showFileError(media, failed) {
  const card = media.closest(".fileNode");
  if (!card) return;
  media.hidden = failed;
  card.querySelector(".fileUnavailable").hidden = !failed;
  card.querySelector(".fileFoot button").textContent = failed ? "重新关联" : "替换";
}

$("#cards").addEventListener("error", e => {
  const media = e.target;
  if (media.hidden) return;
  if (media.matches(".fileNode > .media")) showFileError(media, true);
  else if (media.matches(".pictures img, .prepThumb img, .prepThumb video")) {
    media.hidden = true;
    const opener = media.closest(".prepThumb");
    if (opener) opener.append("无法预览");
    else media.insertAdjacentHTML("afterend", `<button class="missingThumb" data-action="jump" data-node="${esc(media.dataset.ref)}">无法预览<br>定位素材</button>`);
  }
}, true);

function reloadFile(id) {
  const node = get(id);
  if (node?.k !== "file" || !node.url) return;
  const media = el(node)?.querySelector(".media");
  if (!(media instanceof HTMLImageElement || media instanceof HTMLMediaElement)) return;
  showFileError(media, false);
  media.src = node.url;
  for (const thumb of document.querySelectorAll("#cards .pictures img[hidden], #cards .prepThumb :is(img,video)[hidden]")) {
    if (!(thumb instanceof HTMLImageElement || thumb instanceof HTMLVideoElement)) continue;
    const opener = thumb.closest(".prepThumb");
    if ((thumb.dataset.ref || opener?.getAttribute("data-node")) !== id) continue;
    if (opener) opener.replaceChildren(thumb);
    else thumb.parentElement.querySelector(".missingThumb")?.remove();
    thumb.hidden = false;
    thumb.src = node.url;
  }
}

const IMAGE_RESOLUTIONS = ["4mp", "8mp", "16mp"];

function fieldHtml(n, k, label, values) {
  const v = n.p[k] ?? statusStore.schema[n.k]?.[k]?.default ?? "";
  const fieldId = esc(`quick-${k}-${n.id}`);
  const attrs = `id="${fieldId}" data-change="set-val" data-node="${esc(n.id)}" data-field-key="${esc(k)}"`;
  const preview = n.url && (n.k === "image" || n.k === "video");
  const summary = preview
    ? `<span aria-hidden="true" class="quickSummary">${esc(quickValue(k, pixelsText(n, k, v)))}</span>`
    : "";
  const options = values && v !== "" && !values.some(x => String(x) === String(v)) ? [v, ...values] : values;
  return `<div><label for="${fieldId}">${esc(label)}</label>${
    values
      ? `<select ${attrs}>${["mp", "megapixels"].includes(k) ? "<button><selectedcontent></selectedcontent></button>" : ""}${v === "" ? '<option disabled selected value="">默认</option>' : ""}${options
          .map((x) => `<option value="${esc(x)}" ${x == v ? "selected" : ""}>${pixelOption(n, k, x)}</option>`)
          .join("")}</select>`
      : `<input type="number" step="any" value="${esc(v)}" ${attrs}>`
  }${summary}</div>`;
}

function fileNumberHtml(n, index) {
  const consumers = index.consumers.get(n) || [];
  if (consumers.length !== 1) return consumers.length ? "<small>编号见各生成节点</small>" : "";
  const target = consumers[0];
  const pics = index.inputs.get(target);
  if (pics.length < 2) return "";
  const idx = pics.indexOf(n);
  return `<select class="fileNumber" title="调整图像编号" data-change="order-pic" data-node="${target.id}" data-from="${idx}">${optionsHtml(Object.fromEntries(pics.map((_, j) => [j, "picture" + (j + 1)])), idx)}</select>`;
}

function pictureStripHtml(n, pics) {
  if (!pics?.length) return "";
  if (pics.length === 1) {
    const ref = pics[0];
    return `<div class="pictures oneRef"><div><img data-ref="${esc(ref.id)}" src="${esc(ref.url)}" alt=""><button data-action="jump" data-node="${esc(ref.id)}" aria-label="定位参考素材 picture1" title="定位参考素材 · ${esc(ref.path)}">picture1</button></div></div>`;
  }
  return (
    '<div class="pictures">' +
    pics
      .map(
        (a, i) =>
          `<div title="${esc(a.path)}"><img data-ref="${esc(a.id)}" src="${esc(a.url)}"><select title="调整引用顺序" data-change="order-pic" data-node="${n.id}" data-from="${i}">${optionsHtml(Object.fromEntries(pics.map((_, j) => [j, "picture" + (j + 1)])), i)}</select></div>`,
      )
      .join("") +
    "</div>"
  );
}

function chainHtml(n) {
  if (!isGen(n)) return "";
  if (["seedvr", "hd", "upscale"].includes(n.k)) {
    return `<label>上游完成后</label><select data-change="node-auto" data-node="${n.id}">${optionsHtml({ review: "等待审核 · 手动启动", auto: "自动启动此节点" }, n.auto ? "auto" : "review")}</select>`;
  }
  return n.k === "video"
    ? `<small class="nativeSize">${esc(computeNativeSize(n, statusStore.studio))}</small>`
    : "";
}

function sixPartTarget(id) {
  for (const target of promptTargets(id)) {
    const pics = imagesForNode(store.current, target);
    if (promptModeForTarget(target, pics.length) === "video_multiref") return { target, pics };
  }
  return null;
}

function writerButtonsHtml(n) {
  const sixPart = sixPartTarget(n.id);
  const sixPartButton = sixPart
    ? actionBtn("six-part", "六段结构", "list-tree", { node: n.id })
    : `<button data-action="six-part" data-node="${esc(n.id)}" title="六段结构仅用于视频多参考目标" aria-label="六段结构仅用于视频多参考目标" disabled>${icon("list-tree")}六段结构</button>`;
  return `<div class="writeButtons">${actionBtn("prompt-template", "模板", "layout-template", { node: n.id })}${actionBtn("write-prompt", "AI 扩写", "sparkles", { node: n.id })}${sixPartButton}</div>`;
}

function referencePanelHtml(n) {
  const refs = referenceList(n, get);
  const id = n.id;
  return `<section class="prepSources"><div class="prepHeading"><strong>参考素材 · ${refs.length}</strong><div class="sp"></div>${actionBtn("pick", "添加", "plus", { node: id })}</div>
    <div class="prepRefs">${
      refs
        .map((ref, i) => {
          const carry = normalizeCarry(n.carry?.[ref.id]);
          return `<div class="prepRef">
          <button class="prepThumb" title="定位原节点" data-action="jump" data-node="${ref.id}">${ref.url ? (ref.kind === "视频" ? `<video src="${esc(ref.url)}" muted preload="metadata"></video>` : ref.kind === "图片" ? `<img src="${esc(ref.url)}">` : icon("music")) : icon("type")}</button>
          <div><div class="prepHeading"><b>${String(i + 1).padStart(2, "0")}　${ref.kind}</b><div class="sp"></div>${
            ref.kind === "图片"
              ? `<label title="拆分时按角色/场景/道具把本图连入匹配的镜头"><input type="checkbox" ${carry ? "checked" : ""} data-change="carry-ref" data-node="${id}" data-ref="${ref.id}">随镜头</label><span class="carryMeta"><select title="参考类型" data-change="carry-ref" data-prop="role" data-node="${id}" data-ref="${ref.id}">${optionsHtml({ 角色: "角色", 场景: "场景", 道具: "道具", 通用: "通用" }, carry?.role || "通用")}</select><select title="视角（可选）" data-change="carry-ref" data-prop="view" data-node="${id}" data-ref="${ref.id}">${optionsHtml({ "": "空", 正: "正", 四分之三: "四分之三", 侧: "侧", 背: "背", 特写: "特写" }, carry?.view ?? "")}</select></span>`
              : ""
          }<button title="断开参考" data-action="unref-story" data-node="${id}" data-ref="${ref.id}">${icon("x")}</button></div>
          <input maxlength="500" value="${esc(ref.note)}" placeholder="${ref.kind === "音频" ? "仅备注，如轻快钢琴" : "用途，如林默 · 正面"}" data-input="ref-note" data-node="${id}" data-ref="${ref.id}"></div></div>`;
        })
        .join("") ||
      `<button class="refEmpty" data-action="pick" data-node="${id}">${icon("image-plus")}拖入素材或点击添加<small>也可以从节点圆点连入</small></button>`
    }</div>
    <small>图片看全图，视频取 3 帧，音频只读备注。勾选「随镜头」并标角色/视角后，拆镜时按本镜匹配，每镜最多 3 张（角色 &gt; 场景 &gt; 道具 &gt; 通用）。</small>
    </section>`;
}

function longPlanHtml(n, id) {
  const plan = planLongVideo({
    targetSeconds: Number(n.targetMinutes) * 60,
    shotSeconds: n.shotSeconds,
  });
  return `<label class="longPlan">长篇目标 / 分钟<input type="number" min="1" max="240" step="1" value="${esc(n.targetMinutes ?? "")}" placeholder="如 10" data-input="node-prop" data-node="${id}" data-prop="targetMinutes"></label>${plan ? `<small class="longPlanNote">${esc(storyboardBriefing(plan))}</small>` : ""}`;
}

function storyAudit(n) {
  return auditShots({
    shots: parseShots(shotSource(n) || ""),
    cast: parseCast(n.cast),
    scenes: parseScenes(n.scenes),
    sceneId: n.sceneId,
  });
}

function shotNodeFor(n, number) {
  return (n.shots || [])
    .map((id) => get(id))
    .find((s) => s && s.shot === `镜头 ${number}`);
}

function castPanelHtml(n, id) {
  const filled = Boolean(n.cast || n.scenes);
  return `<details class="castPanel" ${filled ? "open" : ""}><summary>角色卡 / 场景卡${filled ? " · 已填" : ""}</summary>
    <label>角色卡<textarea rows="3" placeholder="林默｜28｜黑短发、左侧眉尾旧疤｜深灰长风衣、白衬衫｜主角" data-input="node-prop" data-node="${id}" data-prop="cast"></textarea></label>
    <label>场景卡<textarea rows="2" placeholder="S1 站台·夜｜顶灯冷白、湿地面反光｜铁栅栏、长椅、电子屏｜站台东侧" data-input="node-prop" data-node="${id}" data-prop="scenes"></textarea></label>
    <small>一行一个角色或场景，全角竖线分隔。生成分镜与拆镜时会带上，并逐镜前置出场角色与场景锚点。</small>
  </details>`;
}

// ---------- Voice Table & Subtitle/Mix Panels ----------

const fmtSec = (v) => `${Number(Number(v).toFixed(2))} 秒`;
const gainOf = (raw, fallback) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

// Measured durations live on the story node keyed by lineId; text edits invalidate them.
function voiceLinesFor(n) {
  const stale = Boolean(n.voiceSource) && n.voiceSource !== String(n.voiceLines ?? "");
  const parsed = parseVoiceLines(n.voiceLines ?? "");
  const lines = parsed.lines.map((line) => {
    const item = stale ? null : n.voiceItems?.[line.lineId];
    return {
      ...line,
      sourcePath: line.path,
      path: String(item?.path || ""),
      duration: Number(item?.duration) || 0,
    };
  });
  return { lines, errors: parsed.errors, stale };
}

const voiceTotal = (lines) =>
  lines.reduce((sum, line) => sum + (Number(line.duration) || 0), 0);

function voicePanelHtml(n, id) {
  const { lines, errors, stale } = voiceLinesFor(n);
  const measured = lines.filter((line) => line.duration > 0);
  const head = !measured.length
    ? ""
    : measured.length === lines.length
      ? ` · ${fmtSec(voiceTotal(measured))}`
      : ` · 已测 ${measured.length}/${lines.length} 句 · ${fmtSec(voiceTotal(measured))}`;
  const rows = lines
    .map(
      (line) =>
        `<div class="voiceRow"><b>第 ${line.index} 句</b><span>镜头 ${line.shot}${line.speaker ? " · " + esc(line.speaker) : ""}</span><div class="sp"></div><span>${line.duration > 0 ? fmtSec(line.duration) : line.sourcePath ? "未测" : "缺音频"}</span></div>`,
    )
    .join("");
  return `<details class="castPanel voicePanel" ${n.voiceLines ? "open" : ""}><summary>配音表${lines.length ? ` · ${lines.length} 句` : ""}${head}</summary>
    <label>配音表<textarea rows="4" placeholder="镜头 1｜林默｜列车进站了。｜男声·低沉｜0｜D:\\audio\\line1.wav" data-input="node-prop" data-node="${id}" data-prop="voiceLines"></textarea></label>
    <div class="workBtns">${actionBtn("voice-measure", "测时长", "timer", { node: id })}</div>
    <small>每行「镜号｜说话人｜台词｜音色｜语速｜音频路径」。语速写 -5% 或 5；路径留空的行不计时长。仅读取已有音频，不合成、不上传。</small>
    ${stale ? '<small class="voiceWarn">配音表已修改，旧时长不再写镜，请重新「测时长」。</small>' : ""}
    ${errors.length ? `<ul class="voiceErrors">${errors.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${rows ? `<div class="voiceRows">${rows}</div>` : ""}
  </details>`;
}

// /tools/stage copies out-of-root audio into outputs/uploads; already-staged files are returned as-is.
async function stageAudio(paths) {
  try {
    const map = await callTool("stage", { files: [...new Set(paths.filter(Boolean))] });
    const out = {};
    for (const [key, value] of Object.entries(map || {})) {
      if (typeof value === "string" && value) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

async function measureVoice(n) {
  const { lines } = voiceLinesFor(n);
  if (!lines.length) throw Error("配音表为空，请按「镜号｜说话人｜台词」写至少一行");
  const usable = lines.filter((line) => line.sourcePath);
  const missing = lines.filter((line) => !line.sourcePath).map((line) => line.index);
  if (!usable.length) throw Error("没有填写音频路径的行，无法测时长");
  const request = (staged) =>
    prod("tts", {
      engine: "external",
      lines: usable.map((line) => ({
        id: line.lineId,
        path: staged[line.sourcePath] || line.sourcePath,
      })),
    });
  // Never keep old numbers once a new measurement starts.
  delete n.voiceItems;
  n.voiceSource = "";
  let result;
  try {
    result = await request({});
  } catch (e) {
    if (!/不在允许目录|不在已接入的目录|素材不存在/.test(e.message)) throw e;
    const staged = await stageAudio(usable.map((line) => line.sourcePath));
    if (!Object.keys(staged).length) throw e;
    result = await request(staged);
  }
  n.voiceItems = Object.fromEntries(
    (result.items || []).map((item) => [
      String(item.id),
      { path: item.path, url: item.url, duration: Number(item.duration) || 0 },
    ]),
  );
  n.voiceSource = String(n.voiceLines ?? "");
  const total = Number(result.total) || 0;
  const skipped = missing.length ? `；第 ${missing.join("、")} 句未提供音频，已跳过` : "";
  setNodeNote(n, `已测 ${(result.items || []).length} 句 · 合计 ${fmtSec(total)}${skipped}`);
  toast(`配音时长已更新 · ${fmtSec(total)}`);
  draw();
}

function applyStoryVoice(n, pairs) {
  const { lines, stale } = voiceLinesFor(n);
  if (!lines.length) return null;
  if (stale) return { note: "配音表已修改，未写镜；请重新测时长后再拆分。" };
  if (!lines.some((line) => line.duration > 0)) return null;
  const timeline = voiceTimeline(lines);
  const entries = pairs.map(([s, v]) => ({ shot: shotNumberOf(s.shot), target: s, video: v }));
  try {
    const { applied, skipped } = applyVoiceDurations(entries, timeline, {
      min: SHOT_SECONDS.min,
      max: SHOT_SECONDS.max,
    });
    const parts = [];
    if (applied.length) parts.push(`已按配音时长写 ${applied.length} 镜（合计 ${fmtSec(timeline.total)}）`);
    if (skipped.length) parts.push(`${skipped.length} 镜未测时长，保持默认 ${SHOT_SECONDS.default} 秒`);
    return { applied, skipped, note: parts.length ? `${parts.join("；")}。` : "" };
  } catch (e) {
    toast(e.message);
    return { error: e.message, note: `配音未写镜：${e.message}` };
  }
}

function storyForCut(n) {
  for (const id of n.links || []) {
    const clip = get(id);
    const shot = (clip?.links || []).map(get).find((x) => x?.owner);
    const story = shot ? get(shot.owner) : null;
    if (story?.k === "story") return story;
  }
  return null;
}

function cutTimeline(n) {
  const story = storyForCut(n);
  if (!story) return null;
  const { lines, stale } = voiceLinesFor(story);
  if (stale || !lines.some((line) => line.duration > 0)) return null;
  return { story, timeline: voiceTimeline(lines) };
}

function cutCues(n) {
  if (Array.isArray(n.subCues)) return n.subCues;
  const found = cutTimeline(n);
  return found ? cuesFromTimeline(found.timeline) : [];
}

function subtitlePanelHtml(n, id) {
  const cues = cutCues(n);
  const audio = store.current.nodes.filter(
    (x) => x.k === "file" && /\.(mp3|wav|m4a|flac|ogg)$/i.test(x.path || ""),
  );
  const rows = cues
    .map(
      (cue, i) =>
        `<div class="subRow"><b>${i + 1}</b><input type="number" min="0" step="0.1" title="开始（秒）" value="${esc(cue.start)}" data-change="sub-cue" data-node="${id}" data-idx="${i}" data-prop="start"><input type="number" min="0" step="0.1" title="结束（秒）" value="${esc(cue.end)}" data-change="sub-cue" data-node="${id}" data-idx="${i}" data-prop="end"><input class="subText" maxlength="200" title="字幕文本" value="${esc(cue.text)}" data-change="sub-cue" data-node="${id}" data-idx="${i}" data-prop="text"><button title="删除此条" data-action="sub-cue-remove" data-node="${id}" data-idx="${i}">${icon("x")}</button></div>`,
    )
    .join("");
  const bgmOptions = audio
    .map((a) => {
      const name = String(a.path).split(/[\\/]/).at(-1);
      return `<option value="${esc(a.path)}" ${a.path === n.bgmPath ? "selected" : ""}>${esc(name || a.path)}</option>`;
    })
    .join("");
  return `<details class="subPanel" ${cues.length ? "open" : ""}><summary>字幕与混音 · ${cues.length} 条</summary>
    <div class="workBtns">${actionBtn("subtitle-gen", "从配音表生成", "captions", { node: id })}${actionBtn("subtitle-export", "导出 SRT", "download", { node: id })}</div>
    <div class="subTable">${rows || "<small>还没有字幕。先在上游创作节点的「配音表」测时长，再点「从配音表生成」。</small>"}</div>
    <small>时间按配音表句序累计（含句间停顿），需与剪辑顺序一致；改动 start / end / text 会写回本节点。</small>
    <div class="mixRow"><label>BGM<select data-change="mix-bgm" data-node="${id}"><option value="">不使用</option>${bgmOptions}</select></label><input placeholder="或手填 BGM 路径" value="${esc(n.bgmPath)}" data-input="node-prop" data-node="${id}" data-prop="bgmPath"></div>
    <div class="mixRow"><label>旁白<input type="number" min="0" max="2" step="0.05" value="${esc(n.narrationGain ?? 0.8)}" data-input="node-prop" data-node="${id}" data-prop="narrationGain"></label><label>BGM<input type="number" min="0" max="2" step="0.05" value="${esc(n.bgmGain ?? 0.25)}" data-input="node-prop" data-node="${id}" data-prop="bgmGain"></label><label><input type="checkbox" ${n.ducking ? "checked" : ""} data-change="node-bool" data-node="${id}" data-prop="ducking"> ducking</label></div>
    <div class="workBtns">${actionBtn("mix-export", "混音导出", "audio-lines", { node: id })}</div>
    <small>混音读取已导出的 MP4，另存为 mix_*.mp4，不改动本节点成片路径。硬字幕未启用；旁白与 BGM 都不填时不会提交。</small>
    ${n.subPath ? `<small>字幕 · ${esc(n.subPath)}${n.subUrl ? ` · ${esc(n.subUrl)}` : ""}</small>` : ""}
    ${n.mixPath ? `<small>混音 · ${esc(n.mixPath)}</small>` : ""}${n.mixUrl ? mediaHtml(n.mixUrl) : ""}
  </details>`;
}

function subtitleCues(n) {
  const cues = cutCues(n).filter((cue) => String(cue.text ?? "").trim());
  cues.forEach((cue, i) => {
    if (!(Number(cue.end) > Number(cue.start)))
      throw Error(`第 ${i + 1} 条字幕时间无效（结束需大于开始）`);
  });
  return cues.map((cue) => ({
    start: Number(cue.start),
    end: Number(cue.end),
    text: String(cue.text).trim(),
    speaker: String(cue.speaker ?? "").trim() || undefined,
  }));
}

async function exportSubtitle(n, quiet = false) {
  const cues = subtitleCues(n);
  if (!cues.length) throw Error("字幕为空，请先生成或填写");
  const result = await prod("subtitle", { cues, format: "srt" });
  n.subPath = result.path;
  n.subUrl = result.url;
  if (!quiet) {
    setNodeNote(n, "已导出字幕 · " + result.path);
    draw();
    toast("字幕已写入 " + result.path);
  }
  return result;
}

async function mixCut(n) {
  if (!n.path) throw Error("请先「导出 MP4」，混音需要生成目录内的成片");
  const found = cutTimeline(n);
  const narration = found
    ? cuesFromTimeline(found.timeline)
        .filter((cue) => cue.path)
        .map((cue) => ({ path: cue.path, start: cue.start }))
    : [];
  const bgm = String(n.bgmPath || "").trim();
  if (!narration.length && !bgm) throw Error("没有旁白音频或 BGM，混音没有内容");
  const payload = { video: n.path };
  if (narration.length) payload.narration = { cues: narration, gain: gainOf(n.narrationGain, 0.8) };
  if (bgm) payload.bgm = { path: bgm, gain: gainOf(n.bgmGain, 0.25), loop: true };
  if (n.ducking) payload.ducking = { threshold: 0.02, ratio: 10, attack: 20, release: 400 };
  if (cutCues(n).some((cue) => String(cue.text ?? "").trim())) {
    const sub = await exportSubtitle(n, true);
    // HEAD 服务端 _mix_subtitle 只接受字幕文件名或绝对路径字符串；burn 固定不传（默认 false）。
    payload.subtitle = sub.path;
  }
  setNodeNote(n, "正在混音…");
  const result = await prod("mix", payload);
  n.mixPath = result.path;
  n.mixUrl = result.url;
  setNodeNote(n, "已混音 · " + result.path);
  draw();
  toast("混音完成 · " + (result.url || result.path));
}

async function withNote(n, label, fn) {
  try {
    await fn();
  } catch (e) {
    if (n && get(n.id) === n) {
      setNodeNote(n, `${label}失败 · ${e.message}`);
      draw();
    }
    toast(e.message);
  }
}

// 检查结果默认收起，点按钮展开；只存节点 id，避免写入画布数据
const openAudits = new Set();

function auditPanelHtml(n, audit) {
  const rows = audit.issues
    .map((issue) => {
      const shot = shotNodeFor(n, issue.shot);
      return `<li class="auditRow ${esc(issue.level)}"><span>${esc(auditLine(issue))}</span>${shot ? actionBtn("jump", "定位", "crosshair", { node: shot.id }) : ""}</li>`;
    })
    .join("");
  return `<details class="auditPanel" open><summary>规则检查 · ${audit.summary.errors} 硬错误 / ${audit.summary.warnings} 提示 · 共 ${audit.summary.checked} 镜</summary><ul>${rows || "<li>未发现可判定的连续性问题</li>"}</ul></details>`;
}

function prepWorkspaceHtml(n, b, area) {
  const tab = n.prepTab || (parseShots(n.md).length ? "md" : "script");
  const id = n.id;
  const audit = storyAudit(n);
  const tips = {
    script: "剧本会显示在这里，可以直接改写。",
    outline: "每行「幕-节拍｜地点·时段｜秒数｜可见变化」，点「分幕大纲」按三幕生成。",
    md: "每镜另起一行，正文也可写在标题下方。\n镜头 1：列车进站\n镜头 2：车门打开",
    inventory: "AI 将按编号整理已有素材及可用细节。",
    missing: "缺少的角色、场景、道具和建议生成提示词。",
    questions: "点击追问，AI 会结合参考素材向你提问。",
  };
  return `<div class="port in"></div><div class="port out" style="pointer-events:none"></div><div class="prepGrid">
    <div><strong>创作方向</strong>${area("idea", "描述故事、风格与时长…", 3)}${castPanelHtml(n, id)}${voicePanelHtml(n, id)}${longPlanHtml(n, id)}${referencePanelHtml(n)}</div>
    <div class="prepManuscript"><div class="prepTabs" role="group" aria-label="创作内容">${Object.entries(PREP_TABS)
      .map(
        ([k, t]) =>
          `<button data-tab="${k}" aria-pressed="${tab === k}" data-action="tab-prep" data-node="${id}" data-arg="${k}">${t}</button>`,
      )
      .join("")}</div>
    ${Object.keys(PREP_TABS)
      .map(
        (k) =>
          `<div data-prep="${k}" ${k === tab ? "" : "hidden"}><textarea aria-label="${PREP_TABS[k]}" placeholder="${tips[k]}" data-input="node-prop" data-node="${id}" data-prop="${k}"></textarea></div>`,
      )
      .join("")}
    ${area("feedback", "回答问题，或输入修改意见…", 2)}
    <div class="modelHint"><span role="status"></span>${actionBtn("open-provider-tab", "模型设置", "settings")}</div>
    <div class="workBtns">${b("ask", "追问", "messages-square")}${b("outline", "分幕大纲", "list-tree")}${b("draft", "写剧本", "pen-line")}${b("inventory", "盘点素材", "list-checks")}${b("revise", "按意见修改", "pencil")}</div>
    </div></div>
    <div class="prepFlow workBtns">${b("board", "生成分镜", "film")}${b("split", "拆为镜头", "split")}${actionBtn("story-audit", `一致性检查 · ${audit.issues.length}`, "list-checks", { node: id })}<div class="sp"></div>
    ${n.versions?.length ? `<select aria-label="草稿版本" data-change="story-version" data-node="${id}"><option value="">草稿 · ${n.versions.length} 版</option>${n.versions.map((v, i) => `<option value="${i}">${i + 1} · ${esc(v.slice(0, 24))}</option>`).join("")}</select>` : ""}
    <label class="loadMD">读入 MD<input aria-label="读入 MD" type="file" accept=".md,.txt" data-change="load-md" data-node="${id}"></label>${b("download", "保存 MD", "download")}</div>
    ${openAudits.has(id) ? auditPanelHtml(n, audit) : ""}`;
}

// A number field commits on blur, between pointerdown and click or during Tab.
// Keep its row mounted so the browser can deliver the gesture to the next control.
const inspectedClips = new WeakMap();
function syncClipTrims(card, cut) {
  const report = card.querySelector(".exportCheck");
  if (inspectedClips.has(report) && inspectedClips.get(report) !== JSON.stringify(clipListWithTakes(cut, get))) {
    report.textContent = "";
    inspectedClips.delete(report);
  }
  const buttons = card.querySelectorAll(".timeline button");
  const rows = card.querySelectorAll(".clipList .shotRow");
  for (const [i, clip] of clipList(cut).entries()) {
    const width = String(Math.max(0.5, (clip.end || 5) - clip.start));
    if (buttons[i].style.flexGrow !== width) buttons[i].style.flex = width;
    for (const field of rows[i].querySelectorAll('input[data-change="trim-clip"]')) {
      const value = String(clip[field.dataset.prop] ?? "");
      if (field !== document.activeElement && field.value !== value) field.value = value;
    }
  }
}

function clipRowHtml(cut, clip, i) {
  const src = get(clip.id);
  const takes = takeList(src);
  const pinned = takeRefOf(cut, clip.id);
  const invalid = pinned !== null && (pinned < 0 || pinned >= takes.length);
  const idx = invalid ? -1 : resolveTake(src, pinned)?.index ?? -1;
  const verdict = idx >= 0 ? takeVerdict(src, idx) : "";
  const label = `片段 ${i + 1}`;
  const attrs = `data-node="${cut.id}" data-idx="${i}"`;
  const pick = takes.length > 1 || (invalid && takes.length)
    ? `<select class="takePick" title="镜头版本" aria-label="${label}版本" data-change="take-ref" data-node="${cut.id}" data-ref="${clip.id}">${invalid ? '<option value="" selected disabled>请重选</option>' : ""}${takes.map((_, j) => `<option value="${j}" ${j === idx ? "selected" : ""}>${j + 1} / ${takes.length}</option>`).join("")}</select>`
    : `<small class="takeMark">${takes.length ? "1 / 1" : "待生成"}</small>`;
  return `<div class="shotRow">
    <button title="预览${label}" aria-label="预览${label}" data-action="preview-clip" ${attrs}>${icon("play")}${i + 1}</button>
    ${["start", "end"].map(k => {
      const field = k === "start" ? "入点" : "出点";
      return `<input type="number" min="0" step=".1" placeholder="片尾" title="${field}（秒）" aria-label="${label}${field}（秒）" data-change="trim-clip" ${attrs} data-prop="${k}">`;
    }).join("")}
    <div class="clipVersion">${pick}${verdict ? `<small class="takeVerdict" title="${esc(verdict)}">${esc(verdict)}</small>` : ""}</div>
    <button title="上移${label}" aria-label="上移${label}" data-action="move-clip" ${attrs} ${i ? "" : "disabled"}>${icon("arrow-up")}</button>
    <button title="移除${label}" aria-label="移除${label}" data-action="remove-clip" ${attrs}>${icon("x")}</button>
  </div>`;
}

function workCardHtml(n, band, grip) {
  const id = n.id;
  const b = (fn, t, i = "chevron-right", arg) =>
    actionBtn("work", t, i, { node: id, work: fn, arg });
  const area = (k, h, rows) =>
    `<textarea rows="${rows}" aria-label="${k === "idea" ? "创作方向" : "修改意见"}" placeholder="${h}" data-input="node-prop" data-node="${id}" data-prop="${k}"></textarea>`;
  const check = (k, t, def = false) =>
    `<label><input type="checkbox" ${(n[k] ?? def) ? "checked" : ""} data-change="node-bool" data-node="${id}" data-prop="${k}"> ${t}</label>`;

  let body = "";
  if (n.k === "story") {
    const shots = childrenOf(n, get);
    body =
      prepWorkspaceHtml(n, b, area) +
      `<details class="skillInfo"><summary>导演技能 · 剧本拆解　已启用</summary><pre>${esc(Object.values(STORY_SKILL).join("\n\n"))}</pre></details>` +
      `${n.rawReply ? `<details><summary>查看原回复</summary><pre>${esc(n.rawReply)}</pre></details>` : ""}
      <details ${shots.length || n.batch ? "open" : ""}><summary>托管与审核 · ${shots.length} 镜</summary>
      <div class="workBtns">${check("scriptGate", "剧本确认", true)}${check("shotGate", "逐镜确认", true)}${check("reviewAI", "AI 抽帧审片")}${check("hd", "SeedVR2 超分")}${check("cutGate", "导出前确认", true)}</div>
      <div class="chainMode">${check("chainMode", "接镜模式")}<small>会锁死镜头运动，且与角色表多参考互斥</small></div>
      ${shots
        .map(
          (a, i) =>
            `<div class="shotRow"><input type="checkbox" ${a.skip ? "" : "checked"} ${n.batch && !n.batch.selecting ? "disabled" : ""} data-change="shot-skip" data-node="${id}" data-shot="${a.id}">${actionBtn("jump", a.shot, "focus", { node: a.video })}${actionBtn("prioritize", "前移", "arrow-up", { node: id, idx: i })}${b("single", "单镜", "play", a.id)}</div>`,
        )
        .join("")}
      </details><div class="workBtns">${b("auto", "启动托管", "play")}${n.batch ? b("continue", "批准并继续", "check") + b("end", "结束托管", "square") : ""}${b("scene", "搭建场景", "box")}</div>`;
  } else if (n.k === "scene") {
    body =
      area("idea", "场景描述，例如一条街道两侧是高低不同的楼房", 3) +
      `<canvas width="400" height="232"></canvas><input aria-label="旋转视角" type="range" min="0" max="360" value="${n.angle ?? 35}" data-input="scene-angle" data-node="${id}"><div class="workBtns">${b("layout", "AI 布景", "box")}${b("blend", "保存 .blend", "download")}</div>`;
  } else {
    const clips = clipList(n);
    body = `<div class="port in"></div>${mediaHtml(n.url) || (clips.length ? `<small>已连接 ${clips.length} 段 · 点击编号预览</small>` : "<small>将已生成的视频连入左侧端口</small>")}<div class="timeline">${clips.map((_, i) => `<button data-action="preview-clip" data-node="${id}" data-idx="${i}">${i + 1}</button>`).join("")}</div><div class="clipList">${clips.map((clip, i) => clipRowHtml(n, clip, i)).join("")}</div><small>入点 / 出点（秒） · 留空至片尾</small>${area("feedback", "例如将第 2 镜提前，去掉前 0.5 秒", 2)}<div class="workBtns">${b("suggest", "AI 调整", "sparkles")}${actionBtn("check-export", "导出检查", "list-checks", { node: id })}${b("render", "导出 MP4", "download")}</div><small class="exportCheck" role="status"></small>${n.path ? `<small>上次导出 · ${esc(n.path)}</small>` : ""}${subtitlePanelHtml(n, id)}`;
  }
  return `<article id="${id}" class="workNode ${n.k}">${band}${nodeTitle(names[n.k], kindLabel(n), id, n.k)}${body}<p class="workNote">${esc(n.note)}</p>${(n.batch?.audit || n.auditLog)?.length ? `<details><summary>审片记录</summary><pre>${esc((n.batch?.audit || n.auditLog).join("\n"))}</pre></details>` : ""}${grip}</article>`;
}

function kindLabel(n) {
  const p = n.p || {};
  if (n.k === "text") return "PROMPT";
  if (n.k === "file") {
    if (!n.path) return "REFERENCE";
    if (/\.(mp4|webm|mov|mkv|avi)$/i.test(n.path)) return "REFERENCE · VIDEO";
    if (/\.(mp3|wav|flac|ogg|m4a)$/i.test(n.path)) return "REFERENCE · AUDIO";
    return "REFERENCE · IMAGE";
  }
  if (n.k === "video") return `GENERATE · ${p.video_submode || "ref2va"}`;
  if (n.k === "image") return "GENERATE · image";
  if (n.k === "mie") return "GENERATE · preview";
  if (n.k === "hd") return `UPSCALE · ${p.target_mp || 2}MP`;
  if (n.k === "seedvr") return `UPSCALE · ${p.resolution || 1088}`;
  if (n.k === "upscale") return "UPSCALE";
  if (n.k === "swap") return "SWAP · character";
  return String(n.k || "").toUpperCase();
}

function nodeTitle(text, type, id, menu, kind = menu) {
  return `<div class="title">${icon(glyph[kind] || "box")}<div class="titles" title="${esc(text)} · ${esc(type)}"><b>${esc(text)}</b><span class="nodeType">${esc(type)}</span></div><div class="sp"></div>${
    menu === "gen"
      ? actionBtn("details", "细节", "sliders-horizontal", { node: id })
      : `<button title="节点操作" data-action="node-actions" data-node="${id}">${icon("ellipsis")}</button>`
  }</div>`;
}

function resizeGrip(n) {
  return `<button class="resizeHandle ${n.k === "text" ? "grip" : ""}" data-resize="1" aria-label="调整${esc(names[n.k])}节点大小" title="拖动调整宽高，双击恢复"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 13L13 3M9 13L13 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>`;
}

function cardHtml(n, band, pictures) {
  const grip = resizeGrip(n);
  if (isSpecial(n.k)) return workCardHtml(n, band, grip);
  const k = n.k;
  const id = n.id;
  const f = (...a) => fieldHtml(n, ...a);
  const g = isGen(n);
  const videoMpKeys = [
    ...(Object.keys(statusStore.studio.video_size_map || {}).length
      ? Object.keys(statusStore.studio.video_size_map)
      : DEFAULT_VIDEO_SIZE_KEYS),
    "custom",
  ];
  const emptyMedia = `<div class="drop empty">${icon(k === "image" ? "image" : "film")}${
    k === "hd" ? "连接预览后重建" : "生成结果将在这里显示"
  }</div>`;
  const versions = g ? takeCount(n) : 0;
  const foot = g
    ? `<div class="status"></div><div class="nodeActions">${
        n.url
          ? `<div class="resultActions"><button data-action="open-result" data-node="${esc(id)}" aria-label="查看结果" title="查看结果">${icon("external-link")}</button></div>`
          : ""
      }${k === "video" && n.path
        ? `<button class="branch" data-action="tail-frame" data-node="${esc(id)}" title="抽取该视频 98% 处的画面并新建参考素材节点" aria-label="抽尾帧为素材">${icon("image-plus")}抽尾帧为素材</button>`
        : ""}${["video", "mie", "swap"].includes(k)
        ? `<button class="branch" data-action="branch-seedvr" data-node="${esc(id)}" title="接 SeedVR2 超分" aria-label="接 SeedVR2 超分">${icon("git-branch")}超分</button>`
        : ""}${versions ? actionBtn("compare-takes", "版本 " + (currentTakeIndex(n) + 1) + "/" + versions, "layers", { node: id }) : ""}<button class="run" data-action="run" data-node="${id}"><span></span></button></div>`
    : "";
  const body =
    k === "text"
      ? `<textarea placeholder="描述主体、动作、场景和镜头…" data-input="node-prop" data-node="${id}" data-prop="text"></textarea>${writerButtonsHtml(n)}`
      : k === "file"
        ? fileMediaHtml(n)
        : `${mediaHtml(n.url) || emptyMedia}<div class="row">${
            ["image", "video", "mie"].includes(k)
              ? f("aspect", "画幅", ["16:9", "9:16", "1:1", "4:3", "3:4"]) +
                (k === "image"
                  ? f("megapixels", "分辨率", IMAGE_RESOLUTIONS)
                  : f("mp", "像素", k === "video" ? videoMpKeys : [0.38, 0.5, 0.98, 1.5, 2]) +
                    (k === "mie" ? f("frames", "帧数") : f("seconds", "时长 (秒)")))
              : k === "seedvr"
                ? f("resolution", "输出短边（像素）") + f("batch_size", "每批帧数")
                : k === "hd"
                  ? f("target_mp", "目标 MP") + f("denoise", "降噪强度")
                  : ""
          }</div><div class="nodeMeta">${pixelNote(
            n,
            ["hd", "image", "video", "mie", "seedvr"].includes(k)
              ? { hd: "target_mp", image: "megapixels", seedvr: "resolution" }[k] || "mp"
              : "",
          )}${pictureStripHtml(n, pictures.inputs.get(n))}<div class="pressure"></div></div>${chainHtml(n)}${foot}`;

  const titleText = n.shot || names[k];
  return `<article id="${id}" class="${g ? "gen " : k === "text" ? "promptNode " : "fileNode "}${k}">${band}${nodeTitle(titleText, kindLabel(n), id, g ? "gen" : k, k)}${body}${
    k === "file" ? fileNumberHtml(n, pictures) : ""
  }${
    g
      ? '<div class="port in"></div>'
      : n.shot && n.links.includes(n.owner)
        ? '<div class="port in" style="pointer-events:none"></div>'
        : ""
  }<div class="port out"></div>${grip}</article>`;
}

function status(n, deferIcons = false) {
  const cardEl = el(n);
  if (!cardEl || !isGen(n)) return;
  const runBtn = cardEl.querySelector(".run");
  if (!(runBtn instanceof HTMLButtonElement)) return;
  runBtn.disabled = !!n.busy;
  const box = cardEl.querySelector(".status");
  if (!(box instanceof HTMLElement)) return;
  const feedback = jobFeedback(n);
  let line = box.querySelector(".jobLine");
  if (feedback) {
    if (!line || box.dataset.state !== feedback.state) {
      box.dataset.state = feedback.state;
      if (!line) {
        line = document.createElement("div");
        line.className = "jobLine";
        box.prepend(line);
      }
      line.innerHTML = icon(feedback.icon) +
        '<strong role="status">' + esc(feedback.title) + '</strong><span></span><b></b>';
      if (!deferIcons) icons();
    }
    const text = line.querySelector("span");
    if (text.textContent !== feedback.detail) text.textContent = feedback.detail;
    const percent = line.querySelector("b");
    const value = feedback.state === "running" && Number.isFinite(n.pct) ? Math.round(n.pct) + "%" : "";
    if (percent.textContent !== value) percent.textContent = value;
  } else {
    delete box.dataset.state;
    line?.remove();
  }
  let meter = box.querySelector("progress");
  if (feedback?.state === "running") {
    if (!meter) {
      meter = document.createElement("progress");
      meter.max = 100;
      meter.setAttribute("aria-label", "生成进度");
      box.append(meter);
    }
    if (n.pct == null) meter.removeAttribute("value");
    else meter.value = n.pct;
  } else {
    meter?.remove();
  }
  let syncBox = box.querySelector(".syncActions");
  if ((n.job && n.syncUnknown) || (n.submissionId && !n.busy)) {
    if (!syncBox) {
      syncBox = document.createElement("div");
      syncBox.className = "syncActions";
      syncBox.innerHTML =
        (n.submissionId ? "" : actionBtn("recheck-job", "重新查询", "refresh-cw", { node: n.id })) +
        (getAdapter(n.k).history
          ? actionBtn("job-history", "生成历史", "history")
          : "") +
        actionBtn("clear-job", "清除标记", "x", { node: n.id });
      box.append(syncBox);
      icons();
    }
  } else {
    syncBox?.remove();
  }
  if (n.submissionId && !n.busy) {
    runBtn.lastElementChild.textContent = "核对提交结果";
    runBtn.classList.add("tracking");
    runBtn.title = "仅查询上次提交，不会重复生成";
    return;
  }
  const label = n.busy
    ? "正在检查…"
    : n.job
      ? n.syncUnknown
        ? "停止追踪"
        : "停止任务"
      : n.k === "seedvr"
        ? n.review
          ? "审核通过，开始超分"
          : "开始超分"
        : n.k === "hd"
          ? "高清重建"
          : n.k === "mie"
            ? "生成预览"
            : "开始生成";
  const caption = runBtn.lastElementChild;
  if (caption.textContent !== label) caption.textContent = label;
  runBtn.classList.toggle("tracking", Boolean(n.busy || n.job));
  runBtn.title = n.busy
    ? "正在检查任务状态，完成前不能重复提交"
    : n.job
      ? n.syncUnknown
        ? "任务状态未知 · 只清除画布标记，不会删除服务端任务"
        : "任务运行中 · 点击请求停止任务"
      : "开始前会先做生成前检查";
}

// Pure view projection — decoupled from save() & queuePressure()!
function draw() {
  const B = store.current;
  $("#boards").innerHTML = "<span>" + esc(B.title) + "</span>" + icon("chevron-down");
  $("#boards").title = "项目画布 · " + B.title;
  $("#boards").setAttribute("aria-label", "项目画布 · " + B.title);
  const band = readPref("grabMode") !== "title"
    ? '<div class="dragBand" title="拖动节点 · 右键打开菜单"></div>' : "";
  const pictures = pictureIndex(B);
  const { changed, restoreEditor } = renderCards(B.nodes, (node) => cardHtml(node, band, pictures));
  for (const node of B.nodes) {
    if (node.k !== "text" && !isSpecial(node.k)) continue;
    const card = el(node);
    if (node.k === "cut") syncClipTrims(card, node);
    if (node.k === "story") {
      const note = card.querySelector(".modelHint span");
      const label = modelLabel || "读取模型设置中…";
      if (note.textContent !== label) note.textContent = label;
      if (!modelRead) checkModel();
    }
    for (const field of card.querySelectorAll('textarea[data-input="node-prop"]')) {
      if (!(field instanceof HTMLTextAreaElement)) continue;
      const value = node[field.dataset.prop] ?? "";
      if (field.value !== value) field.value = value;
    }
    for (const tab of card.querySelectorAll("button[data-tab]")) {
      if (!(tab instanceof HTMLButtonElement)) continue;
      const key = tab.dataset.tab;
      const title = PREP_TABS[key] + (node[key] ? " ·" : "");
      if (tab.textContent !== title) tab.textContent = title;
    }
  }
  if (selected && !marked.has(selected)) marked.clear();
  for (const key of marked) if (!get(key)) marked.delete(key);
  reflectSelection();
  for (const node of B.nodes) status(node, true);
  monitorBatch();
  const sizing = new Set(changed.map(el));
  for (const node of B.nodes) {
    const card = el(node);
    card.style.left = node.x + "px";
    card.style.top = node.y + "px";
    if (node.width && !card.style.minWidth) sizing.add(card);
    card.style.width = node.width ? node.width + "px" : "";
    card.style.minHeight = node.height ? node.height + "px" : "";
    if (node.k === "scene") paintScene(node);
  }
  transform();
  icons();
  applyMinimums([...sizing]);
  for (const n of B.nodes) {
    if (!isGen(n)) continue;
    const cached = pressureCache.get(n);
    if (cached?.result) {
      const adapter = getAdapter(n.k);
      const box = el(n).querySelector(".pressure");
      if (cached.key === JSON.stringify(adapter.buildInput(n, get))) {
        if (!box?.hasChildNodes()) showPressure(n, cached.result);
      } else if (box?.hasChildNodes()) {
        box.replaceChildren();
        box.removeAttribute("data-level");
      }
    }
  }
  lines();
  renderCanvasHints();
  restoreEditor?.();
}

let backendHintDismissed = false;

function renderCanvasHints() {
  const empty = store.current.nodes.length === 0;
  const ready = Boolean(statusStore.studio.version);
  const guide = $("#emptyGuide");
  if (guide) {
    guide.hidden = !empty;
    if (empty) {
      $("#guideSetup").hidden = ready;
      $("#guideBackend").textContent = ready
        ? "生成后端已连接，可先放节点再连线"
        : "生成后端未就绪，装好 Tela Studio 才能生成";
      $("#hint").hidden = true;
    } else {
      $("#hint").hidden = false;
    }
  }
  const hint = $("#backendHint");
  if (hint) {
    const unavailable = ready && store.current.nodes.some(n => pressureCache.get(n)?.result?.offline);
    hint.hidden = (ready && !unavailable) || backendHintDismissed;
    if (!hint.hidden) {
      $("#backendHintText").textContent = unavailable ? "参数预检暂不可用 · 仍可编辑画布" : "Tela Studio 未连接 · 仍可编辑画布";
    }
  }
}

function transform() {
  const B = store.current;
  $("#world").style.transform = `translate(${B.x}px,${B.y}px) scale(${B.z})`;
  view.style.backgroundPosition = `${B.x}px ${B.y}px`;
  view.style.backgroundSize = `${24 * B.z}px ${24 * B.z}px`;
  if (!drag) $("#scale").textContent = Math.round(B.z * 100) + "%";
}

const renderWires = createWireRenderer($("#lines"));
function lines() {
  const B = store.current;
  const hint = $("#hint");
  const bounds = hint.getBoundingClientRect();
  hint.style.visibility = B.nodes.some((n) => {
    const a = el(n)?.getBoundingClientRect();
    return (
      a &&
      a.bottom >= bounds.top - 8 &&
      a.top < bounds.bottom &&
      a.right >= bounds.left &&
      a.left <= bounds.right
    );
  })
    ? "hidden"
    : "visible";

  renderWires(B.nodes, el, n => n.job || n.submissionId || n.busy || director.lock?.n === n, temp);
}

function fit() {
  fitNodes(store.current.nodes);
}

function fitNodes(nodes, readingAnchor = null) {
  if (!nodes.length) return;
  const B = store.current;
  const l = Math.min(...nodes.map((n) => n.x));
  const t = Math.min(...nodes.map((n) => n.y));
  const w = Math.max(...nodes.map((n) => n.x + (el(n)?.offsetWidth || 320))) - l;
  const h = Math.max(...nodes.map((n) => n.y + (el(n)?.offsetHeight || 200))) - t;
  const margin = !vault.hidden && innerWidth > 860 ? vault.offsetWidth + 24 : 0;
  const end =
    !panel.hidden && !panel.classList.contains("boards") && innerWidth - margin > 920
      ? panel.offsetWidth + 24
      : 0;
  B.z = Math.max(
    0.12,
    Math.min(1.12, (view.clientWidth - margin - end - 105) / w, (view.clientHeight - 176) / h),
  );
  B.x = (view.clientWidth + margin - end - w * B.z) / 2 - l * B.z;
  B.y = (view.clientHeight - h * B.z) / 2 - t * B.z;
  if (readingAnchor && B.z < 0.75) {
    // Keep the selected card readable after arranging a large board.
    // The explicit fit button still shows the entire graph.
    B.z = 0.85;
    const card = el(readingAnchor);
    const offset = (view.clientWidth - margin - end - card.offsetWidth * B.z) / 2;
    B.x = margin + Math.max(24, offset) - readingAnchor.x * B.z;
    B.y = Math.max(24, (view.clientHeight - 64 - card.offsetHeight * B.z) / 2) - readingAnchor.y * B.z;
  }
  transform();
  lines();
  persistAndCheck();
}

let zoomTimer = null;
window.addEventListener("pagehide", () => {
  jobLoop.stop();
  if (zoomTimer) persistBoard();
  paused = "stale";
  writer.release?.();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && !archive.protected) {
    renderSaveState();
    showWritePause();
  }
});

function zoom(s, x = view.clientWidth / 2, y = view.clientHeight / 2) {
  zoomTo(store.current.z * s, x, y);
}

function zoomTo(scale, x = view.clientWidth / 2, y = view.clientHeight / 2) {
  const B = store.current;
  const z = Math.min(2.4, Math.max(0.12, scale));
  B.x = x - ((x - B.x) * z) / B.z;
  B.y = y - ((y - B.y) * z) / B.z;
  B.z = z;
  view.classList.add("navigating");
  transform();
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => {
    zoomTimer = null;
    if (!drag) view.classList.remove("navigating");
    persistBoard();
    lines();
  }, 160);
}

function layout() {
  snapshot();
  const sizes = new Map(
    store.current.nodes.map((n) => [
      n.id,
      { width: el(n)?.offsetWidth || 320, height: el(n)?.offsetHeight || 200 },
    ]),
  );
  computeLayout(store.current, sizes);
  store.notify("layout");
  draw();
  fitNodes(store.current.nodes, get(selected) || store.current.nodes[0]);
}

// ---------- Resize & Canvas Gestures ----------

function resetNodeSize(button) {
  const n = get(button.closest("article")?.id);
  if (!n) return;
  snapshot();
  delete n.width;
  delete n.height;
  store.notify("reset-size");
  draw();
}

function startResizeNode(e, grip) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const cardEl = grip.closest("article");
  const n = get(cardEl.id);
  const width = cardEl.offsetWidth;
  const height = cardEl.offsetHeight;
  const z = store.current.z;
  selectNodes([n.id]);
  let moved = false;
  grip.setPointerCapture(e.pointerId);
  const onMove = (event) => {
    if (!moved) {
      snapshot();
      moved = true;
    }
    n.width = Math.max(1, Math.round(width + (event.clientX - e.clientX) / z));
    n.height = Math.max(1, Math.round(height + (event.clientY - e.clientY) / z));
    sizeCard(cardEl, n);
    lines();
  };
  const onLost = () => {
    grip.removeEventListener("pointermove", onMove);
    grip.removeEventListener("lostpointercapture", onLost);
    if (moved) save();
  };
  grip.addEventListener("pointermove", onMove);
  grip.addEventListener("lostpointercapture", onLost);
}

// Pointer events use viewport coordinates. Canvas transforms start inside #view.
function viewPoint(e, bounds = view.getBoundingClientRect()) {
  return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
}

function boardPoint({ x, y }) {
  const board = store.current;
  return { x: (x - board.x) / board.z, y: (y - board.y) / board.z };
}

view.addEventListener("wheel", (e) => {
  if (drag || temp) {
    e.preventDefault();
    return;
  }
  if (e.target.closest("textarea,select,.workNode details,.clipList,.timeline,.prepRefs")) return;
  e.preventDefault();
  const { x, y } = viewPoint(e);
  zoom(e.deltaY > 0 ? 0.91 : 1.1, x, y);
});

function dismissChoices() {
  choices.hidden = true;
  pendingMenu = null;
}

function nodeMenu(e, source = null, reverse = false) {
  const x = e.clientX;
  const y = e.clientY;
  const keys = Object.keys(names).filter(
    (k) => !source || (reverse ? isAllowedConnection({ k }, source.k) : isAllowedConnection(source, k)),
  );
  pendingMenu = { ...boardPoint(viewPoint(e)), source, reverse };
  choices.innerHTML =
    `<small>${!source ? "添加节点" : reverse ? "添加并连接上游" : "添加并连接下游"}</small>` +
    keys.map((k) => actionBtn("place-node", names[k], glyph[k] || "box", { arg: k })).join("");
  choices.hidden = false;
  icons();
  choices.style.left = Math.max(8, Math.min(innerWidth - choices.offsetWidth - 8, x + 6)) + "px";
  choices.style.top = Math.max(66, Math.min(innerHeight - choices.offsetHeight - 8, y + 4)) + "px";
}

function placeNode(k) {
  if (!pendingMenu) return;
  const B = store.current;
  const { x, y, source, reverse } = pendingMenu;
  dismissChoices();
  if (source && get(source.id) !== source) return;
  snapshot();
  const n = createNode(k, x - (reverse ? 390 : 0), y - 40, source && !reverse ? [source.id] : [], uid);
  if (source && reverse) source.links.push(n.id);
  B.nodes.push(n);
  selected = n.id;
  draw();
  if (source) n.y = y - el(n).offsetHeight / 2;
  el(n).style.top = n.y + "px";
  const rect = el(n).getBoundingClientRect();
  const left = vault.hidden ? 10 : vault.getBoundingClientRect().right + 8;
  const right =
    panel.hidden || panel.classList.contains("boards")
      ? innerWidth - 10
      : panel.getBoundingClientRect().left - 8;
  if (right - left > rect.width) {
    B.x += Math.max(left - rect.left, Math.min(0, right - rect.right));
  }
  B.y += Math.max(80 - rect.top, Math.min(0, innerHeight - rect.bottom - 10));
  transform();
  lines();
  save();
}

function blankMenu(e) {
  if (e.target.closest("article") || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  nodeMenu(e);
}
view.addEventListener("dblclick", blankMenu);
view.addEventListener("contextmenu", (e) => {
  const head = e.target.closest("article .title, article .dragBand");
  if (!head) return blankMenu(e);
  e.preventDefault();
  nodeActions(
    {
      getBoundingClientRect: () => ({
        top: e.clientY,
        bottom: e.clientY,
        right: e.clientX + 135,
      }),
    },
    head.closest("article").id,
  );
});

const marquee = document.createElement("div");
marquee.id = "marquee";
marquee.hidden = true;
view.append(marquee);

const countMark = document.createElement("div");
countMark.id = "selectionInfo";
countMark.hidden = true;
document.body.append(countMark);

// Only the primary action needs a glyph. Move it with the selection instead
// of cloning another SVG for every generation node in a large project.
const glyphHolder = document.createElement("div");
glyphHolder.innerHTML = icon("sparkles");
lucide?.createIcons({ root: glyphHolder });
const runGlyph = glyphHolder.firstElementChild;

function reflectSelection() {
  let generators = 0;
  let generator;
  for (const a of document.querySelectorAll("#cards article")) {
    if (a.classList.contains("gen")) {
      generators++;
      if (!selected || a.id === selected) generator = a;
    }
    a.classList.toggle("focus", marked.has(a.id) || a.id === selected);
    a.classList.toggle("current", a.id === selected);
  }
  const solo = generators === 1 && !selected && !marked.size;
  $("#cards").classList.toggle("solo", solo);
  const primary = solo || selected ? generator?.querySelector(".run") : null;
  if (primary && runGlyph.parentNode !== primary) primary.prepend(runGlyph);
  else if (!primary) runGlyph.remove();
  countMark.hidden = marked.size < 2;
  countMark.textContent = `已选 ${marked.size} 个节点　·　拖动顶部一起移动　·　Esc 取消`;

  // Copy, import and node creation can change the selection directly before draw().
  if (!editorOpen()) return;
  const n = get(selected);
  if (!n || !isGen(n)) {
    // Don't return focus to the previous card while the user is selecting or typing.
    inspectorView = undefined;
    panel.hidden = true;
    panel.querySelector(".takeTray")?.replaceChildren();
    delete panel.dataset.node;
  } else if (panel.dataset.node !== n.id) {
    details(n.id);
  }
}

function selectNodes(ids) {
  marked = new Set(ids);
  selected = marked.size === 1 ? [...marked][0] : undefined;
  reflectSelection();
}

function selectBox(e) {
  const { sx, sy, bounds, cards, base } = drag;
  const l = Math.min(sx, e.clientX);
  const t = Math.min(sy, e.clientY);
  const r = Math.max(sx, e.clientX);
  const b = Math.max(sy, e.clientY);
  marquee.hidden = false;
  Object.assign(marquee.style, {
    left: l - bounds.left + "px",
    top: t - bounds.top + "px",
    width: r - l + "px",
    height: b - t + "px",
  });
  const ids = cards
    .filter(([, rect]) => rect.left < r && rect.right > l && rect.top < b && rect.bottom > t)
    .map(([id]) => id);
  selectNodes([...base, ...ids]);
}

let motionFrame = 0;
let lastMotion = null;
function flushMotion() {
  cancelAnimationFrame(motionFrame);
  motionFrame = 0;
  if (lastMotion) moveCanvas(lastMotion);
  lastMotion = null;
}

function stopGesture() {
  if (gestureId === null) return;
  flushMotion();
  marquee.hidden = true;
  if (drag?.moved && !drag.selecting) persistBoard();
  const id = gestureId;
  gestureId = null;
  document.body.classList.remove("canvasGesture");
  if (!zoomTimer) view.classList.remove("navigating");
  temp = drag = null;
  if (view.hasPointerCapture(id)) view.releasePointerCapture(id);
  lines();
}

view.addEventListener("lostpointercapture", (e) => {
  if (e.pointerId === gestureId) stopGesture();
});
window.addEventListener("blur", stopGesture);
view.addEventListener("dragstart", (e) => {
  if (!e.target.closest("textarea,input,[contenteditable=true]")) e.preventDefault();
});

view.addEventListener("pointerdown", (e) => {
  if (e.target.closest("#emptyGuide, #backendHint")) return;
  const grip = e.target.closest("[data-resize]");
  if (grip) return startResizeNode(e, grip);
  if (e.button !== 0 || !e.isPrimary || gestureId !== null) return;
  const a = e.target.closest("article");
  const n = a && get(a.id);
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.target.closest("button,input,select,textarea,video,audio,summary,label,a,[contenteditable=true]")) {
    if (n && !marked.has(n.id)) selectNodes([n.id]);
    return;
  }
  const port = e.target.closest(".port");
  const handle = e.target.closest(readPref("grabMode") === "title" ? ".title" : ".dragBand");
  if (port) {
    selectNodes([n.id]);
    temp = { n, reverse: !!e.target.closest(".in"), bounds: view.getBoundingClientRect() };
  } else if (ctrl && n && !handle) {
    e.preventDefault();
    const ids = new Set(marked);
    if (selected) ids.add(selected);
    if (!ids.delete(n.id)) ids.add(n.id);
    selectNodes(ids);
    return;
  } else if (!a || handle) {
    const before = new Set(marked);
    if (selected) before.add(selected);
    if (!a) {
      // A blank click deselects on release. Panning keeps the inspector in place.
      if (ctrl ? !e.shiftKey : !editorOpen()) selectNodes([]);
    } else if (!before.has(n.id)) {
      selectNodes(ctrl ? [...before, n.id] : [n.id]);
    }
    drag = {
      n,
      x: e.clientX,
      y: e.clientY,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
      selecting: !a && ctrl,
      toggle: n && ctrl && before.has(n.id),
      before,
      members: n ? store.current.nodes.filter((m) => marked.has(m.id) || n === m) : [],
    };
    if (drag.selecting) {
      drag.base = e.shiftKey ? [...before] : [];
      drag.bounds = view.getBoundingClientRect();
      drag.cards = store.current.nodes.map((m) => [m.id, el(m).getBoundingClientRect()]);
    }
  } else if (n && !marked.has(n.id)) {
    selectNodes([n.id]);
  }
  if (drag || temp) {
    e.preventDefault();
    if (document.activeElement?.matches("input, textarea, select")) document.activeElement.blur();
    window.getSelection()?.removeAllRanges();
    gestureId = e.pointerId;
    view.setPointerCapture(gestureId);
    document.body.classList.add("canvasGesture");
  }
});

window.addEventListener("pointermove", (e) => {
  if (e.pointerId === gestureId) {
    lastMotion = e;
    if (!motionFrame) motionFrame = requestAnimationFrame(flushMotion);
  }
});

function moveCanvas(e) {
  if (e.pointerId !== gestureId) return;
  const B = store.current;
  if (temp) {
    Object.assign(temp, boardPoint(viewPoint(e, temp.bounds)));
    lines();
  }
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
  if (!drag.moved && drag.n) snapshot();
  drag.moved = true;
  if (drag.selecting) return selectBox(e);
  const { n, x, y } = drag;
  const dx = e.clientX - x;
  const dy = e.clientY - y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (!n) {
    view.classList.add("navigating");
    B.x += dx;
    B.y += dy;
    transform();
    return;
  }
  for (const m of drag.members) {
    if (!el(m)) continue;
    m.x += dx / B.z;
    m.y += dy / B.z;
    el(m).style.left = m.x + "px";
    el(m).style.top = m.y + "px";
  }
  lines();
}

window.addEventListener("pointerup", (e) => {
  if (e.pointerId !== gestureId) return;
  flushMotion();
  if (drag) {
    moveCanvas(e);
    if (!drag.moved && !drag.n && !drag.selecting && editorOpen()) selectNodes([]);
    if (!drag.moved && drag.toggle) {
      drag.before.delete(drag.n.id);
      selectNodes(drag.before);
    }
  }
  if (temp) {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const target = get(hit?.closest("article")?.id);
    if (!target && view.contains(hit)) {
      nodeMenu(e, temp.n, temp.reverse);
    } else if (target) {
      const [a, b] = temp.reverse ? [target, temp.n] : [temp.n, target];
      snapshot();
      if (toggleConnection(store.current, a.id, b.id)) {
        if (!panel.hidden && panel.classList.contains("editor") && panel.dataset.node === b.id) {
          details(b.id);
        }
        store.notify("connect");
      } else {
        store.discardSnapshot();
        toast("节点不兼容或连接会形成回路");
      }
    }
    temp = null;
    if (target) draw();
    else lines();
    save();
  }
  stopGesture();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    if (!choices.hidden) return dismissChoices();
    if (!panel.hidden && (panel.classList.contains("boards") || panel.querySelector(".serviceCheck"))) return closePanel();
    if (!panel.hidden && panel.classList.contains("historyView")) return closePanel();
    if (!panel.hidden && panel.classList.contains("editor") && panel.contains(e.target)) {
      if (e.target instanceof HTMLInputElement && e.target.type === "search" && e.target.value) return;
      return closePanel();
    }
    stopGesture();
    selectNodes([]);
  }
  if (document.querySelector("dialog[open]")) return;
  if (e.isComposing || e.defaultPrevented) return;
  if (e.target instanceof Element && e.target.closest("textarea,input,select,[contenteditable]")) return;
  if (e.key === "Delete" && e.target instanceof Element && e.target.closest("nav,header,footer,#choices")) return;
  if (panel.contains(e.target) && (!editorOpen() || e.key === "Delete")) return;
  if (e.key === "Delete" && marked.size > 1) {
    return toast("已选多项，按 Esc 退出多选后可单独删除");
  }
  if (e.key === "Delete" && get(selected)) removeNode(selected);
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !drag && !temp) {
    const key = e.key.toLowerCase();
    if (key === "z" || key === "y") {
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo();
      else undo();
    }
  }
});

// ---------- File Upload & Drag-Drop ----------

function pick(id) {
  const picker = $("#picker");
  const owner = store.current;
  const anchor = get(id);
  picker.value = "";
  picker.onchange = () => {
    const files = [...picker.files];
    picker.value = "";
    if (owner !== store.current || get(id) !== anchor) return toast("画布已更改，请重新选择素材");
    return importFiles(anchor, files);
  };
  picker.click();
}

const mediaImports = createMediaImports({
  store, commit: commitFiles, refresh: renderImportIssues, notify(message) {
    toast(message);
    $("#toast").dataset.importNotice = "1";
  },
  upload: async file => {
    const form = new FormData();
    form.append("file", file);
    const { path, url } = await api("/t/api/upload", form);
    return { path, url: typeof url === "string" && url.trim() ? STUDIO_ORIGIN + url : "" };
  },
});

function renderImportIssues() {
  const box = $("#importIssues");
  const issues = mediaImports.issues();
  box.hidden = !issues.length;
  if (issues.length && $("#toast").dataset.importNotice) $("#toast").hidden = true;
  box.innerHTML = issues.map(batch => {
    const count = batch.items.length;
    const names = batch.items.map(item => item.file.name).join("、");
    const title = count === 1 ? names : count + " 项素材";
    return `<div class="importIssue">
      <div role="status"><strong aria-busy="${batch.busy}" title="${esc(names)}">${batch.busy ? "正在导入" : "未导入"} · ${esc(title)}</strong>
        <span>${batch.busy ? "" : esc(batch.problem)}</span></div>
      ${batch.problem ? `<button data-action="retry-import" data-idx="${batch.id}" ${batch.busy ? "disabled" : ""}>重试导入</button>
      <button aria-label="放弃重试" title="放弃重试" data-action="dismiss-import" data-idx="${batch.id}" ${batch.busy ? "disabled" : ""}>${icon("x")}</button>` : ""}
    </div>`;
  }).join("");
  if (issues.length) icons();
}

function importFiles(anchor, files, e) {
  if (!files.length) return;
  const { x: left, y: top, z } = store.current;
  const previous = get(selected);
  return mediaImports.start(anchor, files, {
    ...(e ? boardPoint(viewPoint(e)) : {
      x: previous ? previous.x + 470 : 100 - left / z,
      y: previous?.y ?? 115 - top / z,
    }),
    toolbar: !anchor && !e,
    previousId: previous?.id,
  });
}

function commitFiles(batch, { board: owner, target }, results) {
  let { x, y } = batch.placement;
  const { toolbar, previousId } = batch.placement;
  const replace = target?.k === "file";
  const targets = replace
    ? owner.nodes.filter(o => o.links.includes(target.id))
    : target && (isGen(target) || target.k === "story") ? [target] : [];
  if (replace || targets.length) {
    x = replace ? target.x : target.x - 400;
    y = target.y;
  }
  const active = owner === store.current;
  const focus = active && (toolbar || results.length > 1);
  const occupied = owner.nodes.filter(a => a.x < x + 336).sort((a, b) => a.y - b.y);
  store.snapshot(owner);
  for (const { i, path, url } of results) {
    if (replace && i === 0) {
      replaceFileMedia(target, { path, url });
      batch.siblings[i] = target.id;
      continue;
    }
    // A tall story card can occupy several ordinary rows. Never measure the
    // visible board's same-ID cards for an upload completing in the background.
    for (const a of occupied) {
      if (a.y >= y + 288) break;
      const card = active ? el(a) : null;
      if (a.x + (card?.offsetWidth || a.width || 320) + 16 <= x) continue;
      y = Math.max(y, a.y + (card?.offsetHeight || a.height || 272) + 16);
    }
    const n = { ...createNode("file", x, y, [], uid), path, url };
    owner.nodes.push(n);
    y += 288;
    for (const t of targets) linkImportedFile(t, batch.siblings, i, n.id);
    batch.siblings[i] = n.id;
    if (toolbar && active && i === results[0].i && get(selected)?.id === previousId) selected = n.id;
  }
  if (active) draw();
  if (focus) fit();
  else persistAndCheck();
}

view.addEventListener("dragover", (e) => e.preventDefault());
view.addEventListener("drop", (e) => {
  if (e.dataTransfer.types.includes("application/x-tela")) {
    e.preventDefault();
    return putAsset(+e.dataTransfer.getData("application/x-tela"), e);
  }
  e.preventDefault();
  return importFiles(get(e.target.closest("article")?.id), [...e.dataTransfer.files], e);
});

// ---------- Generation Execution & Polling (via Symmetric Engine Adapters) ----------

async function prepareMedia(p) {
  const keys = MEDIA_FIELDS;
  const files = keys.flatMap((k) => p[k] || []).filter(Boolean);
  if (!files.length) return p;
  const map = await callTool("stage", { files });
  for (const k of keys) {
    if (p[k]) {
      p[k] = Array.isArray(p[k]) ? p[k].map((x) => map[x] || x) : map[p[k]] || p[k];
    }
  }
  return p;
}

// Only a direct user click may cancel an existing job.
function toggleNode(id) {
  if (!isBoardWriter()) return toast("本页无法保存，请在原标签页管理任务");
  const n = get(id);
  if (!n || n.busy) return;
  if (n.submissionId) return recheckJob(id);
  if (n.job) return n.syncUnknown ? stopTracking(n) : cancelNode(n);
  return runNode(id);
}

async function runNode(id, owner = store.current, chainKey = "", checkBatch) {
  const findNode = (x) => owner.nodes.find((o) => o.id === x);
  const n = findNode(id);
  if (!n || n.job || n.submissionId || n.busy) return;
  if (owner.temp || !isBoardWriter()) return toast("请先在可保存的画布中生成");
  if (!director.lock?.n?.batch) delete n.managed;
  if (!checkBatch && director.lock?.n?.batch) {
    return toast("托管运行中，请等待审核点或结束托管");
  }
  if (store.hasRunningJobs()) {
    return toast("已有任务在运行，请等待完成后再生成，避免抢占显存");
  }

  const adapter = getAdapter(n.k);
  const payload = structuredClone(adapter.buildInput(n, findNode));
  const upstreamErr = validateUpstreamReady(n, findNode);
  if (upstreamErr) return toast(upstreamErr);
  const validationErr = adapter.validate(n, payload, findNode);
  if (validationErr) return toast(validationErr);

  if (adapter.id !== "studio" && !allowPressure(n, estimateLocalPressure(n))) return;

  n.busy = true;
  n.msg = "正在检查…";
  updateHistoryJobs();
  if (owner === store.current) status(n);
  lines();
  try {
    const res = await adapter.submit(n, payload, {
      api,
      ensureSessionWrite: () => {
        checkBatch?.();
        if (!isBoardWriter() || !store.db.boards.includes(owner) || findNode(id) !== n || !persistBoard()) {
          throw Error("当前画布无法保存，未创建 Mie 会话");
        }
      },
      submitJob: (url, data) => {
        // Staging and preflight may outlive the batch, even after switching back.
        checkBatch?.();
        if (!store.db.boards.includes(owner) || findNode(id) !== n) throw Error("画布已更改，未提交");
        if (chainKey && (readPref(chainKey) || !writePref(chainKey, "1"))) {
          throw Error("自动任务已暂停 · 请核对生成记录");
        }
        return startSubmission(n, payload, persistBoard, (token) => {
          store.clearHistory(owner);
          return api(url, data, "POST", (path, init) =>
            fetch(path, { ...init, headers: { ...init.headers, "X-Tela-Submission": token } }),
          );
        });
      },
      getNode: findNode,
      statusStore,
      prepareMedia,
      confirmPressure: allowPressure,
      onStatus: (msg) => {
        n.msg = msg;
        if (owner === store.current) status(n);
      },
      onPreviewReport: (report) => {
        if (owner === store.current) showPressure(n, report);
      },
    });
    acceptSubmission(n, res.job, res.current);
    if (res.started) n.started = res.started;
  } catch (e) {
    n.msg = n.submissionId ? pendingMessage : e.message;
    toast(n.msg);
  } finally {
    delete n.busy;
    if (checkBatch && !n.job && !n.submissionId) delete n.managed;
    if (owner === store.current) status(n);
    lines();
    persistAndCheck();
  }
}

const cancellations = createCancellationGuard();

async function cancelNode(n) {
  const job = n.job;
  const canCancel = () => isBoardWriter() && get(n.id) === n && n.job === job;
  try {
    await cancellations.cancel(getAdapter(n.k), n, { api, canCancel });
  } catch {
    if (canCancel()) toast("未能确认任务已停止，画布仍在追踪。请检查服务连接后重试");
  }
}

function stopTracking(n) {
  if (!isBoardWriter()) return toast("请在可保存的画布中管理任务");
  if ((!n?.job && !n?.submissionId) || n.busy) return;
  if (
    !confirm(
      "停止追踪这个任务？只清除画布上的任务标记，不会删除节点、结果或服务端记录。",
    )
  ) {
    return;
  }
  store.clearHistory();
  cancellations.forget(getAdapter(n.k), n.job);
  delete n.submissionId;
  delete n.job;
  delete n.queued;
  delete n.pct;
  delete n.syncUnknown;
  delete n.syncFail;
  n.msg = "已停止追踪 · 任务可能仍在服务端运行";
  save();
  draw();
}

async function recheckJob(id) {
  if (!isBoardWriter()) return toast("请在可保存的画布中管理任务");
  const n = get(id);
  if (!n?.job && !n?.submissionId) return toast("任务标记已清除，可重新开始生成");
  const board = store.current;
  toast("正在重新查询任务…");
  try {
    await pollNode(n, board);
  } catch (error) {
    markSyncError(n, error);
  }
  persistAndCheck();
  if (board !== store.current || get(id) !== n) return;
  status(n);
  lines();
  if (n.job || n.submissionId) toast(n.msg || "仍无法确认任务状态");
}

// ---------- Completion notices: in-page toast, or tab title while hidden ----------

const BASE_TITLE = document.title;
const notifiedJobs = new Set();
let titleNotice = "";

function notifyJobResult(n, ok, jobId) {
  if (!claimNotice(notifiedJobs, jobId)) return;
  const label = String(n.note || n.shot || names[n.k] || "任务").slice(0, 20);
  if (document.hidden) {
    titleNotice = ok ? `✓ 已完成 · ${label}` : n.cancelled ? `已取消 · ${label}` : `! 失败 · ${label}`;
    document.title = `${titleNotice} — Tela`;
    return;
  }
  toast(
    ok
      ? `${label} 已完成 · 节点上可查看结果`
      : n.cancelled ? `${label} 已取消` : `${label} 生成失败，请查看节点提示`,
  );
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && titleNotice) {
    document.title = BASE_TITLE;
    titleNotice = "";
  }
});

async function pollNode(n, board) {
  store.clearHistory(board);
  if (!n.job && n.submissionId) return recoverSubmission(n, api);
  const original = n.job;
  if (!original) return;
  const adapter = getAdapter(n.k);
  let res;
  try {
    res = await cancellations.poll(adapter, n, { api, statusStore });
  } catch (error) {
    if (n.job !== original) return;
    throw error;
  }
  if (n.job !== original || !store.db.boards.includes(board)) return;
  if (res.status === "missing") {
    if (res.confirmed) markSyncGone(n);
    else markSyncUnknown(n, res.reason);
    return;
  }
  if (res.status === "unknown") {
    markSyncUnknown(n, res.reason);
    return;
  }
  if (res.status === "running") {
    markSyncOk(n);
    if (res.queued) n.queued = true;
    n.pct = res.pct;
    n.msg =
      res.text +
      (res.elapsedSec > 0 ? ` · 已用 ${Math.round(res.elapsedSec)} 秒` : "");
    return;
  }
  if (res.status === "error") {
    const jobId = n.job;
    delete n.job;
    delete n.pct;
    markSyncOk(n);
    n.completed = false;
    n.finishedAt = Date.now();
    if (res.cancelled) {
      n.cancelled = true;
      delete n.failed;
      n.msg = res.error && res.error !== "已取消" ? "已取消 · " + res.error : "已取消";
    } else {
      delete n.cancelled;
      n.failed = res.error || "生成失败";
      n.msg = "失败 · " + n.failed;
    }
    notifyJobResult(n, false, jobId);
    return;
  }
  if (res.status === "done") {
    const jobId = n.job;
    markSyncOk(n);
    if (res.path || res.url) {
      pushTake(n, completedTake(n, res));
      if (board === store.current && editorOpen(n.id)) refreshTakeTray(n);
    } else {
      n.url = res.url;
      n.path = res.path;
    }
    if (res.result) n.result = res.result;
    delete n.job;
    delete n.pct;
    delete n.jobLost;
    // Explicit event seam: poll() reports completion; DirectorEngine owns batch.phase!
    director.onNodeCompleted(board, n);
    n.completed = true;
    delete n.cancelled;
    n.failed = null;
    n.finishedAt = Date.now();
    n.msg = `已完成 · ${Math.round(res.elapsedSec || 0)} 秒`;
    if (board === store.current) draw();
    const children = board.nodes.filter(
      (x) => x.links.includes(n.id) && ["seedvr", "hd", "upscale"].includes(x.k),
    );
    for (const child of children) {
      if (child.job || child.busy || child.submissionId) continue;
      child.review = true;
      child.msg = "等待审核 · 查看上游视频后手动启动";
      if (board === store.current) status(child);
    }
    notifyJobResult(n, true, jobId);
    const automatic =
      n.managed || n.gate || director.isNodeInActiveBatch(board, n.id)
        ? []
        : children.filter((x) => x.auto);
    delete n.managed;
    queuePressure();
    if (automatic.length === 1 && n.url && navigator.locks) {
      const child = automatic[0];
      const key = `tela-chain-${jobId}-${child.id}`;
      // Only an automatic handoff needs a checkpoint before pollNode returns.
      if (child.job || child.busy || child.submissionId || readPref(key) || !persistBoard()) return;
      await navigator.locks.request(key, async () => {
        if (readPref(key) || !child.auto || !child.links.includes(n.id) || child.job || child.busy || child.submissionId) return;
        await runNode(child.id, board, key);
      });
    } else if (automatic.length > 1) {
      toast("多个自动分支，请手动选择一个启动");
    }
  }
}

// Scheduling, storage failures, and transient service errors stay inside the loop.
const jobLoop = createJobLoop({
  getBoards: () => isBoardWriter() ? store.db.boards : [],
  poll: pollNode,
  persist: persistBoard,
  onNode: (board, node) => {
    if (board === store.current) {
      status(node);
      if (!drag) lines();
    }
  },
});

// ---------- Appearance & Theme Editor ----------

const schemeMedia = matchMedia("(prefers-color-scheme: dark)");
let lastPaint = null;

function fontSize(size) {
  writePref("telaSize", size);
  rootUI.style.setProperty("--size", size + "px");
  if ($("#fontNum")) $("#fontNum").textContent = size + " px";
  requestAnimationFrame(lines);
}

function background(mode) {
  writePref("background", mode);
  view.style.backgroundImage = mode === "plain" ? "none" : "";
  view.toggleAttribute("data-plain", mode === "plain");
}

function paintKey() {
  return `telaPaint-${rootUI.dataset.palette}-${rootUI.dataset.theme}`;
}

function currentPaint() {
  try {
    return cleanPaint(JSON.parse(localStorage.getItem(paintKey())));
  } catch {
    return {};
  }
}

function renderPaint() {
  const p = currentPaint();
  const conf = { ...PAINT_DEFAULTS, ...p };
  rootUI.toggleAttribute("data-custom-canvas", Boolean(p.canvas));
  rootUI.toggleAttribute("data-custom-input", Boolean(p.input));
  rootUI.toggleAttribute("data-custom-toolbar", Boolean(p.toolbar));
  rootUI.toggleAttribute("data-custom-sheet", Boolean(p.sheet));
  for (const k of PAINT_KEYS) {
    if (p[k]) rootUI.style.setProperty("--" + k, p[k]);
    else rootUI.style.removeProperty("--" + k);
  }
  for (const k of Object.keys(MOTION_OPTIONS)) rootUI.dataset[k] = conf[k];
  rootUI.style.setProperty("--tempo", 1.75 / conf.speed + "s");
  rootUI.style.setProperty("--thickness", conf.thickness + "px");
  const label = $("#paintLabel");
  if (label) {
    label.textContent =
      PALETTES[rootUI.dataset.palette] +
      " · " +
      (rootUI.dataset.theme === "dark" ? "黑夜" : "白天") +
      (Object.keys(p).length ? " · 已自定义" : "");
  }
}

function applyPalette(k) {
  if (!Object.hasOwn(PALETTES, k)) k = "graphite";
  rootUI.dataset.palette = k;
  writePref("canvasPalette", k);
  rootUI.dataset.art = readPref("telaArt", "on") || "on";
  document.querySelectorAll("[data-swatch]").forEach((a) => {
    a.setAttribute("aria-pressed", String(a.dataset.swatch === k));
  });
  renderPaint();
  if ($("#paintEditor")?.open) paintPanel();
}

function setTheme(mode) {
  writePref("themeChoice", mode);
  rootUI.dataset.theme = mode === "system" ? (schemeMedia.matches ? "dark" : "light") : mode;
  renderPaint();
  if ($("#paintEditor")?.open) paintPanel();
}

function sampleColors() {
  const probe = document.createElement("span");
  const paint = {};
  probe.style.position = "fixed";
  probe.style.visibility = "hidden";
  document.body.append(probe);
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  for (const k of PAINT_KEYS) {
    probe.style.color = `var(--${k})`;
    ctx.fillStyle = getComputedStyle(probe).color;
    ctx.fillRect(0, 0, 1, 1);
    paint[k] =
      "#" +
      Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
  }
  probe.remove();
  return paint;
}

function updatePaintInputs() {
  const colors = sampleColors();
  for (const k of PAINT_KEYS) {
    const inputEl = $("#tone-" + k);
    const hexEl = $("#hex-" + k);
    if (!inputEl) continue;
    if (document.activeElement !== inputEl) inputEl.value = colors[k];
    if (document.activeElement !== hexEl) hexEl.value = colors[k].toUpperCase();
  }
  const bad = contrastWarnings(colors);
  const warn = $("#paintWarning");
  if (warn) {
    warn.textContent = bad.length ? `${bad.join("、")}对比度偏低，请调亮或调暗文字。` : "";
  }
}

function savePaint(p) {
  const payload = JSON.stringify(cleanPaint(p));
  try {
    localStorage.setItem(paintKey(), payload);
  } catch {
    toast("外观配色无法写入本地存储");
  }
  renderPaint();
  if ($("#paintEditor")?.open) updatePaintInputs();
}

function paintOne(k, v) {
  const p = currentPaint();
  if (v == null) delete p[k];
  else p[k] = v;
  savePaint(p);
}

function rememberPaint() {
  lastPaint = { key: paintKey(), values: currentPaint() };
}

function restorePaint() {
  if (lastPaint?.key === paintKey()) {
    const p = lastPaint.values;
    rememberPaint();
    savePaint(p);
    paintPanel();
  }
}

function saveThemeFile() {
  const data = {
    type: "TelaCanvasTheme",
    version: 1,
    base: rootUI.dataset.palette,
    mode: rootUI.dataset.theme,
    values: { ...PAINT_DEFAULTS, ...sampleColors(), ...currentPaint() },
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.download = `Tela-${data.base}-${data.mode}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function loadThemeFile(file) {
  if (!file) return;
  try {
    if (file.size > 16384) throw Error();
    const a = JSON.parse(await file.text());
    if (a.type !== "TelaCanvasTheme" || a.version !== 1 || !cleanPaint(a.values).ink) throw Error();
    if (confirm("应用到当前配色和明暗模式？可以点撤销恢复原方案。")) {
      rememberPaint();
      savePaint(a.values);
      paintPanel();
    }
  } catch {
    alert("无法读取，请使用 Canvas 导出的主题 JSON。");
  }
}

function paintPanel() {
  if (!$("#paintEditor")?.open) return;
  const values = { ...PAINT_DEFAULTS, ...currentPaint() };
  const picker = (k, label) =>
    `<label>${label}<select aria-label="${label}" data-change="paint-one" data-prop="${k}">${optionsHtml(MOTION_OPTIONS[k], values[k])}</select></label>`;
  const slider = (k, label, min, max, step, unit) =>
    `<label>${label} <output>${values[k]}${unit}</output><input aria-label="${label}" type="range" min="${min}" max="${max}" step="${step}" value="${values[k]}" data-input="paint-slider" data-prop="${k}" data-unit="${unit}"></label>`;

  $("#paintContent").innerHTML = `<div class="previewStage"><div class="previewCard"><b>提示词</b><span>参考素材</span></div><svg viewBox="0 0 96 44"><path d="M0 34 C46 34 50 10 96 10" class="wireBase"/><path d="M0 34 C46 34 50 10 96 10" class="wireFlow live"/></svg><div class="previewCard"><b>生成中 · 62%</b><progress max="100" value="62"></progress></div></div>
    <small id="paintWarning"></small>
    <div class="paintBar"><button data-action="reset-paint">还原预设</button>${lastPaint?.key === paintKey() ? '<button data-action="restore-paint">撤销还原</button>' : ""}<div class="sp"></div><button data-action="export-theme">导出</button><button data-action="trigger-import-theme">导入</button><input hidden id="themeImportInput" type="file" accept=".json" data-change="import-theme"></div>
    <div class="paintMotion">${picker("flow", "连线动效")}${picker("motion", "流动形式")}${picker("meter", "进度动效")}</div>
    <div class="paintPairs">${slider("speed", "动效速度", 0.5, 3, 0.25, "×")}${slider("thickness", "线宽", 1, 5, 0.5, " px")}</div>
    ${Object.entries(PAINT_GROUPS)
      .map(
        ([title, fields]) =>
          `<h4>${title}</h4><div class="paintPairs">${Object.entries(fields)
            .map(
              ([k, label]) =>
                `<div class="tone"><input type="color" id="tone-${k}" aria-label="${label}" data-input="paint-color" data-prop="${k}"><label for="tone-${k}">${label}</label><input aria-label="${label}色值" id="hex-${k}" maxlength="7" spellcheck="false" data-change="paint-hex" data-prop="${k}"><button title="重置${label}" data-action="paint-reset-key" data-prop="${k}">↺</button></div>`,
            )
            .join("")}</div>`,
      )
      .join("")}`;
  updatePaintInputs();
}

applyPalette(readPref("canvasPalette"));
schemeMedia.addEventListener("change", () => setTheme(readPref("themeChoice") || "system"));
setTheme(readPref("themeChoice") || "system");

// ---------- Preferences, Native Studio Iframe, LLM Provider, Memory ----------

const setupView = createSetupView({
  api,
  statusStore,
  esc,
  optionsHtml,
  toast,
  onRefreshAll: syncServices,
  onSwitchPrefTab: (tabIdx) => prefTab(tabIdx),
  onModelsUpdated: (msg) => {
    if (!panel.hidden && panel.classList.contains("editor") && get(panel.dataset.node)) {
      details(panel.dataset.node);
    }
    queuePressure(true);
    if (msg) toast(msg);
  },
});

function studioPanel(mode) {
  const d = modalStart(
    "native",
    mode === "models" ? "Tela Studio · 模型管理与下载" : "Tela Studio · 完整设置",
    `<iframe title="Tela Studio" src="${NATIVE_ORIGIN}/native?mode=${mode}&theme=${rootUI.dataset.theme}"></iframe>`,
  );
  d.onclose = () => {
    if (d.open) return;
    d.replaceChildren();
    syncServices();
  };
}

let studioHintUnsub = null;

function syncStudioActions() {
  const dialog = $("#preferences");
  if (!dialog) return;
  const ready = Boolean(statusStore.studio?.version);
  const hint = dialog.querySelector("#studioOfflineHint");
  if (hint) hint.hidden = ready;
  for (const action of ["prefs-studio-settings", "prefs-studio-models"]) {
    const btn = dialog.querySelector(`[data-action="${action}"]`);
    if (!btn) continue;
    btn.disabled = !ready;
    btn.title = ready ? "" : "请先安装或启动 Tela Studio";
  }
}

function preferences() {
  const preferencesDialog = modalStart(
    "preferences",
    "全局设置",
    `<div class="prefTabs" role="tablist" aria-label="设置分类">${["外观", "提示词模型", "Tela Studio", "环境安装"]
      .map((label, i) => `<button role="tab" id="settingsTab${i}" data-action="pref-tab" data-arg="${i}">${label}</button>`)
      .join("")}</div>
    <section id="appearance"><label for="scheme">明暗模式</label><select id="scheme" data-change="set-theme">${optionsHtml({ system: "跟随系统", light: "白天", dark: "黑夜" }, readPref("themeChoice") || "system")}</select>
    <label>主题皮肤</label><div class="swatches skins">${Object.entries(PALETTES)
      .slice(4)
      .map(
        ([k, v]) =>
          `<button data-swatch="${k}" data-action="apply-palette" data-arg="${k}" aria-pressed="${readPref("canvasPalette") === k}"><i></i>${v}</button>`,
      )
      .join("")}</div>
    <label class="artSetting"><input type="checkbox" ${rootUI.dataset.art === "on" ? "checked" : ""} data-change="toggle-art"> 显示画布装饰</label>
    <label>经典配色</label><div class="swatches">${Object.entries(PALETTES)
      .slice(0, 4)
      .map(
        ([k, v]) =>
          `<button data-swatch="${k}" data-action="apply-palette" data-arg="${k}" aria-pressed="${readPref("canvasPalette") === k}"><i></i>${v}</button>`,
      )
      .join("")}</div>
    <details id="paintEditor"><summary>自定义配色与动效 <small id="paintLabel"></small></summary><div id="paintContent"></div></details>
    <div class="prefOptions">
    <div><label for="prefSize">界面字号　<b id="fontNum">${readPref("telaSize", 16)} px</b></label><input id="prefSize" type="range" min="14" max="22" value="${readPref("telaSize", 16)}" data-input="font-size"></div>
    <div><label for="prefDock">工具栏位置</label><select id="prefDock" data-change="dock-side">${optionsHtml({ top: "上方", bottom: "下方", left: "左侧", right: "右侧" }, toolbar.dataset.side)}</select></div>
    <div><label for="prefGrab">拖动节点</label><select id="prefGrab" data-change="grab-mode">${optionsHtml({ band: "顶部专用拖动条", title: "整个标题栏（原方式）" }, readPref("grabMode", "band"))}</select></div>
    <div><label for="prefBackground">画布背景</label><select id="prefBackground" data-change="bg-mode">${optionsHtml({ dots: "点阵", plain: "纯色" }, readPref("background") || "dots")}</select></div>
    </div>
    <hr>${actionBtn("prefs-open-lib", "管理素材库", "folder-open")}${actionBtn("prefs-ref-board", "新建 Ref 25 步 → SeedVR2", "workflow")}</section>
    <section hidden id="provider"></section>
    <section hidden><div id="modelCheck"></div><div id="studioOfflineHint" class="studioHint" hidden><span>未检测到 Tela Studio。安装入口在「环境安装」页签，内置 Studio 0.4.15。</span><button data-action="open-setup-tab">去「环境安装」</button></div><div class="studioActions">${actionBtn("prefs-studio-settings", "完整原生设置", "settings")}${actionBtn("prefs-studio-models", "模型下载与管理", "download")}${actionBtn("prefs-memory", "释放内存与显存", "cpu")}${actionBtn("prefs-services", "服务与同步", "server")}</div><p>设置和下载直接使用本机的 Tela Studio，保存后与画布共用。下载完成后自动刷新工作流模型列表。</p></section><section hidden id="setupPanel"></section>`,
  );
  preferencesDialog.setAttribute("aria-label", "全局设置");
  const tabs = preferencesDialog.querySelectorAll('[role="tab"]');
  preferencesDialog.querySelectorAll(":scope > section").forEach((panel, i) => {
    panel.id ||= `settingsPanel${i}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tabs[i].id);
    tabs[i].setAttribute("aria-controls", panel.id);
  });
  $(".prefTabs").addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const i = Number(e.target.dataset.arg);
    const next = {
      ArrowLeft: (i + tabs.length - 1) % tabs.length,
      ArrowRight: (i + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[e.key];
    if (next == null) return;
    e.preventDefault();
    tabs[next].focus();
    if (next !== i) prefTab(next);
  });
  $("#paintEditor")?.addEventListener("toggle", (e) => {
    if (e.target.open) {
      paintPanel();
      e.target.scrollIntoView({ block: "start" });
    }
  });
  prefTab(0);
  renderPaint();
  syncStudioActions();
  studioHintUnsub?.();
  studioHintUnsub = statusStore.subscribe(syncStudioActions);
  preferencesDialog.onclose = () => {
    studioHintUnsub?.();
    studioHintUnsub = null;
  };
}

function closePrefs() {
  $("#preferences")?.close();
}

function prefTab(i) {
  const fromPanel = document.activeElement.closest("#preferences > section");
  document.querySelectorAll("#preferences > section").forEach((s, j) => {
    s.hidden = j !== i;
    if (j === i) s.scrollTop = 0;
  });
  document.querySelectorAll(".prefTabs button").forEach((s, j) => {
    if (!(s instanceof HTMLButtonElement)) return;
    s.classList.toggle("active", i === j);
    s.setAttribute("aria-selected", String(i === j));
    s.tabIndex = i === j ? 0 : -1;
    if (i === j && fromPanel) s.focus();
  });
  if (i === 1 && !$("#provider").innerHTML) loadProvider();
  if (i === 2) setupView.detectModels();
  if (i === 3) setupView.inspectSystem();
}

let modelLabel = "";
let modelRead = 0;

function displayModel(config) {
  modelRead++;
  modelLabel = config ? modelIssue(config) ||
    (isLocalUrl(config.base) ? "本地 · " : "云端 · ") + config.model : "无法读取模型设置";
  for (const note of document.querySelectorAll(".modelHint span, #writerInfo")) {
    note.textContent = modelLabel;
  }
}

async function checkModel() {
  const turn = ++modelRead;
  const config = await callTool("config").catch(() => null);
  if (modelRead === turn) displayModel(config);
}

const DEEPSEEK_MODELS = {
  "deepseek-flash": "DeepSeek · Flash",
  "deepseek-v4-pro": "DeepSeek · V4 Pro",
};
let configNow = {};
let lastProviderSave;
let foundLocal = [];
let savingProvider = false;

function setProviderSaving(saving) {
  savingProvider = saving;
  for (const button of document.querySelectorAll("#provider .modelActions button")) {
    if (button instanceof HTMLButtonElement) button.disabled = saving;
  }
}

function providerType(cfg) {
  if (isLocalUrl(cfg.base)) return "local";
  if (
    !cfg.base ||
    (cfg.base.replace(/\/+$/, "") === DEEPSEEK_BASE && Object.hasOwn(DEEPSEEK_MODELS, cfg.model))
  ) {
    return "deepseek";
  }
  return "cloud";
}

async function loadProvider() {
  const box = $("#provider");
  if (box.contains(document.activeElement)) $("#settingsTab1").focus();
  box.textContent = "读取中…";
  try {
    // A reopened dialog can read the previous config while its save is in flight.
    const before = lastProviderSave;
    const config = await callTool("config");
    if (!box.isConnected) return;
    configNow = before === lastProviderSave ? config : lastProviderSave;
    displayModel(configNow);
  } catch (error) {
    box.innerHTML = `<div class="prefError"><b>无法读取模型设置</b><p role="alert">${esc(error.message)}</p><button>重试</button></div>`;
    box.querySelector("button").addEventListener("click", loadProvider);
    return;
  }
  box.innerHTML = `<label for="sourceType">剧本、分镜与提示词服务</label><select id="sourceType" data-change="source-changed"><option value="local">本地模型</option><option value="deepseek">DeepSeek 官方</option><option value="cloud">云端 · OpenAI 兼容接口</option></select>
    <div id="localArea">${actionBtn("scan-local", "自动查找本地模型", "search")}<div id="modelResults"></div></div>
    <div id="dsArea"><label for="dsModel">选择模型</label><select id="dsModel">${optionsHtml(DEEPSEEK_MODELS, "deepseek-flash")}</select><small>使用 DeepSeek 官方接口，按用量计费。<a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">获取 API Key ↗</a></small></div>
    <div id="customArea"><label for="modelURL">接口地址</label><input id="modelURL" autocomplete="off">
    <label for="modelName">模型名称</label><input id="modelName"></div>
    <div id="cloudArea"><label for="secret">API Key</label><input id="secret" type="password" autocomplete="new-password"><small>密钥由 Tela Studio 保存。更换接口会清除旧密钥，发送内容前会单独确认。</small></div>
    <div class="row modelActions"><button class="dark" data-action="save-provider">保存配置</button><button data-action="save-provider-test">保存并测试</button></div><small id="providerMsg" role="status"></small>`;
  box.addEventListener("input", () => { box.dataset.edited = "1"; }, { once: true });
  $("#sourceType").value = providerType(configNow);
  sourceChanged();
  setProviderSaving(savingProvider);
  icons();
}

function sourceChanged() {
  const type = $("#sourceType").value;
  const local = type === "local";
  const ds = type === "deepseek";
  const same = !!configNow.base && type === providerType(configNow);
  $("#dsArea").hidden = !ds;
  $("#customArea").hidden = ds;
  $("#dsModel").value = ds && same ? configNow.model : "deepseek-flash";
  $("#providerMsg").textContent = "";
  $("#modelURL").value = same ? configNow.base : local ? "http://127.0.0.1:11435/v1" : "";
  $("#modelName").value = same ? configNow.model : "";
  $("#secret").value = "";
  $("#secret").placeholder = same && configNow.hasKey ? "已保存，留空保留" : "输入 API Key";
  $("#cloudArea").hidden = local;
  $("#localArea").hidden = !local;
}

async function scanLocal() {
  const h = $("#modelResults");
  h.textContent = "正在检查 Ollama 和本地接口…";
  foundLocal = await callTool("discover");
  h.innerHTML = foundLocal.length
    ? foundLocal
        .map((x, i) =>
          actionBtn(
            "use-local",
            `${x.model} · ${x.online ? "在线" : "已安装"} · ${new URL(x.base).port}`,
            "box",
            { idx: i },
          ),
        )
        .join("")
    : "未发现本地服务。可以手动填写接口地址。";
  icons();
}

async function saveProvider(test = false) {
  if (savingProvider) return;
  const source = $("#sourceType");
  const ds = source.value === "deepseek";
  const url = $("#modelURL");
  const model = ds ? $("#dsModel") : $("#modelName");
  const secret = $("#secret");
  const base = ds ? DEEPSEEK_BASE : url.value.trim();
  const local = source.value === "local";
  const msg = $("#providerMsg");
  if (
    ds &&
    !secret.value.trim() &&
    !(configNow.hasKey && configNow.base?.replace(/\/+$/, "") === DEEPSEEK_BASE)
  ) {
    msg.textContent = "请填写 DeepSeek API Key";
    return;
  }
  if (isLocalUrl(base) !== local) {
    msg.textContent = "接口地址与本地或云端选择不匹配";
    return;
  }
  const selection = source.value;
  const submittedModel = model.value;
  let editedKey = false;
  const onKeyInput = () => { editedKey = true; };
  secret.addEventListener("input", onKeyInput);
  const report = text => {
    const changed = editedKey || source.value !== selection || model.value !== submittedModel ||
      (!ds && url.value.trim() !== base);
    msg.textContent = changed ? text + " · 后续修改尚未保存" : text;
  };
  setProviderSaving(true);
  msg.textContent = "保存中…";
  try {
    const saved = await callTool("save", {
      base,
      model: submittedModel,
      key: secret.value.trim(),
      clear: local,
    });
    lastProviderSave = saved;
    displayModel(saved);
    // The dialog may have reopened with an entirely different draft.
    if (secret.isConnected) {
      configNow = saved;
      if (!editedKey) secret.value = "";
      if (source.value === selection && (ds || url.value.trim() === base)) {
        secret.placeholder = saved.hasKey ? "已保存，留空保留" : "输入 API Key";
      }
    } else if ($("#sourceType")) {
      if ($("#provider").dataset.edited) {
        $("#providerMsg").textContent = "上次配置已保存 · 当前草稿尚未保存";
      } else {
        configNow = saved;
        $("#sourceType").value = providerType(configNow);
        sourceChanged();
      }
    }
    report("已保存到 Tela Studio");
    if (test) {
      report("正在测试，首次启动可能需要一分钟…");
      await callTool("test", { ...saved, consent: true });
      report("已保存，连接成功");
    }
  } catch (e) {
    report(e.message);
  } finally {
    secret.removeEventListener("input", onKeyInput);
    setProviderSaving(false);
  }
}

function memoryPanel() {
  modalStart(
    "memory",
    "释放内存与显存",
    '<p>仅请求空闲的 Mie、SeedVR2 和本地写词服务卸载模型、清理缓存。不关闭其他软件，下一次使用模型时会重新加载。</p><p id="freed"></p><button class="dark" data-action="release-memory">立即释放</button>',
  );
}

async function releaseMemory(btn) {
  if (store.hasRunningJobs()) {
    $("#freed").textContent = "请等待任务完成";
    return;
  }
  btn.disabled = true;
  const out = $("#freed");
  out.textContent = "检查空闲服务…";
  try {
    const r = await callTool("release");
    out.textContent =
      `可用内存 ${r.before} → ${r.after} GB。` +
      (r.actions.length ? "已请求释放 " + r.actions.join("、") : "没有发现可释放的模型。");
  } catch (e) {
    out.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}

// ---------- Node Actions Menu & AI Prompt Writer ----------

function originalLink(n) {
  return n.url ? `<a href="${esc(n.url)}" target="_blank">打开原文件 ↗</a>` : "";
}

function nodeActions(anchorEl, id) {
  const rect = anchorEl.getBoundingClientRect();
  const n = get(id);
  if (!n) return;
  dismissChoices();
  choices.innerHTML =
    (isGen(n) && n.path && /\.mp4$/i.test(n.path)
      ? actionBtn("review-one", "AI 抽帧审片", "eye", { node: id })
      : "") +
    (isGen(n)
      ? actionBtn("details-from-menu", "工作流细节", "sliders-horizontal", { node: id }) +
        actionBtn("toggle-gate", n.gate ? "取消人工审核" : "托管时需人工审核", "user", { node: id })
      : "") +
    (n.k === "file" ? actionBtn("pick-from-menu", "更换素材", "upload", { node: id }) : "") +
    originalLink(n) +
    actionBtn("duplicate-node", "复制节点", "copy", { node: id }) +
    actionBtn("remove-from-menu", "删除节点", "trash-2", { node: id });
  icons();
  choices.hidden = false;
  choices.style.left =
    Math.min(innerWidth - choices.offsetWidth - 8, Math.max(8, rect.right - choices.offsetWidth)) + "px";
  choices.style.top =
    (rect.bottom + choices.offsetHeight + 10 < innerHeight
      ? rect.bottom + 5
      : Math.max(66, rect.top - choices.offsetHeight - 6)) + "px";
}

function promptTargets(id) {
  return store.current.nodes.filter(
    (m) => m.links.includes(id) && ["video", "image", "mie", "swap"].includes(m.k),
  );
}

function writePrompt(id) {
  const n = get(id);
  const targets = promptTargets(id);
  const pictures = pictureIndex(store.current);
  const d = modalStart(
    "writer",
    "AI 扩写",
    `<div class="row"><select id="writingTarget">${targets.length ? optionsHtml(Object.fromEntries(targets.map((x, i) => [x.id, `${i + 1} · ${names[x.k]} · ${pictures.inputs.get(x).length} 张图`])), targets[0].id) : '<option value="">未连接生成节点</option>'}</select>
    <button data-action="writer-model-settings">模型设置</button></div>
    <label id="writerInfo"></label>
    <textarea id="draft" rows="11"></textarea>
    <small id="writeState"></small>
    <div class="row"><button id="aiGo">开始扩写</button><button id="applyDraft" class="dark">应用到节点</button></div>`,
  );
  const draft = $("#draft");
  const state = $("#writeState");
  const apply = $("#applyDraft");
  const go = $("#aiGo");
  const target = $("#writingTarget");

  function init() {
    draft.value = n.text || "";
    state.textContent = "原文保留到你点击应用。点击开始扩写会使用关联图片。";
  }
  target.addEventListener("change", init);
  init();
  $("#writerInfo").textContent = "读取模型设置中…";
  checkModel();
  apply.addEventListener("click", () => {
    if (!draft.value.trim()) return;
    snapshot();
    n.text = draft.value.trim();
    store.notify("apply-prompt");
    draw();
    d.close();
  });
  go.addEventListener("click", async () => {
    const t = get(target.value);
    const pics = t ? imagesForNode(store.current, t) : [];
    const raw = normalizePromptTags(draft.value.trim());
    if (!raw && !pics.length) {
      state.textContent = "请先输入描述或接入参考图";
      return;
    }
    go.disabled = apply.disabled = target.disabled = true;
    try {
      const c = await callTool("config");
      const issue = modelIssue(c);
      if (issue) throw Error(issue + "，请打开模型设置");
      const cloud = !isLocalUrl(c.base);
      const polish = t?.k === "swap" || !pics.length;
      if (
        cloud &&
        !confirm(
          `将把当前草稿和 ${polish ? 0 : pics.length} 张参考图发送到 ${new URL(c.base).host}，可能产生费用。继续吗？`,
        )
      ) {
        return;
      }
      state.textContent = "写词中，首次加载本地模型需要一些时间…";
      const mode = promptModeForTarget(t, pics.length);
      const args = polish
        ? {
            mode: mode === "video_standard" ? "video_base" : mode,
            seconds: +t?.p.seconds || 5,
            raw_text: raw,
          }
        : {
            mode,
            seconds: +t?.p.seconds || 5,
            images: (await prepareMedia({ ref_images: pics.map((x) => x.path) })).ref_images,
            user_text: raw,
          };
      const res = await callTool("write", {
        ...c,
        method: polish ? "polish" : "write",
        consent: cloud,
        args,
      });
      if (!res.prompt) throw Error("模型未返回提示词");
      draft.value = res.prompt;
      state.textContent = "已生成，请检查后应用。";
    } catch (e) {
      state.textContent = e.message;
    } finally {
      go.disabled = apply.disabled = target.disabled = false;
    }
  });
}

function sixPartPrompt(id) {
  const n = get(id);
  if (!n || n.k !== "text") return;
  const sixPart = sixPartTarget(id);
  if (!sixPart) return toast("六段结构仅用于视频多参考目标");
  const d = modalStart(
    "writer",
    "六段结构化提示词",
    `<div class="row"><small>目标：${esc(names[sixPart.target.k])} · ${sixPart.pics.length} 张参考图 · 六段草稿在本地生成，不调用模型。</small></div>
    <textarea id="draft" rows="11" aria-label="六段结构草稿"></textarea>
    <small id="writeState">已按当前提示词生成六段草稿，可直接修改后应用。</small>
    <div class="row"><button id="applyDraft" class="dark">应用到节点</button></div>`,
  );
  const draft = d.querySelector("#draft");
  draft.value = buildSixPartDraft(normalizePromptTags(n.text || ""), sixPart.pics.length);
  d.querySelector("#applyDraft").addEventListener("click", () => {
    if (!draft.value.trim()) return;
    snapshot();
    n.text = draft.value.trim();
    save();
    draw();
    d.close();
    toast("已写入六段结构");
  });
}

let promptTemplateCache = null;
let promptTemplateRun = 0;

function promptTemplateCacheSet(templates) {
  promptTemplateCache = templates.map((template) => ({ ...template }));
  return promptTemplateCache;
}

function newPromptTemplateId() {
  let token = "";
  try {
    token = globalThis.crypto?.randomUUID?.().replaceAll("-", "").slice(0, 16) || "";
  } catch {}
  if (!token) token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `custom.${token}`;
}

async function persistPromptTemplates(templates) {
  const result = await api("prompt-templates", { templates });
  if (!result || !Array.isArray(result.templates)) throw new Error("画布服务未返回有效模板库");
  return promptTemplateCacheSet(result.templates);
}

function promptTemplate(id) {
  const n = get(id);
  if (!n || n.k !== "text") return;
  const targets = promptTargets(id);
  const run = ++promptTemplateRun;
  let catalog = promptTemplateCache ? promptTemplateCache.map((template) => ({ ...template })) : builtinTemplateCatalog();
  let storeReady = false;
  let storeMessage = "";
  const d = modalStart(
    "promptTemplates",
    "提示词模板",
    `<div class="row">${
      targets.length
        ? `<select id="templateTarget" aria-label="模板适用的目标节点">${optionsHtml(
            Object.fromEntries(
              targets.map((x, i) => [
                x.id,
                `${i + 1} · ${names[x.k]} · ${imagesForNode(store.current, x).length} 张图`,
              ]),
            ),
            targets[0].id,
          )}</select>`
        : "<small>当前提示词尚未连接生成节点，显示全部模板。</small>"
    }</div>
    <div class="row templateSearchRow"><input id="templateSearch" type="search" placeholder="搜索名称、分类、说明或正文" aria-label="搜索提示词模板"><select id="templateScope" aria-label="模板范围"><option value="target">当前目标</option><option value="all">全部模板</option></select><button id="templateNew" type="button">新建模板</button></div>
    <div class="row"><select id="templatePick" aria-label="选择提示词模板"></select></div>
    <small id="templateInfo"></small>
    <textarea id="templatePreview" rows="11" aria-label="模板正文"></textarea>
    <div class="row"><button id="templateReplace">替换正文</button><button id="templateAppend">追加到末尾</button></div>
    <div class="row templateManageRow"><button id="templateEditAction" type="button">编辑当前模板</button><button id="templateDelete" type="button">删除当前模板</button><span class="sp"></span><button id="templateReset" type="button">恢复内置模板</button></div>
    <small id="templateStoreState" role="status">正在读取模板库…</small>`,
  );
  const target = d.querySelector("#templateTarget");
  const pick = d.querySelector("#templatePick");
  const preview = d.querySelector("#templatePreview");
  const info = d.querySelector("#templateInfo");
  const search = d.querySelector("#templateSearch");
  const scope = d.querySelector("#templateScope");
  const newButton = d.querySelector("#templateNew");
  const editButton = d.querySelector("#templateEditAction");
  const deleteButton = d.querySelector("#templateDelete");
  const resetButton = d.querySelector("#templateReset");
  const replaceButton = d.querySelector("#templateReplace");
  const appendButton = d.querySelector("#templateAppend");
  const storeState = d.querySelector("#templateStoreState");
  let list = [];
  const currentTarget = () => (target?.value ? get(target.value) : null);
  const currentPics = () => {
    const t = currentTarget();
    return t ? imagesForNode(store.current, t) : [];
  };
  const selectedTemplate = () => catalog.find((template) => template.id === pick.value) || null;
  const updateManage = () => {
    const hasSelection = Boolean(selectedTemplate());
    newButton.disabled = !storeReady;
    editButton.disabled = !storeReady || !hasSelection;
    deleteButton.disabled = !storeReady || !hasSelection;
    resetButton.disabled = !storeReady;
  };
  const syncStoreState = () => {
    storeState.textContent = storeMessage || (storeReady ? "模板保存在本机；内置模板可随时恢复。" : "正在读取模板库…");
    updateManage();
  };
  const refreshPreview = () => {
    const template = list.find((item) => item.id === pick.value);
    if (!template) {
      preview.value = "";
      preview.readOnly = false;
      info.textContent = "";
      replaceButton.disabled = appendButton.disabled = true;
      updateManage();
      return;
    }
    preview.value = templateText(template, { text: n.text || "", pics: currentPics().length });
    const t = currentTarget();
    const applies = !t || templatesForTarget(t, currentPics().length, catalog).some((item) => item.id === template.id);
    const details = [
      template.target === "image" ? "图片模板" : "视频模板",
      template.category,
      template.builtin ? "内置" : "自定义",
      template.description,
    ].filter(Boolean);
    if (!applies) details.push("不适用于当前目标，仅可查看或编辑");
    info.textContent = details.join(" · ");
    preview.readOnly = !applies;
    replaceButton.disabled = appendButton.disabled = !applies;
    updateManage();
  };
  const refreshList = (preferred = "") => {
    const t = currentTarget();
    const applicable = templatesForTarget(t, currentPics().length, catalog);
    const base = scope.value === "all" ? catalog : applicable;
    list = searchPromptTemplates(base, search.value);
    const wanted = preferred || pick.value || list[0]?.id;
    if (!list.length) {
      const query = search.value.trim();
      pick.innerHTML = `<option value="">${query ? "没有匹配的模板" : "当前范围暂无模板"}</option>`;
      pick.disabled = true;
      preview.value = "";
      preview.readOnly = false;
      info.textContent = query
        ? "没有匹配的模板，可换个关键词或新建模板。"
        : "当前范围暂无模板，可切换范围或新建模板。";
      replaceButton.disabled = appendButton.disabled = true;
      updateManage();
      return;
    }
    pick.disabled = false;
    const groups = new Map();
    for (const template of list) {
      if (!groups.has(template.category)) groups.set(template.category, []);
      groups.get(template.category).push(template);
    }
    pick.innerHTML = [...groups]
      .map(
        ([category, items]) =>
          `<optgroup label="${esc(category)}">${items.map((template) => `<option value="${esc(template.id)}">${esc(template.name)}</option>`).join("")}</optgroup>`,
      )
      .join("");
    pick.value = list.some((template) => template.id === wanted) ? wanted : list[0].id;
    refreshPreview();
  };
  const apply = (append) => {
    const value = preview.value.trim();
    if (!value) return;
    snapshot();
    n.text = append && n.text?.trim() ? `${n.text.trimEnd()}\n\n${value}` : value;
    save();
    draw();
    d.close();
    toast(append ? "已将模板追加到提示词末尾" : "已将模板写入提示词");
  };
  const openEditor = (existing = null) => {
    if (!storeReady) return;
    const editing = Boolean(existing);
    const builder = existing?.builder === "sixPart";
    const t = currentTarget();
    const initialTarget = existing?.target || (t?.k === "video" ? "video" : "image");
    const categories = [...new Set(catalog.map((template) => template.category).filter(Boolean))];
    const e = modalStart(
      "templateEdit",
      editing ? "编辑模板" : "新建模板",
      `<form id="templateEditForm" class="templateEditForm">
        <label for="templateEditName">名称</label>
        <input id="templateEditName" maxlength="80" required value="${esc(existing?.name || "")}" placeholder="例如：我的水彩风格">
        <div class="row"><div><label for="templateEditCategory">分类</label><input id="templateEditCategory" maxlength="40" list="templateEditCategories" value="${esc(existing?.category || "自定义")}"></div><div><label for="templateEditTarget">适用范围</label><select id="templateEditTarget" ${builder ? "disabled" : ""}><option value="image" ${initialTarget === "image" ? "selected" : ""}>图片</option><option value="video" ${initialTarget === "video" ? "selected" : ""}>视频</option></select></div></div>
        <label for="templateEditDescription">说明（可选）</label>
        <input id="templateEditDescription" maxlength="300" value="${esc(existing?.description || "")}" placeholder="这个模板适合什么场景">
        <label for="templateEditText">模板正文</label>
        <textarea id="templateEditText" rows="12" maxlength="20000" ${builder ? 'disabled placeholder="六段结构由当前提示词动态生成，不需要手动填写正文。"' : ""}>${esc(existing?.text || "")}</textarea>
        <small id="templateEditHelp">${builder ? "六段结构由当前提示词动态生成，只能修改名称、分类和说明。" : "正文会保存到本机模板库；模板只是文本，不调用模型，也不改动已有提示词。"}</small>
        <small id="templateEditState" role="status"></small>
        <div class="row"><button type="button" data-action="close-dialog">取消</button><button type="submit" id="templateEditSave" class="dark">保存模板</button></div>
      </form>
      <datalist id="templateEditCategories">${categories.map((category) => `<option value="${esc(category)}"></option>`).join("")}</datalist>`,
    );
    const nameInput = e.querySelector("#templateEditName");
    const categoryInput = e.querySelector("#templateEditCategory");
    const targetInput = e.querySelector("#templateEditTarget");
    const descriptionInput = e.querySelector("#templateEditDescription");
    const textInput = e.querySelector("#templateEditText");
    const state = e.querySelector("#templateEditState");
    const saveButton = e.querySelector("#templateEditSave");
    const form = e.querySelector("#templateEditForm");
    nameInput.focus();
    nameInput.select();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = nameInput.value.trim();
      const category = categoryInput.value.trim() || "自定义";
      const description = descriptionInput.value.trim();
      const text = textInput.value.trim();
      const targetValue = builder ? "video" : targetInput.value;
      if (!name) {
        state.textContent = "请输入模板名称";
        nameInput.focus();
        return;
      }
      if (!builder && !text) {
        state.textContent = "请输入模板正文";
        textInput.focus();
        return;
      }
      if (!["image", "video"].includes(targetValue)) {
        state.textContent = "请选择适用范围";
        return;
      }
      const id = existing?.id || newPromptTemplateId();
      const edited = {
        ...(existing || {}),
        id,
        name,
        category,
        target: targetValue,
        description,
        text: builder ? "" : text,
        builtin: existing?.builtin === true,
      };
      if (builder) {
        edited.builder = "sixPart";
        edited.targetMode = "video_multiref";
      } else if (targetValue === "video" && existing?.targetMode === "video_multiref") {
        edited.targetMode = "video_multiref";
      } else {
        delete edited.targetMode;
        delete edited.builder;
      }
      const candidate = editing ? catalog.map((template) => (template.id === id ? edited : template)) : [...catalog, edited];
      saveButton.disabled = true;
      state.textContent = "正在保存…";
      try {
        catalog = await persistPromptTemplates(candidate);
        storeReady = true;
        storeMessage = "";
        if (e.open) e.close();
        if (!d.open) return;
        refreshList(id);
        syncStoreState();
        toast(editing ? "已保存模板修改" : "已新建模板");
      } catch (error) {
        state.textContent = "保存失败：" + (error?.message || "请检查画布服务");
        saveButton.disabled = false;
      }
    });
  };
  if (target) target.addEventListener("change", () => refreshList(pick.value));
  pick.addEventListener("change", refreshPreview);
  search.addEventListener("input", () => refreshList(pick.value));
  scope.addEventListener("change", () => refreshList(pick.value));
  newButton.addEventListener("click", () => openEditor());
  editButton.addEventListener("click", () => {
    const template = selectedTemplate();
    if (template) openEditor(template);
  });
  deleteButton.addEventListener("click", async () => {
    const template = selectedTemplate();
    if (!template || !storeReady) return;
    if (!confirm(`删除模板「${template.name}」？\n\n内置模板可以通过「恢复内置模板」找回。`)) return;
    try {
      catalog = await persistPromptTemplates(catalog.filter((item) => item.id !== template.id));
      storeMessage = "";
      refreshList("");
      syncStoreState();
      toast("已删除模板");
    } catch (error) {
      storeMessage = "删除失败：" + (error?.message || "请检查画布服务");
      syncStoreState();
    }
  });
  resetButton.addEventListener("click", async () => {
    if (!storeReady) return;
    if (!confirm("恢复内置模板？内置模板的内容会恢复默认；你新建的模板会保留。")) return;
    const custom = catalog.filter((template) => !template.builtin);
    try {
      catalog = await persistPromptTemplates([...builtinTemplateCatalog(), ...custom]);
      storeMessage = "";
      refreshList(pick.value);
      syncStoreState();
      toast("已恢复内置模板");
    } catch (error) {
      storeMessage = "恢复失败：" + (error?.message || "请检查画布服务");
      syncStoreState();
    }
  });
  replaceButton.addEventListener("click", () => apply(false));
  appendButton.addEventListener("click", () => apply(true));
  refreshList();
  syncStoreState();
  void (async () => {
    try {
      const result = await api("prompt-templates");
      if (!result || !(result.templates === null || Array.isArray(result.templates))) {
        throw new Error("画布服务未返回有效模板库");
      }
      const next = result.templates === null ? builtinTemplateCatalog() : result.templates;
      if (run !== promptTemplateRun) return;
      promptTemplateCacheSet(next);
      catalog = next.map((template) => ({ ...template }));
      storeReady = true;
      storeMessage = "";
      if (!d.open) return;
      refreshList(pick.value);
      syncStoreState();
    } catch (error) {
      if (run !== promptTemplateRun) return;
      storeReady = false;
      storeMessage = `无法读取模板库：${error?.message || "请检查画布服务"}。${
        promptTemplateCache ? "当前显示上次读取的模板" : "当前仅能使用内置模板"
      }，编辑功能暂不可用。`;
      if (d.open) syncStoreState();
    }
  })();
}

// ---------- Hardware Monitor ----------

const metricSeries = [];
const metricCharts = [
  ["cpu", "CPU", "%"],
  ["gpu", "GPU", "%"],
  ["ram", "内存", "%"],
  ["vram", "显存", "%"],
  ["ct", "CPU", "°C"],
  ["temp", "GPU", "°C"],
];
let latestDevice = "";

function plotMetric(key, label, unit) {
  const end = metricSeries.at(-1)?.time || Date.now();
  const val = metricSeries.at(-1)?.[key];
  const max = unit === "%" ? 100 : 110;
  let line = "";
  let start = true;
  for (const s of metricSeries) {
    if (s[key] == null) {
      start = true;
      continue;
    }
    line +=
      (start ? "M" : "L") +
      (158 - ((end - s.time) * 156) / Math.max(15000, end - metricSeries[0].time)).toFixed(1) +
      " " +
      (42 - (40 * Math.min(max, s[key])) / max).toFixed(1) +
      " ";
    start = false;
  }
  const alert = (key === "temp" && val >= 85) || (key === "ct" && val >= 95);
  return `<div class="trace ${alert ? "bad" : ""}"><div>${label}<strong>${val == null ? "未连接" : val + unit}</strong></div><svg viewBox="0 0 160 44" preserveAspectRatio="none" aria-label="${label} ${unit}"><path d="M0 2H160 M0 22H160 M0 42H160" stroke="var(--edge)" stroke-dasharray="3 3"/><path d="${line}" fill="none" stroke="${alert ? "#dc6349" : "currentColor"}" stroke-width="2" stroke-linecap="round"/>${val == null ? "" : `<circle cx="158" cy="${42 - (40 * Math.min(max, val)) / max}" r="2" fill="currentColor"/>`}</svg></div>`;
}

function plotAll() {
  for (const x of document.querySelectorAll(".plots")) {
    x.innerHTML = metricCharts.map((a) => plotMetric(...a)).join("");
  }
}

function hardwarePanel() {
  show(
    "设备监控",
    actionBtn("enable-temp", "连接 CPU 温度 · 需系统授权", "thermometer") +
      '<div class="row">' +
      actionBtn("float-stats-on", "画布小窗", "picture-in-picture-2") +
      actionBtn("memory-panel", "释放内存", "cpu") +
      '</div><label>最近 2 分钟 · 使用率与温度</label><div class="plots"></div><pre id="device"></pre>',
  );
  plotAll();
  if ($("#device")) $("#device").textContent = latestDevice;
}

function floatStats(open) {
  writePref("monitorOpen", open ? "1" : "0");
  let box = $("#monitor");
  if (!open) {
    box?.remove();
    return;
  }
  if (box) return;
  box = document.createElement("div");
  box.id = "monitor";
  box.innerHTML = `<div class="title">${icon("grip-horizontal")}硬件 · 2 分钟<div class="sp"></div><button title="设备监控" data-action="hardware">${icon("expand")}</button><button title="关闭小窗" data-action="float-stats-off">${icon("x")}</button></div><div class="plots"></div>`;
  document.body.append(box);
  icons();
  plotAll();
  function move(x, y) {
    box.style.left = Math.max(6, Math.min(innerWidth - box.offsetWidth - 6, x)) + "px";
    box.style.top = Math.max(66, Math.min(innerHeight - box.offsetHeight - 6, y)) + "px";
  }
  let pos = null;
  try {
    const parsed = JSON.parse(localStorage.monitorPos || "null");
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      pos = parsed;
    } else if (localStorage.monitorPos) {
      localStorage.removeItem("monitorPos");
    }
  } catch {
    localStorage.removeItem("monitorPos");
  }
  move(...(pos || [vault.hidden ? 18 : innerWidth - box.offsetWidth - 20, 145]));
  const bar = box.firstElementChild;
  bar.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    e.preventDefault();
    const dx = e.clientX - box.offsetLeft;
    const dy = e.clientY - box.offsetTop;
    bar.setPointerCapture(e.pointerId);
    const onMove = (ev) => move(ev.clientX - dx, ev.clientY - dy);
    const onLost = () => {
      bar.removeEventListener("pointermove", onMove);
      bar.removeEventListener("lostpointercapture", onLost);
      localStorage.monitorPos = JSON.stringify([box.offsetLeft, box.offsetTop]);
    };
    bar.addEventListener("pointermove", onMove);
    bar.addEventListener("lostpointercapture", onLost);
  });
}

window.addEventListener("resize", () => {
  if (nodePicker.matches(":popover-open")) positionPicker();
  const b = $("#monitor");
  if (b) {
    b.remove();
    floatStats(true);
  }
});
if (readPref("monitorOpen") === "1") floatStats(true);

const pollMetrics = visiblePoll(async () => {
  const d = await api("/metrics").catch(() => ({}));
  const hot = d.temp >= 85 || d.ct >= 95;
  const txt = `CPU ${d.cpu ?? "—"}%　${d.ct ?? "—"}°C`;
  const gpu = `GPU ${d.gpu ?? "—"}%　${d.temp ?? "—"}°C`;
  const ram = `内存 ${d.ram ?? "—"}%`;
  const hasMemory = Number.isFinite(d.total) && d.total > 0 && Number.isFinite(d.used);
  const vram = hasMemory
    ? `显存 ${(d.used / 1024).toFixed(1)} / ${Math.round(d.total / 1024)} GB`
    : "显存暂不可用";
  $("#stats").innerHTML = `<b class="${hot ? "bad" : ""}">${vram}</b><span class="extra">${txt}　 ${gpu}　 ${ram}</span><i class="chev">›</i>`;
  $("#stats").title = `${txt}\n${gpu}\n${vram}\n${ram}\n点击查看设备监控`;
  metricSeries.push({
    ...d,
    time: Date.now(),
    vram: hasMemory ? Math.round((d.used / d.total) * 100) : null,
  });
  while (metricSeries[0]?.time < Date.now() - 120000) metricSeries.shift();
  plotAll();
  latestDevice = [
    txt,
    gpu,
    vram,
    ram,
    `GPU 功耗 ${d.power ?? "—"} W`,
    `磁盘剩余 ${d.disk ?? "—"} GB`,
    hot ? "温度提醒，请留意散热" : "",
    d.ct
      ? "联想 GameZone 温度接口"
      : "当前权限无法读取联想 GameZone，点击上方连接按钮并同意系统授权。",
    "GPU ≥ 85°C 或 CPU ≥ 95°C 时标红提醒，阈值仅用于提示，不会自动停机。",
  ].join("\n\n");
  if ($("#device")) $("#device").textContent = latestDevice;
}, 2200);

// ---------- Library & Vault Sidebar (Same-Origin /lib & /vault) ----------

let roots = [];
let libraryLinks = [];
let assets = [];
let assetSkip = 0;
let assetRev = 0;
let branch = [];
let folder = "";
let allFiles = false;
let treeRun = 0;
let rootsRun = 0;
let treeReady = false;
let activeRoot = "";

const joinWinPath = (a, b) => (a ? `${a}\\${b}` : b);

async function repairPaths() {
  const map = await vaultApi("moves");
  let changed = false;
  for (const b of store.db.boards) {
    for (const n of b.nodes) {
      const hit = map[n.path];
      if (n.k === "file" && hit) {
        store.clearHistory(b);
        n.path = hit[0];
        n.url = hit[1];
        changed = true;
      }
    }
  }
  if (changed) {
    persistAndCheck();
    draw();
  }
}

function closeLib(restoreFocus = true) {
  rootsRun++;
  treeRun++;
  assetRev++;
  treeReady = false;
  vault.hidden = true;
  if (restoreFocus) $('header [data-action="open-lib"]').focus({ preventScroll: true });
}

vault.addEventListener("keydown", e => {
  // A focused asset action must not forward Delete / Undo to the selected canvas node.
  e.stopPropagation();
  if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
  e.preventDefault();
  const query = $("#query");
  if (query?.value) {
    query.value = "";
    query.focus();
    listAssets();
  } else closeLib();
});

function focusLibrary() {
  vault.querySelector("#query, .libraryEmpty button")?.focus();
}

function setTreeReady(ready) {
  treeReady = ready;
  for (const control of vault.querySelectorAll('#kind, #flat, [data-action="new-folder"]')) {
    control.disabled = !ready;
  }
}

async function openLib(action, retry = false) {
  if (!panel.hidden && (panel.classList.contains("boards") || panel.classList.contains("historyView"))) closePanel();
  if (!action && !vault.hidden && !retry) return focusLibrary();
  const seq = ++rootsRun;
  const title = tools => `<div class="title">${icon("folders")}素材库<div class="sp"></div>${tools}<button title="关闭素材库" data-action="close-vault">${icon("x")}</button></div>`;
  let items;
  try {
    items = await libApi("roots", action);
  } catch {
    if (seq !== rootsRun) return;
    treeRun++;
    assetRev++;
    treeReady = false;
    vault.hidden = false;
    vault.innerHTML = title("") +
      `<div class="libraryEmpty">${icon("folder-open")}<b role="alert">无法读取素材库</b><p>请检查画布服务，重新读取已接入的目录。</p>${actionBtn("lib-read", "重新读取", "refresh-cw")}</div>`;
    icons();
    focusLibrary();
    return;
  }
  if (seq !== rootsRun) return;
  roots = items;
  let nextLinks = libraryLinks;
  try {
    const saved = await libApi("links");
    if (Array.isArray(saved)) nextLinks = saved.filter((url) => typeof url === "string");
  } catch {
    // Link sources are optional metadata; an older host must not block local folders.
  }
  if (seq !== rootsRun) return;
  libraryLinks = nextLinks;
  if (action?.pick || !items.includes(localStorage.activeRoot)) {
    localStorage.activeRoot = items.at(-1) || "";
  }
  activeRoot = localStorage.activeRoot;
  vault.hidden = false;
  const tools =
    '<button title="接入素材" data-action="lib-attach">' +
    icon("folder-plus") +
    '接入</button>' +
    (items.length
      ? '<button title="刷新" data-action="lib-refresh">' + icon("refresh-cw") + "</button>"
      : "");
  const emptyBody = `<div class="libraryEmpty">${icon("folder-open")}<b>还没有接入文件夹</b><p>选择本地文件夹浏览图片、视频和音频，<br>或添加网址记录素材来源。</p>${actionBtn("lib-attach", "接入素材", "folder-plus")}</div>`;
  vault.innerHTML = title(tools) +
    (items.length
      ? `<div class="row"><input id="query" type="search" aria-label="搜索当前素材库" placeholder="搜索文件名或路径" data-input="lib-query"><select id="kind" aria-label="素材类型" data-change="lib-kind"><option value="">全部</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option></select></div><div id="links"></div><div id="tree"></div><div class="row" id="breadcrumb"></div><div class="row" id="vaultTools"><small id="count" role="status">正在读取…</small><button title="在当前目录新建文件夹" data-action="new-folder">${icon("folder-plus")}</button><button id="flat" data-action="toggle-flat">含子目录</button></div><div id="results"><div id="assets"></div><div class="row" id="pages"></div></div>`
      : (libraryLinks.length ? '<div id="links"></div>' : "") + emptyBody);
  icons();
  paintLibraryLinks();
  focusLibrary();
  if (items.length) await loadTree(true);
}

function paintLibraryLinks() {
  const host = $("#links");
  if (!host) return;
  host.replaceChildren();
  if (libraryLinks.length) {
    const label = document.createElement("div");
    label.className = "sourceLabel";
    label.textContent = "网址来源";
    host.append(label);
    for (const [i, raw] of libraryLinks.entries()) {
      const source = normalizeSourceUrl(raw);
      if (!source.ok || !source.url) continue;
      const line = document.createElement("div");
      line.className = "root row linkRoot";
      line.innerHTML =
        `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer" title="打开网址来源：${esc(source.url)}">${icon("external-link")}<span>${esc(source.url.replace(/^https?:\/\//, ""))}</span></a>` +
        `<button data-action="detach-link" data-idx="${i}" title="移除来源网址，不删除素材" aria-label="移除来源网址">${icon("unlink")}</button>`;
      host.append(line);
    }
    icons();
  }
}

function paintSourceTree(root) {
  const tree = $("#tree");
  if (!tree) return;
  tree.replaceChildren();
  for (const [i, r] of roots.entries()) {
    const line = document.createElement("div");
    line.className = "root row";
    line.innerHTML =
      actionBtn("activate-root", r, r === root ? "folder-open" : "folder", { idx: i }) +
      actionBtn("detach-root", "", "unlink", { idx: i });
    line.lastElementChild.title = "断开目录，不删除文件";
    line.firstElementChild.setAttribute("title", r);
    tree.append(line);
    if (r === root) {
      line.classList.add("active");
      line.insertAdjacentHTML("afterend", '<div id="branches">读取目录…</div>');
      wireFolder(line.firstElementChild, "");
    }
  }
  icons();
}

async function loadTree(refresh = false) {
  if (vault.hidden || !$("#tree")) return;
  const seq = ++treeRun;
  assetRev++;
  assets = [];
  setTreeReady(false);
  folder = "";
  branch = [];
  if (vault.contains(document.activeElement)) $("#query").focus();
  $("#breadcrumb").replaceChildren();
  $("#results").inert = false;
  $("#assets").replaceChildren();
  $("#pages").replaceChildren();
  $("#count").textContent = "正在读取…";
  const root = activeRoot;
  paintSourceTree(root);
  let paths;
  try {
    [paths] = await Promise.all([
      vaultApi("tree?" + new URLSearchParams({ root })),
      refresh ? libApi("search?" + new URLSearchParams({ root, refresh: "1" })) : null,
    ]);
  } catch {
    if (seq !== treeRun || !$("#branches")) return;
    $("#branches").replaceChildren();
    $("#count").textContent = "读取失败";
    $("#assets").innerHTML = `<p class="libraryEmpty">请检查文件夹是否可用。${actionBtn("lib-refresh", "重新读取", "refresh-cw")}</p>`;
    icons();
    return;
  }
  if (seq !== treeRun || !$("#branches")) return;
  folder = localStorage["folder:" + root] || "";
  if (!paths.includes(folder)) folder = "";
  branch = paths.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
  setTreeReady(true);
  paintTree();
  await listAssets();
}

function activateRoot(i) {
  if (roots[i] === activeRoot && treeReady) return browse("");
  activeRoot = localStorage.activeRoot = roots[i];
  allFiles = false;
  $("#query").value = "";
  loadTree(true);
}

function detachRoot(i) {
  if (confirm(`断开目录？不会删除本地文件。\n${roots[i]}`)) {
    openLib({ remove: roots[i] });
  }
}

function paintTree() {
  const host = $("#branches");
  const dirs = new Map([["", host]]);
  host.replaceChildren();
  for (const path of [...branch].sort((a, b) => a.split("\\").length - b.split("\\").length)) {
    const parts = path.split("\\");
    const name = parts.pop();
    const parent = parts.join("\\");
    const wrap = document.createElement("details");
    const row = document.createElement("summary");
    row.innerHTML = `${icon("folder")}<span>${esc(name)}</span>`;
    row.title = path;
    row.addEventListener("click", (e) => {
      e.preventDefault();
      const open = !wrap.open || folder !== path;
      browse(path);
      wrap.open = open;
    });
    wireFolder(row, path);
    wrap.open = path === folder || folder.startsWith(path + "\\");
    wrap.append(row);
    (dirs.get(parent) || host).append(wrap);
    dirs.set(path, wrap);
  }
  icons();
  const active = dirs.get(folder)?.querySelector("summary");
  if (folder && active) {
    active.classList.add("current");
    active.scrollIntoView({ block: "nearest" });
  }
}

function browse(path) {
  if (!treeReady) return;
  folder = path;
  localStorage["folder:" + activeRoot] = path;
  allFiles = false;
  if ($("#query")) $("#query").value = "";
  for (const s of document.querySelectorAll("#branches summary")) {
    s.classList.toggle("current", s.title === path);
    if (path === s.title || path.startsWith(s.title + "\\")) s.parentNode.open = true;
  }
  listAssets();
}

function wireFolder(row, path) {
  row.addEventListener("dragover", (e) => {
    if (e.dataTransfer.types.includes("application/x-tela")) {
      e.preventDefault();
      row.classList.add("hover");
    }
  });
  row.addEventListener("dragleave", () => row.classList.remove("hover"));
  row.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    row.classList.remove("hover");
    const key = e.dataTransfer.getData("application/x-tela");
    if (!key) return;
    const a = assets[+key];
    const root = activeRoot;
    if (!a || a.rel === joinWinPath(path, a.name)) return;
    if (
      !confirm(
        `将移动原文件，外部工程可能需要重新链接。\n\n${a.path}\n→ ${joinWinPath(root, joinWinPath(path, a.name))}`,
      )
    ) {
      return;
    }
    await vaultApi("move", { root, folder: path, file: a.rel });
    if (root === activeRoot) await loadTree(true);
    await repairPaths();
    toast("已移动 " + a.name);
  });
}

async function newFolder() {
  if (!treeReady) return;
  const root = activeRoot;
  const current = folder;
  const name = prompt(`在 ${current || root} 下新建文件夹`)?.trim();
  if (!name) return;
  await vaultApi("mkdir", { root, folder: current, name });
  if (!treeReady || root !== activeRoot || current !== folder) return;
  localStorage["folder:" + root] = joinWinPath(current, name);
  $("#query").value = "";
  allFiles = false;
  await loadTree();
}

async function listAssets(skip = 0) {
  if (!treeReady || !$("#tree")) return;
  const seq = ++assetRev;
  assetSkip = skip;
  const root = activeRoot;
  const q = $("#query").value.trim();
  const kind = $("#kind").value;
  const deep = allFiles || !!q;
  $("#flat").textContent = allFiles ? "按目录" : "全库平铺";
  $("#flat").setAttribute("aria-pressed", String(allFiles));
  if ($("#results").contains(document.activeElement) || $("#breadcrumb").contains(document.activeElement)) $("#query").focus();
  $("#breadcrumb").innerHTML =
    `<button data-action="browse-root" title="返回根目录">${icon("home")}</button>` +
    `<span title="${esc(folder)}">${esc(q ? "全库搜索" : allFiles ? "全部素材" : folder || "根目录")}</span>` +
    (folder ? `<button data-action="browse-up" title="上一级">${icon("arrow-up")}</button>` : "");
  icons();
  const params = new URLSearchParams({ root, folder, q, kind, skip: String(skip) });
  $("#count").textContent = "正在读取…";
  $("#results").inert = true;
  let r;
  try {
    r = await (deep ? libApi("search?" + params) : vaultApi("browse?" + params));
  } catch {
    if (seq !== assetRev || !$("#assets")) return;
    assets = [];
    $("#count").textContent = "素材读取失败";
    $("#pages").replaceChildren();
    $("#assets").innerHTML = actionBtn("list-assets", "重新读取", "refresh-cw", { skip });
    icons();
    return;
  } finally {
    if (seq === assetRev && $("#results")) $("#results").inert = false;
  }
  if (seq !== assetRev || !$("#assets")) return;
  assets = r.items;
  const children = deep
    ? []
    : branch.filter((p) => p.split("\\").slice(0, -1).join("\\") === folder);
  $("#count").textContent = `${children.length ? children.length + " 个目录 · " : ""}${r.total} 个素材`;
  $("#results").scrollTop = 0;
  $("#assets").innerHTML =
    assets
      .map(
        (a, i) => `<div class="asset" draggable="true" title="${esc(a.rel)}" data-drag-asset="${i}">
          ${a.kind === "image" ? `<img loading="lazy" draggable="false" src="${esc(a.url)}?thumb=1">` : a.kind === "video" ? `<video muted preload="metadata" data-hover-play="1" src="${esc(a.url)}"></video>` : icon("music")}
          <button data-action="put-asset" data-idx="${i}" title="添加到画布 · ${esc(a.name)}"><span>${esc(a.name)}</span>${icon("plus")}</button>
          <a class="assetPreview" target="_blank" href="${esc(a.url)}" title="预览" aria-label="预览 ${esc(a.name)}">${icon("expand")}</a></div>`,
      )
      .join("") || `<p role="status">${q || kind ? "没有匹配的素材，试试其他关键词或类型。" : "这里还没有图片、视频或音频。"}</p>`;

  if (children.length && !skip) {
    if (!assets.length) $("#assets").innerHTML = "";
    for (const path of [...children].reverse()) {
      const item = document.createElement("button");
      item.className = "folderTile";
      item.innerHTML = `${icon("folder")}<span>${esc(path.split("\\").pop())}</span>`;
      item.addEventListener("click", () => browse(path));
      item.title = path;
      wireFolder(item, path);
      $("#assets").prepend(item);
    }
  }
  $("#pages").innerHTML =
    (skip ? actionBtn("list-assets", "上一页", "chevron-left", { skip: skip - 36 }) : "") +
    (skip + 36 < r.total ? actionBtn("list-assets", "下一页", "chevron-right", { skip: skip + 36 }) : "");
  icons();
}

function attachLibrary() {
  const d = modalStart(
    "libAttach",
    "接入素材",
    `<p class="attachHint">选择本地文件夹浏览素材，或添加一个可随时打开的素材来源网址。</p>
    <button type="button" class="attachOption" data-action="lib-pick">${icon("folder")}<span><b>选择本地文件夹</b><small>图片、视频和音频留在本机，按文件夹浏览</small></span></button>
    <form id="libLinkForm" class="attachLink">
      <label for="libLinkUrl">添加网址</label>
      <div class="row"><input id="libLinkUrl" type="text" inputmode="url" autocomplete="url" spellcheck="false" placeholder="https://example.com/source" aria-describedby="libLinkState"><button class="dark" type="submit" id="libLinkAdd">添加网址</button></div>
      <small id="libLinkState" role="status">只保存来源链接，不会抓取网页或下载素材。</small>
    </form>`,
  );
  const form = d.querySelector("#libLinkForm");
  const input = d.querySelector("#libLinkUrl");
  const state = d.querySelector("#libLinkState");
  const addButton = d.querySelector("#libLinkAdd");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const source = normalizeSourceUrl(input.value);
    if (!source.ok || !source.url) {
      state.textContent = source.error || "请输入素材来源网址";
      input.focus();
      return;
    }
    addButton.disabled = true;
    state.textContent = "正在保存…";
    try {
      const saved = await libApi("links", { url: source.url });
      libraryLinks = Array.isArray(saved) ? saved.filter((url) => typeof url === "string") : libraryLinks;
      if (d.open) d.close();
      if (!vault.hidden) await openLib(undefined, true);
      toast("已添加来源网址");
    } catch (error) {
      state.textContent = "添加失败：" + (error?.message || "请检查素材库服务");
      addButton.disabled = false;
      input.focus();
    }
  });
  d.querySelector(".attachOption")?.focus();
}

async function detachLibraryLink(i) {
  const url = libraryLinks[i];
  if (!url) return;
  if (!confirm(`移除这个来源网址？不会删除任何素材文件。\n\n${url}`)) return;
  try {
    const saved = await libApi("links", { remove: url });
    libraryLinks = Array.isArray(saved) ? saved.filter((value) => typeof value === "string") : [];
    if (!vault.hidden) await openLib(undefined, true);
    toast("已移除来源网址");
  } catch (error) {
    toast("移除来源网址失败：" + (error?.message || "请检查素材库服务"));
  }
}

function putAsset(i, e) {
  const a = assets[i];
  if (!a) return;
  const B = store.current;
  snapshot();
  if (!e && !panel.hidden && !editorOpen()) closePanel();
  const dest = e && get(e.target.closest("article")?.id);
  const point = boardPoint(e ? viewPoint(e) : { x: view.clientWidth * 0.65, y: view.clientHeight * 0.45 });
  const n =
    dest?.k === "file" && (!dest.path || el(dest)?.querySelector(".fileUnavailable:not([hidden])"))
      ? dest
      : createNode("file", point.x - 140, point.y - 70, [], uid);
  if (n !== dest) {
    if (!e) {
      while (B.nodes.some((o) => Math.abs(o.x - n.x) < 300 && Math.abs(o.y - n.y) < 200)) n.y += 250;
    }
    if (dest && (isGen(dest) || dest.k === "story")) {
      n.x = dest.x - 395;
      n.y = dest.y;
      while (B.nodes.some((o) => Math.abs(o.x - n.x) < 300 && Math.abs(o.y - n.y) < 200)) n.y += 250;
      dest.links.push(n.id);
    }
    B.nodes.push(n);
  }
  if (n === dest) mediaImports.supersede(dest);
  replaceFileMedia(n, a);
  selected = n.id;
  store.notify("put-asset");
  draw();
  if (!e) {
    if (innerWidth <= 760) {
      closeLib();
      fit();
    } else {
      const tile = vault.querySelector('[data-action="put-asset"][data-idx="' + i + '"]').getBoundingClientRect();
      placeNearControl(n, { x: tile.right, y: tile.top }, null);
    }
  }
  toast((n === dest ? "已重新关联 · " : "已添加到画布 · ") + a.name);
}

// ---------- Node Details & Parameter Editor ----------

const PARAM_LABELS = {
  size: "自定义尺寸 · 宽x高",
  extra_loras: "附加 LoRA",
  latent_upscaler: "原生潜空间放大模型",
  latent_upscaler_scale: "放大倍数",
  latent_upscaler_mode: "潜空间二采方式",
  latent_upscaler_size: "指定输出尺寸 · 宽x高",
  latent_upscaler_s1: "低分采样步数",
  latent_upscaler_s2: "放大后采样步数",
  latent_upscaler_denoise: "精修降噪强度",
  latent_upscaler_split_sigma: "分界噪声（可留空）",
  controlnet: "ControlNet 模型",
  control_media: "控制素材",
  shots: "多镜头 JSON",
  aspect: "画幅",
  mp: "像素 MP",
  megapixels: "分辨率",
  seconds: "时长（秒）",
  resolution: "输出短边（像素）",
  max_resolution: "最长边上限（0 不限）",
  batch_size: "每批帧数",
  temporal_overlap: "重叠帧",
  color_correction: "色彩校正",
  input_noise_scale: "输入噪声",
  latent_noise_scale: "潜空间噪声",
  lora: "LoRA 模型",
  cfg: "引导强度",
  target_mp: "目标 MP",
  out_name: "输出名称",
  shift: "偏移",
  no_upscale: "保持尺寸",
  checkpoint: "模型",
  sampler: "采样器",
  steps: "步数",
  seed: "随机种子",
  prompt_neg: "负面提示词",
  lora_strength: "LoRA 强度",
  vram_budget: "显存预算",
  frames: "帧数",
  first_frame_mode: "首帧模式",
  denoise: "降噪",
  video_submode: "视频模式",
  audio_mode: "音频模式",
  text_encoder: "文本编码器",
  gpu_limit: "显存限制",
  batch_count: "批量数量",
  extra_lora: "附加 LoRA",
};

const GROUP_NAMES = ["常用", "模型", "采样", "参考", "音频", "性能", "输出", "其他"];

function groupOf(k) {
  if (k === "size" || k.startsWith("latent_upscaler")) return 0;
  if (/^(aspect|seconds|steps|mp|frames|seed|cfg|sampler|denoise|video_submode|megapixels|resolution|batch_size|target_mp|prompt_neg|temporal_overlap|color_correction)$/.test(k)) return 0;
  if (/lora|checkpoint|encoder|adapter|image_vae/.test(k)) return 1;
  if (/audio/.test(k)) return 4;
  if (/ref|frame|mask|canvas|shot|role|guide/.test(k)) return 3;
  if (/gpu|quant|spark|cache|cuda|vram|attention|window/.test(k)) return 5;
  if (/out|upscal|crf|pix_fmt|batch|resolution/.test(k)) return 6;
  if (/shift|knots|noise|denoise|sampl/.test(k)) return 2;
  return 7;
}

function extraLoraPanelHtml(n) {
  const files = ["", ...(statusStore.studio.models?.available_loras || []).map((a) => a.filename)];
  return `<div class="wide multiLora" data-find="extra_loras 附加 LoRA"><label>附加 LoRA</label>${(n.p.extra_loras || [])
    .map(
      (a, i) =>
        `<select data-change="edit-lora" data-node="${n.id}" data-idx="${i}" data-prop="file">${optionsHtml(Object.fromEntries([...new Set([...files, a.file])].map((f) => [f, f || "选择模型"])), a.file)}</select><div class="row"><input aria-label="强度" type="number" step=".05" min="0" max="2" value="${esc(a.strength)}" data-change="edit-lora" data-node="${n.id}" data-idx="${i}" data-prop="strength"><select data-change="edit-lora" data-node="${n.id}" data-idx="${i}" data-prop="mode">${optionsHtml({ auto: "自动", branch: "分支", fold: "合并", ref: "参考" }, a.mode)}</select>${actionBtn("edit-lora-remove", "移除", "x", { node: n.id, idx: i })}</div>`,
    )
    .join("")}${actionBtn("edit-lora-add", "添加 LoRA", "plus", { node: n.id })}</div>`;
}

function editLora(id, i, field, value) {
  const n = get(id);
  if (!n) return;
  n.p.extra_loras ??= [];
  const a = n.p.extra_loras;
  if (field === "add") a.push({ file: "", strength: 1, mode: "auto" });
  else if (field === "remove") a.splice(i, 1);
  else a[i][field] = field === "strength" ? Math.min(2, Math.max(0, Number(value))) : value;
  store.notify("edit-lora");
  if (["add", "remove"].includes(field)) {
    const box = panel.querySelector(".multiLora");
    if (box) {
      box.outerHTML = extraLoraPanelHtml(n);
      icons();
    }
  }
}

function controlHtml(n, k, d) {
  if (k === "extra_loras") return extraLoraPanelHtml(n);
  const v = n.p[k] ?? d?.default ?? "";
  const type = d?.type || d?.anyOf?.[0]?.type || typeof v;
  const listKey = {
    checkpoint: "dit",
    lora: "loras",
    lora2: "loras",
    extra_lora: "loras",
    text_encoder: "text_encoders",
    image_vae: "image_vaes",
    dwd_adapter: "dwd_adapters",
    upscaler: "upscalers",
    latent_upscaler: "latent_upscalers",
    controlnet: "controlnets",
  }[k];
  const list = (listKey && statusStore.studio.models?.["available_" + listKey]) || [];
  let opts =
    d?.enum ||
    {
      latent_upscaler_mode: ["split", "refine", "upscale_only"],
      megapixels: n.k === "image" ? IMAGE_RESOLUTIONS : null,
      mp:
        n.k === "video"
          ? [
              ...(Object.keys(statusStore.studio.video_size_map || {}).length
                ? Object.keys(statusStore.studio.video_size_map)
                : DEFAULT_VIDEO_SIZE_KEYS),
              "custom",
            ]
          : null,
      video_submode: ["standard", "multiref", "fl2va", "inpaint", "shots"],
      audio_mode: ["generate", "forced", "custom_file", "none"],
      first_frame_mode: ["none", "ref", "first"],
      aspect: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      color_correction: ["lab", "none", "wavelet", "wavelet_adaptive", "hsv", "adain"],
    }[k];
  if (type === "boolean") opts = ["true", "false"];
  if (
    ["checkpoint", "lora", "lora2", "extra_lora", "text_encoder", "image_vae", "dwd_adapter"].includes(k) ||
    (["upscaler", "latent_upscaler", "controlnet"].includes(k) && list.length)
  ) {
    let defaults =
      {
        checkpoint: ["auto"],
        lora: ["auto", "none"],
        lora2: [""],
        extra_lora: ["none"],
        image_vae: ["auto", "off"],
        upscaler: ["off"],
        latent_upscaler: ["off"],
        controlnet: ["off"],
      }[k] || [""];
    if (isMie(n) && ["extra_lora", "lora"].includes(k)) defaults = ["none"];
    opts = [...defaults, ...list.map((x) => x.filename)];
  }
  const attrs = `aria-label="${esc(PARAM_LABELS[k] || k)}" data-key="${esc(k)}" data-change="set-val" data-node="${n.id}" data-field-key="${esc(k)}"`;
  return `<div data-find="${esc(k + " " + (PARAM_LABELS[k] || ""))}" class="${list.length || k.includes("prompt") ? "wide" : ""}"><label title="${esc(k)}">${esc(PARAM_LABELS[k] || k)}</label>${
    opts
      ? `<select ${attrs}>${["mp", "megapixels"].includes(k) ? "<button><selectedcontent></selectedcontent></button>" : ""}${[...new Set([v, ...opts])].map(x => `<option value="${esc(x)}" ${x == v ? "selected" : ""}>${pixelOption(n, k, x)}</option>`).join("")}</select>`
      : `<input ${attrs} type="${["integer", "number"].includes(type) ? "number" : "text"}" step="any" list="list-${k}" value="${esc(typeof v === "object" ? JSON.stringify(v) : v)}"><datalist id="list-${k}">${list.map((x) => `<option value="${esc(x.filename)}">`).join("")}</datalist>`
  }${pixelNote(n, k)}</div>`;
}

function editUIHtml(n) {
  const data = Object.entries(statusStore.schema[n.k] || n.p).filter(
    ([k]) => !["batch_count", "prompt", "ref_items", "ref_images"].includes(k),
  );
  const groups = GROUP_NAMES.map((label, i) => ({
    label,
    items: data.filter(([k]) => groupOf(k) === i),
  })).filter((g) => g.items.length);
  return `<div class="parambar"><input id="paramSearch" type="search" aria-label="查找参数" placeholder="查找参数 · 中文或英文" data-input="filter-fields"><button title="在画布展开参数组" data-action="expand-params">${icon("panels-top-left")}全部参数</button></div>
    <div class="tabs" role="group" aria-label="参数分类">${groups.map((g, i) => `<button data-action="select-group" data-idx="${i}">${g.label}</button>`).join("")}</div>
    <p id="noFields" role="status" hidden>没有匹配的参数，请换个关键词。</p>
    <div id="fields">${groups.map((g) => `<section><h3>${g.label}</h3><div class="params">${g.items.map(([k, d]) => controlHtml(n, k, d)).join("")}</div></section>`).join("")}</div>`;
}

function selectGroup(i) {
  const inp = $(".parambar input");
  if (inp) inp.value = "";
  $("#noFields").hidden = true;
  panel.querySelectorAll(".tabs button").forEach((x, j) => {
    x.classList.toggle("active", i === j);
    x.setAttribute("aria-pressed", String(i === j));
  });
  document.querySelectorAll("#fields section").forEach((x, j) => {
    x.hidden = !panel.classList.contains("expanded") && i !== j;
    x.querySelectorAll("[data-find]").forEach((f) => (f.hidden = false));
  });
  if ($("#fields")) $("#fields").scrollTop = 0;
}

function filterFields(v) {
  const query = v.trim().toLowerCase();
  if (!query) return selectGroup(0);
  panel.querySelectorAll(".tabs button").forEach(x => {
    x.classList.remove("active");
    x.setAttribute("aria-pressed", "false");
  });
  document.querySelectorAll("#fields section").forEach((s) => {
    s.querySelectorAll("[data-find]").forEach((f) => {
      f.hidden = !f.dataset.find.toLowerCase().includes(query);
    });
    s.hidden = !s.querySelector("[data-find]:not([hidden])");
  });
  $("#noFields").hidden = !!panel.querySelector("#fields section:not([hidden])");
  $("#fields").scrollTop = 0;
}

function expandParams() {
  const on = panel.classList.toggle("expanded");
  panel.querySelector(".pathway")?.remove();
  if (on) {
    const n = get(panel.dataset.node);
    const blocks = (arr, empty) =>
      arr.length
        ? arr
            .map((o) =>
              o.id === n.id
                ? `<b>${esc(names[o.k])}</b>`
                : `<button data-action="details-pathway" data-node="${o.id}" data-expand="${isGen(o) ? "1" : ""}">${esc(o.k === "file" ? fileTitle(o) : names[o.k])}</button>`,
            )
            .join("")
        : esc(empty);
    $(".parambar").insertAdjacentHTML(
      "afterend",
      `<div class="pathway"><div>${blocks(n.links.map((id) => get(id)).filter(Boolean), "输入")}</div>${icon("arrow-right")}${blocks([n])}${icon("arrow-right")}<div>${blocks(store.current.nodes.filter((o) => o.links.includes(n.id)), "生成结果")}</div></div>`,
    );
  }
  $(".parambar button").title = on ? "收回侧栏" : "在画布展开参数组";
  $(".parambar button").innerHTML = `${icon(on ? "panel-right" : "panels-top-left")}${on ? "收回侧栏" : "全部参数"}`;
  const query = $("#paramSearch").value;
  if (query) filterFields(query);
  else selectGroup(0);
  panel.scrollTop = 0;
  if (!on) revealNode(get(panel.dataset.node));
  icons();
}

function editorOpen(id = panel.dataset.node) {
  return !panel.hidden && panel.classList.contains("editor") && panel.dataset.node === id;
}

function canvasLane() {
  const gap = parseFloat(getComputedStyle(document.body).getPropertyValue("--space-5"));
  const tool = document.querySelector("nav");
  const toolbar = tool?.getBoundingClientRect();
  const vertical = toolbar && toolbar.height > toolbar.width;
  const left = Math.max(vault.hidden ? 0 : vault.getBoundingClientRect().right,
    vertical && tool.getAttribute("data-side") === "left" ? toolbar.right : 0) + gap;
  const right = Math.min(panel.hidden ? innerWidth : panel.getBoundingClientRect().left,
    vertical && tool.getAttribute("data-side") === "right" ? toolbar.left : innerWidth) - gap;
  return right > left ? { left, right } : { left: gap, right: innerWidth - gap };
}

let inspectorView;
function revealNode(n) {
  const card = el(n);
  if (!card || innerWidth <= 600) return;
  const { left, right } = canvasLane();
  const dx = inspectorPan(card.getBoundingClientRect(), left, right);
  if (!dx) return;

  const board = store.current;
  const { x, y, z } = board;
  const rects = board.nodes.map(item => el(item).getBoundingClientRect());
  const start = Math.min(...rects.map(r => r.left));
  const end = Math.max(...rects.map(r => r.right));
  const ratio = overviewScale(start, end, left, right, innerWidth);
  if (ratio < 1 && z * ratio >= 0.12) {
    board.x = left + (x - start) * ratio;
    board.y = y * ratio + view.clientHeight * (1 - ratio) / 2;
    board.z = z * ratio;
  } else {
    board.x += dx;
  }
  inspectorView = { board, x, y, z, shownX: board.x, shownY: board.y, shownZ: board.z };
  transform();
  lines();
}

function restoreInspectorView() {
  const saved = inspectorView;
  inspectorView = undefined;
  const board = store.current;
  if (!saved || saved.board !== board || board.x !== saved.shownX ||
      board.y !== saved.shownY || board.z !== saved.shownZ) return;
  Object.assign(board, { x: saved.x, y: saved.y, z: saved.z });
  transform();
  lines();
}

function openDetails(id, expanded = false) {
  const n = get(id);
  if (!n) return;
  details(id);
  if (isGen(n)) {
    selectNodes([id]);
    if (expanded) expandParams();
    else revealNode(n);
  }
  const close = panel.querySelector('[data-action="close-panel"]');
  if (close instanceof HTMLButtonElement) close.focus({ preventScroll: true });
}

function refreshTakeTray(n, first = currentTakeIndex(n) - 1) {
  const tray = panel.querySelector(".takeTray");
  if (!tray) return;
  const actions = panel.querySelector(".nodeTools .actions");
  const original = actions?.querySelector("a");
  if (!n.url) original?.remove();
  else if (original) original.setAttribute("href", n.url);
  else actions?.insertAdjacentHTML("afterbegin", originalLink(n));
  panel.querySelector(".takeFeedback").textContent = "";
  tray.innerHTML = takeTray(n, takeList(n), currentTakeIndex(n), { esc, icon }, first);
  icons();
}

panel.addEventListener("error", event => {
  const media = event.target;
  if (!(media instanceof Element) || !media.matches(".takeTray :is(img,video)")) return;
  media.replaceWith("无法预览");
}, true);

function takeBlocked(n) {
  return get(n.id) !== n || store.current.nodes.some(x => x.busy || x.job || x.submissionId || x.batch) || director.isBusy;
}

function applyVersion(n, index, reuse, fromPanel, first = undefined) {
  const feedback = message => {
    const status = fromPanel && editorOpen(n.id) && panel.querySelector(".takeFeedback");
    if (!status) return toast(message);
    status.textContent = message;
    status.scrollIntoView({ block: "nearest" });
  };
  if (takeBlocked(n)) return feedback("任务进行中，结束后可切换版本或复用参数");
  if (index < 0 || index >= takeCount(n) || !Number.isInteger(index)) return;
  if (!reuse && currentTakeIndex(n) === index) return;
  snapshot();
  if (reuse) Object.assign(n.p, takeSettings(resolveTake(n, index)));
  else {
    setTake(n, index);
    n.audit = takeVerdict(n, index);
    if (!n.failed && !n.cancelled) n.msg = n.audit || "当前版本 · " + (index + 1);
  }
  store.notify(reuse ? "reuse-take" : "select-take");
  draw();
  if (editorOpen(n.id)) {
    if (reuse) details(n.id);
    else refreshTakeTray(n, first);
  }
  const root = fromPanel && editorOpen(n.id) ? panel : el(n);
  const selector = first === undefined ? '[data-action="compare-takes"]' : '[data-action="select-take"][aria-pressed="true"]';
  const opener = root?.querySelector(selector);
  if (opener instanceof HTMLButtonElement) opener.focus({ preventScroll: !fromPanel });
  feedback((reuse ? "已复用第 " : "已切换到第 ") + (index + 1) + " 版" + (reuse ? "参数" : "") + " · 可撤销");
}

function closePanel() {
  historyRequest?.abort();
  panel.hidden = true;
  if (panel.querySelector(".serviceCheck")) $("#health").focus({ preventScroll: true });
  if (panel.classList.contains("boards")) $("#boards").focus({ preventScroll: true });
  if (panel.classList.contains("historyView")) historyOpener.focus({ preventScroll: true });
  if (panel.classList.contains("editor")) {
    restoreInspectorView();
    panel.querySelector(".takeTray")?.replaceChildren();
    const node = get(panel.dataset.node);
    const opener = el(node)?.querySelector('[data-action="details"]');
    if (opener instanceof HTMLButtonElement) opener.focus({ preventScroll: true });
  }
}

function details(id) {
  const n = get(id);
  if (!n) return;
  if (!editorOpen()) inspectorView = undefined;
  const k = n.k;
  show(
    isGen(n) ? "生成属性" : `${names[k]} · 细节`,
    (isGen(n)
      ? `<label class="workflow">工作流<select data-change="switch-kind" data-node="${id}">${optionsHtml(
          Object.fromEntries(Object.entries(names).slice(2).filter(([kind]) => !isSpecial(kind))),
          k,
        )}</select></label>`
      : "") +
      (isGen(n) ? editUIHtml(n) +
        '<section class="takeTray" aria-label="生成版本"></section>' +
        '<small class="takeFeedback" role="status"></small>' +
        '<details class="nodeTools"><summary>节点操作</summary>' : "") +
      '<div class="actions">' +
      (isGen(n) ? "" : originalLink(n)) +
      (k === "file" ? actionBtn("pick", "更换素材", "upload", { node: id }) : "") +
      (isGen(n)
        ? actionBtn("inspect", "查看当前请求与工作流", "braces", { node: id }) +
          `<details><summary>输入连接 · ${n.links.length}</summary>${n.links
            .map((x) => actionBtn("unlink", names[get(x)?.k] || x, "unlink", { node: id, ref: x }))
            .join("")}</details>` +
          (n.last ? `<details><summary>上次提交参数</summary><pre>${esc(JSON.stringify(n.last, null, 2))}</pre></details>` : "")
        : "") +
      (isGen(n) ? actionBtn("toggle-gate", "切换托管审核点", "user", { node: id }) : "") +
      actionBtn("remove", "删除节点", "trash-2", { node: id }) +
      "</div>" + (isGen(n) ? "</details>" : ""),
  );
  if (isGen(n)) {
    panel.dataset.node = id;
    panel.classList.add("editor");
    panel.querySelector(".title .sp").after(panel.querySelector(".workflow"));
    selectGroup(0);
    refreshTakeTray(n);
  }
}

async function inspectNode(id) {
  const n = get(id);
  const adapter = getAdapter(n.k);
  const payload = adapter.buildInput(n, get);
  const button = panel.querySelector('[data-action="inspect"]');
  if (!(button instanceof HTMLButtonElement) || button.disabled) return;
  const signature = JSON.stringify(payload);
  const current = () => button.isConnected && editorOpen(id) && get(id) === n;
  button.disabled = true;
  let res;
  try {
    res = await adapter.inspect(n, payload, { api, statusStore, prepareMedia });
  } catch (error) {
    if (current()) toast("暂时无法查看工作流，请检查服务后重试 · " + error.message);
    return;
  } finally {
    button.disabled = false;
  }
  if (!current()) return;
  if (JSON.stringify(adapter.buildInput(n, get)) !== signature) {
    return toast("参数已改变，请重新查看工作流");
  }
  show(
    "工作流详情",
    actionBtn("details", "返回参数", "arrow-left", { node: id }) +
      `<label>当前输入</label><pre>${esc(JSON.stringify(payload, null, 2))}</pre>` +
      `<label>${esc(res.title)}</label><pre>${esc(JSON.stringify(res.data, null, 2))}</pre>`,
  );
}

// ---------- History, Trash & Services ----------

let records = [];
let deletedItems = [];
let historyIssues = [];
let historyOpener = $('header [data-action="history-panel"]');

function showHistory(html) {
  show("生成历史", html);
  panel.classList.add("historyView");
  panel.classList.toggle("dockHistory", toolbar.contains(historyOpener));
}

let historyLimit = 24;
let historyRequest;
let queueFrame;

panel.addEventListener("error", event => {
  const media = event.target;
  if (!(media instanceof Element) || !media.matches(".historyView .take > .media")) return;
  const unavailable = document.createElement("div");
  unavailable.className = "historyUnavailable";
  unavailable.textContent = "无法预览，请检查素材和服务连接后刷新";
  media.replaceWith(unavailable);
}, true);

function updateHistoryJobs() {
  if (panel.hidden || !panel.classList.contains("historyView") || queueFrame) return;
  queueFrame = requestAnimationFrame(() => {
    queueFrame = null;
    const box = panel.querySelector(".historyJobs");
    if (!box || panel.hidden) return;
    const jobs = activeHistoryJobs(store.db.boards, names);
    const signature = JSON.stringify(jobs.map(j => [j.index, j.id, j.board, j.label]));
    if (box.dataset.keys !== signature) {
      if (box.dataset.keys && box.dataset.keys !== "[]" && !jobs.length && !historyIssues.length) {
        const notice = panel.querySelector(".historyNotice span");
        if (notice) notice.textContent = "任务状态已变化，刷新查看最新结果";
      } else if (jobs.length && !records.length && !historyIssues.length) {
        const notice = panel.querySelector(".historyNotice span");
        if (notice) notice.textContent = "任务结束后可刷新查看结果";
      }
      const rows = jobs.map(j =>
        `<button data-action="jump-job" data-arg="${j.index}" data-node="${esc(j.id)}"><span>${esc(j.board)} · ${esc(j.label)}</span><strong>${esc(j.status)}</strong></button>`,
      ).join("");
      box.innerHTML = jobs.length ? `<h3>进行中 · ${jobs.length}</h3>${rows}` : "";
      box.dataset.keys = signature;
    } else {
      box.querySelectorAll("strong").forEach((s, i) => {
        if (s.textContent !== jobs[i].status) s.textContent = jobs[i].status;
      });
    }
  });
}

function jumpToJob(index, id) {
  const target = store.db.boards[index]?.nodes.find(n => n.id === id);
  if (!target) return toast("未找到对应节点，请刷新历史");
  if (index !== store.db.index) {
    if (director.isBusy) return toast("请先结束当前画布的托管，再切换画布");
    changeBoard(index);
  } else closePanel();
  jump(target);
}

async function historyPanel(limit = 24, recycle = false) {
  closeLib(false);
  showHistory('<div class="historyJobs"></div><p role="status">正在读取生成记录…</p>');
  updateHistoryJobs();
  const request = new AbortController();
  historyRequest = request;
  const { signal } = request;
  try {
    const data = await loadHistory(url => api(url, undefined, "GET", fetch, signal),
      statusStore.mieProjects, signal);
    if (signal.aborted || panel.hidden || !panel.classList.contains("historyView")) return;
    historyRequest = null;
    records = data.records;
    deletedItems = data.trash;
    historyIssues = data.issues;
    paintHistory(limit, recycle && deletedItems !== null);
  } catch (error) {
    if (signal.aborted || panel.hidden) return;
    showHistory('<p role="alert">读取历史失败，请检查本地服务。</p>' +
      actionBtn("history-panel", "重新读取", "refresh-cw"));
    console.error(error);
  } finally {
    if (historyRequest === request) historyRequest = null;
  }
}

function paintHistory(limit = 24, recycle = false) {
  historyLimit = limit;
  const oldScroll = panel.scrollTop;
  const grid = readPref("historyMode") === "grid";
  const group = readPref("historyGroup") || "day";
  const toggle = deletedItems === null ? '<button disabled>回收区不可用</button>' :
    actionBtn("toggle-recycle", recycle ? "返回" : `回收区 ${deletedItems.length}`, "archive", { recycle: recycle ? "" : "1" });
  let html = recycle ? '<div class="histBack">' + toggle + '</div>' :
    `<div class="histBar"><select aria-label="历史布局" data-change="history-mode">${optionsHtml({ grid: "矩阵平铺", flow: "单列流式" }, grid ? "grid" : "flow")}</select><select aria-label="按时间分组" data-change="history-group">${optionsHtml({ day: "按天", month: "按月", year: "按年", all: "全部时间" }, group)}</select>${toggle}</div>`;
  if (!recycle) {
    html += '<div class="historyJobs"></div>';
    const message = historyIssues.length ? historyIssues.map(esc).join(" · ") :
      records.length ? `已读取 ${records.length} 条结果` : "还没有生成结果";
    html += `<div class="historyNotice ${historyIssues.length ? "incomplete" : ""}"><span role="status">${message}</span>` +
      actionBtn("reload-history", historyIssues.length ? "重试" : "刷新", "refresh-cw") + "</div>";
  }
  html += '<div class="historyActivity" role="status"></div>';
  let prev = "";
  if (recycle) {
    html +=
      deletedItems
        .map(
          (r, i) =>
            `<p>${esc(r.path.split(/[\\/]/).pop())}</p>${actionBtn("restore-asset", "恢复原文件", "undo", { idx: i })}`,
        )
        .join("") || "<p>回收区为空</p>";
  } else {
    records.slice(0, limit).forEach((r, i) => {
      const d = new Date(dateOf(r));
      const stamp = d.toLocaleDateString("sv-SE");
      const key = !dateOf(r)
        ? "时间未知"
        : group === "all"
          ? "全部"
          : stamp.slice(0, { day: 10, month: 7, year: 4 }[group]);
      if (prev !== key) {
        html += `${prev ? "</div>" : ""}<h3>${key}</h3><div class="historyItems">`;
        prev = key;
      }
      html += `<div class="take">${mediaHtml(r.url).replace("<video ", '<video preload="metadata" ').replace("<img ", '<img loading="lazy" ')}<small title="${esc(r.label)}">${dateOf(r) ? d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : ""}　${esc(r.label)}</small><div class="takeTools">${actionBtn("reuse-record", r.result ? "接重建" : "放入画布", "plus", { idx: i })}${r.text ? actionBtn("reuse-prompt", "提示词", "type", { idx: i }) : ""}${r.task ? `<button aria-label="复原为新画布" title="复原为新画布 · 含参数与参考素材" data-action="restore-take" data-idx="${i}">${icon("workflow")}</button>` : ""}<button title="删除到回收区" aria-label="删除到回收区" data-action="drop-asset" data-idx="${i}">${icon("trash-2")}</button></div></div>`;
    });
    if (prev) html += "</div>";
    if (records.length > limit) {
      html += actionBtn("more-history", `显示更多 · 共 ${records.length} 项`, "chevron-down");
    }
  }
  showHistory(html);
  panel.querySelector(recycle ? ".histBack button" : ".histBar select").focus({ preventScroll: true });
  panel.classList.toggle("matrix", grid && !recycle);
  syncHistoryActions();
  updateHistoryJobs();
  if (limit > 24) panel.scrollTop = oldScroll;
}

const historyActions = createHistoryActions(syncHistoryActions);

function syncHistoryActions() {
  const activity = panel.querySelector(".historyActivity");
  if (!activity || panel.hidden) return;
  activity.textContent = historyActions.messages().join(" · ");
  const tools = panel.querySelectorAll('[data-action="drop-asset"], [data-action="reuse-record"], [data-action="restore-asset"], [data-action="restore-take"]');
  for (const button of tools) {
    if (!(button instanceof HTMLButtonElement)) continue;
    const { action, idx } = button.dataset;
    const file = (action === "restore-asset" ? deletedItems : records)[idx];
    button.disabled = historyActions.busy(file) ||
      (action === "drop-asset" && (!file.path || deletedItems === null));
  }
}

function restoreTake(i) {
  return historyActions.run(records[i], "正在复原画布…", () => restoreTakeBoard(i));
}

async function restoreTakeBoard(i) {
  const r = records[i];
  let task;
  try {
    task = (await api("/t/api/history/" + encodeURIComponent(r.task))).task;
  } catch {
    return toast("暂时无法读取任务参数，请检查 Studio 连接后重试");
  }
  if (panel.hidden || !panel.classList.contains("historyView") || records[i] !== r || historyRequest) return;
  if (!task?.id || task.id !== r.task) return toast("任务编号与所选记录不符，请刷新历史");
  const p = structuredClone(task.params);
  if (!p || typeof p !== "object" || Array.isArray(p) ||
      (p.ref_items != null && !Array.isArray(p.ref_items)) ||
      (p.prompt != null && typeof p.prompt !== "string")) {
    return toast("任务参数不完整，未创建画布");
  }
  if (!["fl2va", "multiref", "standard"].includes(p.video_submode || "standard")) {
    return toast("这类任务请在原版 Studio 中复用");
  }
  const b = createBoard("video", uid, names);
  const [txt, file, v] = b.nodes;
  txt.text = p.prompt || r.text || "";
  const refs = (
    p.video_submode === "fl2va" ? [p.first_frame, p.last_frame] : p.ref_items || []
  ).filter(Boolean);
  if (refs.some((x) => typeof x !== "string" || !x.replaceAll("\\", "/").includes("/outputs/"))) {
    return toast("包含外部参考，请在原版 Studio 中复用");
  }
  if (p.video_submode === "fl2va" && p.last_frame && !p.first_frame) {
    return toast("仅尾帧任务请在 Studio 中复用");
  }
  for (const k of ["first_frame", "last_frame", "ref_items", "prompt", "out_name", "batch_count"]) {
    delete p[k];
  }
  v.p = p;
  if (p.seed === -1 && task.seed >= 0) v.p.seed = task.seed;
  if (v.p.mp === "2") v.p.mp = "2.0";
  v.url = r.url;
  v.path = r.path;
  v.msg = `历史成片 · ${Math.round(task.elapsed_sec || 0)} 秒`;
  v.last = task.params;
  v.completed = true;
  b.title = `${p.latent_upscaler_s1 ? `原生 ${p.latent_upscaler_s1}+${p.latent_upscaler_s2}` : "历史视频"} · ${String(r.time).slice(5, 16).replace("T", " ")}`;
  refs.forEach((path, j) => {
    const a = j ? createNode("file", file.x, file.y + 330 * j, [], uid) : file;
    a.path = path;
    a.url =
      STUDIO_ORIGIN +
      "/outputs/" +
      path
        .replaceAll("\\", "/")
        .split("/outputs/")
        .at(-1)
        .split("/")
        .map(encodeURIComponent)
        .join("/");
    if (j) {
      b.nodes.push(a);
      v.links.push(a.id);
    }
  });
  store.db.boards.push(b);
  changeBoard(store.db.boards.length - 1);
  fit();
}

function reuseRecord(i, asText = false) {
  const r = records[i];
  if (!asText && historyActions.busy(r)) return;
  const B = store.current;
  snapshot();
  const n = createNode(asText ? "text" : "file", Math.max(0, ...B.nodes.map((x) => x.x)) + 480, 0, [], uid);
  if (asText) n.text = r.text;
  else Object.assign(n, { url: r.url, path: r.path, result: r.result });
  B.nodes.push(n);
  if (!asText && n.result) B.nodes.push(createNode("hd", n.x + 445, 0, [n.id], uid));
  if (panel.classList.contains("dockHistory")) closePanel();
  store.notify("reuse");
  draw();
  fit();
}

async function dropAsset(i) {
  const r = records[i];
  const path = r?.path;
  if (!isBoardWriter() || saveFailed) return toast("请在已保存最新修改的画布页中管理文件");
  if (!path || typeof path !== "string") return toast("未找到原文件");
  if (deletedItems === null || historyActions.busy(r)) return;
  if (mediaPaths(store.db.boards).some(p => historyPath(p) === historyPath(path))) {
    return toast("画布仍在使用此文件，请先移除对应节点或结果");
  }
  if (!confirm(`将真实文件移入 Canvas 回收区？原生历史记录仍会保留，外部引用暂时失效。\n${path}`)) {
    return;
  }
  return historyActions.run(r, "正在移入回收区…", () => moveHistoryAsset({ path }));
}

function restoreAsset(i) {
  if (!isBoardWriter()) return toast("请在可保存的画布页中恢复文件");
  const file = deletedItems[i];
  return historyActions.run(file, "正在恢复原文件…", () => moveHistoryAsset({ restore: file.id }));
}

async function moveHistoryAsset(payload) {
  try {
    await prod("trash", payload);
  } catch {
    toast("暂时无法确认回收操作，请核对文件");
  }
  if (panel.hidden || !panel.classList.contains("historyView")) return;
  return historyPanel(historyLimit, !!panel.querySelector(".histBack"));
}

const refreshAll = visiblePoll(async () => {
  const { studio, health } = await statusStore.refreshAll();
  if (modelLabel && $(".modelHint") && !savingProvider) checkModel();
  store.current.nodes.forEach(syncPixels);
  const source = JSON.stringify([studio.version, studio.models, statusStore.schema]);
  queuePressure(source !== pressureSource);
  pressureSource = source;
  $("#health").innerHTML = `<span class="dot ${studio.version && health.ok ? "ok" : ""}"></span>服务${studio.version ? `<span class="version">${esc(studio.version)}</span>` : ""}`;
  renderCanvasHints();
  return !health.ok || !studio.version;
}, 15000);

async function syncServices() {
  await refreshAll();
  queuePressure(true);
}

async function retryBackend() {
  toast("正在重新检测本地服务…");
  await syncServices();
  renderCanvasHints();
  toast(
    statusStore.studio.version
      ? "Tela Studio 已连接"
      : "仍未检测到 Tela Studio · 请确认 17860 正在运行",
  );
}

function openSetup() {
  preferences();
  prefTab(3);
}

function paintServices() {
  if (panel.hidden || !panel.querySelector(".serviceCheck")) return;
  const { studio, health } = statusStore;
  const describe = info => info?.ok === false ? "未连接" :
    info?.version || (info?.ok ? "已连接" : "未连接");
  $("#studioState").textContent = describe(studio);
  $("#mieState").textContent = describe(health.engine);
  $("#comfyState").textContent = describe(health.comfy);
  const warnings = $("#serviceWarnings");
  warnings.textContent = health.warnings?.join("\n") || "";
  warnings.hidden = !warnings.textContent;
}

statusStore.subscribe(paintServices);

function servicesPanel() {
  const service = (label, id, href) =>
    `<div><dt><a target="_blank" rel="noopener" href="${href}">${label} ↗</a></dt><dd id="${id}"></dd></div>`;
  show(
    "本地服务",
    `<section class="serviceCheck">
      <strong>TelaCanvas <span id="canvasVersion"></span></strong>
      <small role="status" id="hostCheck">正在核对本机版本…</small>
      <dl>
        ${service("Tela Studio", "studioState", STUDIO_ORIGIN)}
        ${service("Mie 二阶段", "mieState", MIE_ORIGIN)}
        ${service("ComfyUI", "comfyState", "http://127.0.0.1:8191")}
        <div><dt>导演与剪辑</dt><dd id="directorState">检查中</dd></div>
      </dl>
      <p id="serviceWarnings" hidden></p>
      ${actionBtn("sync-services", "重新检查并同步模型", "refresh-cw")}
      ${actionBtn("guide-setup", "环境安装与诊断", "settings")}
    </section>`,
  );
  paintServices();
  panel.querySelector('[data-action="sync-services"]').focus({ preventScroll: true });
  const version = $("#canvasVersion");
  const note = $("#hostCheck");
  const state = $("#directorState");
  prod("book").then(() => { state.textContent = "已连接"; })
    .catch(() => { state.textContent = "无法读取工作手册"; });
  api("/canvas/identity?check=1").then(info => {
    if (info.app !== "TelaCanvas" || info.role !== "canvas" || !info.version) throw Error();
    version.textContent = info.version;
    note.textContent = info.update === false ? "画布程序版本一致" :
      info.update ? "本机文件已更改。请保存画布，等待任务完成后退出旧服务，再重新启动。" :
        "无法核对本机文件，请检查目录读取权限。";
    note.classList.toggle("attention", info.update !== false);
  }).catch(() => {
    note.textContent = "无法核对运行版本，请检查画布服务。";
    note.classList.add("attention");
  });
}

// ---------- Director Engine & Special Nodes (Story / Cut / Scene) ----------

function jump(n) {
  if (!n || !el(n)) return;
  const B = store.current;
  selectNodes([n.id]);
  const { left, right } = canvasLane();
  const card = el(n);
  B.z = Math.max(0.55, Math.min(1, (right - left) / card.offsetWidth, (view.clientHeight - 135) / card.offsetHeight));
  B.x = (left + right - card.offsetWidth * B.z) / 2 - n.x * B.z;
  B.y = 84 - n.y * B.z;
  transform();
  persistAndCheck();
}

function monitorBatch() {
  let bar = $("#batchStatus");
  const n = store.current.nodes.find((x) => x.batch);
  if (!n) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "batchStatus";
    document.body.append(bar);
  }
  const job = n.batch;
  const locked = director.lock?.n === n;
  const target = get(job.phase === "export" ? job.cut : job.output);
  bar.innerHTML = `<div class="workBtns">${actionBtn("jump", "回到创作", "clapperboard", { node: n.id })}${target ? actionBtn("jump", "查看当前", "focus", { node: target.id }) : ""}${locked ? "" : actionBtn("work", job.phase === "export" ? "批准导出" : job.wait ? "批准继续" : "继续任务", "check", { node: n.id, work: "continue" })}${actionBtn("work", "结束", "square", { node: n.id, work: "end" })}</div><small>${esc(n.note || "准备托管")}</small>`;
  icons();
}

function setNodeNote(n, text) {
  n.note = text;
  monitorBatch();
  const p = store.current.nodes.includes(n) && el(n)?.querySelector(".workNote");
  if (p) p.textContent = text;
  save();
  lines();
}

function paintScene(n) {
  const canvas = el(n)?.querySelector("canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const a = ((n.angle ?? 35) * Math.PI) / 180;
  const s = Math.sin(a);
  const c = Math.cos(a);
  ctx.clearRect(0, 0, 400, 232);
  const proj = ([x, y, z]) => [200 + 22 * (x * c - y * s), 151 + 10 * (x * s + y * c) - 20 * z];
  const faces = [];
  for (const [x, y, z, w, d, h] of n.boxes || BASE_SCENE_BOXES) {
    const pts = Array.from({ length: 8 }, (_, i) => [
      x + (i & 1 ? 0.5 : -0.5) * w,
      y + (i & 2 ? 0.5 : -0.5) * d,
      z + (i & 4 ? 0.5 : -0.5) * h,
    ]);
    for (const [i, f] of [
      [0, 1, 3, 2],
      [0, 1, 5, 4],
      [2, 3, 7, 6],
      [0, 2, 6, 4],
      [1, 3, 7, 5],
      [4, 5, 7, 6],
    ].entries()) {
      const p = f.map((j) => pts[j]);
      faces.push({
        p: p.map(proj),
        i,
        depth: p.reduce((sum, [px, py, pz]) => sum + px * s + py * c + pz * 0.5, 0),
      });
    }
  }
  faces
    .sort((x, y) => x.depth - y.depth)
    .forEach(({ p, i }) => {
      ctx.beginPath();
      p.forEach((pt) => ctx.lineTo(...pt));
      ctx.closePath();
      ctx.fillStyle = ["#555", "#888", "#888", "#aaa", "#aaa", "#ddd"][i];
      ctx.fill();
      ctx.strokeStyle = "#666";
      ctx.stroke();
    });
}

async function askDirector(instruction, text, path, story, split = false, signal = undefined) {
  const request = story ? prepRequest(story, get) : null;
  if (request?.extra) text += "\n" + request.extra;
  if (request?.refs.length) {
    instruction += "\n编号优先以备注中的「画布参考」为准。所有描述都以用户的实际画面为准。";
  }
  const cfg = await callTool("config");
  const cloud = !isLocalUrl(cfg.base);
  const issue = modelIssue(cfg);
  if (issue) throw Error(issue + "，请打开模型设置");
  if (
    (cloud || split) &&
    !confirm(
      (split ? "还没有分镜，将由 AI 生成分镜并拆成节点，不启动视频生成。\n" : "") +
        `向 ${cfg.base} 的 ${cfg.model} 发送本次创作文本和工作手册` +
        (story ? "、导演技能" : "") +
        (path
          ? "及三张视频抽帧"
          : request?.refs.length
            ? `、参考备注及 ${request.count} 张参考画面（含视频抽帧）`
            : "") +
        (cloud ? "？可能产生费用。" : "？"),
    )
  ) {
    throw Error("已取消模型调用");
  }
  const answer = await prod(
    "ai",
    {
      refs: request?.refs,
      ...cfg,
      instruction,
      text,
      path,
      consent: cloud,
    },
    undefined,
    signal,
  );
  return answer.text;
}

async function checkExport(cut, button) {
  const report = el(cut).querySelector(".exportCheck");
  const before = JSON.stringify(clipListWithTakes(cut, get));
  inspectedClips.set(report, before);
  report.textContent = "正在检查片段和可用空间…";
  button.disabled = true;
  try {
    const budget = await prod("budget", { clips: exportClips(cut, get) });
    if (report.isConnected && inspectedClips.get(report) === before) report.textContent = describeBudget(budget);
  } catch (error) {
    if (inspectedClips.get(report) === before) report.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function renderCut(n, check) {
  const clips = exportClips(n, get);
  const original = JSON.stringify(clipListWithTakes(n, get));
  setNodeNote(n, "正在合成…");
  const result = await prod("render", { clips });
  check();
  if (original !== JSON.stringify(clipListWithTakes(n, get))) {
    throw Error("时间线已变更，原剪辑已另存至 " + result.path + "，请按当前剪辑重新导出");
  }
  Object.assign(n, result);
  setNodeNote(n, "已导出 · 24 fps · MP4");
  draw();
}

function splitShotsOnCanvas(n) {
  const audit = storyAudit(n);
  if (audit.summary.errors) {
    const detail = audit.issues
      .filter((i) => i.level === "error")
      .slice(0, 4)
      .map(auditLine)
      .join("\n");
    if (
      !confirm(
        `本稿有 ${audit.summary.errors} 处硬性问题：\n${detail}\n\n仍要拆为镜头吗？`,
      )
    ) {
      openAudits.add(n.id);
      throw Error("已取消拆分，请先修正硬性问题");
    }
  }
  snapshot();
  const { pairs, existing, summary } = createShotNodes(store.current, n, get, uid);
  const voice = applyStoryVoice(n, pairs);
  if (voice) summary.voice = voice;
  draw();
  const measure = (node) => ({
    width: el(node)?.offsetWidth || 320,
    height: el(node)?.offsetHeight || 200,
  });
  placeShotPairs(n, pairs, existing, measure);
  for (const [s, v] of pairs) {
    for (const m of [s, v]) {
      const cardEl = el(m);
      if (cardEl) {
        cardEl.style.left = m.x + "px";
        cardEl.style.top = m.y + "px";
      }
    }
  }
  lines();
  save();
  return summary;
}

const director = new DirectorEngine({
  getBoard: () => store.current,
  uid,
  hasAnyBatchOrJob: () => store.db.boards.some((b) => b.nodes.some((a) => a.batch || a.job || a.submissionId || a.busy)),
  hasRunningJobs: () => store.hasRunningJobs(),
  confirm: (msg) => confirm(msg),
  toast,
  setNote: setNodeNote,
  draw,
  save,
  lines,
  jump,
  monitorBatch,
  updateNodeStatus: status,
  askDirector,
  extractFrame: (path, at) => prod("frame", { path, at }),
  runNode: async (id, checkBatch) => {
    const node = get(id);
    await runNode(id, store.current, "", checkBatch);
    // An older completed take can still be present when preflight failed.
    if (checkBatch && !node?.job) throw Error(node?.msg || "任务未提交");
  },
  renderCut,
  splitShots: splitShotsOnCanvas,
  focusNodes: (selectIds, fitList) => {
    selectNodes(selectIds);
    fitNodes(fitList);
  },
  downloadMarkdown: (n, content) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type: "text/markdown" }));
    a.download = `分镜-${n.id}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  createSceneFromBrief: (briefText) => {
    newWork("scene");
    store.current.nodes.at(-1).idea = briefText;
    store.notify("scene-from-brief");
    draw();
  },
  exportScene: (n) => prod("scene", { boxes: n.boxes || BASE_SCENE_BOXES }),
  suggestCutEdits: async (n, aiFn) => {
    const list = clipList(n).map((c, i) => ({
      index: i + 1,
      start: c.start,
      end: c.end || null,
      description: get(c.id)?.last?.prompt || get(c.id)?.shot || "",
    }));
    const edits = jsonAnswer(
      await aiFn(
        '根据剪辑指令重排和裁切。只返回 JSON 数组 [{"index":1,"start":0,"end":null}]，索引从1开始，单位秒，end 为 null 表示片尾。不得重复。',
        `${JSON.stringify(list)}\n${n.feedback || ""}`,
      ),
    );
    if (!validateClipEdits(list, edits)) throw Error("无效剪辑方案，已保留原时间线");
    snapshot();
    n.links = edits.map((e) => n.links[e.index - 1]);
    n.trims = Object.fromEntries(edits.map(({ start, end }, i) => [n.links[i], { start, end }]));
    setNodeNote(n, "已按建议更新，可预览或 Ctrl+Z 撤销");
    draw();
  },
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
});

function newWork(k) {
  panel.hidden = true;
  const B = store.current;
  const n = createNode(k, Math.max(0, ...B.nodes.map((a) => a.x)) + 650, 0, [], uid);
  snapshot();
  B.nodes.push(n);
  store.notify("new-work");
  draw();
  jump(n);
}

function existingVideos() {
  const B = store.current;
  const nodes = B.nodes.filter(
    (n) => n.k === "video" && n.links.some((i) => get(i)?.k === "text"),
  );
  if (!nodes.length) return toast("请先连接提示词和 Tela 视频节点");
  snapshot();
  newWork("story");
  const host = B.nodes.at(-1);
  host.shots = [];
  for (const [i, v] of nodes.entries()) {
    const promptNode = v.links.map((id) => get(id)).find((m) => m?.k === "text");
    const item = {
      id: uid(),
      video: v.id,
      shot: promptNode.shot || "镜头 " + (i + 1),
      source: promptNode.id,
    };
    host.targets ??= [];
    host.targets.push(item);
    host.shots.push(item.id);
  }
  host.note = "已接入已有视频节点。勾选后会重新生成，请先检查参数。";
  store.notify("existing-videos");
  draw();
  jump(host);
}

function directorHome() {
  const list = store.current.nodes.filter((n) => isSpecial(n.k));
  show(
    "导演台",
    `<div class="workBtns">${actionBtn("new-work", "新建创作", "plus", { arg: "story" })}${actionBtn("existing-videos", "接管已有视频", "workflow")}${actionBtn("new-work", "剪辑台", "scissors", { arg: "cut" })}${actionBtn("new-work", "场景", "box", { arg: "scene" })}</div><p>创作 → 分镜 → 生成 → 审片 → 剪辑</p>${list.map((n) => actionBtn("jump", `${names[n.k]} · ${(n.note || n.idea || n.id).slice(0, 26)}`, glyph[n.k], { node: n.id })).join("")}${actionBtn("open-provider-tab", "共用提示词模型", "settings")}${actionBtn("read-book", "托管工作手册", "book-open")}<p>托管只运行本次勾选的镜头。右键生成节点顶部可单独设审核点。运行期间保持当前画布打开。</p>`,
  );
}

async function reviewOne(id) {
  dismissChoices();
  const n = get(id);
  const path = n?.path;
  if (!path || n.job || n.submissionId || !n.url) return toast("请等待视频完成");
  if (director.isBusy || store.hasRunningJobs()) return toast("请等待当前任务完成");
  const goal = prompt("审片要求 · 将检查三张抽帧", n.last?.prompt || "核对主体、画面质量和构图");
  if (!goal) return;
  try {
    n.msg = "AI 抽帧审片中…";
    status(n);
    const report = await director.ports.askDirector(
      "根据三张按时间排序的抽帧给出通过、复用、返工或待审意见和理由。用中文，在一百字内。",
      goal,
      path,
    );
    if (get(id) !== n || path !== n.path) return;
    n.audit = report;
    setTakeVerdict(n, currentTakeIndex(n), report);
    n.msg = report;
    save();
  } catch (e) {
    n.msg = "请人工审核 · " + e.message;
  }
  if (get(id) === n) {
    status(n);
    lines();
  }
}

const tailFramePending = new Set();

async function takeTailFrame(id) {
  const board = store.current;
  const source = get(id);
  if (!source || source.k !== "video") return toast("只能从视频节点抽取尾帧");
  if (!source.path) return toast("该节点还没有可抽帧的视频");
  if (!isBoardWriter()) return toast("本页无法保存，请在原标签页操作");
  if (tailFramePending.has(id)) return toast("正在抽取尾帧，请稍候");
  const sourcePath = source.path;
  tailFramePending.add(id);
  toast("正在抽取尾帧（98%）…");
  let frame;
  try {
    frame = await prod("frame", { path: sourcePath, at: TAIL_FRAME_AT });
  } catch (error) {
    toast("抽帧失败：" + error.message);
    return;
  } finally {
    tailFramePending.delete(id);
  }
  if (!frame?.path) return toast("抽帧失败（无输出）");
  if (store.current !== board || !board.nodes.includes(source) || source.path !== sourcePath) {
    return toast("视频节点已变化，尾帧未加入画布");
  }
  if (!isBoardWriter()) return toast("本页无法保存，尾帧未加入画布");
  const reused = Boolean(findTailFrameAsset(board, frame.path));
  if (!reused) snapshot();
  const result = addTailFrameAsset(board, source, frame, uid);
  if (result.reused) {
    jump(result.node);
    return toast("画布中已有这条尾帧素材，已定位");
  }
  selected = result.node.id;
  save();
  draw();
  jump(result.node);
  toast("已抽尾帧为参考素材，可手动连线");
}

function focusClip(cut, index, selector) {
  const root = el(cut);
  const rows = root.querySelectorAll(".clipList .shotRow");
  const row = rows[Math.min(index, rows.length - 1)];
  const control = row?.querySelector(selector) || row?.querySelector("input") || root.querySelector("textarea");
  if (control instanceof HTMLElement) control.focus({ preventScroll: true });
}

function previewClip(id, i) {
  const n = get(id);
  const c = clipListWithTakes(n, get)[i];
  const pinned = takeRefOf(n, c?.id);
  if (pinned !== null && pinned !== c?.take) return toast("所选版本已失效，请重新选择");
  const u = c?.url;
  if (!u) return toast("上游还没有视频");
  let v = el(n).querySelector("video");
  if (!v) {
    el(n).querySelector(".timeline").insertAdjacentHTML("beforebegin", mediaHtml(u));
    v = el(n).querySelector("video");
  }
  if (!v) return toast("只支持视频");
  v.src = u;
  v.currentTime = c.start || 0;
  v.ontimeupdate = () => {
    if (c.end && v.currentTime >= c.end) v.pause();
  };
  v.play();
  lines();
}

// ---------- Central Delegated Event Dispatcher (Zero Inline Handlers!) ----------

document.addEventListener("click", (e) => {
  const label = e.target instanceof Element ? e.target.closest("label[for]") : null;
  const labeled = label instanceof HTMLLabelElement ? document.getElementById(label.htmlFor) : null;
  if (labeled instanceof HTMLSelectElement) {
    // A label click only focuses a select; open its picker as well so the
    // whole field tile behaves like the select itself.
    e.preventDefault();
    labeled.focus({ preventScroll: true });
    try {
      labeled.showPicker?.();
    } catch {}
    return;
  }
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const { action, arg, node: nodeId, ref, idx, work: workAct, skip, recycle, prop, expand } =
    btn.dataset;

  switch (action) {
    case "preferences": return preferences();
    case "toggle-boards": return toggleBoardsMenu();
    case "open-lib": return openLib();
    case "hardware": return hardwarePanel();
    case "director-home": return directorHome();
    case "history-panel":
      if (!panel.contains(btn)) {
        historyOpener = btn;
      }
      return historyPanel();
    case "services": return servicesPanel();
    case "insert-node":
    case "add": {
      const rect = btn.getBoundingClientRect();
      if (action === "insert-node") {
        nodePicker.hidePopover();
        addButton.focus({ preventScroll: true });
      }
      if (!panel.hidden && !editorOpen()) closePanel();
      return addNode(arg, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
        docked: action === "insert-node" || toolbar.contains(btn) });
    }
    case "undo": return undo();
    case "redo": return redo();
    case "actual-size": return zoomTo(1);
    case "layout": return layout();
    case "zoom": return zoom(Number(arg));
    case "fit": return fit();
    case "close-panel": return closePanel();
    case "close-dialog": btn.closest("dialog")?.close(); return;
    case "close-vault": return closeLib();
    case "change-board": return Number(arg) === store.db.index ? closePanel() : changeBoard(Number(arg));
    case "rename-board": return renameBoard();
    case "duplicate-board": return duplicateCurrentBoard();
    case "native-board": return openNativeBoard(arg);
    case "ref-board": return openRefBoard();
    case "create-board": return createNewBoard(arg);
    case "snapshots": panel.hidden = true; return snapshots.open();
    case "export-backup": return exportBackup();
    case "import-backup": panel.hidden = true; return $("#backupPicker")?.click();
    case "retry-save": return retrySave();
    case "reload-boards":
      if (confirm("重新载入会丢弃本页未保存的修改。已导出需要保留的内容吗？")) location.reload();
      return;
    case "page-takes": {
      const n = get(panel.dataset.node);
      if (!n) return;
      const pageButtons = '.takeTray [data-action="page-takes"]';
      const side = Array.from(panel.querySelectorAll(pageButtons)).indexOf(btn);
      refreshTakeTray(n, Number(idx));
      const pages = panel.querySelectorAll(pageButtons);
      const focus = pages[side]?.matches(":disabled") ? pages[1 - side] : pages[side];
      if (focus instanceof HTMLButtonElement) focus.focus({ preventScroll: true });
      return;
    }
    case "select-take": {
      const n = get(panel.dataset.node);
      const first = Number(panel.querySelector('[data-action="select-take"]')?.getAttribute("data-idx"));
      if (n) applyVersion(n, Number(idx), false, true, first);
      return;
    }
    case "compare-takes": {
      const n = get(nodeId);
      if (!n) return;
      const fromPanel = panel.contains(btn);
      return compareTakes(n, {
        mediaHtml, esc, labels: PARAM_LABELS,
        blocked: () => takeBlocked(n),
        apply: (index, reuse) => applyVersion(n, index, reuse, fromPanel),
      });
    }
    case "open-result": {
      const resultNode = get(nodeId);
      if (!resultNode?.url) return toast("这个节点还没有结果");
      window.open(resultNode.url, "_blank", "noopener");
      return;
    }
    case "guide-file": return pick();
    case "retry-import": return mediaImports.retry(Number(idx));
    case "dismiss-import": return mediaImports.dismiss(Number(idx));
    case "guide-setup": return openSetup();
    case "retry-backend": return retryBackend();
    case "dismiss-backend": backendHintDismissed = true; return renderCanvasHints();
    case "place-node": return placeNode(arg);
    case "pick": return pick(nodeId);
    case "reload-file": return reloadFile(nodeId);
    case "pick-from-menu": dismissChoices(); return pick(nodeId);
    case "run": return toggleNode(nodeId);
    case "recheck-job": return recheckJob(nodeId);
    case "job-history":
      historyOpener = $('header [data-action="history-panel"]');
      return historyPanel();
    case "clear-job": return stopTracking(get(nodeId));
    case "details": return openDetails(nodeId);
    case "details-from-menu": dismissChoices(); return openDetails(nodeId);
    case "details-pathway": return openDetails(nodeId, !!expand);
    case "node-actions": return nodeActions(btn, nodeId);
    case "duplicate-node": return duplicateNode(nodeId);
    case "remove": return removeNode(nodeId);
    case "remove-from-menu": dismissChoices(); return removeNode(nodeId);
    case "toggle-gate": {
      const n = get(nodeId);
      if (!n) return;
      n.gate = !n.gate;
      dismissChoices();
      status(n);
      lines();
      save();
      toast(n.gate ? "该节点完成后等待审核" : "已关闭此节点审核");
      return;
    }
    case "review-one": return reviewOne(nodeId);
    case "prompt-template": return promptTemplate(nodeId);
    case "six-part": return sixPartPrompt(nodeId);
    case "write-prompt": return writePrompt(nodeId);
    case "writer-model-settings": btn.closest("dialog")?.close(); preferences(); prefTab(1); return;
    case "tail-frame": return takeTailFrame(nodeId);
    case "branch-seedvr": selected = nodeId; return addNode("seedvr");
    case "inspect": return inspectNode(nodeId);
    case "unlink": {
      snapshot();
      const target = get(nodeId);
      if (target) target.links = target.links.filter((x) => x !== ref);
      store.notify("unlink");
      draw();
      return details(nodeId);
    }
    case "select-group": return selectGroup(Number(idx));
    case "expand-params": return expandParams();
    case "edit-lora-add": return editLora(nodeId, 0, "add");
    case "edit-lora-remove": return editLora(nodeId, Number(idx), "remove");
    case "pref-tab": return prefTab(Number(arg));
    case "open-models-tab": preferences(); return prefTab(2);
    case "open-provider-tab": preferences(); return prefTab(1);
    case "apply-palette": return applyPalette(arg);
    case "reset-paint": rememberPaint(); savePaint({}); return paintPanel();
    case "restore-paint": return restorePaint();
    case "export-theme": return saveThemeFile();
    case "trigger-import-theme": return $("#themeImportInput")?.click();
    case "paint-reset-key": return paintOne(prop, null);
    case "prefs-open-lib": closePrefs(); return openLib();
    case "prefs-ref-board": closePrefs(); return openRefBoard();
    case "prefs-studio-settings": closePrefs(); return studioPanel("settings");
    case "prefs-studio-models": closePrefs(); return studioPanel("models");
    case "prefs-memory": closePrefs(); return memoryPanel();
    case "prefs-services": closePrefs(); return servicesPanel();
    case "open-setup-tab": return prefTab(3);
    case "scan-local": return scanLocal();
    case "use-local": {
      const item = foundLocal[Number(idx)];
      if (item) {
        $("#provider").dataset.edited = "1";
        $("#modelURL").value = item.base;
        $("#modelName").value = item.model;
      }
      return;
    }
    case "save-provider": return saveProvider(false);
    case "save-provider-test": return saveProvider(true);
    case "memory-panel": return memoryPanel();
    case "release-memory": return releaseMemory(btn);
    case "enable-temp": prod("cpu", {}).then(() => toast("请在 Windows 授权窗口确认，随后等待读数")); return;
    case "float-stats-on": return floatStats(true);
    case "float-stats-off": return floatStats(false);
    case "lib-attach": return attachLibrary();
    case "lib-pick":
      btn.closest("dialog")?.close();
      return openLib({ pick: true });
    case "lib-read": return openLib(undefined, true);
    case "lib-refresh": return loadTree(true);
    case "activate-root": return activateRoot(Number(idx));
    case "detach-root": return detachRoot(Number(idx));
    case "new-folder": return newFolder();
    case "toggle-flat": allFiles = !allFiles; return listAssets();
    case "browse-root": return browse("");
    case "browse-up": return browse(folder.split("\\").slice(0, -1).join("\\"));
    case "put-asset": return putAsset(Number(idx));
    case "detach-link": return detachLibraryLink(Number(idx));
    case "list-assets": return listAssets(Number(skip));
    case "sync-services": {
      btn.disabled = true;
      return syncServices().then(() => {
        if (btn.isConnected && !panel.hidden) servicesPanel();
      }).finally(() => { btn.disabled = false; });
    }
    case "jump-job": return jumpToJob(Number(arg), nodeId);
    case "reload-history": return historyPanel(historyLimit);
    case "toggle-recycle": return paintHistory(24, Boolean(recycle));
    case "more-history": return paintHistory(historyLimit + 24);
    case "reuse-record": return reuseRecord(Number(idx), false);
    case "reuse-prompt": return reuseRecord(Number(idx), true);
    case "restore-take": return restoreTake(Number(idx));
    case "drop-asset": return dropAsset(Number(idx));
    case "restore-asset": return restoreAsset(Number(idx));
    case "new-work": return newWork(arg);
    case "existing-videos": return existingVideos();
    case "read-book":
      prod("book").then((r) => show("托管工作手册", `<pre>${esc(r.text)}</pre>`));
      return;
    case "jump": return jump(get(nodeId));
    case "check-export": return checkExport(get(nodeId), btn);
    case "work": return director.execute(nodeId, workAct, arg);
    case "voice-measure": {
      const n = get(nodeId);
      return n ? withNote(n, "测时长", () => measureVoice(n)) : undefined;
    }
    case "subtitle-gen": {
      const n = get(nodeId);
      if (!n) return;
      const found = cutTimeline(n);
      if (!found) return toast("未找到配音时长，请先在上游创作节点的配音表「测时长」");
      snapshot();
      n.subCues = cuesFromTimeline(found.timeline);
      n.subPath = "";
      n.subUrl = "";
      store.notify("subtitle-gen");
      draw();
      toast(`已生成 ${n.subCues.length} 条字幕`);
      return;
    }
    case "subtitle-export": {
      const n = get(nodeId);
      return n ? withNote(n, "导出字幕", () => exportSubtitle(n)) : undefined;
    }
    case "sub-cue-remove": {
      const n = get(nodeId);
      if (!n) return;
      snapshot();
      const cues = cutCues(n).map((cue) => ({ ...cue }));
      cues.splice(Number(idx), 1);
      n.subCues = cues;
      n.subPath = "";
      n.subUrl = "";
      store.notify("sub-cue-remove");
      return draw();
    }
    case "mix-export": {
      const n = get(nodeId);
      return n ? withNote(n, "混音", () => mixCut(n)) : undefined;
    }
    case "story-audit": {
      const n = get(nodeId);
      if (!n) return;
      if (openAudits.has(n.id)) openAudits.delete(n.id);
      else openAudits.add(n.id);
      return draw();
    }
    case "tab-prep": {
      const n = get(nodeId);
      if (!n) return;
      n.prepTab = arg;
      el(n).querySelectorAll("[data-prep]").forEach((x) => {
        x.hidden = x.dataset.prep !== arg;
      });
      el(n).querySelectorAll("[data-tab]").forEach((x) => {
        x.setAttribute("aria-pressed", String(x.dataset.tab === arg));
      });
      save();
      lines();
      return;
    }
    case "unref-story": {
      const n = get(nodeId);
      if (!n) return;
      snapshot();
      n.links = n.links.filter((x) => x !== ref);
      store.notify("unref");
      return draw();
    }
    case "prioritize": {
      const n = get(nodeId);
      const i = Number(idx);
      if (n.batch && !n.batch.selecting) return toast("队列已锁定，请结束托管后调整");
      const a = childrenOf(n, get).map((x) => x.id);
      if (i) {
        snapshot();
        a.splice(i - 1, 0, ...a.splice(i, 1));
        n.shots = a;
        store.notify("prioritize");
        draw();
      }
      return;
    }
    case "preview-clip": return previewClip(nodeId, Number(idx));
    case "move-clip": {
      const i = Number(idx);
      if (!i) return;
      snapshot();
      const n = get(nodeId);
      n.links.splice(i - 1, 0, ...n.links.splice(i, 1));
      store.notify("move-clip");
      draw();
      return focusClip(n, i - 1, '[data-action="move-clip"]:enabled');
    }
    case "remove-clip": {
      snapshot();
      const n = get(nodeId);
      n.links.splice(Number(idx), 1);
      store.notify("remove-clip");
      draw();
      return focusClip(n, Number(idx), '[data-action="preview-clip"]');
    }
  }
});

document.addEventListener("dblclick", (e) => {
  const grip = e.target.closest("[data-resize]");
  if (grip) {
    e.stopPropagation();
    resetNodeSize(grip);
  }
});

document.addEventListener("change", async (e) => {
  const target = e.target.closest("[data-change]");
  if (!target) return;
  const { change, node: nodeId, fieldKey, from, prop, idx, ref, shot } = target.dataset;

  switch (change) {
    case "set-val": return setVal(nodeId, fieldKey, target.value);
    case "switch-kind": return switchKind(nodeId, target.value);
    case "order-pic": {
      snapshot();
      if (reorderPicture(store.current, nodeId, Number(from), Number(target.value))) {
        store.notify("order-pic");
        draw();
        toast("图像顺序已更新，提示词中的编号对应新顺序");
      } else {
        store.discardSnapshot();
      }
      return;
    }
    case "node-auto": {
      const n = get(nodeId);
      if (n) n.auto = target.value === "auto";
      save();
      return;
    }
    case "node-bool": {
      const n = get(nodeId);
      if (n) n[prop] = target.checked;
      save();
      return;
    }
    case "carry-ref": {
      const n = get(nodeId);
      if (!n) return;
      n.carry ??= {};
      if (prop === "role" || prop === "view") {
        n.carry[ref] = {
          ...(normalizeCarry(n.carry[ref]) || { role: "通用", view: "" }),
          [prop]: target.value,
        };
        const row = target.closest(".prepRef");
        const box = row?.querySelector('input[type="checkbox"][data-change="carry-ref"]');
        if (box) box.checked = true;
      } else if (target.checked) {
        n.carry[ref] = normalizeCarry(n.carry[ref]) || { role: "通用", view: "" };
      } else {
        delete n.carry[ref];
      }
      save();
      return;
    }
    case "shot-skip": {
      const rec = shotRecord(get(nodeId), shot, get);
      if (rec) {
        rec.skip = !target.checked;
        save();
      }
      return;
    }
    case "story-version": {
      if (target.value === "") return;
      const n = get(nodeId);
      const val = n.versions[Number(target.value)];
      target.value = "";
      snapshot();
      const key = parseShots(val, false).length ? "md" : "script";
      n[key] = val;
      n.prepTab = key;
      store.notify("version");
      return draw();
    }
    case "load-md": {
      const n = get(nodeId);
      const file = target.files?.[0];
      if (!file || file.size > 150000) return toast("请选择小于 150 KB 的文本");
      const text = await file.text();
      if (get(nodeId) === n) {
        snapshot();
        parseMarkdownImport(n, text);
        store.notify("load-md");
        draw();
      }
      target.value = "";
      return;
    }
    case "trim-clip": {
      snapshot();
      const n = get(nodeId);
      const a = n.links[Number(idx)];
      n.trims ??= {};
      n.trims[a] ??= {};
      n.trims[a][prop] = target.value === "" ? null : Number(target.value);
      store.notify("trim-clip");
      return syncClipTrims(el(n), n);
    }
    case "take-ref": {
      const n = get(nodeId);
      const src = get(ref);
      if (!n || !takeCount(src)) return;
      snapshot();
      n.takeRefs ??= {};
      n.takeRefs[ref] = Number(target.value);
      store.notify("take-ref");
      draw();
      return focusClip(n, n.links.indexOf(ref), ".takePick");
    }
    case "sub-cue": {
      snapshot();
      const n = get(nodeId);
      if (!n) return;
      const cues = cutCues(n).map((cue) => ({ ...cue }));
      const cue = cues[Number(idx)];
      if (!cue) return;
      cue[prop] = prop === "text" ? target.value : Number(target.value);
      n.subCues = cues;
      n.subPath = "";
      n.subUrl = "";
      save();
      return;
    }
    case "mix-bgm": {
      const n = get(nodeId);
      if (n) {
        n.bgmPath = target.value;
        save();
      }
      return;
    }
    case "edit-lora": return editLora(nodeId, Number(idx), prop, target.value);
    case "set-theme": return setTheme(target.value);
    case "toggle-art": rootUI.dataset.art = localStorage.telaArt = target.checked ? "on" : "off"; return;
    case "dock-side": localStorage.telaDock = target.value; return dockToolbar(target.value);
    case "grab-mode": writePref("grabMode", target.value); return draw();
    case "bg-mode": return background(target.value);
    case "paint-one": return paintOne(prop, target.value);
    case "paint-hex": {
      if (/^#?[0-9a-f]{6}$/i.test(target.value)) {
        paintOne(prop, "#" + target.value.replace("#", ""));
      }
      target.value = sampleColors()[prop].toUpperCase();
      return;
    }
    case "import-theme": {
      await loadThemeFile(target.files?.[0]);
      target.value = "";
      return;
    }
    case "import-backup": {
      await importBackup(target.files?.[0]);
      target.value = "";
      return;
    }
    case "source-changed": return sourceChanged();
    case "lib-kind": return listAssets();
    case "history-mode": writePref("historyMode", target.value); return paintHistory(historyLimit);
    case "history-group": writePref("historyGroup", target.value); return paintHistory(historyLimit);
  }
});

document.addEventListener("input", (e) => {
  const target = e.target.closest("[data-input]");
  if (!target) return;
  const { input: kind, node: nodeId, prop, ref, unit } = target.dataset;

  switch (kind) {
    case "node-prop": {
      const n = get(nodeId);
      if (n) {
        n[prop] = target.value;
        save();
      }
      return;
    }
    case "ref-note": {
      const n = get(nodeId);
      if (n) {
        n.notes ??= {};
        n.notes[ref] = target.value;
        save();
      }
      return;
    }
    case "scene-angle": {
      const n = get(nodeId);
      if (n) {
        n.angle = Number(target.value);
        paintScene(n);
        save();
      }
      return;
    }
    case "filter-fields": return filterFields(target.value);
    case "font-size": return fontSize(target.value);
    case "paint-slider":
      if (target.previousElementSibling) {
        target.previousElementSibling.value = target.value + (unit || "");
      }
      return paintOne(prop, Number(target.value));
    case "paint-color": return paintOne(prop, target.value);
    case "lib-query": return listAssets();
  }
});

document.addEventListener("dragstart", (e) => {
  const assetEl = e.target.closest("[data-drag-asset]");
  if (assetEl) {
    e.dataTransfer.setData("application/x-tela", assetEl.dataset.dragAsset);
  }
});

document.addEventListener(
  "mouseenter",
  (e) => {
    if (e.target.matches?.("video[data-hover-play]")) {
      e.target.play().catch(() => {});
    }
  },
  true,
);

document.addEventListener(
  "mouseleave",
  (e) => {
    if (e.target.matches?.("video[data-hover-play]")) {
      e.target.pause();
    }
  },
  true,
);

// ---------- Boot & Narrow Public Facade ----------

fontSize(readPref("telaSize", 16));
background(readPref("background", "dots"));
let repairedLegacy = false;
for (const b of store.db.boards) {
  if (repairLegacyBoard(b)) repairedLegacy = true;
}
if (repairedLegacy) persistBoard();
// 读档损坏：先挂恢复面板，界面照常渲染但写入一律被保护拦截。
if (archive.protected) ensureRecovery();
else if (paused) showWritePause();

const workObserver = new ResizeObserver((entries) => {
  if (view.classList.contains("navigating")) return;
  applyMinimums(entries.map(entry => entry.target).filter(target => target.isConnected));
  for (const entry of entries) {
    const card = entry.target;
    if (card instanceof HTMLElement) {
      card.style.containIntrinsicHeight = entry.contentRect.height + "px";
    }
  }
  if (!drag) requestAnimationFrame(lines);
});
const renderCards = createCardRenderer($("#cards"), workObserver);

// Single narrow public seam (zero global function pollution).
window.telaCanvas = {
  getBoard: () => store.current,
  getNode: (id) => get(id),
  setNodes: (nodes) => {
    store.current.nodes = nodes;
  },
  createNode: (k, x, y, links) => createNode(k, x, y, links, uid),
  uid,
  names,
  palettes: PALETTES,
  draw,
  fit,
  layout,
  undo,
  redo,
  save,
  setVal,
  applyPalette,
  setTheme,
  sampleColors,
  preferences,
  prefTab,
  existingVideos,
  parseShots,
  remember: rememberStoryboard,
  work: (id, action, arg) => director.execute(id, action, arg),
  setDirectorPorts: (overrides) => Object.assign(director.ports, overrides),
  getElement: (n) => el(n),
  statusStore,
  storage: {
    status: () => ({
      load: loadStatus,
      protected: Boolean(archive.protected),
      blocked: saveBlocked || Boolean(paused),
      paused,
      failed: saveFailed,
      blockedWrites,
      tempBoards: store.db.boards.filter((b) => b.temp).length,
    }),
    retry: retrySave,
    reload: reloadArchive,
    tempBoard: openTempCanvas,
    exportRaw: () => archive.exportRaw(),
  },
};

draw();
if (needsInitialFit.delete(store.current)) fit();
// 启动期默认适配不算用户改动，避免保护态误报「有改动尚未写入」。
blockedWrites = 0;
booted = true;
refreshAll();
pollMetrics();
jobLoop.start();
repairPaths().catch(() => toast("目录服务未连接，请重新双击启动画布"));
if (readPref("telaPendingModels")) setupView.pollModels();
renderSaveState();
