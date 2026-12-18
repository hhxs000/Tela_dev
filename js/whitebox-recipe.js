// Default colored whitebox recipe: pure graph builder (Task 6) and, below it,
// the resumable serial orchestrator (Task 7).

import { createNode, defaultUid, findBoardEntry } from "./board-graph.js";
import { materializeWhiteboxRun, whiteboxArtifacts } from "./whitebox-graph.js";

export const WHITEBOX_RECIPE = "whitebox_color_v1";

// Values mirror the machine-verified request from spec §5.3. Each built node
// gets its own copy so later user edits never mutate these defaults.
export const WHITEBOX_MODEL_PRESET = {
  aspect: "16:9",
};

export const WHITEBOX_COLOR_PRESET = {
  image_submode: "inpaint",
  denoise: 0.95,
  megapixels: "custom",
  size: "640x352",
  aspect: "16:9",
  steps: 6,
  cfg: 1.0,
  lora: "auto",
  sampler: "auto",
  seed: 42,
  batch_count: 1,
};

export const WHITEBOX_VIDEO_PRESET = {
  video_submode: "fl2va",
  seconds: 5,
  mp: "custom",
  size: "640x360",
  aspect: "16:9",
  seed: 42,
  audio_mode: "none",
  batch_count: 1,
};

function boardTitleFor(description, width, title) {
  if (typeof title === "string" && title.trim()) return title;
  const text = String(description || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const requested = Number(width);
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(80, Math.trunc(requested)) : 24;
  const short = text.length > limit ? text.slice(0, limit).trimEnd() + "…" : text;
  return "白模出片 · " + (short || "新配方");
}

function safeRecipeId(rawId) {
  const cleaned = String(rawId || "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!cleaned) return "wbr_recipe";
  return `wbr_${cleaned}`.slice(0, 80);
}

/**
 * Build an independent board for the default colored chain. Pure: no store,
 * DB, network or global state is touched.
 * @param {{description: string, refs?: Array<{id?: string, name?: string, path?: string, url?: string}>, width?: number, blend?: {id: string, name?: string, path?: string, url?: string}}} input
 * @param {{uid?: () => string, now?: () => number, title?: string}} [options]
 */
export function buildWhiteboxColorBoard(input, { uid = defaultUid, now = Date.now, title } = {}) {
  const description = String(input?.description ?? "");
  const refs = (Array.isArray(input?.refs) ? input.refs : []).map((ref) => ({ ...(ref || {}) }));
  const titleText = boardTitleFor(description, input?.width, title);
  const stamp = new Date(typeof now === "function" ? now() : Date.now()).toISOString();

  const desc = createNode("text", 40, 40, [], uid);
  desc.text = description;

  const model = createNode("whitebox", 470, 40, [desc.id], uid);
  model.p = { ...WHITEBOX_MODEL_PRESET };

  const colorPrompt = createNode("text", 470, 660, [], uid);
  colorPrompt.text = "";
  colorPrompt.note = "建模后自动生成";

  const colorImage = createNode("image", 950, 40, [colorPrompt.id], uid);
  colorImage.p = { ...WHITEBOX_COLOR_PRESET };

  const videoPrompt = createNode("text", 950, 660, [], uid);
  videoPrompt.text = "";
  videoPrompt.note = "彩色定妆后自动生成";

  const video = createNode("video", 1420, 40, [colorImage.id, videoPrompt.id], uid);
  video.p = { ...WHITEBOX_VIDEO_PRESET };

  const refNodes = [];
  refs.forEach((ref, index) => {
    const file = createNode("file", 40, 300 + index * 214, [], uid);
    if (ref.path !== undefined) file.path = String(ref.path);
    if (ref.url !== undefined) file.url = String(ref.url);
    if (ref.name !== undefined) file.name = String(ref.name);
    file.links = [];
    refNodes.push(file);
  });
  const blend = input?.blend && typeof input.blend === "object" && input.blend.id ? input.blend : null;
  let blendNode = null;
  if (blend) {
    blendNode = createNode("file", 40, 300 + refs.length * 214, [], uid);
    if (blend.path !== undefined) blendNode.path = String(blend.path);
    if (blend.url !== undefined) blendNode.url = String(blend.url);
    if (blend.name !== undefined) blendNode.name = String(blend.name);
    blendNode.wbAssetId = String(blend.id);
    blendNode.links = [];
  }
  model.links = [
    desc.id,
    ...refNodes.map((node) => node.id),
    ...(blendNode ? [blendNode.id] : []),
  ];

  const nodes = [
    desc,
    model,
    colorPrompt,
    colorImage,
    videoPrompt,
    video,
    ...refNodes,
    ...(blendNode ? [blendNode] : []),
  ];
  const recipeNodes = {
    descId: desc.id,
    modelId: model.id,
    colorPromptId: colorPrompt.id,
    colorImageId: colorImage.id,
    videoPromptId: videoPrompt.id,
    videoId: video.id,
    refIds: refNodes.map((node) => node.id),
  };
  if (blendNode) recipeNodes.blendId = blendNode.id;
  const recipeInputs = { description, refAssets: refs };
  if (blend) {
    recipeInputs.blendAsset = {
      id: String(blend.id),
      name: String(blend.name ?? ""),
      path: String(blend.path ?? ""),
      url: String(blend.url ?? ""),
    };
  }
  /** @type {any} */
  const recipe = {
    version: 1,
    kind: WHITEBOX_RECIPE,
    id: safeRecipeId(model.id),
    status: "queued",
    stage: "queued",
    nodes: recipeNodes,
    inputs: recipeInputs,
    error: "",
    finalReport: null,
  };

  return {
    title: titleText,
    z: 1,
    x: 0,
    y: 0,
    nodes,
    artifacts: [],
    recipe: { ...recipe, createdAt: stamp },
  };
}

// ---------------------------------------------------------------------------
// Resumable one-click colored recipe runner (Task 7)
// ---------------------------------------------------------------------------

const ACTIVE_STATUSES = new Set(["queued", "waiting", "running"]);
const AFTER_MODELING = "visual_plan";
const STAGES_AFTER_SUCCESS = {
  modeling: AFTER_MODELING,
  visual_plan: "colorizing",
  colorizing: "color_review",
  color_review: "video",
  video: "final_review",
  final_review: "finalizing",
};

function safeText(value) {
  let text = "";
  if (value && typeof value === "object" && "message" in value) text = String(value.message || "");
  else text = String(value ?? "");
  if (!text) text = "未知错误";
  text = text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer ***")
    .replace(/\b(?:sk|api[-_]?key)[-_]?[A-Za-z0-9]{6,}\b/gi, "***");
  return text.slice(0, 600);
}

function isActiveRecipe(recipe) {
  return Boolean(recipe) && ACTIVE_STATUSES.has(recipe.status);
}

function nodeRunning(node) {
  return Boolean(node && (node.job || node.busy || node.submissionId));
}

function nodeFailed(node) {
  return Boolean(node && (node.failed || node.cancelled));
}

/**
 * One runner owns the serial advancement of every recipe board. The ports
 * contract (from the plan):
 *   {getBoard, boards, persistBoard, runNode, getNode, isBusy, api, now, onBoardChanged?}
 */
export function createWhiteboxRecipeRunner(ports) {
  const pending = new Map();
  let drainPromise = null;

  const nowMs = () => {
    try {
      const value = typeof ports.now === "function" ? ports.now() : Date.now();
      const number = typeof value === "number" ? value : Date.parse(String(value));
      return Number.isFinite(number) ? number : Date.now();
    } catch {
      return Date.now();
    }
  };

  const boardOf = (board) => {
    if (!board) return null;
    const id = board.id || board.recipe?.id || board.recipe?.boardId;
    if (id && typeof ports.getBoard === "function") {
      const found = ports.getBoard(id);
      if (found) return found;
    }
    return board;
  };

  const boardKey = (board) => board?.id || board?.recipe?.id || board?.recipe?.boardId || "";

  const getNode = (board, id) => {
    if (!id) return undefined;
    if (typeof ports.getNode === "function") {
      const found = ports.getNode(id, board);
      if (found) return found;
    }
    return undefined;
  };

  function save(board) {
    const recipe = board?.recipe;
    if (recipe) recipe.updatedAt = new Date(nowMs()).toISOString();
    try {
      ports.persistBoard?.();
    } catch {}
    try {
      ports.onBoardChanged?.(boardKey(board));
    } catch {}
  }

  function failRecipe(recipe, stage, error, issues) {
    recipe.status = "failed";
    recipe.stage = stage;
    recipe.error = safeText(error);
    recipe.msg = "";
    if (Array.isArray(issues)) recipe.issues = issues.map((item) => String(item));
    return "stop";
  }

  function failAndSave(board, recipe, stage, error, issues) {
    failRecipe(recipe, stage, error, issues);
    save(board);
    return "stop";
  }

  function waitForIdle(board, recipe, stage) {
    if (recipe.stage !== stage) recipe.stage = stage;
    recipe.status = "waiting";
    recipe.msg = "等待本机空闲";
    save(board);
    return "stop";
  }

  // Make the current run's `first` the only artifact link this model owns on
  // the color image node. Idempotent; preserves the prompt link/order.
  function ensureFirstLink(board, recipe, modelNode) {
    const imageNode = getNode(board, recipe.nodes.colorImageId);
    if (!imageNode || !modelNode) return false;
    const artifacts = whiteboxArtifacts(board, modelNode.id);
    const first = artifacts.find((item) => item.role === "first");
    if (!first) return false;
    if (!Array.isArray(imageNode.links)) imageNode.links = [];
    const before = imageNode.links.join("|");
    imageNode.links = imageNode.links.filter((id) => {
      if (id === first.id) return true;
      const entry = getNode(board, id);
      return !(entry && entry.artifact === true && entry.sourceNodeId === modelNode.id);
    });
    if (!imageNode.links.includes(first.id)) imageNode.links.push(first.id);
    return imageNode.links.join("|") !== before;
  }

  function modelArtifactsReady(board, modelNode) {
    let artifacts = whiteboxArtifacts(board, modelNode.id);
    if (!artifacts.length && modelNode.result) {
      materializeWhiteboxRun(board, modelNode, modelNode.result);
      artifacts = whiteboxArtifacts(board, modelNode.id);
    }
    return artifacts;
  }

  async function stepBoard(board, recipe) {
    const nodes = recipe.nodes || {};
    switch (recipe.stage) {
      case "queued": {
        recipe.stage = "modeling";
        recipe.status = ports.isBusy() ? "waiting" : "running";
        recipe.msg = recipe.status === "waiting" ? "等待本机空闲" : "";
        save(board);
        return "again";
      }
      case "modeling": {
        const model = getNode(board, nodes.modelId);
        if (!model || model.k !== "whitebox") {
          return failAndSave(board, recipe, "modeling_failed", "白模建模节点不存在");
        }
        if (nodeRunning(model)) {
          if (recipe.status !== "running" || recipe.msg) {
            recipe.status = "running";
            recipe.msg = "";
            save(board);
          }
          return "stop";
        }
        if (nodeFailed(model)) {
          return failAndSave(
            board,
            recipe,
            "modeling_failed",
            model.failed || "白模建模已取消",
          );
        }
        if (model.completed) {
          if (!model.result) {
            return failAndSave(board, recipe, "modeling_failed", "白模建模已完成但缺少任务结果");
          }
          const artifacts = modelArtifactsReady(board, model);
          if (!artifacts.some((item) => item.role === "first")) {
            return failAndSave(board, recipe, "modeling_failed", "白模建模完成但没有可用产物");
          }
          ensureFirstLink(board, recipe, model);
          recipe.stage = "visual_plan";
          recipe.status = "running";
          recipe.msg = "";
          recipe.error = "";
          save(board);
          return "again";
        }
        if (model.completed === false && model.job) return "stop";
        if (ports.isBusy()) return waitForIdle(board, recipe, "modeling");
        recipe.status = "running";
        recipe.stage = "modeling";
        recipe.msg = "";
        save(board);
        try {
          await ports.runNode(model.id, board);
        } catch (error) {
          return failAndSave(board, recipe, "modeling_failed", error);
        }
        const after = getNode(board, model.id);
        if (
          after &&
          !after.job &&
          !after.busy &&
          !after.submissionId &&
          !after.completed &&
          !after.failed &&
          !after.cancelled
        ) {
          return failAndSave(
            board,
            recipe,
            "modeling_failed",
            after.msg || "无法启动白模建模",
          );
        }
        return "again";
      }
      case "visual_plan": {
        const model = getNode(board, nodes.modelId);
        if (!model) return failAndSave(board, recipe, "visual_plan_failed", "建模节点不存在");
        const artifacts = modelArtifactsReady(board, model);
        const first = artifacts.find((item) => item.role === "first");
        const colorImage = getNode(board, nodes.colorImageId);
        if (!first || !colorImage) {
          return failAndSave(board, recipe, "visual_plan_failed", "缺少白模首帧产物或彩色图片节点");
        }
        if (ensureFirstLink(board, recipe, model)) save(board);
        const colorPrompt = getNode(board, nodes.colorPromptId);
        const videoPrompt = getNode(board, nodes.videoPromptId);
        if (!colorPrompt || !videoPrompt) {
          return failAndSave(board, recipe, "visual_plan_failed", "下游提示词节点不存在");
        }
        if (String(colorPrompt.text || "").trim() && String(videoPrompt.text || "").trim()) {
          recipe.stage = "colorizing";
          recipe.status = "running";
          recipe.msg = "";
          save(board);
          return "again";
        }
        if (ports.isBusy()) return waitForIdle(board, recipe, "visual_plan");
        recipe.status = "running";
        recipe.stage = "visual_plan";
        recipe.msg = "";
        save(board);
        const jobId = model.whitebox?.currentRunId || model.result?.id || "";
        if (!jobId) return failAndSave(board, recipe, "visual_plan_failed", "缺少已成功的建模任务编号");
        let plan;
        try {
          plan = await ports.api(
            `/prod/whitebox/model-jobs/${encodeURIComponent(jobId)}/visual-plan`,
            {},
            "POST",
          );
        } catch (error) {
          return failAndSave(board, recipe, "visual_plan_failed", error);
        }
        const color = typeof plan?.colorPrompt === "string" ? plan.colorPrompt.trim() : "";
        const video = typeof plan?.videoPrompt === "string" ? plan.videoPrompt.trim() : "";
        if (!color || !video) {
          return failAndSave(board, recipe, "visual_plan_failed", "下游提示词返回为空");
        }
        colorPrompt.text = color;
        videoPrompt.text = video;
        recipe.stage = "colorizing";
        recipe.status = "running";
        recipe.msg = "";
        recipe.error = "";
        save(board);
        return "again";
      }
      case "colorizing": {
        const image = getNode(board, nodes.colorImageId);
        if (!image) return failAndSave(board, recipe, "colorizing_failed", "彩色图片节点不存在");
        if (nodeRunning(image)) {
          if (recipe.status !== "running" || recipe.msg) {
            recipe.status = "running";
            recipe.msg = "";
            save(board);
          }
          return "stop";
        }
        if (nodeFailed(image)) {
          return failAndSave(board, recipe, "colorizing_failed", image.failed || "彩色定妆已取消");
        }
        if (image.completed) {
          recipe.stage = "color_review";
          recipe.status = "running";
          recipe.msg = "";
          save(board);
          return "again";
        }
        const prompt = getNode(board, nodes.colorPromptId);
        if (!prompt || !String(prompt.text || "").trim()) {
          return failAndSave(board, recipe, "colorizing_failed", "彩色提示词为空");
        }
        if (image.p?.image_submode !== "inpaint") {
          return failAndSave(board, recipe, "colorizing_failed", "彩色图片节点预设不是局部重绘（inpaint）");
        }
        const model = getNode(board, nodes.modelId);
        if (!model || !modelArtifactsReady(board, model).some((item) => item.role === "first")) {
          return failAndSave(board, recipe, "colorizing_failed", "缺少白模首帧产物");
        }
        if (!image.links?.includes(
          whiteboxArtifacts(board, model.id).find((item) => item.role === "first")?.id,
        )) {
          ensureFirstLink(board, recipe, model);
          save(board);
        }
        if (ports.isBusy()) return waitForIdle(board, recipe, "colorizing");
        recipe.status = "running";
        recipe.stage = "colorizing";
        recipe.msg = "";
        save(board);
        try {
          await ports.runNode(image.id, board);
        } catch (error) {
          return failAndSave(board, recipe, "colorizing_failed", error);
        }
        const after = getNode(board, image.id);
        if (
          after &&
          !after.job &&
          !after.busy &&
          !after.submissionId &&
          !after.completed &&
          !after.failed &&
          !after.cancelled
        ) {
          return failAndSave(
            board,
            recipe,
            "colorizing_failed",
            after.msg || "无法启动彩色定妆",
          );
        }
        return "again";
      }
      case "color_review": {
        const image = getNode(board, nodes.colorImageId);
        if (!image) return failAndSave(board, recipe, "color_review_failed", "彩色图片节点不存在");
        const path = typeof image.path === "string" ? image.path.trim() : "";
        if (!path) return failAndSave(board, recipe, "color_review_failed", "彩色定妆结果缺少本地文件路径");
        if (ports.isBusy()) return waitForIdle(board, recipe, "color_review");
        recipe.status = "running";
        recipe.stage = "color_review";
        recipe.msg = "";
        save(board);
        let review;
        try {
          review = await ports.api("/prod/whitebox/color-review", { kind: "still", path }, "POST");
        } catch (error) {
          return failAndSave(board, recipe, "color_review_failed", error);
        }
        if (!review || !["pass", "fail"].includes(review.verdict)) {
          return failAndSave(board, recipe, "color_review_failed", "静帧颜色复核返回无效结果");
        }
        const issues = Array.isArray(review.issues) ? review.issues.map((item) => String(item)) : [];
        const warnings = Array.isArray(review.warnings) ? review.warnings.map((item) => String(item)) : [];
        recipe.reviewStills = { verdict: review.verdict, issues, warnings };
        if (review.verdict !== "pass") {
          return failAndSave(
            board,
            recipe,
            "color_review_failed",
            issues.length ? "静帧颜色复核未通过：" + issues.join("；") : "静帧颜色复核未通过",
            issues,
          );
        }
        recipe.stage = "video";
        recipe.status = "running";
        recipe.msg = "";
        recipe.error = "";
        recipe.issues = [];
        save(board);
        return "again";
      }
      case "video": {
        const video = getNode(board, nodes.videoId);
        if (!video) return failAndSave(board, recipe, "video_failed", "视频节点不存在");
        if (nodeRunning(video)) {
          if (recipe.status !== "running" || recipe.msg) {
            recipe.status = "running";
            recipe.msg = "";
            save(board);
          }
          return "stop";
        }
        if (nodeFailed(video)) {
          return failAndSave(board, recipe, "video_failed", video.failed || "视频生成已取消");
        }
        if (video.completed) {
          recipe.stage = "final_review";
          recipe.status = "running";
          recipe.msg = "";
          save(board);
          return "again";
        }
        const prompt = getNode(board, nodes.videoPromptId);
        if (!prompt || !String(prompt.text || "").trim()) {
          return failAndSave(board, recipe, "video_failed", "视频提示词为空");
        }
        const links = Array.isArray(video.links) ? video.links : [];
        if (!links.includes(nodes.colorImageId) || !links.includes(nodes.videoPromptId)) {
          return failAndSave(board, recipe, "video_failed", "视频节点缺少彩色定妆图或视频提示词连线");
        }
        if (video.p?.video_submode !== "fl2va") {
          return failAndSave(board, recipe, "video_failed", "默认彩色配方的视频节点必须使用首尾帧（fl2va）工作流");
        }
        if (video.p?.audio_mode !== "none") {
          return failAndSave(board, recipe, "video_failed", "默认彩色配方的视频节点必须为无声（audio_mode=none）");
        }
        const extraMedia = links
          .filter((id) => id !== nodes.colorImageId)
          .map((id) => findBoardEntry(board, id))
          .filter((entry) => entry && entry.k !== "text");
        if (extraMedia.length) {
          return failAndSave(
            board,
            recipe,
            "video_failed",
            "默认彩色配方只允许彩色定妆图作为视频媒体输入，不能接入引导视频、其他帧或参考图",
          );
        }
        if (ports.isBusy()) return waitForIdle(board, recipe, "video");
        recipe.status = "running";
        recipe.stage = "video";
        recipe.msg = "";
        save(board);
        try {
          await ports.runNode(video.id, board);
        } catch (error) {
          return failAndSave(board, recipe, "video_failed", error);
        }
        const after = getNode(board, video.id);
        if (
          after &&
          !after.job &&
          !after.busy &&
          !after.submissionId &&
          !after.completed &&
          !after.failed &&
          !after.cancelled
        ) {
          return failAndSave(board, recipe, "video_failed", after.msg || "无法启动视频生成");
        }
        return "again";
      }
      case "final_review": {
        const video = getNode(board, nodes.videoId);
        if (!video) return failAndSave(board, recipe, "final_review_failed", "视频节点不存在");
        const path = typeof video.path === "string" ? video.path.trim() : "";
        if (!path) return failAndSave(board, recipe, "final_review_failed", "视频结果缺少本地文件路径");
        if (ports.isBusy()) return waitForIdle(board, recipe, "final_review");
        recipe.status = "running";
        recipe.stage = "final_review";
        recipe.msg = "";
        save(board);
        let review;
        try {
          review = await ports.api("/prod/whitebox/color-review", { kind: "clip", path }, "POST");
        } catch (error) {
          return failAndSave(board, recipe, "final_review_failed", error);
        }
        if (!review || !["pass", "fail"].includes(review.verdict)) {
          return failAndSave(board, recipe, "final_review_failed", "成片颜色复核返回无效结果");
        }
        const issues = Array.isArray(review.issues) ? review.issues.map((item) => String(item)) : [];
        const warnings = Array.isArray(review.warnings) ? review.warnings.map((item) => String(item)) : [];
        recipe.reviewClip = { verdict: review.verdict, issues, warnings };
        if (review.verdict !== "pass") {
          return failAndSave(
            board,
            recipe,
            "final_review_failed",
            issues.length ? "成片颜色复核未通过：" + issues.join("；") : "成片颜色复核未通过",
            issues,
          );
        }
        recipe.stage = "finalizing";
        recipe.status = "running";
        recipe.msg = "";
        recipe.error = "";
        recipe.issues = [];
        save(board);
        return "again";
      }
      case "finalizing": {
        if (
          recipe.finalReport &&
          typeof recipe.finalReport === "object" &&
          (recipe.finalReport.url || recipe.finalReport.path)
        ) {
          recipe.export = recipe.finalReport;
          recipe.status = "done";
          recipe.stage = "done";
          recipe.msg = "";
          recipe.error = "";
          save(board);
          return "stop";
        }
        const video = getNode(board, nodes.videoId);
        if (!video) return failAndSave(board, recipe, "finalize_failed", "视频节点不存在");
        const path = typeof video.path === "string" ? video.path.trim() : "";
        if (!path) return failAndSave(board, recipe, "finalize_failed", "视频结果缺少本地文件路径");
        if (ports.isBusy()) return waitForIdle(board, recipe, "finalizing");
        recipe.status = "running";
        recipe.stage = "finalizing";
        recipe.msg = "";
        save(board);
        let result;
        try {
          result = await ports.api(
            "/prod/whitebox/finalize",
            { path, key: recipe.id },
            "POST",
          );
        } catch (error) {
          return failAndSave(board, recipe, "finalize_failed", error);
        }
        if (!result || typeof result !== "object" || (!result.url && !result.path)) {
          return failAndSave(board, recipe, "finalize_failed", "交付裁剪没有返回可用文件");
        }
        if (result.frames != null && Number(result.frames) !== 120) {
          return failAndSave(board, recipe, "finalize_failed", "交付副本不是 120 帧");
        }
        if (result.hasAudio === true) {
          return failAndSave(board, recipe, "finalize_failed", "交付副本仍包含音轨");
        }
        recipe.finalReport = result;
        recipe.export = result;
        recipe.stage = "done";
        recipe.status = "done";
        recipe.msg = "";
        recipe.error = "";
        recipe.issues = [];
        save(board);
        return "stop";
      }
      default:
        return failAndSave(board, recipe, "failed", "未知的配方阶段：" + String(recipe.stage));
    }
  }

  async function advanceBoard(board) {
    const recipe = board?.recipe;
    if (!board || !recipe || !isActiveRecipe(recipe)) return;
    let guard = 0;
    while (guard < 60) {
      guard += 1;
      const outcome = await stepBoard(board, recipe);
      if (outcome !== "again") return;
    }
    failRecipe(recipe, `${recipe.stage}_failed`, "配方推进次数超过上限");
    save(board);
  }

  async function drain() {
    while (pending.size) {
      const [key, queued] = pending.entries().next().value;
      pending.delete(key);
      const live = boardOf(queued);
      const recipe = live?.recipe;
      if (!recipe || !isActiveRecipe(recipe)) continue;
      try {
        await advanceBoard(live);
      } catch (error) {
        failRecipe(recipe, `${recipe.stage}_failed`, error);
        save(live);
      }
    }
  }

  function requestAdvance(board) {
    const live = boardOf(board);
    if (!live?.recipe || !isActiveRecipe(live.recipe)) return Promise.resolve();
    const key = boardKey(live);
    pending.set(key, live);
    if (!drainPromise) {
      // Start the drain in a microtask so the guard promise is assigned
      // before any synchronous onNodeSettled callback can re-enter here.
      drainPromise = Promise.resolve()
        .then(() => drain())
        .finally(() => {
          drainPromise = null;
          if (pending.size) {
            queueMicrotask(() => {
              if (!drainPromise && pending.size) requestAdvance(pending.values().next().value);
            });
          }
        });
    }
    return drainPromise;
  }

  async function start(input, _options = {}) {
    const board = buildWhiteboxColorBoard(input, { now: nowMs });
    board.id = board.recipe.id;
    board.recipe.boardId = board.id;
    ports.boards().push(board);
    save(board);
    await requestAdvance(board);
    return board.id;
  }

  async function resume() {
    const pendingResumes = [];
    for (const board of ports.boards() || []) {
      if (!board?.recipe || !isActiveRecipe(board.recipe)) continue;
      pendingResumes.push(requestAdvance(board));
    }
    await Promise.all(pendingResumes);
  }

  function onNodeSettled(board) {
    const live = boardOf(board);
    if (!live?.recipe || !isActiveRecipe(live.recipe)) return;
    void requestAdvance(live);
  }

  function onIdle() {
    if (ports.isBusy()) return;
    for (const board of ports.boards() || []) {
      const recipe = board?.recipe;
      if (!recipe) continue;
      if (recipe.status === "waiting" || recipe.status === "queued") {
        void requestAdvance(board);
      }
    }
  }

  return { start, resume, onNodeSettled, onIdle, advance: (board) => requestAdvance(board) };
}
