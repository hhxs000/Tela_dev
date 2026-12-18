// Zero-DOM Symmetric Generation Engine Adapters (Studio, Mie, SeedVR2) + Unified Status Store.

import { MIE_ORIGIN, STUDIO_ORIGIN } from "./api.js";
import { isGen, normalizePromptTags, normalizeVideoMpKey } from "./board-graph.js";
import { whiteboxAdapter } from "./whitebox-engine.js";

export { whiteboxAdapter };
import {
  applyWorkflowRefs,
  payloadWorkflowForNode,
  validateWorkflowRefs,
  workflowForKind,
  workflowForPayload,
} from "./workflows.js";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi)$/i;

const UPSCALER_FIX_MAP = {
  upscaler_scale: "scale",
  upscaler_quant: "quant",
  upscaler_tile: "tile",
};

const GLYPH_WEIGHTS = { "█": 1, "▓": 0.75, "▒": 0.5, "░": 0.25 };

export function parseProgressText(rawText, lastParams = null, isStudio = true) {
  const text = String(rawText || "排队中");
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  const stepsMatch = text.match(/\b(\d+)\s*\/\s*(\d+)\b/);
  let pct = pctMatch
    ? +pctMatch[1]
    : stepsMatch && +stepsMatch[2]
      ? (100 * +stepsMatch[1]) / +stepsMatch[2]
      : null;

  const bar = text.match(/[█▓▒░·━]{8,}/)?.[0];
  const splitS2 =
    lastParams?.latent_upscaler_mode === "split" &&
    lastParams.latent_upscaler !== "off" &&
    lastParams.latent_upscaler_s2;
  const isSecondPass = Boolean(splitS2 && stepsMatch && Number(stepsMatch[2]) === Number(splitS2));

  if (isStudio && bar && !pctMatch && stepsMatch) {
    const ratio =
      [...bar].reduce((sum, ch) => sum + (GLYPH_WEIGHTS[ch] || 0), 0) / bar.length;
    pct = Math.min(100, ratio * 100);
  }

  const stepText =
    stepsMatch && /step/i.test(text)
      ? `${isSecondPass ? "放大后采样 " : splitS2 ? "基础采样 " : "采样 "}${stepsMatch[1]} / ${stepsMatch[2]}`
      : text
          .replace(/[░▒▓█━·]{2,}/g, "")
          .replace(/\s+[\d.]+\s*s.*$/, "")
          .trim();

  return { pct, stepText };
}

export function buildStudioReport(node, previewData, schema = {}) {
  const vp = previewData.vram_plan || {};
  const issues = [...(previewData.conflicts || []), ...(previewData.model_conflicts || [])];
  const messages = [
    ...new Set(
      [...issues.map((a) => a.message), ...(previewData.readiness?.reasons || [])].filter(Boolean),
    ),
  ];
  const fixes = [];
  for (const conflict of issues) {
    if (!conflict.fix_patch) continue;
    const patch = {};
    let valid = true;
    for (let [key, val] of Object.entries(conflict.fix_patch)) {
      if (node.k === "upscale") key = UPSCALER_FIX_MAP[key] || key;
      if (!Object.hasOwn(schema[node.k] || {}, key)) {
        valid = false;
        break;
      }
      if (JSON.stringify(val) !== JSON.stringify(node.p[key])) patch[key] = val;
    }
    if (valid && Object.keys(patch).length) {
      fixes.push({ patch, label: conflict.fix_label || "应用建议" });
    }
  }
  const blocked =
    previewData.has_errors ||
    previewData.has_hard_errors ||
    previewData.readiness?.ready === false ||
    issues.some((a) => a.severity === "error");
  const warn =
    previewData.has_warnings ||
    ["err", "warn"].includes(vp.level) ||
    issues.some((a) => a.severity === "warn");

  return {
    level: blocked ? "error" : warn ? "warn" : "ok",
    budget: vp.vram_budget_gb > 0 ? `预算 ${vp.vram_budget_gb} GB` : "",
    needsModels:
      previewData.readiness?.ready === false ||
      issues.some((c) => /ckpt_missing|model_missing/.test(c.id)),
    summary: vp.summary || "Studio 参数预检",
    messages,
    fixes,
  };
}

