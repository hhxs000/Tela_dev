// TelaCanvas ESM View & Wiring Layer.
// Zero inline event handlers, zero global window function leaks.
// All pure graph math, engine adapters, and director batch logic live in deep modules.

import * as glass from "../vendor/liquid.js";
import {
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
  visiblePoll,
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
  formatPixels,
  imagesForNode,
  insertionPoint,
  pictureIndex,
  connectionRule,
  isGen,
  isSpecial,
  normalizePromptTags,
  reorderPicture,
  repairLegacyBoard,
  storyStrictOf,
  toggleConnection,
} from "./board-graph.js";
import {
  DirectorEngine,
  PREP_TABS,
  SHOT_SECONDS,
  STORY_SKILL,
  backfillMaterialNode,
  childrenOf,
  createShotNodes,
  createShotVideoNodes,
  parseMarkdownImport,
  parseShots,
  placeShotPairs,
  planLongVideo,
  prepRequest,
  referenceList,
  rememberStoryboard,
  shotRecord,
  shotSource,
  storyboardBriefing,
} from "./director.js";
import {
  auditLine,
  auditShots,
  detectSceneId,
  normalizeCarry,
  parseCast,
  parseScenes,
  shotAnchorLine,
} from "./consistency.js";
import {
  EXPAND_INSTRUCTION,
  STRUCTURE_INSTRUCTION,
  checkExpand,
  parseExpand,
} from "./prompts.js";
import {
  checkSixPart,
  lintSlop,
  promptEntities,
  slopSummary,
} from "./slop.js";
import {
  initialWriterFlow,
  writerCanApply,
  writerCanChain,
  writerDirty,
  writerEvent,
} from "./writer-flow.js";
import {
  ASSET_CATEGORIES,
  ASSET_ROLES,
  ASSET_STATES,
  ASSET_STATE_FILTERS,
  assetBadges,
  assetCategoryOf,
  assetRecord,
  buildMaterialIndex,
  canKeepAsset,
  countAssets,
  demoAssets,
  filterAssets,
  formatBytes,
  formatMaterials,
  groupAssets,
  keepErrorMessage,
  keepHintOf,
  keepSummaryOf,
  leaseLabel,
  materialUsesOf,
  normalizeAssetCard,
  resolveShotMaterials,
  serializeAssetCards,
  targetDirOf,
} from "./materials.js";
import {
  centerPosition,
  fitScale,
  formatZoom,
  panBy,
  stepIndex,
  zoomAtPoint,
} from "./zoom-view.js";
import {
  ensureMaterialNode,
  ensureReferenceNode,
  libraryMaterialEntry,
  materialGaps,
  mergeMaterialIndex,
  tempMaterialEntry,
} from "./material-gaps.js";
import {
  DESK_MANUAL,
  DESK_MATERIALS,
  beginScriptEdit,
  cancelScriptEdit,
  deskStarted,
  detachScriptCard,
  dockScriptCard,
  isDeskStory,
  overlapRatio,
  saveScriptDraft,
  scriptNodeOf,
  scriptStoryOf,
} from "./creation-desk.js";
import {
  SCRIPT_BLOCK_LABELS,
  SCRIPT_BLOCK_TYPES,
  SCRIPT_LANGUAGES,
  addScriptBlock,
  detectLanguage,
  ensureScriptScene,
  moveScriptBlock,
  parseScriptText,
  removeScriptBlock,
  scriptDocOf,
  setScriptBlockType,
} from "./script-doc.js";
import {
  applyCameraPreset,
  boxesFromSceneDoc,
  sceneDocFromNode,
  sceneShotForTarget,
  validateSceneDoc,
} from "./scene-doc.js";
import { runSceneAi, sceneAiRefs, sceneContextText } from "./scene-ai.js";
import { SCENE_LIMITS, SCENE_PALETTE } from "./scene-standards.js";
import { paintSceneCanvas } from "./scene-view.js";
import {
  SHOT_ASPECTS,
  SHOT_MODE_OPTIONS,
  SHOT_REF_KINDS,
  SHOT_STATUS,
  linkShotNodes,
  parseStoryboard,
  patchStoryboard,
} from "./storyboard.js";
import {
  COLLECTION_KIND,
  PORT_LIMIT,
  applyShotToNode,
  assignPort,
  collectionPorts,
  createCollection,
  detachPort,
  findCollection,
  isCollection,
  portTargets,
  setPortCount,
  syncCollection,
} from "./collection.js";
import {
  WORKFLOW_GROUPS,
  workflowForKind,
  workflowForNode,
  workflowForRestore,
  workflowGroup,
  workflowHint,
  workflowPayloadFields,
  workflowRestoreStripFields,
  workflowTitle,
} from "./workflows.js";
import { createPostProduction } from "./post-production.js";
import {
  clipListWithTakes,
  completedTake,
  currentTakeIndex,
  pushTake,
  resolveTake,
  switchTakeStack,
  takeCount,
  takeList,
  takeRefOf,
  takeVerdict,
} from "./takes.js";
import { compareTakes } from "./take-compare.js";
import { IMAGE_RESOLUTIONS, PARAM_LABELS, createInspectorController, quickValue } from "./inspector.js";
import {
  EngineStatusStore,
  estimateLocalPressure,
  getAdapter,
  serviceLight,
  validateUpstreamReady,
} from "./engines.js";
import { createSetupView } from "./setup-view.js";
import {
  BoardArchive,
  LOAD_STATUS,
  MEDIA_FIELDS,
  acquireBoardWriter,
  createBlockedStorage,
  createBoardSession,
  createBackup,
  mediaPaths,
  parseBackup,
  pauseMessages,
  saveLabel,
} from "./persistence.js";
import { createWireRenderer } from "./wires.js";
import { createMediaImports, linkImportedFile, replaceFileMedia } from "./media-import.js";
import { activeHistoryJobs, createHistoryActions, historyDate as dateOf, historyPath, loadHistory } from "./history.js";
import { createJobController, jobFeedback } from "./job-lifecycle.js";
import { createWhiteboxRecipeRunner } from "./whitebox-recipe.js";
import {
  WHITEBOX_ROLE_LABELS,
  clearWhiteboxNodeRunState,
  isWhiteboxArtifact,
  materializeWhiteboxRun,
  reconcileWhiteboxRuns,
  removeWhiteboxNodeArtifacts,
  staleWhiteboxLinks,
  stripWhiteboxArtifactLinks,
  updateWhiteboxLinks,
  whiteboxArtifacts,
  whiteboxLatestRun,
  whiteboxPortsHtml,
  whiteboxVersionLabel,
} from "./whitebox-graph.js";
import { createCardRenderer, createIconRenderer } from "./card-renderer.js";
import { createLibraryController, createProviderController } from "./panel-controllers.js";
import { createSnapshotPanel } from "./snapshots.js";
import { mountRecoveryUI } from "./board-recovery-ui.js";
import { createWhiteboxUi } from "./whitebox-ui.js";
import { TAIL_FRAME_AT, addTailFrameAsset, findTailFrameAsset } from "./frame-assets.js";
import {
  builtinTemplateCatalog,
  searchPromptTemplates,
  templateText,
  templatesForTarget,
} from "./prompt-templates.js";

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
const lucide = /** @type {any} */ (window).lucide;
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
  glass.disposeControls(elToast);
  elToast.textContent = msg;
  elToast.hidden = false;
  glass.enhanceToast(elToast);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    glass.disposeControls(elToast);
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
const archive = new BoardArchive(boardStorage);
const initialDb = archive.status === LOAD_STATUS.VALID ? archive.db : null;
const store = new BoardStore(initialDb);
const needsInitialFit = new WeakSet(initialDb ? [] : store.db.boards);
const get = (id) => store.getNode(id);
const el = (n) => (n ? document.getElementById(n.id) : null);

let selected = null;
let marked = new Set();
/** @type {any} */
let drag = null;
let temp = null;
let pendingMenu = null;
let gestureId = null;

let recoveryUI = null;
const snapshots = createSnapshotPanel({
  api,
  modalStart,
  actionBtn,
  toast,
  appendBackup,
  isBoardWriter: () => session.isWriter(),
  getDb: () => session.payload(),
});

const currentIsTemp = () => Boolean(store.current?.temp);

const session = createBoardSession({
  storage: boardStorage,
  safeStorage,
  writer,
  archive,
  getDb: () => store.db,
  isCurrentTemp: currentIsTemp,
  onBeforeSave: () => updateHistoryJobs(),
  onRenderState: (error) => renderSaveState(error),
  onPause: () => showWritePause(),
  onScheduleSnapshot: () => snapshots.schedule(),
  onWarn: (message) => toast(message),
});

const archivePayload = () => session.payload();
const isBoardWriter = () => session.isWriter();
const persistBoard = () => session.save();

function renderSaveState(error) {
  const box = $("#saved");
  if (!box) return;
  const st = session.state;
  if (st.paused && !archive.protected) {
    box.dataset.state = "paused";
    box.textContent = "本页未保存";
    box.title = pauseMessages[st.paused][0] + " · 点击查看选项";
    return;
  }
  const onTemp = currentIsTemp();
  box.dataset.state = st.saveBlocked ? "blocked" : onTemp ? "temp" : st.saveFailed ? "failed" : "saved";
  const text = st.saveBlocked
    ? "保护模式 · 未写入"
    : onTemp
      ? "临时画布 · 未写入"
      : st.saveFailed
        ? "未保存 · 重试"
        : saveLabel(st.lastSavedAt);
  if (box.textContent !== text) box.textContent = text;
  box.title = st.saveBlocked
    ? "本地存档无法读取，已暂停自动保存以保护原始数据；点此打开恢复选项"
    : st.saveFailed
      ? `本地保存失败${error?.message ? "：" + error.message : ""}。编辑仍在当前页面，可重试或在画板菜单导出 JSON 备份。`
      : "画布保存在当前浏览器，导出备份不包含媒体文件";
  syncRecovery();
}

function showWritePause() {
  const st = session.state;
  const [title, message] = pauseMessages[st.paused];
  const conflict = st.conflictInfo
    ? '<p>本页读取的是第 ' + (st.conflictInfo.revision || 0) + ' 版，本地存档已推进到第 ' +
      (st.conflictInfo.latestRevision || 0) + ' 版' +
      (st.conflictInfo.behind ? '（本页版本落后）' : '（本地存档不是本页读取的版本）') +
      (st.conflictInfo.preserved
        ? '。本页内容已另存为冲突副本，关闭本页也不会丢；建议先导出本页，再重新载入最新画布。'
        : '。本页内容只在内存中，建议先导出本页，再重新载入最新画布的版本。') +
      '</p>'
    : "";
  modalStart("archiveDialog", title,
    '<p>' + message + '</p>' + conflict + '<div class="archiveActions">' +
    actionBtn("export-backup", "导出本页", "download") +
    actionBtn("close-dialog", "仅在本页编辑", "pencil") +
    actionBtn("reload-boards", "重新载入", "refresh-cw") + '</div>');
}

window.addEventListener("storage", (event) => session.handleStorageEvent(event));

