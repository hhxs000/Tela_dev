// Zero-DOM Deep Board Graph, Resolution Math, Prompt Helpers & Theme Validation Module.

const SPECIAL_KINDS = new Set(["story", "script", "cut", "scene", "shotset"]);

export const NODE_NAMES = {
  text: "提示词",
  file: "参考素材",
  video: "Tela 视频",
  image: "Tela 图片",
  mie: "Mie · 预览抽卡",
  hd: "Mie · 高清重建",
  swap: "Tela 角色替换",
  upscale: "Tela 超分辨率",
  seedvr: "SeedVR2 · 视频超分",
  story: "AI 创作",
  script: "剧本卡",
  shotset: "分镜集合",
  scene: "场景搭建",
  cut: "剪辑台",
  whitebox: "白模建模",
};

export const NODE_GLYPHS = {
  story: "notebook-pen",
  script: "notebook-pen",
  shotset: "gallery-vertical",
  scene: "box",
  cut: "scissors",
  text: "type",
  file: "image",
  video: "clapperboard",
  image: "images",
  mie: "layers",
  hd: "scan",
  swap: "users",
  upscale: "expand",
  whitebox: "box",
};

// Official Studio and Mie workflows live in js/workflows.js so titles, capacity
// copy, payload mapping, reference gates and persistence fields share one source.
export {
  WORKFLOW_GROUPS,
  workflowForKind,
  workflowForNode,
  workflowGroup,
  workflowHint,
  workflowTitle,
} from "./workflows.js";

export const DEFAULT_VIDEO_SIZE_KEYS = ["0.38", "0.5", "0.98", "1.5", "2.0"];

export const BASE_SCENE_BOXES = [
  [0, 0, -0.1, 10, 8, 0.2],
  [-3, 1, 1.5, 2, 3, 3],
  [3, 1, 2, 2, 3, 4],
];

export const PALETTES = {
  graphite: "石墨",
  signal: "界标黄",
  cobalt: "雾蓝",
  clay: "陶土",
  frontier: "蓝图 21",
  press: "活版手记",
  studio: "录音棚",
};

export const PAINT_GROUPS = {
  画布与面板: {
    canvas: "画布背景",
    dots: "网格点",
    sheet: "面板底色",
    toolbar: "工具栏",
    input: "输入框",
    border: "分隔边框",
  },
  节点与文字: {
    node: "节点底色",
    nodeHead: "节点标题",
    ink: "正文",
    muted: "次要文字",
    key: "强调色",
    focus: "选中描边",
    action: "主按钮",
    actionText: "按钮文字",
  },
  连线与进度: {
    wire: "常规连线",
    port: "端口",
    pulse: "流动光点",
    track: "进度底槽",
    fill: "进度条",
    shine: "进度亮部",
  },
};

export const PAINT_KEYS = Object.keys(Object.assign({}, ...Object.values(PAINT_GROUPS)));

export const MOTION_OPTIONS = {
  flow: { active: "任务运行时", always: "始终显示", off: "关闭" },
  motion: { beam: "光点流动", dash: "虚线流动", breath: "呼吸" },
  meter: { glide: "扫光", stripe: "斜纹", breath: "呼吸", off: "静态" },
};

export const PAINT_DEFAULTS = {
  flow: "active",
  motion: "beam",
  meter: "glide",
  speed: 1,
  thickness: 2,
};

const SIX_PART_KEYS = [
  "subject_definitions",
  "summary",
  "retention_analysis",
  "detailed_description",
  "overall_soundscape",
  "non_diegetic_music",
];

export function defaultUid() {
  return crypto.randomUUID().slice(0, 12);
}

export const isSpecial = (kind) => SPECIAL_KINDS.has(kind);
export const isGen = (n) => !!n && !isSpecial(n.k) && n.k !== "file" && n.k !== "text";
export const isMie = (n) => !!n && (n.k === "mie" || n.k === "hd");
export const isPic = (n) => Boolean(n?.path && /\.(png|jpe?g|webp|bmp)$/i.test(n.path));

export function fileTitle(n) {
  if (!n?.path) return "参考素材";
  if (/\.blend$/i.test(n.path)) return "Blender 工程";
  if (/\.(mp4|webm|mov|mkv|avi)$/i.test(n.path)) return "视频参考";
  if (/\.(mp3|wav|flac|ogg|m4a)$/i.test(n.path)) return "音频参考";
  return "图像参考";
}