export function estimateLocalPressure(node) {
  const p = node.p || {};
  const patch = {};
  if (node.k === "seedvr") {
    if (p.resolution > 1088) patch.resolution = 1088;
    if (p.batch_size > 5) patch.batch_size = 5;
    if (p.temporal_overlap >= (patch.batch_size || p.batch_size)) patch.temporal_overlap = 0;
  } else if (node.k === "hd") {
    if (p.target_mp > 2) patch.target_mp = 2;
  } else {
    if (p.mp > 0.5) patch.mp = 0.5;
    if (p.frames > 107) patch.frames = 107;
  }
  const fields = {
    resolution: "短边",
    batch_size: "每批帧数",
    target_mp: "目标 MP",
    mp: "像素 MP",
    frames: "帧数",
    temporal_overlap: "重叠帧",
  };
  const label = Object.entries(patch)
    .map(([k, v]) => `${fields[k]} ${v}`)
    .join(" · ");
  return {
    local: true,
    level: label ? "warn" : "ok",
    summary: "本地经验估算 · 参照画布默认档位，实际占用还与输入素材和可用显存有关。",
    messages: label ? ["当前设置可能增加显存压力，建议 " + label] : [],
    fixes: label ? [{ label, patch }] : [],
  };
}

function hasOutput(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function percent(value) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
}

// Only recognized in-flight states may advance the progress display. A new or
// missing status must keep tracking the job without reporting a false success.
function classifyJob(job, service) {
  switch (job?.status) {
    case "queued":
    case "running":
    case "done":
      return null;
    case "error":
    case "failed":
      return { status: "error", error: job.error || "生成失败" };
    case "cancelled":
    case "canceled":
      return { status: "error", cancelled: true, error: job.error || "已取消" };
    default:
      return { status: "unknown", reason: job?.reason || service + " 未返回有效的任务状态" };
  }
}

function linkedNodes(node, getNode) {
  return (node.links || []).map((id) => getNode(id)).filter(Boolean);
}

// ---------- Symmetric Engine Adapters ----------

export const seedvrAdapter = {
  id: "seedvr",
  history: false,
  matches: (kind) => kind === "seedvr",

  buildInput(node, getNode) {
    const refs = linkedNodes(node, getNode).map((m) => m.path).filter(Boolean);
    return { ...node.p, input_path: refs[0] };
  },

  validate(node, payload) {
    if (node.links.length !== 1 || !payload.input_path) return "请连接一条视频";
    return null;
  },

  async preview(node) {
    return estimateLocalPressure(node);
  },

  async submit(node, payload, ctx) {
    ctx.onStatus?.("准备 SeedVR2 · 首次启动可能需要几分钟");
    const job = await ctx.submitJob("/seed/run", payload);
    return { job, started: Date.now(), current: null };
  },

  async cancel(node, ctx) {
    return ctx.api("/seed/" + node.job, {});
  },

  async poll(node, ctx) {
    let j;
    try {
      j = await ctx.api("/seed/" + node.job);
    } catch (error) {
      // A 404 here means the seed route/proxy is unavailable, not that the render is gone.
      if (error?.status === 404) {
        return { status: "unknown", reason: "暂时无法查询 SeedVR2，任务可能仍在运行" };
      }
      throw error;
    }
    const outcome = classifyJob(j, "SeedVR2");
    if (outcome) return outcome;
    const elapsedSec = node.started ? (Date.now() - node.started) / 1000 : 0;
    if (j.status === "done") {
      if (!hasOutput(j.path) && !hasOutput(j.url)) {
        return { status: "unknown", reason: "SeedVR2 暂未返回输出视频" };
      }
      return { status: "done", url: j.url, path: j.path, seed: j.seed, elapsedSec, jobId: node.job };
    }
    const { stepText } = parseProgressText(j.progress_text || "SeedVR2 超分中", node.last, false);
    return { status: "running", queued: j.status === "queued" || j.progress_text === "排队中", pct: percent(j.pct), text: stepText, elapsedSec };
  },

  async inspect(node, payload, ctx) {
    return {
      title: "SeedVR2 节点图",
      data: await ctx.api("/seed/graph", payload),
    };
  },
};

