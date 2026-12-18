// Parametric low-poly scene components. There is one metadata catalog shared
// by JS validation/preview and mirrored in backend/scene_components.py; the
// Blender geometry itself lives in assets/scene_components.py.

const intParam = (min, max, defaultValue) => ({ type: "int", min, max, default: defaultValue });
const enumParam = (values, defaultValue) => ({ type: "enum", values, default: defaultValue });

export const SCENE_COMPONENTS = Object.freeze([
  {
    id: "door",
    name: "门",
    role: "environment",
    mount: "ground",
    defaultSize: [0.9, 0.14, 2.1],
    params: {},
  },
  {
    id: "window",
    name: "窗",
    role: "environment",
    mount: "wall",
    defaultSize: [1.2, 0.14, 1.2],
    params: {},
  },
  {
    id: "stairs",
    name: "楼梯",
    role: "environment",
    mount: "ground",
    defaultSize: [1.4, 2.2, 0.9],
    params: { steps: intParam(3, 12, 6) },
  },
  {
    id: "railing",
    name: "栏杆",
    role: "environment",
    mount: "ground",
    defaultSize: [2.0, 0.12, 1.0],
    params: { posts: intParam(2, 12, 4) },
  },
  {
    id: "streetlamp",
    name: "路灯",
    role: "prop",
    mount: "ground",
    defaultSize: [1.1, 0.4, 4.5],
    params: {},
  },
  {
    id: "bench",
    name: "长椅",
    role: "prop",
    mount: "ground",
    defaultSize: [1.8, 0.55, 0.85],
    params: { slats: intParam(1, 6, 3) },
  },
  {
    id: "table",
    name: "桌台",
    role: "prop",
    mount: "ground",
    defaultSize: [1.2, 0.7, 0.75],
    params: {},
  },
  {
    id: "tree",
    name: "树",
    role: "prop",
    mount: "ground",
    defaultSize: [2.4, 2.4, 3.6],
    params: { crown: enumParam(["round", "tall"], "round") },
  },
  {
    id: "roof_gabled",
    name: "人字屋顶",
    role: "environment",
    mount: "support",
    defaultSize: [4.0, 3.0, 1.6],
    params: {},
  },
  {
    id: "vehicle_simple",
    name: "简模车辆",
    role: "prop",
    mount: "ground",
    defaultSize: [1.8, 4.2, 1.5],
    params: {},
  },
]);

export function getSceneComponent(type) {
  return SCENE_COMPONENTS.find((item) => item.id === type) || null;
}

export function defaultSceneParams(type) {
  const def = getSceneComponent(type);
  if (!def) return null;
  return Object.fromEntries(Object.entries(def.params).map(([key, spec]) => [key, spec.default]));
}

export function normalizeSceneComponent(type, params = {}) {
  const def = getSceneComponent(type);
  if (!def) return { ok: false, issues: [`未知构件：${String(type)}`] };
  if (typeof type !== "string" || !type.trim()) {
    return { ok: false, issues: ["构件类型无效"] };
  }
  if (params == null) params = {};
  if (typeof params !== "object" || Array.isArray(params)) {
    return { ok: false, issues: ["构件参数必须是对象"] };
  }
  const issues = [];
  const normalized = {};
  for (const key of Object.keys(params)) {
    if (!Object.hasOwn(def.params, key)) issues.push(`构件 ${type} 不支持参数 ${key}`);
  }
  for (const [key, spec] of Object.entries(def.params)) {
    const value = Object.hasOwn(params, key) ? params[key] : spec.default;
    if (spec.type === "int") {
      if (!Number.isInteger(value) || value < spec.min || value > spec.max) {
        issues.push(`构件 ${type} 的参数 ${key} 必须是 ${spec.min}–${spec.max} 的整数`);
        continue;
      }
      normalized[key] = value;
    } else if (spec.type === "enum") {
      if (!spec.values.includes(value)) {
        issues.push(`构件 ${type} 的参数 ${key} 必须是 ${spec.values.join(" / ")}`);
        continue;
      }
      normalized[key] = value;
    } else {
      issues.push(`构件 ${type} 的参数 ${key} 规格无效`);
    }
  }
  return {
    ok: issues.length === 0,
    issues,
    component: issues.length === 0 ? { type, params: normalized } : undefined,
    size: [...def.defaultSize],
  };
}
