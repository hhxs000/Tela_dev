// Declarative scene planning, validation, deterministic layout solving and
// incremental edit application. AI messages are validated against this module;
// world coordinates are computed here and become the SceneDoc fact source.

import { normalizeSceneComponent, getSceneComponent } from "./scene-components.js";
import { SCENE_ARCHETYPES, SCENE_COLORS, SCENE_LIMITS, SCENE_PALETTE, SCENE_RELATIONS } from "./scene-standards.js";
import { applyCameraPreset, validateSceneDoc } from "./scene-doc.js";
import { projectScenePoint } from "./scene-view.js";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(isNum);
const clone = (v) => JSON.parse(JSON.stringify(v));

const SIDES = ["front", "front_left", "front_right", "left", "right", "back_left", "back_right", "back"];
const CARDINAL = ["front", "back", "left", "right"];
const SHOTS = ["wide", "medium", "close", "over_shoulder", "custom"];
const MOVES = ["static", "push_in", "pull_out", "truck_left", "truck_right", "pan_left", "pan_right", "tilt_up", "tilt_down"];
const PRIMARY = new Set(["ground", "on", "against", "left_of", "right_of", "in_front_of", "behind", "near", "between", "row"]);
const SECONDARY = new Set(["aligned_x", "aligned_y", "same_depth", "facing"]);

export const SLOT_POINTS = Object.freeze({
  center: [0, 0],
  left: [-4, 0],
  right: [4, 0],
  front: [0, -3],
  back: [0, 3],
  front_left: [-4, -3],
  front_right: [4, -3],
  back_left: [-4, 3],
  back_right: [4, 3],
});

const SIDE_VECTORS = {
  front: [0, -1],
  back: [0, 1],
  left: [-1, 0],
  right: [1, 0],
  front_left: [-0.7071, -0.7071],
  front_right: [0.7071, -0.7071],
  back_left: [-0.7071, 0.7071],
  back_right: [0.7071, 0.7071],
};

function issue(code, message, objectId) {
  return objectId ? { code, message, objectId } : { code, message };
}

function issueText(list) {
  return list.map((item) => (typeof item === "string" ? item : item.message)).join("；");
}

