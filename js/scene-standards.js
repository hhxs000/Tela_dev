// Versioned scene standards shared by the scene planner, solver and UI.
// Values are deliberately plain data so they can be copied into the AI
// contract and mirrored by backend/scene_components.py without a build step.

export const SCENE_STANDARDS_VERSION = 1;

// Metres. Human and architectural dimensions are conventions, not magic
// limits: components and solver use them as defaults; explicit sizes may vary.
export const SCENE_SIZES = Object.freeze({
  person: 1.7,
  eye: 1.55,
  doorW: 0.9,
  doorH: 2.1,
  windowSill: 0.9,
  windowW: 1.2,
  windowH: 1.2,
  storey: 3.0,
  curb: 0.15,
  benchSeat: 0.45,
  streetlamp: 4.5,
});

export const SCENE_LIMITS = Object.freeze({
  objectsMax: 80,
  plannedObjectsMax: 40,
  zonesMax: 8,
  focusMax: 3,
  charactersMax: 3,
  sceneImagesMax: 1,
  sketchImagesMax: 1,
  characterImagesMax: 6,
  aiFramesMax: 12,
  repairRoundsMax: 1,
  videoExtraImagesMax: 9,
});

export const SCENE_PALETTE = Object.freeze({
  ground: "#8f9aa6",
  environment: "#8f9aa6",
  building: "#b7826b",
  buildingAlt: "#7f9db3",
  prop: "#c9a76a",
  mannequin: "#7fb0d0",
  foliage: "#7d9d86",
  vehicle: "#9b86b0",
});

export const SCENE_COLORS = Object.freeze([...new Set(Object.values(SCENE_PALETTE))].map((c) => c.toLowerCase()));

export const SCENE_RELATIONS = Object.freeze([
  "ground",
  "against",
  "on",
  "left_of",
  "right_of",
  "in_front_of",
  "behind",
  "near",
  "between",
  "aligned_x",
  "aligned_y",
  "same_depth",
  "row",
  "facing",
]);

export const SCENE_FACING = "−Y";

// Starting archetypes. `required` names components from scene-components.js;
// `zones` are hints consumed by the planner/solver, not fixed sets.
export const SCENE_ARCHETYPES = Object.freeze({
  room: {
    label: "房间",
    zones: ["floor", "back_wall", "left_wall", "right_wall", "interior"],
    required: ["door"],
    suggested: ["window", "table", "tree"],
    camera: { shot: "medium", move: "static", side: "front" },
  },
  street: {
    label: "街道",
    zones: ["ground", "road", "left_side", "right_side", "background"],
    required: ["streetlamp"],
    suggested: ["bench", "tree", "vehicle_simple"],
    camera: { shot: "wide", move: "truck_right", side: "front" },
  },
  alley: {
    label: "巷子",
    zones: ["ground", "left_side", "right_side", "background"],
    required: ["streetlamp"],
    suggested: ["door", "bench", "window"],
    camera: { shot: "wide", move: "push_in", side: "front" },
  },
  platform: {
    label: "站台",
    zones: ["ground", "platform_edge", "back", "overhead"],
    required: ["bench", "streetlamp"],
    suggested: ["railing", "door"],
    camera: { shot: "wide", move: "static", side: "front_right" },
  },
  generic: {
    label: "通用",
    zones: ["ground", "background"],
    required: [],
    suggested: ["streetlamp", "bench", "tree"],
    camera: { shot: "medium", move: "static", side: "front" },
  },
});