export function createNode(k, x, y, links = [], idGen = defaultUid) {
  const defaults = {
    seedvr: {
      resolution: 1088,
      max_resolution: 0,
      batch_size: 5,
      temporal_overlap: 1,
      seed: 42,
      color_correction: "lab",
      input_noise_scale: 0,
      latent_noise_scale: 0,
    },
    video: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "standard" },
    image: { aspect: "16:9", megapixels: "4mp", image_submode: "standard" },
    mie: {
      aspect: "16:9",
      frames: 107,
      mp: 0.5,
      steps: 6,
      sampler: "pika_6",
      vram_budget: "8gb",
      seed: -1,
      attention_mode: "default",
      extra_lora: "none",
      extra_lora_strength: 1,
    },
    hd: {
      target_mp: 2,
      denoise: 0.3,
      steps: 4,
      sampler: "euler",
      seed: -1,
      vram_budget: "8gb",
      first_frame_mode: "none",
      lora: "none",
      lora_strength: 1,
      attention_mode: "default",
      no_upscale: false,
    },
    whitebox: { aspect: "16:9" },
  };
  const node = {
    id: idGen(),
    k,
    x,
    y,
    links: [...links],
    p: defaults[k] ? { ...defaults[k] } : {},
  };
  if (k === "whitebox") node.whitebox = { currentRunId: "", runs: [] };
  return node;
}

export function createBoard(k, idGen = defaultUid, names = NODE_NAMES) {
  // New boards converge on owner-only wiring: the creation desk connects to
  // the storyboard node, never to files or generation nodes. Saved boards
  // without this flag stay legacy and keep their existing wires.
  if (k === "blank") return { title: "未命名项目", nodes: [], z: 1, x: 0, y: 0, storyStrict: true };
  const a = createNode("text", 0, 0, [], idGen);
  const b = createNode("file", 0, 256, [], idGen);
  const c = createNode(k, 455, 0, [a.id, b.id], idGen);
  return {
    title: names[k] || k,
    nodes: [a, b, c, ...(k === "mie" ? [createNode("hd", 955, 45, [c.id], idGen)] : [])],
    z: 1,
    x: 0,
    y: 0,
    storyStrict: true,
  };
}

export function createNativeBoard(mode, studio = {}, idGen = defaultUid) {
  const turbo = mode === "turbo";
  const b = createBoard("video", idGen);
  const v = b.nodes[2];
  b.title = turbo ? "Turbo 3+1 · 1080p 级" : "Pika 4+2 · 多参考图";
  v.p = {
    checkpoint: turbo
      ? "minimax-h3-fl2va-int4.safetensors"
      : "minimax-h3-ref2va-int4.safetensors",
    video_submode: turbo ? "fl2va" : "multiref",
    sampler: turbo ? "euler" : "lcm",
    steps: turbo ? 4 : 6,
    cfg: 1,
    lora: turbo
      ? "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"
      : "pika_h3_flex_ref2va_v1_bf16.safetensors",
    lora_strength: 1,
    seed: turbo ? 192614 : -1,
    aspect: "16:9",
    mp: "custom",
    size: "960x544",
    seconds: turbo ? 5.875 : 5,
    latent_upscaler:
      studio.models?.available_latent_upscalers?.find((x) => x.variant === "3d_conv_v1")
        ?.filename || "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
    latent_upscaler_mode: "split",
    latent_upscaler_s1: turbo ? 3 : 4,
    latent_upscaler_s2: turbo ? 1 : 2,
    latent_upscaler_scale: 2,
    audio_mode: "generate",
  };
  return b;
}

export function createRefBoard(idGen = defaultUid) {
  const b = createBoard("video", idGen);
  const a = b.nodes[2];
  Object.assign(a.p, {
    checkpoint: "minimax-h3-ref2va-int4.safetensors",
    steps: 25,
    lora: "none",
    sampler: "euler",
    video_submode: "multiref",
  });
  b.title = "Ref 25 步 → SeedVR2";
  b.nodes.push(createNode("seedvr", 935, 0, [a.id], idGen));
  return b;
}