function jsonSlice(text) {
  if (typeof text !== "string") return null;
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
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
        if (ch === close && --depth === 0) {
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

function defaultSizeFor(kind, component) {
  if (kind === "component") return [...component.size];
  if (kind === "mannequin") return [0.6, 0.45, 1.7];
  if (kind === "cylinder") return [0.6, 0.6, 1.8];
  return [2, 2, 2];
}

function defaultColorFor(role) {
  if (role === "mannequin") return SCENE_PALETTE.mannequin;
  if (role === "prop") return SCENE_PALETTE.prop;
  return SCENE_PALETTE.building;
}

function checkGap(value, fallback, objectId, codeSuffix, issues) {
  if (value === undefined) return fallback;
  if (!isNum(value) || value < 0 || value > 20) {
    issues.push(issue("relationGap", `对象 ${objectId} 的间距必须在 0–20 米`, objectId));
    return fallback;
  }
  return value;
}

function normalizeRelation(raw, selfId, objectIds, zoneIds, issues) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.push(issue("relationInvalid", `对象 ${selfId} 的关系格式无效`, selfId));
    return null;
  }
  const type = raw.type;
  if (typeof type !== "string" || !SCENE_RELATIONS.includes(type)) {
    issues.push(issue("relationUnknown", `对象 ${selfId} 使用了未知关系：${String(type)}`, selfId));
    return null;
  }
  const badTarget = (target, allowZone = false) => {
    if (typeof target !== "string" || !target) return true;
    if (target === selfId) return true;
    if (objectIds.has(target)) return false;
    return !(allowZone && zoneIds.has(target));
  };
  const requireTarget = (allowZone = false) => {
    if (badTarget(raw.target, allowZone)) {
      issues.push(issue("relationTarget", `对象 ${selfId} 的关系目标不存在或指向自己：${String(raw.target)}`, selfId));
      return false;
    }
    return true;
  };
  if (type === "ground") {
    if (raw.zone !== undefined && (typeof raw.zone !== "string" || !zoneIds.has(raw.zone))) {
      issues.push(issue("relationZone", `对象 ${selfId} 的地面区域不存在：${String(raw.zone)}`, selfId));
      return null;
    }
    if (raw.slot !== undefined && !Object.hasOwn(SLOT_POINTS, raw.slot)) {
      issues.push(issue("relationSlot", `对象 ${selfId} 的地面槽位无效：${String(raw.slot)}`, selfId));
      return null;
    }
    return {
      type,
      ...(raw.zone !== undefined ? { zone: raw.zone } : {}),
      ...(raw.slot !== undefined ? { slot: raw.slot } : {}),
    };
  }
  if (type === "on") {
    if (requireTarget(false) === false) return null;
    const offset = raw.offset === undefined ? [0, 0] : raw.offset;
    if (!Array.isArray(offset) || offset.length !== 2 || !offset.every((v) => isNum(v) && Math.abs(v) <= 20)) {
      issues.push(issue("relationOffset", `对象 ${selfId} 的 on.offset 必须是两个 ±20 内数字`, selfId));
      return null;
    }
    return { type, target: raw.target, offset: [...offset] };
  }
  if (type === "against") {
    if (requireTarget(true) === false) return null;
    const side = raw.side ?? "front";
    if (!CARDINAL.includes(side)) {
      issues.push(issue("relationSide", `对象 ${selfId} 的 against.side 无效`, selfId));
      return null;
    }
    return { type, target: raw.target, side, gap: checkGap(raw.gap, 0.02, selfId, type, issues) };
  }
  if (["left_of", "right_of", "in_front_of", "behind", "near"].includes(type)) {
    if (requireTarget(false) === false) return null;
    if (type === "near" && raw.side !== undefined && !SIDES.includes(raw.side)) {
      issues.push(issue("relationSide", `对象 ${selfId} 的 near.side 无效`, selfId));
      return null;
    }
    return {
      type,
      target: raw.target,
      gap: checkGap(raw.gap, 0.5, selfId, type, issues),
      ...(type === "near" && raw.side !== undefined ? { side: raw.side } : {}),
    };
  }
  if (type === "between") {
    if (badTarget(raw.a) || badTarget(raw.b) || raw.a === raw.b) {
      issues.push(issue("relationTarget", `对象 ${selfId} 的 between 需要两个不同且存在的对象`, selfId));
      return null;
    }
    return { type, a: raw.a, b: raw.b };
  }
  if (type === "row") {
    if (requireTarget(true) === false) return null;
    const axis = raw.axis ?? "x";
    if (axis !== "x" && axis !== "y") {
      issues.push(issue("relationAxis", `对象 ${selfId} 的 row.axis 必须是 x 或 y`, selfId));
      return null;
    }
    if (raw.index !== undefined && (!Number.isInteger(raw.index) || raw.index < 0 || raw.index > 20)) {
      issues.push(issue("relationIndex", `对象 ${selfId} 的 row.index 必须是 0–20 的整数`, selfId));
      return null;
    }
    return { type, target: raw.target, axis, index: raw.index ?? 0, gap: checkGap(raw.gap, 0.5, selfId, type, issues) };
  }
  if (type === "aligned_x" || type === "aligned_y" || type === "same_depth") {
    if (requireTarget(false) === false) return null;
    return { type, target: raw.target };
  }
  if (type === "facing") {
    const target = raw.target ?? "camera";
    if (target !== "camera" && badTarget(target, true)) {
      issues.push(issue("relationTarget", `对象 ${selfId} 的 facing 目标不存在：${String(target)}`, selfId));
      return null;
    }
    return { type, target };
  }
  return null;
}

