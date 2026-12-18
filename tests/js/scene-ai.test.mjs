import test from "node:test";
import assert from "node:assert/strict";

import {
  runSceneAi,
  sceneAiRefs,
  sceneContextText,
  sceneEditInstruction,
  scenePlanInstruction,
} from "../../js/scene-ai.js";
import { SCENE_COMPONENTS } from "../../js/scene-components.js";
import { compileScenePlan } from "../../js/scene-plan.js";

const SHOT = { seconds: 5, fps: 24, width: 960, height: 540, frames: 120 };

function plan() {
  return {
    version: 1,
    summary: "雨夜街道，一个人偶",
    archetype: "street",
    zones: [{ id: "ground", kind: "ground" }],
    focus: ["hero"],
    objects: [
      { id: "hero", name: "人偶", role: "mannequin", kind: "mannequin", placement: [{ type: "ground" }] },
      { id: "lamp", name: "路灯", role: "prop", kind: "component", component: { type: "streetlamp" }, placement: [{ type: "left_of", target: "hero", gap: 1 }] },
    ],
    camera: { shot: "wide", move: "static", subject: "hero", side: "front" },
  };
}

test("上下文文本汇总场景、故事和目标提示词；空上下文为空", () => {
  const text = sceneContextText({
    scene: { idea: "雨夜街道" },
    story: { idea: "女孩回家", cast: "小林｜黑发", scenes: "S1 街口", md: "镜头 1：远景" },
    target: { p: { seconds: 8, aspect: "9:16" } },
    prompt: "女孩缓慢走入画面",
  });
  for (const needle of ["雨夜街道", "女孩回家", "小林", "S1 街口", "镜头 1", "女孩缓慢走入画面", "9:16", "8 秒"]) {
    assert.ok(text.includes(needle), needle);
  }
  assert.equal(sceneContextText({ scene: { idea: "" } }), "");
});

test("提示词契约包含全部构件与关系，禁止自由坐标和地面对象", () => {
  const contract = scenePlanInstruction();
  for (const item of SCENE_COMPONENTS) assert.ok(contract.includes(item.id), item.id);
  for (const rel of ["ground", "against", "between", "row", "facing", "aligned_x"]) assert.ok(contract.includes(rel), rel);
  assert.match(contract, /绝不输出 center/);
  assert.match(contract, /不要输出地面/);
  assert.match(sceneEditInstruction(), /SceneEdit/);
});

test("runSceneAi 合法首答只调一次模型并返回候选文档", async () => {
  let calls = 0;
  const seenRefs = [];
  const out = await runSceneAi({
    mode: "generate",
    instruction: "雨夜街道",
    contextText: "雨夜街道",
    refs: [{ path: "x.png", note: "场景：雨夜" }],
    shot: SHOT,
    ask: async (_instruction, _text, refs) => {
      calls++;
      seenRefs.push(refs);
      return JSON.stringify(plan());
    },
  });
  assert.equal(out.ok, true, out.error);
  assert.equal(calls, 1);
  assert.equal(out.attempts, 1);
  assert.equal(out.doc.version, 3);
  assert.match(out.summary, /新增/);
  assert.deepEqual(seenRefs[0], [{ path: "x.png", note: "场景：雨夜" }]);
});

test("首次非法时最多修复一次，并带上前次问题", async () => {
  let calls = 0;
  const texts = [];
  const out = await runSceneAi({
    mode: "generate",
    instruction: "雨夜街道",
    contextText: "雨夜街道",
    shot: SHOT,
    ask: async (_instruction, text) => {
      calls++;
      texts.push(text);
      if (calls === 1) return "这不是 JSON";
      return JSON.stringify(plan());
    },
  });
  assert.equal(out.ok, true, out.error);
  assert.equal(calls, 2);
  assert.equal(out.attempts, 2);
  assert.match(texts[1], /修复任务/);
  assert.match(texts[1], /上一次输出/);
  assert.match(texts[1], /不是有效的 JSON/);
});

test("两次失败不返回文档；maxRepair=0 时只调一次", async () => {
  let calls = 0;
  const bad = await runSceneAi({
    mode: "generate", instruction: "x", contextText: "x", shot: SHOT,
    ask: async () => { calls++; return "not json"; },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.doc, undefined);
  assert.equal(bad.attempts, 2);
  assert.equal(calls, 2);
  assert.match(bad.error, /JSON/);

  calls = 0;
  const once = await runSceneAi({
    mode: "generate", instruction: "x", contextText: "x", shot: SHOT, maxRepair: 0,
    ask: async () => { calls++; return "not json"; },
  });
  assert.equal(once.ok, false);
  assert.equal(calls, 1);
});

test("revise 模式只应用补丁，保留未列出的对象", async () => {
  const base = compileScenePlan(plan(), { shot: SHOT }).doc;
  const out = await runSceneAi({
    mode: "revise",
    instruction: "把人偶加高一点",
    contextText: "雨夜街道",
    baseDoc: base,
    shot: SHOT,
    ask: async (_instruction, text) => {
      assert.match(text, /当前场景/);
      return JSON.stringify({
        version: 1,
        summary: "加高人偶",
        ops: [{ op: "update", id: "hero", changes: { size: [0.6, 0.45, 1.9] } }],
      });
    },
  });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.attempts, 1);
  assert.deepEqual(out.doc.objects.find((o) => o.id === "hero").size, [0.6, 0.45, 1.9]);
  assert.deepEqual(out.doc.objects.find((o) => o.id === "lamp"), base.objects.find((o) => o.id === "lamp"));
  assert.match(out.summary, /修改 1 个对象/);
});

test("模型异常转为失败对象，不抛到调用方", async () => {
  const out = await runSceneAi({
    mode: "generate", instruction: "x", contextText: "x", shot: SHOT,
    ask: async () => { throw Error("云端超时"); },
  });
  assert.equal(out.ok, false);
  assert.equal(out.doc, undefined);
  assert.equal(out.issues.at(-1).code, "model");
  assert.match(out.error, /云端超时/);
});

test("sceneAiRefs 保留 path/note 并限制帧数", () => {
  const refs = sceneAiRefs([
    { path: "a.png", sceneRefKind: "scene", sceneRefLabel: "场景" },
    { path: "b.png", sceneRefKind: "character", sceneRefLabel: "人物" },
    { path: "" },
  ]);
  assert.deepEqual(refs, [
    { path: "a.png", note: "scene：场景" },
    { path: "b.png", note: "character：人物" },
  ]);
});