export function duplicateBoard(board, uid = defaultUid) {
  const copy = structuredClone(board);
  copy.title += " 副本";
  // A recipe board is copied as an editable graph definition only. Keeping
  // its recipe run state would clone the same recipe id and a stuck active
  // status; the copied graph has no orchestrator until the user opts in again.
  if ("recipe" in copy) delete copy.recipe;
  if (typeof board.id === "string" && board.id) copy.id = uid();
  for (const n of copy.nodes) {
    delete n.busy;
    delete n.job;
    delete n.submissionId;
    delete n.batch;
    delete n.managed;
  }
  return copy;
}

// ---------- Graph Connectivity, Cycle Detection & Layout ----------

export function isAllowedConnection(fromNode, targetKind) {
  if (!fromNode) return true;
  // Whitebox outputs are the typed artifact ports, never the parent node id.
  if (fromNode.k === "whitebox") return false;
  // A .blend port is download/re-import only; it is not an image/video source.
  if (fromNode.artifact === true && fromNode.role === "blend") return false;
  if (targetKind === "story") return !isSpecial(fromNode.k);
  if (targetKind === "shotset") return fromNode.k === "story";
  // Collection outputs can feed generation nodes that accept a prompt; they
  // are port-bound, so the port (not this generic rule) carries the payload.
  if (fromNode.k === "shotset") return ["video", "image", "mie", "swap"].includes(targetKind);
  if (targetKind === "cut") {
    return ["video", "seedvr", "hd", "mie", "upscale", "swap", "file"].includes(fromNode.k);
  }
  if (isSpecial(targetKind) || isSpecial(fromNode.k)) return false;
  const type =
    fromNode.k === "file" && fromNode.path
      ? { 视频参考: "video", 音频参考: "audio", 图像参考: "image" }[fileTitle(fromNode)]
      : fromNode.k;
  if (targetKind === "whitebox") {
    return fromNode.k === "text" || type === "image" || fileTitle(fromNode) === "Blender 工程";
  }
  if (targetKind === "hd") return type === "mie" || !!fromNode.result?.attempt_id;
  if (targetKind === "seedvr") {
    return ["video", "file", "mie", "hd", "upscale", "swap", "seedvr"].includes(type);
  }
  if (targetKind === "upscale") return !["text", "audio"].includes(type);
  if (["image", "mie"].includes(targetKind)) {
    return ["image", "text", "file"].includes(type);
  }
  if (targetKind === "swap") return type !== "audio";
  return !["file", "text"].includes(targetKind);
}

// Unified board lookup: nodes first, then attached artifact (port) records.
export function findBoardEntry(board, id) {
  if (!board || typeof board !== "object" || typeof id !== "string" || !id) return undefined;
  const node = Array.isArray(board.nodes) ? board.nodes.find((n) => n && n.id === id) : undefined;
  if (node) return node;
  if (Array.isArray(board.artifacts)) {
    return board.artifacts.find((item) => item && item.id === id);
  }
  return undefined;
}

export function canConnect(board, fromNode, toNode) {
  if (!fromNode || !toNode) return false;
  if (!(isGen(toNode) || toNode.k === "cut" || toNode.k === "story")) return false;
  const seen = new Set();
  const reaches = (node) => {
    if (!node) return false;
    if (node.id === toNode.id) return true;
    if (seen.has(node.id)) return false;
    seen.add(node.id);
    // An artifact is the immutable output of its parent whitebox node: its
    // dependencies are the parent's inputs, so cycles through ports are caught.
    if (node.artifact === true && typeof node.sourceNodeId === "string") {
      return reaches(findBoardEntry(board, node.sourceNodeId));
    }
    return (node.links || []).some((id) => reaches(findBoardEntry(board, id)));
  };
  if (reaches(fromNode)) return false;
  return (toNode.links || []).includes(fromNode.id) || isAllowedConnection(fromNode, toNode.k);
}

export function storyStrictOf(board) {
  return board?.storyStrict === true;
}