function normalizePlannedObject(raw, objectIds, zoneIds, issues) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.push(issue("objectInvalid", "场景对象格式无效"));
    return null;
  }
  const label = typeof raw.id === "string" ? raw.id : "?";
  if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) {
    issues.push(issue("objectId", "场景对象 ID 无效"));
    return null;
  }
  if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.trim().length > 80) {
    issues.push(issue("objectName", `对象 ${label} 的名称必须为 1–80 字`, label));
  }
  const role = raw.role;
  if (!["environment", "prop", "mannequin"].includes(role)) {
    issues.push(issue("objectRole", `对象 ${label} 的角色无效`, label));
    return null;
  }
  const kind = raw.kind;
  if (!["box", "cylinder", "mannequin", "component"].includes(kind)) {
    issues.push(issue("objectKind", `对象 ${label} 的类型无效：${String(kind)}`, label));
    return null;
  }
  if ((kind === "mannequin") !== (role === "mannequin")) {
    issues.push(issue("objectKind", `对象 ${label} 的人偶角色必须搭配 mannequin 类型`, label));
    return null;
  }
  let component = null;
  if (kind === "component") {
    const source = raw.component && typeof raw.component === "object" ? raw.component : {};
    const normalized = normalizeSceneComponent(source.type, source.params);
    if (!normalized.ok) {
      for (const message of normalized.issues) issues.push(issue("componentInvalid", `对象 ${label}：${message}`, label));
      return null;
    }
    component = normalized.component;
    const def = getSceneComponent(component.type);
    if (def && role !== def.role) {
      issues.push(issue("componentRole", `对象 ${label} 的构件 ${component.type} 角色应为 ${def.role}`, label));
      return null;
    }
  }
  let size;
  if (raw.size === undefined) {
    size = defaultSizeFor(kind, { size: component ? getSceneComponent(component.type).defaultSize : [] });
  } else if (!isVec3(raw.size) || raw.size.some((v) => v < 0.05 || v > 100)) {
    issues.push(issue("objectSize", `对象 ${label} 的尺寸无效`, label));
    size = [1, 1, 1];
  } else {
    size = [...raw.size];
  }
  let color = raw.color === undefined ? defaultColorFor(role) : String(raw.color).toLowerCase();
  if (!COLOR_RE.test(color) || !SCENE_COLORS.includes(color)) {
    issues.push(issue("objectColor", `对象 ${label} 的颜色必须是内建调色板中的 #rrggbb`, label));
    color = defaultColorFor(role);
  }
  if (!Array.isArray(raw.placement) || raw.placement.length < 1 || raw.placement.length > 6) {
    issues.push(issue("placement", `对象 ${label} 需要 1–6 条 placement 关系`, label));
    return null;
  }
  const placement = raw.placement.map((rel) => normalizeRelation(rel, label, objectIds, zoneIds, issues)).filter(Boolean);
  const primaries = placement.filter((rel) => PRIMARY.has(rel.type));
  if (primaries.length !== 1) {
    issues.push(issue("placementPrimary", `对象 ${label} 必须且只能有一条主定位关系`, label));
  }
  const extra = Object.keys(raw).filter((key) => ![
    "id", "name", "role", "kind", "component", "size", "color", "placement", "characterRef", "motion",
  ].includes(key));
  if (extra.length) issues.push(issue("objectField", `对象 ${label} 含未知字段：${extra[0]}`, label));
  return {
    id: raw.id,
    name: raw.name.trim(),
    role,
    kind,
    ...(component ? { component } : {}),
    size,
    color,
    placement,
    ...(raw.characterRef !== undefined ? { characterRef: raw.characterRef } : {}),
    ...(raw.motion !== undefined ? { motion: raw.motion } : {}),
  };
}

