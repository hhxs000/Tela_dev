import test from "node:test";
import assert from "node:assert/strict";

import {
  SCENE_VERSION,
  applyCameraPreset,
  boxesFromSceneDoc,
  defaultSceneDoc,
  parseSceneLayoutAnswer,
  sceneDocFromNode,
  sceneShotForTarget,
  validateSceneDoc,
} from "../../js/scene-doc.js";

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("旧 boxes 场景迁移为 v3，包围盒可无损回写", () => {
  const boxes = [
    [0, 0, -0.1, 10, 8, 0.2],
    [-3, 1, 1.5, 2, 3, 3],
  ];
  const doc = sceneDocFromNode({ boxes, angle: 35 });
  assert.equal(SCENE_VERSION, 3);
  assert.equal(doc.version, 3);
  assert.equal(doc.objects.length, 2);
  assert.deepEqual(doc.objects[0].center, [0, 0, -0.1]);
  assert.deepEqual(doc.objects[0].size, [10, 8, 0.2]);
  assert.deepEqual(boxesFromSceneDoc(doc), boxes);
});

test("无 boxes 的旧节点从默认体块生成文档", () => {
  const doc = sceneDocFromNode({});
  assert.equal(doc.version, 3);
  assert.ok(doc.objects.length >= 1);
  assert.ok(validateSceneDoc(doc).ok);
});

test("v2 sceneDoc 读取迁移为 v3，对象与相机逐字段不变", () => {
  const v3 = defaultSceneDoc();
  const legacy = structuredClone(v3);
  legacy.version = 2;
  const before = structuredClone(legacy);
  const checked = validateSceneDoc(legacy);
  assert.equal(checked.ok, true);
  assert.equal(checked.doc.version, 3);
  assert.deepEqual(checked.doc.objects, before.objects);
  assert.deepEqual(checked.doc.camera, before.camera);
  const fromNode = sceneDocFromNode({ sceneDoc: legacy });
  assert.equal(fromNode.version, 3);
  assert.deepEqual(fromNode.objects, before.objects);
  assert.deepEqual(fromNode.camera, before.camera);
  assert.equal(validateSceneDoc({ ...legacy, version: 1 }).ok, false);
});

test("SceneDoc v3 接受参考图并校验角色、唯一性与配额", () => {
  const doc = defaultSceneDoc();
  doc.references = [
    { id: "ref_scene", kind: "scene", label: "场景图", fileNodeId: "f1", sendToVideo: false },
    { id: "ref_char", kind: "character", label: "小林", fileNodeId: "f2", sendToVideo: true },
    { id: "ref_sketch", kind: "sketch", label: "手绘草图", fileNodeId: "f3", sendToVideo: false },
  ];
  const checked = validateSceneDoc(doc);
  assert.equal(checked.ok, true, checked.issues?.join("; "));
  assert.equal(checked.doc.references.length, 3);
  const badKind = structuredClone(doc);
  badKind.references[0].kind = "poster";
  assert.equal(validateSceneDoc(badKind).ok, false);
  const duplicate = structuredClone(doc);
  duplicate.references[1].fileNodeId = "f1";
  assert.equal(validateSceneDoc(duplicate).ok, false);
  const noSend = structuredClone(doc);
  delete noSend.references[0].sendToVideo;
  assert.equal(validateSceneDoc(noSend).ok, false);
  const tooManyScenes = structuredClone(doc);
  tooManyScenes.references.push({ id: "ref_scene2", kind: "scene", label: "另一张", fileNodeId: "f4", sendToVideo: false });
  assert.equal(validateSceneDoc(tooManyScenes).ok, false);
  const tooManyPeople = structuredClone(doc);
  for (let i = 0; i < 6; i++) {
    tooManyPeople.references.push({ id: `ref_p${i}`, kind: "character", label: `角色${i}`, fileNodeId: `fp${i}`, sendToVideo: true });
  }
  assert.equal(validateSceneDoc(tooManyPeople).ok, false);
});

test("SceneDoc v3 校验背景板与人物立牌的参考类型", () => {
  const doc = defaultSceneDoc();
  doc.references = [
    { id: "ref_scene", kind: "scene", label: "场景图", fileNodeId: "f1", sendToVideo: false },
    { id: "ref_char", kind: "character", label: "小林", fileNodeId: "f2", sendToVideo: true },
  ];
  doc.backplate = { refId: "ref_scene" };
  doc.objects.push({
    id: "bill", name: "立牌 小林", role: "mannequin", shape: "billboard",
    center: [0, 0, 0.85], size: [0.6, 0.05, 1.7], yaw: 0, color: "#7fb0d0", imageRef: "ref_char",
  });
  const checked = validateSceneDoc(doc);
  assert.equal(checked.ok, true, checked.issues?.join("; "));
  assert.deepEqual(checked.doc.backplate, { refId: "ref_scene" });
  assert.equal(checked.doc.objects.at(-1).imageRef, "ref_char");
  const badBack = structuredClone(doc);
  badBack.backplate.refId = "ref_char";
  assert.equal(validateSceneDoc(badBack).ok, false);
  const badBoard = structuredClone(doc);
  badBoard.objects.at(-1).imageRef = "ref_scene";
  assert.equal(validateSceneDoc(badBoard).ok, false);
  const noRef = structuredClone(doc);
  noRef.objects.at(-1).imageRef = "missing";
  assert.equal(validateSceneDoc(noRef).ok, false);
  const badRole = structuredClone(doc);
  badRole.objects.at(-1).role = "prop";
  assert.equal(validateSceneDoc(badRole).ok, false);
});

