// DOM-free immutable-run port helpers for the whitebox node (js/whitebox-graph.js).

import { findBoardEntry } from "./board-graph.js";

export const WHITEBOX_ROLES = ["first", "mid", "last", "guide", "blend"];
export const WHITEBOX_ROLE_LABELS = {
  first: "首帧",
  mid: "中帧",
  last: "尾帧",
  guide: "引导视频",
  blend: "Blender 工程",
};

const ROLE_ORDER = new Map(WHITEBOX_ROLES.map((role, index) => [role, index]));
const OUTPUT_FIELDS = ["path", "url", "name", "mime", "width", "height", "fps", "frames", "seconds", "bytes"];
const DEFAULT_MIME = {
  first: "image/png",
  mid: "image/png",
  last: "image/png",
  guide: "video/mp4",
  blend: "application/octet-stream",
};

export function isWhiteboxNode(node) {
  return !!node && typeof node === "object" && node.k === "whitebox";
}

export function isWhiteboxArtifact(value) {
  return (
    !!value &&
    typeof value === "object" &&
    value.artifact === true &&
    value.k === "file" &&
    WHITEBOX_ROLES.includes(value.role)
  );
}

// Stable, human-readable artifact IDs: one job can never overwrite another
// run's outputs, and a port role is addressable without array positions.
export function artifactRecordId(jobId, role) {
  if (!WHITEBOX_ROLES.includes(role)) throw new Error("未知的白模产物角色：" + String(role));
  const suffix = String(jobId ?? "")
    .replace(/^wb_/, "")
    .replace(/[^A-Za-z0-9]/g, "");
  if (!suffix) throw new Error("白模任务编号无效");
  return `wba_${suffix}_${role}`;
}

function sortedArtifacts(list) {
  return [...list].sort(
    (a, b) =>
      (ROLE_ORDER.get(a.role) ?? 99) - (ROLE_ORDER.get(b.role) ?? 99) ||
      (a.versionOrdinal ?? 0) - (b.versionOrdinal ?? 0),
  );
}

// With a nodeId this returns the node's current-run ports (one row per role);
// without one it returns every whitebox artifact ordered by role.
export function whiteboxArtifacts(board, nodeId) {
  const artifacts = Array.isArray(board?.artifacts) ? board.artifacts.filter(isWhiteboxArtifact) : [];
  if (nodeId === undefined || nodeId === null) return sortedArtifacts(artifacts);
  let list = artifacts.filter((item) => item.sourceNodeId === nodeId);
  const owner = Array.isArray(board?.nodes) ? board.nodes.find((node) => node.id === nodeId) : undefined;
  const currentRunId = owner?.whitebox?.currentRunId;
  if (currentRunId) list = list.filter((item) => item.jobId === currentRunId);
  return sortedArtifacts(list);
}

function outputMap(job) {
  const outputs = job?.outputs;
  if (!outputs || typeof outputs !== "object") return {};
  if (Array.isArray(outputs)) {
    const map = {};
    for (const item of outputs) if (item && WHITEBOX_ROLES.includes(item.role)) map[item.role] = item;
    return map;
  }
  return outputs;
}

function jobRunFacts(job, ordinal) {
  const attempts = Array.isArray(job.attempts)
    ? job.attempts.filter((item) => item && typeof item === "object")
    : [];
  const current = Number(job.currentAttempt);
  const kept =
    attempts.find((item) => Number(item.n) === current && item.status === "kept") ||
    [...attempts].reverse().find((item) => item.status === "kept") ||
    null;
  const direct = Number(job.attempt);
  const attempt =
    Number.isFinite(direct) && direct > 0
      ? direct
      : Number.isFinite(current) && current > 0
        ? current
        : Number(kept?.n) > 0
          ? Number(kept.n)
          : attempts.length || ordinal;
  const summary =
    typeof job.summary === "string" ? job.summary : typeof kept?.summary === "string" ? kept.summary : "";
  const finishedAt =
    typeof job.finishedAt === "string"
      ? job.finishedAt
      : typeof job.updatedAt === "string"
        ? job.updatedAt
        : "";
  return { summary: summary.slice(0, 600), attempt, finishedAt };
}