export function validateScenePlan(value) {
  const issues = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, issues: [issue("planFormat", "场景方案必须是对象")] };
  }
  if (value.version !== 1) issues.push(issue("planVersion", "场景方案版本必须为 1"));
  if (typeof value.summary !== "string" || !value.summary.trim() || value.summary.trim().length > 240) {
    issues.push(issue("planSummary", "场景方案 summary 必须为 1–240 字"));
  }
  if (!SCENE_ARCHETYPES[value.archetype]) issues.push(issue("planArchetype", "场景原型无效"));

  const zones = [];
  const zoneIds = new Set();
  if (!Array.isArray(value.zones) || value.zones.length < 1 || value.zones.length > SCENE_LIMITS.zonesMax) {
    issues.push(issue("zones", `zones 必须为 1–${SCENE_LIMITS.zonesMax} 个`));
  } else {
    for (const raw of value.zones) {
      if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !ID_RE.test(raw.id)) {
        issues.push(issue("zoneId", "区域 ID 无效"));
        continue;
      }
      if (zoneIds.has(raw.id)) issues.push(issue("zoneDuplicate", `区域 ID 重复：${raw.id}`, raw.id));
      zoneIds.add(raw.id);
      if (typeof raw.kind !== "string" || !raw.kind.trim() || raw.kind.length > 40) {
        issues.push(issue("zoneKind", `区域 ${raw.id} 的 kind 无效`, raw.id));
      }
      if (raw.name !== undefined && (typeof raw.name !== "string" || raw.name.length > 80)) {
        issues.push(issue("zoneName", `区域 ${raw.id} 的名称无效`, raw.id));
      }
      zones.push({ id: raw.id, kind: String(raw.kind || "generic").trim(), ...(raw.name ? { name: raw.name } : {}) });
    }
  }

  const rawObjects = Array.isArray(value.objects) ? value.objects : [];
  if (rawObjects.length < 1 || rawObjects.length > SCENE_LIMITS.plannedObjectsMax) {
    issues.push(issue("objects", `对象数量必须在 1–${SCENE_LIMITS.plannedObjectsMax} 之间`));
  }
  const objectIds = new Set();
  for (const raw of rawObjects) {
    if (raw && typeof raw.id === "string") {
      if (objectIds.has(raw.id)) issues.push(issue("objectDuplicate", `对象 ID 重复：${raw.id}`, raw.id));
      objectIds.add(raw.id);
    }
  }
  const objects = [];
  for (const raw of rawObjects) {
    const before = issues.length;
    const obj = normalizePlannedObject(raw, objectIds, zoneIds, issues);
    if (obj && issues.length === before) objects.push(obj);
  }

  const focus = Array.isArray(value.focus) ? value.focus : [];
  if (focus.length < 1 || focus.length > SCENE_LIMITS.focusMax) {
    issues.push(issue("focus", `focus 必须为 1–${SCENE_LIMITS.focusMax} 个对象 ID`));
  }
  if (new Set(focus).size !== focus.length) issues.push(issue("focusDuplicate", "focus 中有重复对象"));
  for (const id of focus) {
    if (!objectIds.has(id)) issues.push(issue("focusTarget", `focus 对象不存在：${String(id)}`, String(id)));
  }

  const camera = value.camera;
  let normalizedCamera = null;
  if (!camera || typeof camera !== "object" || Array.isArray(camera)) {
    issues.push(issue("camera", "缺少 camera 意图"));
  } else {
    const rawSubject = camera.subject;
    if (typeof rawSubject !== "string" || (!objectIds.has(rawSubject) && !zoneIds.has(rawSubject))) {
      issues.push(issue("cameraSubject", `camera.subject 不存在：${String(rawSubject)}`));
    }
    if (!SHOTS.includes(camera.shot)) issues.push(issue("cameraShot", "camera.shot 无效"));
    if (!MOVES.includes(camera.move)) issues.push(issue("cameraMove", "camera.move 无效"));
    if (!SIDES.includes(camera.side)) issues.push(issue("cameraSide", "camera.side 无效"));
    if (camera.lens_mm !== undefined && (!isNum(camera.lens_mm) || camera.lens_mm < 12 || camera.lens_mm > 135)) {
      issues.push(issue("cameraLens", "camera.lens_mm 必须在 12–135"));
    }
    normalizedCamera = {
      shot: camera.shot,
      move: camera.move,
      subject: rawSubject,
      side: camera.side,
      ...(camera.lens_mm !== undefined ? { lens_mm: camera.lens_mm } : {}),
    };
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    issues: [],
    plan: {
      version: 1,
      summary: value.summary.trim(),
      archetype: value.archetype,
      zones,
      focus: [...focus],
      objects,
      camera: normalizedCamera,
    },
  };
}

function zonePoint(zone) {
  const text = `${zone?.id || ""} ${zone?.kind || ""}`.toLowerCase();
  if (text.includes("left")) return [-4, 0];
  if (text.includes("right")) return [4, 0];
  if (text.includes("back") || text.includes("rear")) return [0, 3];
  if (text.includes("front")) return [0, -3];
  return [0, 0];
}

function anchorOfZone(zone) {
  const [x, y] = zonePoint(zone);
  return { x, y, z: 0, w: 0, d: 0, h: 0 };
}

function occupiedKey(x, y) {
  return `${Math.round(x * 10)}:${Math.round(y * 10)}`;
}