// Board-aware version of canConnect: the creation desk only owns the
// storyboard edge. Existing wires on legacy boards remain valid, and removal
// is always allowed so nobody gets stuck with an old link.
export function connectionRule(board, fromNode, toNode) {
  if (!fromNode || !toNode) return { ok: false, reason: "连接失败，请重试" };
  if (fromNode.k === "script" || toNode.k === "script") {
    return { ok: false, reason: "剧本卡是托管卡：归属创作台，不参与自由连线" };
  }
  const linked = (toNode.links || []).includes(fromNode.id);
  if (fromNode.artifact === true && !linked) {
    if (fromNode.role === "blend") {
      return { ok: false, reason: "Blender 工程产物仅可下载/导入，不能作为连线来源" };
    }
    if (fromNode.role === "guide" && !["video", "seedvr", "cut", "upscale", "swap"].includes(toNode.k)) {
      return {
        ok: false,
        reason: "引导视频是视频产物，只能接到视频处理节点（Tela 视频、SeedVR2、剪辑台等）",
      };
    }
    if (
      ["first", "mid", "last"].includes(fromNode.role) &&
      !["image", "mie", "video", "swap", "upscale", "whitebox"].includes(toNode.k)
    ) {
      return {
        ok: false,
        reason: "白模帧是图片产物，只能接到接受图片的节点（如 Tela 图片、Tela 视频）",
      };
    }
  }
  if (!linked && toNode.k === "story" && storyStrictOf(board)) {
    return {
      ok: false,
      reason: "新画布的创作台只连分镜节点：素材请写进素材卡用 assetKey 引用，不要再把素材连到创作台",
    };
  }
  if (!linked && fromNode.k === "story" && toNode.k !== "shotset") {
    return {
      ok: false,
      reason: "创作台只能连到分镜节点：先在分镜节点里按镜头生成视频节点",
    };
  }
  if (toNode.k === "shotset" && fromNode.k !== "story") {
    return {
      ok: false,
      reason: "分镜节点只接收创作台的连线：素材请在镜头行的素材声明里引用",
    };
  }
  if (fromNode.k === "story" && toNode.k === "shotset") return { ok: true, reason: "" };
  if (!canConnect(board, fromNode, toNode)) {
    return { ok: false, reason: "节点不兼容或连接会形成回路" };
  }
  return { ok: true, reason: "" };
}

export function toggleConnection(board, fromId, toId) {
  const fromNode = findBoardEntry(board, fromId);
  const toNode = findBoardEntry(board, toId);
  if (!canConnect(board, fromNode, toNode)) return false;
  toNode.links = toNode.links.includes(fromNode.id)
    ? toNode.links.filter((id) => id !== fromNode.id)
    : [...toNode.links, fromNode.id];
  return true;
}

export function computeLayout(board, sizesById) {
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const memo = new Map();
  const depth = (n, stack = new Set()) => {
    if (!n) return 0;
    if (memo.has(n.id)) return memo.get(n.id);
    if (stack.has(n.id)) return 0;
    stack.add(n.id);
    const d = n.links?.length
      ? 1 + Math.max(...n.links.map((id) => depth(byId.get(id), stack)))
      : 0;
    stack.delete(n.id);
    memo.set(n.id, d);
    return d;
  };
  const widths = [];
  for (const n of board.nodes) {
    const col = depth(n);
    const size = sizesById.get(n.id) || { width: 320, height: 200 };
    widths[col] = Math.max(widths[col] || 0, size.width + 110);
  }
  const ys = {};
  for (const n of board.nodes) {
    const col = depth(n);
    const size = sizesById.get(n.id) || { width: 320, height: 200 };
    n.x = widths.slice(0, col).reduce((a, b) => a + b, 0);
    n.y = ys[col] || 0;
    ys[col] = n.y + size.height + 40;
  }
}

export function normalizeLegacyUrl(url) {
  if (typeof url !== "string") return url;
  if (url.startsWith("http://127.0.0.1:17889/lib/")) {
    return url.slice("http://127.0.0.1:17889".length);
  }
  if (url.startsWith("http://127.0.0.1:17889/seed/")) {
    return url.slice("http://127.0.0.1:17889".length);
  }
  if (url.startsWith("http://127.0.0.1:17892/movie/")) {
    return "/prod" + url.slice("http://127.0.0.1:17892".length);
  }
  return url;
}

