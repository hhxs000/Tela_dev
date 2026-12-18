import test from "node:test";
import assert from "node:assert/strict";

import {
  applySceneEdit,
  compileScenePlan,
  sceneChangeSummary,
  sceneEditFromAnswer,
  scenePlanFromAnswer,
  validateSceneEdit,
  validateScenePlan,
} from "../../js/scene-plan.js";
import { validateSceneDoc } from "../../js/scene-doc.js";

const SHOT = { seconds: 5, fps: 24, width: 960, height: 540, frames: 120 };

function basePlan() {
  return {
    version: 1,
    summary: "雨夜街道，一个人偶和路灯长椅",
    archetype: "street",
    zones: [{ id: "ground", kind: "ground" }],
    focus: ["hero"],
    objects: [
      {
        id: "hero", name: "人偶", role: "mannequin", kind: "mannequin",
        size: [0.6, 0.45, 1.7], color: "#7fb0d0",
        placement: [{ type: "ground" }, { type: "facing", target: "camera" }],
      },
      {
        id: "lamp", name: "路灯", role: "prop", kind: "component",
        component: { type: "streetlamp" },
        placement: [{ type: "left_of", target: "hero", gap: 1 }],
      },
      {
        id: "bench", name: "长椅", role: "prop", kind: "component",
        component: { type: "bench", params: {} },
        placement: [{ type: "right_of", target: "hero", gap: 0.8 }],
      },
    ],
    camera: { shot: "wide", move: "static", subject: "hero", side: "front" },
  };
}

test("合法 ScenePlan 编译成确定性 v3 文档", () => {
  const plan = basePlan();
  const checked = validateScenePlan(plan);
  assert.equal(checked.ok, true, checked.issues?.map((i) => i.message).join("; "));
  const first = compileScenePlan(plan, { shot: SHOT });
  assert.equal(first.ok, true, first.issues?.map((i) => i.message).join("; "));
  const second = compileScenePlan(plan, { shot: SHOT });
  assert.equal(first.ok, true);
  assert.equal(JSON.stringify(first.doc), JSON.stringify(second.doc), "相同输入应输出相同文档");
  assert.equal(first.doc.version, 3);
  assert.ok(validateSceneDoc(first.doc).ok);
  const hero = first.doc.objects.find((o) => o.id === "hero");
  const lamp = first.doc.objects.find((o) => o.id === "lamp");
  const bench = first.doc.objects.find((o) => o.id === "bench");
  assert.ok(Math.abs(hero.center[2] - 0.85) < 1e-9, "落地的人偶中心为半高");
  assert.ok(lamp.center[0] < hero.center[0], "left_of 在左侧");
  assert.ok(bench.center[0] > hero.center[0], "right_of 在右侧");
  assert.deepEqual(bench.component.params, { slats: 3 });
  assert.ok(first.doc.objects.some((o) => o.id === "ground_plane" && o.name === "地面"), "自动地面");
});

test("关系求解：on、against、row 与 facing", () => {
  const plan = {
    version: 1, summary: "测试关系", archetype: "room",
    zones: [{ id: "back", kind: "back_wall" }],
    focus: ["table"],
    objects: [
      { id: "table", name: "桌台", role: "prop", kind: "component", component: { type: "table" }, placement: [{ type: "ground" }] },
      { id: "cup", name: "杯子", role: "prop", kind: "box", size: [0.3, 0.3, 0.2], placement: [{ type: "on", target: "table", offset: [0.1, 0] }] },
      { id: "wall", name: "墙", role: "environment", kind: "box", size: [6, 0.2, 3], placement: [{ type: "ground", slot: "back" }] },
      { id: "board", name: "牌子", role: "prop", kind: "box", size: [0.5, 0.1, 0.5], placement: [{ type: "against", target: "wall", side: "front", gap: 0.1 }] },
      { id: "prop1", name: "道具一", role: "prop", kind: "cylinder", size: [0.4, 0.4, 1], placement: [{ type: "row", target: "table", axis: "x", index: 0, gap: 0.5 }] },
      { id: "prop2", name: "道具二", role: "prop", kind: "cylinder", size: [0.4, 0.4, 1], placement: [{ type: "row", target: "table", axis: "x", index: 1, gap: 0.5 }] },
      { id: "prop3", name: "道具三", role: "prop", kind: "box", size: [0.4, 0.4, 1], placement: [{ type: "ground", slot: "front" }, { type: "facing", target: "table" }] },
    ],
    camera: { shot: "wide", move: "truck_right", subject: "table", side: "front" },
  };
  const out = compileScenePlan(plan, { shot: SHOT });
  assert.equal(out.ok, true, out.issues?.map((i) => i.message).join("; "));
  const obj = Object.fromEntries(out.doc.objects.map((o) => [o.id, o]));
  assert.ok(Math.abs(obj.cup.center[2] - (0.75 + 0.1)) < 1e-9, "on 放到桌面上");
  assert.ok(obj.board.center[1] < obj.wall.center[1], "against 在墙前");
  assert.ok(Math.abs(obj.board.center[1] - (obj.wall.center[1] - obj.wall.size[1] / 2 - 0.1 - obj.board.size[1] / 2)) < 1e-9);
  assert.ok(Math.abs(obj.prop2.center[0] - obj.prop1.center[0] - (obj.prop1.size[0] + 0.5)) < 1e-9, "row 间隔");
  assert.ok(Math.abs(obj.prop3.yaw) > 1, "facing 会转向目标");
});