function computePlacement(planned, anchorFor, usedGround) {
  const [w, d, h] = planned.size;
  const primary = planned.placement.find((rel) => PRIMARY.has(rel.type));
  if (!primary) throw Error(`对象 ${planned.id} 缺少主定位关系`);
  let x = 0;
  let y = 0;
  let z = h / 2;
  const offsetFor = (dir, target, gap) => {
    const sx = SIDE_VECTORS[dir]?.[0] ?? 0;
    const sy = SIDE_VECTORS[dir]?.[1] ?? 0;
    return [
      target.x + sx * (target.w / 2 + gap + w / 2),
      target.y + sy * (target.d / 2 + gap + d / 2),
    ];
  };
  if (primary.type === "ground") {
    let preferred = primary.slot
      ? [...SLOT_POINTS[primary.slot]]
      : primary.zone
        ? [anchorFor(primary.zone).x, anchorFor(primary.zone).y]
        : [0, 0];
    if (usedGround.has(occupiedKey(preferred[0], preferred[1]))) {
      const free = Object.values(SLOT_POINTS).find(([px, py]) => !usedGround.has(occupiedKey(px, py)));
      if (free) preferred = [...free];
      else preferred = [preferred[0] + usedGround.size * 2, preferred[1] + usedGround.size * 2];
    }
    [x, y] = preferred;
    usedGround.add(occupiedKey(x, y));
  } else if (primary.type === "on") {
    const t = anchorFor(primary.target);
    x = t.x + primary.offset[0];
    y = t.y + primary.offset[1];
    z = t.z + t.h / 2 + h / 2;
  } else if (primary.type === "between") {
    const a = anchorFor(primary.a);
    const b = anchorFor(primary.b);
    x = (a.x + b.x) / 2;
    y = (a.y + b.y) / 2;
  } else if (primary.type === "row") {
    const t = anchorFor(primary.target);
    if (primary.axis === "y") {
      x = t.x;
      y = t.y + t.d / 2 + primary.gap + d / 2 + primary.index * (d + primary.gap);
    } else {
      x = t.x + t.w / 2 + primary.gap + w / 2 + primary.index * (w + primary.gap);
      y = t.y;
    }
  } else if (primary.type === "against") {
    const t = anchorFor(primary.target);
    [x, y] = offsetFor(primary.side, t, primary.gap);
  } else if (primary.type === "left_of") {
    const t = anchorFor(primary.target);
    [x, y] = [t.x - t.w / 2 - primary.gap - w / 2, t.y];
  } else if (primary.type === "right_of") {
    const t = anchorFor(primary.target);
    [x, y] = [t.x + t.w / 2 + primary.gap + w / 2, t.y];
  } else if (primary.type === "in_front_of") {
    const t = anchorFor(primary.target);
    [x, y] = [t.x, t.y - t.d / 2 - primary.gap - d / 2];
  } else if (primary.type === "behind") {
    const t = anchorFor(primary.target);
    [x, y] = [t.x, t.y + t.d / 2 + primary.gap + d / 2];
  } else if (primary.type === "near") {
    const t = anchorFor(primary.target);
    [x, y] = offsetFor(primary.side || "front_right", t, primary.gap);
  }
  let yaw = 0;
  for (const rel of planned.placement) {
    if (rel === primary) continue;
    if (rel.type === "facing") {
      if (rel.target === "camera") yaw = 0;
      else {
        const t = anchorFor(rel.target);
        yaw = (Math.atan2(t.x - x, -(t.y - y)) * 180) / Math.PI;
      }
    } else if (rel.type === "aligned_x") {
      x = anchorFor(rel.target).x;
    } else if (rel.type === "aligned_y" || rel.type === "same_depth") {
      y = anchorFor(rel.target).y;
    }
  }
  return { x, y, z, yaw };
}

function solveCamera(plan, placed, shot) {
  const issues = [];
  const width = Number(shot?.width) || 960;
  const height = Number(shot?.height) || 540;
  const focus = plan.focus.map((id) => placed.get(id)).filter(Boolean);
  if (!focus.length) {
    return { issues: [issue("camera", "没有可用的主体对象")] };
  }
  let subject = null;
  if (placed.has(plan.camera.subject)) subject = placed.get(plan.camera.subject);
  if (!subject) {
    const zone = plan.zones.find((item) => item.id === plan.camera.subject);
    subject = zone ? { center: [zonePoint(zone)[0], zonePoint(zone)[1], 1.2], size: [1, 1, 2] } : null;
  }
  const target = subject ? [...subject.center] : [0, 0, 1.2];
  target[2] = Math.max(0.8, target[2]);
  let span = 0;
  for (const obj of focus) {
    span = Math.max(
      span,
      Math.hypot(obj.center[0] - target[0], obj.center[1] - target[1], obj.center[2] - target[2]) +
        Math.max(...obj.size) / 2,
    );
  }
  const base = { wide: 10, medium: 6.5, close: 3.2, over_shoulder: 5.2, custom: 7 };
  const factor = { wide: 3.6, medium: 2.5, close: 1.45, over_shoulder: 1.8, custom: 2.6 };
  const lensDefault = { wide: 28, medium: 35, close: 50, over_shoulder: 50, custom: 35 };
  const dist = Math.max(base[plan.camera.shot], span * factor[plan.camera.shot] + 1.2);
  const [sx, sy] = SIDE_VECTORS[plan.camera.side];
  const camera = {
    lens_mm: plan.camera.lens_mm ?? lensDefault[plan.camera.shot],
    start: {
      position: [target[0] + sx * dist, target[1] + sy * dist, target[2] + Math.max(1.8, dist * 0.32)],
      target: target,
    },
    end: null,
    motion: plan.camera.move,
    easing: "ease_in_out",
  };
  camera.end = clone(camera.start);
  const moved = applyCameraPreset({ camera }, plan.camera.move);
  const finalCamera = moved.camera;
  for (const id of plan.focus) {
    const obj = placed.get(id);
    for (const [label, pose] of [["起始", { position: finalCamera.start.position, target: finalCamera.start.target }], ["结束", { position: finalCamera.end.position, target: finalCamera.end.target }]]) {
      const p = projectScenePoint(obj.center, pose, finalCamera.lens_mm, width, height);
      if (!p || p[0] < 0 || p[0] > width || p[1] < 0 || p[1] > height) {
        issues.push(issue("cameraFraming", `主体 ${obj.name} 不在${label}画面内`, id));
      }
    }
  }
  return { camera: finalCamera, issues };
}

