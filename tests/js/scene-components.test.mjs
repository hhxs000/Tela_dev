import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  SCENE_COMPONENTS,
  defaultSceneParams,
  getSceneComponent,
  normalizeSceneComponent,
} from "../../js/scene-components.js";
import {
  SCENE_ARCHETYPES,
  SCENE_RELATIONS,
  SCENE_SIZES,
  SCENE_STANDARDS_VERSION,
} from "../../js/scene-standards.js";
import { defaultSceneDoc, validateSceneDoc } from "../../js/scene-doc.js";

const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/scene-components.json", import.meta.url), "utf8"),
);

test("构件目录与共享 fixture 一致（10 个首批构件）", () => {
  assert.equal(SCENE_STANDARDS_VERSION, 1);
  assert.equal(SCENE_COMPONENTS.length, 10);
  assert.deepEqual(
    SCENE_COMPONENTS.map((item) => item.id),
    fixture.components.map((item) => item.id),
  );
  for (const expected of fixture.components) {
    const actual = getSceneComponent(expected.id);
    assert.ok(actual, expected.id);
    assert.deepEqual(actual.defaultSize, expected.defaultSize, `${expected.id} size`);
    assert.deepEqual(defaultSceneParams(expected.id), expected.defaultParams, `${expected.id} params`);
  }
});

test("场景规范包含尺寸、关系与原型", () => {
  assert.equal(SCENE_SIZES.person, 1.7);
  assert.equal(SCENE_SIZES.doorH, 2.1);
  for (const rel of ["ground", "against", "left_of", "right_of", "row", "facing"]) {
    assert.ok(SCENE_RELATIONS.includes(rel), rel);
  }
  for (const id of ["room", "street", "alley", "platform", "generic"]) {
    assert.ok(SCENE_ARCHETYPES[id], id);
  }
});

test("构件参数规范化会补默认值并拒绝非法参数", () => {
  const stairs = normalizeSceneComponent("stairs", {});
  assert.equal(stairs.ok, true);
  assert.deepEqual(stairs.component, { type: "stairs", params: { steps: 6 } });
  assert.deepEqual(stairs.size, [1.4, 2.2, 0.9]);
  assert.equal(normalizeSceneComponent("stairs", { steps: 3 }).ok, true);
  assert.equal(normalizeSceneComponent("stairs", { steps: 2 }).ok, false);
  assert.equal(normalizeSceneComponent("stairs", { steps: 13 }).ok, false);
  assert.equal(normalizeSceneComponent("stairs", { steps: 3.5 }).ok, false);
  assert.equal(normalizeSceneComponent("stairs", { steps: "6" }).ok, false);
  assert.equal(normalizeSceneComponent("stairs", { unknown: true }).ok, false);
  assert.equal(normalizeSceneComponent("unknown", {}).ok, false);
  assert.equal(normalizeSceneComponent("tree", { crown: "tall" }).ok, true);
  assert.equal(normalizeSceneComponent("tree", { crown: "flat" }).ok, false);
});

test("SceneDoc 接受合法 component 并归一 params，非法构件被拒", () => {
  const doc = defaultSceneDoc();
  doc.objects.push({
    id: "lamp",
    name: "路灯",
    role: "prop",
    shape: "component",
    component: { type: "streetlamp" },
    center: [2, 1, 2.25],
    size: [1.1, 0.4, 4.5],
    yaw: 0,
    color: "#c9a76a",
  });
  doc.objects.push({
    id: "steps",
    name: "楼梯",
    role: "environment",
    shape: "component",
    component: { type: "stairs", params: {} },
    center: [-3, 2, 0.45],
    size: [1.4, 2.2, 0.9],
    yaw: 0,
    color: "#b7826b",
  });
  const checked = validateSceneDoc(doc);
  assert.equal(checked.ok, true, checked.issues?.join("; "));
  assert.deepEqual(checked.doc.objects.at(-1).component, { type: "stairs", params: { steps: 6 } });

  const badType = structuredClone(doc);
  badType.objects.at(-1).component.type = "nope";
  assert.equal(validateSceneDoc(badType).ok, false);
  const badParam = structuredClone(doc);
  badParam.objects.at(-1).component.params = { steps: 99 };
  assert.equal(validateSceneDoc(badParam).ok, false);
  const missing = structuredClone(doc);
  delete missing.objects.at(-1).component;
  assert.equal(validateSceneDoc(missing).ok, false);
});
