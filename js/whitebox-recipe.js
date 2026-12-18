// Default colored whitebox recipe: pure graph builder (Task 6) and, below it,
// the resumable serial orchestrator (Task 7).

import { createNode, defaultUid } from "./board-graph.js";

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
 * @param {{description: string, refs?: Array<{id?: string, name?: string, path?: string, url?: string}>, width?: number}} input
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
  model.links = [desc.id, ...refNodes.map((node) => node.id)];

  const nodes = [desc, model, colorPrompt, colorImage, videoPrompt, video, ...refNodes];
  const recipe = {
    version: 1,
    kind: WHITEBOX_RECIPE,
    id: safeRecipeId(model.id),
    status: "queued",
    stage: "queued",
    nodes: {
      descId: desc.id,
      modelId: model.id,
      colorPromptId: colorPrompt.id,
      colorImageId: colorImage.id,
      videoPromptId: videoPrompt.id,
      videoId: video.id,
      refIds: refNodes.map((node) => node.id),
    },
    inputs: {
      description,
      refAssets: refs,
    },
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
