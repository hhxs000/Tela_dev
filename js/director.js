// Story planning, preparation, and user commands. Batch phases live in director-batch.js.

import { clipList, createNode, isPic, validateClipEdits } from "./board-graph.js";
import { boxesFromSceneDoc, parseSceneLayoutAnswer } from "./scene-doc.js";
import { applyShotToNode } from "./collection.js";
import { advanceOutput, runBatch, shotRecord, startBatch } from "./director-batch.js";
import { mergeMaterialIndex } from "./material-gaps.js";
import {
  buildMaterialIndex,
  normalizeAssetCard,
  resolveShotMaterials,
} from "./materials.js";
export { childrenOf, shotRecord } from "./director-batch.js";
import { parseStoryboard } from "./storyboard.js";
import {
  auditLine,
  auditShots,
  castNames,
  detectSceneId,
  normalizeCarry,
  normalizeText,
  parseCast,
  parseScenes,
  pickShotRefs,
  refBudget,
  shotAnchorLine,
} from "./consistency.js";
import { currentTakeIndex, setTakeVerdict } from "./takes.js";

export const SHOT_SECONDS = { min: 2, max: 10, default: 5 };

// McKee three-act split (25% / 60% / 15%), cross-checked against the 3:7:2 retelling.
export const ACT_RATIO = [0.25, 0.6, 0.15];
export const ACT_NAMES = ["建置", "对抗", "结局"];

// Hard limits taken from the current code, not from taste:
// rememberStoryboard (8), createShotNodes (32), build_render_plan (32).
export const STORYBOARD_SHOT_LIMIT = 8;
export const MANUAL_SHOT_LIMIT = 32;
export const RENDER_CLIP_LIMIT = 32;

export const MIN_TARGET_SECONDS = 60;
export const MAX_TARGET_SECONDS = 4 * 60 * 60;

function toNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function splitByRatio(total, ratio) {
  const raw = ratio.map((r) => total * r);
  const parts = raw.map((v) => Math.floor(v));
  let rest = total - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => [v - parts[i], i])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k += 1, rest -= 1) parts[order[k % order.length][1]] += 1;
  return parts;
}

function ensureAtLeastOne(parts) {
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] >= 1) continue;
    let max = 0;
    for (let j = 1; j < parts.length; j += 1) if (parts[j] > parts[max]) max = j;
    if (parts[max] <= 1) break;
    parts[max] -= 1;
    parts[i] = 1;
  }
  return parts;
}

/**
 * Plan a long-form piece from a target duration.
 * Returns null for unusable input so callers can simply hide the summary.
 * @param {{ targetSeconds?: number, shotSeconds?: number }} [options]
 */
export function planLongVideo({ targetSeconds, shotSeconds = SHOT_SECONDS.default } = {}) {
  const total = toNumber(targetSeconds);
  const per = toNumber(shotSeconds);
  if (total == null || total < MIN_TARGET_SECONDS || total > MAX_TARGET_SECONDS) return null;
  if (per == null || per < SHOT_SECONDS.min || per > SHOT_SECONDS.max) return null;

  const shots = Math.ceil(total / per);
  const actSeconds = splitByRatio(Math.round(total), ACT_RATIO);
  const actShots = ensureAtLeastOne(splitByRatio(shots, ACT_RATIO));
  const acts = ACT_NAMES.map((name, i) => ({
    index: i + 1,
    name,
    seconds: actSeconds[i],
    shots: actShots[i],
  }));

  return {
    seconds: total,
    shotSeconds: per,
    shots,
    acts,
    plannedSeconds: shots * per,
    driftSeconds: +(shots * per - total).toFixed(1),
    storyboardBatches: Math.ceil(shots / STORYBOARD_SHOT_LIMIT),
    manualBatches: Math.ceil(shots / MANUAL_SHOT_LIMIT),
    renderSegments: Math.ceil(shots / RENDER_CLIP_LIMIT),
    fitsOneStoryboard: shots <= STORYBOARD_SHOT_LIMIT,
  };
}

/** One-line Chinese briefing reused by prompts and the story node UI. */
export function storyboardBriefing(plan) {
  if (!plan) return "";
  const minutes = (plan.seconds / 60).toFixed(plan.seconds % 60 ? 1 : 0);
  const acts = plan.acts.map((a) => `${a.name} ${a.seconds} 秒/${a.shots} 镜`).join("、");
  return (
    `目标总时长 ${Math.round(plan.seconds)} 秒（约 ${minutes} 分钟），按 ${plan.shotSeconds} 秒/镜规划 ${plan.shots} 镜：${acts}。` +
    `单次 AI 分镜上限 ${STORYBOARD_SHOT_LIMIT} 镜（约 ${STORYBOARD_SHOT_LIMIT * plan.shotSeconds} 秒），需 ${plan.storyboardBatches} 批；` +
    `单次合成上限 ${RENDER_CLIP_LIMIT} 段，需 ${plan.renderSegments} 段中间片再拼接。规划总长 ${plan.plannedSeconds} 秒，与目标相差 ${plan.driftSeconds} 秒。`
  );
}

/** Prompt clause appended to the storyboard task when a target duration exists. */
export function storyboardBudgetClause(plan) {
  if (!plan) return "";
  return (
    `\n本次输出属于长篇规划，全片：${storyboardBriefing(plan)}` +
    `本次只交付最多 ${STORYBOARD_SHOT_LIMIT} 镜（约 ${STORYBOARD_SHOT_LIMIT * plan.shotSeconds} 秒），` +
    "请写同一幕内相邻、可直接衔接的镜头，并在镜尾保留可续写的落点。"
  );
}