export function repairLegacyBoard(board) {
  let changed = false;
  const byID = new Map(board.nodes.map((n) => [n.id, n]));
  for (const n of board.nodes) {
    if (n.url) {
      const normalized = normalizeLegacyUrl(n.url);
      if (normalized !== n.url) {
        n.url = normalized;
        changed = true;
      }
    }
    if (
      n.k === "text" &&
      n.shot &&
      !n.links.length &&
      byID.get(n.owner)?.k === "story"
    ) {
      const seen = new Set();
      const reachesShot = (id) => {
        if (id === n.id) return true;
        if (seen.has(id)) return false;
        seen.add(id);
        return Boolean(byID.get(id)?.links?.some(reachesShot));
      };
      if (!reachesShot(n.owner)) {
        n.links.push(n.owner);
        changed = true;
      }
    }
    if ("busy" in n) {
      delete n.busy;
      changed = true;
    }
    if (!n.job && !n.submissionId && "managed" in n) {
      delete n.managed;
      changed = true;
    }
    if (n.batch) {
      const pausedNote = "已暂停 · 页面重新加载，请检查当前任务后继续";
      if (n.note !== pausedNote) {
        n.note = pausedNote;
        changed = true;
      }
    }
  }
  return changed;
}

// ---------- Images, Prompt Helpers, Clips & Scene Validation ----------

function entriesById(board) {
  const byId = new Map();
  for (const n of board?.nodes || []) if (n) byId.set(n.id, n);
  for (const item of Array.isArray(board?.artifacts) ? board.artifacts : []) {
    if (item && !byId.has(item.id)) byId.set(item.id, item);
  }
  return byId;
}

export function imagesForNode(board, node, byId = null) {
  return (node.links || [])
    .map((id) => (byId ? byId.get(id) : findBoardEntry(board, id)))
    .filter(isPic);
}

// Build once per projection. Links and file types can change in place between draws.
export function pictureIndex(board) {
  const byId = entriesById(board);
  const inputs = new Map();
  const consumers = new Map();
  for (const node of board.nodes) {
    if (!["video", "image", "mie", "swap"].includes(node.k)) continue;
    const pictures = imagesForNode(board, node, byId);
    inputs.set(node, pictures);
    for (const image of pictures) {
      if (!consumers.has(image)) consumers.set(image, []);
      const targets = consumers.get(image);
      if (targets.at(-1) !== node) targets.push(node);
    }
  }
  return { inputs, consumers };
}

export function reorderPicture(board, nodeId, fromIndex, toIndex) {
  const target = board.nodes.find((n) => n.id === nodeId);
  if (!target) return false;
  const byId = entriesById(board);
  const pics = imagesForNode(board, target, byId);
  if (!pics[fromIndex] || !pics[toIndex] || fromIndex === toIndex) return false;
  pics.splice(toIndex, 0, pics.splice(fromIndex, 1)[0]);
  target.links = target.links.map((id) => (isPic(byId.get(id)) ? pics.shift().id : id));
  return true;
}

export function normalizePromptTags(text) {
  return String(text || "")
    .replace(/<?\bpicture\s*(\d+)\b>?/gi, "<Picture $1>")
    .replace(
      /图(\d+|[一二三四五六七八九])(?![\d一二三四五六七八九十])/g,
      (_, idx) => "<Picture " + (Number(idx) || " 一二三四五六七八九".indexOf(idx)) + ">",
    );
}

export function buildSixPartDraft(text, imgCount = 0) {
  const src = String(text || "");
  if (SIX_PART_KEYS.every((k) => src.includes(k + ":"))) return src;
  const indices = Array.from({ length: imgCount }, (_, j) => j + 1);
  const values = [
    indices.map((j) => `<Subject ${j}> — <Picture ${j}>`).join("\n") || "N/A",
    src,
    indices.map((j) => `<Picture ${j}>: fully_preserved`).join("\n") || "N/A",
    "[Shot 1] " + src,
    "N/A",
    "N/A",
  ];
  return SIX_PART_KEYS.map((k, i) => `${k}:\n${values[i]}`).join("\n\n");
}

export function clipList(n) {
  return (n.links || []).map((id) => ({ id, start: 0, ...n.trims?.[id] }));
}

export function validateClipEdits(list, edits) {
  if (!Array.isArray(edits) || !edits.length) return false;
  if (new Set(edits.map((e) => e.index)).size !== edits.length) return false;
  return !edits.some(
    (e) =>
      !Number.isInteger(e.index) ||
      !list[e.index - 1] ||
      !Number.isFinite(e.start) ||
      e.start < 0 ||
      (e.end !== null && (!Number.isFinite(e.end) || e.end <= e.start)),
  );
}