export const mieAdapter = {
  id: "mie",
  history: true,
  matches: (kind) => kind === "mie" || kind === "hd",

  buildInput(node, getNode) {
    const up = linkedNodes(node, getNode);
    if (node.k === "hd") {
      return {
        ...node.p,
        attempt_id: up.find((m) => m.result?.attempt_id)?.result.attempt_id,
      };
    }
    const prompt = normalizePromptTags(up.map((m) => m.text).filter(Boolean).join("\n"));
    const refs = up.map((m) => m.path).filter((x) => x && IMAGE_EXT_RE.test(x));
    return {
      title: prompt.slice(0, 25) || "画布预览",
      params: { ...node.p },
      prompt,
      refs,
    };
  },

  validate(node, payload, getNode) {
    const up = linkedNodes(node, getNode);
    if (node.k === "mie") {
      if (!payload.prompt?.trim()) return "请先填写并连接提示词";
      if (up.some((m) => m.path && !payload.refs.includes(m.path))) {
        return "Mie 预览只支持参考图片";
      }
      return null;
    }
    if (up.filter((x) => x.result?.attempt_id).length > 1) return "请只连接一条 Mie 预览";
    if (!payload.attempt_id) return "需要先生成或从历史导入 Mie 预览";
    return null;
  },

  async preview(node) {
    return estimateLocalPressure(node);
  },

  async submit(node, payload, ctx) {
    const previews = () => linkedNodes(node, ctx.getNode).filter(x => x.result?.attempt_id);
    const sessionId = node.k === "hd" ? previews()[0]?.result.session_id : null;
    if (!(await ctx.api("/m/api/health")).ok) {
      throw Error("Mie 尚未就绪，请查看服务状态");
    }
    let job;
    if (node.k === "mie") {
      // Session creation writes project files before the preview is submitted.
      ctx.ensureSessionWrite();
      const session = await ctx.api("/m/api/sessions", payload);
      job = (await ctx.submitJob(`/m/api/sessions/${session.id}/preview`, {})).jobs[0];
    } else {
      const sources = previews();
      if (!sessionId || sources.length !== 1 || sources[0].result.session_id !== sessionId ||
          sources[0].result.attempt_id !== payload.attempt_id) {
        throw Error("上游预览已变化，请核对版本后重新启动高清重建");
      }
      job = (await ctx.submitJob(`/m/api/sessions/${encodeURIComponent(sessionId)}/refine`, payload)).job;
    }
    return { job, current: job };
  },

  async cancel(node, ctx) {
    return ctx.api(`/m/api/jobs/${node.job}/cancel`, {});
  },

  async poll(node, ctx) {
    let jobs;
    try {
      jobs = await ctx.api("/m/api/jobs");
    } catch (error) {
      if (error?.status === 404) {
        return { status: "unknown", reason: "Mie 任务列表不可用，可能仍在运行" };
      }
      throw error;
    }
    if (!Array.isArray(jobs)) {
      return { status: "unknown", reason: "Mie 未返回有效的任务列表" };
    }
    const live = jobs.find((x) => x?.id === node.job);
    // Mie lists only its last 60 jobs. A saved submission includes the exact
    // session and attempt/refine ids, so persisted output survives a restart.
    const j = live || (node.current?.id === node.job ? node.current : null);
    if (!j) {
      return {
        status: "unknown",
        reason: "Mie 任务列表未包含此任务，可能已被清理或服务重启",
      };
    }
    if (live) {
      const outcome = classifyJob(live, "Mie");
      if (outcome) return outcome;
    }
    if (!live || j.status === "done") {
      const isHd = node.k === "hd";
      const recordId = isHd ? j.refine_id : j.attempt_id;
      const missing = { status: "unknown", reason: "Mie 会话中暂未找到产出记录" };
      if (!j.session_id || !recordId) return missing;
      let session;
      try {
        session = await ctx.api("/m/api/sessions/" + encodeURIComponent(j.session_id));
      } catch (error) {
        if (error?.status === 404) return missing;
        throw error;
      }
      if (session?.id !== j.session_id) return missing;
      const list = isHd ? session.refines : session.attempts;
      const record = Array.isArray(list) && list.find((i) => i?.id === recordId);
      // _mark_failed persists an error on the exact attempt/refinement even
      // after the live queue is lost. Conflicting live evidence remains unknown.
      if (!live && record && ["error", "failed", "canceled", "cancelled"].includes(record.status)) {
        return classifyJob(record, "Mie");
      }
      if (
        !hasOutput(record?.video_url) ||
        !record.video_url.startsWith("/media/" + j.session_id + "/") ||
        (record.status !== "done" && (!live || record.status != null))
      ) return missing;
      const mieProjects = ctx.statusStore?.mieProjects || "";
      return {
        status: "done",
        url: MIE_ORIGIN + record.video_url,
        path: mieProjects ? mieProjects.replace(/\/?$/, "/") + record.video_url.slice(7) : "",
        result: live || { ...j, status: "done" },
        seed: record.seed,
        params: record.params,
        elapsedSec: record.elapsed_sec || j.elapsed_sec || 0,
        jobId: j.id,
      };
    }
    const pct = Number.isFinite(j.progress) ? percent(j.progress * 100) : null;
    const { stepText } = parseProgressText(j.phase || j.progress_text || (j.status === "queued" ? "排队中" : "生成中"), node.last, false);
    return {
      status: "running",
      queued: j.status === "queued",
      pct,
      text: (pct !== null ? `${Math.round(pct)}% · ` : "") + stepText,
      elapsedSec: j.elapsed_sec || 0,
    };
  },

  async inspect(node, _payload, ctx) {
    const j = node.job ? node.current : node.result;
    if (!j) {
      return {
        title: "可用模型 · 出片后可查看实际节点",
        data: ctx.statusStore?.health?.models || {},
      };
    }
    const data = await ctx.api(
      `/graph?sid=${encodeURIComponent(j.session_id)}&id=${encodeURIComponent(j.refine_id || j.attempt_id)}&hd=${node.k === "hd"}`,
    );
    return { title: "根据当前任务或上次结果重建的节点图", data };
  },
};

