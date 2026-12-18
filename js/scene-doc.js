// Editable Blender scene document (v3): imperative objects, a start/end camera
// and deterministic helpers shared by the browser preview, director and editor.

import { BASE_SCENE_BOXES } from "./board-graph.js";
import { normalizeSceneComponent } from "./scene-components.js";
import { SCENE_LIMITS } from "./scene-standards.js";

export const SCENE_VERSION = 3;
export const SCENE_LEGACY_VERSION = 2;
export const SCENE_ROLES = Object.freeze(["environment", "prop", "mannequin"]);
export const SCENE_SHAPES = Object.freeze(["box", "cylinder", "mannequin", "component", "billboard"]);
export const SCENE_MOTIONS = Object.freeze([
  "static",
  "push_in",
  "pull_out",
  "truck_left",
  "truck_right",
  "pan_left",
  "pan_right",
  "tilt_up",
  "tilt_down",
  "custom",
]);
export const SCENE_EASINGS = Object.freeze(["linear", "ease_in_out"]);

const COLORS = ["#8f9aa6", "#b7826b", "#7f9db3", "#c9a76a", "#7d9d86", "#9b86b0"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(isNum);
const clone = (v) => JSON.parse(JSON.stringify(v));

function defaultCamera(angle = 35) {
  const az = (Number(angle) || 35) * (Math.PI / 180);
  const radius = 15;
  const position = [Math.sin(az) * radius, -Math.cos(az) * radius, 7.5];
  const target = [0, 0, 1.2];
  return {
    lens_mm: 35,
    start: { position, target: [...target] },
    end: { position: [...position], target: [...target] },
    motion: "static",
    easing: "ease_in_out",
  };
}

function objectFromBox(box, index, name = `体块 ${index + 1}`) {
  const [x, y, z, w, d, h] = box;
  return {
    id: `env_${index + 1}`,
    name,
    role: "environment",
    shape: "box",
    center: [x, y, z],
    size: [w, d, h],
    yaw: 0,
    color: COLORS[index % COLORS.length],
  };
}

export function defaultSceneDoc(angle = 35) {
  const boxes = BASE_SCENE_BOXES.filter(validLegacyBox);
  const names = ["地面", "左侧体块", "右侧体块"];
  return {
    version: SCENE_VERSION,
    objects: boxes.map((box, i) => objectFromBox(box, i, names[i] || `体块 ${i + 1}`)),
    camera: defaultCamera(angle),
  };
}

function validLegacyBox(box) {
  return (
    Array.isArray(box) &&
    box.length === 6 &&
    box.every((v) => isNum(v) && Math.abs(v) <= 100) &&
    box.slice(3).every((v) => v > 0)
  );
}

function cameraIssues(camera, push) {
  if (!camera || typeof camera !== "object") {
    push("缺少相机");
    return;
  }
  if (!isNum(camera.lens_mm) || camera.lens_mm < 12 || camera.lens_mm > 135) {
    push("相机焦距必须在 12–135mm");
  }
  for (const key of ["start", "end"]) {
    const pose = camera[key];
    if (!pose || !isVec3(pose.position) || !isVec3(pose.target)) {
      push(`相机 ${key} 的位置或目标点无效`);
      continue;
    }
    if ([...pose.position, ...pose.target].some((v) => Math.abs(v) > 100)) {
      push(`相机 ${key} 超出坐标范围`);
    }
    const d = Math.hypot(
      pose.position[0] - pose.target[0],
      pose.position[1] - pose.target[1],
      pose.position[2] - pose.target[2],
    );
    if (d < 0.05) push(`相机 ${key} 的位置与目标点过近`);
  }
  if (!SCENE_MOTIONS.includes(camera.motion)) push("未知的相机运动预设");
  if (!SCENE_EASINGS.includes(camera.easing)) push("未知的相机缓动方式");
}

export function validateSceneDoc(value) {
  const issues = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, issues: ["场景文档必须是对象"] };
  }
  if (value.version !== SCENE_VERSION && value.version !== SCENE_LEGACY_VERSION) {
    issues.push("场景文档版本必须为 2 或 3");
  }
  if (!Array.isArray(value.objects) || value.objects.length < 1 || value.objects.length > 80) {
    issues.push("场景对象数量必须在 1–80 之间");
  }
  const ids = new Set();
  const normalizedComponents = new Map();
  const normalizedMotions = new Map();
  if (Array.isArray(value.objects)) {
    value.objects.forEach((obj, index) => {
      const tag = `对象 ${index + 1}`;
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        issues.push(`${tag} 格式无效`);
        return;
      }
      if (typeof obj.id !== "string" || !ID_RE.test(obj.id)) {
        issues.push(`${tag} 的 ID 无效`);
      } else if (ids.has(obj.id)) {
        issues.push(`${tag} 的 ID 重复`);
      } else {
        ids.add(obj.id);
      }
      if (typeof obj.name !== "string" || !obj.name.trim() || obj.name.trim().length > 80) {
        issues.push(`${tag} 的名称必须为 1–80 字`);
      }
      if (!SCENE_ROLES.includes(obj.role)) issues.push(`${tag} 的角色无效`);
      if (!SCENE_SHAPES.includes(obj.shape)) issues.push(`${tag} 的形状无效`);
      if ((obj.role === "mannequin") !== (obj.shape === "mannequin" || obj.shape === "billboard")) {
        issues.push(`${tag} 的人偶角色必须搭配 mannequin 或 billboard 形状`);
      }
      if (obj.shape === "billboard" && (typeof obj.imageRef !== "string" || !obj.imageRef)) {
        issues.push(`${tag} 的立牌缺少人物参考图`);
      }
      if (obj.motion !== undefined) {
        if (obj.role !== "mannequin") {
          issues.push(`${tag} 只有人物可以设置走位`);
        } else if (!obj.motion || typeof obj.motion !== "object" || Array.isArray(obj.motion)) {
          issues.push(`${tag} 的走位格式无效`);
        } else {
          const easing = obj.motion.easing ?? "ease_in_out";
          if (!SCENE_EASINGS.includes(easing)) issues.push(`${tag} 的走位缓动无效`);
          const poses = {};
          for (const part of ["start", "end"]) {
            const pose = obj.motion[part];
            if (!pose || typeof pose !== "object" || !isVec3(pose.center) || pose.center.some((v) => Math.abs(v) > 100)) {
              issues.push(`${tag} 的走位${part === "start" ? "起点" : "终点"}无效`);
              continue;
            }
            if (!isNum(pose.yaw) || Math.abs(pose.yaw) > 360) {
              issues.push(`${tag} 的走位${part === "start" ? "起点" : "终点"}朝向无效`);
              continue;
            }
            poses[part] = { center: [...pose.center], yaw: pose.yaw };
          }
          if (poses.start && poses.end) normalizedMotions.set(index, { ...poses, easing });
        }
      }
      if (obj.shape === "component") {
        const source = obj.component;
        if (!source || typeof source !== "object" || Array.isArray(source) || typeof source.type !== "string") {
          issues.push(`${tag} 的构件类型无效`);
        } else {
          const normalized = normalizeSceneComponent(source.type, source.params);
          if (!normalized.ok) {
            for (const message of normalized.issues) issues.push(`${tag}：${message}`);
          } else {
            normalizedComponents.set(index, normalized.component);
          }
        }
      }
      if (!isVec3(obj.center) || obj.center.some((v) => Math.abs(v) > 100)) {
        issues.push(`${tag} 的位置无效`);
      }
      if (!isVec3(obj.size) || obj.size.some((v) => v < 0.05 || v > 100)) {
        issues.push(`${tag} 的尺寸必须在 0.05–100 米之间`);
      }
      if (!isNum(obj.yaw) || Math.abs(obj.yaw) > 360) issues.push(`${tag} 的朝向无效`);
      if (typeof obj.color !== "string" || !COLOR_RE.test(obj.color)) {
        issues.push(`${tag} 的颜色必须是 #rrggbb`);
      }
    });
  }
  cameraIssues(value.camera, (message) => issues.push(message));
  let references;
  if (value.references !== undefined) {
    if (!Array.isArray(value.references)) {
      issues.push("场景参考图列表无效");
    } else {
      references = [];
      const ids = new Set();
      const fileIds = new Set();
      const counts = { scene: 0, character: 0, sketch: 0 };
      value.references.forEach((ref, index) => {
        const tag = `参考图 ${index + 1}`;
        if (!ref || typeof ref !== "object" || Array.isArray(ref)) {
          issues.push(`${tag} 格式无效`);
          return;
        }
        if (typeof ref.id !== "string" || !ID_RE.test(ref.id)) issues.push(`${tag} 的 ID 无效`);
        else if (ids.has(ref.id)) issues.push(`${tag} 的 ID 重复`);
        else ids.add(ref.id);
        if (!["scene", "character", "sketch"].includes(ref.kind)) issues.push(`${tag} 的用途无效`);
        else counts[ref.kind]++;
        if (typeof ref.label !== "string" || !ref.label.trim() || ref.label.trim().length > 80) {
          issues.push(`${tag} 的名称必须为 1–80 字`);
        }
        if (typeof ref.fileNodeId !== "string" || !ref.fileNodeId || ref.fileNodeId.length > 128) {
          issues.push(`${tag} 的文件节点无效`);
        } else if (fileIds.has(ref.fileNodeId)) issues.push(`${tag} 重复引用同一文件节点`);
        else fileIds.add(ref.fileNodeId);
        if (typeof ref.sendToVideo !== "boolean") issues.push(`${tag} 的送视频标记无效`);
        references.push({
          id: ref.id,
          kind: ref.kind,
          label: ref.label.trim(),
          fileNodeId: ref.fileNodeId,
          sendToVideo: ref.sendToVideo,
        });
      });
      if (counts.scene > SCENE_LIMITS.sceneImagesMax) issues.push("场景图最多 1 张");
      if (counts.sketch > SCENE_LIMITS.sketchImagesMax) issues.push("草图最多 1 张");
      if (counts.character > SCENE_LIMITS.characterImagesMax) issues.push("人物参考图最多 6 张");
    }
  }
  const refById = new Map((references || []).map((ref) => [ref.id, ref]));
  if (Array.isArray(value.objects)) {
    for (const obj of value.objects) {
      if (obj?.shape === "billboard") {
        const ref = refById.get(obj.imageRef);
        if (!ref || ref.kind !== "character") issues.push(`立牌 ${obj.id || "?"} 必须引用人物参考图`);
      }
    }
  }
  let backplate;
  if (value.backplate !== undefined) {
    if (!value.backplate || typeof value.backplate !== "object" || Array.isArray(value.backplate)) {
      issues.push("背景板设置无效");
    } else if (typeof value.backplate.refId !== "string") {
      issues.push("背景板必须引用一张场景图");
    } else {
      const ref = refById.get(value.backplate.refId);
      if (!ref || ref.kind !== "scene") issues.push("背景板必须引用一张场景图");
      else backplate = { refId: ref.id };
    }
  }
  if (issues.length) return { ok: false, issues };
  const doc = clone(value);
  doc.version = SCENE_VERSION;
  doc.objects = doc.objects.map((obj, index) => ({
    ...obj,
    name: obj.name.trim(),
    color: normalizedColor(obj.color),
    ...(normalizedComponents.has(index) ? { component: normalizedComponents.get(index) } : {}),
    ...(normalizedMotions.has(index) ? { motion: normalizedMotions.get(index) } : {}),
  }));
  if (references !== undefined) doc.references = references;
  if (backplate !== undefined) doc.backplate = backplate;
  return { ok: true, issues: [], doc };
}