export function validateSceneBoxes(boxes) {
  return (
    Array.isArray(boxes) &&
    boxes.length >= 1 &&
    boxes.length <= 50 &&
    boxes.every(
      (b) =>
        Array.isArray(b) &&
        b.length === 6 &&
        b.every((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 100) &&
        b.slice(3).every((v) => v > 0),
    )
  );
}

// ---------- Unified Resolution & Pixel Derivation (Single Source of Truth) ----------

export function normalizeVideoMpKey(mp) {
  return Number(mp) === 2 ? "2.0" : String(mp ?? "");
}

function lookupVideoSize(videoSizeMap, mp, aspect) {
  if (!videoSizeMap || !aspect) return null;
  return videoSizeMap[normalizeVideoMpKey(mp)]?.[aspect] || null;
}

export function computeCustomVideoSize(aspect) {
  const [x, y] = String(aspect || "").split(":").map(Number);
  if (!x || !y) return null;
  const w = Math.round(Math.sqrt((960 * 544 * x) / y) / 32) * 32;
  const h = Math.round((960 * 544) / w / 32) * 32;
  return `${w}x${h}`;
}

export function computeSeedOutput(node, sourceNode, mediaDims = null, studio = {}, getNode = null) {
  const p = node.p || {};
  let w = mediaDims?.width || 0;
  let h = mediaDims?.height || 0;
  let prefix = "输入";

  if (!w || !h) {
    const a = sourceNode?.p || {};
    const size =
      (a.latent_upscaler && a.latent_upscaler !== "off" && a.latent_upscaler_size) ||
      (a.mp === "custom" ? a.size : lookupVideoSize(studio.video_size_map, a.mp, a.aspect));
    [w, h] = String(size || "").split("x").map(Number);
    prefix = "上游";
    if (!w || !h) {
      const upstreamAspect =
        a.aspect || (getNode && sourceNode?.links?.[0] ? getNode(sourceNode.links[0])?.p?.aspect : "") || "";
      [w, h] = upstreamAspect.split(":").map(Number);
      prefix = "画幅";
    }
    if (!w || !h) {
      w = 16;
      h = 9;
      prefix = "示例";
    }
  }

  const side = Math.floor(Number(p.resolution));
  const limit = Number(p.max_resolution);
  if (!(side > 0)) return "请设置有效的输出短边";

  const longSide = Math.floor((side * Math.max(w, h)) / Math.min(w, h));
  let [x, y] = w >= h ? [longSide, side] : [side, longSide];
  const capped = limit > 0 && longSide > limit;
  if (capped) {
    x = Math.round((x * limit) / longSide);
    y = Math.round((y * limit) / longSide);
  }
  x -= x % 2;
  y -= y % 2;
  const tier = Math.min(x, y);
  const badge = capped
    ? " · 已限制长边"
    : tier >= 2160
      ? " · 4K 级"
      : tier >= 1440
        ? " · 1440p 级"
        : tier >= 1080
          ? " · 1080p 级"
          : tier >= 720
            ? " · 720p 级"
            : "";

  return (
    (prefix === "示例" ? "以 16:9 为例" : `${prefix} ${w}${prefix === "画幅" ? ":" : " × "}${h}`) +
    ` → 预计 ${x} × ${y} 像素` +
    badge
  );
}

export function computeNativeSize(node, studio = {}) {
  const p = node.p || {};
  if (!p.latent_upscaler || p.latent_upscaler === "off") return "";
  const raw = p.mp === "custom" ? p.size : lookupVideoSize(studio.video_size_map, p.mp, p.aspect);
  if (!raw) return "请在细节中检查尺寸";
  const scale = Number(p.latent_upscaler_scale) > 0 ? Number(p.latent_upscaler_scale) : 2;
  const [w, h] =
    typeof p.latent_upscaler_size === "string" && p.latent_upscaler_size.includes("x")
      ? p.latent_upscaler_size.split("x").map(Number)
      : String(raw)
          .split("x")
          .map((x) => Math.round((Number(x) * scale) / 32) * 32);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return "请在细节中检查尺寸";
  }
  const steps =
    p.latent_upscaler_mode === "split"
      ? `${p.latent_upscaler_s1 || 0}+${p.latent_upscaler_s2 || 0}`
      : p.latent_upscaler_mode === "refine"
        ? "精修"
        : "放大";
  const secs = Number(p.seconds);
  const frames =
    Number.isFinite(secs) && secs > 0
      ? 5 + 17 * Math.max(1, Math.round((secs * 24 - 5) / 17))
      : null;
  return `原生 ${steps} → ${((w * h) / 1e6).toFixed(2)} MP（约 ${(Math.max(w, h) / 1000).toFixed(1)}K · ${w} × ${h}）${frames ? ` · ${frames} 帧` : ""}`;
}