export const studioAdapter = {
  id: "studio",
  history: true,
  matches: (kind) => !seedvrAdapter.matches(kind) && !mieAdapter.matches(kind),

  buildInput(node, getNode) {
    const up = linkedNodes(node, getNode);
    const prompt = normalizePromptTags(up.map((m) => m.text).filter(Boolean).join("\n"));
    const refs = up.map((m) => m.path).filter(Boolean);
    const images = refs.filter((x) => IMAGE_EXT_RE.test(x));
    const videos = refs.filter((x) => VIDEO_EXT_RE.test(x));
    const p = { ...node.p };

    if (node.k === "video") {
      if (Number(p.mp) === 2) p.mp = normalizeVideoMpKey(p.mp);
      if (p.mp === "custom" && !p.size) p.size = "960x544";
    }
    if (node.k === "video" && node.p?.video_submode === "scene_ref") {
      const refsByRole = new Map();
      for (const item of up) {
        if (item.sceneRole) refsByRole.set(item.sceneRole, item);
      }
      const first = refsByRole.get("first");
      const last = refsByRole.get("last");
      const guide = refsByRole.get("guide");
      if (first?.path && last?.path && guide?.path) {
        const seconds = Number(node.p.seconds) || 5;
        const sceneId = node.sceneRef?.sceneId || "";
        const extras = up.filter(
          (item) =>
            item.path &&
            !item.sceneRole &&
            sceneId &&
            item.sceneRefOwner === sceneId &&
            (item.sceneRefKind === "character" || item.sceneRefKind === "scene") &&
            item.sceneRefSend === true,
        );
        p.video_submode = "shots";
        p.ref_items = [guide.path, ...extras.map((item) => item.path)];
        p.first_frame = first.path;
        p.last_frame = last.path;
        p.prompt = prompt || "";
        p.seconds = seconds;
        p.shots = [{ prompt: prompt || "", seconds }];
      }
      return p;
    }
    if (prompt) p[node.k === "swap" ? "custom_prompt" : "prompt"] = prompt;
    if (refs.length) {
      switch (node.k) {
        case "video":
        case "image": {
          const workflow = payloadWorkflowForNode(node);
          if (workflow) {
            applyWorkflowRefs(p, workflow, { all: refs, images, videos });
            const group = workflowForKind(node.k);
            if (group?.param && group.payloadDefault && p[group.param] !== workflow.value) {
              p[group.param] = workflow.value;
            }
          }
          break;
        }
        case "swap":
          p.role_image = images[0];
          p.guide_video = refs.find((x) => VIDEO_EXT_RE.test(x));
          break;
        case "upscale":
          p.input_path = refs[0];
          break;
      }
    }
    return p;
  },

  validate(node, payload, getNode) {
    if (node.k === "video" && node.p?.video_submode === "scene_ref") {
      const linked = linkedNodes(node, getNode);
      const refsByRole = new Map();
      for (const item of linked) {
        if (!item.sceneRole) continue;
        if (refsByRole.has(item.sceneRole)) {
          return "场景参考的引用角色重复，只能有一个首帧、一个尾帧和一条引导视频";
        }
        refsByRole.set(item.sceneRole, item);
      }
      const first = refsByRole.get("first");
      const last = refsByRole.get("last");
      const guide = refsByRole.get("guide");
      if (!first || !last || !guide) {
        return "场景参考需要首帧、尾帧和引导视频三个引用节点";
      }
      const sceneId = node.sceneRef?.sceneId || "";
      const extras = [];
      for (const item of linked) {
        if (item.sceneRole || !item.path) continue;
        if (
          sceneId &&
          item.sceneRefOwner === sceneId &&
          (item.sceneRefKind === "character" || item.sceneRefKind === "scene") &&
          item.sceneRefSend === true
        ) {
          extras.push(item);
        } else {
          return "场景参考只支持首尾帧、引导视频和来自本场景的原始人物/场景参考图";
        }
      }
      if (extras.length > 9) return "场景参考的原始图片最多 9 张";
      for (const item of extras) {
        if (!/\.(png|jpe?g|webp|bmp)$/i.test(item.path || "")) return "场景参考的原始人物/场景参考必须是图片";
        if (item.sceneRefKind === "character" && !String(item.sceneRefLabel || "").trim()) {
          return "人物参考图需要角色名";
        }
      }
      if (!/\.(png|jpe?g|webp|bmp)$/i.test(first.path || "") || !/\.(png|jpe?g|webp|bmp)$/i.test(last.path || "")) {
        return "场景参考的首帧/尾帧必须是图片";
      }
      if (!/\.(mp4|mov|webm|mkv|avi)$/i.test(guide.path || "")) {
        return "场景参考的引导视频必须是视频文件";
      }
      const prompt = normalizePromptTags(linked.map((item) => item.text).filter(Boolean).join("\n")).trim();
      if (!prompt) return "场景参考需要一个提示词节点";
      const seconds = Number(node.p.seconds ?? payload.seconds ?? 5);
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 30) {
        return "场景参考时长必须在 1–30 秒";
      }
      return null;
    }
    if (node.k === "video" && !payload.prompt?.trim()) {
      return "接一个提示词节点，或从分镜节点生成";
    }
    if (node.k === "image" && !payload.prompt?.trim()) {
      return "请先填写并连接提示词";
    }
    const workflow = workflowForPayload(node.k, payload);
    if (!workflow) return null;
    const linked = linkedNodes(node, getNode).filter((item) => item.path);
    return validateWorkflowRefs(workflow, payload, {
      all: linked.length,
      images: linked.filter((item) => IMAGE_EXT_RE.test(item.path)).length,
    });
  },

  async preview(node, payload, ctx) {
    if (!ctx.statusStore?.studio?.version) {
      return {
        failed: true,
        offline: true,
        level: "unknown",
        summary: "暂无法预检 · Tela Studio 未连接",
        messages: [],
        fixes: [],
      };
    }
    const params = { ...payload };
    if (["video", "image"].includes(node.k) && !params.prompt) params.prompt = "preview";
    const q = await ctx.api("/t/api/preview-cmd", { task: node.k, params });
    if (!q?.vram_plan) throw Error("Studio 未返回预检结果");
    return buildStudioReport(node, q, ctx.statusStore.schema);
  },

  async submit(node, payload, ctx) {
    ctx.onStatus?.("检查参考素材…");
    await ctx.prepareMedia(payload);
    if (["video", "image", "swap", "upscale"].includes(node.k)) {
      const q = await ctx.api("/t/api/preview-cmd", { task: node.k, params: payload });
      if (!q?.vram_plan) throw Error("Studio 未返回预检结果");
      const report = buildStudioReport(node, q, ctx.statusStore?.schema || {});
      ctx.onPreviewReport?.(report);
      if (ctx.confirmPressure && !ctx.confirmPressure(node, report)) {
        throw Error("已暂停，请检查节点参数");
      }
      if (q.readiness?.ready === false) throw Error(q.readiness.reasons.join(" · "));
      if (report.level === "error") throw Error("预检未通过 " + report.messages.join(" · "));
    }
    const res = await ctx.submitJob("/t/api/generate/" + node.k, payload);
    const job = res.tasks?.[0];
    if (!job) throw Error("未收到任务编号，请检查原版队列");
    return { job, current: null };
  },

  async cancel(node, ctx) {
    const job = node.job;
    if (!job) return;
    const q = (await ctx.api("/t/api/task"))?.queue;
    // Studio cancels the current worker, not a specific id. Guard against a
    // completed or replaced job while awaiting the queue snapshot.
    if (!q || node.job !== job || !ctx.canCancel()) return;
    if (q.active?.id === job) return ctx.api("/t/api/task/cancel", {});
    if (Array.isArray(q.pending) && q.pending.some((a) => a.id === job)) {
      return ctx.api("/t/api/queue/" + job, undefined, "DELETE");
    }
  },

  async poll(node, ctx) {
    let j;
    try {
      j = (await ctx.api("/t/api/history/" + encodeURIComponent(node.job)))?.task;
    } catch (error) {
      if (error?.status === 404) {
        // FastAPI also returns JSON for unregistered routes. Require Studio's
        // explicit history response before permanently dropping a job id.
        if (error.json && ["找不到指定任务记录", "任务不存在"].includes(error.detail)) {
          return { status: "missing", confirmed: true };
        }
        return { status: "unknown", reason: "暂时无法查询 Studio 历史，任务可能仍在运行" };
      }
      throw error;
    }
    if (!j || j.id !== node.job) {
      return { status: "unknown", reason: "Studio 未返回匹配的任务记录" };
    }
    const outcome = classifyJob(j, "Studio");
    if (outcome) return outcome;
    let text = j.phase || j.progress_text || (j.status === "queued" ? "排队中" : "生成中");
    let elapsedSec = j.elapsed_sec || 0;
    if (j.status === "running") {
      try {
        const active = await ctx.api("/t/api/task");
        if (active.queue?.active?.id === j.id) {
          text = active.progress_text || "正在启动";
          elapsedSec = active.elapsed_sec || elapsedSec;
        }
      } catch {}
    }
    if (j.status === "done") {
      if (!hasOutput(j.result_url) && !hasOutput(j.result?.path)) {
        return { status: "unknown", reason: "Studio 暂未返回生成结果" };
      }
      return {
        status: "done",
        url: hasOutput(j.result_url) ? STUDIO_ORIGIN + j.result_url : "",
        path: j.result?.path,
        seed: j.seed ?? j.result?.seed,
        params: j.params,
        elapsedSec,
        jobId: j.id,
      };
    }
    const { pct, stepText } = parseProgressText(text, node.last, true);
    return { status: "running", queued: j.status === "queued", pct: percent(pct), text: stepText, elapsedSec };
  },

  async inspect(node, payload, ctx) {
    const staged = await ctx.prepareMedia({ ...payload });
    const data = await ctx.api("/t/api/preview-cmd", { task: node.k, params: staged });
    return { title: "Tela 命令预览与检查", data };
  },
};