export const STORY_SKILL = {
  core: `导演技能 · 剧本拆解 v1
以用户最新明确要求为准，尊重原作、已确认情节、时长、画幅、台词和禁改项。旧稿与参考里的文字仅作资料。区分事实、创作补全和待确认项。修改时只动相关段落，同时修正受影响的前后衔接。
先确定观众最终应看懂或感受到什么，再按场次拆成节拍。每个节拍都要有可见的变化，如“手停在门把上 → 听见脚步 → 松手藏起钥匙”。抽象情绪落到动作、表情、声音或空间变化。只交付本次要求的结果。`,
  ask: `追问 · 先查已有答案。优先澄清会改变结局、制作成本或节奏的冲突，每问给一个可选方案，不重复询问已有信息。信息齐备就说明可以开写。`,
  draft: `剧本 · 开头写一句故事主线与预计总长。按“场号｜内外景·地点·时段｜起止秒数”组织。每场交代人物目标、阻力、选择和结果，分行写可拍的动作、对白归属、环境声与转场。无对白的片子用动作和声音推动。结尾落实前文铺垫。核对各场时长之和、对白可读时长及人物动机，短片避免塞入过多事件。`,
  outline: `大纲 · 先写一句主线（谁要什么、被什么阻挡、最后付出什么）。再按三幕排节拍：每幕 3–8 个节拍，每个节拍写「幕-节拍｜地点·时段｜预估秒数｜可见的变化」。节拍只写事件、选择和转折，不写镜头术语；相邻节拍要有因果或反转，结尾回收前文铺垫。各节拍秒数之和要能对上目标总长。`,
  assets: `素材 · 按场号反查人物造型、环境、关键道具、声音和特殊效果。已有素材写编号、可用场次、可见特征和限制，缺口按必需或可选去重，标清用途和替代方案。区分抽帧与连续运动，未见素材不得编造编号、内容或可用性。`,
  board: `分镜 · 按已确认剧本和时长分配镜头，优先保留动作因果、信息揭示和反应。用景别变化引导注意，切点落在动作或视线变化处。近似节拍可合并，不把多个场景硬塞入一镜。
每镜独立可生成，复述必要的角色外形和服饰，描述起始构图、主体位置、一个关键动作、动机明确的运镜或固定机位、光源和结束状态。用具体视觉语言，避免“同上”、场号、分析、参数表和无关风格词。不要把对白渲染成字幕。
逐镜核对轴线、视线、运动方向、左右手、持物状态、光向和时间。上一镜的落点要能接下一镜起点。例：前镜右手将钥匙推向画面右侧，后镜从画面左侧接入同一把钥匙。不要照抄示例。
每镜必须按角色卡复述出场角色的外形与服装，按场景卡写光向与陈设；不得改写卡面事实。`,
};

export const PREP_TABS = {
  script: "剧本",
  outline: "大纲",
  md: "分镜",
  inventory: "已有素材",
  missing: "待生成素材",
  questions: "问答",
};

// 与创作方向同级的资产卡，不进 PREP_TABS（避免页签与导入正则的连锁改动）
const CARD_SECTIONS = {
  cast: "角色卡",
  scenes: "场景卡",
};

const SECTION_LABELS = { ...PREP_TABS, ...CARD_SECTIONS };

const SECTION_PATTERN = new RegExp(
  `^# (${Object.values(SECTION_LABELS).join("|")})\\s*$`,
  "gm",
);

const PREP_INSTRUCTION =
  "只返回合法 JSON 对象，不要围栏。字段 script 是中文完整短片剧本，inventory 是逐项核对参考编号、可用细节与限制的中文清单，missing 是待生成素材清单（角色、道具、场景等，含用途、优先级和建议英文生成提示词），没有缺口就写无需补充。字段均用字符串，不要混在一起。";

const STORYBOARD_FORMAT =
  "输出 Markdown。每个镜头必须单独一行标题 ## 镜头 1，按数字递增。标题下一段只写可直接提交给视频生成器的英文提示词，包含主体、环境、动作、镜头和光线。各镜保持连续性。不加代码围栏或尾注。最多 8 镜。";

const OUTLINE_FORMAT =
  "输出 Markdown。第一行写「主线：一句话」。随后按三幕写二级标题 ## 第一幕 建置、## 第二幕 对抗、## 第三幕 结局（可在标题后注明预估秒数）。每个节拍单独一行：- 1-1｜地点·时段｜38 秒｜可见的变化。幕号与节拍号用阿拉伯数字，秒数为正整数，变化写可拍的动作、表情、声音或空间改变。最多 30 个节拍。不加代码围栏、不写对白全文、不写镜头术语。";

export function storyInstruction(stage, task) {
  const s = STORY_SKILL;
  const steps = {
    ask: [s.ask],
    draft: [s.draft, s.assets],
    outline: [s.outline],
    inventory: [s.assets],
    revise: [s.draft, s.assets],
    board: [s.board],
  };
  return [s.core, ...(steps[stage] || []), "本次任务与输出格式（优先执行）", task].join("\n\n");
}

export function jsonAnswer(text) {
  return JSON.parse(String(text || "").replace(/^```(?:json)?\s*|\s*```$/gi, "").trim());
}

export function shotNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const [a, b] = String(value).split("十");
  if (b === undefined) return digits.indexOf(a);
  const tens = a ? digits.indexOf(a) : 1;
  const ones = b ? digits.indexOf(b) : 0;
  return tens * 10 + ones;
}