test("SceneDoc v3 人物走位接受两端整体位姿并拒绝非人物/缺字段", () => {
  const doc = defaultSceneDoc();
  doc.objects.push({
    id: "hero", name: "人偶", role: "mannequin", shape: "mannequin",
    center: [0, 0, 0.85], size: [0.6, 0.45, 1.7], yaw: 0, color: "#7fb0d0",
    motion: {
      start: { center: [-2, 0, 0.85], yaw: 0 },
      end: { center: [2, 0, 0.85], yaw: 90 },
      easing: "ease_in_out",
    },
  });
  const checked = validateSceneDoc(doc);
  assert.equal(checked.ok, true, checked.issues?.join("; "));
  assert.deepEqual(checked.doc.objects.at(-1).motion.start.center, [-2, 0, 0.85]);
  const box = structuredClone(doc);
  box.objects.at(-1).role = "prop";
  box.objects.at(-1).shape = "box";
  assert.equal(validateSceneDoc(box).ok, false);
  const missing = structuredClone(doc);
  delete missing.objects.at(-1).motion.end;
  assert.equal(validateSceneDoc(missing).ok, false);
  const badEase = structuredClone(doc);
  badEase.objects.at(-1).motion.easing = "spring";
  assert.equal(validateSceneDoc(badEase).ok, false);
});

test("校验拒绝重复 ID、坏尺寸、非有限数、布尔与无效相机", () => {
  const base = defaultSceneDoc();
  const badSize = structuredClone(base);
  badSize.objects[0].size[0] = 0;
  assert.equal(validateSceneDoc(badSize).ok, false);
  const badNan = structuredClone(base);
  badNan.objects[0].size[0] = Number.NaN;
  assert.equal(validateSceneDoc(badNan).ok, false);
  const dup = structuredClone(base);
  dup.objects[1].id = dup.objects[0].id;
  assert.equal(validateSceneDoc(dup).ok, false);
  const bool = structuredClone(base);
  bool.objects[0].center[0] = true;
  assert.equal(validateSceneDoc(bool).ok, false);
  const badColor = structuredClone(base);
  badColor.objects[0].color = "red";
  assert.equal(validateSceneDoc(badColor).ok, false);
  const badCamera = structuredClone(base);
  badCamera.camera.end.position = [...badCamera.camera.end.target];
  assert.equal(validateSceneDoc(badCamera).ok, false);
  const badMannequin = structuredClone(base);
  badMannequin.objects[0].role = "mannequin";
  assert.equal(validateSceneDoc(badMannequin).ok, false);
});

test("相机预设改变终点，静止预设终点等于起点", () => {
  const doc = defaultSceneDoc();
  const still = applyCameraPreset(doc, "static");
  assert.deepEqual(still.camera.end, still.camera.start);
  assert.equal(still.camera.motion, "static");

  const pushed = applyCameraPreset(doc, "push_in");
  const d0 = distance(pushed.camera.start.position, pushed.camera.start.target);
  const d1 = distance(pushed.camera.end.position, pushed.camera.end.target);
  assert.ok(d1 < d0, "push_in 后相机应更靠近目标");
  assert.deepEqual(pushed.camera.start, doc.camera.start, "预设不应修改起点");
  assert.deepEqual(pushed.objects, doc.objects, "预设不应修改对象");
});

test("横移预设同时移动相机与目标，保持视角方向", () => {
  const doc = defaultSceneDoc();
  const truck = applyCameraPreset(doc, "truck_right");
  assert.notDeepEqual(truck.camera.end.position, doc.camera.start.position);
  assert.notDeepEqual(truck.camera.end.target, doc.camera.start.target);
  const before = doc.camera.start.target.map((v, i) => v - doc.camera.start.position[i]);
  const after = truck.camera.end.target.map((v, i) => v - truck.camera.end.position[i]);
  assert.ok(Math.abs(before[2] - after[2]) < 1e-9, "横移不改变高度差");
});

test("9:16 / 5 秒目标生成 24fps 540x960、120 帧镜头", () => {
  const { shot, issues } = sceneShotForTarget({ p: { seconds: 5, aspect: "9:16" } });
  assert.deepEqual(issues, []);
  assert.deepEqual(shot, { seconds: 5, fps: 24, width: 540, height: 960, frames: 120 });
});

test("无目标默认 5 秒 16:9，非法时长或画幅不入渲染", () => {
  const { shot, issues } = sceneShotForTarget(null);
  assert.deepEqual(issues, []);
  assert.deepEqual(shot, { seconds: 5, fps: 24, width: 960, height: 540, frames: 120 });
  assert.equal(sceneShotForTarget({ p: { seconds: 31 } }).shot, null);
  assert.equal(sceneShotForTarget({ p: { seconds: 5, aspect: "wide" } }).shot, null);
  assert.equal(sceneShotForTarget({ p: { seconds: 5, aspect: "9:16" } }).shot.width, 540);
});

test("解析带围栏的 AI 场景 JSON，并拒绝不合法结构", () => {
  const doc = defaultSceneDoc();
  const parsed = parseSceneLayoutAnswer(`好的：\n\`\`\`json\n${JSON.stringify(doc)}\n\`\`\``);
  assert.equal(parsed.version, 3);
  assert.equal(parsed.objects.length, doc.objects.length);
  assert.equal(parseSceneLayoutAnswer('{"objects":[{"id":"x"}],"camera":{}}'), null);
  assert.equal(parseSceneLayoutAnswer("not json"), null);
});

test("旧 AI boxes 数组可迁移成环境体块场景", () => {
  const doc = parseSceneLayoutAnswer("[[0,0,-0.1,10,8,0.2],[3,1,2,2,3,4]]", "街道");
  assert.equal(doc.objects.length, 2);
  assert.equal(doc.objects[1].role, "environment");
  assert.equal(doc.objects[1].shape, "box");
  assert.equal(parseSceneLayoutAnswer("[[250,0,0,1,1,1]]"), null);
});