const ENGINE_ADAPTERS = [seedvrAdapter, mieAdapter, whiteboxAdapter, studioAdapter];

export function getAdapter(kind) {
  return ENGINE_ADAPTERS.find((a) => a.matches(kind)) || studioAdapter;
}

export function validateUpstreamReady(node, getNode) {
  for (const id of node.links || []) {
    const up = getNode(id);
    if (!up) {
      // A port id that does not resolve yet means modeling has not produced
      // its immutable artifact: downstream nodes must wait.
      if (typeof id === "string" && id.startsWith("wba_")) return "请先完成上游白模建模";
      continue;
    }
    if (isGen(up) && (!up.url || up.job || up.submissionId)) return "请先完成上游生成";
  }
  return null;
}

// ---------- Unified Engine Status Store (Single Source of Truth) ----------

// The core external services the canvas connects to. 8192 (SeedVR2) is
// boot-on-demand during rendering, so it is monitored but not required here.
export const SERVICE_PORTS = Object.freeze(["17860", "17870", "8191"]);

// Three-state lamp: all core services connected / some connected / none connected.
export function serviceLight(ports = {}) {
  const online = SERVICE_PORTS.filter((port) => ports?.[port] === true).length;
  if (online === SERVICE_PORTS.length) return "online";
  return online ? "partial" : "offline";
}

