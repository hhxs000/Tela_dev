// Scene AI orchestration: prompt contracts, context text, response parsing and
// a bounded (one repair) validate/compile loop. The actual model call is
// injected by app.js so this module is pure and testable without a browser.

import { SCENE_COMPONENTS } from "./scene-components.js";
import { SCENE_LIMITS, SCENE_PALETTE, SCENE_RELATIONS } from "./scene-standards.js";
import {
  applySceneEdit,
  compileScenePlan,
  planIssueText,
  sceneChangeSummary,
  sceneEditFromAnswer,
  scenePlanFromAnswer,
} from "./scene-plan.js";

function clip(value, limit = 3000) {
  const text = String(value ?? "").trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function sceneContextText(input = {}) {
  const { scene, story, target, prompt } = input;
  const parts = [];
  if (clip(scene?.idea)) parts.push(`场景卡描述：${clip(scene.idea)}`);
  if (clip(story?.idea)) parts.push(`创作方向：${clip(story.idea)}`);
  if (clip(story?.cast)) parts.push(`角色/场景卡：${clip(story.cast)}`);
  if (clip(story?.scenes)) parts.push(`场景卡：${clip(story.scenes)}`);
  if (clip(story?.md)) parts.push(`当前分镜：${clip(story.md)}`);
  if (clip(story?.script)) parts.push(`当前剧本：${clip(story.script)}`);
  if (clip(prompt)) parts.push(`目标视频提示词：${clip(prompt)}`);
  if (clip(target?.p?.seconds) || clip(target?.p?.aspect)) {
    // Format is a hard constraint for the solver; it is also useful in prose.
    // It only counts as context when a prompt or other description exists.
    if (parts.length) parts.push(`目标镜头规格：${clip(target.p.aspect) || "16:9"}，${clip(target.p.seconds ?? 5)} 秒`);
  }
  return parts.join("\n");
}

export function scenePlanInstruction() {
  const componentLines = SCENE_COMPONENTS.map(
    (item) => `- ${item.id}（${item.name}，${item.role}）：默认尺寸 ${item.defaultSize.join("×")}，参数 ${JSON.stringify(Object.fromEntries(Object.entries(item.params).map(([k, s]) => [k, s.default])))}`,
  ).join("\n");
  return [
    "你是 TelaCanvas 的 3D 场景布景师。根据用户的场景描述、上下文和参考图，输出一个可编译的 ScenePlan JSON。",
    "只输出 JSON，不要 Markdown 代码围栏、解释或额外文字。",
    "结构必须严格如下（version 必须为 1）：",
    '{"version":1,"summary":"1–100字","archetype":"room|street|alley|platform|generic","zones":[{"id":"ground","kind":"ground"}],"focus":["对象id"],"objects":[{"id":"英文ID","name":"中文名","role":"environment|prop|mannequin","kind":"box|cylinder|mannequin|component","component":{"type":"构件id","params":{}},"size":[w,d,h],"color":"#rrggbb","placement":[{"type":"ground"}]}],"camera":{"shot":"wide|medium|close|over_shoulder|custom","move":"static|push_in|pull_out|truck_left|truck_right|pan_left|pan_right|tilt_up|tilt_down","subject":"对象id或zone id","side":"front|front_left|front_right|left|right|back_left|back_right|back","lens_mm":35}}',
    "硬规则：",
    "- 对象数量 1–40，focus 1–3 个对象 ID；zones 1–8 个。",
    "- 不要输出地面/地板对象；系统会自动补地面。对象都输出 placement 关系，绝不输出 center、坐标或相机位置。",
    "- 每个对象必须有且只有一条主定位关系：ground、on、against、left_of、right_of、in_front_of、behind、near、between、row；可再加 facing、aligned_x、aligned_y、same_depth。",
    `- 关系类型只允许：${SCENE_RELATIONS.join("、")}。关系目标是对象 ID 或 zone ID；目标必须存在，不能指向自己，不能成环。`,
    "- 尺寸用米：人约1.7m，门2.1m高，层高约3m；尺寸可选，构件按下列默认尺寸。",
    "- 颜色只能取内建调色板：" + Object.entries(SCENE_PALETTE).map(([k, v]) => `${k}=${v}`).join("，"),
    "- kind=component 时 component.type 只能是下列构件；params 只能使用该构件的参数名并遵守取值：",
    componentLines,
    "- kind=mannequin 与 role=mannequin 必须同时出现；box/cylinder/component 不可用 mannequin 角色。",
    "- 构图可靠第一：确保 focus 对象在相机起始和结束画面内，起止机位不要穿入物体；优先 common sense，别让道具悬空或互相重叠。",
    "- 你可以用 ground 的 slot（center/left/right/front/back/front_left/front_right/back_left/back_right）或 zone 来给区域；但空间关系优先用相对关系。",
    "- 若参考图存在，按图的主要物体与前后左右关系、机位/构图意图搭出骨架；手绘图允许简化，照片不追写实细节。",
    "- 如果用户要求在现有可表达的构件/关系范围外，选择最接近的内建构件并在 summary 说明假设；不要输出未知字段。",
  ].join("\n");
}

export function sceneEditInstruction() {
  return [
    "你是 TelaCanvas 的 3D 场景布景师。用户正在查看当前场景并向你提出修改要求。",
    "只输出一个 SceneEdit JSON，不要 Markdown 代码围栏、解释或额外文字：",
    '{"version":1,"summary":"1–100字","ops":[{"op":"add","object":{...与ScenePlan相同结构的PlannedObject...}},{"op":"remove","id":"对象id"},{"op":"update","id":"对象id","changes":{"name":"新名","size":[w,d,h],"color":"#rrggbb"}},{"op":"set_camera","camera":{"shot":"wide|medium|close|over_shoulder|custom","move":"static|push_in|pull_out|truck_left|truck_right|pan_left|pan_right|tilt_up|tilt_down","subject":"对象id","side":"front|front_left|front_right|left|right|back_left|back_right|back","lens_mm":35}},{"op":"set_motion","id":"人物id","motion":{"start":{"center":[x,y,z],"yaw":0},"end":{"center":[x,y,z],"yaw":0},"easing":"ease_in_out"}}]}',
    "硬规则：",
    "- 只能通过 ops 修改场景。未提到的对象和字段必须保留原样；禁止重新编号或重排未列出的对象。",
    "- update 只能改 name、size、color、component、params、characterRef；不能改 center、角色或 kind。要移动对象请新增/删除或描述期望关系让用户重新搭一版。",
    "- add 的对象仍用 ScenePlan 的 PlannedObject 结构（有 placement 关系，没有 center 坐标）；目标可以是现有对象 ID。",
    "- set_camera 只给镜头意图（shot/move/subject/side/lens_mm），不要给坐标。",
    "- set_motion 只在用户明确要求人物整体从一处走到另一处时使用；只改人物整体位置/朝向，不做骨骼、手势或脚步动作。motion 设为 null 可清除走位。",
    "- 新对象使用内建构件（见系统规范）或 box/cylinder/mannequin；未知构件、非法尺寸、未知关系一律禁止。",
    "- 用户明确说“重新搭一版/整场重来”时，系统会调用整场生成而不是 SceneEdit。",
    "- 只做用户要求的局部改变；若请求超出构件/关系能力，选择最接近的可用修改并在 summary 说明假设。",
  ].join("\n");
}

function repairText(lastRaw, issues) {
  return [
    "【上一次输出】",
    clip(lastRaw, 12000),
    "【校验发现的问题，请逐条修复】",
    ...(issues || []).map((item) => `- ${item.message}`),
    "请只输出修正后的完整 JSON（不是 diff，不要解释）。",
  ].join("\n");
}

function modelIssue(error) {
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error || "模型调用失败");
  return { code: "model", message: `AI 调用失败：${message}` };
}