/**
 * @param {any} node
 * @param {string} key
 * @param {any} value
 * @param {{ getNode?: (id?: string) => any, studio?: Record<string, any>, mediaDims?: any }} [options]
 */
export function formatPixels(node, key, value, { getNode = () => null, studio = {}, mediaDims = null } = {}) {
  if (node.k === "seedvr" && key === "resolution") {
    return computeSeedOutput(node, getNode(node.links?.[0]), mediaDims, studio, getNode);
  }
  if (key === "mp" && value === "custom") {
    const [w, h] = (node.p.size || "960x544").split("x").map(Number);
    return w && h
      ? `${((w * h) / 1e6).toFixed(2)} MP（自定 · 约 ${(Math.max(w, h) / 1000).toFixed(1)}K · ${w} × ${h}）`
      : "自定义";
  }
  if (!["mp", "megapixels", "target_mp"].includes(key) || !(parseFloat(value) > 0)) {
    return value;
  }
  const aspect = node.p.aspect || getNode(node.links?.[0])?.p?.aspect || "16:9";
  const [ax, ay] = aspect.split(":").map(Number);
  const mp = parseFloat(value);
  const exact =
    node.k === "image"
      ? studio.image_size_map?.[`${aspect}|${value}`]
      : node.k === "video"
        ? lookupVideoSize(studio.video_size_map, value, aspect)
        : null;
  let w = Math.round(Math.sqrt((mp * 1e6 * ax) / ay) / 32) * 32;
  let h = Math.round((mp * 1e6) / w / 32) * 32;
  if (typeof exact === "string" && exact.includes("x")) {
    [w, h] = exact.split("x").map(Number);
  }
  const longSide = Math.max(w, h);
  const shortSide = Math.min(w, h);
  return (
    `${mp} MP（约 ${Math.round(longSide / 100) / 10}K` +
    (Math.abs(shortSide - 1080) <= 10 ? " · 1080p" : "") +
    ` · ${exact ? "" : "≈"}${w} × ${h}）`
  );
}

// ---------- Theme / Paint Pure Helpers ----------

