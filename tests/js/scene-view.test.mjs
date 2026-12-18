import test from "node:test";
import assert from "node:assert/strict";

import { defaultSceneDoc } from "../../js/scene-doc.js";
import { cameraPoseAt, projectScenePoint, sceneObjectPoseAt } from "../../js/scene-view.js";

test("cameraPoseAt 端点精确，缓动使用 smoothstep", () => {
  const doc = defaultSceneDoc();
  doc.camera.easing = "ease_in_out";
  assert.deepEqual(cameraPoseAt(doc, 0).position, doc.camera.start.position);
  assert.deepEqual(cameraPoseAt(doc, 1).target, doc.camera.end.target);
  const mid = cameraPoseAt(doc, 0.25);
  const ease = 0.25 * 0.25 * (3 - 2 * 0.25);
  const expected =
    doc.camera.start.position[0] +
    (doc.camera.end.position[0] - doc.camera.start.position[0]) * ease;
  assert.ok(Math.abs(mid.position[0] - expected) < 1e-9);
});

test("projectScenePoint 将目标点放在中心，相机后方返回 null", () => {
  const pose = { position: [0, -5, 1], target: [0, 0, 1] };
  const p = projectScenePoint([0, 0, 1], pose, 35, 400, 232);
  assert.ok(p && Math.abs(p[0] - 200) < 1e-6 && Math.abs(p[1] - 116) < 1e-6);
  assert.equal(projectScenePoint([0, -10, 1], pose, 35, 400, 232), null);
});

test("线性缓动在四分之一处线性插值", () => {
  const doc = defaultSceneDoc();
  doc.camera.easing = "linear";
  const mid = cameraPoseAt(doc, 0.25);
  const expected =
    doc.camera.start.position[1] +
    (doc.camera.end.position[1] - doc.camera.start.position[1]) * 0.25;
  assert.ok(Math.abs(mid.position[1] - expected) < 1e-9);
});

test("人物整体走位用同一套缓动插值起止位置和朝向", () => {
  const object = {
    center: [0, 0, 0.85],
    yaw: 0,
    motion: {
      start: { center: [-2, 0, 0.85], yaw: 0 },
      end: { center: [2, 0, 0.85], yaw: 90 },
      easing: "linear",
    },
  };
  const start = sceneObjectPoseAt(object, 0);
  const mid = sceneObjectPoseAt(object, 0.25);
  const end = sceneObjectPoseAt(object, 1);
  assert.deepEqual(start.center, [-2, 0, 0.85]);
  assert.ok(Math.abs(mid.center[0] - (-1)) < 1e-9);
  assert.ok(Math.abs(mid.yaw - 22.5) < 1e-9);
  assert.deepEqual(end.center, [2, 0, 0.85]);
  assert.equal(end.yaw, 90);
  assert.deepEqual(sceneObjectPoseAt({ center: [1, 2, 3], yaw: 7 }, 0.5), { center: [1, 2, 3], yaw: 7 });
});