// Turn one successful modeling job snapshot into immutable artifacts + a run
// record. Idempotent per jobId; failed/running jobs never mutate the board.
export function materializeWhiteboxRun(board, node, job) {
  if (!board || !isWhiteboxNode(node)) return null;
  if (!job || job.pipeline !== "modeling" || job.status !== "succeeded") return null;
  const jobId = typeof job.id === "string" ? job.id : "";
  if (!jobId) return null;
  const outputs = outputMap(job);
  for (const role of WHITEBOX_ROLES) {
    const output = outputs[role];
    if (!output || typeof output !== "object" || typeof output.path !== "string" || !output.path) return null;
  }

  if (!Array.isArray(board.artifacts)) board.artifacts = [];
  if (!node.whitebox || typeof node.whitebox !== "object") node.whitebox = { currentRunId: "", runs: [] };
  if (!Array.isArray(node.whitebox.runs)) node.whitebox.runs = [];
  const existingRun = node.whitebox.runs.find((item) => item && item.jobId === jobId);
  const ordinal = existingRun
    ? Number(existingRun.ordinal) || 1
    : Math.max(0, ...node.whitebox.runs.map((item) => Number(item?.ordinal) || 0)) + 1;

  let addedArtifacts = 0;
  for (const role of WHITEBOX_ROLES) {
    const id = artifactRecordId(jobId, role);
    if (board.artifacts.some((item) => item && item.id === id)) continue;
    const output = outputs[role];
    const record = {
      id,
      k: "file",
      artifact: true,
      role,
      sourceNodeId: node.id,
      jobId,
      versionOrdinal: ordinal,
      path: output.path,
      url: typeof output.url === "string" ? output.url : "",
      name:
        typeof output.name === "string" && output.name
          ? output.name
          : String(output.path).split(/[\\/]/).pop() || role,
      mime: typeof output.mime === "string" && output.mime ? output.mime : DEFAULT_MIME[role],
    };
    for (const field of OUTPUT_FIELDS) {
      if (field in record) continue;
      if (output[field] !== undefined && output[field] !== null) record[field] = output[field];
    }
    board.artifacts.push(record);
    addedArtifacts += 1;
  }
  const run = existingRun || {
    jobId,
    ordinal,
    ...jobRunFacts(job, ordinal),
    artifactIds: WHITEBOX_ROLES.map((role) => artifactRecordId(jobId, role)),
  };
  if (!existingRun) node.whitebox.runs.push(run);
  node.whitebox.currentRunId = jobId;
  return { run, addedArtifacts };
}

// Boot/reload hook: re-run the same idempotent materialization for every
// modeling node that already stored a succeeded task snapshot.
export function reconcileWhiteboxRuns(boards) {
  let changed = false;
  for (const board of Array.isArray(boards) ? boards : []) {
    if (!board || !Array.isArray(board.nodes)) continue;
    for (const node of board.nodes) {
      if (!isWhiteboxNode(node) || !node.result) continue;
      const previous = node.whitebox?.currentRunId;
      const result = materializeWhiteboxRun(board, node, node.result);
      if (!result) continue;
      if (result.addedArtifacts > 0 || previous !== node.whitebox?.currentRunId) changed = true;
    }
  }
  return changed;
}

// Links referencing an older artifact version of a parent that already has a
// newer successful run. Plain node links (including the parent node itself)
// are never considered stale.
export function staleWhiteboxLinks(board, target) {
  if (!board || !target || !Array.isArray(target.links)) return [];
  const seen = new Set();
  const stale = [];
  for (const id of target.links) {
    if (seen.has(id)) continue;
    const entry = findBoardEntry(board, id);
    if (!entry || !isWhiteboxArtifact(entry)) continue;
    const parent = findBoardEntry(board, entry.sourceNodeId);
    if (!isWhiteboxNode(parent) || !parent.whitebox) continue;
    const currentRunId = typeof parent.whitebox.currentRunId === "string" ? parent.whitebox.currentRunId : "";
    if (!currentRunId || currentRunId === entry.jobId) continue;
    const current = (Array.isArray(board.artifacts) ? board.artifacts : []).find(
      (item) =>
        item &&
        isWhiteboxArtifact(item) &&
        item.id !== entry.id &&
        item.sourceNodeId === parent.id &&
        item.jobId === currentRunId &&
        item.role === entry.role,
    );
    seen.add(id);
    stale.push({
      artifactId: entry.id,
      parentId: parent.id,
      role: entry.role,
      currentArtifactId: current?.id ?? null,
    });
  }
  return stale;
}

// Explicit user action only: replace stale artifact links with the parent's
// current-run IDs, dedupe, and mark existing results as dirty. Never starts a
// job and never deletes/changes the old result or upstream artifacts.
export function updateWhiteboxLinks(board, target) {
  if (!board || !target || !Array.isArray(target.links)) return 0;
  const stale = staleWhiteboxLinks(board, target);
  let changed = 0;
  for (const item of stale) {
    if (!item.currentArtifactId) continue;
    let replaced = false;
    target.links = target.links.map((id) => {
      if (id !== item.artifactId) return id;
      replaced = true;
      return item.currentArtifactId;
    });
    if (replaced) changed += 1;
  }
  if (changed > 0) {
    const deduped = [];
    for (const id of target.links) if (!deduped.includes(id)) deduped.push(id);
    target.links = deduped;
    if (target.completed || target.url || target.path) target.inputDirty = true;
  }
  return changed;
}

export function clearInputDirty(node) {
  if (node && node.inputDirty) {
    delete node.inputDirty;
    return true;
  }
  return false;
}

export function removeWhiteboxNodeArtifacts(board, nodeId) {
  if (!board || !Array.isArray(board.artifacts)) return [];
  const removed = [];
  board.artifacts = board.artifacts.filter((item) => {
    if (item && item.sourceNodeId === nodeId) {
      if (typeof item.id === "string") removed.push(item.id);
      return false;
    }
    return true;
  });
  return removed;
}