export function compileScenePlan(plan, options = {}) {
  const checked = validateScenePlan(plan);
  if (!checked.ok) return { ok: false, issues: checked.issues, warnings: [] };
  const normalized = checked.plan;
  const rawById = new Map(normalized.objects.map((obj) => [obj.id, obj]));
  const zoneById = new Map(normalized.zones.map((zone) => [zone.id, zone]));
  const placed = new Map();
  const state = new Map();
  const usedGround = new Set();
  const issues = [];
  const anchorFor = (id) => {
    if (rawById.has(id)) {
      const obj = ensure(id);
      return { x: obj.center[0], y: obj.center[1], z: obj.center[2], w: obj.size[0], d: obj.size[1], h: obj.size[2] };
    }
    if (zoneById.has(id)) return anchorOfZone(zoneById.get(id));
    throw Error(`关系目标不存在：${id}`);
  };
  const ensure = (id) => {
    if (state.get(id) === "done") return placed.get(id);
    if (state.get(id) === "visiting") throw Error(`对象 ${id} 的关系成环`);
    state.set(id, "visiting");
    const raw = rawById.get(id);
    let pose;
    try {
      pose = computePlacement(raw, anchorFor, usedGround);
    } catch (error) {
      issues.push(issue("layout", `对象 ${id} 布局失败：${error.message}`, id));
      state.set(id, "done");
      throw error;
    }
    const obj = {
      id: raw.id,
      name: raw.name,
      role: raw.role,
      shape: raw.kind,
      center: [pose.x, pose.y, pose.z],
      size: [...raw.size],
      yaw: pose.yaw,
      color: raw.color,
      ...(raw.component ? { component: clone(raw.component) } : {}),
      ...(raw.motion ? { motion: clone(raw.motion) } : {}),
    };
    placed.set(id, obj);
    state.set(id, "done");
    return obj;
  };
  try {
    for (const obj of normalized.objects) ensure(obj.id);
  } catch {
    return { ok: false, issues: issues.length ? issues : [issue("layout", "场景布局失败")], warnings: [] };
  }
  const cam = solveCamera(normalized, placed, options.shot);
  issues.push(...cam.issues);
  if (issues.length) return { ok: false, issues, warnings: [] };
  const docObjects = normalized.objects.map((obj) => clone(placed.get(obj.id)));
  if (!docObjects.some((obj) => obj.id === "ground_plane" || obj.name === "地面")) {
    const xs = docObjects.flatMap((obj) => [obj.center[0] - obj.size[0] / 2, obj.center[0] + obj.size[0] / 2]);
    const ys = docObjects.flatMap((obj) => [obj.center[1] - obj.size[1] / 2, obj.center[1] + obj.size[1] / 2]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    docObjects.unshift({
      id: "ground_plane",
      name: "地面",
      role: "environment",
      shape: "box",
      center: [(minX + maxX) / 2, (minY + maxY) / 2, -0.05],
      size: [Math.max(12, maxX - minX + 4), Math.max(9, maxY - minY + 4), 0.1],
      yaw: 0,
      color: SCENE_PALETTE.ground,
    });
  }
  const doc = {
    version: 3,
    objects: docObjects,
    camera: cam.camera,
  };
  const docCheck = validateSceneDoc(doc);
  if (!docCheck.ok) {
    return { ok: false, issues: docCheck.issues.map((message) => issue("invalidDoc", message)), warnings: [] };
  }
  return { ok: true, issues: [], warnings: [], doc: clone(docCheck.doc) };
}

export function scenePlanFromAnswer(text) {
  const parsed = jsonSlice(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, issues: [issue("json", "场景方案不是有效的 JSON 对象")] };
  }
  return validateScenePlan(parsed);
}