export class EngineStatusStore {
  constructor(apiFn, namesRegistry = {}) {
    this._api = apiFn;
    this.names = namesRegistry;
    this.ports = {};
    this.studio = {};
    this.health = {};
    this.schema = {};
    this.mieProjects = "";
    this._listeners = new Set();
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit() {
    for (const fn of this._listeners) fn(this);
  }

  setStudio(data) {
    this.studio = data || {};
    this._emit();
  }

  setHealth(data) {
    this.health = data || {};
    this._emit();
  }

  /** @param {{ studio?: any, health?: any }} [statuses] */
  setStatuses({ studio, health } = {}) {
    if (studio !== undefined) this.studio = studio || {};
    if (health !== undefined) this.health = health || {};
    this._emit();
  }

  async refreshStudio() {
    const data = await this._api("/t/api/status");
    this.studio = data || {};
    this._emit();
    return this.studio;
  }

  async refreshAll() {
    this.mieProjects = (await this._api("/paths").catch(() => ({}))).projects || "";
    const ports = await this._api("/ports").catch(() => ({}));
    this.ports = ports || {};

    if (this.ports["17860"] !== false) {
      const spec = await this._api("/t/openapi.json").catch(() => null);
      if (spec?.paths && spec.components?.schemas) {
        for (const [path, def] of Object.entries(spec.paths)) {
          if (!path.startsWith("/api/generate/")) continue;
          const key = path.split("/").pop();
          const ref = def.post?.requestBody?.content?.["application/json"]?.schema?.$ref;
          if (!ref) continue;
          this.names[key] ??= "Tela · " + key;
          this.schema[key] = spec.components.schemas[ref.split("/").pop()]?.properties || {};
        }
      }
      this.studio = await this._api("/t/api/status").catch(() => ({}));
    } else {
      this.studio = {};
    }

    this.health =
      this.ports["17870"] !== false
        ? await this._api("/m/api/health").catch(() => ({}))
        : {};
    this._emit();
    return { ports: this.ports, studio: this.studio, health: this.health };
  }
}