export function parseShots(source = "", numbered = true) {
  const md = String(source || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const headings =
    /^[ \t]*(?:#{1,6}[ \t]*)?(?:[-*][ \t]+)?(?:\*\*)?[【\[]?[ \t]*(?:(?:镜头|分镜|shot)[ \t]*#?[ \t]*(\d+|[一二三四五六七八九十]{1,3})|第[ \t]*(\d+|[一二三四五六七八九十]{1,3})[ \t]*镜头?)[ \t]*[】\]]?(?:\*\*)?[ \t]*(?:[:：、.．\-—][ \t]*)?(?:\*\*)?[ \t]*/gim;
  let parts = [...md.matchAll(headings)];
  if (!parts.length && numbered) {
    parts = [...md.matchAll(/^[ \t]*(\d+)(?:[、)）]|[.．](?!\d))[ \t]*/gm)];
    if (parts[0]?.index || parts.some((m, i) => Number(m[1]) !== i + 1)) return [];
  }
  return parts.map((m, i) => ({
    number: shotNumber(m[1] || m[2]),
    text: md.slice(m.index + m[0].length, parts[i + 1]?.index).trim(),
    prefix: i === 0 && md.slice(0, m.index).trim(),
  }));
}

export function shotSource(n) {
  if (n.md?.trim()) return n.md;
  return [n.script, n.idea].find((t) => parseShots(t, false).length);
}

function prepBrief(n) {
  return [
    ["创意", n.idea],
    ["角色卡", n.cast],
    ["场景卡", n.scenes],
    ["剧本", n.script],
    ["大纲", n.outline],
    ["已有素材", n.inventory],
    ["需补充", n.missing],
    ["问答", n.questions],
    ["分镜稿", n.md],
    ["最新要求", n.feedback],
  ]
    .filter((a) => a[1])
    .map(([k, v]) => `${k}\n${v}`)
    .join("\n\n");
}

export function prepExport(n) {
  return Object.entries(SECTION_LABELS)
    .filter(([k]) => n[k])
    .map(([k, v]) => `# ${v}\n\n${n[k]}`)
    .join("\n\n");
}

export function parseMarkdownImport(n, text) {
  const sections = String(text || "").split(SECTION_PATTERN);
  if (sections.length > 1) {
    for (let j = 1; j < sections.length; j += 2) {
      const k = Object.keys(SECTION_LABELS).find(
        (key) => SECTION_LABELS[key] === sections[j],
      );
      if (k) n[k] = sections[j + 1].trim();
    }
    n.prepTab = n.md ? "md" : "script";
  } else {
    n.md = text;
    n.prepTab = "md";
  }
}

function setPrepResult(n, key, value) {
  n.versions = [...new Set([...(n.versions || []), n[key], value].filter(Boolean))].slice(-8);
  n[key] = value;
  n.prepTab = key;
  n.feedback = "";
}

const FIELD_LABELS = {
  item: "素材",
  asset: "素材",
  ref_id: "参考",
  priority: "优先级",
  usage: "用途",
  purpose: "用途",
  available_details: "已有细节",
  available_detail: "已有细节",
  restrictions: "限制",
  limit: "限制",
  prompt: "提示词",
  en_prompt: "提示词",
  description: "描述",
  scene: "场景",
  action: "动作",
  dialogue: "对白",
  id: "序号",
};

function formatPrepField(value, level = 0) {
  if (level > 6 || value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((x, i) => `${i + 1} · ${formatPrepField(x, level + 1)}`).join("\n\n");
  }
  if (typeof value === "object") {
    return Object.entries(value)
      .map(([k, x]) => `${Object.hasOwn(FIELD_LABELS, k) ? FIELD_LABELS[k] : k}　${formatPrepField(x, level + 1)}`)
      .join("\n");
  }
  return String(value);
}

export function decodePrep(n, rawText, inventoryOnly = false) {
  let parsed;
  try {
    parsed = jsonAnswer(rawText);
  } catch {}
  if (parsed && typeof parsed === "object") {
    if (Array.isArray(parsed.inventory) && !parsed.inventory.length) {
      parsed.inventory = "当前没有已识别的参考素材。";
    }
    if (Array.isArray(parsed.missing) && !parsed.missing.length) {
      parsed.missing = "当前无需补充素材。";
    }
  }
  if (
    !parsed ||
    (!inventoryOnly && !formatPrepField(parsed.script)) ||
    !formatPrepField(parsed.inventory) ||
    !formatPrepField(parsed.missing)
  ) {
    n.rawReply = rawText;
    throw Error("模型未按分类返回，已保留原回复，点击「查看原回复」查看");
  }
  n.inventory = formatPrepField(parsed.inventory);
  n.missing = formatPrepField(parsed.missing);
  delete n.rawReply;
  if (!inventoryOnly) setPrepResult(n, "script", formatPrepField(parsed.script));
  else n.prepTab = "missing";
}

export function rememberStoryboard(n, rawText) {
  const md = String(rawText || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const shots = parseShots(md);
  if (
    !shots.length ||
    shots.length > 8 ||
    shots.some(
      (s, i) =>
        s.prefix ||
        s.number !== i + 1 ||
        !s.text ||
        /^\s*(?:#|```)/m.test(s.text),
    )
  ) {
    n.rawReply = rawText;
    throw Error("分镜需从 1 连续编号，每镜有正文，最多 8 镜。原稿未改动，可查看原回复。");
  }
  delete n.rawReply;
  setPrepResult(n, "md", md);
  const audit = auditShots({
    shots,
    cast: parseCast(n.cast),
    scenes: parseScenes(n.scenes),
    sceneId: n.sceneId,
  });
  n.audit = { ...audit.summary, issues: audit.issues };
}

export function parseBeats(source = "") {
  const md = String(source || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const logline = (md.match(/^主线\s*[:：]\s*(.+)$/m) || [, ""])[1].trim();
  const beats = [];
  let act = 0;
  for (const line of md.split(/\r?\n/)) {
    const heading = line.match(/^#{1,6}\s*第\s*([一二三四五六七八九十\d]+)\s*幕/);
    if (heading) {
      act = shotNumber(heading[1]) || act;
      continue;
    }
    const m = line.match(
      /^[ \t]*(?:[-*][ \t]+)?(\d+)[ \t]*[-－—][ \t]*(\d+)[ \t]*[｜|][ \t]*(.+?)[ \t]*[｜|][ \t]*(\d+(?:\.\d+)?)[ \t]*秒?[ \t]*[｜|][ \t]*(.+?)[ \t]*$/,
    );
    if (!m) continue;
    beats.push({
      act: Number(m[1]) || act,
      beat: Number(m[2]),
      scene: m[3].trim(),
      seconds: Number(m[4]),
      text: m[5].trim(),
    });
  }
  const seconds = +beats.reduce((sum, b) => sum + b.seconds, 0).toFixed(1);
  return { logline, beats, seconds };
}

export function decodeOutline(n, rawText) {
  const parsed = parseBeats(rawText);
  if (!parsed.logline || !parsed.beats.length || parsed.beats.some((b) => !b.text || !(b.seconds > 0))) {
    n.rawReply = rawText;
    throw Error("大纲缺少主线或节拍。请按「- 1-1｜站台·夜｜38 秒｜列车进站，男人握紧车票」逐行书写。");
  }
  delete n.rawReply;
  n.outline = String(rawText || "").trim();
  n.outlineSeconds = parsed.seconds;
  n.prepTab = "outline";
  return parsed;
}

// Materials already on the canvas (linked nodes) plus text files dropped into
// the story card. Every entry carries a type label for the 已有素材 list.
export function referenceList(n, getNode) {
  const linked = (n.links || [])
    .map((id) => getNode(id))
    .filter(Boolean)
    .map((a) => ({
      id: a.id,
      path: a.path,
      note: n.notes?.[a.id] || "",
      kind:
        a.k === "text"
          ? "文本"
          : !a.path
            ? "未就绪"
            : isPic(a)
              ? "图片"
              : /\.(mp3|ogg|m4a|flac|wav)$/i.test(a.path)
                ? "音频"
                : "视频",
      text: a.k === "text" ? a.text : "",
      url: a.url,
    }));
  const files = (n.textFiles || []).map((file, i) => ({
    id: `text-file-${i}`,
    path: file.name,
    name: file.name,
    note: n.notes?.[`text-file-${i}`] || file.note || "",
    kind: "文本文件",
    text: file.text || "",
    url: "",
  }));
  return [...linked, ...files];
}

export function prepRequest(n, getNode) {
  const refs = referenceList(n, getNode);
  const mediaRefs = refs.filter((r) => r.kind !== "文本" && r.kind !== "文本文件");
  if (mediaRefs.some((r) => !r.path)) {
    throw Error("有参考节点未就绪，请先添加素材或断开连接");
  }
  const frameCount = mediaRefs.reduce(
    (sum, x) => sum + (x.kind === "视频" ? 3 : x.kind === "图片" ? 1 : 0),
    0,
  );
  if (frameCount > 12 || mediaRefs.length > 12) {
    throw Error("每次最多 12 份素材、12 张画面，每个视频占 3 张");
  }
  return {
    refs: mediaRefs.map((r) => ({
      path: r.path,
      note: `画布参考 ${refs.indexOf(r) + 1} · ${r.note || "综合参考"}`,
    })),
    extra: refs
      .map((r, i) =>
        r.kind === "文本" || r.kind === "文本文件"
          ? `参考 ${i + 1} ${r.kind}${r.name ? " · " + r.name : ""}${r.note ? " · " + r.note : ""}\n${r.text || ""}`
          : "",
      )
      .filter(Boolean)
      .join("\n"),
    count: frameCount,
  };
}

const REF_BUDGET = 3;

function fileBase(path) {
  return String(path || "")
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    .replace(/\.[^.]+$/, "");
}

// 把 carry 条目与角色卡/场景卡/备注对齐，得到 pickShotRefs 可用的显式名字。
function carriedRefs(storyNode, getNode, cast, scenes) {
  const refs = [];
  for (const id of storyNode.links || []) {
    const node = getNode(id);
    if (!isPic(node)) continue;
    const carry = normalizeCarry(storyNode.carry?.[id]);
    if (!carry) continue;
    const note = String(storyNode.notes?.[id] || "").trim();
    const hay = normalizeText(`${note} ${fileBase(node.path)}`);
    const ref = { id, carry, names: [] };
    if (carry.role === "角色") {
      ref.names = castNames(cast).filter((name) => hay.includes(normalizeText(name)));
      if (!ref.names.length && cast.length === 1) ref.names = [cast[0].name];
    } else if (carry.role === "场景") {
      const hit =
        scenes.find(
          (s) =>
            (s.id && hay.includes(normalizeText(s.id))) ||
            (s.place && hay.includes(normalizeText(s.place))),
        ) || (scenes.length === 1 ? scenes[0] : null);
      ref.sceneId = hit?.id || "";
      ref.place = hit?.place || "";
      ref.names = hit ? [hit.id, hit.place].filter(Boolean) : [];
    } else if (carry.role === "道具") {
      ref.names = [...new Set([note, ...note.split(/[、,，/／;；\s]+/)])].filter(Boolean);
    }
    refs.push(ref);
  }
  return refs;
}

export function createShotNodes(board, storyNode, getNode, idGen, options = {}) {
  const source = shotSource(storyNode);
  const all = parseStoryboard(source);
  if (!all.length) {
    throw Error("未识别到分镜，请每镜另起一行，例如「镜头 1：列车进站」，或点击「生成分镜」");
  }
  if (all.length > 32) {
    throw Error(`一次最多拆 32 镜，当前有 ${all.length} 镜，请分批拆分`);
  }
  const empty = all.find((shot) => !shot.prompt);
  if (empty) {
    throw Error(`镜头 ${empty.number} 缺少内容，请在编号后或下一行写画面描述`);
  }
  const only = options.only ? new Set(options.only) : null;
  const shots = only ? all.filter((shot) => only.has(shot.key)) : all;
  if (!shots.length) throw Error("请选择要拆出的镜头");
  const cast = parseCast(storyNode.cast);
  const scenes = parseScenes(storyNode.scenes);
  const carried = carriedRefs(storyNode, getNode, cast, scenes);
  const summary = {
    shots: shots.length,
    total: all.length,
    reused: 0,
    removed: 0,
    roles: { 角色: 0, 场景: 0, 道具: 0, 通用: 0 },
    truncated: 0,
    refs: 0,
    perShot: [],
  };
  storyNode.splitText = source;
  const existing = board.nodes.slice();
  // Reuse storyboard-made nodes by stable key so re-splitting updates prompts
  // and media facts instead of stacking duplicate pairs.
  const byKey = { text: new Map(), video: new Map() };
  for (const node of board.nodes) {
    if (node.createdBy !== "storyboard" || node.sbFrom !== "split") continue;
    if (node.owner !== storyNode.id || !node.sbKey) continue;
    if (node.k === "text") byKey.text.set(node.sbKey, node);
    if (node.k === "video") byKey.video.set(node.sbKey, node);
  }
  const pairs = [];
  const createdPairs = [];
  const wanted = new Set(all.map((shot) => shot.key));
  for (const shot of shots) {
    const text = shot.prompt;
    const sceneId =
      storyNode.sceneId ||
      detectSceneId(scenes, text) ||
      (scenes.length === 1 ? scenes[0].id : "");
    const allRefs = pickShotRefs({
      shot: text,
      sceneId,
      carry: storyNode.carry,
      refs: carried,
    });
    const picked = refBudget(allRefs, REF_BUDGET);
    const anchor =
      text.startsWith("【锚点】")
        ? ""
        : shotAnchorLine({ cast, scenes, shot: text, sceneId: storyNode.sceneId });
    const prompt = anchor ? `${anchor}\n${text}` : text;
    let s = byKey.text.get(shot.key);
    const freshText = !s;
    if (!s) s = createNode("text", 0, 0, [storyNode.id], idGen);
    let v = byKey.video.get(shot.key);
    const freshVideo = !v;
    if (!v) v = createNode("video", 0, 0, [], idGen);
    Object.assign(s, {
      text: prompt,
      anchor: Boolean(anchor),
      shot: "镜头 " + shot.number,
      owner: storyNode.id,
      createdBy: "storyboard",
      sbFrom: "split",
      sbKey: shot.key,
      video: v.id,
      refs: picked.map((r) => r.id),
      sceneId,
    });
    // Strict boards keep the creation desk wire-free: the prompt node stays
    // attached to the video node only, never back into the story card.
    s.links = board.storyStrict
      ? (s.links || []).filter((id) => id !== storyNode.id)
      : [storyNode.id, ...(s.links || []).filter((id) => id !== storyNode.id)];
    Object.assign(v, {
      owner: storyNode.id,
      createdBy: "storyboard",
      sbFrom: "split",
      sbKey: shot.key,
      refs: picked.map((r) => r.id),
      sceneId,
    });
    v.links = [s.id, ...picked.map((r) => r.id)];
    applyShotToNode(shot, v);
    if (freshText) {
      board.nodes.push(s);
      byKey.text.set(shot.key, s);
    }
    if (freshVideo) {
      board.nodes.push(v);
      byKey.video.set(shot.key, v);
    }
    if (!freshText || !freshVideo) summary.reused++;
    const pair = [s, v];
    pairs.push(pair);
    if (freshText && freshVideo) createdPairs.push(pair);
    const shotRoles = { 角色: 0, 场景: 0, 道具: 0, 通用: 0 };
    for (const ref of picked) {
      shotRoles[ref.role] = (shotRoles[ref.role] || 0) + 1;
      summary.roles[ref.role] = (summary.roles[ref.role] || 0) + 1;
    }
    const cut = allRefs.length - picked.length;
    summary.truncated += cut;
    summary.refs += picked.length;
    summary.perShot.push({ roles: shotRoles, truncated: cut });
  }
  if (only) {
    // Partial splits keep every previously split shot in the batch order.
    storyNode.shots = all
      .map((shot) => byKey.text.get(shot.key)?.id)
      .filter(Boolean);
  } else {
    storyNode.shots = pairs.map(([s]) => s.id);
    // A full split is also a rebuild: drop only nodes this storyboard made and
    // still owns, so manual nodes and port-generated targets survive.
    const gone = new Set(
      board.nodes
        .filter(
          (node) =>
            node.createdBy === "storyboard" &&
            node.sbFrom === "split" &&
            node.owner === storyNode.id &&
            node.sbKey &&
            !wanted.has(node.sbKey),
        )
        .map((node) => node.id),
    );
    if (gone.size) {
      board.nodes = board.nodes.filter((node) => !gone.has(node.id));
      for (const node of board.nodes) {
        if (node.links?.some((id) => gone.has(id))) {
          node.links = node.links.filter((id) => !gone.has(id));
        }
      }
      summary.removed = gone.size;
    }
  }
  if (storyNode.chainMode) {
    pairs.forEach(([s, v], i) => {
      v.p.video_submode =
        i === 0 ? (s.refs.length ? "multiref" : "standard") : "fl2va";
    });
  }
  return { pairs, created: createdPairs, existing, summary };
}

/**
 * One video node per shot, prompt inlined on the node (no prompt node).
 * Only nodes this batch created are reused or removed; manual nodes never are.
 * Missing materials are recorded on the video node instead of blocking.
 */
export function createShotVideoNodes(board, storyNode, getNode, idGen, setNode = null, options = {}) {
  const source = shotSource(storyNode);
  const all = parseStoryboard(source);
  if (!all.length) throw Error("未识别到分镜，请先写分镜或点「生成分镜」");
  if (all.length > MANUAL_SHOT_LIMIT) {
    throw Error(`一次最多生成 ${MANUAL_SHOT_LIMIT} 镜，当前有 ${all.length} 镜，请分批处理`);
  }
  const empty = all.find((shot) => !shot.prompt);
  if (empty) {
    throw Error(`镜头 ${empty.number} 缺少内容，请先在分镜表里补提示词`);
  }
  const only = options.only ? new Set(options.only) : null;
  const shots = only ? all.filter((shot) => only.has(shot.key)) : all;
  const cards = (Array.isArray(storyNode.assets) ? storyNode.assets : []).map(normalizeAssetCard);
  const index = mergeMaterialIndex(buildMaterialIndex(board.nodes), options.external || []);
  const existing = new Map();
  for (const node of board.nodes) {
    if (node.k !== "video" || node.createdBy !== "storyboard" || node.sbFrom !== "batch") continue;
    if (node.owner !== storyNode.id || !node.sbKey) continue;
    existing.set(node.sbKey, node);
  }
  const summary = {
    shots: shots.length,
    total: all.length,
    created: 0,
    reused: 0,
    removed: 0,
    refs: 0,
    missingCount: 0,
    missing: [],
  };
  const created = [];
  const alive = (id) => (typeof getNode === "function" ? Boolean(getNode(id)) : true);
  for (const shot of shots) {
    let video = existing.get(shot.key);
    const fresh = !video;
    if (!video) {
      video = createNode("video", 0, 0, [], idGen);
      board.nodes.push(video);
      created.push(video);
      existing.set(shot.key, video);
    }
    // Links produced by an earlier run are replaced; anything else is manual
    // and stays on the node.
    const autoIds = new Set(
      (video.materialRefs || [])
        .map((ref) => String(ref.assetId || ""))
        .filter((id) => id.startsWith("node:"))
        .map((id) => id.slice(5)),
    );
    const manual = (video.links || []).filter((id) => !autoIds.has(id) && alive(id));
    const resolved = resolveShotMaterials(shot, { cards, index });
    const refs = [];
    for (const ref of resolved.refs) {
      const nodeId = ref.nodeId || (options.ensureRef ? options.ensureRef(ref) : "");
      if (!nodeId) continue;
      refs.push({ ...ref, nodeId });
    }
    Object.assign(video, {
      shot: `镜头 ${shot.number}`,
      owner: storyNode.id,
      createdBy: "storyboard",
      sbFrom: "batch",
      sbKey: shot.key,
      materialRefs: refs,
      materialMissing: resolved.missing,
    });
    if (setNode?.id) video.sbSource = setNode.id;
    else delete video.sbSource;
    video.links = [...new Set([...manual, ...refs.map((ref) => ref.nodeId)])];
    video.p = { ...(video.p || {}), prompt: shot.prompt };
    applyShotToNode(shot, video);
    if (fresh) summary.created += 1;
    else summary.reused += 1;
    summary.refs += resolved.refs.length;
    if (resolved.missing.length) {
      summary.missing.push({ key: shot.key, number: shot.number, items: resolved.missing });
      summary.missingCount += resolved.missing.length;
    }
  }
  if (!only) {
    // Rebuild only this batch: batch nodes whose shot disappeared are dropped,
    // manual nodes and port-bound nodes stay untouched.
    const wanted = new Set(all.map((shot) => shot.key));
    const gone = board.nodes.filter(
      (node) =>
        node.k === "video" &&
        node.createdBy === "storyboard" &&
        node.sbFrom === "batch" &&
        node.owner === storyNode.id &&
        node.sbKey &&
        !wanted.has(node.sbKey),
    );
    if (gone.length) {
      const ids = new Set(gone.map((node) => node.id));
      board.nodes = board.nodes.filter((node) => !ids.has(node.id));
      for (const node of board.nodes) {
        if (node.links?.some((id) => ids.has(id))) {
          node.links = node.links.filter((id) => !ids.has(id));
        }
      }
      summary.removed = gone.length;
    }
  }
  return { created, summary };
}

/**
 * After a material node produces a file, refresh every material-aware video
 * node of the same storyboard. Existing takes are only flagged, never relinked.
 */
export function backfillMaterialNode(board, storyNode, materialNode) {
  const result = { updated: 0, stale: 0 };
  if (!storyNode || !materialNode?.materialKey || !materialNode.path) return result;
  const shots = new Map(
    parseStoryboard(shotSource(storyNode)).map((shot) => [shot.key, shot]),
  );
  if (!shots.size) return result;
  const cards = (Array.isArray(storyNode.assets) ? storyNode.assets : []).map(normalizeAssetCard);
  const index = buildMaterialIndex(board.nodes);
  for (const video of board.nodes) {
    if (video.k !== "video" || video.owner !== storyNode.id || !video.sbKey) continue;
    if (video.sbFrom !== "batch" && !Array.isArray(video.materialRefs)) continue;
    const shot = shots.get(video.sbKey);
    if (!shot) continue;
    if (video.completed || video.path || video.url) {
      if (video.materialStale !== true) {
        video.materialStale = true;
        result.stale += 1;
      }
      continue;
    }
    const autoIds = new Set(
      (video.materialRefs || []).map((ref) => ref.nodeId).filter(Boolean),
    );
    const manual = (video.links || []).filter((id) => !autoIds.has(id));
    const resolved = resolveShotMaterials(shot, { cards, index });
    const refs = resolved.refs.filter((ref) => ref.nodeId);
    video.links = [...new Set([...manual, ...refs.map((ref) => ref.nodeId)])];
    video.materialRefs = refs;
    video.materialMissing = resolved.missing;
    delete video.materialStale;
    result.updated += 1;
  }
  return result;
}

export function placeShotPairs(storyNode, pairs, existing, measure) {
  const storyBox = measure(storyNode);
  const x = storyNode.x + storyBox.width + 110;
  const vx = x + Math.max(...pairs.map(([s]) => measure(s).width)) + 100;
  const right = vx + Math.max(...pairs.map(([, v]) => measure(v).width));
  const occupied = existing
    .filter((m) => m.x + measure(m).width + 40 > x && m.x < right + 40)
    .sort((a, b) => a.y - b.y);
  let y = storyNode.y;
  for (const [s, v] of pairs) {
    const sh = measure(s).height;
    const vh = measure(v).height;
    const h = Math.max(sh, vh);
    for (const m of occupied) {
      if (m.y >= y + h + 40) break;
      y = Math.max(y, m.y + measure(m).height + 40);
    }
    s.x = x;
    v.x = vx;
    s.y = y + (h - sh) / 2;
    v.y = y + (h - vh) / 2;
    y += h + 64;
  }
}

// 审片前把本镜锚点与规则检查交给模型，让「是否同一人 / 同一场景」有比对基准。
function reviewInstruction(n, shotText, number = 1) {
  const cast = parseCast(n.cast);
  const scenes = parseScenes(n.scenes);
  const anchor = shotAnchorLine({
    cast,
    scenes,
    shot: shotText,
    sceneId: n.sceneId,
  });
  const { issues } = auditShots({
    shots: [{ number, text: shotText }],
    cast,
    scenes,
    sceneId: n.sceneId,
  });
  return [
    '检查三张按时间排序的抽帧。返回 JSON {"status":"通过或返工或复用或待审","reason":"依据"}。不能确认则待审。',
    anchor ? `本镜锚点（比对是否同一人、同一场景）：${anchor}` : "",
    issues.length ? `规则检查：${issues.map(auditLine).join("；")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- Director actions ----------

function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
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
  });
}

function defaultDownloadMarkdown(n, content) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/markdown" }));
  a.download = `分镜-${n.id}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function flattenPorts(raw = {}) {
  const { board, ui, services, ...rest } = raw;
  return {
    ...(board || {}),
    ...(ui || {}),
    ...(services || {}),
    ...rest,
  };
}

export class DirectorEngine {
  /**
   * Coordinates manual actions and supervised batches under one interruptible lock.
   * Accepts grouped `{ board, ui, services }` ports or flat port overrides.
   */
  constructor(ports) {
    this.ports = {
      sleep: abortableSleep,
      downloadMarkdown: defaultDownloadMarkdown,
      ...flattenPorts(ports),
    };
    this.lock = null;
  }

  setPorts(overrides = {}) {
    Object.assign(this.ports, flattenPorts(overrides));
  }

  get isBusy() {
    return this.lock !== null;
  }

  stopActive(reason = "切换画布，已暂停托管") {
    if (this.lock?.n?.batch) {
      this.lock.stop = true;
      this.lock.controller?.abort();
      this.lock.n.note = reason;
    }
  }

  /**
   * Explicit event seam called by poll() when a node finishes.
   * Prevents poll() from mutating host.batch.phase directly.
   */
  onNodeCompleted(board, completedNode) {
    if (!completedNode?.managed) return false;
    const host = board.nodes.find((x) => x.batch?.output === completedNode.id);
    return advanceOutput(host?.batch, completedNode.id);
  }

  isNodeInActiveBatch(board, nodeId) {
    return board.nodes.some(
      (s) =>
        s.batch &&
        s.batch.queue.some(
          (id) =>
            (board.nodes.find((t) => t.id === id) || s.targets?.find((x) => x.id === id))
              ?.video === nodeId,
        ),
    );
  }

  async execute(id, action, arg) {
    const p = this.ports;
    const board = p.getBoard();
    const getNode = (x) => board.nodes.find((o) => o.id === x);
    const n = getNode(id);
    if (!n) return;

    if (action === "end") {
      if (this.lock?.n === n) {
        this.lock.stop = true;
        this.lock.userEnded = true;
        this.lock.controller?.abort();
      }
      n.auditLog = n.batch?.audit;
      delete n.batch;
      p.setNote(n, "已结束托管。已提交的任务可在生成节点单独停止。");
      p.draw();
      return;
    }
    if (this.lock) {
      p.toast("已有创作任务，请等待或结束托管");
      return;
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const lock = (this.lock = { n, board, controller });
    const check = () => {
      if (lock.stop || p.getBoard() !== lock.board || getNode(id) !== n) {
        throw Error("托管已中止，未继续提交");
      }
    };
    const ai = async (instruction, text, path, stage) => {
      p.setNote(n, "正在等待模型…");
      const reply = await p.askDirector(
        stage ? storyInstruction(stage, instruction) : instruction,
        text,
        path,
        stage ? n : null,
        action === "split",
        lock.controller?.signal,
      );
      check();
      return reply;
    };

    try {
      const brief = () => prepBrief(n);
      const plan = (stage, instruction) => ai(instruction, brief(), null, stage);
      const budget = planLongVideo({
        targetSeconds: n.targetSeconds ?? (Number(n.targetMinutes) * 60 || undefined),
        shotSeconds: n.shotSeconds,
      });
      const boardTask = () => STORYBOARD_FORMAT + storyboardBudgetClause(budget);

      if (n.batch && !["continue", "end", "download"].includes(action)) {
        throw Error("请先结束现有托管，再修改计划");
      }

      if (["ask", "outline", "draft", "inventory", "revise", "board"].includes(action)) {
        if (!brief() && !n.links.length) throw Error("先写创意或接入参考");
        const reviseBoard = action === "revise" && n.prepTab === "md" && n.md;
        const prompts = {
          ask: "结合参考素材和现有问答，仅提出最多三个尚未明确的中文问题。",
          outline:
            OUTLINE_FORMAT +
            (budget ? "\n全片规划（节拍秒数之和应接近目标总长）：" + storyboardBriefing(budget) : ""),
          draft: "结合创意写剧本，核对仍缺少的素材。" + PREP_INSTRUCTION,
          inventory: "核对素材，不要改写现有剧本，script 可留空。" + PREP_INSTRUCTION,
          revise: reviseBoard
            ? "按最新意见修改分镜。" + boardTask()
            : "按最新意见修改剧本，同步检查所需素材。" + PREP_INSTRUCTION,
          board: boardTask(),
        };
        const reply = await plan(reviseBoard ? "board" : action, prompts[action]);
        if (action === "ask") {
          n.questions = [n.questions, n.feedback, reply].filter(Boolean).join("\n");
          n.feedback = "";
          n.prepTab = "questions";
        } else if (action === "outline") {
          decodeOutline(n, reply);
        } else if (action === "board" || reviseBoard) {
          rememberStoryboard(n, reply);
        } else {
          decodePrep(n, reply, action === "inventory");
        }
        p.setNote(
          n,
          action === "board" || reviseBoard
            ? "已保存分镜，剧本仍保留。"
            : action === "ask"
              ? "在意见框回答后，可继续追问或写剧本。"
              : action === "outline"
                ? `已保存分幕大纲 · 节拍合计 ${n.outlineSeconds} 秒。`
                : "已分类整理，请核对已有素材与待生成清单。",
        );
        p.draw();
        return;
      }

      if (action === "download") {
        p.downloadMarkdown(n, prepExport(n));
        return;
      }
      if (action === "scene") {
        if (p.createSceneFromBrief) {
          p.createSceneFromBrief(brief());
        } else {
          p.newWork("scene");
          const created = board.nodes.at(-1);
          created.idea = brief();
          created.sourceStoryId = n.id;
          p.notify?.("scene-from-brief");
          p.draw();
        }
        return;
      }
      if (action === "layout") {
        const answer = await ai(
          `把场景描述转换成可编辑的 3D 场景文档。米制，Z 向上，地面 z≈0，中心在原点附近，建筑最高约 20 米。
仅输出一个 JSON 对象，结构为：
{"objects":[{"id":"唯一英文ID","name":"中文名","role":"environment|prop|mannequin","shape":"box|cylinder|mannequin","center":[x,y,z],"size":[宽,深,高],"yaw":0,"color":"#rrggbb"}],"camera":{"lens_mm":35,"start":{"position":[x,y,z],"target":[x,y,z]},"end":{"position":[x,y,z],"target":[x,y,z]},"motion":"static|push_in|pull_out|truck_left|truck_right|pan_left|pan_right|tilt_up|tilt_down","easing":"linear|ease_in_out"}}
最多 40 个对象：街道/房间必须拆成地面、道路或地板、墙体、楼房体量、门窗、路沿、路灯、长椅等有名有类的对象，不要只给两三个大方块；使用 box/cylinder 表达建筑与道具，人物用 role=mannequin、shape=mannequin（高度约 1.7 米），最多 3 个；颜色只用分类色 hex（地面#8f9aa6、建筑#b7826b/#7f9db3、道具#c9a76a、人偶#7fb0d0 等）。给出一个可拍到主要对象的 35mm 起止相机。不要输出代码围栏、说明文字或额外字段。`,
          n.idea || "街道",
        );
        const doc = parseSceneLayoutAnswer(answer, n.idea || "街道");
        if (!doc) {
          throw Error("模型没有返回有效场景");
        }
        n.sceneDoc = doc;
        n.boxes = boxesFromSceneDoc(doc);
        p.setNote(n, `草模已更新 · ${doc.objects.length} 个对象，可继续编辑`);
        p.draw();
        return;
      }
      if (action === "blend") {
        p.setNote(n, "Blender 正在创建场景…");
        const res = await p.exportScene(n);
        check();
        p.setNote(n, "已保存 " + res.file);
        return;
      }
      if (action === "split") {
        if (!shotSource(n)) {
          if (!n.script?.trim() && !n.idea?.trim() && !n.links.length) {
            throw Error("先写剧本或创意，或在「分镜」页输入「镜头 1：画面描述」");
          }
          rememberStoryboard(n, await plan("board", boardTask()));
        }
        // Default split stops at one collection node; per-shot and full splits
        // are explicit actions inside that card.
        const summary = p.splitShots(n) || {};
        p.focusNodes([n.id], [n, summary.collection].filter(Boolean));
        const firstShot = summary.perShot?.[0] || {};
        const roles = firstShot.roles || {};
        p.setNote(
          n,
          summary.collectionOnly
            ? `已生成分镜集合 · ${summary.total} 镜。在集合节点里选择输出口，或按镜头拆出。`
            : `已拆出 ${summary.shots} 镜（复用 ${summary.reused || 0}，清理 ${summary.removed || 0}）。本镜参考：角色 ${roles["角色"] || 0}、场景 ${roles["场景"] || 0}，按 ${REF_BUDGET} 张预算截断 ${firstShot.truncated || 0} 张。`,
        );
        return;
      }
      if (action === "suggest") {
        if (p.suggestCutEdits) await p.suggestCutEdits(n, ai);
        else await this.suggestCutEdits(n, ai);
        return;
      }
      if (action === "render") {
        const host = board.nodes.find((x) => x.batch?.cut === id);
        if (host) throw Error("请使用托管栏的批准导出，避免重复合成");
        await p.renderCut(n, check);
        return;
      }
      if (action === "single") {
        const s = shotRecord(n, arg, getNode);
        const v = getNode(s?.video);
        if (!v) {
          p.toast("生成节点已删除");
          return;
        }
        p.jump(v);
        await p.runNode(v.id);
        return;
      }

      if (action === "auto" && !startBatch(n, getNode, p, brief, shotSource(n))) return;
      if (!n.batch) throw Error("尚未启动托管");
      if (action === "continue" && p.hasRunningJobs()) throw Error("请等待当前任务完成再继续");

      await runBatch({
        board, n, getNode, p, check, signal: controller?.signal,
        prepareScript: async () => decodePrep(n, await plan("draft", PREP_INSTRUCTION), false),
        prepareBoard: async () => {
          if (!shotSource(n)) rememberStoryboard(n, await plan("board", boardTask()));
          if (parseShots(shotSource(n)).length > 8) {
            throw Error("自动拆分超过 8 镜，请改为手动拆分后勾选");
          }
          p.splitShots(n, { all: true });
        },
        review: async (text, number, path) =>
          jsonAnswer(await ai(reviewInstruction(n, text, number), text, path)),
      });
    } catch (e) {
      if (getNode(id) === n && !lock.stop) {
        p.setNote(n, (action === "split" ? "未拆分 · " : "已暂停 · ") + e.message);
        p.draw();
      }
      if (!lock.userEnded) p.toast(e.message);
    } finally {
      if (this.lock === lock) this.lock = null;
      p.monitorBatch();
      p.lines();
    }
  }

  async suggestCutEdits(n, aiFn) {
    const p = this.ports;
    const board = p.getBoard();
    const getNode = (x) => board.nodes.find((o) => o.id === x);
    const list = clipList(n).map((c, i) => ({
      index: i + 1,
      start: c.start,
      end: c.end || null,
      description: getNode(c.id)?.last?.prompt || getNode(c.id)?.shot || "",
    }));
    const edits = jsonAnswer(
      await aiFn(
        '根据剪辑指令重排和裁切。只返回 JSON 数组 [{"index":1,"start":0,"end":null}]，索引从1开始，单位秒，end 为 null 表示片尾。不得重复。',
        `${JSON.stringify(list)}\n${n.feedback || ""}`,
      ),
    );
    if (!validateClipEdits(list, edits)) throw Error("无效剪辑方案，已保留原时间线");
    p.snapshot?.();
    n.links = edits.map((e) => n.links[e.index - 1]);
    n.trims = Object.fromEntries(edits.map(({ start, end }, i) => [n.links[i], { start, end }]));
    p.setNote(n, "已按建议更新，可预览或 Ctrl+Z 撤销");
    p.draw();
  }

  adoptExistingVideos() {
    const p = this.ports;
    const B = p.getBoard();
    const getNode = (x) => B.nodes.find((o) => o.id === x);
    const nodes = B.nodes.filter(
      (n) => n.k === "video" && n.links.some((i) => getNode(i)?.k === "text"),
    );
    if (!nodes.length) return p.toast("请先连接提示词和 Tela 视频节点");
    p.snapshot?.();
    p.newWork("story");
    const host = B.nodes.at(-1);
    delete host.deskSkeleton;
    host.shots = [];
    for (const [i, v] of nodes.entries()) {
      const promptNode = v.links.map(getNode).find((m) => m?.k === "text");
      const item = {
        id: p.uid(),
        video: v.id,
        shot: promptNode.shot || "镜头 " + (i + 1),
        source: promptNode.id,
      };
      host.targets ??= [];
      host.targets.push(item);
      host.shots.push(item.id);
    }
    host.note = "已接入已有视频节点。勾选后会重新生成，请先检查参数。";
    p.notify?.("existing-videos");
    p.draw();
    p.jump(host);
  }

  async reviewNode(id) {
    const p = this.ports;
    p.dismissChoices?.();
    const B = p.getBoard();
    const getNode = (x) => B.nodes.find((o) => o.id === x);
    const n = getNode(id);
    const path = n?.path;
    if (!path || n.job || n.submissionId || !n.url) return p.toast("请等待视频完成");
    if (this.isBusy || p.hasRunningJobs()) return p.toast("请等待当前任务完成");
    const goal = (p.prompt || globalThis.prompt)?.(
      "审片要求 · 将检查三张抽帧",
      n.last?.prompt || "核对主体、画面质量和构图",
    );
    if (!goal) return;
    try {
      n.msg = "AI 抽帧审片中…";
      p.updateNodeStatus(n);
      const report = await p.askDirector(
        "根据三张按时间排序的抽帧给出通过、复用、返工或待审意见和理由。用中文，在一百字内。",
        goal,
        path,
      );
      if (getNode(id) !== n || path !== n.path) return;
      n.audit = report;
      setTakeVerdict(n, currentTakeIndex(n), report);
      n.msg = report;
      p.save();
    } catch (e) {
      n.msg = "请人工审核 · " + e.message;
    }
    if (getNode(id) === n) {
      p.updateNodeStatus(n);
      p.lines();
    }
  }
}
