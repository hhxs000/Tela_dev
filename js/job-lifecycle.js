// Unified JobLifecycle deep module: submission receipts, polling supervision,
// cancellation guard, feedback derivation, and node execution / auto-chaining.

import { workflowForPayload, workflowMissingField } from "./workflows.js";
import { findBoardEntry } from "./board-graph.js";

export const pendingMessage = "提交结果待确认 · 请先核对队列，避免重复生成";

export function startSubmission(node, payload, persist, send, token = crypto.randomUUID()) {
  if (node.job || node.submissionId) throw Error("请先核对上次任务");
  const previous = { ...node };
  Object.assign(node, {
    submissionId: token,
    last: structuredClone(payload),
    started: Date.now(),
    completed: false,
    msg: pendingMessage,
  });
  delete node.cancelled;
  delete node.queued;
  delete node.failed;
  delete node.jobLost;
  delete node.audit;
  delete node.pct;
  let saved = false;
  try {
    saved = persist();
  } finally {
    if (!saved) {
      for (const key of Object.keys(node)) if (!(key in previous)) delete node[key];
      Object.assign(node, previous);
    }
  }
  if (!saved) throw Error("未能保存任务标记，未提交 · 请先保存画布");
  return send(token);
}

export function acceptSubmission(node, job, current = null) {
  if (typeof job?.id !== "string" || !/^[\w-]{1,256}$/.test(job.id)) {
    throw Error(pendingMessage);
  }
  delete node.syncUnknown;
  delete node.syncFail;
  delete node.submissionId;
  node.job = job.id;
  node.current = current;
  node.review = false;
  node.msg = "已提交";
}

export async function recoverSubmission(node, api) {
  const token = node.submissionId;
  if (!token || node.busy || node.job) return;
  node.msg = pendingMessage;
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/.test(token)) return;
  let receipt;
  try {
    receipt = await api("/jobs/receipts/" + token);
  } catch {
    if (node.submissionId === token) node.msg = "无法核对提交 · 画布服务恢复后会继续查询";
    return;
  }
  if (node.submissionId !== token || node.job) return;
  if (receipt?.state === "accepted") {
    acceptSubmission(node, receipt.job, ["mie", "hd"].includes(node.k) ? receipt.job : null);
  } else if (receipt?.state === "rejected") {
    delete node.submissionId;
    node.failed = node.msg = "提交未通过 · 请核对生成参数和服务设置";
  }
}

export function classifyPollError(error) {
  const status = Number(error?.status) || 0;
  const message = String(error?.message || error || "");
  if (error?.code === "not_found") return "not_found";
  if (/找不到指定任务|任务不存在|not\s*found|no such/i.test(message)) {
    return "not_found";
  }
  if (
    error?.offline ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /Failed to fetch|NetworkError|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|暂未连接|网络连接|超时/i.test(
      message,
    )
  ) {
    return "offline";
  }
  return "unknown";
}

export function clearTrackingFields(node) {
  delete node.submissionId;
  delete node.job;
  delete node.queued;
  delete node.pct;
  delete node.syncUnknown;
  delete node.syncFail;
  delete node.miss;
  delete node.current;
}

export function markSyncOk(node) {
  delete node.queued;
  delete node.syncFail;
  delete node.syncUnknown;
  delete node.miss;
}

export function markSyncUnknown(node, reason) {
  delete node.syncFail;
  node.syncUnknown = true;
  delete node.pct;
  node.msg = "状态未知 · " + (reason || "暂时无法确认任务状态");
  return { drop: false, kind: "unknown" };
}

export function markSyncGone(node) {
  clearTrackingFields(node);
  node.jobLost = true;
  node.msg = "任务在服务端已不存在 · 请查看生成历史";
  return { drop: true, kind: "gone" };
}

export function markSyncError(node, error) {
  const kind = classifyPollError(error);
  if (kind === "offline") {
    node.syncFail = (node.syncFail || 0) + 1;
    node.msg = `服务暂时不可用 · 第 ${node.syncFail} 次重试中`;
    return { drop: false, kind };
  }
  if (kind === "not_found") {
    return markSyncUnknown(node, "服务未返回此任务，可能被清理或路由不可用");
  }
  return markSyncUnknown(node, `同步失败：${error?.message || error}`);
}

export function claimNotice(seen, jobId) {
  if (!jobId) return true;
  if (seen.has(jobId)) return false;
  seen.add(jobId);
  return true;
}