function retrySave() {
  const st = session.state;
  if (st.paused && !archive.protected) return showWritePause();
  if (st.saveBlocked || archive.protected) {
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
  const st = session.state;
  const copy = PROTECTION_TEXT[st.loadStatus] || {
    title: "存档状态异常",
    message: "本地存档当前不可写，请先导出备份。",
  };
  const raw = archive.exportRaw();
  return {
    status: st.loadStatus,
    protected: Boolean(archive.protected),
    saveState: currentIsTemp() ? "temp" : st.saveBlocked ? "blocked" : st.saveFailed ? "quota" : "saved",
    title: copy.title,
    message: copy.message,
    detail: st.loadResult?.error || (st.loadResult?.issues || []).join(" / "),
    rawBytes: raw ? raw.length : 0,
    attempts: st.blockedWrites,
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
  session.state.reloading = true;
  const fresh = new BoardStore(db);
  for (const b of fresh.db.boards) repairLegacyBoard(b);
  const whiteboxReconciled = reconcileWhiteboxRuns(fresh.db.boards);
  mediaImports.clear();
  store.db = fresh.db;
  selected = null;
  marked.clear();
  drag = temp = null;
  panel.hidden = true;
  draw();
  if (!db?.boards?.length) fit();
  session.state.reloading = false;
  if (whiteboxReconciled) persistBoard();
  void whiteboxRunner?.resume?.();
  lines();
}

async function reloadArchive() {
  const reloaded = session.reload();
  if (!reloaded.ok) {
    syncRecovery(true);
    throw new Error("本地存档仍然无法读取");
  }
  swapBoardDb(reloaded.db);
  renderSaveState();
  destroyRecovery();
  toast(
    reloaded.status === LOAD_STATUS.EMPTY ? "本地没有存档 · 已从空白画布继续" : "已重新载入本地存档",
  );
}

function snapshot() {
  store.snapshot();
}

function restoreEdit(direction) {
  if (!store[direction](director.isBusy)) {
    return toast(direction === "undo" ? "暂无可撤销操作，或任务正在运行" : "暂无可重做操作，或任务正在运行");
  }
  sceneCandidates.clear();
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
  }
  applyNodeSize(cardEl, n);
}

function applyNodeSize(cardEl, n) {
  if (!cardEl) return;
  cardEl.style.width = n.width ? n.width + "px" : "";
  // Work nodes (AI 创作, 分镜集合, 剪辑台, 场景) take an exact height and scroll
  // their body; the other cards keep min-height so content can grow them.
  const sized = Boolean(n.height) && cardEl.classList.contains("workNode");
  cardEl.classList.toggle("is-sized", sized);
  if (sized) {
    cardEl.style.height = n.height + "px";
    cardEl.style.minHeight = "";
  } else {
    cardEl.style.height = "";
    cardEl.style.minHeight = n.height ? n.height + "px" : "";
  }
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
  if (box instanceof HTMLElement) box.dataset.level = report.level;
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
    if (!(btn instanceof HTMLElement)) return;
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
  for (const n of store.current.nodes.filter((node) => isGen(node) && node.k !== "whitebox")) {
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
    const cardEl = event.target instanceof Element ? event.target.closest("#cards article") : null;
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
  const elTarget = e.target instanceof Element ? e.target : null;
  if (!elTarget?.closest("#dock, #positions")) togglePositions(false);
  if (!elTarget?.closest("#choices")) dismissChoices();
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
  glass.disposeControls(panel);
  panel.innerHTML = `<div class="title">${esc(title)}<div class="sp"></div><button aria-label="关闭侧栏" title="关闭侧栏 (Esc)" aria-keyshortcuts="Escape" data-action="close-panel">${icon("x")}</button></div>${html}`;
  panel.scrollTop = 0;
  glass.enhancePanel(panel);
  icons();
}

function modalStart(id, title, html) {
  const d = $("#" + id);
  glass.disposeControls(d);
  d.innerHTML = `<div class="title"${id === "archiveDialog" ? ' id="archiveTitle"' : ""}>${esc(title)}<div class="sp"></div><button aria-label="关闭" data-action="close-dialog">${icon("x")}</button></div>${html}`;
  glass.enhanceDialog(d);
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

// Workflow groups collapse into one picker entry: the group is the node kind,
// its submenu picks which official workflow that node starts with.
function pickerEntries() {
  const anchors = new Map();
  const covered = new Set();
  for (const group of WORKFLOW_GROUPS) {
    const anchor = group.kind || group.workflows[0]?.kind;
    if (anchor) anchors.set(anchor, group);
    for (const workflow of group.workflows) covered.add(workflow.kind);
  }
  const entries = [];
  for (const kind of Object.keys(names)) {
    const group = anchors.get(kind);
    if (group) entries.push({ group: group.id });
    // The legacy low-poly scene editor is retired from product creation;
    // existing scene nodes remain readable but new work starts via 白模出片.
    else if (!covered.has(kind) && kind !== COLLECTION_KIND && kind !== "scene") entries.push({ kind });
  }
  return entries;
}

function renderNodePicker(groupId = null, focus = true) {
  const group = groupId ? workflowGroup(groupId) : null;
  if (group) {
    nodePicker.innerHTML =
      `<button class="pickerBack" data-action="picker-back" title="返回节点列表" aria-label="返回节点列表">${icon("arrow-left")}返回</button>` +
      `<small class="pickerTitle">${esc(group.label)} · 选择工作流</small>` +
      group.workflows
        .map((workflow) =>
          actionBtn("insert-node", workflow.title, glyph[workflow.kind] || "box", {
            arg: workflow.kind,
            workflow: `${group.id}/${workflow.id}`,
          }),
        )
        .join("");
  } else {
    nodePicker.innerHTML = pickerEntries()
      .map((entry) => {
        if (entry.group) {
          const item = workflowGroup(entry.group);
          const anchor = item.kind || item.workflows[0]?.kind;
          return actionBtn("picker-group", `${item.label} ›`, glyph[anchor] || "box", { arg: item.id });
        }
        return actionBtn("insert-node", names[entry.kind], glyph[entry.kind] || "box", { arg: entry.kind });
      })
      .join("");
  }
  icons();
  if (focus) {
    const first = nodePicker.querySelector("button");
    if (first instanceof HTMLButtonElement) {
      // 弹层打开时浏览器只认 autofocus，直接 focus 会被随后的弹层聚焦覆盖。
      if (nodePicker.matches(":popover-open")) first.focus({ preventScroll: true });
      else first.autofocus = true;
    }
  }
  requestAnimationFrame(() => {
    if (nodePicker.matches(":popover-open")) positionPicker();
  });
}

nodePicker.addEventListener("beforetoggle", event => {
  if (event.newState !== "open") return;
  dismissChoices();
  togglePositions(false);
  // The storyboard collection is created by the split flow, not by hand.
  renderNodePicker();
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
  store.db.boards.push(duplicateBoard(store.current, uid));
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
  if (!isBoardWriter() || session.state.saveFailed) {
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

function addNode(k, pointer, workflow = "") {
  if (k === "file") return pick();
  const B = store.current;
  snapshot();
  const a = get(selected);
  const linkable =
    a &&
    (isGen({ k }) || k === "cut" || k === "story") &&
    connectionRule(B, a, { k, links: [] }).ok;
  const n = createNode(
    k,
    a ? a.x + 470 : 100 - B.x / B.z,
    a ? a.y : 115 - B.y / B.z,
    linkable ? [a.id] : [],
    uid,
  );
  const group = workflow ? workflowGroup(String(workflow).split("/")[0]) : null;
  const picked = group?.workflows.find((item) => item.id === String(workflow).slice(group.id.length + 1));
  if (group?.param && picked) n.p[group.param] = picked.value;
  if (k === "story") n.deskSkeleton = true;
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

function removeNodes(ids) {
  const targets = [...new Set(ids)].map(get).filter(Boolean);
  if (!targets.length) return;
  targets.forEach((n) => clearValidation(n.id));
  if (targets.some((n) => n.batch)) return toast("请先结束托管");
  if (targets.some((n) => n.submissionId)) return toast("请先核对任务提交结果");
  if (targets.some((n) => n.job || n.busy)) return toast("请先取消任务");
  snapshot();
  const gone = new Set(targets.map((n) => n.id));
  const removedArtifacts = [];
  for (const n of targets) {
    if (n.k === "whitebox" && store.current.nodes.includes(n)) {
      removedArtifacts.push(...removeWhiteboxNodeArtifacts(store.current, n.id));
    }
  }
  store.current.nodes = store.current.nodes.filter((n) => !gone.has(n.id));
  store.current.nodes.forEach((n) => {
    n.links = n.links.filter((x) => !gone.has(x));
  });
  stripWhiteboxArtifactLinks(store.current, removedArtifacts);
  if (gone.has(panel.dataset.node) && panel.classList.contains("editor")) panel.hidden = true;
  if (selected && gone.has(selected)) selected = undefined;
  for (const id of gone) marked.delete(id);
  store.notify("remove");
  draw();
}

function removeNode(id) {
  removeNodes([id]);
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
  if (n.k === "whitebox") clearWhiteboxNodeRunState(n);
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
    const f = [...document.querySelectorAll("#fields [data-key]")].find(
      (x) => x instanceof HTMLElement && x.dataset.key === k,
    );
    if (f instanceof HTMLInputElement || f instanceof HTMLSelectElement || f instanceof HTMLTextAreaElement) {
      f.value = v;
    }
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

// ---------- In-canvas image zoom ----------

const zoomState = {
  open: false,
  items: [],
  index: 0,
  scale: 1,
  x: 0,
  y: 0,
  natural: { w: 0, h: 0 },
  dragging: false,
  moved: false,
  origin: null,
  lastFocus: null,
};
const zoomLayer = /** @type {HTMLElement} */ ($("#zoomLayer"));
const zoomCanvas = /** @type {HTMLElement} */ ($("#zoomCanvas"));
const zoomImage = /** @type {HTMLImageElement} */ ($("#zoomImage"));
const zoomMeta = /** @type {HTMLElement} */ ($("#zoomMeta"));

function zoomViewport() {
  const rect = zoomCanvas.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

// A picture strip is one group; a single card image is a group of one.
function zoomItemsFrom(img) {
  const strip = img.closest("#cards .pictures");
  const source = strip ? [...strip.querySelectorAll("img")] : [img];
  const images = [];
  for (const node of source) {
    if (node instanceof HTMLImageElement && !node.hidden && (node.currentSrc || node.src)) {
      images.push(node);
    }
  }
  return images.map((node) => ({
    src: node.currentSrc || node.src,
    title: node.closest("[title]")?.getAttribute("title") || node.alt || "",
  }));
}

function updateZoomBar() {
  zoomMeta.textContent = `${zoomState.index + 1} / ${zoomState.items.length} · ${formatZoom(zoomState.scale)}`;
  const single = zoomState.items.length < 2;
  for (const action of ["zoom-prev", "zoom-next"]) {
    const button = zoomLayer.querySelector(`[data-action="${action}"]`);
    if (button instanceof HTMLButtonElement) button.disabled = single;
  }
}

function applyZoom() {
  const { natural, scale, x, y } = zoomState;
  if (natural.w && natural.h) {
    zoomImage.style.width = natural.w + "px";
    zoomImage.style.height = natural.h + "px";
  }
  zoomImage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  updateZoomBar();
}

function fitZoom() {
  const width = zoomImage.naturalWidth;
  const height = zoomImage.naturalHeight;
  const view = zoomViewport();
  if (!width || !height || !view.width || !view.height) return;
  const scale = fitScale(width, height, view.width, view.height);
  const spot = centerPosition(scale, width, height, view.width, view.height);
  Object.assign(zoomState, { scale, x: spot.x, y: spot.y, natural: { w: width, h: height } });
  applyZoom();
}

function resetZoom() {
  if (!zoomState.open) return;
  const { w, h } = zoomState.natural;
  const view = zoomViewport();
  const spot = centerPosition(1, w, h, view.width, view.height);
  Object.assign(zoomState, { scale: 1, x: spot.x, y: spot.y });
  applyZoom();
}

function showZoomImage() {
  const item = zoomState.items[zoomState.index];
  if (!item) return closeZoom();
  const src = item.src;
  zoomImage.onload = () => {
    if (zoomState.items[zoomState.index]?.src === src) fitZoom();
  };
  zoomImage.onerror = () => {
    zoomMeta.textContent = "图片加载失败";
  };
  zoomImage.alt = item.title || `图片 ${zoomState.index + 1}`;
  zoomImage.src = src;
  zoomImage.style.transform = "";
  if (zoomImage.complete && zoomImage.naturalWidth) fitZoom();
  updateZoomBar();
}

function openZoom(img) {
  const items = zoomItemsFrom(img);
  if (!items.length) return;
  const src = img.currentSrc || img.src;
  zoomState.open = true;
  zoomState.items = items;
  zoomState.index = Math.max(0, items.findIndex((item) => item.src === src));
  zoomState.natural = { w: 0, h: 0 };
  zoomState.lastFocus = document.activeElement;
  zoomLayer.hidden = false;
  document.body.classList.add("zooming");
  showZoomImage();
  requestAnimationFrame(() => {
    const close = zoomLayer.querySelector('[data-action="zoom-close"]');
    if (close instanceof HTMLElement) close.focus({ preventScroll: true });
  });
}

function closeZoom() {
  if (!zoomState.open) return;
  zoomState.open = false;
  zoomState.dragging = false;
  zoomLayer.hidden = true;
  zoomLayer.classList.remove("dragging");
  zoomImage.removeAttribute("src");
  zoomImage.style.transform = "";
  document.body.classList.remove("zooming");
  if (zoomState.lastFocus instanceof HTMLElement) {
    zoomState.lastFocus.focus({ preventScroll: true });
  }
}

function stepZoom(step) {
  if (!zoomState.open || zoomState.items.length < 2) return;
  zoomState.index = stepIndex(zoomState.index, zoomState.items.length, step);
  showZoomImage();
}

function zoomBy(factor, point) {
  const next = zoomAtPoint(zoomState, factor, point);
  Object.assign(zoomState, next);
  applyZoom();
}

function zoomPointFrom(event) {
  const rect = zoomCanvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

zoomLayer.addEventListener(
  "wheel",
  (event) => {
    if (!zoomState.open) return;
    event.preventDefault();
    event.stopPropagation();
    zoomBy(event.deltaY > 0 ? 1 / 1.18 : 1.18, zoomPointFrom(event));
  },
  { passive: false },
);

zoomCanvas.addEventListener("pointerdown", (event) => {
  if (!zoomState.open || event.button !== 0) return;
  zoomState.dragging = true;
  zoomState.moved = false;
  zoomState.origin = {
    x: event.clientX,
    y: event.clientY,
    left: zoomState.x,
    top: zoomState.y,
  };
  zoomLayer.classList.add("dragging");
  try {
    zoomCanvas.setPointerCapture(event.pointerId);
  } catch {}
  event.preventDefault();
  event.stopPropagation();
});

zoomCanvas.addEventListener("pointermove", (event) => {
  if (!zoomState.dragging || !zoomState.origin) return;
  const dx = event.clientX - zoomState.origin.x;
  const dy = event.clientY - zoomState.origin.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) zoomState.moved = true;
  const next = panBy({ x: zoomState.origin.left, y: zoomState.origin.top }, dx, dy);
  zoomState.x = next.x;
  zoomState.y = next.y;
  applyZoom();
  event.preventDefault();
});

function endZoomDrag(event) {
  if (!zoomState.dragging) return;
  zoomState.dragging = false;
  zoomState.origin = null;
  zoomLayer.classList.remove("dragging");
  try {
    zoomCanvas.releasePointerCapture(event.pointerId);
  } catch {}
}
zoomCanvas.addEventListener("pointerup", endZoomDrag);
zoomCanvas.addEventListener("pointercancel", endZoomDrag);

zoomCanvas.addEventListener("click", (event) => {
  if (!zoomState.open) return;
  if (zoomState.moved) {
    zoomState.moved = false;
    return;
  }
  if (event.target === zoomImage) return;
  closeZoom();
});

document.addEventListener("keydown", (event) => {
  if (!zoomState.open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeZoom();
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    event.stopPropagation();
    stepZoom(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    event.stopPropagation();
    stepZoom(1);
  } else if (event.key === "0") {
    event.preventDefault();
    resetZoom();
  }
}, true);

$("#cards").addEventListener("dblclick", (event) => {
  if (!(event.target instanceof Element)) return;
  const img = event.target.closest("#cards .pictures img, #cards img.media");
  if (!(img instanceof HTMLImageElement) || img.hidden || !img.src) return;
  event.preventDefault();
  event.stopPropagation();
  openZoom(img);
});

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

function writerButtonsHtml(n) {
  return `<div class="writeButtons">${actionBtn("prompt-template", "模板", "layout-template", { node: n.id })}${actionBtn("write-prompt", "AI 扩写", "sparkles", { node: n.id, method: "write" })}${actionBtn("write-prompt", "六段结构", "list-tree", { node: n.id, method: "structure" })}</div>`;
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
  const source = shotSource(n) || "";
  // Meta lines like 「- 时长：4 秒」 must not count as shot prose, otherwise
  // TOO_SHORT fires on shots that are actually fine.
  const blocks = parseStoryboard(source);
  const shots = blocks.length
    ? blocks.map((shot) => ({ number: shot.number, text: shot.prompt }))
    : parseShots(source);
  return auditShots({
    shots,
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

// ---------- Voice Table, Subtitle, Mix, Review & Export ----------

const postProduction = createPostProduction({
  getNode: get,
  getNodes: () => store.current.nodes,
  el,
  prod,
  callTool,
  setNodeNote,
  toast,
  draw,
  esc,
  icon,
  icons,
  actionBtn,
  mediaHtml,
  shotSeconds: SHOT_SECONDS,
});

const {
  voicePanelHtml,
  measureVoice,
  applyStoryVoice,
  cutTimeline,
  cutCues,
  generateCuesFromTimeline: cuesFromTimeline,
  subtitlePanelHtml,
  reviewPanelHtml,
  runReview,
  locateReview,
  exportSubtitle,
  mixCut,
  syncExportCheck,
  checkExport,
  renderCut,
} = postProduction;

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

// ---------- Storyboard table & existing materials ----------

// Markdown is the persisted source; the table is its projection. Runtime-only
// node links let a later rebuild remove exactly the storyboard-made nodes.
function storyShots(n) {
  return linkShotNodes(parseStoryboard(shotSource(n) || ""), n, get);
}

// One table edit writes straight back to Markdown. Typing must not redraw the
// card, so the raw MD field is synced in place instead.
function patchShot(n, index, patch) {
  const result = patchStoryboard(shotSource(n) || "", Number(index), patch);
  if (!result) return null;
  n.md = result.md;
  syncShotDownstream(n, result.shots[Number(index)], patch);
  save();
  const field = el(n)?.querySelector('textarea[data-prop="md"]');
  if (field instanceof HTMLTextAreaElement && field.value !== result.md) field.value = result.md;
  return result.shots[Number(index)];
}

// The same text the shot splitter writes, so a prompt edit keeps the
// character/scene anchor in sync with the generated text node.
function shotNodeText(story, shot) {
  const cast = parseCast(story.cast);
  const scenes = parseScenes(story.scenes);
  const sceneId =
    story.sceneId ||
    detectSceneId(scenes, shot.prompt) ||
    (scenes.length === 1 ? scenes[0].id : "");
  const anchor =
    shot.prompt.startsWith("【锚点】")
      ? ""
      : shotAnchorLine({ cast, scenes, shot: shot.prompt, sceneId: story.sceneId });
  return anchor ? `${anchor}\n${shot.prompt}` : shot.prompt;
}

// Shot nodes and port targets carry sbKey, so edited shot facts reach the
// video nodes already wired to them without a redraw or a second form.
function syncShotDownstream(story, shot, patch) {
  if (!shot) return;
  const movedPrompt = Object.hasOwn(patch, "prompt");
  const movedMedia = ["seconds", "aspect", "resolution", "mode"].some((key) =>
    Object.hasOwn(patch, key),
  );
  if (!movedPrompt && !movedMedia) return;
  for (const node of store.current.nodes) {
    if (node.sbKey !== shot.key) continue;
    if (node.owner !== story.id && !node.sbSource) continue;
    if (movedPrompt && node.k === "text" && node.createdBy === "storyboard") {
      node.text = shotNodeText(story, shot);
    }
    if (movedMedia && node.k === "video") applyShotToNode(shot, node);
  }
}

function refInputValue(kind, value) {
  if (kind === "cast" || kind === "scenes") {
    return [...new Set(String(value || "").split(/[、,，]+/).map((x) => x.trim()).filter(Boolean))];
  }
  return String(value || "").trim();
}

function shotRefsCell(n, index, shot) {
  return `<div class="shotRefs">${SHOT_REF_KINDS.map((kind) => {
    const value = kind.key === "cast" || kind.key === "scenes"
      ? (shot.refs[kind.key] || []).join("、")
      : shot.refs[kind.key] || "";
    return `<label title="${kind.token}"><span>${kind.label}</span><input value="${esc(value)}" placeholder="—" data-input="shot-ref" data-node="${n.id}" data-idx="${index}" data-kind="${kind.key}"></label>`;
  }).join("")}</div>`;
}

function shotRowsHtml(n) {
  const id = n.id;
  const shots = storyShots(n);
  const cards = assetCardList(n);
  const assets = materialIndex();
  const rows = shots
    .map((shot, index) => {
      const label = `镜头 ${shot.number}`;
      const missing = resolveShotMaterials(shot, { cards, index: assets }).missing;
      const missNote = missing.length
        ? `<small class="shotMiss" title="${esc(missing.map((m) => `${m.name}：${m.reason}`).join("；"))}">缺失 ${missing.length}：${esc(missing.map((m) => m.name).join("、"))}</small>`
        : "";
      return `<tr>
      <th scope="row"><input type="number" min="1" max="99" value="${shot.number}" aria-label="${label}镜号" data-input="shot-field" data-node="${id}" data-idx="${index}" data-prop="number"></th>
      <td><input type="number" min="${SHOT_SECONDS.min}" max="${SHOT_SECONDS.max}" step="1" value="${shot.seconds}" aria-label="${label}时长（秒）" data-input="shot-field" data-node="${id}" data-idx="${index}" data-prop="seconds"></td>
      <td><select aria-label="${label}画幅" data-change="shot-mode" data-node="${id}" data-idx="${index}" data-prop="aspect">${optionsHtml(Object.fromEntries(SHOT_ASPECTS.map((a) => [a, a])), shot.aspect)}</select></td>
      <td><input value="${esc(shot.resolution)}" aria-label="${label}分辨率" title="像素档位，如 0.5；或 960x544" data-input="shot-field" data-node="${id}" data-idx="${index}" data-prop="resolution"></td>
      <td><select aria-label="${label}生成模式" data-change="shot-mode" data-node="${id}" data-idx="${index}" data-prop="mode">${optionsHtml(SHOT_MODE_OPTIONS, shot.mode)}</select></td>
      <td><textarea rows="3" aria-label="${label}提示词" data-input="shot-field" data-node="${id}" data-idx="${index}" data-prop="prompt">${esc(shot.prompt)}</textarea>${shot.output ? `<small class="shotOut" title="${esc(shot.output)}">产物 · ${esc(shot.output)}</small>` : ""}</td>
      <td><input class="shotMaterials" value="${esc(formatMaterials(shot.materials))}" placeholder="角色·林默｜必需｜参考" title="用「；」分隔多个素材：类型·名称｜必需性｜用途｜顺序" aria-label="${label}素材" data-change="shot-material" data-node="${id}" data-idx="${index}">${missNote}</td>
      <td>${shotRefsCell(n, index, shot)}</td>
      <td><select aria-label="${label}状态" data-change="shot-status" data-node="${id}" data-idx="${index}" data-prop="status">${optionsHtml(SHOT_STATUS, shot.status)}</select></td>
    </tr>`;
    })
    .join("");
  return rows || `<tr><td colspan="9" class="shotEmpty">还没有分镜。点「生成分镜」，或在下方 MD 原文按「## 镜头 1」书写。</td></tr>`;
}

function assetCardList(n) {
  return (Array.isArray(n.assets) ? n.assets : []).map(normalizeAssetCard);
}

// ---------- External material index (/prod/temp + media library) ----------

const externalMaterial = { key: "", entries: [], loading: false, at: 0 };

function materialIndex() {
  return mergeMaterialIndex(buildMaterialIndex(store.current.nodes), externalMaterial.entries || []);
}

// Names worth searching: declaration names plus card names and aliases.
function materialQueriesOf(story) {
  const cards = assetCardList(story);
  const names = new Set();
  for (const shot of storyShots(story)) {
    for (const use of materialUsesOf(shot)) {
      if (use.name) names.add(use.name);
      const card =
        cards.find((c) => c.key === use.key) || cards.find((c) => c.name === use.name);
      if (card?.name) names.add(card.name);
      for (const alias of card?.aliases || []) names.add(alias);
    }
  }
  return [...names].filter(Boolean).slice(0, 12);
}

function scheduleExternalMaterials(story) {
  const queries = materialQueriesOf(story);
  if (!queries.length || externalMaterial.loading) return;
  const key = queries.join("|");
  if (externalMaterial.key === key && Date.now() - externalMaterial.at < 60000) return;
  externalMaterial.loading = true;
  externalMaterial.key = key;
  void (async () => {
    let entries = [];
    try {
      entries = await loadExternalMaterials(queries);
    } catch {
      entries = [];
    }
    const seen = new Set(externalMaterial.entries.map((entry) => entry.assetId));
    externalMaterial.entries = [
      ...externalMaterial.entries,
      ...entries.filter((entry) => !seen.has(entry.assetId)),
    ];
    externalMaterial.at = Date.now();
    externalMaterial.loading = false;
    draw();
  })();
}

async function loadExternalMaterials(queries) {
  const entries = [];
  const seen = new Set();
  try {
    const data = await api("/prod/temp", undefined, "GET", fetch);
    for (const item of data?.items || []) {
      const entry = tempMaterialEntry(item);
      if (entry && !seen.has(entry.assetId)) {
        seen.add(entry.assetId);
        entries.push(entry);
      }
    }
  } catch {}
  let roots = [];
  try {
    roots = await libApi("roots");
  } catch {
    roots = [];
  }
  for (const root of (Array.isArray(roots) ? roots : []).slice(0, 4)) {
    for (const query of queries) {
      const search = new URLSearchParams({ root, q: query });
      try {
        const data = await libApi("search?" + search.toString());
        for (const item of data?.items || []) {
          const entry = libraryMaterialEntry(item);
          if (entry && !seen.has(entry.assetId)) {
            seen.add(entry.assetId);
            entries.push(entry);
          }
        }
      } catch {}
    }
  }
  return entries;
}

// 素材卡「生成」列: `图片：灰底三视图` / `建模：钥匙 .blend` / `视频：…`.
function parseGenerateCell(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const hit = raw.match(/^(图片|建模|视频)\s*[：:]\s*(.*)$/);
  if (!hit) return { kind: "image", prompt: raw, refKeys: [] };
  const kind = hit[1] === "建模" ? "model3d" : hit[1] === "视频" ? "video" : "image";
  return { kind, prompt: hit[2].trim(), refKeys: [] };
}

// 素材卡: defined once per story, referenced by key from each shot row.
function assetCardsHtml(n) {
  const cards = assetCardList(n);
  const rows = cards
    .map((card, i) => `<tr>
      <td><code>${esc(card.key)}</code></td>
      <td><select aria-label="素材类型" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="role">${optionsHtml(Object.fromEntries(ASSET_ROLES.map((role) => [role, role])), card.role)}</select></td>
      <td><input value="${esc(card.name)}" placeholder="林默" aria-label="素材名称" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="name"></td>
      <td><input value="${esc(card.aliases.join("、"))}" placeholder="别名" aria-label="素材别名" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="aliases"></td>
      <td><input value="${esc(card.brief)}" placeholder="外形 / 光向 / 材质" aria-label="素材锚点" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="brief"></td>
      <td><input value="${esc(card.views.join("、"))}" placeholder="正、侧" aria-label="建议视图" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="views"></td>
      <td><select aria-label="默认必需性" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="requirement">${optionsHtml({ 必需: "必需", 可选: "可选" }, card.requirement)}</select></td>
      <td><input value="${esc(card.generate ? `${card.generate.kind === "model3d" ? "建模" : card.generate.kind === "video" ? "视频" : "图片"}：${card.generate.prompt}` : "")}" placeholder="图片：灰底三视图…" aria-label="生成提示词" data-change="asset-card" data-node="${n.id}" data-idx="${i}" data-field="generate"></td>
      <td><button title="移除素材卡" aria-label="移除素材卡" data-action="remove-asset-card" data-node="${n.id}" data-idx="${i}">${icon("x")}</button></td>
    </tr>`)
    .join("");
  const unused = cards.length ? "" : `<tr><td colspan="9" class="shotEmpty">还没有素材卡。分镜行里的「素材」列可以直接写「角色·林默｜必需｜参考」，这张表用来集中维护外形锚点与生成提示词。</td></tr>`;
  return `<div class="assetCardBlock"><div class="prepHeading"><strong>素材卡 · ${cards.length}</strong><div class="sp"></div>${actionBtn("add-asset-card", "添加素材", "plus", { node: n.id })}</div>
    <div class="shotTableWrap"><table class="assetCardTable" aria-label="素材卡"><thead><tr><th>键</th><th>类型</th><th>名称</th><th>别名</th><th>锚点</th><th>视图</th><th>默认</th><th>生成</th><th></th></tr></thead><tbody>${rows || unused}</tbody></table></div>
    <small>键由「类型·名称」派生（如 <code>char.林默</code>），分镜行的素材声明按这个键引用；改了名称会重新派生键，已绑定的节点需要在分镜行同步。素材卡暂存在画布节点里，Markdown 区块的迁移留到下一阶段。</small>
    ${cards.length ? `<details class="assetCardsMd"><summary>素材卡 MD</summary><textarea readonly rows="4" aria-label="素材卡 MD">${esc(serializeAssetCards(cards))}</textarea></details>` : ""}</div>`;
}

function shotTableHtml(n) {
  const id = n.id;
  const gaps = materialGaps(storyShots(n), {
    cards: assetCardList(n),
    index: materialIndex(),
    nodes: store.current.nodes,
    storyId: id,
  });
  scheduleExternalMaterials(n);
  return `<div class="shotTableWrap"><table class="shotTable" aria-label="分镜表">
    <thead><tr><th>镜号</th><th>时长</th><th>画幅</th><th>分辨率</th><th>模式</th><th>提示词</th><th>素材</th><th>参考</th><th>状态</th></tr></thead>
    <tbody>${shotRowsHtml(n)}</tbody>
  </table></div>
  ${materialGapSectionHtml(n, gaps)}
  <small class="shotNote">表格与 MD 双向同步：每镜一条「## 镜头 N」加时长 / 画幅 / 分辨率 / 模式 / 素材 / 参考 / 状态 / 产物 / 键。素材列写「类型·名称｜必需性｜用途｜顺序」，用「；」分隔多个。</small>
  <details class="shotMd"><summary>MD 原文</summary><textarea aria-label="分镜 MD" rows="8" placeholder="## 镜头 1&#10;- 时长：5 秒&#10;- 模式：文生 / 单图&#10;&#10;英文提示词…" data-input="node-prop" data-node="${id}" data-prop="md"></textarea></details>
  ${assetCardsHtml(n)}`;
}

function materialGapSectionHtml(n, gaps) {
  if (!gaps.length) return "";
  const kindLabel = (gap) =>
    gap.generate?.kind === "model3d"
      ? "3D"
      : gap.generate?.kind === "video"
        ? "视频"
        : "图片";
  const rows = gaps
    .map((gap) => {
      const state = {
        missing: "",
        idle: "节点待运行",
        running: "生成中",
        failed: "上次失败",
        ready: "已产出",
      }[gap.nodeState];
      const action =
        gap.generate?.kind === "model3d"
          ? '<span class="gapState">建模由建模负责人处理，暂不支持自动生成</span>'
          : gap.nodeState === "running"
            ? '<span class="gapState">生成中…</span>'
            : gap.canGenerate
              ? `<button data-action="material-gap-gen" data-node="${n.id}" data-arg="${esc(gap.key)}">${gap.nodeState === "failed" ? "重建节点" : `建${kindLabel(gap)}节点`}</button>`
              : gap.nodeId
                ? `<button data-action="jump" data-node="${gap.nodeId}">定位节点</button>`
                : `<span class="gapState">${gap.generate?.prompt ? "已产出" : "缺生成提示词"}</span>`;
      return `<li><div><b>${esc(gap.role)}·${esc(gap.name)}</b><small>${esc(gap.requirement)} · 镜头 ${gap.shots.join("、")} · ${esc(state || gap.reasons[0] || "")}</small></div>${action}</li>`;
    })
    .join("");
  return `<section class="materialGaps"><div class="prepHeading"><strong>待生成素材 · ${gaps.length}</strong><div class="sp"></div><button data-action="material-gap-all" data-node="${n.id}">全部建节点</button></div>
    <ul>${rows}</ul>
    <small>按素材卡「生成」列搭好提示词节点与图片 / 视频生成节点，停在待运行、不自动入队；同一 assetKey 只搭一组，产出后自动回填镜头与视频节点。建模由建模负责人处理。</small></section>`;
}

function materialName(ref) {
  if (ref.name) return ref.name;
  const base = String(ref.path || "").replaceAll("\\", "/").split("/").at(-1);
  if (base) return base;
  return String(ref.text || "").replace(/\s+/g, " ").slice(0, 28) || "未命名";
}

function materialListHtml(n) {
  const refs = referenceList(n, get);
  const rows = refs
    .map((ref) => {
      const file = ref.id.startsWith("text-file-");
      return `<tr><td><span class="matKind">${esc(ref.kind)}</span></td>
      <td>${file ? esc(ref.name) : `<button class="matJump" title="定位原节点" data-action="jump" data-node="${ref.id}">${esc(materialName(ref))}</button>`}</td>
      <td>${esc(ref.note || "—")}</td>
      <td>${file ? `<button title="移除文本文件" data-action="unref-text-file" data-node="${n.id}" data-ref="${ref.id}">${icon("x")}</button>` : ""}</td></tr>`;
    })
    .join("");
  return `<div class="materialBlock"><div class="prepHeading"><strong>已有素材 · ${refs.length}</strong><div class="sp"></div><label class="addText" title="接收 txt / md / json 作为已有素材">文本文件<input type="file" accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json" data-change="ref-text" data-node="${n.id}"></label>${actionBtn("pick", "画布素材", "plus", { node: n.id })}</div>
    <table class="materialTable" aria-label="已有素材"><thead><tr><th>类型</th><th>名称</th><th>用途</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="shotEmpty">还没有素材。连接画布上的图像 / 视频 / 音频 / 文本节点，或添加文本文件。</td></tr>`}</tbody></table>
    <small>这里列出连入本卡的画布节点（标类型）和文本文件，创作与分镜都会引用。</small></div>`;
}

// ---------- Storyboard collection node ----------
// One card holds every shot and fans them out through user-sized ports. Ports
// bind to shot keys (not row indexes) so reordering or renumbering keeps wires.

const collectionPicks = new Map();
const sceneSelection = new Map();
const scenePreviewT = new Map();
const sceneBusy = new Set();
const sceneAiBusy = new Set();
const sceneCandidates = new Map();
const scenePreviewImageCache = new Map();
const SCENE_ROLE_LABELS = { environment: "环境", prop: "道具", mannequin: "人偶" };
const SCENE_SHAPE_LABELS = { box: "方体", cylinder: "圆柱", mannequin: "人偶", component: "构件", billboard: "立牌" };
const SCENE_REF_KINDS = { scene: "场景图", character: "人物图", sketch: "草图" };
const SCENE_REF_IMAGES_RE = /\.(png|jpe?g|webp|bmp)$/i;
const SCENE_MOTION_LABELS = {
  static: "静止",
  push_in: "推近",
  pull_out: "拉远",
  truck_left: "左移",
  truck_right: "右移",
  pan_left: "左摇",
  pan_right: "右摇",
  tilt_up: "上仰",
  tilt_down: "下俯",
  custom: "自定义",
};

function collectionPortAt(card, y) {
  const rows = [...card.querySelectorAll("[data-port-row]")];
  const row =
    rows.find((item) => {
      const box = item.getBoundingClientRect();
      return y >= box.top && y <= box.bottom;
    }) || rows[0];
  return row?.dataset.portRow || "";
}

function collectionShots(set) {
  const story = get(set.owner);
  return story ? storyShots(story) : [];
}

// First free vertical slot in a column, so generated pairs never cover cards.
function freeSpot(x, y, width = 380, height = 240) {
  let top = y;
  for (let guard = 0; guard < 80; guard++) {
    const hit = store.current.nodes.find((node) => {
      const w = el(node)?.offsetWidth || 320;
      const h = el(node)?.offsetHeight || 200;
      return node.x < x + width && node.x + w > x && node.y < top + height && node.y + h > top;
    });
    if (!hit) break;
    top = hit.y + (el(hit)?.offsetHeight || 200) + 60;
  }
  return { x, y: top };
}

// Bind an existing node to a port: attach the shot prompt (only creating a
// text node when the target has none) and copy duration/aspect/resolution.
function bindPortTarget(set, port, target) {
  const story = get(set.owner);
  const shot = port.item;
  if (!story || !shot || !target) return false;
  target.links = (target.links || []).filter(
    (id) => id === set.id || get(id)?.k !== COLLECTION_KIND,
  );
  if (!target.links.includes(set.id)) target.links.push(set.id);
  target.port = port.id;
  target.sbSource = set.id;
  target.sbKey = shot.key;
  const text = target.links.map(get).find((node) => node?.k === "text");
  if (!text) {
    const parent = storyStrictOf(store.current) ? [] : [story.id];
    const node = createNode("text", target.x - 400, target.y, parent, uid);
    Object.assign(node, {
      text: shotNodeText(story, shot),
      shot: `镜头 ${shot.number}`,
      owner: story.id,
      createdBy: "storyboard",
      sbFrom: "port",
      sbKey: shot.key,
      sbSource: set.id,
      sbPort: port.id,
    });
    target.links = [node.id, ...target.links];
    store.current.nodes.push(node);
  } else if (text.createdBy === "storyboard") {
    Object.assign(text, {
      text: shotNodeText(story, shot),
      shot: `镜头 ${shot.number}`,
      owner: story.id,
      createdBy: "storyboard",
      sbFrom: "port",
      sbKey: shot.key,
      sbSource: set.id,
      sbPort: port.id,
    });
  }
  applyShotToNode(shot, target);
  return true;
}

function makePortPair(set, port, x, y) {
  const story = get(set.owner);
  const shot = port.item;
  if (!story || !shot) return null;
  const parent = storyStrictOf(store.current) ? [] : [story.id];
  const text = createNode("text", x, y, parent, uid);
  const video = createNode("video", x + 380, y, [text.id], uid);
  for (const node of [text, video]) {
    Object.assign(node, {
      shot: `镜头 ${shot.number}`,
      owner: story.id,
      createdBy: "storyboard",
      sbFrom: "port",
      sbKey: shot.key,
      sbSource: set.id,
      sbPort: port.id,
    });
  }
  text.text = shotNodeText(story, shot);
  video.port = port.id;
  applyShotToNode(shot, video);
  store.current.nodes.push(text, video);
  return [text, video];
}

function collectionCardHtml(set) {
  const story = get(set.owner);
  if (!story) {
    return `<p class="workNote">来源分镜节点已删除。删除本节点，或在创作节点重新生成。</p>`;
  }
  const shots = storyShots(story);
  const ports = collectionPorts(set, shots);
  const picks = collectionPicks.get(set.id) || new Set();
  const cards = assetCardList(story);
  const assets = materialIndex();
  const states = new Map(
    shots.map((shot) => [shot.key, resolveShotMaterials(shot, { cards, index: assets })]),
  );
  const missingRows = shots.flatMap((shot) =>
    (states.get(shot.key)?.missing || []).map((item) => ({ shot, item })),
  );
  const list = shots
    .map((shot) => {
      const media = /^\d+(?:\.\d+)?$/.test(shot.resolution)
        ? `${shot.resolution} MP`
        : shot.resolution;
      const missing = states.get(shot.key)?.missing || [];
      const missNote = missing.length
        ? `<small class="setMiss">缺 ${missing.length}：${esc(missing.map((m) => m.name).join("、"))}</small>`
        : "";
      return `<div class="setShotRow">
      <input type="checkbox" ${picks.has(shot.key) ? "checked" : ""} aria-label="选择镜头 ${shot.number}" data-change="set-pick" data-node="${set.id}" data-key="${esc(shot.key)}">
      <div class="setShotBody"><b>镜头 ${shot.number}</b>${shot.nodes.length ? '<span class="setBadge">已拆出</span>' : ""}<small>${shot.seconds} 秒 · ${esc(shot.aspect)} · ${esc(media)} · ${esc(SHOT_STATUS[shot.status])} · ${esc(SHOT_MODE_OPTIONS[shot.mode] || "")}</small><p>${esc(shot.prompt.slice(0, 120))}${shot.prompt.length > 120 ? "…" : ""}</p>${missNote}</div>
      <button data-action="set-split" data-node="${set.id}" data-key="${esc(shot.key)}">拆出</button>
    </div>`;
    })
    .join("");
  const portRows = ports
    .map((port, i) => {
      const target = portTargets(store.current, set, port.id)[0];
      const options = [
        `<option value="">未指定镜头</option>`,
        ...shots.map(
          (shot) =>
            `<option value="${esc(shot.key)}" ${shot.key === port.key ? "selected" : ""}>镜头 ${shot.number}</option>`,
        ),
      ].join("");
      return `<div class="setPortRow" data-port-row="${port.id}">
      <span class="setPortNo">${i + 1}</span>
      <select aria-label="输出口 ${i + 1} 镜头" data-change="port-shot" data-node="${set.id}" data-port="${port.id}">${options}</select>
      <small class="setPortState">${target ? `已连 · ${esc(names[target.k] || target.k)}` : port.item ? "未连接" : "空口"}</small>
      ${target ? actionBtn("jump", "定位", "crosshair", { node: target.id }) + `<button data-action="port-unlink" data-node="${set.id}" data-port="${port.id}">断开</button>` : `<button data-action="port-make" data-node="${set.id}" data-port="${port.id}" ${port.item ? "" : "disabled"}>生成节点</button>`}
      <div class="port out" data-port-id="${port.id}" title="输出口 ${i + 1} · 拖到视频节点"></div>
    </div>`;
    })
    .join("");
  return `<div class="port in" style="pointer-events:none"></div>
    <section class="setPorts"><div class="prepHeading"><strong>输出口 · ${ports.length}</strong><div class="sp"></div>
      <button data-action="port-count" data-node="${set.id}" data-arg="3">3</button><button data-action="port-count" data-node="${set.id}" data-arg="4">4</button><button data-action="port-count" data-node="${set.id}" data-arg="all">全部</button>
      <label>数量<input type="number" min="${PORT_LIMIT.min}" max="${PORT_LIMIT.max}" value="${ports.length}" aria-label="输出口数量" data-change="port-count" data-node="${set.id}"></label>
    </div>${portRows}
    <div class="workBtns"><button data-action="ports-make" data-node="${set.id}">一键生成并接入</button><button data-action="ports-sync" data-node="${set.id}">同步已连接</button></div>
    <small>输出口按镜头键绑定，不按顺序；改镜号或增删镜头后已连的线仍指向原镜头。手动拖端口或一键生成都会把时长、画幅、分辨率写进视频节点。</small></section>
    <section class="setShots"><div class="prepHeading"><strong>镜头 · ${shots.length}</strong><div class="sp"></div>
      <button data-action="set-video-batch" data-node="${set.id}">生成视频节点</button><button data-action="set-split-picked" data-node="${set.id}">拆出选中</button><button data-action="set-split-all" data-node="${set.id}">全部拆出</button></div>
      <div class="setShotList">${list || '<small class="shotEmpty">还没有分镜。先在上游创作节点生成分镜。</small>'}</div>
      <small>「生成视频节点」一镜一个、不建提示词节点，按镜头键复用；「拆出」保留旧版提示词节点，两者都只清理自己创建且已不存在的节点。</small>
      ${missingRows.length ? `<div class="setMissing"><strong>素材缺失 · ${missingRows.length}</strong><ul>${missingRows.map(({ shot, item }) => `<li>镜头 ${shot.number} · ${esc(item.role)}·${esc(item.name)}（${esc(item.requirement)}）· ${esc(item.reason)}</li>`).join("")}</ul><small>缺失不阻塞其它镜头；补齐素材后重新点「生成视频节点」即可更新参考。</small></div>` : ""}</section>`;
}

function prepWorkspaceHtml(n, b, area) {
  const tab = n.prepTab || (parseShots(n.md).length ? "md" : "script");
  const id = n.id;
  const audit = storyAudit(n);
  const tips = {
    script: "剧本会显示在这里，可以直接改写。",
    outline: "每行「幕-节拍｜地点·时段｜秒数｜可见变化」，点「分幕大纲」按三幕生成。",
    md: "分镜表由下方 MD 自动生成，表格改动会同步回 MD。",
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
      .map((k) => {
        const body =
          k === "md"
            ? shotTableHtml(n)
            : k === "inventory"
              ? materialListHtml(n) +
                `<textarea aria-label="${PREP_TABS[k]}" placeholder="${tips[k]}" data-input="node-prop" data-node="${id}" data-prop="${k}"></textarea>`
              : `<textarea aria-label="${PREP_TABS[k]}" placeholder="${tips[k]}" data-input="node-prop" data-node="${id}" data-prop="${k}"></textarea>`;
        return `<div data-prep="${k}" ${k === tab ? "" : "hidden"}>${body}</div>`;
      })
      .join("")}
    ${area("feedback", "回答问题，或输入修改意见…", 2)}
    <div class="modelHint"><span role="status"></span>${actionBtn("open-provider-tab", "模型设置", "settings")}</div>
    <div class="workBtns">${b("ask", "追问", "messages-square")}${b("outline", "分幕大纲", "list-tree")}${b("draft", "写剧本", "pen-line")}${b("inventory", "盘点素材", "list-checks")}${b("revise", "按意见修改", "pencil")}</div>
    </div></div>
    <div class="prepFlow workBtns">${b("board", "生成分镜", "film")}${b("split", "生成分镜节点", "gallery-vertical")}${actionBtn("story-audit", `一致性检查 · ${audit.issues.length}`, "list-checks", { node: id })}${readPref("managedEntry", "off") === "on" ? b("auto", "启动托管", "play") : ""}${actionBtn("whitebox-open", "白模出片", "film")}<div class="sp"></div>
    ${n.versions?.length ? `<select aria-label="草稿版本" data-change="story-version" data-node="${id}"><option value="">草稿 · ${n.versions.length} 版</option>${n.versions.map((v, i) => `<option value="${i}">${i + 1} · ${esc(v.slice(0, 24))}</option>`).join("")}</select>` : ""}
    <label class="loadMD">读入 MD<input aria-label="读入 MD" type="file" accept=".md,.txt" data-change="load-md" data-node="${id}"></label>${b("download", "保存 MD", "download")}</div>
    ${openAudits.has(id) ? auditPanelHtml(n, audit) : ""}`;
}

function syncClipTrims(card, cut) {
  syncExportCheck(card, cut);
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

// ---------- Creation desk skeleton (phase 1) ----------
// Empty desk shows only the manual, the chat box and material entries. Once a
// chat turn is sent the script card appears and can dock inside or on canvas.

function scriptSceneTitle(scene) {
  const meta = [scene.space, scene.place, scene.time].filter(Boolean).join(" · ");
  return meta ? `<div class="scriptSceneTitle">场 ${esc(scene.no)} · ${esc(meta)}</div>` : "";
}

function scriptBlockReadHtml(block) {
  const content = esc(block.content);
  if (block.type === "dialogue") {
    const speaker = block.speaker
      ? `<span class="scriptSpeaker">${esc(block.speaker)}${
          block.emotion ? `<em>（${esc(block.emotion)}）</em>` : ""
        }</span>`
      : "";
    return `<p class="scriptDialogue">${speaker}<span class="scriptLine">${content}</span></p>`;
  }
  const className =
    {
      sound: "scriptSound",
      transition: "scriptTransition",
      text: "scriptText",
      free: "scriptFree",
    }[block.type] || "scriptAction";
  return `<p class="${className}">${content}</p>`;
}

/** 阅读模式：按场排成自然段落，不显示字段名与类型标记。 */
function scriptReadHtml(story) {
  const doc = scriptDocOf(story);
  const scenes = doc.scenes.filter(
    (scene) =>
      scene.blocks.some((block) => block.content.trim()) ||
      [scene.space, scene.place, scene.time, scene.summary].some(Boolean),
  );
  if (!scenes.length) {
    return `<div class="scriptBody" aria-label="剧本正文"><span class="scriptEmpty">还没有正文。可以点「我自己写」直接写，或重试生成。</span></div>`;
  }
  return `<div class="scriptBody" aria-label="剧本正文">${scenes
    .map((scene) => {
      const summary = scene.summary ? `<p class="scriptSummary">${esc(scene.summary)}</p>` : "";
      const blocks = scene.blocks
        .filter((block) => block.content.trim())
        .map(scriptBlockReadHtml)
        .join("");
      return `<section class="scriptSceneRead">${scriptSceneTitle(scene)}${summary}${blocks}</section>`;
    })
    .join("")}</div>`;
}

function scriptDraftDocOf(story) {
  if (!story.scriptDraftDoc?.scenes?.length) story.scriptDraftDoc = ensureScriptScene(scriptDocOf(story));
  return story.scriptDraftDoc;
}

function scriptBlockEditHtml(block, sceneIndex, blockIndex, bindId, total) {
  const attrs = `data-node="${bindId}" data-scene="${sceneIndex}" data-block="${blockIndex}"`;
  const types = SCRIPT_BLOCK_TYPES.map(
    (type) => `<option value="${type}" ${block.type === type ? "selected" : ""}>${SCRIPT_BLOCK_LABELS[type]}</option>`,
  ).join("");
  const langs = Object.entries(SCRIPT_LANGUAGES)
    .map(([key, label]) => `<option value="${key}" ${block.lang === key ? "selected" : ""}>${label}</option>`)
    .join("");
  const dialogue = block.type === "dialogue"
    ? `<input data-input="script-block" data-prop="speaker" ${attrs} value="${esc(block.speaker)}" placeholder="说话人" aria-label="说话人">
      <input data-input="script-block" data-prop="emotion" ${attrs} value="${esc(block.emotion)}" placeholder="情绪" aria-label="情绪">`
    : "";
  return `<div class="scriptBlockEdit" data-type="${block.type}">
    <div class="scriptBlockHead">
      <select data-change="script-block-type" ${attrs} aria-label="块类型">${types}</select>
      <select data-change="script-block-lang" ${attrs} aria-label="语言">${langs}</select>
      ${dialogue}
      <div class="sp"></div>
      <button data-action="script-block-move" data-arg="up" ${attrs} ${blockIndex ? "" : "disabled"} title="上移" aria-label="上移">${icon("arrow-up")}</button>
      <button data-action="script-block-move" data-arg="down" ${attrs} ${blockIndex < total - 1 ? "" : "disabled"} title="下移" aria-label="下移">${icon("arrow-down")}</button>
      <button data-action="script-block-remove" ${attrs} title="删除" aria-label="删除">${icon("x")}</button>
    </div>
    <textarea rows="2" data-input="script-block" data-prop="content" ${attrs} aria-label="${SCRIPT_BLOCK_LABELS[block.type]}内容" placeholder="写这一块的内容">${esc(block.content)}</textarea>
    <input class="scriptBlockNote" data-input="script-block" data-prop="note" ${attrs} value="${esc(block.note)}" placeholder="备注（可选）" aria-label="备注">
  </div>`;
}

function scriptSceneEditHtml(scene, sceneIndex, bindId) {
  const meta = [scene.space, scene.place, scene.time].filter(Boolean).join(" · ") || "未标地点";
  const summary = scene.summary ? `<small>${esc(scene.summary)}</small>` : "";
  const blocks = scene.blocks
    .map((block, blockIndex) => scriptBlockEditHtml(block, sceneIndex, blockIndex, bindId, scene.blocks.length))
    .join("");
  const add = (type, label) =>
    `<button data-action="script-add-block" data-arg="${type}" data-node="${bindId}" data-scene="${sceneIndex}">+ ${label}</button>`;
  return `<section class="scriptSceneEdit">
    <div class="scriptSceneHead"><strong>场 ${esc(scene.no)}</strong><span>${esc(meta)}</span>${summary}</div>
    ${blocks || '<div class="scriptBlockEmpty">这一场还没有块，从下面添加。</div>'}
    <div class="scriptBlockAdd">${add("dialogue", "对白")}${add("action", "动作")}${add("transition", "转场")}</div>
  </section>`;
}

function scriptEditHtml(story, bindId) {
  const doc = ensureScriptScene(scriptDraftDocOf(story));
  return `<div class="scriptDocEdit">
    ${doc.scenes.map((scene, index) => scriptSceneEditHtml(scene, index, bindId)).join("")}
    <details class="scriptPaste"><summary>整段文本导入</summary>
      <textarea rows="4" data-input="script-paste" data-node="${bindId}" placeholder="粘贴已有剧本或 AI 回复；认不出的段落会保留为原文块" aria-label="整段剧本文本">${esc(story.scriptPaste || "")}</textarea>
      <div class="scriptPasteFoot"><small>没写场头的整段会存成原文块</small><div class="sp"></div><button data-action="script-parse-paste" data-node="${bindId}">解析成场</button></div>
    </details>
  </div>`;
}

function scriptCardHtml(story, dock, bindId = story.id) {
  const editing = story.scriptMode === "edit";
  const body = editing ? scriptEditHtml(story, bindId) : scriptReadHtml(story);
  const foot = editing
    ? `<div class="scriptCardFoot"><div class="sp"></div><button data-action="script-save" data-node="${bindId}">保存</button><button data-action="script-cancel" data-node="${bindId}">取消</button></div>`
    : `<div class="scriptCardFoot"><button data-action="script-next" data-arg="board" data-node="${bindId}">只写分镜</button><button data-action="script-next" data-arg="self" data-node="${bindId}">我自己写</button><button data-action="script-edit" data-node="${bindId}">编辑</button><div class="sp"></div>${
        dock === "desk"
          ? `<button data-action="script-detach" data-node="${bindId}">放到画布</button>`
          : `<button data-action="script-recall" data-node="${bindId}">收回</button>`
      }</div>`;
  return `<section class="scriptCard" data-docked="${dock}">
    <div class="scriptCardHead"${dock === "desk" ? ' title="拖到画布上自由摆放"' : ""}>${icon("notebook-pen")}<strong>剧本卡</strong><span class="scriptPos">${dock === "desk" ? "台内" : "画布"}</span><div class="sp"></div><small>${editing ? "编辑剧本" : "阅读"}</small></div>
    ${body}
    ${foot}
  </section>`;
}

function scriptCardEl(story) {
  const node = story.scriptPos === "canvas" ? scriptNodeOf(store.current.nodes, story.id) : story;
  return node ? el(node) : null;
}

function deskSkeletonHtml(n) {
  const started = deskStarted(n);
  const onCanvas = n.scriptPos === "canvas";
  const card = started
    ? onCanvas
      ? `<div class="scriptDockNote">剧本卡已在画布上 · <button data-action="script-recall" data-node="${n.id}">收回</button></div>`
      : scriptCardHtml(n, "desk")
    : "";
  const error = n.deskError
    ? `<div class="deskError" role="alert"><span>${esc(n.deskError)}</span><button data-action="desk-retry" data-node="${n.id}">重试</button>${
        n.rawReply ? `<details><summary>查看原回复</summary><pre>${esc(n.rawReply)}</pre></details>` : ""
      }</div>`
    : "";
  const shots = n.md ? parseShots(n.md).length : 0;
  return `<div class="deskSkeleton">
    <details class="deskManual"><summary>${icon("book-open")}使用手册</summary><ol>${DESK_MANUAL.map((line) => `<li>${esc(line)}</li>`).join("")}</ol></details>
    ${card}
    ${error}
    <div class="deskChat">
      <textarea rows="3" aria-label="创作对话" placeholder="说说你想拍的内容，例如：雨夜站台，男人在列车进站前找回丢失的车票，30 秒。" data-input="desk-chat" data-node="${n.id}">${esc(n.deskInput || "")}</textarea>
      <div class="deskChatFoot"><small>${n.deskBusy ? "正在生成剧本…" : "发送后先出剧本，再决定分镜"}</small><div class="sp"></div><button class="deskSend" data-action="desk-send" data-node="${n.id}" ${n.deskBusy ? "disabled" : ""}>${icon("sparkles")}${n.deskBusy ? "生成中" : "发送"}</button></div>
    </div>
    <div class="deskMaterials" role="group" aria-label="素材接口"><span class="deskMatLabel">素材</span>${DESK_MATERIALS.map(
      (m) =>
        `<button data-action="desk-material" data-node="${n.id}" data-arg="${m.kind}" title="添加${m.label}素材">${icon(m.icon)}${m.label}</button>`,
    ).join("")}</div>
    ${shots ? `<div class="deskBoardNote">分镜已写好 · ${shots} 镜 · <button data-action="desk-split" data-node="${n.id}">生成分镜节点</button></div>` : ""}
  </div>`;
}

async function deskSend(storyId) {
  const story = get(storyId);
  if (!story || !isDeskStory(story)) return;
  if (story.deskBusy) return toast("正在生成，请稍候");
  if (director.isBusy) return toast("已有创作任务，请等待或结束托管");
  const text = String(story.deskInput || "").trim();
  if (!text) return toast("先写一句想拍的内容");
  snapshot();
  story.deskSent = true;
  story.deskError = "";
  story.deskBusy = true;
  story.feedback = text;
  if (!story.idea) story.idea = text;
  delete story.rawReply;
  draw();
  await director.execute(storyId, "draft");
  const after = get(storyId);
  if (after !== story) return;
  story.deskBusy = false;
  if (String(story.script || "").trim()) {
    story.scriptDoc = parseScriptText(story.script);
    delete story.scriptDraftDoc;
    delete story.scriptPaste;
    story.deskError = "";
    story.deskInput = "";
  } else {
    const note = String(story.note || "");
    story.deskError = note.startsWith("已暂停 · ") ? note.slice(5) : "AI 没有返回剧本正文，可重试";
  }
  save();
  draw();
}

function pickDeskMaterial(story, kind) {
  if (kind === "text") return importDeskText(story);
  const picker = $("#picker");
  if (!(picker instanceof HTMLInputElement)) return;
  const entry = DESK_MATERIALS.find((item) => item.kind === kind);
  picker.accept = entry?.accept || "image/*,video/*,audio/*";
  picker.value = "";
  picker.onchange = () => {
    const files = [...(picker.files || [])];
    picker.value = "";
    picker.accept = "image/*,video/*,audio/*";
    return importFiles(null, files);
  };
  picker.click();
}

function importDeskText(story) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = DESK_MATERIALS.find((item) => item.kind === "text")?.accept || ".txt,.md";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 60000) return toast("文本素材请小于 60 KB");
    const text = await file.text();
    const live = get(story.id);
    if (!live) return;
    snapshot();
    live.textFiles = [...(live.textFiles || []).filter((f) => f.name !== file.name), { name: file.name, text }].slice(-6);
    save();
    draw();
    toast("已加入素材 · " + file.name);
  };
  input.click();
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
  if (n.k === "story" && isDeskStory(n)) {
    body = deskSkeletonHtml(n);
  } else if (n.k === "story") {
    const shots = childrenOf(n, get);
    // Legacy boards keep their素材 wires; new boards start without them.
    const legacyLinks = storyStrictOf(store.current)
      ? []
      : (n.links || []).filter((id) => {
          const a = get(id);
          return a && !isSpecial(a.k);
        });
    body =
      prepWorkspaceHtml(n, b, area) +
      (legacyLinks.length
        ? `<div class="legacyNote" role="note">旧版素材连线 · ${legacyLinks.length} 条：本画布保留可用，但新画布不再允许把素材连进创作台；改用素材卡的 assetKey 引用即可。</div>`
        : "") +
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
      </details>${n.batch ? `<div class="workBtns">${b("continue", "批准并继续", "check")}${b("end", "结束托管", "square")}</div>` : ""}`;
  } else if (n.k === "script") {
    const story = scriptStoryOf(store.current.nodes, n);
    body = story
      ? scriptCardHtml(story, "canvas", n.id)
      : `<section class="scriptCard" data-docked="canvas"><div class="scriptBody"><span class="scriptEmpty">原创作台已删除，这张剧本卡只保留位置。</span></div></section>`;
  } else if (n.k === COLLECTION_KIND) {
    body = collectionCardHtml(n);
  } else if (n.k === "scene") {
    body = legacySceneHtml(n);
  } else {
    const clips = clipList(n);
    body = `<div class="port in"></div>${mediaHtml(n.url) || (clips.length ? `<small>已连接 ${clips.length} 段 · 点击编号预览</small>` : "<small>将已生成的视频连入左侧端口</small>")}<div class="timeline">${clips.map((_, i) => `<button data-action="preview-clip" data-node="${id}" data-idx="${i}">${i + 1}</button>`).join("")}</div><div class="clipList">${clips.map((clip, i) => clipRowHtml(n, clip, i)).join("")}</div><small>入点 / 出点（秒） · 留空至片尾</small>${area("feedback", "例如将第 2 镜提前，去掉前 0.5 秒", 2)}<div class="workBtns">${b("suggest", "AI 调整", "sparkles")}${actionBtn("check-export", "导出检查", "list-checks", { node: id })}${b("render", "导出 MP4", "download")}</div><small class="exportCheck" role="status"></small>${n.path ? `<small>上次导出 · ${esc(n.path)}</small>` : ""}${reviewPanelHtml(n, id)}${subtitlePanelHtml(n, id)}`;
  }
  const titleExtra = n.k === COLLECTION_KIND
    ? `<span class="nodeRefs">${collectionShots(n).length} 镜 · ${n.ports?.length || n.portCount || 0} 口</span>`
    : n.k === "script" && scriptStoryOf(store.current.nodes, n)
      ? '<span class="nodeRefs">托管 · 归属创作台</span>'
      : "";
  return `<article id="${id}" class="workNode ${n.k}${isDeskStory(n) ? " deskSkeleton" : ""}">${band}${nodeTitle(names[n.k], kindLabel(n), id, n.k, n.k, "", titleExtra)}<div class="workBody">${body}${whiteboxLinkNoticeHtml(n)}<p class="workNote">${esc(n.note)}</p>${(n.batch?.audit || n.auditLog)?.length ? `<details><summary>审片记录</summary><pre>${esc((n.batch?.audit || n.auditLog).join("\n"))}</pre></details>` : ""}</div>${grip}</article>`;
}

// A node's workflow token names either an official workflow (group/id) or a
// plain node kind that no workflow group owns.
function nodeWorkflowToken(n) {
  const group = workflowForKind(n?.k);
  const workflow = workflowForNode(n);
  if (!group || !workflow) return `node/${n?.k || ""}`;
  return `${group.id}/${workflow.id}`;
}

// One dropdown covers every official workflow plus the remaining node kinds, so
// switching 文生 / 首尾帧 / 多参合拍 never requires deleting the card.
function workflowSelectHtml(n) {
  const current = nodeWorkflowToken(n);
  const covered = new Set();
  for (const group of WORKFLOW_GROUPS) {
    for (const workflow of group.workflows) covered.add(workflow.kind);
  }
  const groups = WORKFLOW_GROUPS.map((group) => {
    const options = group.workflows
      .map((workflow) => {
        const value = `${group.id}/${workflow.id}`;
        return `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(workflow.title)}</option>`;
      })
      .join("");
    return `<optgroup label="${esc(group.label)}">${options}</optgroup>`;
  }).join("");
  const leaves = Object.entries(names)
    .slice(2)
    .filter(([kind]) => !isSpecial(kind) && !covered.has(kind))
    .map(([kind, label]) => {
      const value = `node/${kind}`;
      return `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(label)}</option>`;
    })
    .join("");
  return `${groups}${leaves ? `<optgroup label="其他节点">${leaves}</optgroup>` : ""}`;
}

function switchWorkflow(id, token) {
  const raw = String(token || "");
  const slash = raw.indexOf("/");
  if (slash < 0) return;
  const scope = raw.slice(0, slash);
  const rest = raw.slice(slash + 1);
  if (scope === "node") return switchKind(id, rest);
  const group = workflowGroup(scope);
  const workflow = group?.workflows.find((item) => item.id === rest);
  if (!group || !workflow) return;
  const kind = workflow.kind || group.kind;
  const current = get(id);
  if (!current) return;
  clearValidation(id);
  if (current.k !== kind) {
    switchKind(id, kind);
    const next = get(id);
    if (!next) return;
    if (group.param) {
      next.p[group.param] = workflow.value;
      store.notify("switch-kind");
      draw();
    }
    if (panel.dataset.node === id) inspector.details(id);
    return;
  }
  if (group.param && current.p[group.param] !== workflow.value) {
    snapshot();
    current.p[group.param] = workflow.value;
    store.notify("switch-kind");
    draw();
  }
  if (panel.dataset.node === id) inspector.details(id);
}

// Inline prompt state lives on the linked text node when there is one,
// otherwise on the generation node's own prompt parameter.
function inlinePromptSource(n) {
  const linked = (n.links || []).map(get).find((a) => a?.k === "text");
  return linked ? { node: linked, value: linked.text || "" } : { node: null, value: n.p.prompt || "" };
}

// Validation feedback stays on the card until the node's inputs change.
const validationIssues = new Map();

function clearValidation(id) {
  if (!validationIssues.delete(id)) return;
  const card = document.getElementById(id);
  if (!card) return;
  card.classList.remove("invalid");
  card.querySelector(".port.in")?.classList.remove("missing");
  card.querySelector(".validationHint")?.remove();
  card.querySelector(".inlinePrompt")?.classList.remove("invalid");
}

function markValidation(n, message, field = "") {
  validationIssues.set(n.id, { message, field });
  draw();
  toast(message);
}

function kindLabel(n) {  const p = n.p || {};
  if (n.k === "text") return "PROMPT";
  if (n.k === "whitebox") return "GENERATE · whitebox";
  if (n.k === "file") {
    if (!n.path) return "REFERENCE";
    if (/\.(mp4|webm|mov|mkv|avi)$/i.test(n.path)) return "REFERENCE · VIDEO";
    if (/\.(mp3|wav|flac|ogg|m4a)$/i.test(n.path)) return "REFERENCE · AUDIO";
    return "REFERENCE · IMAGE";
  }
  if (n.k === "video") return `GENERATE · ${workflowForNode(n)?.value || ""}`;
  if (n.k === "image") return "GENERATE · image";
  if (n.k === "mie") return "GENERATE · preview";
  if (n.k === "hd") return `UPSCALE · ${p.target_mp || 2}MP`;
  if (n.k === "seedvr") return `UPSCALE · ${p.resolution || 1088}`;
  if (n.k === "upscale") return "UPSCALE";
  if (n.k === "swap") return "SWAP · character";
  return String(n.k || "").toUpperCase();
}

function nodeTitle(text, type, id, menu, kind = menu, hint = "", extra = "") {
  return `<div class="title">${icon(glyph[kind] || "box")}<div class="titles" title="${esc(text)} · ${esc(type)}"><b>${esc(text)}</b>${hint ? `<span class="nodeRefs">${esc(hint)}</span>` : ""}<span class="nodeType">${esc(type)}</span></div><div class="sp"></div>${extra}${
    menu === "gen"
      ? actionBtn("details", "细节", "sliders-horizontal", { node: id })
      : `<button title="节点操作" data-action="node-actions" data-node="${id}">${icon("ellipsis")}</button>`
  }</div>`;
}

function resizeGrip(n) {
  return `<button class="resizeHandle ${n.k === "text" ? "grip" : ""}" data-resize="1" aria-label="调整${esc(names[n.k])}节点大小" title="拖动调整宽高，双击恢复"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 13L13 3M9 13L13 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>`;
}

// Material snapshot of a batch-generated video: matched refs plus the misses
// that need a human decision.
function materialLineHtml(n) {
  const refs = Array.isArray(n.materialRefs) ? n.materialRefs : [];
  const missing = Array.isArray(n.materialMissing) ? n.materialMissing : [];
  const stale = n.materialStale === true;
  if (!refs.length && !missing.length && !stale) return "";
  const reasons = missing.map((m) => `${m.name}：${m.reason}`).join("；");
  const names = missing
    .map((m) => `${m.name}${m.requirement === "可选" ? "（可选）" : ""}`)
    .join("、");
  return `<div class="materialLine${missing.length ? " missing" : ""}${stale ? " stale" : ""}">${stale ? '<span class="matStale">素材已更新 · 待同步</span>' : ""}<span>参考 ${refs.length}</span>${missing.length ? `<span class="matMissingText" title="${esc(reasons)}">缺 ${missing.length}：${esc(names)}</span>` : ""}</div>`;
}

function legacySceneHtml(n) {
  const rr = n.sceneRender || {};
  const urls = rr.urls || {};
  const files = rr.files || {};
  const media = [];
  if (urls.first) media.push(`<figure><img src="${esc(urls.first)}" alt="旧场景白模首帧" loading="lazy"><figcaption>旧首帧</figcaption></figure>`);
  if (urls.last) media.push(`<figure><img src="${esc(urls.last)}" alt="旧场景白模尾帧" loading="lazy"><figcaption>旧尾帧</figcaption></figure>`);
  if (urls.guide) media.push(`<figure class="legacySceneVideo"><video controls muted preload="metadata" src="${esc(urls.guide)}"></video><figcaption>旧白模引导视频</figcaption></figure>`);
  const links = [];
  if (urls.guide) links.push(`<a href="${esc(urls.guide)}" download>下载旧引导视频</a>`);
  if (urls.first) links.push(`<a href="${esc(urls.first)}" download>下载旧首帧</a>`);
  if (urls.last) links.push(`<a href="${esc(urls.last)}" download>下载旧尾帧</a>`);
  const blendName = String(files.blend || "").replaceAll("\\", "/").split("/").pop();
  if (/^scene_[0-9a-f]{10}\.blend$/.test(blendName)) {
    links.push(`<a href="/prod/scene-download/${blendName}" download>下载旧 .blend</a>`);
  }
  const doc = n.sceneDoc ? JSON.stringify(n.sceneDoc, null, 2) : "";
  return `<div class="legacySceneReadonly">
    <p><strong>旧版低模编辑器已退场。</strong>历史数据仍保留，只读查看，不自动删除或转换；新建镜头请使用顶栏「白模出片」。</p>
    ${media.length ? `<div class="legacySceneMedia">${media.join("")}</div>` : `<small>这个旧场景还没有已渲染的白模产物。</small>`}
    ${links.length ? `<div class="row">${links.join("")}</div>` : ""}
    ${files.blend ? `<details><summary>历史 .blend 位置</summary><code>${esc(files.blend)}</code></details>` : ""}
    ${doc ? `<details><summary>旧场景文档（只读）</summary><pre>${esc(doc)}</pre></details>` : ""}
  </div>`;
}

function whiteboxLinkNoticeHtml(n) {
  if (!n || n.k === "whitebox") return "";
  const stale = staleWhiteboxLinks(store.current, n);
  const dirty = Boolean(n.inputDirty);
  if (!stale.length && !dirty) return "";
  const labels = [...new Set(stale.map((item) => WHITEBOX_ROLE_LABELS[item.role] || item.role))].join("、");
  const stalePart = stale.length
    ? `<div class="wbStale" role="status"><span>上游有新版本${labels ? " · " + esc(labels) : ""}</span><button type="button" class="wbUseLatest" data-action="whitebox-use-latest" data-node="${esc(n.id)}">使用最新版本</button></div>`
    : "";
  const dirtyPart = dirty ? '<div class="wbInputDirty" role="status">输入已更新，旧结果未重跑</div>' : "";
  return `<div class="wbLinkNotice">${stalePart}${dirtyPart}</div>`;
}

function whiteboxCardHtml(n, band, issue) {
  const id = n.id;
  const current = whiteboxLatestRun(n);
  const summary = String(current?.summary || "").trim();
  const failed = typeof n.failed === "string" && n.failed ? n.failed : "";
  const hint = failed
    ? `<p class="wbNodeError" role="alert">${esc(failed)}</p>`
    : summary
      ? `<p class="wbNodeSummary" title="${esc(summary)}">${esc(summary)}</p>`
      : '<p class="wbNodeSummary muted">连接提示词与可选参考图，手动运行后生成白模与五类产物端口。</p>';
  return `<article id="${esc(id)}" class="gen whitebox${issue ? " invalid" : ""}">${band}${nodeTitle(
    n.note || names.whitebox,
    kindLabel(n),
    id,
    "gen",
    "whitebox",
    "手动运行 · 产物按版本固定",
  )}
    <div class="wbNodeBody">
      <div class="wbNodeMeta"><span class="badge wbVersion">${esc(whiteboxVersionLabel(n))}</span><small>画幅 ${esc(n.p?.aspect || "16:9")} · 白模 960×544 · 5 秒</small></div>
      ${hint}
      <div class="status">${issue ? `<div class="validationHint" role="alert">${esc(issue.message)}</div>` : ""}</div>
      ${whiteboxPortsHtml(whiteboxArtifacts(store.current, id))}
    </div>
    <div class="nodeActions"><button class="run" data-action="run" data-node="${esc(id)}"><span></span></button></div>
    <div class="port in${issue ? " missing" : ""}"></div>
  </article>`;
}

function cardHtml(n, band, pictures) {
  const grip = resizeGrip(n);
  if (isSpecial(n.k)) return workCardHtml(n, band, grip);
  if (n.k === "whitebox") return whiteboxCardHtml(n, band, validationIssues.get(n.id));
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
  const issue = validationIssues.get(id);
  const promptInvalid = issue?.field === "prompt" ? " invalid" : "";
  // Video cards take prompts from a prompt node or the storyboard only, so
  // they never render an inline editor. Image / Mie / swap keep theirs.
  const inlineKinds = ["image", "mie", "swap"];
  const emptyMedia = inlineKinds.includes(k)
    ? `<div class="drop empty composer"><textarea class="inlinePrompt${promptInvalid}" rows="2" placeholder="写一句提示词…" aria-label="提示词" data-input="inline-prompt" data-node="${esc(id)}">${esc(inlinePromptSource(n).value)}</textarea><div class="emptyRow"><button data-action="pick" data-node="${esc(id)}">${icon("image-plus")}导入参考</button><small>生成结果将在这里显示</small></div></div>`
    : `<div class="drop empty">${icon(k === "image" ? "image" : "film")}${
        k === "hd" ? "连接预览后重建" : "生成结果将在这里显示"
      }</div>`;
  const versions = g ? takeCount(n) : 0;
  const foot = g
    ? `<div class="status">${issue ? `<div class="validationHint" role="alert">${esc(issue.message)}</div>` : ""}</div><div class="nodeActions">${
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
          )}${pictureStripHtml(n, pictures.inputs.get(n))}<div class="pressure"></div></div>${k === "video" ? materialLineHtml(n) : ""}${chainHtml(n)}${foot}`;

  const titleText = n.shot || workflowTitle(n) || names[k];
  return `<article id="${id}" class="${g ? "gen " : k === "text" ? "promptNode " : "fileNode "}${k}${issue ? " invalid" : ""}">${band}${nodeTitle(titleText, kindLabel(n), id, g ? "gen" : k, k, workflowHint(n))}${body}${
    k === "file" ? fileNumberHtml(n, pictures) : ""
  }${whiteboxLinkNoticeHtml(n)}${
    g
      ? `<div class="port in${issue ? " missing" : ""}"></div>`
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
            : n.k === "whitebox"
              ? "开始建模"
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
  const { changed, restoreEditor, restoreScroll } = renderCards(B.nodes, (node) => cardHtml(node, band, pictures));
  for (const node of B.nodes) {
    if (node.k !== "text" && !isSpecial(node.k)) continue;
    const card = el(node);
    if (node.k === "cut") syncClipTrims(card, node);
    if (node.k === "story") {
      const note = card.querySelector(".modelHint span");
      const label = provider.getModelLabel() || "读取模型设置中…";
      if (note && note.textContent !== label) note.textContent = label;
      provider.ensureChecked();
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
  // Port dots sit on their row, so each wire leaves the right output.
  for (const node of B.nodes) {
    if (isCollection(node)) syncPortDots(node);
  }
  reflectSelection();
  for (const node of B.nodes) status(node, true);
  monitorBatch();
  const sizing = new Set(changed.map(el));
  for (const node of B.nodes) {
    const card = el(node);
    card.style.left = node.x + "px";
    card.style.top = node.y + "px";
    if (node.width && !card.style.minWidth) sizing.add(card);
    applyNodeSize(card, node);
    if (node.k === "scene") paintScene(node);
  }
  transform();
  icons();
  applyMinimums([...sizing]);
  restoreScroll?.();
  for (const n of B.nodes) {
    if (!isGen(n) || n.k === "whitebox") continue;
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

// Port dots are absolutely positioned inside the card, so their top offset is
// the only geometry the wire renderer needs beyond node.x/node.y.
function syncPortDots(node) {
  const card = el(node);
  if (!card) return;
  for (const row of card.querySelectorAll("[data-port-row]")) {
    const dot = row.querySelector(".port.out");
    if (row instanceof HTMLElement && dot instanceof HTMLElement) {
      dot.style.top = `${row.offsetTop + row.offsetHeight / 2}px`;
    }
  }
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

  renderWires(
    B.nodes,
    el,
    n => n.job || n.submissionId || n.busy || director.lock?.n === n,
    temp,
    B.artifacts || [],
  );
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
  jobs.stop();
  if (zoomTimer) persistBoard();
  session.state.paused = "stale";
  session.release();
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
    n.height = Math.max(120, Math.round(height + (event.clientY - e.clientY) / z));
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
  if (zoomState.open) {
    e.preventDefault();
    return;
  }
  if (drag || temp) {
    e.preventDefault();
    return;
  }
  if (e.target.closest("textarea,select,.workNode details,.clipList,.timeline,.prepRefs,.is-sized .workBody")) return;
  e.preventDefault();
  const { x, y } = viewPoint(e);
  zoom(e.deltaY > 0 ? 0.91 : 1.1, x, y);
});

function dismissChoices() {
  choices.hidden = true;
  pendingMenu = null;
}

function nodeMenu(e, source = null, reverse = false, port = "") {
  const x = e.clientX;
  const y = e.clientY;
  const allowed = (k) => {
    if (!source) return true;
    const candidate = { k, links: [] };
    const [from, to] = reverse ? [candidate, source] : [source, candidate];
    return connectionRule(store.current, from, to).ok;
  };
  const keys = Object.keys(names).filter((k) => k !== COLLECTION_KIND && allowed(k));
  pendingMenu = { ...boardPoint(viewPoint(e)), source, reverse, port };
  const head = `<small>${!source ? "添加节点" : reverse ? "添加并连接上游" : "添加并连接下游"}</small>`;
  choices.innerHTML = keys.length
    ? head + keys.map((k) => actionBtn("place-node", names[k], glyph[k] || "box", { arg: k })).join("")
    : head + '<small class="menuEmpty">这里没有可连接的节点类型</small>';
  choices.hidden = false;
  icons();
  choices.style.left = Math.max(8, Math.min(innerWidth - choices.offsetWidth - 8, x + 6)) + "px";
  choices.style.top = Math.max(66, Math.min(innerHeight - choices.offsetHeight - 8, y + 4)) + "px";
}

function placeNode(k) {
  if (!pendingMenu) return;
  const B = store.current;
  const { x, y, source, reverse, port } = pendingMenu;
  dismissChoices();
  if (source && get(source.id) !== source) return;
  snapshot();
  const linkable =
    source &&
    connectionRule(
      B,
      reverse ? { k, links: [] } : source,
      reverse ? source : { k, links: [] },
    ).ok;
  const n = createNode(k, x - (reverse ? 390 : 0), y - 40, source && !reverse && linkable ? [source.id] : [], uid);
  if (k === "story") n.deskSkeleton = true;
  if (source && reverse && linkable) source.links.push(n.id);
  B.nodes.push(n);
  if (source && port && isCollection(source)) {
    const entry = collectionPorts(source, collectionShots(source)).find((p) => p.id === port);
    if (entry?.item) bindPortTarget(source, entry, n);
  }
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
const deleteSelected = toolbar.querySelector("#deleteSelected");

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
  if (deleteSelected instanceof HTMLButtonElement) {
    deleteSelected.hidden = marked.size < 2;
    deleteSelected.title = marked.size > 1 ? `删除所选的 ${marked.size} 个节点` : "删除所选节点";
    deleteSelected.setAttribute("aria-label", deleteSelected.title);
  }

  // Copy, import and node creation can change the selection directly before draw().
  inspector.syncSelection(get(selected));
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
  if (zoomState.open) return;
  if (e.target.closest("#emptyGuide, #backendHint")) return;
  const grip = e.target.closest("[data-resize]");
  if (grip) return startResizeNode(e, grip);
  if (e.button !== 0 || !e.isPrimary || gestureId !== null) return;
  const a = e.target.closest("article");
  const n = a && get(a.id);
  const ctrl = e.ctrlKey || e.metaKey;
  const wbPort = e.target.closest("[data-wb-port]");
  if (wbPort) {
    const artifact = get(wbPort.dataset.wbPort || "");
    const owner = artifact?.sourceNodeId ? get(artifact.sourceNodeId) : null;
    if (artifact && isWhiteboxArtifact(artifact) && owner?.k === "whitebox") {
      e.preventDefault();
      selectNodes([owner.id]);
      temp = {
        n: artifact,
        reverse: false,
        port: "",
        wbPort: true,
        bounds: view.getBoundingClientRect(),
      };
      if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input, textarea, select")) {
        document.activeElement.blur();
      }
      window.getSelection()?.removeAllRanges();
      gestureId = e.pointerId;
      view.setPointerCapture(gestureId);
      document.body.classList.add("canvasGesture");
      return;
    }
  }
  if (e.target.closest("button,input,select,textarea,video,audio,summary,label,a,[contenteditable=true]")) {
    if (n && !marked.has(n.id)) selectNodes([n.id]);
    return;
  }
  const port = e.target.closest(".port");
  const handle = e.target.closest(readPref("grabMode") === "title" ? ".title" : ".dragBand");
  if (port) {
    selectNodes([n.id]);
    temp = {
      n,
      reverse: !!e.target.closest(".in"),
      port: e.target.closest(".port.out")?.dataset.portId || "",
      bounds: view.getBoundingClientRect(),
    };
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
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input, textarea, select")) {
      document.activeElement.blur();
    }
    window.getSelection()?.removeAllRanges();
    gestureId = e.pointerId;
    view.setPointerCapture(gestureId);
    document.body.classList.add("canvasGesture");
  }
});

// Dragging the docked script card head detaches it into a canvas card and keeps
// following the pointer. Dropping it back onto the desk card docks it again.
view.addEventListener(
  "pointerdown",
  (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const head = target?.closest('.scriptCard[data-docked="desk"] .scriptCardHead');
    if (!head || e.button !== 0 || target?.closest("button,input,textarea,select,a,summary")) return;
    const story = get(head.closest("article")?.id);
    if (!story || !isDeskStory(story)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const start = boardPoint(viewPoint(e));
    let grabbing = false;
    let node = null;
    const move = (event) => {
      if (!grabbing) {
        if (Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) < 6) return;
        grabbing = true;
        snapshot();
        node = detachScriptCard(store.current, story, start.x - 40, start.y - 18, uid);
        if (!node) return;
        selected = node.id;
        store.notify("script-detach");
        draw();
        toast("剧本卡已放到画布 · 拖回台内或点「收回」");
      }
      if (!node) return;
      const point = boardPoint(viewPoint(event));
      node.x = point.x - 40;
      node.y = point.y - 18;
      const card = el(node);
      if (card) {
        card.style.left = node.x + "px";
        card.style.top = node.y + "px";
      }
      lines();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("canvasGesture");
      if (!grabbing || !node) return;
      const live = get(story.id);
      const scriptEl = el(node);
      const storyEl = live ? el(live) : null;
      if (
        live &&
        scriptEl &&
        storyEl &&
        overlapRatio(scriptEl.getBoundingClientRect(), storyEl.getBoundingClientRect()) >= 0.35
      ) {
        dockScriptCard(store.current, live);
        selected = live.id;
        draw();
      }
      save();
    };
    document.body.classList.add("canvasGesture");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  },
  true,
);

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
    const hitArticle = hit?.closest("article");
    const target = get(hitArticle?.id);
    const [source, to] = temp.reverse ? [target, temp.n] : [temp.n, target];
    // Reverse drags can land anywhere on the collection card; pick the row.
    const port =
      temp.port ||
      (temp.reverse && source && isCollection(source)
        ? collectionPortAt(hitArticle, e.clientY)
        : "");
    if (!target && view.contains(hit)) {
      nodeMenu(e, temp.n, temp.reverse, temp.port || port);
    } else if (source && to && isCollection(source)) {
      const entry = collectionPorts(source, collectionShots(source)).find((p) => p.id === port);
      snapshot();
      const rule = connectionRule(store.current, source, to);
      if (!entry?.item) {
        store.discardSnapshot();
        toast("请把线拖到输出口圆点上，并为该输出口选择镜头");
      } else if (!rule.ok) {
        store.discardSnapshot();
        toast(rule.reason || "输出口只能接到可接收提示词的生成节点");
      } else if (bindPortTarget(source, entry, to)) {
        syncCollection(source, collectionShots(source));
        clearValidation(to.id);
        store.notify("connect");
      } else {
        store.discardSnapshot();
        toast("连接失败，请重试");
      }
    } else if (target) {
      const [a, b] = temp.reverse ? [target, temp.n] : [temp.n, target];
      snapshot();
      const rule = connectionRule(store.current, a, b);
      if (rule.ok && toggleConnection(store.current, a.id, b.id)) {
        clearValidation(b.id);
        if (!panel.hidden && panel.classList.contains("editor") && panel.dataset.node === b.id) {
          details(b.id);
        }
        store.notify("connect");
      } else {
        store.discardSnapshot();
        toast(rule.reason || "节点不兼容或连接会形成回路");
      }
    }
    temp = null;
    if (target) draw();
    else lines();
    save();
  }
  if (drag?.moved && drag.n?.k === "script") {
    const story = get(drag.n.owner);
    const scriptEl = el(drag.n);
    const storyEl = story ? el(story) : null;
    if (
      story &&
      scriptEl &&
      storyEl &&
      overlapRatio(scriptEl.getBoundingClientRect(), storyEl.getBoundingClientRect()) >= 0.35
    ) {
      dockScriptCard(store.current, story);
      selected = story.id;
      drag.moved = false;
      draw();
      save();
      toast("剧本卡已收回台内");
    }
  }
  stopGesture();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    if (!choices.hidden) return dismissChoices();
    if (!panel.hidden && (panel.classList.contains("boards") || panel.querySelector(".serviceCheck"))) return closePanel();
    if (!panel.hidden && panel.classList.contains("historyView")) return closePanel();
    if (!panel.hidden && panel.classList.contains("editor")) {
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
  if (!panel.hidden && panel.contains(e.target) && (!editorOpen() || e.key === "Delete")) return;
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

const BASE_TITLE = document.title;
let titleNotice = "";

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && titleNotice) {
    document.title = BASE_TITLE;
    titleNotice = "";
  }
});

let whiteboxRunner = null;

const jobs = createJobController({
  getBoards: () => store.db.boards,
  getCurrentBoard: () => store.current,
  getNode: get,
  hasRunningJobs: () => store.hasRunningJobs(),
  isBoardWriter,
  persistBoard,
  persistAndCheck,
  save,
  clearHistory: (board) => store.clearHistory(board),
  isManagedLocked: () => Boolean(director.lock?.n?.batch),
  isInActiveBatch: (board, nodeId) => director.isNodeInActiveBatch(board, nodeId),
  onNodeCompleted: (board, node) => {
    if (node.k === "whitebox" && node.result) {
      materializeWhiteboxRun(board, node, node.result);
    }
    return director.onNodeCompleted(board, node);
  },
  onNodeSettled: (board, node) => {
    if (node?.k === "whitebox" && node.result) {
      materializeWhiteboxRun(board, node, node.result);
      persistBoard();
    }
    const story = node?.owner
      ? board.nodes.find((item) => item.id === node.owner && item.k === "story")
      : null;
    const result = story && node.materialKey ? backfillMaterialNode(board, story, node) : null;
    if (result && board === store.current && (result.updated || result.stale)) {
      draw();
      save();
      if (result.stale) {
        toast(`素材已产出 · 更新 ${result.updated} 个视频节点，${result.stale} 个已有产物待同步`);
      }
    }
    whiteboxRunner?.onNodeSettled(board, node);
    whiteboxRunner?.onIdle();
  },
  getAdapter,
  validateUpstreamReady,
  estimateLocalPressure,
  allowPressure,
  showPressure,
  prepareMedia,
  api,
  statusStore,
  readPref,
  writePref,
  locks: navigator.locks,
  confirm: (message) => confirm(message),
  toast,
  markValidation,
  clearValidation,
  draw,
  lines,
  renderStatus: status,
  updateHistoryJobs,
  refreshTakeTray: (node) => {
    if (editorOpen(node.id)) refreshTakeTray(node);
  },
  queuePressure,
  pushTake,
  completedTake,
  getNodeLabel: (n) => n.note || n.shot || names[n.k] || "任务",
  isHidden: () => document.hidden,
  onTitleNotice: (notice) => {
    titleNotice = notice;
    document.title = `${notice} — Tela`;
  },
  onLoopNode: (node) => {
    if (!drag) lines();
    if (node) {
      const board = store.db.boards.find((b) => b?.nodes?.includes(node));
      if (board?.recipe) whiteboxRunner?.onNodeSettled?.(board, node);
    }
    whiteboxRunner?.onIdle?.();
  },
});

whiteboxRunner = createWhiteboxRecipeRunner({
  getBoard: (id) =>
    store.db.boards.find((b) => b?.id === id || b?.recipe?.id === id) ||
    store.db.boards.find((b) => b?.recipe?.boardId === id),
  boards: () => store.db.boards,
  persistBoard: () => persistBoard(),
  runNode: (nodeId, board) => jobs.runNode(nodeId, board),
  getNode: (nodeId, board) => store.getNode(nodeId, board || store.current),
  isBusy: () => store.hasRunningJobs() || Boolean(director.isBusy),
  api,
  now: () => Date.now(),
  onBoardChanged: (boardId) => {
    const board = store.db.boards.find((b) => b?.id === boardId || b?.recipe?.id === boardId);
    if (board && board === store.current) draw();
    try {
      whiteboxUi?.refreshRecipe?.();
    } catch {}
  },
});

const toggleNode = (id) => jobs.toggleNode(id);
const runNode = (id, owner, chainKey, checkBatch) => jobs.runNode(id, owner, chainKey, checkBatch);
const stopTracking = (n) => jobs.stopTracking(n);
const recheckJob = (id) => jobs.recheckJob(id);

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
    a.setAttribute("aria-pressed", String(a instanceof HTMLElement && a.dataset.swatch === k));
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

function isLiquidGlassEnabled() {
  return readPref("telaLiquidGlass", "off") === "on";
}

function setLiquidGlass(enabled) {
  const on = Boolean(enabled);
  writePref("telaLiquidGlass", on ? "on" : "off");
  if (on) rootUI.dataset.liquidGlass = "on";
  else delete rootUI.dataset.liquidGlass;
  glass.setEnabled(on);
  const select = $("#prefGlass");
  if (select instanceof HTMLSelectElement) select.value = on ? "on" : "off";
}

applyPalette(readPref("canvasPalette"));
schemeMedia.addEventListener("change", () => setTheme(readPref("themeChoice") || "system"));
setTheme(readPref("themeChoice") || "system");
if (isLiquidGlassEnabled()) setLiquidGlass(true);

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
    <section id="appearance"><div class="prefOptions"><div><label for="scheme">明暗模式</label><select id="scheme" data-glass-field data-change="set-theme">${optionsHtml({ system: "跟随系统", light: "白天", dark: "黑夜" }, readPref("themeChoice") || "system")}</select></div><div><label for="prefGlass">液态玻璃</label><select id="prefGlass" data-glass-field data-change="liquid-glass">${optionsHtml({ off: "关闭（默认）", on: "开启" }, isLiquidGlassEnabled() ? "on" : "off")}</select></div></div>
    <label>主题皮肤</label><div class="swatches skins">${Object.entries(PALETTES)
      .slice(4)
      .map(
        ([k, v]) =>
          `<button data-swatch="${k}" data-action="apply-palette" data-arg="${k}" aria-pressed="${readPref("canvasPalette") === k}"><i></i>${v}</button>`,
      )
      .join("")}</div>
    <label class="artSetting"><input type="checkbox" ${rootUI.dataset.art === "on" ? "checked" : ""} data-change="toggle-art"> 显示画布装饰</label>
    <div class="paletteRow"><label>经典配色</label><label class="prefCheck"><input type="checkbox" ${readPref("managedEntry", "off") === "on" ? "checked" : ""} data-change="toggle-managed"> 显示「启动托管」入口</label></div><div class="swatches">${Object.entries(PALETTES)
      .slice(0, 4)
      .map(
        ([k, v]) =>
          `<button data-swatch="${k}" data-action="apply-palette" data-arg="${k}" aria-pressed="${readPref("canvasPalette") === k}"><i></i>${v}</button>`,
      )
      .join("")}</div>
    <details id="paintEditor"><summary>自定义配色与动效 <small id="paintLabel"></small></summary><div id="paintContent"></div></details>
    <div class="prefOptions">
    <div><label for="prefSize">界面字号　<b id="fontNum">${readPref("telaSize", 16)} px</b></label><input id="prefSize" type="range" min="14" max="22" value="${readPref("telaSize", 16)}" data-input="font-size"></div>
    <div><label for="prefDock">工具栏位置</label><select id="prefDock" data-glass-field data-change="dock-side">${optionsHtml({ top: "上方", bottom: "下方", left: "左侧", right: "右侧" }, toolbar.dataset.side)}</select></div>
    <div><label for="prefGrab">拖动节点</label><select id="prefGrab" data-glass-field data-change="grab-mode">${optionsHtml({ band: "顶部专用拖动条", title: "整个标题栏（原方式）" }, readPref("grabMode", "band"))}</select></div>
    <div><label for="prefBackground">画布背景</label><select id="prefBackground" data-glass-field data-change="bg-mode">${optionsHtml({ dots: "点阵", plain: "纯色" }, readPref("background") || "dots")}</select></div>
    </div>
    <hr>${actionBtn("prefs-open-lib", "管理素材库", "folder-open")}${actionBtn("prefs-ref-board", "新建 Ref 25 步 → SeedVR2", "workflow")}</section>
    <section hidden id="provider"></section>
    <section hidden><div id="modelCheck"></div><div id="studioOfflineHint" class="studioHint" hidden><span>未检测到 Tela Studio。安装入口在「环境安装」页签，内置 Studio 0.5.0。</span><button data-action="open-setup-tab">去「环境安装」</button></div><div class="studioActions">${actionBtn("prefs-studio-settings", "完整原生设置", "settings")}${actionBtn("prefs-studio-models", "模型下载与管理", "download")}${actionBtn("prefs-memory", "释放内存与显存", "cpu")}${actionBtn("prefs-services", "服务与同步", "server")}</div><p>设置和下载直接使用本机的 Tela Studio，保存后与画布共用。下载完成后自动刷新工作流模型列表。</p></section><section hidden id="setupPanel"></section>`,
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
  glass.enhancePreferences(preferencesDialog);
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
    if (!(s instanceof HTMLElement)) return;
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

const provider = createProviderController({
  getBox: () => $("#provider"),
  focusTab: () => $("#settingsTab1")?.focus(),
  getModelNoteEls: () => document.querySelectorAll(".modelHint span, #writerInfo"),
  callTool,
  esc,
  optionsHtml,
  actionBtn,
  glass,
  icons,
});

const { checkModel, loadProvider, sourceChanged, scanLocal, saveProvider } = provider;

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

function writePrompt(id, method = "write") {
  const n = get(id);
  const targets = promptTargets(id);
  const pictures = pictureIndex(store.current);
  let flow = initialWriterFlow({ step: method === "structure" ? "structure" : "expand" });
  const d = modalStart(
    "writer",
    "提示词 · 扩写与结构化",
    `<div class="row"><select id="writingTarget" data-glass-field>${targets.length ? optionsHtml(Object.fromEntries(targets.map((x, i) => [x.id, `${i + 1} · ${names[x.k]} · ${pictures.inputs.get(x).length} 张图`])), targets[0].id) : '<option value="">默认视频</option>'}</select>
    <button data-action="writer-model-settings">模型设置</button></div>
    <label id="writerInfo"></label>
    <div class="prepTabs" id="writerTabs" role="group" aria-label="提示词步骤"><button data-step="expand" aria-pressed="true">扩写</button><button data-step="structure" aria-pressed="false">结构化</button></div>
    <textarea id="draft" rows="11"></textarea>
    <small id="writeState"></small>
    <div class="row"><button id="aiGo">开始扩写</button><button id="writerLocal" hidden>用本地模板</button><button id="writerChain" hidden>接着结构化 →</button><button id="applyDraft" class="dark">应用到节点</button></div>
    <small id="writerLint" role="status"></small>`,
  );
  const draft = $("#draft");
  const state = $("#writeState");
  const lintBox = $("#writerLint");
  const apply = $("#applyDraft");
  const go = $("#aiGo");
  const target = $("#writingTarget");
  const local = $("#writerLocal");
  const chain = $("#writerChain");
  const tabs = $("#writerTabs");

  const targetNode = () => get(target.value);
  const pics = () => {
    const t = targetNode();
    return t ? imagesForNode(store.current, t) : [];
  };
  const localTemplate = (text = n.text || "") =>
    buildSixPartDraft(normalizePromptTags(text), pics().length);

  function issuesFor(text) {
    if (!text.trim()) return [];
    const list = lintSlop(text);
    if (flow.step === "structure") {
      const result = checkSixPart(text, { images: pics().length, entities: promptEntities(n.text || "") });
      list.unshift(...result.issues.map((issue) => ({ ...issue, level: "error" })));
    }
    return list;
  }

  function paintLint(list = issuesFor(flow.draft)) {
    const { errors, warnings } = slopSummary(list);
    const blocked = list.find((issue) => issue.level === "error");
    lintBox.textContent = blocked
      ? `阻断：${blocked.message}`
      : warnings
        ? `建议：${list.filter((issue) => issue.level === "warn").map((issue) => issue.message).join("；")}`
        : "";
    lintBox.dataset.level = blocked ? "error" : warnings ? "warn" : "";
  }

  function paint() {
    for (const button of tabs.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.step === flow.step));
    }
    go.textContent = flow.step === "expand" ? "开始扩写" : "AI 细化六段";
    local.hidden = flow.step !== "structure";
    chain.hidden = !writerCanChain(flow);
    apply.disabled = !writerCanApply(flow);
    apply.textContent = flow.applied && !writerDirty(flow) ? "已应用" : "应用到节点";
    if (draft.value !== flow.draft) draft.value = flow.draft;
    state.textContent =
      flow.notice ||
      (flow.step === "expand"
        ? "扩写只补可见信息：主体、动作、陈设、光、运动。先扩写再结构化，草稿会保留。"
        : "六段键名与枚举保持英文，内容用中文。草稿为空时可用本地模板兜底。");
    paintLint();
  }

  function switchStep(step) {
    if (step === flow.step) return;
    if (writerDirty(flow) && flow.draft.trim() && !confirm("当前草稿未应用，仍要切换吗？")) return;
    flow = writerEvent(flow, { type: "tab", step });
    if (step === "structure" && !flow.draft.trim()) flow = { ...flow, draft: localTemplate() };
    paint();
  }

  tabs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-step]");
    if (button) switchStep(button.dataset.step);
  });

  target.addEventListener("change", () => {
    if (writerDirty(flow) && flow.draft.trim() && !confirm("当前草稿未应用，仍要切换目标节点吗？")) return;
    flow = initialWriterFlow({ step: flow.step });
    flow = { ...flow, draft: flow.step === "structure" ? localTemplate() : n.text || "" };
    paint();
  });

  draft.addEventListener("input", () => {
    flow = writerEvent(flow, { type: "edit", draft: draft.value });
    paint();
  });

  chain.addEventListener("click", () => {
    flow = writerEvent(flow, { type: "chain" });
    paint();
  });

  local.addEventListener("click", () => {
    flow = writerEvent(flow, { type: "structure-done", draft: localTemplate(flow.draft || n.text || "") });
    flow = { ...flow, notice: "已用本地模板打包，六段可继续手改或再让模型细化。" };
    paint();
  });

  flow = { ...flow, draft: flow.step === "structure" ? localTemplate() : n.text || "" };
  paint();
  $("#writerInfo").textContent = "读取模型设置中…";
  checkModel();

  apply.addEventListener("click", () => {
    const text = flow.draft.trim();
    if (!text) return;
    const blocking = issuesFor(text).filter((issue) => issue.level === "error");
    if (blocking.length) {
      state.textContent = `未通过校验：${blocking[0].message}`;
      return;
    }
    const parsed = flow.step === "expand" ? parseExpand(text) : null;
    const value = parsed?.prompt || text;
    snapshot();
    n.text = value;
    store.notify("apply-prompt");
    draw();
    flow = writerEvent(flow, { type: "apply" });
    flow = { ...flow, notice: `已应用到节点${parsed?.added ? `，补充项：${parsed.added}` : ""}。可继续修改后再应用一次。` };
    paint();
  });

  go.addEventListener("click", async () => {
    const t = targetNode();
    const refs = t ? imagesForNode(store.current, t) : [];
    const raw = normalizePromptTags(flow.draft.trim());
    if (!raw && !refs.length) {
      state.textContent = "请先输入描述或接入参考图";
      return;
    }
    go.disabled = apply.disabled = target.disabled = true;
    const step = flow.step;
    flow = writerEvent(flow, { type: step === "expand" ? "expand-start" : "structure-start" });
    try {
      const c = await callTool("config");
      const issue = modelIssue(c);
      if (issue) throw Error(issue + "，请打开模型设置");
      const cloud = !isLocalUrl(c.base);
      const polish = t?.k === "swap" || !refs.length;
      if (
        cloud &&
        !confirm(
          `将把当前草稿和 ${polish ? 0 : refs.length} 张参考图发送到 ${new URL(c.base).host}，可能产生费用。继续吗？`,
        )
      ) {
        flow = writerEvent(flow, { type: step === "expand" ? "expand-fail" : "structure-fail", notice: "已取消" });
        return;
      }
      state.textContent = "写词中，首次加载本地模型需要一些时间…";
      const mode =
        step === "structure"
          ? "video_multiref"
          : t?.k === "image"
            ? "image"
            : t?.p.video_submode === "fl2va"
              ? "video_fl2va"
              : refs.length
                ? "video_multiref"
                : "video_standard";
      const instruction = step === "expand" ? EXPAND_INSTRUCTION : STRUCTURE_INSTRUCTION;
      const body = `${instruction}\n\n${raw}`;
      const args = polish
        ? {
            mode: t?.k === "swap" ? "swap" : mode === "video_standard" ? "video_base" : mode,
            seconds: +t?.p.seconds || 5,
            raw_text: body,
          }
        : {
            mode,
            seconds: +t?.p.seconds || 5,
            images: (await prepareMedia({ ref_images: refs.map((x) => x.path) })).ref_images,
            user_text: body,
          };
      const res = await callTool("write", {
        ...c,
        method: polish ? "polish" : "write",
        consent: cloud,
        args,
      });
      if (!res.prompt) throw Error("模型未返回提示词");
      const reply = String(res.prompt).trim();
      if (step === "expand") {
        const gate = checkExpand(raw, reply);
        flow = writerEvent(flow, {
          type: "expand-done",
          draft: reply,
          notice: gate.issues.find((issue) => issue.level === "warn")?.message || "已扩写，可继续修改或接着结构化。",
        });
      } else {
        const result = checkSixPart(reply, { images: refs.length, entities: promptEntities(n.text || "") });
        flow = writerEvent(flow, {
          type: "structure-done",
          draft: reply,
          notice: result.ok ? "六段校验通过，可应用到节点。" : `六段校验：${result.issues[0].message}`,
        });
      }
    } catch (e) {
      flow = writerEvent(flow, {
        type: step === "expand" ? "expand-fail" : "structure-fail",
        notice: e.message,
      });
    } finally {
      go.disabled = false;
      target.disabled = false;
      paint();
    }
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

// ---------- Node Details & Parameter Editor ----------

const inspector = createInspectorController({
  panel,
  view,
  vault,
  toolbar,
  names,
  getNode: get,
  getBoard: () => store.current,
  getNodes: () => store.current.nodes,
  el,
  store,
  statusStore,
  isDirectorBusy: () => director.isBusy,
  api,
  getAdapter,
  prepareMedia,
  esc,
  icon,
  icons,
  actionBtn,
  optionsHtml,
  pixelOption,
  pixelNote,
  originalLink,
  show,
  toast,
  snapshot,
  draw,
  lines,
  transform,
  selectNodes,
  onClosePanel: () => {
    historyRequest?.abort();
    glass.disposeControls(panel);
  },
  getHistoryOpener: () => historyOpener,
  focusEl: (sel) => $(sel),
  workflowSelect: (node) => workflowSelectHtml(node),
});

const {
  editorOpen,
  canvasLane,
  selectGroup,
  filterFields,
  expandParams,
  editLora,
  refreshTakeTray,
  takeBlocked,
  applyVersion,
  closePanel,
  details,
  openDetails,
  inspectNode,
} = inspector;

// ---------- Library & Vault Sidebar (Same-Origin /lib & /vault) ----------

const library = createLibraryController({
  vault,
  view,
  store,
  getNode: get,
  el,
  esc,
  icon,
  icons,
  actionBtn,
  uid,
  snapshot,
  draw,
  persistAndCheck,
  toast,
  boardPoint,
  viewPoint,
  placeNearControl,
  fit,
  mediaImports,
  isPanelBlocking: () => !panel.hidden && !editorOpen(),
  closePanel,
  onSelectNode: (id) => { selected = id; },
  onBeforeOpen: () => {
    if (!panel.hidden && (panel.classList.contains("boards") || panel.classList.contains("historyView"))) {
      closePanel();
    }
  },
  focusOpenBtn: () => $('header [data-action="open-lib"]')?.focus({ preventScroll: true }),
  modalStart,
  storage: safeStorage || {},
});

const {
  repairPaths,
  closeLib,
  openLib,
  loadTree,
  activateRoot,
  detachRoot,
  browse,
  newFolder,
  listAssets,
  putAsset,
  attachLibrary,
  detachLibraryLink,
} = library;

// ---------- History, Trash & Services ----------

let records = [];
let deletedItems = [];
let historyIssues = [];
let historyPicked = new Set();
let trashPicked = new Set();
let historyRecycle = false;
let historyBulkBusy = false;
let historyBulkMessage = "";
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
    // A refresh rebuilds every row, so stale picks would point at other files.
    historyPicked.clear();
    trashPicked.clear();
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

// 历史面板只有三个视图：记录 / 资产 / 回收区；资产页是只读清单，不新增顶栏入口。
function historyViewBar(view) {
  const trash = deletedItems === null ? "" : ` ${deletedItems.length}`;
  const tab = (action, label, pressed, extra = "") =>
    `<button data-action="${action}" ${extra} aria-pressed="${pressed}">${label}</button>`;
  return `<div class="histViews" role="group" aria-label="历史视图">${tab("show-records", "记录", view === "records")}${tab("show-assets", "资产", view === "assets")}${tab("toggle-recycle", `回收区${trash}`, view === "recycle", 'data-recycle="1"')}</div>`;
}

let assetRecords = [];
let assetMocked = false;
let assetCategory = "";
let assetState = "temp";
const assetBusy = new Set();

async function assetsPanel() {
  closeLib(false);
  showHistory(`${historyViewBar("assets")}<p role="status">正在读取临时素材…</p>`);
  try {
    const data = await api("/prod/temp", undefined, "GET", fetch);
    assetRecords = Array.isArray(data) ? data : (data?.items ?? []);
    assetMocked = false;
  } catch {
    // 只有接口不可用时才退回示例数据，并在页面顶部标注。
    assetRecords = demoAssets();
    assetMocked = true;
  }
  paintAssets();
}

function assetCardHtml(record) {
  const view = assetRecord(record);
  const hint = keepHintOf(record);
  const badges = assetBadges(record)
    .map((badge) => `<span class="assetBadge">${esc(badge.label)}</span>`)
    .join("");
  const size = formatBytes(view.bytes);
  const bytes = size ? `<span class="assetSize">${esc(size)}</span>` : "";
  const lease = leaseLabel(view.leaseCount);
  const keepable = canKeepAsset(record);
  const busy = assetBusy.has(view.id);
  const kept = view.state === "kept" && view.keep;
  const keep = keepable
    ? `<button data-action="${hint.action === "keep-retry" ? "keep-retry" : "keep-asset"}" data-arg="${esc(view.id)}" ${busy ? "disabled" : ""}>${busy ? "保留中…" : hint.action === "keep-retry" ? "重试保留" : "保留"}</button>`
    : "";
  const hintRow =
    !kept && (hint.reason || hint.next)
      ? `<div class="assetHint" data-tone="${esc(hint.tone)}">${hint.reason ? `<b>${esc(hint.reason)}</b>` : ""}${hint.next ? `<span>${esc(hint.next)}</span>` : ""}</div>`
      : "";
  const keptRow = kept
    ? `<div class="assetKept" data-tone="ok"><b>${esc(view.keep.mediaPath || view.keep.targetDir || "已入库")}</b><span>摘要 ${esc((view.keep.digest || view.digest || "").slice(0, 12) || "—")}</span></div>`
    : "";
  return `<div class="assetCard" data-cat="${assetCategoryOf(record)}" data-state="${view.state}">
      <div class="assetCardHead"><strong title="${esc(view.name)}">${esc(view.name)}</strong><span class="assetState" data-state="${view.state}">${esc(ASSET_STATES[view.state])}</span></div>
      <small class="assetPath" title="${esc(view.path)}">${esc(view.path)}</small>
      <div class="assetBadges">${badges || '<span class="assetBadge">无参数</span>'}${bytes}${lease ? `<span class="assetBadge">${esc(lease)}</span>` : ""}</div>
      ${hintRow}${keptRow}
      <div class="assetFoot"><span>${view.meta ? "含参数快照" : "无侧车"}</span><span>${esc(view.job?.engine || "")}</span>${keep}</div>
    </div>`;
}

function paintAssets(category = assetCategory) {
  assetCategory = category;
  const counts = countAssets(assetRecords);
  const shown = filterAssets(assetRecords, { category, state: assetState });
  const groups = groupAssets(shown);
  const tabs = Object.entries(ASSET_CATEGORIES)
    .map(
      ([key, label]) =>
        `<button data-action="asset-category" data-arg="${key}" aria-pressed="${category === key}">${label} · ${counts[key]}</button>`,
    )
    .join("");
  const bars = `<div class="assetBar"><div class="assetGroups" role="group" aria-label="素材分类"><button data-action="asset-category" data-arg="" aria-pressed="${category === ""}">全部 · ${assetRecords.length}</button>${tabs}</div>
    <select aria-label="按状态筛选" data-change="asset-state">${optionsHtml(Object.fromEntries([["", "全部状态"], ...ASSET_STATE_FILTERS.map((s) => [s, ASSET_STATES[s]])]), assetState)}</select></div>`;
  const body = category
    ? `<div class="assetList">${shown.map(assetCardHtml).join("")}</div>`
    : Object.entries(ASSET_CATEGORIES)
        .map(([key, label]) => {
          const rows = groups[key].map(assetCardHtml).join("");
          return rows ? `<h3>${label} · ${groups[key].length}</h3><div class="assetList">${rows}</div>` : "";
        })
        .join("");
  const notice = assetMocked
    ? '<div class="assetNotice">本地服务没有返回 /prod/temp，以下为示例数据；接入后同一视图直接读真实清单。</div>'
    : "";
  const empty = `<div class="assetList"><p>没有符合条件的临时素材。${assetState ? "可以切到「全部状态」再看看。" : "生成完成后会出现在这里。"}</p></div>`;
  showHistory(`${historyViewBar("assets")}${notice}${bars}<div class="historyActivity" role="status"></div>${body || empty}`);
  panel.classList.remove("matrix");
  syncHistoryActions();
  icons();
}

/**
 * 保留入库：目录选择复用 /lib/roots 与 /vault/tree，和后端一样只允许
 * 素材库根目录内的绝对路径。
 */
function keepAsset(id) {
  const record = assetRecords.find((item) => item.id === id);
  if (!record) return;
  const view = assetRecord(record);
  const d = modalStart(
    "keep",
    `保留入库 · ${view.name}`,
    `<label for="keepRoot">素材库目录</label>
    <select id="keepRoot"><option value="">读取中…</option></select>
    <label for="keepFolder">子目录</label>
    <select id="keepFolder"><option value="">（根目录）</option></select>
    <label for="keepPath">目标路径</label>
    <input id="keepPath" readonly value="">
    <small id="keepState"></small>
    <div class="row"><button id="keepGo" class="dark" ${assetBusy.has(view.id) ? "disabled" : ""}>${assetBusy.has(view.id) ? "保留中…" : "开始保留"}</button></div>
    <small id="keepTail"></small>`,
  );
  const rootSel = $("#keepRoot");
  const folderSel = $("#keepFolder");
  const pathBox = $("#keepPath");
  const state = $("#keepState");
  const tail = $("#keepTail");
  const go = $("#keepGo");
  const paintPath = () => {
    pathBox.value = targetDirOf(rootSel.value, folderSel.value);
  };
  const loadFolders = async () => {
    folderSel.innerHTML = '<option value="">（根目录）</option>';
    paintPath();
    if (!rootSel.value) return;
    folderSel.disabled = true;
    try {
      const folders = await vaultApi(`tree?${new URLSearchParams({ root: rootSel.value })}`);
      const list = (Array.isArray(folders) ? folders : []).sort((a, b) =>
        a.localeCompare(b, "zh-CN", { numeric: true }),
      );
      folderSel.insertAdjacentHTML(
        "beforeend",
        list.map((folder) => `<option value="${esc(folder)}">${esc(folder)}</option>`).join(""),
      );
    } catch {
      state.textContent = "读取子目录失败，可先保留到根目录，或稍后重试。";
    } finally {
      folderSel.disabled = false;
    }
  };
  libApi("roots")
    .then((list) => {
      d.dataset.roots = String(list.length);
      rootSel.innerHTML = (list || []).map((root) => `<option value="${esc(root)}">${esc(root)}</option>`).join("");
      if (!list?.length) {
        state.textContent = "还没有接入素材库目录，请先在素材库里接入一个目录。";
        go.disabled = true;
      }
      paintPath();
      return loadFolders();
    })
    .catch(() => {
      state.textContent = "读取素材库目录失败，请确认画布服务仍在运行。";
      go.disabled = true;
    });
  d.addEventListener("change", (event) => {
    if (event.target === rootSel) {
      loadFolders();
    } else if (event.target === folderSel) {
      paintPath();
    }
  });
  go.addEventListener("click", async () => {
    const targetDir = targetDirOf(rootSel.value, folderSel.value);
    if (!targetDir) {
      state.textContent = "请先选择素材库目录。";
      return;
    }
    assetBusy.add(view.id);
    go.disabled = true;
    go.textContent = "保留中…";
    state.textContent = `正在复制到 ${targetDir}…`;
    try {
      const res = await api("/prod/temp/keep", { assetId: view.id, targetDir }, "POST", fetch);
      const summary = keepSummaryOf(res.item || {});
      state.textContent = summary.targetPath
        ? `已保留：${summary.targetPath}`
        : "已保留到素材库。";
      tail.textContent = summary.digest ? `摘要 ${summary.digest.slice(0, 16)}` : "";
      const index = assetRecords.findIndex((item) => item.id === view.id);
      if (index >= 0 && res.item) assetRecords[index] = res.item;
      paintAssets();
    } catch (e) {
      state.textContent = keepErrorMessage(e.status, e.detail || e.message);
      if (e.status === 500) {
        // 复制失败时后端已落 keep_pending，刷新一次让卡片显示原因与下一步。
        try {
          const data = await api("/prod/temp", undefined, "GET", fetch);
          assetRecords = Array.isArray(data) ? data : (data?.items ?? []);
          paintAssets();
        } catch {
          assetRecords = assetRecords.map((item) => (item.id === view.id ? { ...item, state: "keep_pending", lastError: e.detail || e.message } : item));
          paintAssets();
        }
      }
    } finally {
      assetBusy.delete(view.id);
      go.disabled = false;
      go.textContent = "开始保留";
    }
  });
}

function paintHistory(limit = 24, recycle = false) {
  historyLimit = limit;
  // 没有回收区数据时不允许进入该视图，避免用一个空清单替换掉真实状态。
  historyRecycle = recycle = recycle && deletedItems !== null;
  const oldScroll = panel.scrollTop;
  const grid = readPref("historyMode") === "grid";
  const group = readPref("historyGroup") || "day";
  const bulk = `<div class="histBulk" hidden><span role="status"></span>${recycle
    ? actionBtn("restore-selected", "恢复所选", "undo") + actionBtn("purge-selected", "永久删除", "trash-2")
    : actionBtn("trash-selected", "移入回收区", "trash-2")}${actionBtn("clear-pick", "取消选择", "x")}</div>`;
  const views = historyViewBar(recycle ? "recycle" : "records");
  let html = views + (recycle ? "" :
    `<div class="histBar"><select aria-label="历史布局" data-change="history-mode">${optionsHtml({ grid: "矩阵平铺", flow: "单列流式" }, grid ? "grid" : "flow")}</select><select aria-label="按时间分组" data-change="history-group">${optionsHtml({ day: "按天", month: "按月", year: "按年", all: "全部时间" }, group)}</select></div>`) + bulk;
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
    html += deletedItems.map((r, i) => {
      const name = r.name || String(r.path || "").split(/[\\/]/).pop();
      const preview = r.url
        ? mediaHtml(r.url).replace("<video ", '<video preload="metadata" ').replace("<img ", '<img loading="lazy" ')
        : "";
      return `<div class="trashItem take"><label class="historyPick" title="选择"><input type="checkbox" data-change="trash-pick" data-idx="${i}" ${trashPicked.has(r.id) ? "checked" : ""} aria-label="选择 ${esc(name)}"></label>${preview}<p>${esc(name)}</p><small title="${esc(r.path)}">${esc(r.path)}</small><div class="takeTools">${actionBtn("restore-asset", "恢复原文件", "undo", { idx: i })}<button title="永久删除" aria-label="永久删除" data-action="purge-asset" data-idx="${i}">${icon("trash-2")}</button></div></div>`;
    }).join("") || "<p>回收区为空</p>";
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
      const pickable = typeof r.path === "string" && r.path && deletedItems !== null;
      const picked = historyPicked.has(historyKeyOf(r));
      html += `<div class="take"><label class="historyPick" title="${pickable ? "选择" : "此记录没有可回收的原文件"}"><input type="checkbox" data-change="history-pick" data-idx="${i}" ${picked ? "checked" : ""} ${pickable ? "" : "disabled"} aria-label="选择 ${esc(r.label)}"></label>${mediaHtml(r.url).replace("<video ", '<video preload="metadata" ').replace("<img ", '<img loading="lazy" ')}<small title="${esc(r.label)}">${dateOf(r) ? d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : ""}　${esc(r.label)}</small><div class="takeTools">${actionBtn("reuse-record", r.result ? "接重建" : "放入画布", "plus", { idx: i })}${r.text ? actionBtn("reuse-prompt", "提示词", "type", { idx: i }) : ""}${r.task ? `<button aria-label="复原为新画布" title="复原为新画布 · 含参数与参考素材" data-action="restore-take" data-idx="${i}">${icon("workflow")}</button>` : ""}<button title="删除到回收区" aria-label="删除到回收区" data-action="drop-asset" data-idx="${i}">${icon("trash-2")}</button></div></div>`;
    });
    if (prev) html += "</div>";
    if (records.length > limit) {
      html += actionBtn("more-history", `显示更多 · 共 ${records.length} 项`, "chevron-down");
    }
  }
  showHistory(html);
  panel.querySelector(recycle ? '.histViews button[aria-pressed="true"]' : ".histBar select").focus({ preventScroll: true });
  panel.classList.toggle("matrix", grid && !recycle);
  syncHistoryActions();
  updateHistoryBulk();
  updateHistoryJobs();
  if (limit > 24) panel.scrollTop = oldScroll;
}

const historyActions = createHistoryActions(syncHistoryActions);

function syncHistoryActions() {
  const activity = panel.querySelector(".historyActivity");
  if (!activity || panel.hidden) return;
  activity.textContent = historyBulkBusy ? historyBulkMessage : historyActions.messages().join(" · ");
  const tools = panel.querySelectorAll('[data-action="drop-asset"], [data-action="reuse-record"], [data-action="restore-asset"], [data-action="purge-asset"], [data-action="restore-take"]');
  for (const button of tools) {
    if (!(button instanceof HTMLButtonElement)) continue;
    const { action, idx } = button.dataset;
    const file = (action === "restore-asset" || action === "purge-asset" ? deletedItems : records)[idx];
    button.disabled = historyBulkBusy || !file || historyActions.busy(file) ||
      (action === "drop-asset" && (!file.path || deletedItems === null));
  }
}

function historyKeyOf(r) {
  return historyPath(r?.path) || r?.url || "";
}

// Picks are keyed by path (records) or archive id (trash), so a repaint after
// layout or group changes keeps the same rows selected.
function updateHistoryBulk() {
  const bar = panel.querySelector(".histBulk");
  if (!bar) return;
  if (historyRecycle) {
    const valid = new Set(deletedItems.map(item => item.id));
    for (const id of [...trashPicked]) if (!valid.has(id)) trashPicked.delete(id);
  } else {
    const valid = new Set(records.map(historyKeyOf).filter(Boolean));
    for (const key of [...historyPicked]) if (!valid.has(key)) historyPicked.delete(key);
  }
  const count = historyRecycle ? trashPicked.size : historyPicked.size;
  bar.hidden = count === 0;
  const label = bar.querySelector("span");
  if (label) label.textContent = `已选 ${count} 项`;
  for (const button of bar.querySelectorAll("button")) {
    if (button instanceof HTMLButtonElement) button.disabled = historyBulkBusy;
  }
}

async function trashSelected() {
  if (!isBoardWriter() || session.state.saveFailed) return toast("请在已保存最新修改的画布页中管理文件");
  if (deletedItems === null || historyBulkBusy) return;
  const picked = records.filter(r => historyPicked.has(historyKeyOf(r)));
  if (!picked.length) return;
  if (picked.some(r => typeof r.path !== "string" || !r.path)) {
    return toast("所选包含没有原文件的记录");
  }
  if (picked.some(r => mediaPaths(store.db.boards).some(p => historyPath(p) === historyPath(r.path)))) {
    return toast("所选文件仍被画布使用，请先移除对应节点或结果");
  }
  historyBulkBusy = true;
  historyBulkMessage = "正在移入回收区…";
  updateHistoryBulk();
  syncHistoryActions();
  try {
    const res = await prod("trash", {
      items: picked.map(r => ({ path: r.path, taskId: r.taskId || "", source: r.source || "" })),
    });
    const missing = Array.isArray(res?.missing) ? res.missing : [];
    for (const item of missing) {
      if (item?.source === "studio" && item.taskId) {
        await api("/t/api/history/" + encodeURIComponent(item.taskId), undefined, "DELETE").catch(() => {});
      }
    }
    if (res?.errors?.length) toast(`有 ${res.errors.length} 项未能移入回收区`);
    historyPicked.clear();
    trashPicked.clear();
  } catch {
    toast("暂时无法确认回收操作，请核对文件");
  } finally {
    historyBulkBusy = false;
    updateHistoryBulk();
    syncHistoryActions();
  }
  return historyPanel(historyLimit, false);
}

async function restoreSelected() {
  if (historyBulkBusy) return;
  const picked = deletedItems.filter(item => trashPicked.has(item.id));
  if (!picked.length) return;
  historyBulkBusy = true;
  historyBulkMessage = "正在恢复所选…";
  updateHistoryBulk();
  syncHistoryActions();
  try {
    const res = await prod("trash", { restore: picked.map(item => item.id) });
    if (res?.errors?.length) toast(`有 ${res.errors.length} 项未能恢复`);
    trashPicked.clear();
  } catch {
    toast("暂时无法确认恢复操作，请核对文件");
  } finally {
    historyBulkBusy = false;
    updateHistoryBulk();
    syncHistoryActions();
  }
  return historyPanel(historyLimit, true);
}

// Purging is irreversible, so the archive row is the only way in and Studio's
// own history row is deleted with it.
async function purgeAssets(items) {
  if (historyBulkBusy) return;
  const picked = items.filter(Boolean);
  if (!picked.length) return;
  if (!confirm(`永久删除所选 ${picked.length} 项？回收区文件会被彻底移除，无法恢复。`)) return;
  historyBulkBusy = true;
  historyBulkMessage = "正在永久删除…";
  updateHistoryBulk();
  syncHistoryActions();
  try {
    const res = await prod("trash", { purge: picked.map(item => item.id) });
    const purged = Array.isArray(res?.purged) ? res.purged : [];
    for (const item of purged) {
      if (item?.source === "studio" && item.taskId) {
        await api("/t/api/history/" + encodeURIComponent(item.taskId), undefined, "DELETE").catch(() => {});
      }
    }
    if (res?.errors?.length) toast(`有 ${res.errors.length} 项未能永久删除`);
    for (const item of picked) trashPicked.delete(item.id);
  } catch {
    toast("暂时无法确认删除操作，请核对文件");
  } finally {
    historyBulkBusy = false;
    updateHistoryBulk();
    syncHistoryActions();
  }
  return historyPanel(historyLimit, true);
}

function purgeAsset(i) {
  return purgeAssets([deletedItems[i]]);
}

function purgeSelected() {
  return purgeAssets(deletedItems.filter(item => trashPicked.has(item.id)));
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
  const workflow = workflowForRestore(p.video_submode || "");
  if (!workflow) {
    return toast("这类任务请在原版 Studio 中复用");
  }
  const b = createBoard("video", uid, names);
  const [txt, file, v] = b.nodes;
  txt.text = p.prompt || r.text || "";
  const refFields = workflowPayloadFields(workflow);
  const refs = refFields.flatMap((k) => [p[k]].flat()).filter(Boolean);
  if (refs.some((x) => typeof x !== "string" || !x.replaceAll("\\", "/").includes("/outputs/"))) {
    return toast("包含外部参考，请在原版 Studio 中复用");
  }
  const guard = workflow.restoreGuard;
  if (guard && p[guard.when] && !p[guard.requires]) {
    return toast(guard.message);
  }
  for (const k of [...workflowRestoreStripFields(), "prompt", "out_name", "batch_count"]) {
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
  if (!isBoardWriter() || session.state.saveFailed) return toast("请在已保存最新修改的画布页中管理文件");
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
  return historyPanel(historyLimit, historyRecycle);
}

const refreshAll = visiblePoll(async () => {
  const { studio, health } = await statusStore.refreshAll();
  provider.refreshOnReconnect(Boolean($(".modelHint")));
  store.current.nodes.forEach(syncPixels);
  const source = JSON.stringify([studio.version, studio.models, statusStore.schema]);
  queuePressure(source !== pressureSource);
  pressureSource = source;
  const light = serviceLight(statusStore.ports);
  const healthEl = $("#health");
  healthEl.innerHTML = `<span class="dot ${light}"></span>服务${studio.version ? `<span class="version">${esc(studio.version)}</span>` : ""}`;
  healthEl.classList.toggle("online", light === "online");
  renderCanvasHints();
  // Keep the service lamp live: an outage after a healthy start must show too.
  return true;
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
  // One lamp per service: green when connected, red when the probe says offline.
  const mark = (id, ok) => {
    const row = $("#" + id)?.closest("div");
    if (!row) return;
    row.classList.toggle("svc-online", ok === true);
    row.classList.toggle("svc-offline", ok === false);
  };
  $("#studioState").textContent = describe(studio);
  $("#mieState").textContent = describe(health.engine);
  $("#comfyState").textContent = describe(health.comfy);
  mark("studioState", studio?.ok === true || !!studio?.version);
  mark("mieState", health.engine?.ok === true);
  mark("comfyState", health.comfy?.ok === true);
  const warnings = $("#serviceWarnings");
  const missingModels = health.warnings || [];
  const connected = health.comfy?.ok && health.engine?.ok;
  warnings.textContent = missingModels.length
    ? `${connected ? "服务已连接 · 模型缺失（影响 Mie 高清重建）：" : "Mie 未就绪："}\n${missingModels.join("\n")}`
    : "";
  warnings.hidden = !warnings.textContent;
}

statusStore.subscribe(paintServices);

function servicesPanel() {
  const service = (label, id, href) =>
    `<div><dt><span class="svcDot" aria-hidden="true"></span><a target="_blank" rel="noopener" href="${href}">${label} ↗</a></dt><dd id="${id}"></dd></div>`;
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

function sceneNumberField(n, field, label, value, step = "0.1", disabled = false) {
  return `<label>${label}<input type="number" step="${step}" value="${esc(value)}" data-change="scene-field" data-node="${n.id}" data-field="${field}" ${disabled ? "disabled" : ""}></label>`;
}

function sceneCameraField(n, field, label, value, step = "0.1", disabled = false) {
  return `<label>${label}<input type="number" step="${step}" value="${esc(value)}" data-change="scene-camera" data-node="${n.id}" data-field="${field}" ${disabled ? "disabled" : ""}></label>`;
}

function sceneMotionField(n, part, field, label, value, step = "0.1", disabled = false) {
  return `<label>${label}<input type="number" step="${step}" value="${esc(value)}" data-change="scene-motion" data-node="${n.id}" data-part="${part}" data-field="${field}" ${disabled ? "disabled" : ""}></label>`;
}

function sceneTargetOf(n) {
  const target = n.targetId ? get(n.targetId) : null;
  return target?.k === "video" ? target : null;
}

function sceneUiDoc(n) {
  return sceneCandidates.get(n.id)?.doc || sceneDocFromNode(n);
}

function sceneEditLocked(n) {
  return sceneCandidates.has(n.id) || sceneAiBusy.has(n.id) || sceneBusy.has(n.id);
}

function sceneSourceStory(n) {
  if (n.sourceStoryId) {
    const source = get(n.sourceStoryId);
    if (source?.k === "story") return source;
  }
  const stories = store.current.nodes.filter((m) => m.k === "story");
  return stories.length === 1 ? stories[0] : null;
}

function sceneTargetPrompt(n) {
  const target = sceneTargetOf(n);
  if (!target) return "";
  return (target.links || [])
    .map((id) => get(id))
    .filter((m) => m?.k === "text" && typeof m.text === "string" && m.text.trim())
    .map((m) => m.text.trim())
    .join("\n");
}

function sceneReferenceNodes(n) {
  return store.current.nodes.filter((m) => m.k === "file" && m.sceneRefOwner === n.id);
}

function sceneAssetRefIds(doc) {
  const ids = new Set();
  if (doc?.backplate?.refId) ids.add(doc.backplate.refId);
  for (const obj of doc?.objects || []) if (obj.shape === "billboard" && obj.imageRef) ids.add(obj.imageRef);
  return ids;
}

function sceneAssetsForDoc(n, doc = sceneDocFromNode(n)) {
  const ids = sceneAssetRefIds(doc);
  if (!ids.size) return {};
  const files = new Map(store.current.nodes.filter((m) => m.k === "file").map((m) => [m.id, m]));
  const assets = {};
  for (const ref of doc.references || []) {
    if (!ids.has(ref.id)) continue;
    const file = files.get(ref.fileNodeId);
    if (file?.path) assets[ref.id] = { path: file.path };
  }
  return assets;
}

function sceneRefLimit(kind) {
  if (kind === "scene") return SCENE_LIMITS.sceneImagesMax;
  if (kind === "sketch") return SCENE_LIMITS.sketchImagesMax;
  return SCENE_LIMITS.characterImagesMax;
}

function sceneRefCounts(n) {
  const counts = { scene: 0, character: 0, sketch: 0 };
  for (const m of sceneReferenceNodes(n)) {
    if (counts[m.sceneRefKind] !== undefined) counts[m.sceneRefKind] += 1;
  }
  return counts;
}

function syncSceneRefs(n) {
  const doc = sceneDocFromNode(n);
  const references = sceneReferenceNodes(n).map((m) => ({
    id: m.sceneRefId,
    kind: m.sceneRefKind,
    label: m.sceneRefLabel,
    fileNodeId: m.id,
    sendToVideo: Boolean(m.sceneRefSend),
  }));
  if (references.length) doc.references = references;
  else delete doc.references;
  if (doc.backplate) {
    const sceneRef = references.find((r) => r.id === doc.backplate.refId && r.kind === "scene");
    if (!sceneRef) delete doc.backplate;
  }
  const characterRefs = new Set(references.filter((r) => r.kind === "character").map((r) => r.id));
  doc.objects = doc.objects.filter((obj) => !(obj.shape === "billboard" && !characterRefs.has(obj.imageRef)));
  return commitSceneDoc(n, doc, "scene-refs");
}

function addSceneRefFromCanvas(n, token) {
  if (sceneEditLocked(n)) return toast("请先应用或放弃 AI 候选");
  const at = String(token).indexOf(":");
  if (at < 0) return;
  const kind = String(token).slice(0, at);
  const nodeId = String(token).slice(at + 1);
  const source = get(nodeId);
  if (!SCENE_REF_KINDS[kind] || !source || source.k !== "file" || !source.path || !SCENE_REF_IMAGES_RE.test(source.path)) {
    return toast("请选择一张图片素材");
  }
  if (source.sceneRefOwner && source.sceneRefOwner !== n.id) return toast("该素材已属于另一个场景的参考图");
  if (source.sceneRefOwner === n.id) return toast("这张图已经在参考图里");
  const counts = sceneRefCounts(n);
  if (counts[kind] >= sceneRefLimit(kind)) {
    return toast(kind === "character" ? "人物参考图最多 6 张" : kind === "scene" ? "场景图最多 1 张" : "草图最多 1 张");
  }
  source.sceneRefOwner = n.id;
  source.sceneRefId = `ref_${uid()}`;
  source.sceneRefKind = kind;
  source.sceneRefLabel = kind === "character" ? `角色 ${counts.character + 1}` : SCENE_REF_KINDS[kind];
  source.sceneRefSend = kind === "character";
  return syncSceneRefs(n);
}

function updateSceneRef(n, refId, field, value) {
  if (sceneEditLocked(n)) return toast("请先应用或放弃 AI 候选");
  const ref = sceneReferenceNodes(n).find((m) => m.sceneRefId === refId);
  if (!ref) return;
  if (field === "kind") {
    if (!SCENE_REF_KINDS[value]) return;
    const counts = sceneRefCounts(n);
    counts[ref.sceneRefKind] -= 1;
    if (counts[value] >= sceneRefLimit(value)) {
      toast(value === "character" ? "人物参考图最多 6 张" : value === "scene" ? "场景图最多 1 张" : "草图最多 1 张");
      draw();
      return;
    }
    ref.sceneRefKind = value;
  } else if (field === "label") {
    const label = String(value).trim().slice(0, 80);
    if (!label) {
      toast("参考图名称不能为空");
      draw();
      return;
    }
    ref.sceneRefLabel = label;
  } else if (field === "send") {
    ref.sceneRefSend = Boolean(value);
  } else {
    return;
  }
  return syncSceneRefs(n);
}

function removeSceneRef(n, refId) {
  if (sceneEditLocked(n)) return toast("请先应用或放弃 AI 候选");
  const ref = sceneReferenceNodes(n).find((m) => m.sceneRefId === refId);
  if (!ref) return;
  for (const key of ["sceneRefOwner", "sceneRefId", "sceneRefKind", "sceneRefLabel", "sceneRefSend"]) delete ref[key];
  return syncSceneRefs(n);
}

function setSceneBackplate(n, refId, enabled) {
  if (sceneEditLocked(n)) return toast("请先应用或放弃 AI 候选");
  const ref = sceneReferenceNodes(n).find((m) => m.sceneRefId === refId);
  if (!ref || ref.sceneRefKind !== "scene") return toast("背景板必须使用场景图");
  const doc = sceneDocFromNode(n);
  if (enabled) doc.backplate = { refId };
  else if (doc.backplate?.refId === refId) delete doc.backplate;
  else return;
  commitSceneDoc(n, doc, "scene-backplate");
}

function toggleSceneBillboard(n, refId, enabled) {
  if (sceneEditLocked(n)) return toast("请先应用或放弃 AI 候选");
  const doc = sceneDocFromNode(n);
  const existing = doc.objects.filter((obj) => obj.shape === "billboard" && obj.imageRef === refId);
  if (enabled) {
    if (existing.length) return;
    const ref = sceneReferenceNodes(n).find((m) => m.sceneRefId === refId && m.sceneRefKind === "character");
    if (!ref) return toast("立牌必须使用人物参考图");
    if (doc.objects.filter((obj) => obj.role === "mannequin").length >= SCENE_LIMITS.charactersMax) {
      return toast("人物最多 3 个（立牌也计入）");
    }
    if (doc.objects.length >= SCENE_LIMITS.objectsMax) return toast("场景对象已达上限 80 个");
    doc.objects.push({
      id: `bill_${uid()}`,
      name: `立牌 ${ref.sceneRefLabel || "角色"}`,
      role: "mannequin",
      shape: "billboard",
      center: [0, 0, 0.85],
      size: [0.6, 0.05, 1.7],
      yaw: 0,
      color: SCENE_PALETTE.mannequin,
      imageRef: refId,
    });
  } else {
    if (!existing.length) return;
    doc.objects = doc.objects.filter((obj) => !(obj.shape === "billboard" && obj.imageRef === refId));
    if (!doc.objects.length) return toast("场景至少保留一个对象");
  }
  commitSceneDoc(n, doc, "scene-billboard");
}

async function uploadSceneRefFile(n, file, kind) {
  if (sceneEditLocked(n)) return toast("请先应用或放弃 AI 候选");
  if (!SCENE_REF_KINDS[kind] || !file) return;
  if (!String(file.type || "").startsWith("image/")) return toast("请上传图片文件");
  const counts = sceneRefCounts(n);
  if (counts[kind] >= sceneRefLimit(kind)) {
    return toast(kind === "character" ? "人物参考图最多 6 张" : kind === "scene" ? "场景图最多 1 张" : "草图最多 1 张");
  }
  try {
    const form = new FormData();
    form.append("file", file);
    const uploaded = await api("/t/api/upload", form);
    if (!uploaded?.path || !uploaded?.url) throw Error("上传未返回文件路径");
    const label = kind === "character" ? `角色 ${counts.character + 1}` : kind === "scene" ? "场景图" : "手绘草图";
    const spot = freeSpot(n.x + 430, n.y + 240 * (sceneReferenceNodes(n).length + 1), 300, 220);
    const node = {
      ...createNode("file", spot.x, spot.y, [], uid),
      path: uploaded.path,
      url: typeof uploaded.url === "string" && uploaded.url.trim() ? STUDIO_ORIGIN + uploaded.url : "",
      note: label,
      sceneRefOwner: n.id,
      sceneRefId: `ref_${uid()}`,
      sceneRefKind: kind,
      sceneRefLabel: label,
      sceneRefSend: kind === "character",
    };
    store.current.nodes.push(node);
    syncSceneRefs(n);
    toast(`已添加参考图 · ${label}`);
  } catch (error) {
    toast("上传参考图失败 · " + (error?.message || "请稍后重试"));
  }
}

function sceneAiInput(n) {
  const input = el(n)?.querySelector('[data-input="scene-ai-instruction"]');
  return input instanceof HTMLInputElement ? input.value.trim() : "";
}

async function askSceneModel(instruction, text, refs) {
  const cfg = await callTool("config");
  const cloud = !isLocalUrl(cfg.base);
  const issue = modelIssue(cfg);
  if (issue) throw Error(issue + "，请打开模型设置");
  if (
    cloud &&
    !confirm(
      `向 ${cfg.base} 的 ${cfg.model} 发送本次场景布景请求${
        refs?.length ? `及 ${refs.length} 张参考图` : ""
      }，可能产生费用。`,
    )
  ) {
    throw Error("已取消模型调用");
  }
  const answer = await prod("ai", { refs, ...cfg, instruction, text, consent: cloud });
  return answer.text;
}

async function runSceneAiForNode(n, mode, instruction = "") {
  if (!n || sceneAiBusy.has(n.id)) return;
  const changing = mode === "revise" || n.sceneDoc;
  const current = sceneCandidates.get(n.id)?.doc || sceneDocFromNode(n);
  if (mode === "revise" && !instruction) return toast("请先写一句想让 AI 怎么改");
  const story = sceneSourceStory(n);
  const target = sceneTargetOf(n);
  const contextText = sceneContextText({ scene: n, story, target, prompt: sceneTargetPrompt(n) });
  const refs = sceneAiRefs(sceneReferenceNodes(n));
  if (!contextText.trim() && !instruction.trim() && !refs.length) {
    return toast("先写一句场景描述或传一张参考图");
  }
  const shot = sceneShotForTarget(target).shot || sceneShotForTarget(null).shot;
  sceneAiBusy.add(n.id);
  draw();
  try {
    const result = await runSceneAi({
      mode,
      instruction,
      baseDoc: changing && mode === "revise" ? current : null,
      contextText,
      refs,
      shot,
      ask: askSceneModel,
    });
    if (!result.ok) {
      toast("AI 布景失败 · " + (result.error || "请稍后重试"));
      return;
    }
    if (!result.doc.objects.some((obj) => obj.id === sceneSelection.get(n.id))) {
      sceneSelection.set(n.id, result.doc.objects[0]?.id);
    }
    sceneCandidates.set(n.id, {
      kind: mode,
      doc: result.doc,
      summary: result.summary,
      intent: result.intent,
      warnings: result.warnings || [],
      attempts: result.attempts,
    });
    toast(mode === "generate" ? "AI 场景候选已生成" : "AI 修改候选已生成");
  } catch (error) {
    toast("AI 布景失败 · " + (error?.message || "请稍后重试"));
  } finally {
    sceneAiBusy.delete(n.id);
    draw();
  }
}

function applySceneCandidate(n) {
  const candidate = sceneCandidates.get(n.id);
  if (!candidate) return;
  const check = validateSceneDoc(candidate.doc);
  if (!check.ok) return toast(check.issues[0] || "AI 场景候选无效");
  snapshot();
  n.sceneDoc = JSON.parse(JSON.stringify(check.doc));
  n.boxes = boxesFromSceneDoc(n.sceneDoc);
  sceneCandidates.delete(n.id);
  if (!n.sceneDoc.objects.some((obj) => obj.id === sceneSelection.get(n.id))) {
    sceneSelection.set(n.id, n.sceneDoc.objects[0]?.id);
  }
  save();
  draw();
  toast("已应用 AI 场景候选");
}

function discardSceneCandidate(n) {
  if (!sceneCandidates.has(n.id)) return;
  sceneCandidates.delete(n.id);
  draw();
  toast("已放弃 AI 场景候选");
}

function sceneNodeHtml(n) {
  const doc = sceneUiDoc(n);
  const candidate = sceneCandidates.get(n.id);
  const locked = sceneEditLocked(n);
  const aiBusy = sceneAiBusy.has(n.id);
  const dis = locked ? "disabled" : "";
  let selectedId = sceneSelection.get(n.id);
  if (!doc.objects.some((obj) => obj.id === selectedId)) selectedId = doc.objects[0]?.id;
  if (selectedId) sceneSelection.set(n.id, selectedId);
  const selected = doc.objects.find((obj) => obj.id === selectedId) || null;
  const targets = store.current.nodes.filter((m) => m.k === "video");
  const target = sceneTargetOf(n);
  const shotInfo = sceneShotForTarget(target);
  const shotText = shotInfo.shot
    ? `${shotInfo.shot.width}×${shotInfo.shot.height} · ${shotInfo.shot.seconds.toFixed(2)} 秒 · ${shotInfo.shot.fps}fps`
    : shotInfo.issues.join("；");
  const targetOptions =
    `<option value="">默认 · 16:9 · 5 秒</option>` +
    targets
      .map(
        (m) =>
          `<option value="${esc(m.id)}" ${m.id === target?.id ? "selected" : ""}>${esc(m.note || m.idea || `视频 ${m.id.slice(-4)}`)}</option>`,
      )
      .join("");
  const rows = doc.objects
    .map(
      (obj) =>
        `<button type="button" class="sceneObjectRow${obj.id === selectedId ? " selected" : ""}" data-action="scene-select" data-node="${n.id}" data-arg="${esc(obj.id)}" aria-pressed="${obj.id === selectedId}"><i class="sceneSwatch" style="--swatch:${esc(obj.color)}"></i><span>${esc(obj.name)}</span><small>${SCENE_ROLE_LABELS[obj.role] || obj.role}</small></button>`,
    )
    .join("");
  const motionFields =
    selected?.role === "mannequin"
      ? selected.motion
        ? `<div class="sceneMotionFields"><div class="sceneSectionHead"><strong>人物走位（整体）</strong><div class="sp"></div><button type="button" data-action="scene-motion-clear" data-node="${n.id}" ${dis}>清除走位</button></div><div class="sceneMotionGrid">${sceneMotionField(n, "start", "center.0", "起 X", selected.motion.start.center[0], "0.1", locked)}${sceneMotionField(n, "start", "center.1", "起 Y", selected.motion.start.center[1], "0.1", locked)}${sceneMotionField(n, "start", "center.2", "起 Z", selected.motion.start.center[2], "0.1", locked)}${sceneMotionField(n, "start", "yaw", "起朝向°", selected.motion.start.yaw, "1", locked)}${sceneMotionField(n, "end", "center.0", "终 X", selected.motion.end.center[0], "0.1", locked)}${sceneMotionField(n, "end", "center.1", "终 Y", selected.motion.end.center[1], "0.1", locked)}${sceneMotionField(n, "end", "center.2", "终 Z", selected.motion.end.center[2], "0.1", locked)}${sceneMotionField(n, "end", "yaw", "终朝向°", selected.motion.end.yaw, "1", locked)}</div><small>只做整体平移和转身；步伐与表演交给视频模型。</small></div>`
        : `<div class="sceneObjectActions"><button type="button" data-action="scene-motion-enable" data-node="${n.id}" ${dis}>+ 设置人物走位</button></div>`
      : "";
  const fields = selected
    ? `<div class="sceneObjectFields">
      <label>名称<input type="text" maxlength="80" value="${esc(selected.name)}" data-change="scene-field" data-node="${n.id}" data-field="name" ${dis}></label>
      <label>角色<select data-change="scene-field" data-node="${n.id}" data-field="role" ${dis}>${optionsHtml(SCENE_ROLE_LABELS, selected.role)}</select></label>
      <label>形状<select data-change="scene-field" data-node="${n.id}" data-field="shape" ${selected.shape === "mannequin" || locked ? "disabled" : ""}>${optionsHtml(SCENE_SHAPE_LABELS, selected.shape)}</select></label>
      <label>颜色<input type="color" value="${esc(selected.color)}" data-change="scene-field" data-node="${n.id}" data-field="color" ${dis}></label>
      ${sceneNumberField(n, "center.0", "中心 X", selected.center[0], "0.1", locked)}
      ${sceneNumberField(n, "center.1", "中心 Y", selected.center[1], "0.1", locked)}
      ${sceneNumberField(n, "center.2", "中心 Z", selected.center[2], "0.1", locked)}
      ${sceneNumberField(n, "size.0", "宽", selected.size[0], "0.1", locked)}
      ${sceneNumberField(n, "size.1", "深", selected.size[1], "0.1", locked)}
      ${sceneNumberField(n, "size.2", "高", selected.size[2], "0.1", locked)}
      ${sceneNumberField(n, "yaw", "朝向°", selected.yaw, "1", locked)}
      <div class="sceneObjectActions"><button type="button" data-action="scene-duplicate" data-node="${n.id}" ${dis}>复制</button><button type="button" data-action="scene-delete" data-node="${n.id}" ${dis}>删除</button></div>
    </div>`
    : "<small>还没有对象。</small>";
  const cam = doc.camera;
  const pt = Math.round((scenePreviewT.get(n.id) ?? 0) * 100);
  const cameraFields = [
    ["lens_mm", "镜头 mm", cam.lens_mm, "1"],
    ["start.position.0", "起点 X", cam.start.position[0]],
    ["start.position.1", "起点 Y", cam.start.position[1]],
    ["start.position.2", "起点 Z", cam.start.position[2]],
    ["start.target.0", "起看 X", cam.start.target[0]],
    ["start.target.1", "起看 Y", cam.start.target[1]],
    ["start.target.2", "起看 Z", cam.start.target[2]],
    ["end.position.0", "终点 X", cam.end.position[0]],
    ["end.position.1", "终点 Y", cam.end.position[1]],
    ["end.position.2", "终点 Z", cam.end.position[2]],
    ["end.target.0", "终看 X", cam.end.target[0]],
    ["end.target.1", "终看 Y", cam.end.target[1]],
    ["end.target.2", "终看 Z", cam.end.target[2]],
  ]
    .map(([field, label, value, step]) => sceneCameraField(n, field, label, value, step, locked))
    .join("");
  const busy = sceneBusy.has(n.id);
  const stale = Boolean(n.sceneRender) && isSceneRenderStale(n);
  const status = busy
    ? "正在渲染参考包…"
    : !n.sceneRender
      ? "尚未渲染参考包"
      : stale
        ? "场景或目标已改动，参考包已过期，请重新渲染"
        : `参考包已就绪 · ${n.sceneRender.id}`;
  const refs = Object.fromEntries(sceneRefNodes(n).map((m) => [m.sceneRole, m]));
  const canAttach = Boolean(
    target && n.sceneRender && !stale && !locked && refs.first && refs.last && refs.guide,
  );
  const renderButton = `<button type="button" class="dark" data-action="scene-render" data-node="${n.id}" ${busy || locked || !shotInfo.shot ? "disabled" : ""}>${icon("film")}渲染参考包</button>`;
  const exportButton = `<button type="button" data-action="scene-export" data-node="${n.id}" ${busy || locked ? "disabled" : ""}>${icon("download")}保存 .blend</button>`;
  const attachButton = `<button type="button" data-action="scene-attach" data-node="${n.id}" ${canAttach ? "" : "disabled"}>${icon("link")}接入视频节点</button>`;
  const candidateBar = candidate
    ? `<div class="sceneCandidateBar" role="status"><strong>AI 候选 · 未应用</strong><span class="sceneCandidateSummary">${esc(candidate.summary || "候选场景")}</span><div class="sp"></div><button type="button" class="dark" data-action="scene-candidate-apply" data-node="${n.id}" ${aiBusy ? "disabled" : ""}>应用</button><button type="button" data-action="scene-candidate-discard" data-node="${n.id}" ${aiBusy ? "disabled" : ""}>放弃</button></div>`
    : "";
  const aiBar = `<div class="sceneAiBar">
      <button type="button" class="dark" data-action="scene-ai-run" data-node="${n.id}" ${aiBusy ? "disabled" : ""}>${icon("sparkles")}AI 布景</button>
      <button type="button" data-action="scene-ai-reset" data-node="${n.id}" ${aiBusy ? "disabled" : ""}>重新搭一版</button>
      <label class="sceneAiInstruction">告诉 AI 怎么改<input type="text" maxlength="200" placeholder="例如：左边楼加高一点，镜头推近" data-input="scene-ai-instruction" data-node="${n.id}" ${aiBusy ? "disabled" : ""}></label>
      <button type="button" data-action="scene-ai-revise" data-node="${n.id}" ${aiBusy ? "disabled" : ""}>修改</button>
      ${aiBusy ? '<small class="sceneAiBusy" role="status">AI 正在布景…</small>' : '<small class="sceneAiBusy" role="status"></small>'}
    </div>`;
  const refNodes = sceneReferenceNodes(n);
  const refCounts = sceneRefCounts(n);
  const eligibleRefs = store.current.nodes.filter(
    (m) =>
      m.k === "file" &&
      m.path &&
      SCENE_REF_IMAGES_RE.test(m.path) &&
      m.sceneRefOwner !== n.id &&
      !m.sceneOwner &&
      !m.sceneRefOwner,
  );
  const refOptions = eligibleRefs.length
    ? `<option value="">从画布图片素材添加…</option>` +
      Object.entries(SCENE_REF_KINDS)
        .map(
          ([kind, label]) =>
            `<optgroup label="作为${label}">${eligibleRefs.map((m) => `<option value="${kind}:${esc(m.id)}">${esc(m.note || m.path.split(/[\\/]/).pop() || m.id)}</option>`).join("")}</optgroup>`,
        )
        .join("")
    : `<option value="">画布上没有其他图片素材</option>`;
  const refRows = refNodes.length
    ? refNodes
        .map((m) => {
          const extras =
            m.sceneRefKind === "scene"
              ? `<label class="sceneRefBackplate"><input type="checkbox" ${doc.backplate?.refId === m.sceneRefId ? "checked" : ""} data-change="scene-ref-backplate" data-node="${n.id}" data-ref="${esc(m.sceneRefId)}" ${dis}>背景板</label>`
              : m.sceneRefKind === "character"
                ? `<label class="sceneRefBillboard"><input type="checkbox" ${doc.objects.some((o) => o.shape === "billboard" && o.imageRef === m.sceneRefId) ? "checked" : ""} data-change="scene-ref-billboard" data-node="${n.id}" data-ref="${esc(m.sceneRefId)}" ${dis}>立牌</label>`
                : "";
          return `<div class="sceneRefRow" data-ref-id="${esc(m.sceneRefId)}"><span class="sceneRefKind">${esc(SCENE_REF_KINDS[m.sceneRefKind] || m.sceneRefKind)}</span><label>类别<select data-change="scene-ref-kind" data-node="${n.id}" data-ref="${esc(m.sceneRefId)}" ${dis}>${optionsHtml(SCENE_REF_KINDS, m.sceneRefKind)}</select></label><label>名称<input type="text" maxlength="80" value="${esc(m.sceneRefLabel || "")}" data-change="scene-ref-label" data-node="${n.id}" data-ref="${esc(m.sceneRefId)}" ${dis}></label><label class="sceneRefSend"><input type="checkbox" ${m.sceneRefSend ? "checked" : ""} data-change="scene-ref-send" data-node="${n.id}" data-ref="${esc(m.sceneRefId)}" ${dis}>送视频</label>${extras}<button type="button" data-action="scene-ref-remove" data-node="${n.id}" data-ref="${esc(m.sceneRefId)}" ${dis}>移除</button></div>`;
        })
        .join("")
    : "<small>还没有参考图。</small>";
  const referencePanel = `<section class="sceneRefPanel" aria-label="场景参考图">
    <div class="sceneSectionHead"><strong>AI 参考图</strong><small>场景 ${refCounts.scene}/1 · 人物 ${refCounts.character}/6 · 草图 ${refCounts.sketch}/1</small></div>
    <div class="sceneRefAdd">
      <select data-change="scene-ref-add" data-node="${n.id}" aria-label="从画布添加参考图" ${dis}>${refOptions}</select>
      <label class="sceneRefUpload">上传场景图<input type="file" accept="image/png,image/jpeg,image/webp,image/bmp" data-change="scene-ref-upload" data-node="${n.id}" data-kind="scene" ${dis}></label>
      <label class="sceneRefUpload">上传人物图<input type="file" accept="image/png,image/jpeg,image/webp,image/bmp" data-change="scene-ref-upload" data-node="${n.id}" data-kind="character" ${dis}></label>
      <label class="sceneRefUpload">上传草图<input type="file" accept="image/png,image/jpeg,image/webp,image/bmp" data-change="scene-ref-upload" data-node="${n.id}" data-kind="sketch" ${dis}></label>
    </div>
    <div class="sceneRefList">${refRows}</div>
    <small>参考图给 AI 看；勾选“送视频”的原图会随首尾帧一起送进目标视频。</small>
  </section>`;
  return `<canvas width="400" height="232"></canvas>
    ${candidateBar}
    <div class="scenePreviewBar"><input aria-label="预览相机时间" type="range" min="0" max="100" step="1" value="${pt}" data-input="scene-preview-t" data-node="${n.id}"><span>${pt}%</span></div>
    <small class="sceneShotInfo">参考画面：${esc(shotText)}</small>
    ${aiBar}
    ${referencePanel}
    <div class="workBtns">${exportButton}${renderButton}</div>
    <div class="sceneRenderBar"><small class="sceneRenderState" role="status">${esc(status)}</small><div class="sp"></div>${attachButton}</div>
    <section class="sceneEditor" aria-label="场景编辑">
      <div class="sceneSectionHead"><strong>场景对象 · ${doc.objects.length}</strong><div class="sp"></div><button type="button" data-action="scene-add-box" data-node="${n.id}" ${dis}>+ 体块</button><button type="button" data-action="scene-add-prop" data-node="${n.id}" ${dis}>+ 道具</button><button type="button" data-action="scene-add-mannequin" data-node="${n.id}" ${dis}>+ 人偶</button></div>
      <div class="sceneObjects">${rows}</div>
      ${fields}
      ${motionFields}
      <div class="sceneCameraFields">
        <div class="sceneSectionHead"><strong>相机与运镜</strong></div>
        <label>目标视频<select data-change="scene-target" data-node="${n.id}" ${dis}>${targetOptions}</select></label>
        <label>运镜预设<select data-change="scene-camera-preset" data-node="${n.id}" ${dis}>${optionsHtml(SCENE_MOTION_LABELS, cam.motion)}</select></label>
        <label>缓动<select data-change="scene-camera-easing" data-node="${n.id}" ${dis}>${optionsHtml({ ease_in_out: "平滑", linear: "线性" }, cam.easing)}</select></label>
        <div class="sceneCameraGrid">${cameraFields}</div>
      </div>
    </section>`;
}

function paintScene(n) {
  const canvas = el(n)?.querySelector("canvas");
  if (!canvas) return;
  const doc = sceneUiDoc(n);
  paintSceneCanvas(canvas, doc, scenePreviewT.get(n.id) ?? 0, { images: scenePreviewImages(n, doc) });
}

function scenePreviewImage(url) {
  if (!url) return null;
  const cached = scenePreviewImageCache.get(url);
  if (cached) return cached;
  const image = new Image();
  image.addEventListener("load", () => {
    for (const node of store.current.nodes) if (node.k === "scene") paintScene(node);
  });
  image.src = url;
  scenePreviewImageCache.set(url, image);
  return image;
}

function scenePreviewImages(n, doc = sceneUiDoc(n)) {
  const files = new Map(sceneReferenceNodes(n).map((m) => [m.id, m]));
  const images = {};
  for (const ref of doc.references || []) {
    const file = files.get(ref.fileNodeId);
    if (file?.url) images[ref.id] = scenePreviewImage(file.url);
  }
  return images;
}

function commitSceneDoc(n, doc, reason = "scene-edit") {
  if (sceneCandidates.has(n.id) || sceneAiBusy.has(n.id)) {
    toast("请先应用或放弃 AI 候选");
    return false;
  }
  const check = validateSceneDoc(doc);
  if (!check.ok) {
    toast(check.issues[0] || "场景数据无效");
    draw();
    return false;
  }
  snapshot();
  n.sceneDoc = doc;
  n.boxes = boxesFromSceneDoc(doc);
  save();
  draw();
  return true;
}

function addSceneObject(n, role, shape) {
  const doc = sceneDocFromNode(n);
  if (doc.objects.length >= 80) return toast("场景对象已达上限 80 个");
  const id = `obj_${uid()}`;
  const index = doc.objects.length;
  /** @type {number[][]} */
  const offsets = [
    [0, 0, 1, 2, 2, 2],
    [1.8, -1, 0.55, 0.9, 0.9, 1.1],
    [-1.8, 0, 0.85, 0.6, 0.45, 1.7],
  ];
  const [x, y, z, w, d, h] = offsets[index % 3];
  const color = ["#b7826b", "#c9a76a", "#7fb0d0"][index % 3];
  const obj = {
    id,
    name: role === "mannequin" ? "比例人偶" : role === "prop" ? "道具" : "环境体块",
    role,
    shape,
    center: [x + (index % 3) * 0.7, y, z],
    size: [w, d, h],
    yaw: 0,
    color,
  };
  doc.objects.push(obj);
  sceneSelection.set(n.id, id);
  return commitSceneDoc(n, doc, "scene-add");
}

function updateSceneField(n, field, value) {
  const doc = sceneDocFromNode(n);
  const obj = doc.objects.find((item) => item.id === sceneSelection.get(n.id)) || doc.objects[0];
  if (!obj) return;
  if (field === "name") obj.name = String(value);
  else if (field === "role") {
    obj.role = String(value);
    if (obj.role === "mannequin") obj.shape = "mannequin";
    else if (obj.shape === "mannequin") obj.shape = "box";
  } else if (field === "shape") {
    obj.shape = String(value);
    if (obj.shape === "mannequin") obj.role = "mannequin";
    else if (obj.role === "mannequin") obj.role = "prop";
  } else if (field === "color") obj.color = String(value).toLowerCase();
  else {
    const valueNum = Number(value);
    if (!Number.isFinite(valueNum)) return toast("请输入有效数字");
    if (field === "yaw") obj.yaw = valueNum;
    else if (field.startsWith("center.")) obj.center[Number(field.slice(7))] = valueNum;
    else if (field.startsWith("size.")) obj.size[Number(field.slice(5))] = valueNum;
  }
  return commitSceneDoc(n, doc, "scene-field");
}

function updateSceneCamera(n, field, value) {
  const doc = sceneDocFromNode(n);
  if (field === "lens_mm") {
    doc.camera.lens_mm = Number(value);
  } else if (field === "easing") {
    doc.camera.easing = String(value);
  } else {
    const valueNum = Number(value);
    if (!Number.isFinite(valueNum)) return toast("请输入有效数字");
    const [half, part, index] = field.split(".");
    doc.camera[half][part][Number(index)] = valueNum;
  }
  return commitSceneDoc(n, doc, "scene-camera");
}

function selectedSceneObject(doc, n) {
  return doc.objects.find((o) => o.id === sceneSelection.get(n.id)) || doc.objects[0] || null;
}

function enableSceneMotion(n) {
  const doc = sceneDocFromNode(n);
  const obj = selectedSceneObject(doc, n);
  if (!obj || obj.role !== "mannequin") return toast("只有人物可以设置走位");
  if (obj.motion) return;
  obj.motion = {
    start: { center: [...obj.center], yaw: Number(obj.yaw) || 0 },
    end: { center: [...obj.center], yaw: Number(obj.yaw) || 0 },
    easing: "ease_in_out",
  };
  return commitSceneDoc(n, doc, "scene-motion-enable");
}

function clearSceneMotion(n) {
  const doc = sceneDocFromNode(n);
  const obj = selectedSceneObject(doc, n);
  if (!obj?.motion) return;
  delete obj.motion;
  return commitSceneDoc(n, doc, "scene-motion-clear");
}

function updateSceneMotion(n, part, field, value) {
  const doc = sceneDocFromNode(n);
  const obj = selectedSceneObject(doc, n);
  if (!obj?.motion || !["start", "end"].includes(part)) return;
  const num = Number(value);
  if (!Number.isFinite(num)) return toast("请输入有效数字");
  if (field === "yaw") obj.motion[part].yaw = num;
  else if (field.startsWith("center.")) obj.motion[part].center[Number(field.slice(7))] = num;
  else return;
  return commitSceneDoc(n, doc, "scene-motion");
}

function sceneShotOf(n) {
  return sceneShotForTarget(sceneTargetOf(n));
}

function sceneRenderKeyFor(n, doc = sceneDocFromNode(n)) {
  // Canonicalize the document version so a v2 render stays valid after the
  // lossless v3 migration; all render-relevant fields still participate.
  const key = {
    target: n.targetId || "",
    scene: { ...doc, version: 2 },
    shot: sceneShotOf(n).shot,
  };
  const assets = sceneAssetsForDoc(n, doc);
  if (Object.keys(assets).length) key.assets = assets;
  return JSON.stringify(key);
}

function isSceneRenderStale(n) {
  return !n.sceneRender || n.sceneRender.inputKey !== sceneRenderKeyFor(n);
}

function sceneRefNodes(n) {
  return store.current.nodes.filter((m) => m.k === "file" && m.sceneOwner === n.id);
}

function ensureSceneRefNodes(n, res) {
  const roles = [
    ["first", "场景首帧参考"],
    ["last", "场景尾帧参考"],
    ["guide", "场景镜头引导"],
  ];
  for (let i = 0; i < roles.length; i++) {
    const [role, note] = roles[i];
    let node = store.current.nodes.find(
      (m) => m.k === "file" && m.sceneOwner === n.id && m.sceneRole === role,
    );
    if (!node) {
      const spot = freeSpot(n.x + 430 + (i % 2) * 320, n.y + i * 24, 300, 220);
      node = createNode("file", spot.x, spot.y, [], uid);
      store.current.nodes.push(node);
    }
    Object.assign(node, {
      path: res.files[role],
      url: res.urls[role],
      note,
      sceneOwner: n.id,
      sceneRole: role,
      sceneRenderId: res.id,
    });
  }
}

async function exportSceneDocument(n) {
  if (sceneBusy.has(n.id)) return;
  const doc = sceneDocFromNode(n);
  const check = validateSceneDoc(doc);
  if (!check.ok) return toast(check.issues[0] || "场景数据无效");
  sceneBusy.add(n.id);
  draw();
  try {
    const res = await prod("scene/export", { scene: doc, assets: sceneAssetsForDoc(n, doc) });
    const node = get(n.id);
    if (!node) return;
    node.note = "已保存 " + res.file;
    save();
    toast("已保存 .blend · " + res.file);
  } catch (error) {
    toast("保存场景失败 · " + error.message);
  } finally {
    sceneBusy.delete(n.id);
    if (get(n.id)) draw();
  }
}

async function renderSceneReference(n) {
  if (sceneBusy.has(n.id)) return;
  const doc = sceneDocFromNode(n);
  const check = validateSceneDoc(doc);
  if (!check.ok) return toast(check.issues[0] || "场景数据无效");
  const shotInfo = sceneShotOf(n);
  if (!shotInfo.shot) return toast(shotInfo.issues[0] || "目标镜头参数无效");
  const inputKey = sceneRenderKeyFor(n, doc);
  sceneBusy.add(n.id);
  draw();
  try {
    const res = await prod("scene/render", { scene: doc, shot: shotInfo.shot, assets: sceneAssetsForDoc(n, doc) });
    const node = get(n.id);
    if (!node) return;
    sceneBusy.delete(n.id);
    snapshot();
    node.sceneRender = {
      id: res.id,
      inputKey,
      files: res.files,
      urls: res.urls,
      shot: res.shot,
    };
    ensureSceneRefNodes(node, res);
    save();
    draw();
    toast("参考包已渲染 · " + res.id);
  } catch (error) {
    toast("渲染参考包失败 · " + error.message);
  } finally {
    if (sceneBusy.delete(n.id) && get(n.id)) draw();
  }
}

function attachSceneReference(n) {
  const target = sceneTargetOf(n);
  if (!target) return toast("请先选择目标视频节点");
  if (!n.sceneRender) return toast("请先渲染参考包");
  if (isSceneRenderStale(n)) return toast("场景或目标已改动，请重新渲染参考包");
  const byRole = Object.fromEntries(sceneRefNodes(n).map((m) => [m.sceneRole, m]));
  if (!byRole.first || !byRole.last || !byRole.guide) {
    return toast("参考包文件节点不完整，请重新渲染");
  }
  snapshot();
  target.links = (target.links || []).filter((id) => {
    const linked = get(id);
    return linked?.sceneOwner !== n.id && linked?.sceneRefOwner !== n.id;
  });
  for (const role of ["first", "last", "guide"]) {
    if (!target.links.includes(byRole[role].id)) target.links.push(byRole[role].id);
  }
  for (const ref of sceneReferenceNodes(n)) {
    if (!ref.sceneRefSend || !["character", "scene"].includes(ref.sceneRefKind) || !ref.path) continue;
    if (!target.links.includes(ref.id)) target.links.push(ref.id);
  }
  target.p ??= {};
  target.p.video_submode = "scene_ref";
  target.sceneRef = { sceneId: n.id, renderId: n.sceneRender.id };
  save();
  draw();
  toast("已接入目标视频节点 · 场景参考");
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

// Default split stops at one collection node. `all` / `only` perform the real
// per-shot split from inside that card or from the supervised batch.
function splitShotsOnCanvas(n, options = {}) {
  const all = Boolean(options.all);
  const only = Array.isArray(options.only) ? options.only : null;
  const splitting = all || Boolean(only);
  if (all) {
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
  }
  let set = findCollection(store.current, n.id);
  if (!set) {
    snapshot();
    const width = el(n)?.offsetWidth || 880;
    const spot = freeSpot(n.x + width + 120, n.y, 560, 300);
    set = createCollection(n.id, spot.x, spot.y, uid);
    store.current.nodes.push(set);
  }
  syncCollection(set, storyShots(n));
  if (!splitting) {
    draw();
    save();
    return {
      collection: set,
      collectionOnly: true,
      total: parseStoryboard(shotSource(n) || "").length,
    };
  }
  snapshot();
  const { pairs, created, existing, summary } = createShotNodes(
    store.current,
    n,
    get,
    uid,
    only ? { only } : {},
  );
  const voice = applyStoryVoice(n, pairs);
  if (voice) summary.voice = voice;
  syncCollection(set, storyShots(n));
  draw();
  if (created.length) {
    const measure = (node) => ({
      width: el(node)?.offsetWidth || 320,
      height: el(node)?.offsetHeight || 200,
    });
    placeShotPairs(set, created, existing, measure);
    for (const [s, v] of created) {
      for (const m of [s, v]) {
        const cardEl = el(m);
        if (cardEl) {
          cardEl.style.left = m.x + "px";
          cardEl.style.top = m.y + "px";
        }
      }
    }
    lines();
  }
  save();
  summary.collection = set;
  return summary;
}

// 分镜节点一键生成：一镜一个视频节点，不建提示词节点；重复执行只更新自己建的那批。
function batchShotVideos(set, story) {
  snapshot();
  const refNodes = [];
  const { created, summary } = createShotVideoNodes(store.current, story, get, uid, set, {
    external: externalMaterial.entries,
    ensureRef: (ref) => {
      const node = ensureReferenceNode(store.current, ref, uid);
      if (!refNodes.includes(node)) refNodes.push(node);
      return node.id;
    },
  });
  const width = el(set)?.offsetWidth || 560;
  let y = set.y;
  for (const video of created) {
    const height = el(video)?.offsetHeight || 240;
    const spot = freeSpot(set.x + width + 140, y, 380, height);
    video.x = spot.x;
    video.y = spot.y;
    y = spot.y + height + 60;
  }
  if (refNodes.length) {
    let x = story.x;
    let refY = story.y + (el(story)?.offsetHeight || 700) + 80;
    for (const node of refNodes) {
      const spot = freeSpot(x, refY, 300, 220);
      node.x = spot.x;
      node.y = spot.y;
      x = spot.x + 340;
    }
  }
  syncCollection(set, storyShots(story));
  store.notify("set-video-batch");
  draw();
  save();
  return summary;
}

// ---------- Material gap scaffolding (no auto-run) ----------

function generateMaterials(storyId, key, all) {
  const story = get(storyId);
  if (story?.k !== "story") return toast("来源创作台已删除");
  const gaps = materialGaps(storyShots(story), {
    cards: assetCardList(story),
    index: materialIndex(),
    nodes: store.current.nodes,
    storyId: story.id,
  });
  const targets = all ? gaps : gaps.filter((gap) => gap.key === key);
  if (!targets.length) return toast("没有待生成的素材");
  if (!all && targets.some((gap) => gap.generate?.kind === "model3d")) {
    return toast("建模由建模负责人处理，暂不支持自动生成");
  }
  const ready = targets.filter((gap) => gap.canGenerate);
  const blocked = targets.length - ready.length;
  if (!ready.length) {
    if (targets.some((gap) => gap.nodeState === "running")) return toast("素材正在生成，请稍候");
    if (targets.some((gap) => gap.generate?.kind === "model3d")) {
      return toast("建模由建模负责人处理，暂不支持自动生成");
    }
    if (targets.every((gap) => gap.nodeId)) {
      return toast("素材节点已搭好，运行请到节点上点「开始生成」");
    }
    return toast("这些素材缺生成提示词，先在素材卡里补「生成」列");
  }
  snapshot();
  const built = [];
  for (const gap of ready) {
    const result = ensureMaterialNode(store.current, story, gap, uid);
    if (result.created) built.push(result);
  }
  let y = story.y + (el(story)?.offsetHeight || 700) + 80;
  for (const { node, prompt } of built) {
    const promptSpot = freeSpot(story.x, y, 320, 180);
    if (prompt) {
      prompt.x = promptSpot.x;
      prompt.y = promptSpot.y;
    }
    const spot = freeSpot(promptSpot.x + 380, promptSpot.y, 340, 240);
    node.x = spot.x;
    node.y = spot.y;
    y = Math.max(promptSpot.y + 200, spot.y + 260) + 60;
  }
  store.notify("material-gen");
  draw();
  save();
  const summary = built.length ? `搭好 ${built.length} 组节点` : "复用已有节点";
  toast(`素材搭台 · ${summary} · 待运行${blocked ? ` · 跳过 ${blocked}` : ""}`);
}

const director = new DirectorEngine({
  board: {
    getBoard: () => store.current,
    uid,
    snapshot,
    hasAnyBatchOrJob: () =>
      store.db.boards.some((b) => b.nodes.some((a) => a.batch || a.job || a.submissionId || a.busy)),
    hasRunningJobs: () => store.hasRunningJobs(),
    newWork,
    splitShots: (story, options) => splitShotsOnCanvas(story, options),
    notify: (reason) => store.notify(reason),
    save,
  },
  ui: {
    confirm: (msg) => confirm(msg),
    prompt: (msg, def) => prompt(msg, def),
    dismissChoices,
    toast,
    setNote: setNodeNote,
    draw,
    lines,
    jump,
    focusNodes: (selectIds, fitList) => {
      selectNodes(selectIds);
      fitNodes(fitList);
    },
    monitorBatch,
    updateNodeStatus: status,
  },
  services: {
    askDirector,
    extractFrame: (path, at) => prod("frame", { path, at }),
    runNode: async (id, checkBatch) => {
      const node = get(id);
      await runNode(id, store.current, "", checkBatch);
      // An older completed take can still be present when preflight failed.
      if (checkBatch && !node?.job) throw Error(node?.msg || "任务未提交");
    },
    renderCut,
    exportScene: (n) => prod("scene", { boxes: n.boxes || BASE_SCENE_BOXES }),
  },
});

function newWork(k) {
  if (k === "scene") return whiteboxUi.open();
  panel.hidden = true;
  const B = store.current;
  const n = createNode(k, Math.max(0, ...B.nodes.map((a) => a.x)) + 650, 0, [], uid);
  if (k === "story") n.deskSkeleton = true;
  snapshot();
  B.nodes.push(n);
  store.notify("new-work");
  draw();
  jump(n);
}

function directorHome() {
  const list = store.current.nodes.filter((n) => isSpecial(n.k) && n.k !== "script");
  show(
    "导演台",
    `<div class="workBtns">${actionBtn("new-work", "新建创作", "plus", { arg: "story" })}${actionBtn("existing-videos", "接管已有视频", "workflow")}${actionBtn("new-work", "剪辑台", "scissors", { arg: "cut" })}${actionBtn("whitebox-open", "白模出片", "film")}</div><p>创作 → 分镜 → 生成 → 审片 → 剪辑</p>${list.map((n) => actionBtn("jump", `${names[n.k]} · ${(n.note || n.idea || n.id).slice(0, 26)}`, glyph[n.k], { node: n.id })).join("")}${actionBtn("open-provider-tab", "共用提示词模型", "settings")}${actionBtn("read-book", "托管工作手册", "book-open")}<p>托管只运行本次勾选的镜头。右键生成节点顶部可单独设审核点。运行期间保持当前画布打开。</p>`,
  );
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

function whiteboxStoryShots() {
  const board = store.current;
  const out = [];
  if (!board) return out;
  for (const n of board.nodes || []) {
    if (n.k !== "story") continue;
    try {
      for (const shot of storyShots(n)) {
        const text = String(shot.prompt || "").trim();
        if (!text) continue;
        const storyLabel = String(n.idea || n.title || "分镜").trim().slice(0, 16);
        out.push({
          key: `${n.id}:${shot.key}`,
          label: `${storyLabel} · 镜 ${shot.number}`,
          text,
          aspect: shot.aspect,
        });
      }
    } catch {}
  }
  return out;
}

function openRecipeBoard(boardId, focusNodeId) {
  const index = store.db.boards.findIndex(
    (b) => b?.id === boardId || b?.recipe?.id === boardId || b?.recipe?.boardId === boardId,
  );
  if (index < 0) return toast("白模节点图不存在或已被移除");
  if (store.db.index !== index) changeBoard(index);
  const board = store.current;
  const target =
    board.nodes.find((n) => n.id === focusNodeId) ||
    board.nodes.find((n) => n.id === board.recipe?.nodes?.modelId) ||
    board.nodes[0];
  if (target) jump(target);
  toast("已打开白模出片节点图");
}

const whiteboxUi = createWhiteboxUi({
  api,
  notify: toast,
  getShots: whiteboxStoryShots,
  root: document,
  runner: whiteboxRunner,
  getBoards: () => store.db.boards,
  openRecipeBoard,
});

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
  const btn = e.target instanceof Element ? e.target.closest("[data-action]") : null;
  if (!(btn instanceof HTMLElement)) return;
  const { action, arg, node: nodeId, ref, idx, work: workAct, method, skip, recycle, prop, expand } =
    btn.dataset;

  switch (action) {
    case "preferences": return preferences();
    case "toggle-boards": return toggleBoardsMenu();
    case "open-lib": return openLib();
    case "hardware": return hardwarePanel();
    case "director-home": return directorHome();
    case "whitebox-open": return whiteboxUi.open();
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
        docked: action === "insert-node" || toolbar.contains(btn) }, btn.dataset.workflow || "");
    }
    case "picker-group": return renderNodePicker(String(arg));
    case "picker-back": return renderNodePicker();
    case "remove-selected": {
      const ids = new Set(marked);
      if (selected) ids.add(selected);
      return removeNodes([...ids]);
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
        onOpen: (dialog) => glass.enhanceDialog(dialog),
        onClose: (dialog) => glass.disposeControls(dialog),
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
    case "whitebox-use-latest": {
      const target = get(nodeId);
      if (!target) return;
      snapshot();
      const changed = updateWhiteboxLinks(store.current, target);
      if (!changed) {
        store.discardSnapshot();
        return toast("没有可更新的旧版本连线");
      }
      draw();
      save();
      return toast("已改用最新版本 · 旧结果保留，请手动重跑");
    }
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
    case "review-one": return director.reviewNode(nodeId);
    case "prompt-template": return promptTemplate(nodeId);
    case "write-prompt": return writePrompt(nodeId, method);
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
    case "use-local": return provider.useLocal(Number(idx));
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
    case "toggle-flat": return library.toggleFlat();
    case "browse-root": return browse("");
    case "browse-up": return library.browseUp();
    case "put-asset": return putAsset(Number(idx));
    case "detach-link": return detachLibraryLink(Number(idx));
    case "list-assets": return listAssets(Number(skip));
    case "sync-services": {
      if (btn instanceof HTMLButtonElement) btn.disabled = true;
      return syncServices().then(() => {
        if (btn.isConnected && !panel.hidden) servicesPanel();
      }).finally(() => {
        if (btn instanceof HTMLButtonElement) btn.disabled = false;
      });
    }
    case "jump-job": return jumpToJob(Number(arg), nodeId);
    case "reload-history": return historyPanel(historyLimit);
    case "toggle-recycle": return paintHistory(24, Boolean(recycle));
    case "show-records": return paintHistory(historyLimit, false);
    case "show-assets": return assetsPanel();
    case "asset-category": return paintAssets(arg || "");
    case "keep-asset":
    case "keep-retry": return keepAsset(arg || "");
    case "add-asset-card": {
      const n = get(nodeId);
      if (!n) return;
      snapshot();
      const cards = assetCardList(n);
      cards.push(normalizeAssetCard({ role: "角色", name: `新素材${cards.length + 1}` }));
      n.assets = cards;
      save();
      return draw();
    }
    case "remove-asset-card": {
      const n = get(nodeId);
      if (!n) return;
      snapshot();
      const cards = assetCardList(n);
      cards.splice(Number(idx), 1);
      n.assets = cards;
      save();
      return draw();
    }
    case "desk-send":
    case "desk-retry": return deskSend(nodeId);
    case "desk-material": {
      const story = get(nodeId);
      if (story) pickDeskMaterial(story, arg);
      return;
    }
    case "desk-split": {
      const story = get(nodeId);
      if (story) return director.execute(story.id, "split");
      return;
    }
    case "script-edit":
    case "script-next": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      if (action === "script-edit" || arg === "self") {
        beginScriptEdit(story);
        draw();
        save();
        const card = scriptCardEl(story);
        const field =
          card?.querySelector('[data-input="script-block"][data-prop="content"]') ||
          card?.querySelector('[data-input="script-paste"]');
        if (field instanceof HTMLElement) field.focus();
        return;
      }
      return director.execute(story.id, "board").then(() => {
        const live = get(story.id);
        if (!live) return;
        draw();
        save();
        if (live.md) toast(`分镜已写好 · ${parseShots(live.md).length} 镜`);
      });
    }
    case "script-cancel": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      cancelScriptEdit(story);
      draw();
      save();
      return;
    }
    case "script-save": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      snapshot();
      saveScriptDraft(story);
      store.notify("script-save");
      draw();
      save();
      toast("剧本已保存");
      return;
    }
    case "script-add-block": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      const doc = scriptDraftDocOf(story);
      const block = addScriptBlock(doc, Number(btn.dataset.scene), arg || "action");
      if (!block) return;
      save();
      draw();
      return;
    }
    case "script-block-remove": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      const removed = removeScriptBlock(
        scriptDraftDocOf(story),
        Number(btn.dataset.scene),
        Number(btn.dataset.block),
      );
      if (!removed) return;
      save();
      draw();
      return;
    }
    case "script-block-move": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      const result = moveScriptBlock(
        scriptDraftDocOf(story),
        Number(btn.dataset.scene),
        Number(btn.dataset.block),
        arg === "up" ? -1 : 1,
      );
      if (!result.moved) return;
      save();
      draw();
      if (result.notice) toast(result.notice);
      return;
    }
    case "script-parse-paste": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      const text = String(story.scriptPaste || "").trim();
      if (!text) return toast("先粘贴整段剧本或 AI 回复");
      story.scriptDraftDoc = ensureScriptScene(parseScriptText(text));
      delete story.scriptPaste;
      save();
      draw();
      toast("已按场解析，认不出的内容保留为原文块");
      return;
    }
    case "script-detach": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      snapshot();
      const node = detachScriptCard(store.current, story, story.x + 1040, story.y + 60, uid);
      if (!node) return;
      selected = node.id;
      store.notify("script-detach");
      draw();
      save();
      toast("剧本卡已放到画布 · 拖回台内或点「收回」");
      return;
    }
    case "script-recall": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      snapshot();
      dockScriptCard(store.current, story);
      selected = story.id;
      store.notify("script-dock");
      draw();
      save();
      toast("剧本卡已收回台内");
      return;
    }
    case "more-history": return paintHistory(historyLimit + 24);
    case "reuse-record": return reuseRecord(Number(idx), false);
    case "reuse-prompt": return reuseRecord(Number(idx), true);
    case "restore-take": return restoreTake(Number(idx));
    case "drop-asset": return dropAsset(Number(idx));
    case "restore-asset": return restoreAsset(Number(idx));
    case "purge-asset": return purgeAsset(Number(idx));
    case "trash-selected": return trashSelected();
    case "restore-selected": return restoreSelected();
    case "purge-selected": return purgeSelected();
    case "clear-pick": historyPicked.clear(); trashPicked.clear(); return paintHistory(historyLimit, historyRecycle);
    case "new-work": return newWork(arg);
    case "existing-videos": return director.adoptExistingVideos();
    case "read-book":
      prod("book").then((r) => show("托管工作手册", `<pre>${esc(r.text)}</pre>`));
      return;
    case "jump": return jump(get(nodeId));
    case "check-export": return checkExport(get(nodeId), btn);
    case "review-run": return runReview(nodeId);
    case "review-locate": return locateReview(nodeId, Number(arg));
    case "scene-select": {
      const n = get(nodeId);
      if (!n) return;
      const doc = sceneDocFromNode(n);
      if (!doc.objects.some((obj) => obj.id === arg)) return;
      sceneSelection.set(n.id, arg);
      draw();
      return;
    }
    case "scene-add-box": {
      const n = get(nodeId);
      return n ? addSceneObject(n, "environment", "box") : undefined;
    }
    case "scene-add-prop": {
      const n = get(nodeId);
      return n ? addSceneObject(n, "prop", "box") : undefined;
    }
    case "scene-add-mannequin": {
      const n = get(nodeId);
      return n ? addSceneObject(n, "mannequin", "mannequin") : undefined;
    }
    case "scene-duplicate": {
      const n = get(nodeId);
      if (!n) return;
      const doc = sceneDocFromNode(n);
      if (doc.objects.length >= 80) return toast("场景对象已达上限 80 个");
      const selectedId = sceneSelection.get(n.id);
      const source = doc.objects.find((obj) => obj.id === selectedId) || doc.objects[0];
      if (!source) return;
      const copy = structuredClone(source);
      copy.id = `obj_${uid()}`;
      copy.name = `${copy.name || "对象"} 副本`.slice(0, 80);
      copy.center[0] = Math.min(100, copy.center[0] + 1);
      doc.objects.push(copy);
      sceneSelection.set(n.id, copy.id);
      commitSceneDoc(n, doc, "scene-duplicate");
      return;
    }
    case "scene-delete": {
      const n = get(nodeId);
      if (!n) return;
      const doc = sceneDocFromNode(n);
      if (doc.objects.length <= 1) return toast("场景至少保留一个对象");
      const selectedId = sceneSelection.get(n.id);
      const index = doc.objects.findIndex((obj) => obj.id === selectedId);
      if (index < 0) return;
      const remainder = doc.objects.filter((_, i) => i !== index);
      const next = remainder[Math.min(index, remainder.length - 1)];
      doc.objects = remainder;
      sceneSelection.set(n.id, next.id);
      commitSceneDoc(n, doc, "scene-delete");
      return;
    }
    case "scene-motion-enable": {
      const n = get(nodeId);
      return n ? enableSceneMotion(n) : undefined;
    }
    case "scene-motion-clear": {
      const n = get(nodeId);
      return n ? clearSceneMotion(n) : undefined;
    }
    case "scene-export": {
      const n = get(nodeId);
      return n ? exportSceneDocument(n) : undefined;
    }
    case "scene-render": {
      const n = get(nodeId);
      return n ? renderSceneReference(n) : undefined;
    }
    case "scene-attach": {
      const n = get(nodeId);
      return n ? attachSceneReference(n) : undefined;
    }
    case "scene-ai-run":
    case "scene-ai-reset": {
      const n = get(nodeId);
      return n ? runSceneAiForNode(n, "generate", "") : undefined;
    }
    case "scene-ai-revise": {
      const n = get(nodeId);
      return n ? runSceneAiForNode(n, "revise", sceneAiInput(n)) : undefined;
    }
    case "scene-candidate-apply": {
      const n = get(nodeId);
      return n ? applySceneCandidate(n) : undefined;
    }
    case "scene-candidate-discard": {
      const n = get(nodeId);
      return n ? discardSceneCandidate(n) : undefined;
    }
    case "scene-ref-remove": {
      const n = get(nodeId);
      return n ? removeSceneRef(n, ref) : undefined;
    }
    case "work":
      if (workAct === "scene") return whiteboxUi.open();
      return director.execute(nodeId, workAct, arg);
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
    case "port-count": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const shots = collectionShots(set);
      const count = arg === "all" ? shots.length : Number(arg);
      snapshot();
      const { removed } = setPortCount(set, count, shots);
      for (const id of removed) detachPort(store.current, set, id);
      syncCollection(set, shots);
      store.notify("port-count");
      return draw();
    }
    case "port-make": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const shots = collectionShots(set);
      syncCollection(set, shots);
      const port = collectionPorts(set, shots).find((p) => p.id === btn.dataset.port);
      if (!port?.item) return toast("请先为该输出口选择镜头");
      snapshot();
      const width = el(set)?.offsetWidth || 560;
      const spot = freeSpot(set.x + width + 130, set.y, 760, 240);
      makePortPair(set, port, spot.x, spot.y);
      store.notify("port-make");
      draw();
      return save();
    }
    case "port-unlink": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      snapshot();
      detachPort(store.current, set, btn.dataset.port);
      store.notify("port-unlink");
      return draw();
    }
    case "ports-make": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const shots = collectionShots(set);
      syncCollection(set, shots);
      const pending = collectionPorts(set, shots).filter(
        (port) => port.item && !portTargets(store.current, set, port.id).length,
      );
      if (!pending.length) return toast("所有输出口都已连接");
      snapshot();
      const width = el(set)?.offsetWidth || 560;
      for (const port of pending) {
        const spot = freeSpot(set.x + width + 130, set.y, 760, 240);
        makePortPair(set, port, spot.x, spot.y);
      }
      store.notify("ports-make");
      draw();
      toast(`已生成 ${pending.length} 个视频节点`);
      return save();
    }
    case "ports-sync": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const shots = collectionShots(set);
      let count = 0;
      syncCollection(set, shots);
      for (const port of collectionPorts(set, shots)) {
        if (!port.item) continue;
        for (const target of portTargets(store.current, set, port.id)) {
          if (bindPortTarget(set, port, target)) count++;
        }
      }
      store.notify("ports-sync");
      draw();
      toast(count ? `已同步 ${count} 个视频节点` : "没有可同步的连接");
      return save();
    }
    case "material-gap-gen":
      return generateMaterials(nodeId, arg || "", false);
    case "material-gap-all":
      return generateMaterials(nodeId, "", true);
    case "set-video-batch": {
      const set = get(nodeId);
      const story = get(set?.owner);
      if (!isCollection(set) || !story) return toast("来源分镜节点已删除");
      let summary;
      try {
        summary = batchShotVideos(set, story);
      } catch (e) {
        store.discardSnapshot();
        return toast(e.message);
      }
      const bits = [`新建 ${summary.created}`, `更新 ${summary.reused}`];
      if (summary.removed) bits.push(`清理 ${summary.removed}`);
      if (summary.missingCount) bits.push(`缺素材 ${summary.missingCount}`);
      return toast(`视频节点 · ${bits.join(" · ")}`);
    }
    case "set-split":
    case "set-split-picked":
    case "set-split-all": {
      const set = get(nodeId);
      const story = get(set?.owner);
      if (!story) return toast("来源分镜节点已删除");
      if (action === "set-split-all") {
        splitShotsOnCanvas(story, { all: true });
        return;
      }
      const picks = action === "set-split" ? [btn.dataset.key] : [...(collectionPicks.get(set.id) || [])];
      if (!picks.length) return toast("请先勾选镜头");
      const summary = splitShotsOnCanvas(story, { only: picks });
      collectionPicks.delete(set.id);
      draw();
      return toast(`已拆出 ${summary?.shots ?? picks.length} 镜`);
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
        if (x instanceof HTMLElement) x.hidden = x.dataset.prep !== arg;
      });
      el(n).querySelectorAll("[data-tab]").forEach((x) => {
        if (x instanceof HTMLElement) x.setAttribute("aria-pressed", String(x.dataset.tab === arg));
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
    case "unref-text-file": {
      const n = get(nodeId);
      if (!n) return;
      const index = Number(String(ref).replace("text-file-", ""));
      if (!Number.isInteger(index) || !(n.textFiles || [])[index]) return;
      snapshot();
      n.textFiles = n.textFiles.filter((_, i) => i !== index);
      if (n.notes) delete n.notes[ref];
      store.notify("unref-text");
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
    case "zoom-close": return closeZoom();
    case "zoom-reset": return resetZoom();
    case "zoom-fit": return fitZoom();
    case "zoom-prev": return stepZoom(-1);
    case "zoom-next": return stepZoom(1);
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
  const grip = e.target instanceof Element ? e.target.closest("[data-resize]") : null;
  if (grip) {
    e.stopPropagation();
    resetNodeSize(grip);
  }
});

document.addEventListener("change", async (e) => {
  const hit = e.target instanceof Element ? e.target.closest("[data-change]") : null;
  if (
    !(
      hit instanceof HTMLInputElement ||
      hit instanceof HTMLSelectElement ||
      hit instanceof HTMLTextAreaElement
    )
  ) {
    return;
  }
  const target = /** @type {HTMLInputElement} */ (hit);
  const { change, node: nodeId, fieldKey, from, prop, idx, ref, shot, scene, block: blockIndex } = target.dataset;

  switch (change) {
    case "script-block-type": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (!story) return;
      const result = setScriptBlockType(
        scriptDraftDocOf(story),
        Number(scene),
        Number(blockIndex),
        target.value,
      );
      if (!result.ok) return;
      save();
      draw();
      if (result.notice) toast(result.notice);
      return;
    }
    case "script-block-lang": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      const block = story?.scriptDraftDoc?.scenes?.[Number(scene)]?.blocks?.[Number(blockIndex)];
      if (!block) return;
      block.lang = Object.hasOwn(SCRIPT_LANGUAGES, target.value) ? target.value : "";
      save();
      return;
    }
    case "set-val": return setVal(nodeId, fieldKey, target.value);
    case "ref-text": {
      const n = get(nodeId);
      const file = target.files?.[0];
      if (!n || !file) return;
      if (file.size > 60000) return toast("文本素材请小于 60 KB");
      const text = await file.text();
      if (get(nodeId) !== n) return;
      snapshot();
      n.textFiles = [...(n.textFiles || []).filter((f) => f.name !== file.name), { name: file.name, text }].slice(-6);
      store.notify("ref-text");
      draw();
      return toast("已加入已有素材 · " + file.name);
    }
    case "shot-mode":
    case "shot-status": {
      const n = get(nodeId);
      if (!n) return;
      patchShot(n, target.dataset.idx, {
        [prop || (change === "shot-mode" ? "mode" : "status")]: target.value,
      });
      return;
    }
    case "shot-material": {
      const n = get(nodeId);
      if (!n) return;
      // Normalize back into the field so `角色·林默|必需` turns into the canonical
      // 「｜」form without a redraw, and MD stays the only persisted text.
      const shot = patchShot(n, target.dataset.idx, { materials: target.value });
      const normalized = shot ? formatMaterials(shot.materials) : "";
      if (target.value !== normalized) target.value = normalized;
      return;
    }
    case "asset-state": {
      assetState = target.value;
      paintAssets();
      return;
    }
    case "asset-card": {
      const n = get(nodeId);
      if (!n) return;
      const cards = assetCardList(n);
      const card = cards[Number(target.dataset.idx)];
      if (!card) return;
      const field = target.dataset.field;
      const next = { ...card };
      if (field === "aliases" || field === "views") {
        next[field] = String(target.value)
          .split(/[、,，/]+/)
          .map((x) => x.trim())
          .filter(Boolean);
      } else if (field === "generate") {
        next.generate = parseGenerateCell(target.value);
      } else {
        next[field] = target.value;
      }
      // Renaming or re-typing a card re-derives its key; the shot rows that
      // already reference the old key are left untouched on purpose.
      const key = field === "name" || field === "role" ? "" : next.key;
      cards[Number(target.dataset.idx)] = normalizeAssetCard({ ...next, key });
      n.assets = cards;
      save();
      draw();
      return;
    }
    case "switch-kind": return switchKind(nodeId, target.value);
    case "workflow": return switchWorkflow(nodeId, target.value);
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
        if (box instanceof HTMLInputElement) box.checked = true;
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
    case "port-count": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const shots = collectionShots(set);
      snapshot();
      const { removed } = setPortCount(set, Number(target.value), shots);
      for (const id of removed) detachPort(store.current, set, id);
      syncCollection(set, shots);
      store.notify("port-count");
      return draw();
    }
    case "port-shot": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const shots = collectionShots(set);
      const portIdValue = target.dataset.port;
      snapshot();
      assignPort(set, portIdValue, target.value, shots);
      const port = collectionPorts(set, shots).find((p) => p.id === portIdValue);
      if (port?.item) {
        for (const targetNode of portTargets(store.current, set, port.id)) {
          bindPortTarget(set, port, targetNode);
        }
      }
      store.notify("port-shot");
      return draw();
    }
    case "set-pick": {
      const set = get(nodeId);
      if (!isCollection(set)) return;
      const picks = collectionPicks.get(set.id) || new Set();
      if (target.checked) picks.add(target.dataset.key);
      else picks.delete(target.dataset.key);
      collectionPicks.set(set.id, picks);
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
    case "scene-field": {
      const n = get(nodeId);
      if (!n) return;
      return updateSceneField(n, target.dataset.field, target.value);
    }
    case "scene-camera": {
      const n = get(nodeId);
      if (!n) return;
      return updateSceneCamera(n, target.dataset.field, target.value);
    }
    case "scene-motion": {
      const n = get(nodeId);
      if (!n) return;
      return updateSceneMotion(n, target.dataset.part, target.dataset.field, target.value);
    }
    case "scene-camera-easing": {
      const n = get(nodeId);
      if (!n) return;
      return updateSceneCamera(n, "easing", target.value);
    }
    case "scene-camera-preset": {
      const n = get(nodeId);
      if (!n) return;
      return commitSceneDoc(n, applyCameraPreset(sceneDocFromNode(n), target.value), "scene-camera-preset");
    }
    case "scene-target": {
      const n = get(nodeId);
      if (!n) return;
      snapshot();
      if (target.value) n.targetId = target.value;
      else delete n.targetId;
      save();
      draw();
      return;
    }
    case "scene-ref-add": {
      const n = get(nodeId);
      if (n && target.value) addSceneRefFromCanvas(n, target.value);
      return;
    }
    case "scene-ref-upload": {
      const n = get(nodeId);
      const kind = target.dataset.kind || "scene";
      const file = target.files?.[0];
      target.value = "";
      if (n && file) await uploadSceneRefFile(n, file, kind);
      return;
    }
    case "scene-ref-kind": {
      const n = get(nodeId);
      if (n) updateSceneRef(n, ref, "kind", target.value);
      return;
    }
    case "scene-ref-label": {
      const n = get(nodeId);
      if (n) updateSceneRef(n, ref, "label", target.value);
      return;
    }
    case "scene-ref-send": {
      const n = get(nodeId);
      if (n) updateSceneRef(n, ref, "send", target.checked);
      return;
    }
    case "scene-ref-backplate": {
      const n = get(nodeId);
      if (n) setSceneBackplate(n, ref, target.checked);
      return;
    }
    case "scene-ref-billboard": {
      const n = get(nodeId);
      if (n) toggleSceneBillboard(n, ref, target.checked);
      return;
    }
    case "edit-lora": return editLora(nodeId, Number(idx), prop, target.value);
    case "set-theme": return setTheme(target.value);
    case "liquid-glass": return setLiquidGlass(target.value === "on");
    case "toggle-art": rootUI.dataset.art = localStorage.telaArt = target.checked ? "on" : "off"; return;
    case "toggle-managed": writePref("managedEntry", target.checked ? "on" : "off"); return draw();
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
    case "history-pick": {
      const r = records[Number(idx)];
      if (!r) return;
      if (target.checked) historyPicked.add(historyKeyOf(r));
      else historyPicked.delete(historyKeyOf(r));
      return updateHistoryBulk();
    }
    case "trash-pick": {
      const item = deletedItems[Number(idx)];
      if (!item) return;
      if (target.checked) trashPicked.add(item.id);
      else trashPicked.delete(item.id);
      return updateHistoryBulk();
    }
  }
});

document.addEventListener("input", (e) => {
  const target = e.target instanceof Element ? e.target.closest("[data-input]") : null;
  if (
    !(
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement
    )
  ) {
    return;
  }
  const { input: kind, node: nodeId, prop, ref, unit, scene, block: blockIndex } = target.dataset;

  switch (kind) {
    case "desk-chat": {
      const n = get(nodeId);
      if (n) {
        n.deskInput = target.value;
        save();
      }
      return;
    }
    case "script-block": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      const block = story?.scriptDraftDoc?.scenes?.[Number(scene)]?.blocks?.[Number(blockIndex)];
      if (!block) return;
      block[prop] = target.value;
      if (prop === "content") {
        block.lang = detectLanguage(target.value);
        const select = target.closest(".scriptBlockEdit")?.querySelector('[data-change="script-block-lang"]');
        if (select instanceof HTMLSelectElement) select.value = block.lang;
      }
      save();
      return;
    }
    case "script-paste": {
      const story = scriptStoryOf(store.current.nodes, get(nodeId));
      if (story) {
        story.scriptPaste = target.value;
        save();
      }
      return;
    }
    case "inline-prompt": {
      const n = get(nodeId);
      if (!n || n.k === "video") return;
      const source = inlinePromptSource(n);
      if (source.node) source.node.text = target.value;
      else n.p.prompt = target.value;
      clearValidation(n.id);
      save();
      return;
    }
    case "node-prop": {
      const n = get(nodeId);
      if (n) {
        n[prop] = target.value;
        // Editing the raw Markdown refreshes the shot table without a redraw,
        // so the textarea keeps focus while the table follows along.
        if (prop === "md") {
          const body = el(n)?.querySelector(".shotTable tbody");
          if (body) body.innerHTML = shotRowsHtml(n);
        }
        save();
      }
      return;
    }
    case "shot-field": {
      const n = get(nodeId);
      if (n) patchShot(n, target.dataset.idx, { [prop]: target.value });
      return;
    }
    case "shot-ref": {
      const n = get(nodeId);
      const refKind = target.dataset.kind;
      if (n) patchShot(n, target.dataset.idx, { refs: { [refKind]: refInputValue(refKind, target.value) } });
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
    case "scene-preview-t": {
      const n = get(nodeId);
      if (n) {
        const pct = Math.min(100, Math.max(0, Number(target.value) || 0));
        scenePreviewT.set(n.id, pct / 100);
        if (target.nextElementSibling) target.nextElementSibling.textContent = `${pct}%`;
        paintScene(n);
      }
      return;
    }
    case "filter-fields": return filterFields(target.value);
    case "font-size": return fontSize(target.value);
    case "paint-slider":
      if (
        target.previousElementSibling instanceof HTMLOutputElement ||
        target.previousElementSibling instanceof HTMLInputElement
      ) {
        target.previousElementSibling.value = target.value + (unit || "");
      }
      return paintOne(prop, Number(target.value));
    case "paint-color": return paintOne(prop, target.value);
    case "lib-query": return listAssets();
  }
});

document.addEventListener("dragstart", (e) => {
  const assetEl = e.target instanceof Element ? e.target.closest("[data-drag-asset]") : null;
  if (assetEl instanceof HTMLElement) {
    e.dataTransfer.setData("application/x-tela", assetEl.dataset.dragAsset);
  }
});

document.addEventListener(
  "mouseenter",
  (e) => {
    if (e.target instanceof HTMLVideoElement && e.target.matches("video[data-hover-play]")) {
      e.target.play().catch(() => {});
    }
  },
  true,
);

document.addEventListener(
  "mouseleave",
  (e) => {
    if (e.target instanceof HTMLVideoElement && e.target.matches("video[data-hover-play]")) {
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
const whiteboxReconciled = reconcileWhiteboxRuns(store.db.boards);
if (repairedLegacy || whiteboxReconciled) persistBoard();
// 读档损坏：先挂恢复面板，界面照常渲染但写入一律被保护拦截。
if (archive.protected) ensureRecovery();
else if (session.state.paused) showWritePause();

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
/** @type {any} */ (window).telaCanvas = {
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
  isLiquidGlassEnabled,
  setLiquidGlass,
  sampleColors,
  preferences,
  prefTab,
  existingVideos: () => director.adoptExistingVideos(),
  parseShots,
  remember: rememberStoryboard,
  work: (id, action, arg) => director.execute(id, action, arg),
  setDirectorPorts: (overrides) => director.setPorts(overrides),
  getElement: (n) => el(n),
  statusStore,
  storage: {
    status: () => session.statusSnapshot(store.db.boards),
    retry: retrySave,
    reload: reloadArchive,
    tempBoard: openTempCanvas,
    exportRaw: () => archive.exportRaw(),
  },
};

draw();
if (needsInitialFit.delete(store.current)) fit();
// 启动期默认适配不算用户改动，避免保护态误报「有改动尚未写入」。
session.markBooted();
refreshAll();
pollMetrics();
jobs.start();
whiteboxRunner.resume().catch(() => {});
repairPaths().catch(() => toast("目录服务未连接，请重新双击启动画布"));
if (readPref("telaPendingModels")) setupView.pollModels();
renderSaveState();