export function validateSceneEdit(value) {
  const issues = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, issues: [issue("editFormat", "场景修改必须是对象")] };
  }
  if (value.version !== 1) issues.push(issue("editVersion", "场景修改版本必须为 1"));
  if (typeof value.summary !== "string" || !value.summary.trim() || value.summary.trim().length > 240) {
    issues.push(issue("editSummary", "场景修改 summary 必须为 1–240 字"));
  }
  if (!Array.isArray(value.ops) || value.ops.length < 1 || value.ops.length > 24) {
    issues.push(issue("editOps", "场景修改需要 1–24 条操作"));
    return { ok: false, issues };
  }
  const allowedChanges = new Set(["name", "size", "color", "component", "params", "characterRef"]);
  for (const [index, op] of value.ops.entries()) {
    const label = `操作 ${index + 1}`;
    if (!op || typeof op !== "object" || Array.isArray(op)) {
      issues.push(issue("editOp", `${label} 格式无效`));
      continue;
    }
    if (!["add", "remove", "update", "set_camera", "set_motion"].includes(op.op)) {
      issues.push(issue("editOp", `${label} 的 op 无效`));
      continue;
    }
    if (op.op === "add") {
      if (!op.object || typeof op.object !== "object" || Array.isArray(op.object)) issues.push(issue("editAdd", `${label} 缺少 object`));
    } else if (op.op === "remove") {
      if (typeof op.id !== "string" || !op.id) issues.push(issue("editRemove", `${label} 缺少 id`));
    } else if (op.op === "update") {
      if (typeof op.id !== "string" || !op.id) issues.push(issue("editUpdate", `${label} 缺少 id`));
      if (!op.changes || typeof op.changes !== "object" || Array.isArray(op.changes)) {
        issues.push(issue("editUpdate", `${label} 缺少 changes`));
      } else {
        for (const key of Object.keys(op.changes)) {
          if (!allowedChanges.has(key)) issues.push(issue("editChange", `${label} 不允许改字段 ${key}`));
        }
      }
    } else if (op.op === "set_camera") {
      if (!op.camera || typeof op.camera !== "object" || Array.isArray(op.camera)) {
        issues.push(issue("editCamera", `${label} 缺少 camera`));
      } else {
        const camera = op.camera;
        if (!SHOTS.includes(camera.shot)) issues.push(issue("editCamera", `${label} 的 camera.shot 无效`));
        if (!MOVES.includes(camera.move)) issues.push(issue("editCamera", `${label} 的 camera.move 无效`));
        if (!SIDES.includes(camera.side)) issues.push(issue("editCamera", `${label} 的 camera.side 无效`));
        if (typeof camera.subject !== "string" || !camera.subject) {
          issues.push(issue("editCamera", `${label} 的 camera.subject 无效`));
        }
        if (camera.lens_mm !== undefined && (!isNum(camera.lens_mm) || camera.lens_mm < 12 || camera.lens_mm > 135)) {
          issues.push(issue("editCamera", `${label} 的 camera.lens_mm 必须在 12–135`));
        }
      }
    } else if (op.op === "set_motion") {
      if (typeof op.id !== "string" || !op.id) issues.push(issue("editMotion", `${label} 缺少 id`));
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, issues: [], edit: clone(value) };
}

export function sceneEditFromAnswer(text) {
  const parsed = jsonSlice(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, issues: [issue("json", "场景修改不是有效的 JSON 对象")] };
  }
  return validateSceneEdit(parsed);
}