export function createCancellationGuard() {
  const pending = new Map();
  const keyOf = (adapter, job) => adapter.id + ":" + job;
  return {
    async cancel(adapter, node, context) {
      const job = node.job;
      const key = keyOf(adapter, job);
      if (!job || pending.has(key)) return;
      const request = { sent: false };
      pending.set(key, request);
      try {
        const response = await adapter.cancel(node, context);
        request.sent = response !== undefined && node.job === job;
      } finally {
        if (!request.sent) pending.delete(key);
      }
    },
    async poll(adapter, node, context) {
      const key = keyOf(adapter, node.job);
      const request = pending.get(key);
      const sent = request?.sent;
      const result = await adapter.poll(node, context);
      const terminal = result.status === "done" || result.status === "error" || result.confirmed;
      const current = pending.get(key);
      if (current?.sent && (terminal || (sent && result.status === "running" && current === request))) {
        pending.delete(key);
      }
      return result;
    },
    forget(adapter, job) {
      const key = keyOf(adapter, job);
      if (pending.get(key)?.sent) pending.delete(key);
    },
  };
}

/**
 * @param {{
 *   getBoards: () => any[],
 *   poll: (node: any, board: any) => Promise<void>,
 *   persist?: () => boolean,
 *   onNode?: (board: any, node: any) => void,
 *   schedule?: (fn: () => void, ms: number) => any,
 *   cancel?: (handle: any) => void,
 *   interval?: number,
 * }} options
 */
export function createJobLoop({
  getBoards,
  poll,
  persist = () => true,
  onNode = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle),
  interval = 1100,
}) {
  let started = false;
  let stopped = false;
  let running = false;
  let scheduled;
  let dirty = false;
  let retry = false;
  const nextLookup = new WeakMap();

  function flush() {
    if (!dirty) return;
    dirty = false;
    try {
      retry = persist() === false;
    } catch {
      retry = true;
    }
  }

  async function tick() {
    if (running || stopped) return;
    running = true;
    dirty = retry;
    scheduled = undefined;
    try {
      for (const board of getBoards()) {
        for (const node of board.nodes) {
          if (node.busy || (!node.job && !node.submissionId)) continue;
          if (!node.job && node.submissionId) {
            const last = nextLookup.get(node);
            if (last?.id === node.submissionId && last.time > Date.now()) continue;
            nextLookup.set(node, { id: node.submissionId, time: Date.now() + 10000 });
          }
          const { job, submissionId, msg, pct, queued, syncUnknown, syncFail } = node;
          try {
            await poll(node, board);
          } catch (error) {
            if (job === node.job && submissionId === node.submissionId) markSyncError(node, error);
          }
          if (stopped) return;
          const transition = node.job !== job || node.submissionId !== submissionId;
          if (
            !transition &&
            node.msg === msg &&
            node.pct === pct &&
            node.queued === queued &&
            node.syncUnknown === syncUnknown &&
            node.syncFail === syncFail
          ) {
            continue;
          }
          dirty = true;
          try {
            onNode(board, node);
          } catch {}
          if (transition) flush();
        }
      }
    } finally {
      if (!stopped) flush();
      running = false;
      if (!stopped) scheduled = schedule(tick, interval);
    }
  }

  return {
    tick,
    start() {
      if (started) return;
      started = true;
      tick();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (scheduled !== undefined) cancel(scheduled);
      scheduled = undefined;
      dirty ||= retry;
      flush();
    },
  };
}

const states = {
  checking: ["loader", "检查中"],
  pending: ["clock-3", "提交待确认"],
  submitted: ["send", "已提交"],
  queued: ["clock-3", "排队中"],
  running: ["activity", "生成中"],
  completed: ["circle-check", "已完成"],
  failed: ["circle-alert", "生成失败"],
  cancelled: ["ban", "已取消"],
  lost: ["file-question-mark", "任务记录不存在"],
  unknown: ["circle-help", "状态未知"],
  recovering: ["refresh-cw", "正在重连"],
  review: ["eye", "等待审核"],
  note: ["info", ""],
};

