// Native node adapter for the whitebox modeling-only service (js/whitebox-engine.js).

import { normalizePromptTags } from "./board-graph.js";

const IMAGE_RE = /\.(png|jpe?g|webp|bmp)$/i;
const VIDEO_RE = /\.(mp4|mov|webm|mkv|avi)$/i;
const AUDIO_RE = /\.(mp3|wav|flac|ogg|m4a)$/i;
const BLEND_RE = /\.blend$/i;

const STAGE_TEXT = {
  queued: "排队中",
  author: "编写 Blender 程序",
  build: "Blender 建模中",
  render: "渲染白模",
  review: "复核白模渲染",
  whitebox_ready: "白模已就绪",
  generate_video: "视频阶段",
  done: "已完成",
};

function linked(node, getNode) {
  return (node?.links || []).map((id) => getNode(id)).filter(Boolean);
}

function textOf(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isBlendEntry(entry) {
  return Boolean(entry) && (BLEND_RE.test(String(entry.path || "")) || entry.kind === "blend");
}

function isImportBlend(entry) {
  return isBlendEntry(entry) && Boolean(textOf(entry.wbAssetId));
}

function isImageEntry(entry) {
  return Boolean(entry) && typeof entry.path === "string" && IMAGE_RE.test(entry.path);
}

function importBlendAsset(node, up) {
  const direct = textOf(node?.p?.blendAssetId);
  if (direct) return direct;
  return textOf(up.find(isImportBlend)?.wbAssetId);
}

function elapsedOf(job) {
  if (typeof job?.elapsedSec === "number" && Number.isFinite(job.elapsedSec) && job.elapsedSec >= 0) {
    return job.elapsedSec;
  }
  const started = Date.parse(job?.startedAt || "");
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.round((Date.now() - started) / 100) / 10);
}

function progressText(job) {
  const events = Array.isArray(job.events) ? job.events : [];
  const latest = [...events].reverse().find((event) => textOf(event?.message));
  if (latest) return textOf(latest.message);
  return STAGE_TEXT[job.stage] || (job.status === "queued" ? "排队中" : "白模建模中");
}

export const whiteboxAdapter = {
  id: "whitebox",
  history: false,
  matches: (kind) => kind === "whitebox",

  buildInput(node, getNode) {
    const up = linked(node, getNode);
    const seenText = new Set();
    const texts = [];
    for (const entry of up) {
      if (entry.k !== "text") continue;
      const raw = textOf(entry.text);
      if (!raw) continue;
      const value = normalizePromptTags(raw).trim();
      if (!value || seenText.has(value)) continue;
      seenText.add(value);
      texts.push(value);
    }
    const description = texts.join("\n");
    const seenPath = new Set();
    const refPaths = [];
    for (const entry of up) {
      if (!isImageEntry(entry)) continue;
      const path = entry.path.trim();
      if (!path || seenPath.has(path)) continue;
      seenPath.add(path);
      refPaths.push(path);
    }
    const payload = {
      aspect: textOf(node?.p?.aspect) || "16:9",
      description,
      refPaths,
    };
    const blendAssetId = importBlendAsset(node, up);
    if (blendAssetId) payload.blendAssetId = blendAssetId;
    if (payload.blendAssetId && !payload.description) payload.description = "导入 .blend 白模";
    return payload;
  },

  validate(node, payload, getNode) {
    if (!payload || typeof payload !== "object") return "白模建模参数无效";
    const up = linked(node, getNode);
    const importing = textOf(payload.blendAssetId).length > 0;
    if (!importing && !textOf(payload.description)) {
      return "请连接提示词节点，写清要建模的镜头描述";
    }
    const refs = Array.isArray(payload.refPaths) ? payload.refPaths : [];
    if (refs.length > 9) return "参考图最多 9 张，请减少图片参考连线";
    if (refs.some((item) => typeof item !== "string" || !item.trim())) {
      return "参考图缺少可用文件路径，请重新选择图片";
    }
    if (refs.some((item) => !IMAGE_RE.test(item))) {
      return "参考图只支持图片（PNG/JPEG/WebP/BMP），视频、音频和 .blend 不能作为参考图";
    }
    let importBlendSeen = false;
    for (const entry of up) {
      if (entry.k === "text") continue;
      if (isImageEntry(entry)) continue;
      if (isImportBlend(entry)) {
        if (importBlendSeen) return "一次只能连接一个 .blend 导入文件";
        importBlendSeen = true;
        continue;
      }
      if (isBlendEntry(entry)) {
        return "连接的 .blend 缺少白模素材编号（wbAssetId）：请先通过白模上传素材，或移除这条连线";
      }
      if (VIDEO_RE.test(String(entry.path || "")) || AUDIO_RE.test(String(entry.path || ""))) {
        return "参考图只支持图片（PNG/JPEG/WebP/BMP）；视频和音频不能作为白模参考图，请改接图片或移除连线";
      }
      if (entry.k === "file" || entry.k === "image") {
        if (textOf(entry.path)) {
          return "参考图只支持图片（PNG/JPEG/WebP/BMP）；其他文件类型不能作为白模参考";
        }
        return "参考图缺少可用文件路径：请先生成上游图片，或连接一张图片素材";
      }
      return "白模建模只接受提示词、图片参考或已上传的 .blend 导入文件；请移除不兼容的连线";
    }
    return null;
  },

  async submit(node, payload, ctx) {
    const job = await ctx.submitJob("/prod/whitebox/model-jobs", payload);
    return { job, current: null };
  },

  async cancel(node, ctx) {
    const job = node?.job;
    if (!job || node.job !== job) return;
    return ctx.api(`/prod/whitebox/model-jobs/${encodeURIComponent(job)}/cancel`, {});
  },

  async poll(node, ctx) {
    let job;
    try {
      job = await ctx.api(`/prod/whitebox/model-jobs/${encodeURIComponent(node.job)}`);
    } catch (error) {
      if (error?.status === 404) {
        return { status: "unknown", reason: "暂时无法查询白模任务，任务可能仍在运行" };
      }
      throw error;
    }
    if (!job || typeof job !== "object" || !job.status) {
      return { status: "unknown", reason: "白模服务未返回有效的任务状态" };
    }
    if (job.id && node.job && job.id !== node.job) {
      return { status: "unknown", reason: "白模服务未返回匹配的任务记录" };
    }
    switch (job.status) {
      case "queued":
      case "running":
        return {
          status: "running",
          queued: job.status === "queued",
          text: progressText(job),
          elapsedSec: elapsedOf(job),
        };
      case "succeeded":
        return { status: "done", result: job, elapsedSec: elapsedOf(job) };
      case "failed":
        return { status: "error", error: textOf(job.error) || "白模建模失败" };
      case "cancelled":
        return { status: "error", cancelled: true, error: textOf(job.error) || "已取消" };
      default:
        return { status: "unknown", reason: "白模服务返回了未知的任务状态：" + String(job.status) };
    }
  },

  async preview() {
    return {
      level: "ok",
      local: true,
      summary: "白模建模由白模服务执行，不触发 Studio 预检",
      messages: [],
      fixes: [],
    };
  },
};
