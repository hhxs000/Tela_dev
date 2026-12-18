// Lightweight browser preview for editable Blender scenes. This is deliberately
// a schematic perspective renderer: Blender remains the authoritative renderer.

import { easeSceneTime, lerpVec3 } from "./scene-doc.js";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};

function imageReady(image) {
  return Boolean(image && image.complete !== false && (image.naturalWidth === undefined || image.naturalWidth > 0));
}

function quadFromBillboard(object, basisVectors) {
  const [cx, cy, cz] = object.center;
  const halfW = object.size[0] / 2;
  const halfH = object.size[2] / 2;
  const { right, up } = basisVectors;
  const point = (u, v) => [
    cx + right[0] * u + up[0] * v,
    cy + right[1] * u + up[1] * v,
    cz + right[2] * u + up[2] * v,
  ];
  return [point(-halfW, halfH), point(halfW, halfH), point(halfW, -halfH), point(-halfW, -halfH)];
}

function paintImageQuad(ctx, image, quad) {
  const [tl, tr, , bl] = quad;
  ctx.save();
  ctx.beginPath();
  quad.forEach((pt) => ctx.lineTo(pt[0], pt[1]));
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(tr[0] - tl[0], tr[1] - tl[1], bl[0] - tl[0], bl[1] - tl[1], tl[0], tl[1]);
  ctx.drawImage(image, 0, 0, 1, 1);
  ctx.restore();
}

export function cameraPoseAt(doc, t = 0) {
  const camera = doc?.camera;
  if (!camera) return { position: [8, -12, 8], target: [0, 0, 1] };
  const eased = easeSceneTime(t, camera.easing);
  return {
    position: lerpVec3(camera.start.position, camera.end.position, eased),
    target: lerpVec3(camera.start.target, camera.end.target, eased),
  };
}

export function sceneObjectPoseAt(object, t = 0) {
  const base = { center: Array.isArray(object?.center) ? [...object.center] : [0, 0, 0], yaw: Number(object?.yaw) || 0 };
  if (!object?.motion) return base;
  const eased = easeSceneTime(t, object.motion.easing);
  return {
    center: lerpVec3(object.motion.start.center, object.motion.end.center, eased),
    yaw: object.motion.start.yaw + (object.motion.end.yaw - object.motion.start.yaw) * eased,
  };
}

function basis(pose) {
  const forward = norm(sub(pose.target, pose.position));
  let right = norm(cross(forward, [0, 0, 1]));
  if (!Number.isFinite(right[0]) || Math.hypot(...right) < 1e-6) right = [1, 0, 0];
  const up = norm(cross(right, forward));
  return { forward, right, up };
}

export function projectScenePoint(point, pose, lensMm, width, height) {
  const { forward, right, up } = basis(pose);
  const d = sub(point, pose.position);
  const depth = dot(d, forward);
  if (depth <= 0.05) return null;
  const f = (Math.max(1, Number(lensMm) || 35) / 36) * width;
  return [width / 2 + (f * dot(d, right)) / depth, height / 2 - (f * dot(d, up)) / depth];
}

function rgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex));
  if (!m) return [140, 150, 160];
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shade(color, factor) {
  const [r, g, b] = rgb(color);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * factor)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

function yawBox(box, object) {
  const [x, y, z, w, d, h] = box;
  const yaw = ((Number(object.yaw) || 0) * Math.PI) / 180;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return Array.from({ length: 8 }, (_, i) => {
    const dx = (i & 1 ? 0.5 : -0.5) * w;
    const dy = (i & 2 ? 0.5 : -0.5) * d;
    const dz = (i & 4 ? 0.5 : -0.5) * h;
    return [x + dx * c - dy * s, y + dx * s + dy * c, z + dz];
  });
}

function previewParts(object) {
  const [x, y, z] = object.center;
  const [w, d, h] = object.size;
  if (object.shape === "mannequin") {
    const bottom = z - h / 2;
    return [
      [x, y, bottom + h * 0.88, w * 0.45, d * 0.45, h * 0.22],
      [x, y, bottom + h * 0.58, w, d, h * 0.42],
      [x, y, bottom + h * 0.23, w * 0.72, d * 0.72, h * 0.46],
    ];
  }
  if (object.shape === "cylinder") {
    // A box silhouette placed inside the cylinder bounds still communicates scale
    // and position in the fast preview; Blender renders the real cylinder.
    return [[x, y, z, w * 0.92, d * 0.92, h]];
  }
  return [[x, y, z, w, d, h]];
}

const FACES = [
  [0, 1, 3, 2],
  [0, 1, 5, 4],
  [2, 3, 7, 6],
  [0, 2, 6, 4],
  [1, 3, 7, 5],
  [4, 5, 7, 6],
];
const FACE_SHADE = [0.82, 0.9, 0.9, 1, 1, 0.72];

export function paintSceneCanvas(canvas, doc, t = 0, options = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.width || 400;
  const height = canvas.height || 232;
  const pose = cameraPoseAt(doc, t);
  const lens = doc?.camera?.lens_mm ?? 35;
  const viewBasis = basis(pose);
  const images = options.images || {};
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#e9e6de";
  ctx.fillRect(0, 0, width, height);
  const backplate = doc?.backplate?.refId ? images[doc.backplate.refId] : null;
  if (imageReady(backplate)) {
    ctx.drawImage(backplate, 0, 0, width, height);
  }
  const faces = [];
  for (const object of doc?.objects || []) {
    const poseAt = sceneObjectPoseAt(object, t);
    const moving = { ...object, center: poseAt.center, yaw: poseAt.yaw };
    if (moving.shape === "billboard") {
      const image = images[moving.imageRef];
      if (imageReady(image)) {
        const quad = quadFromBillboard(moving, viewBasis);
        const projected = quad.map((pt) => projectScenePoint(pt, pose, lens, width, height));
        if (projected.every((pt) => pt)) {
          const depth = Math.hypot(...sub(moving.center, pose.position));
          faces.push({ kind: "image", image, p: projected, depth });
          continue;
        }
      }
    }
    for (const box of previewParts(moving)) {
      const pts = yawBox(box, moving);
      for (let i = 0; i < FACES.length; i++) {
        const p = FACES[i].map((j) => pts[j]);
        const projected = p.map((pt) => projectScenePoint(pt, pose, lens, width, height));
        if (projected.some((pt) => !pt)) continue;
        const center = p.reduce(
          (sum, pt) => [sum[0] + pt[0] / 4, sum[1] + pt[1] / 4, sum[2] + pt[2] / 4],
          [0, 0, 0],
        );
        const depth = Math.hypot(...sub(center, pose.position));
        faces.push({ p: projected, depth, color: shade(object.color, FACE_SHADE[i]) });
      }
    }
  }
  faces.sort((a, b) => b.depth - a.depth);
  for (const face of faces) {
    if (face.kind === "image") {
      paintImageQuad(ctx, face.image, face.p);
      continue;
    }
    ctx.beginPath();
    face.p.forEach((pt) => ctx.lineTo(pt[0], pt[1]));
    ctx.closePath();
    ctx.fillStyle = face.color;
    ctx.fill();
    ctx.strokeStyle = "rgba(40,40,40,.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}