export function jobFeedback(node) {
  const message = String(node.msg || "");
  const display = (state, detail = message) => {
    const [icon, title] = states[state];
    if (detail === title) detail = "";
    if (title && detail.startsWith(title + " · ")) detail = detail.slice(title.length + 3);
    if (node.gate && !["completed", "review", "cancelled", "lost", "failed"].includes(state)) {
      detail = [detail, "完成后人工审核"].filter(Boolean).join(" · ");
    }
    return { state, icon, title, detail };
  };
  if (node.busy) return display("checking", message === "正在检查…" ? "" : message);
  if (node.submissionId) return display("pending", message.replace(/^提交结果待确认 · /, ""));
  if (node.job) {
    if (node.syncFail) return display("recovering");
    if (node.syncUnknown) return display("unknown");
    if (!message || message === "已提交") return display("submitted");
    const phase = Number.isFinite(node.pct)
      ? message.replace(/^\d+(?:\.\d+)?%\s*(?:·\s*)?/, "")
      : message;
    return display(node.queued ? "queued" : "running", phase);
  }
  if (node.review && message.startsWith("等待审核")) return display("review");
  if (node.jobLost && message.startsWith("任务在服务端已不存在")) {
    return display("lost", message.replace(/^任务在服务端已不存在 · /, ""));
  }
  if (node.cancelled && message.startsWith("已取消")) return display("cancelled");
  if (node.failed === "已取消" && message === "失败 · 已取消") return display("cancelled", "");
  if (node.failed && (!message || message === node.failed || message.startsWith("失败 · "))) {
    return display("failed", message.replace(/^失败 · /, "") || String(node.failed));
  }
  if (node.completed && message.startsWith("已完成")) return display("completed");
  return message || node.gate ? display("note") : null;
}

/**
 * @typedef {Object} JobControllerPorts
 * @property {() => any[]} getBoards
 * @property {() => any} getCurrentBoard
 * @property {(id: string) => any} getNode
 * @property {() => boolean} hasRunningJobs
 * @property {() => boolean} isBoardWriter
 * @property {(boards?: any[]) => boolean} persistBoard
 * @property {() => void} persistAndCheck
 * @property {() => void} save
 * @property {(board?: any) => void} clearHistory
 * @property {() => boolean} isManagedLocked
 * @property {(board: any, nodeId: string) => boolean} isInActiveBatch
 * @property {(board: any, node: any) => boolean} onNodeCompleted
 * @property {(board: any, node: any) => void} [onNodeSettled]
 * @property {(kind: string) => any} getAdapter
 * @property {(node: any, getNode: (id: string) => any) => string} validateUpstreamReady
 * @property {(node: any, studio?: any) => any} estimateLocalPressure
 * @property {(node: any, estimate: any) => boolean} allowPressure
 * @property {(node: any, info: any) => void} showPressure
 * @property {(node: any) => Promise<void>} prepareMedia
 * @property {(url: string, data?: any, method?: string, fetchFn?: any) => Promise<any>} api
 * @property {any} statusStore
 * @property {(key: string, fallback?: any) => any} readPref
 * @property {(key: string, value: any) => boolean} writePref
 * @property {any} locks
 * @property {(msg: string) => boolean} confirm
 * @property {(msg: string) => void} toast
 * @property {(node: any, message: string, field?: string) => void} markValidation
 * @property {(id: string) => void} clearValidation
 * @property {() => void} draw
 * @property {() => void} lines
 * @property {(node: any) => void} renderStatus
 * @property {() => void} updateHistoryJobs
 * @property {(node: any) => void} refreshTakeTray
 * @property {(force?: boolean) => void} queuePressure
 * @property {(node: any, entry: any) => void} pushTake
 * @property {(node: any, res: any) => any} completedTake
 * @property {(node: any) => string} getNodeLabel
 * @property {() => boolean} [isHidden]
 * @property {(notice: string) => void} [onTitleNotice]
 * @property {(node?: any) => void} [onLoopNode]
 * @property {(input: any, init?: any) => Promise<any>} [fetchImpl]
 */

/**
 * Headless job execution controller owning submission, polling, cancellation,
 * tracking cleanup, recheck, and downstream auto-chaining.
 * @param {JobControllerPorts} ports
 */