function compileOnce(mode, raw, baseDoc, shot) {
  if (mode === "generate") {
    const parsed = scenePlanFromAnswer(raw);
    if (!parsed.ok) return { ok: false, issues: parsed.issues };
    const compiled = compileScenePlan(parsed.plan, { shot });
    if (!compiled.ok) return { ok: false, issues: compiled.issues };
    return {
      ok: true,
      doc: compiled.doc,
      warnings: compiled.warnings,
      intent: parsed.plan.summary,
    };
  }
  const parsed = sceneEditFromAnswer(raw);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  const applied = applySceneEdit(baseDoc, parsed.edit, { shot });
  if (!applied.ok) return { ok: false, issues: applied.issues };
  return {
    ok: true,
    doc: applied.doc,
    warnings: applied.warnings,
    intent: parsed.edit.summary,
  };
}

/**
 * Run the scene model loop. `ask(instruction, text, refs)` is supplied by app.js.
 * At most one repair call is made (maxRepair is clamped to 0..1).
 */
export async function runSceneAi(args) {
  const {
    mode = "generate",
    instruction = "",
    baseDoc = null,
    contextText = "",
    refs = [],
    shot = null,
    ask,
    maxRepair = 1,
  } = args || {};
  if (typeof ask !== "function") {
    return { ok: false, attempts: 0, issues: [{ code: "config", message: "缺少模型调用函数" }], error: "缺少模型调用函数" };
  }
  if (mode !== "generate" && mode !== "revise") {
    return { ok: false, attempts: 0, issues: [{ code: "mode", message: "未知场景 AI 模式" }], error: "未知场景 AI 模式" };
  }
  const contract = mode === "generate" ? scenePlanInstruction() : sceneEditInstruction();
  const shotLine = shot
    ? `目标镜头：${shot.width}×${shot.height}，${Number(shot.seconds).toFixed(2)} 秒，${shot.fps}fps。`
    : "未指定目标视频镜头；默认 16:9、5 秒。";
  const parts = [];
  if (contextText) parts.push(`【场景上下文】\n${contextText}`);
  if (mode === "revise" && baseDoc) {
    parts.push(`【当前场景（唯一事实源，必须保留未提到部分）】\n${JSON.stringify(baseDoc)}`);
  }
  if (instruction) parts.push(`【用户这次的要求】\n${clip(instruction)}`);
  if (!contextText && !instruction && mode === "generate") {
    parts.push("用户还没有写场景描述；请根据上下文/参考图尽量搭一版，并在 summary 中说明假设。");
  }
  parts.push(shotLine);
  const baseText = parts.join("\n\n");
  const allowedRepairs = Math.max(0, Math.min(1, Number.isInteger(maxRepair) ? maxRepair : 1));
  let attempts = 0;
  let raw = "";
  let result = null;
  for (let round = 0; round <= allowedRepairs; round++) {
    const text = round === 0 ? baseText : `${baseText}\n\n【修复任务】\n${repairText(raw, result?.issues)}`;
    try {
      raw = String(await ask(contract, text, refs));
    } catch (error) {
      const modelErr = modelIssue(error);
      return { ok: false, attempts, issues: [...(result?.issues || []), modelErr], error: planIssueText([...(result?.issues || []), modelErr]) };
    }
    attempts++;
    result = compileOnce(mode, raw, baseDoc, shot);
    if (result.ok) {
      const before = mode === "revise" && baseDoc ? baseDoc : { objects: [] };
      const summary = sceneChangeSummary(before, result.doc);
      return { ok: true, doc: result.doc, summary, intent: result.intent, warnings: result.warnings || [], attempts };
    }
  }
  return {
    ok: false,
    attempts,
    issues: result?.issues || [],
    error: planIssueText(result?.issues || []),
  };
}

export function sceneAiRefs(refNodes) {
  return (refNodes || [])
    .filter((node) => node && typeof node.path === "string" && node.path.trim())
    .slice(0, SCENE_LIMITS.aiFramesMax)
    .map((node) => ({
      path: node.path,
      note: `${node.sceneRefKind || "参考"}：${node.sceneRefLabel || node.note || node.name || "参考图"}`,
    }));
}