export function applySceneEdit(baseDoc, edit, options = {}) {
  const baseCheck = validateSceneDoc(baseDoc);
  if (!baseCheck.ok) return { ok: false, issues: baseCheck.issues.map((message) => issue("baseDoc", message)), warnings: [] };
  const checked = sceneEditFromAnswer(JSON.stringify(edit));
  if (!checked.ok) return { ok: false, issues: checked.issues, warnings: [] };
  const doc = clone(baseCheck.doc);
  const issues = [];
  for (const op of checked.edit.ops) {
    if (op.op === "remove") {
      const at = doc.objects.findIndex((item) => item.id === op.id);
      if (at < 0) issues.push(issue("editTarget", `要删除的对象不存在：${op.id}`, op.id));
      else doc.objects.splice(at, 1);
    } else if (op.op === "update") {
      const obj = doc.objects.find((item) => item.id === op.id);
      if (!obj) {
        issues.push(issue("editTarget", `要修改的对象不存在：${op.id}`, op.id));
        continue;
      }
      const c = op.changes;
      if (c.name !== undefined) obj.name = String(c.name).trim().slice(0, 80);
      if (c.size !== undefined) obj.size = c.size;
      if (c.color !== undefined) obj.color = String(c.color).toLowerCase();
      if (c.component !== undefined || c.params !== undefined) {
        if (obj.shape !== "component") {
          issues.push(issue("editComponent", `对象 ${op.id} 不是构件`, op.id));
          continue;
        }
        const normalized = normalizeSceneComponent(
          c.component !== undefined ? c.component : obj.component?.type,
          c.params !== undefined ? c.params : (obj.component?.params || {}),
        );
        if (!normalized.ok) {
          for (const message of normalized.issues) issues.push(issue("editComponent", `对象 ${op.id}：${message}`, op.id));
        } else {
          obj.component = normalized.component;
        }
      }
      if (c.characterRef !== undefined) obj.characterRef = c.characterRef;
    } else if (op.op === "add") {
      const existingIds = new Set(doc.objects.map((item) => item.id));
      if (existingIds.has(op.object.id)) {
        issues.push(issue("editDuplicate", `新增对象 ID 已存在：${op.object.id}`, op.object.id));
        continue;
      }
      const planned = normalizePlannedObject(op.object, existingIds, new Set(), issues);
      if (!planned) continue;
      const anchors = new Map(doc.objects.map((item) => [item.id, item]));
      const usedGround = new Set([...anchors.values()].map((o) => occupiedKey(o.center[0], o.center[1])));
      const anchorFor = (id) => {
        const target = anchors.get(id);
        if (!target) throw Error(`关系目标不存在：${id}`);
        return { x: target.center[0], y: target.center[1], z: target.center[2], w: target.size[0], d: target.size[1], h: target.size[2] };
      };
      try {
        const pose = computePlacement(planned, anchorFor, usedGround);
        const added = {
          id: planned.id, name: planned.name, role: planned.role, shape: planned.kind,
          center: [pose.x, pose.y, pose.z], size: [...planned.size], yaw: pose.yaw, color: planned.color,
          ...(planned.component ? { component: clone(planned.component) } : {}),
        };
        doc.objects.push(added);
        anchors.set(added.id, added);
      } catch (error) {
        issues.push(issue("editAdd", `对象 ${planned.id} 添加失败：${error.message}`, planned.id));
      }
    } else if (op.op === "set_camera") {
      const camera = op.camera;
      const planLike = { focus: [...new Set(camera.focus || doc.objects.filter((o) => o.role === "mannequin").map((o) => o.id))], camera: { ...camera }, zones: [] };
      if (!planLike.focus.length) planLike.focus = doc.objects.slice(0, 1).map((o) => o.id);
      const placed = new Map(doc.objects.map((o) => [o.id, { ...o, center: [...o.center], size: [...o.size] }]));
      const shot = options.shot || { width: 960, height: 540 };
      const solved = solveCamera({ camera: planLike.camera, focus: planLike.focus, zones: [] }, placed, shot);
      issues.push(...solved.issues);
      if (solved.camera) doc.camera = solved.camera;
    } else if (op.op === "set_motion") {
      const obj = doc.objects.find((item) => item.id === op.id);
      if (!obj || obj.role !== "mannequin") {
        issues.push(issue("editMotion", `走位只能设置给人物：${op.id}`, op.id));
      } else if (op.motion === null || op.motion === undefined) {
        delete obj.motion;
      } else {
        obj.motion = clone(op.motion);
      }
    }
  }
  if (issues.length) return { ok: false, issues, warnings: [] };
  const checkedDoc = validateSceneDoc(doc);
  if (!checkedDoc.ok) return { ok: false, issues: checkedDoc.issues.map((message) => issue("invalidDoc", message)), warnings: [] };
  return { ok: true, issues: [], warnings: [], doc: clone(checkedDoc.doc) };
}

export function sceneChangeSummary(beforeDoc, afterDoc) {
  const before = new Map((beforeDoc?.objects || []).map((o) => [o.id, JSON.stringify(o)]));
  const after = new Map((afterDoc?.objects || []).map((o) => [o.id, JSON.stringify(o)]));
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const [id, value] of after) {
    if (!before.has(id)) added++;
    else if (before.get(id) !== value) changed++;
  }
  for (const id of before.keys()) if (!after.has(id)) removed++;
  const parts = [];
  if (added) parts.push(`新增 ${added} 个对象`);
  if (changed) parts.push(`修改 ${changed} 个对象`);
  if (removed) parts.push(`删除 ${removed} 个对象`);
  if (JSON.stringify(beforeDoc?.camera) !== JSON.stringify(afterDoc?.camera)) parts.push("相机调整");
  return parts.length ? parts.join("、") : "没有可见变化";
}

export function planIssueText(issues) {
  return issueText(issues || []);
}