export function createJobController(ports) {
  const cancellations = createCancellationGuard();
  const notifiedJobs = new Set();

  function notifyJobResult(n, ok, jobId) {
    if (!claimNotice(notifiedJobs, jobId)) return;
    const label = String(ports.getNodeLabel(n) || "任务").slice(0, 20);
    if (ports.isHidden?.()) {
      const notice = ok ? `✓ 已完成 · ${label}` : n.cancelled ? `已取消 · ${label}` : `! 失败 · ${label}`;
      ports.onTitleNotice?.(notice);
      return;
    }
    ports.toast(
      ok
        ? `${label} 已完成 · 节点上可查看结果`
        : n.cancelled
          ? `${label} 已取消`
          : `${label} 生成失败，请查看节点提示`,
    );
  }

  async function runNode(id, owner = ports.getCurrentBoard(), chainKey = "", checkBatch = undefined) {
    const findNode = (x) => findBoardEntry(owner, x);
    const n = findNode(id);
    if (!n || n.job || n.submissionId || n.busy) return;
    if (owner.temp || !ports.isBoardWriter()) return ports.toast("请先在可保存的画布中生成");
    if (!ports.isManagedLocked()) delete n.managed;
    if (!checkBatch && ports.isManagedLocked()) {
      return ports.toast("托管运行中，请等待审核点或结束托管");
    }
    if (ports.hasRunningJobs()) {
      return ports.toast("已有任务在运行，请等待完成后再生成，避免抢占显存");
    }

    const adapter = ports.getAdapter(n.k);
    const payload = structuredClone(adapter.buildInput(n, findNode));
    ports.clearValidation(id);
    const upstreamErr = ports.validateUpstreamReady(n, findNode);
    if (upstreamErr) return ports.toast(upstreamErr);
    const validationErr = adapter.validate(n, payload, findNode);
    if (validationErr) {
      // Point at the exact missing input, so the card can highlight it instead
      // of only showing a message.
      const field = /提示词/.test(validationErr)
        ? n.k === "video"
          ? ""
          : "prompt"
        : workflowMissingField(workflowForPayload(n.k, payload), payload) || "";
      return ports.markValidation(n, validationErr, field);
    }

    if (
      adapter.id !== "studio" &&
      adapter.id !== "whitebox" &&
      !ports.allowPressure(n, ports.estimateLocalPressure(n))
    ) {
      return;
    }

    n.busy = true;
    n.msg = "正在检查…";
    ports.updateHistoryJobs();
    if (owner === ports.getCurrentBoard()) ports.renderStatus(n);
    ports.lines();
    const fetchFn = ports.fetchImpl || fetch;
    try {
      const res = await adapter.submit(n, payload, {
        api: ports.api,
        ensureSessionWrite: () => {
          checkBatch?.();
          if (
            !ports.isBoardWriter() ||
            !ports.getBoards().includes(owner) ||
            findNode(id) !== n ||
            !ports.persistBoard()
          ) {
            throw Error("当前画布无法保存，未创建 Mie 会话");
          }
        },
        submitJob: (url, data) => {
          checkBatch?.();
          if (!ports.getBoards().includes(owner) || findNode(id) !== n) {
            throw Error("画布已更改，未提交");
          }
          if (chainKey && (ports.readPref(chainKey) || !ports.writePref(chainKey, "1"))) {
            throw Error("自动任务已暂停 · 请核对生成记录");
          }
          return startSubmission(n, payload, ports.persistBoard, (token) => {
            ports.clearHistory(owner);
            return ports.api(url, data, "POST", (path, init) =>
              fetchFn(path, { ...init, headers: { ...init.headers, "X-Tela-Submission": token } }),
            );
          });
        },
        getNode: findNode,
        statusStore: ports.statusStore,
        prepareMedia: ports.prepareMedia,
        confirmPressure: ports.allowPressure,
        onStatus: (msg) => {
          n.msg = msg;
          if (owner === ports.getCurrentBoard()) ports.renderStatus(n);
        },
        onPreviewReport: (report) => {
          if (owner === ports.getCurrentBoard()) ports.showPressure(n, report);
        },
      });
      acceptSubmission(n, res.job, res.current);
      if (res.started) n.started = res.started;
    } catch (e) {
      n.msg = n.submissionId ? pendingMessage : e.message;
      ports.toast(n.msg);
    } finally {
      delete n.busy;
      if (checkBatch && !n.job && !n.submissionId) delete n.managed;
      if (owner === ports.getCurrentBoard()) ports.renderStatus(n);
      ports.lines();
      ports.persistAndCheck();
    }
  }

  async function cancelNode(n) {
    const job = n.job;
    const canCancel = () => ports.isBoardWriter() && ports.getNode(n.id) === n && n.job === job;
    try {
      await cancellations.cancel(ports.getAdapter(n.k), n, { api: ports.api, canCancel });
    } catch {
      if (canCancel()) ports.toast("未能确认任务已停止，画布仍在追踪。请检查服务连接后重试");
    }
  }

  function stopTracking(n) {
    if (!ports.isBoardWriter()) return ports.toast("请在可保存的画布中管理任务");
    if ((!n?.job && !n?.submissionId) || n.busy) return;
    if (
      !ports.confirm(
        "停止追踪这个任务？只清除画布上的任务标记，不会删除节点、结果或服务端记录。",
      )
    ) {
      return;
    }
    ports.clearHistory();
    cancellations.forget(ports.getAdapter(n.k), n.job);
    clearTrackingFields(n);
    n.msg = "已停止追踪 · 任务可能仍在服务端运行";
    ports.save();
    ports.draw();
  }

  async function pollNode(n, board) {
    ports.clearHistory(board);
    if (!n.job && n.submissionId) return recoverSubmission(n, ports.api);
    const original = n.job;
    if (!original) return;
    const adapter = ports.getAdapter(n.k);
    let res;
    try {
      res = await cancellations.poll(adapter, n, { api: ports.api, statusStore: ports.statusStore });
    } catch (error) {
      if (n.job !== original) return;
      throw error;
    }
    if (n.job !== original || !ports.getBoards().includes(board)) return;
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
      ports.onNodeSettled?.(board, n);
      notifyJobResult(n, false, jobId);
      return;
    }
    if (res.status === "done") {
      const jobId = n.job;
      markSyncOk(n);
      if (res.path || res.url) {
        ports.pushTake(n, ports.completedTake(n, res));
        if (board === ports.getCurrentBoard()) ports.refreshTakeTray(n);
      } else {
        n.url = res.url;
        n.path = res.path;
      }
      if (res.result) n.result = res.result;
      delete n.job;
      delete n.pct;
      delete n.jobLost;
      ports.onNodeCompleted(board, n);
      // Only a real successful completion clears the "input changed, old
      // result not rerun" marker; failures/cancellations leave it untouched.
      delete n.inputDirty;
      n.completed = true;
      delete n.cancelled;
      n.failed = null;
      n.finishedAt = Date.now();
      n.msg = `已完成 · ${Math.round(res.elapsedSec || 0)} 秒`;
      ports.onNodeSettled?.(board, n);
      if (board === ports.getCurrentBoard()) ports.draw();
      const children = board.nodes.filter(
        (x) => x.links.includes(n.id) && ["seedvr", "hd", "upscale"].includes(x.k),
      );
      for (const child of children) {
        if (child.job || child.busy || child.submissionId) continue;
        child.review = true;
        child.msg = "等待审核 · 查看上游视频后手动启动";
        if (board === ports.getCurrentBoard()) ports.renderStatus(child);
      }
      notifyJobResult(n, true, jobId);
      const automatic =
        n.managed || n.gate || ports.isInActiveBatch(board, n.id)
          ? []
          : children.filter((x) => x.auto);
      delete n.managed;
      ports.queuePressure();
      const locks = ports.locks;
      if (automatic.length === 1 && n.url && locks?.request) {
        const child = automatic[0];
        const key = `tela-chain-${jobId}-${child.id}`;
        if (child.job || child.busy || child.submissionId || ports.readPref(key) || !ports.persistBoard()) return;
        await locks.request(key, async () => {
          if (
            ports.readPref(key) ||
            !child.auto ||
            !child.links.includes(n.id) ||
            child.job ||
            child.busy ||
            child.submissionId
          ) {
            return;
          }
          await runNode(child.id, board, key);
        });
      } else if (automatic.length > 1) {
        ports.toast("多个自动分支，请手动选择一个启动");
      }
    }
  }

  async function recheckJob(id) {
    if (!ports.isBoardWriter()) return ports.toast("请在可保存的画布中管理任务");
    const n = ports.getNode(id);
    if (!n?.job && !n?.submissionId) return ports.toast("任务标记已清除，可重新开始生成");
    const board = ports.getCurrentBoard();
    ports.toast("正在重新查询任务…");
    try {
      await pollNode(n, board);
    } catch (error) {
      markSyncError(n, error);
    }
    ports.persistAndCheck();
    if (board !== ports.getCurrentBoard() || ports.getNode(id) !== n) return;
    ports.renderStatus(n);
    ports.lines();
    if (n.job || n.submissionId) ports.toast(n.msg || "仍无法确认任务状态");
  }

  function toggleNode(id) {
    if (!ports.isBoardWriter()) return ports.toast("本页无法保存，请在原标签页管理任务");
    const n = ports.getNode(id);
    if (!n || n.busy) return;
    if (n.submissionId) return recheckJob(id);
    if (n.job) return n.syncUnknown ? stopTracking(n) : cancelNode(n);
    return runNode(id);
  }

  const jobLoop = createJobLoop({
    getBoards: () => (ports.isBoardWriter() ? ports.getBoards() : []),
    poll: pollNode,
    persist: ports.persistBoard,
    onNode: (board, node) => {
      if (board === ports.getCurrentBoard()) {
        ports.renderStatus(node);
        ports.onLoopNode?.(node);
      }
    },
  });

  return {
    toggleNode,
    runNode,
    cancelNode,
    stopTracking,
    recheckJob,
    pollNode,
    start: () => jobLoop.start(),
    stop: () => jobLoop.stop(),
    tick: () => jobLoop.tick(),
  };
}