const RUNTIME_FIELDS = [
  "job",
  "submissionId",
  "busy",
  "queued",
  "managed",
  "current",
  "result",
  "completed",
  "failed",
  "cancelled",
  "jobLost",
  "syncUnknown",
  "syncFail",
  "pct",
  "msg",
  "started",
  "finishedAt",
  "elapsedSec",
  "last",
  "url",
  "path",
  "review",
  "inputDirty",
];

// A duplicated whitebox node copies its definition only: no live job, no
// result and no run/port state is shared with the original.
export function clearWhiteboxNodeRunState(node) {
  if (!node || typeof node !== "object") return node;
  for (const key of RUNTIME_FIELDS) delete node[key];
  node.whitebox = { currentRunId: "", runs: [] };
  return node;
}

export function whiteboxLatestRun(node) {
  const runs = Array.isArray(node?.whitebox?.runs) ? node.whitebox.runs : [];
  if (!runs.length) return null;
  return runs.find((run) => run && run.jobId === node.whitebox?.currentRunId) || runs[runs.length - 1];
}

export function whiteboxVersionLabel(node) {
  const runs = Array.isArray(node?.whitebox?.runs) ? node.whitebox.runs : [];
  const current = whiteboxLatestRun(node);
  if (!current) return "尚未运行";
  const ordinal = Number(current.ordinal) || runs.indexOf(current) + 1;
  return `版本 ${ordinal}/${runs.length}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
  });
}

// Pure HTML fragment for one typed output port. Images/video carry the drag
// handle on a non-button element; the .blend port is download-only and never
// claims a drag attribute. Missing path/url renders an honest missing row.
export function whiteboxPortRowHtml(artifact) {
  const role = artifact?.role;
  const label = WHITEBOX_ROLE_LABELS[role] || role || "产物";
  const usable =
    typeof artifact?.path === "string" &&
    artifact.path &&
    typeof artifact?.url === "string" &&
    artifact.url;
  const version = Number.isFinite(artifact?.versionOrdinal) ? ` · 第 ${artifact.versionOrdinal} 版` : "";
  if (!usable) {
    return (
      `<div class="wbPortRow missing" data-wb-role="${escapeHtml(role)}" data-wb-artifact="${escapeHtml(artifact?.id)}">` +
      `<span class="wbPortThumb missing"><i data-lucide="file-warning"></i></span>` +
      `<div class="wbPortText"><b>${escapeHtml(label)}</b><small>文件缺失 · ${escapeHtml(artifact?.name || "没有可用路径")}</small></div>` +
      `</div>`
    );
  }
  const isBlend = role === "blend";
  const isVideo = role === "guide";
  const drag = isBlend ? "" : ' data-wb-drag="1"';
  const title = `${label} · ${artifact.mime || ""} · ${artifact.path}${version}`;
  const port =
    `id="wbport-${escapeHtml(artifact.id)}" data-wb-port="${escapeHtml(artifact.id)}"${drag} role="img" title="${escapeHtml(title)}"`;
  let thumb;
  if (isBlend) {
    thumb = `<div class="wbPortThumb blend" ${port} aria-label="${escapeHtml(label)}"><i data-lucide="box"></i></div>`;
  } else if (isVideo) {
    thumb = `<div class="wbPortThumb video" ${port} aria-label="${escapeHtml(label)}"><video src="${escapeHtml(artifact.url)}#t=0.1" muted preload="metadata" playsinline></video></div>`;
  } else {
    thumb = `<div class="wbPortThumb" ${port} aria-label="${escapeHtml(label)}"><img src="${escapeHtml(artifact.url)}" alt="${escapeHtml(label)}" loading="lazy" draggable="false"></div>`;
  }
  const download = `<a class="wbPortDownload" href="${escapeHtml(artifact.url)}" download="${escapeHtml(artifact.name || "")}" title="下载 ${escapeHtml(label)}">下载</a>`;
  return (
    `<div class="wbPortRow" data-wb-role="${escapeHtml(role)}" data-wb-artifact="${escapeHtml(artifact.id)}">` +
    `${thumb}<div class="wbPortText"><b>${escapeHtml(label)}</b><small title="${escapeHtml(artifact.path)}">${escapeHtml(artifact.name || "")}${version}</small></div>${download}</div>`
  );
}

export function whiteboxPortsHtml(artifacts) {
  const rows = (Array.isArray(artifacts) ? artifacts : []).map(whiteboxPortRowHtml).join("");
  if (!rows) {
    return '<div class="wbPortsEmpty" role="note">运行成功后在这里显示 首帧 / 中帧 / 尾帧 / 引导视频 / Blender 工程</div>';
  }
  return `<div class="wbPorts" aria-label="白模产物端口">${rows}</div>`;
}

export function stripWhiteboxArtifactLinks(board, artifactIds) {
  const gone = new Set(artifactIds || []);
  if (!board || !gone.size) return 0;
  let touched = 0;
  for (const node of board.nodes || []) {
    if (!Array.isArray(node.links)) continue;
    const next = node.links.filter((id) => !gone.has(id));
    if (next.length !== node.links.length) {
      node.links = next;
      touched += 1;
    }
  }
  return touched;
}