export function cleanPaint(obj) {
  const result = {};
  for (const k of PAINT_KEYS) {
    if (/^#[a-f0-9]{6}$/i.test(obj?.[k])) result[k] = obj[k];
  }
  for (const [k, choices] of Object.entries(MOTION_OPTIONS)) {
    if (Object.hasOwn(choices, obj?.[k])) result[k] = obj[k];
  }
  if (obj?.speed >= 0.5 && obj.speed <= 3) result.speed = +obj.speed;
  if (obj?.thickness >= 1 && obj.thickness <= 5) result.thickness = +obj.thickness;
  return result;
}

export function paintContrast(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16) / 255)
    .map((x) => (x < 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
}

export function contrastWarnings(colors) {
  const pairs = [
    ["ink", "node", "节点"],
    ["ink", "sheet", "面板"],
    ["ink", "input", "输入框"],
    ["actionText", "action", "主按钮"],
    ["nodeHead", "node", "标题"],
  ];
  return pairs
    .filter(([a, b]) => {
      const ratio = paintContrast(colors[a]) / paintContrast(colors[b]);
      return Math.max(ratio, 1 / ratio) < 4.5;
    })
    .map(([, , label]) => label);
}

// ---------- UndoStack & Observable BoardStore ----------

export class UndoStack {
  constructor(limit = 40) {
    this.limit = limit;
    this._items = [];
  }

  get length() {
    return this._items.length;
  }

  push(board) {
    this._items.push(JSON.stringify(board));
    if (this._items.length > this.limit) this._items.shift();
  }

  pop() {
    if (!this._items.length) return null;
    return JSON.parse(this._items.pop());
  }

  clear() {
    this._items = [];
  }
}

export class BoardStore {
  constructor(initialDb = null) {
    this.db = initialDb || {
      index: 0,
      boards: [createBoard("video"), createBoard("mie"), createBoard("image")],
    };
    if (!this.db.boards?.length) {
      this.db = { index: 0, boards: [createBoard("video")] };
    }
    this.db.index = Math.max(0, Math.min(this.db.index || 0, this.db.boards.length - 1));
    // Copies and imports can have identical titles and node IDs.
    // Only the live board object owns its in-memory history.
    this._history = new WeakMap();
    this._listeners = new Set();
  }

  get current() {
    return this.db.boards[this.db.index];
  }

  getNode(id, board = this.current) {
    const target = board && Array.isArray(board.nodes) ? board : this.current;
    return findBoardEntry(target, id);
  }

  hasRunningJobs() {
    return this.db.boards.some((b) => b.nodes.some((n) => n.busy || n.job || n.submissionId));
  }

  clearHistory(board = this.current) {
    this._history.delete(board);
  }

  canRecord(board = this.current) {
    if (!board.nodes.some(n => n.job || n.busy || n.submissionId || n.batch)) return true;
    // Never capture a live task ID that could reappear after it finishes.
    this.clearHistory(board);
    return false;
  }

  snapshot(board = this.current) {
    if (!this.canRecord(board)) return;
    let history = this._history.get(board);
    if (!history) {
      history = { undo: new UndoStack(), redo: new UndoStack() };
      this._history.set(board, history);
    }
    history.undo.push(board);
    history.redo.clear();
  }

  discardSnapshot() {
    this._history.get(this.current)?.undo.pop();
  }

  undo(workLocked = false) {
    return this._restore("undo", "redo", workLocked);
  }

  redo(workLocked = false) {
    return this._restore("redo", "undo", workLocked);
  }

  _restore(from, to, workLocked) {
    if (workLocked || !this.canRecord()) return false;
    const board = this.current;
    const history = this._history.get(board);
    const restored = history?.[from].pop();
    if (!restored) return false;
    history[to].push(board);
    this._history.delete(board);
    this.db.boards[this.db.index] = restored;
    this._history.set(restored, history);
    this.notify(from);
    return true;
  }

  // Boards are append-only. Keep navigation separate from undoable content.
  recentBoards() {
    const { index, boards, recent } = this.db;
    const order = [index, ...(Array.isArray(recent) ? recent : [])];
    return [...new Set(order.filter(i => Number.isInteger(i) && i >= 0 && i < boards.length))].slice(0, 5);
  }

  selectBoard(index) {
    const previous = this.recentBoards();
    this.db.index = index;
    this.db.recent = [index, ...previous.filter(i => i !== index)].slice(0, 5);
    this.notify("board-change");
  }

  onChange(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  notify(reason = "change") {
    // Direct edits such as typing and parameter controls branch history too.
    if (reason !== "undo" && reason !== "redo" && reason !== "board-change") {
      this._history.get(this.current)?.redo.clear();
    }
    for (const listener of this._listeners) {
      listener(reason, this.db);
    }
  }
}

// Prefer a visible gap near the click. A connected node stays downstream of its source.
export function insertionPoint(area, size, pointer, occupied, gap, source = undefined) {
  const { width, height } = size;
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  const visibleX = x => clamp(x, area.left, area.right - width);
  const visibleY = y => clamp(y, area.top, area.bottom - height);
  const x = source ? source.right + gap : visibleX(pointer.x - width / 2);
  const y = source ? source.top : visibleY(pointer.y - height / 2);
  const column = occupied.filter(r => x < r.right + gap && x + width + gap > r.left);
  // The nearest free vertical position is either the target or an edge of a blocked interval.
  const free = [y, ...column.flatMap(r => [r.top - height - gap, r.bottom + gap])]
    .filter(t => column.every(r => t >= r.bottom + gap || t <= r.top - height - gap));
  const score = t => Math.abs(t - y) + 2 * Math.abs(visibleY(t) - t);
  const top = free.reduce((a, b) => score(a) <= score(b) ? a : b);
  return { x, y: top, panX: visibleX(x) - x, panY: visibleY(top) - top };
}