function normalizedColor(color) {
  return typeof color === "string" && COLOR_RE.test(color) ? color.toLowerCase() : "#8f9aa6";
}

export function sceneDocFromNode(node) {
  if (node?.sceneDoc) {
    const check = validateSceneDoc(node.sceneDoc);
    if (check.ok) return clone(check.doc);
  }
  const boxes = Array.isArray(node?.boxes) ? node.boxes.filter(validLegacyBox) : [];
  const source = boxes.length ? boxes : BASE_SCENE_BOXES;
  return {
    version: SCENE_VERSION,
    objects: source.map((box, i) => objectFromBox(box, i)),
    camera: defaultCamera(node?.angle ?? 35),
  };
}

export function boxesFromSceneDoc(doc) {
  const objects = Array.isArray(doc?.objects) ? doc.objects : [];
  return objects
    .filter((obj) => isVec3(obj.center) && isVec3(obj.size))
    .map((obj) => [...obj.center, ...obj.size]);
}

const rotateXY = (dx, dy, angle) => [
  dx * Math.cos(angle) - dy * Math.sin(angle),
  dx * Math.sin(angle) + dy * Math.cos(angle),
];

export function applyCameraPreset(doc, preset) {
  const next = clone(doc);
  if (!SCENE_MOTIONS.includes(preset)) return next;
  const start = clone(next.camera.start);
  const p = start.position;
  const t = start.target;
  const dist = Math.hypot(t[0] - p[0], t[1] - p[1], t[2] - p[2]) || 1;
  let end = { position: [...p], target: [...t] };
  if (preset === "push_in" || preset === "pull_out") {
    const f = preset === "push_in" ? 0.65 : 1.35;
    end.position = [t[0] + (p[0] - t[0]) * f, t[1] + (p[1] - t[1]) * f, t[2] + (p[2] - t[2]) * f];
  } else if (preset === "truck_left" || preset === "truck_right") {
    const dx = t[0] - p[0];
    const dy = t[1] - p[1];
    const len = Math.hypot(dx, dy) || 1;
    const sign = preset === "truck_right" ? 1 : -1;
    const delta = [((dy / len) * 0.25 * dist) * sign, ((-dx / len) * 0.25 * dist) * sign, 0];
    end.position = [p[0] + delta[0], p[1] + delta[1], p[2]];
    end.target = [t[0] + delta[0], t[1] + delta[1], t[2]];
  } else if (preset === "pan_left" || preset === "pan_right") {
    const angle = (preset === "pan_right" ? -1 : 1) * (Math.PI / 9);
    const [rx, ry] = rotateXY(t[0] - p[0], t[1] - p[1], angle);
    end.target = [p[0] + rx, p[1] + ry, t[2]];
  } else if (preset === "tilt_up" || preset === "tilt_down") {
    const sign = preset === "tilt_up" ? 1 : -1;
    end.target = [t[0], t[1], clamp(t[2] + sign * dist * 0.15, -100, 100)];
  } else if (preset === "custom") {
    end = clone(next.camera.end);
  }
  next.camera.start = start;
  next.camera.end = end;
  next.camera.motion = preset;
  return next;
}