test("ScenePlan 校验拒绝未知关系、未知构件、成环、重复 ID 和错误调色板", () => {
  const cases = [];
  let p = basePlan();
  p.objects[1].placement = [{ type: "near_left", target: "hero" }];
  cases.push([p, "relationUnknown"]);
  p = basePlan();
  p.objects[1].component.type = "nope";
  cases.push([p, "componentInvalid"]);
  p = basePlan();
  p.objects[1].color = "#123456";
  cases.push([p, "objectColor"]);
  p = basePlan();
  p.objects[1].id = "hero";
  cases.push([p, "objectDuplicate"]);
  p = basePlan();
  p.objects[1].placement = [{ type: "left_of", target: "bench" }];
  p.objects[2].placement = [{ type: "right_of", target: "lamp" }];
  cases.push([p, "layout"]);
  for (const [plan, code] of cases) {
    const out = compileScenePlan(plan, { shot: SHOT });
    assert.equal(out.ok, false, code);
    assert.ok(out.issues.some((i) => i.code === code), `${code}: ${JSON.stringify(out.issues)}`);
  }
  const badPrimary = basePlan();
  badPrimary.objects[0].placement.push({ type: "ground" });
  assert.equal(validateScenePlan(badPrimary).ok, false);
});

test("SceneEdit update 只改指定对象，未列出对象逐字节不变", () => {
  const base = compileScenePlan(basePlan(), { shot: SHOT }).doc;
  const baseSnapshot = JSON.stringify(base);
  const edit = {
    version: 1,
    summary: "把人偶放大一点",
    ops: [{ op: "update", id: "hero", changes: { size: [0.7, 0.5, 1.8] } }],
  };
  const out = applySceneEdit(base, edit, { shot: SHOT });
  assert.equal(out.ok, true, out.issues?.map((i) => i.message).join("; "));
  assert.equal(JSON.stringify(base), baseSnapshot, "原文档不被改写");
  const hero = out.doc.objects.find((o) => o.id === "hero");
  assert.deepEqual(hero.size, [0.7, 0.5, 1.8]);
  for (const id of ["lamp", "bench", "ground_plane"]) {
    assert.equal(
      JSON.stringify(out.doc.objects.find((o) => o.id === id)),
      JSON.stringify(base.objects.find((o) => o.id === id)),
      id,
    );
  }
  assert.equal(validateSceneEdit(edit).ok, true);
  const bad = structuredClone(edit);
  bad.ops[0].changes.center = [1, 2, 3];
  assert.equal(validateSceneEdit(bad).ok, false);
});

test("SceneEdit 支持 add、remove、set_camera 并生成变更摘要", () => {
  const base = compileScenePlan(basePlan(), { shot: SHOT }).doc;
  const edit = {
    version: 1,
    summary: "加一个箱子并删掉长椅，镜头推近",
    ops: [
      { op: "add", object: { id: "box1", name: "箱子", role: "prop", kind: "box", size: [0.5, 0.5, 0.5], placement: [{ type: "right_of", target: "hero", gap: 2 }] } },
      { op: "remove", id: "bench" },
      { op: "set_camera", camera: { shot: "medium", move: "push_in", subject: "hero", side: "front_right" } },
    ],
  };
  const out = applySceneEdit(base, edit, { shot: SHOT });
  assert.equal(out.ok, true, out.issues?.map((i) => i.message).join("; "));
  assert.ok(out.doc.objects.some((o) => o.id === "box1"));
  assert.equal(out.doc.objects.some((o) => o.id === "bench"), false);
  assert.notDeepEqual(out.doc.camera.start, base.camera.start);
  const summary = sceneChangeSummary(base, out.doc);
  assert.match(summary, /新增 1 个对象/);
  assert.match(summary, /删除 1 个对象/);
  assert.match(summary, /相机调整/);
  const missing = applySceneEdit(base, { version: 1, summary: "删不存在", ops: [{ op: "remove", id: "nope" }] }, { shot: SHOT });
  assert.equal(missing.ok, false);
  assert.equal(missing.doc, undefined);
});

test("回答解析容忍代码围栏并拒绝非 JSON", () => {
  const text = `好的：\n\`\`\`json\n${JSON.stringify(basePlan())}\n\`\`\``;
  const parsed = scenePlanFromAnswer(text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.plan.objects.length, 3);
  assert.equal(scenePlanFromAnswer("not json").ok, false);
  assert.equal(sceneEditFromAnswer("not json").ok, false);
});

test("SceneEdit set_motion 只给人物整体起止位姿，非法走位被拒", () => {
  const base = compileScenePlan(basePlan(), { shot: SHOT }).doc;
  const motion = {
    start: { center: [-1, 0, 0.85], yaw: 0 },
    end: { center: [1.5, 0.5, 0.85], yaw: 45 },
    easing: "ease_in_out",
  };
  const out = applySceneEdit(base, {
    version: 1, summary: "让人物走到右边",
    ops: [{ op: "set_motion", id: "hero", motion }],
  }, { shot: SHOT });
  assert.equal(out.ok, true, out.issues?.map((i) => i.message).join("; "));
  assert.deepEqual(out.doc.objects.find((o) => o.id === "hero").motion, motion);
  const bad = applySceneEdit(base, {
    version: 1, summary: "给路灯设走位",
    ops: [{ op: "set_motion", id: "lamp", motion }],
  }, { shot: SHOT });
  assert.equal(bad.ok, false);
  const badPose = applySceneEdit(base, {
    version: 1, summary: "缺终点",
    ops: [{ op: "set_motion", id: "hero", motion: { start: motion.start } }],
  }, { shot: SHOT });
  assert.equal(badPose.ok, false);
});