const even = (value) => Math.max(64, Math.round(value / 2) * 2);

export function sceneShotForTarget(target) {
  const p = target?.p || {};
  const issues = [];
  const rawSeconds = p.seconds ?? 5;
  const seconds = Number(rawSeconds);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 30) {
    issues.push("参考片段时长必须在 1–30 秒之间");
  }
  const aspect = p.aspect == null || p.aspect === "" ? "16:9" : String(p.aspect).trim();
  const m = aspect.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  let ratio = 16 / 9;
  if (!m || Number(m[1]) <= 0 || Number(m[2]) <= 0) {
    issues.push("参考片段画幅无效（示例 16:9）");
  } else {
    ratio = Number(m[1]) / Number(m[2]);
  }
  if (issues.length) return { shot: null, issues };
  const width = ratio >= 1 ? 960 : even(960 * ratio);
  const height = ratio >= 1 ? even(960 / ratio) : 960;
  const frames = Math.max(24, Math.round(seconds * 24));
  return {
    shot: { seconds: frames / 24, fps: 24, width, height, frames },
    issues: [],
  };
}

function jsonSlice(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    // Models sometimes add a sentence before/after the JSON. Slice the first
    // balanced object or array so prose cannot hide a valid layout.
  }
  for (const [open, close] of [["{", "}"], ["[", "]"]]) {
    const start = cleaned.indexOf(open);
    if (start < 0) continue;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        quoted = !quoted;
        continue;
      }
      if (quoted) continue;
      if (ch === open) depth++;
      if (ch === close) {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(cleaned.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

export function parseSceneLayoutAnswer(answer, fallbackIdea = "街道") {
  if (typeof answer !== "string") return null;
  const parsed = jsonSlice(answer);
  if (!parsed) return null;
  let doc;
  if (Array.isArray(parsed)) {
    if (parsed.length < 1 || parsed.length > 40) return null;
    const valid = parsed.filter(validLegacyBox);
    if (valid.length !== parsed.length) return null;
    doc = {
      version: SCENE_VERSION,
      objects: valid.map((box, i) => objectFromBox(box, i)),
      camera: defaultCamera(35),
    };
  } else if (parsed && typeof parsed === "object") {
    if (!Array.isArray(parsed.objects) || parsed.objects.length > 40) return null;
    doc = {
      version: SCENE_VERSION,
      objects: parsed.objects,
      camera: parsed.camera,
    };
  } else {
    return null;
  }
  const checked = validateSceneDoc(doc);
  return checked.ok ? clone(checked.doc) : null;
}

export function easeSceneTime(t, easing = "linear") {
  const x = clamp(Number(t) || 0, 0, 1);
  return easing === "ease_in_out" ? x * x * (3 - 2 * x) : x;
}

export function lerpVec3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
