import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createNode } from "../../js/board-graph.js";
import { MEDIA_FIELDS } from "../../js/persistence.js";
import { studioAdapter } from "../../js/engines.js";
import {
  WORKFLOW_GROUPS,
  applyWorkflowRefs,
  payloadWorkflowForNode,
  validateWorkflowRefs,
  workflowForKind,
  workflowForNode,
  workflowForPayload,
  workflowForRestore,
  workflowHint,
  workflowMediaFields,
  workflowMissingField,
  workflowPayloadFields,
  workflowRestoreStripFields,
  workflowTitle,
  workflowValues,
} from "../../js/workflows.js";

const sourceOf = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

function videoNode(p = {}, links = []) {
  return { ...createNode("video", 0, 0, links, () => "v"), p };
}

test("official workflow labels, titles and reference capacities", () => {
  const video = workflowForKind("video");
  assert.deepEqual(
    video.workflows.map((item) => item.label),
    ["文生 / 单图", "多参合拍", "首尾帧", "局部重绘", "故事板", "视频续写", "无损配音", "场景参考（首尾帧+视频）"],
  );
  const defaultVideo = videoNode();
  assert.equal(workflowTitle(defaultVideo), "Tela 视频（文生 / 单图）");
  assert.match(workflowHint(defaultVideo), /1 图/);
  const extend = videoNode({ video_submode: "extend" });
  assert.equal(workflowTitle(extend), "Tela 视频（视频续写）");
  assert.match(workflowHint(extend), /1 视频/);
  assert.equal(workflowTitle({ k: "mie", p: {} }), "Mie 预览抽卡（低清预览）");
  assert.equal(workflowTitle({ k: "hd", p: {} }), "Mie 高清重建（二采）");
  assert.ok(WORKFLOW_GROUPS.some((group) => group.id === "mie"));
});

test("标题、容量文案与参数枚举都来自同一张工作流表", () => {
  const seen = new Set();
  for (const group of WORKFLOW_GROUPS) {
    for (const workflow of group.workflows) {
      const key = `${group.id}/${workflow.id}`;
      assert.equal(seen.has(key), false, `重复工作流 ${key}`);
      seen.add(key);
      assert.ok(workflow.label && workflow.title && workflow.accepts, key);
      const node = { k: workflow.kind, p: { [String(group.param)]: workflow.value } };
      assert.equal(workflowTitle(node), workflow.title, key);
      assert.equal(workflowHint(node), workflow.accepts, key);
      if (group.param) assert.ok(workflowValues(group.param).includes(workflow.value), key);
    }
    if (group.param) {
      assert.deepEqual(
        workflowValues(group.param),
        group.workflows.map((workflow) => workflow.value),
        group.id,
      );
    }
  }
  assert.deepEqual(workflowValues("video_submode"), [
    "standard",
    "multiref",
    "fl2va",
    "inpaint",
    "shots",
    "extend",
    "dub",
    "scene_ref",
  ]);
  assert.deepEqual(workflowValues("image_submode"), ["standard", "inpaint"]);
  assert.deepEqual(workflowValues("missing_param"), []);
});

test("payload 映射、参考校验与复原字段都由工作流定义驱动", () => {
  const custom = {
    id: "custom",
    kind: "video",
    value: "custom",
    label: "自定义",
    title: "Tela 视频（自定义）",
    accepts: "可接 3 图",
    refs: { source: "images", fields: [["main_image", 0]], rest: { field: "extra_images", from: 1 } },
    requires: [{ fields: ["main_image"], message: "需要主图" }],
    limits: [{ source: "images", max: 3, message: "最多 3 张" }],
    restore: true,
    restoreGuard: null,
  };
  const refs = { all: ["a.png", "b.png", "clip.mp4"], images: ["a.png", "b.png"], videos: ["clip.mp4"] };
  const payload = applyWorkflowRefs({}, custom, refs);
  assert.deepEqual(payload, { main_image: "a.png", extra_images: ["b.png"] });
  assert.deepEqual(workflowPayloadFields(custom), ["main_image", "extra_images"]);
  assert.equal(validateWorkflowRefs(custom, {}, { all: 0, images: 0 }), "需要主图");
  assert.equal(validateWorkflowRefs(custom, payload, { all: 4, images: 4 }), "最多 3 张");
  assert.equal(validateWorkflowRefs(custom, payload, { all: 3, images: 2 }), null);

  const inpaint = workflowForKind("image").workflows.find((item) => item.value === "inpaint");
  assert.deepEqual(
    applyWorkflowRefs({}, inpaint, {
      all: ["o.png", "m.png", "x.png"],
      images: ["o.png", "m.png", "x.png"],
      videos: [],
    }),
    { canvas_path: "o.png", mask_path: "m.png", ref_images: ["x.png"] },
  );
  assert.equal(validateWorkflowRefs(inpaint, {}, {}), "局部重绘需要先接入待修改的原图");
});

test("媒体字段白名单与历史复原范围从工作流定义派生", () => {
  assert.deepEqual(workflowMediaFields(), [
    "ref_image",
    "ref_items",
    "first_frame",
    "last_frame",
    "canvas_path",
    "mask_path",
    "extend_clip",
    "dub_video",
    "ref_images",
  ]);

  assert.equal(workflowForRestore("").value, "standard");
  assert.equal(workflowForRestore("dub").value, "dub");
  assert.equal(workflowForRestore("inpaint"), null);
  assert.equal(workflowForRestore("shots"), null);
  assert.equal(workflowForRestore("ref2va"), null);
  assert.deepEqual(workflowPayloadFields(workflowForRestore("fl2va")), ["first_frame", "last_frame"]);
  assert.deepEqual(workflowPayloadFields(workflowForRestore("multiref")), ["ref_items"]);
  assert.deepEqual(workflowRestoreStripFields(), [
    "ref_image",
    "ref_items",
    "first_frame",
    "last_frame",
    "extend_clip",
    "dub_video",
  ]);
  assert.equal(workflowForRestore("fl2va").restoreGuard.when, "last_frame");
});

test("未知或缺失的工作流值回退到展示的默认值", () => {
  assert.equal(payloadWorkflowForNode({ k: "video", p: {} }).value, "standard");
  assert.equal(payloadWorkflowForNode({ k: "video", p: { video_submode: "ref2va" } }).value, "standard");
  assert.equal(payloadWorkflowForNode({ k: "video", p: { video_submode: "extend" } }).value, "extend");
  assert.equal(payloadWorkflowForNode({ k: "image", p: {} }).value, "standard");
  assert.equal(workflowForNode({ k: "video", p: {} }).value, "standard");
  assert.equal(workflowForNode({ k: "video", p: {} }).value, payloadWorkflowForNode({ k: "video", p: {} }).value);
  assert.equal(workflowForPayload("video", { video_submode: "dub" }).value, "dub");
  assert.equal(workflowForPayload("video", {}), null);
  assert.equal(workflowForPayload("image", { image_submode: "inpaint" }).value, "inpaint");
  assert.equal(payloadWorkflowForNode({ k: "mie", p: {} }).kind, "mie");
  assert.equal(payloadWorkflowForNode({ k: "hd", p: {} }).kind, "hd");
  assert.equal(workflowForPayload("mie", {}).kind, "mie");
  assert.equal(workflowForPayload("hd", {}).kind, "hd");
  assert.equal(workflowForPayload("seedvr", {}), null);
  assert.equal(payloadWorkflowForNode({ k: "seedvr", p: {} }), null);
});

test("缺字段可以定位到具体输入", () => {
  const fl2va = workflowForKind("video").workflows.find((item) => item.value === "fl2va");
  assert.equal(workflowMissingField(fl2va, {}), "first_frame");
  assert.equal(workflowMissingField(fl2va, { first_frame: "a.png" }), null);
  const inpaint = workflowForKind("image").workflows.find((item) => item.value === "inpaint");
  assert.equal(workflowMissingField(inpaint, {}), "canvas_path");
  assert.equal(workflowMissingField(workflowForKind("video").workflows[0], {}), null);
});

test("媒体字段白名单覆盖工作流字段，存档与暂存共用一张表", () => {
  for (const field of workflowMediaFields()) assert.ok(MEDIA_FIELDS.includes(field), field);
  assert.equal(MEDIA_FIELDS.length, 16);
  assert.equal(new Set(MEDIA_FIELDS).size, 16);
});

test("Studio payload maps linked media to each video workflow", () => {
  const nodes = {
    clip: { id: "clip", k: "file", path: "E:/out/clip.mp4" },
    pic: { id: "pic", k: "file", path: "E:/out/frame.png" },
  };
  const get = (id) => nodes[id];
  const extend = videoNode({ video_submode: "extend", prompt: "续写" }, ["clip"]);
  assert.equal(studioAdapter.buildInput(extend, get).extend_clip, "E:/out/clip.mp4");
  const dub = videoNode({ video_submode: "dub", prompt: "配音" }, ["clip"]);
  assert.equal(studioAdapter.buildInput(dub, get).dub_video, "E:/out/clip.mp4");
  const single = videoNode({ video_submode: "standard", prompt: "文生" }, ["pic"]);
  const payload = studioAdapter.buildInput(single, get);
  assert.equal(payload.ref_image, "E:/out/frame.png");
  assert.equal(payload.video_submode, "standard");
  assert.equal(payload.ref_items, undefined);
  const multi = videoNode({ video_submode: "multiref", prompt: "多参" }, ["pic"]);
  assert.equal(studioAdapter.buildInput(multi, get).video_submode, "multiref");
  // 没有写入工作流字段的旧卡：显示什么就提交什么
  const legacy = videoNode({ prompt: "旧卡" }, ["pic"]);
  const legacyPayload = studioAdapter.buildInput(legacy, get);
  assert.equal(legacyPayload.video_submode, "standard");
  assert.equal(legacyPayload.ref_image, "E:/out/frame.png");
});

test("dub/extend and image inpaint validate their required inputs", () => {
  const empty = { id: "v", k: "video", links: [], p: { video_submode: "dub", prompt: "x" } };
  assert.match(studioAdapter.validate(empty, { prompt: "x", video_submode: "dub" }, () => undefined), /待配音/);
  const extend = { id: "v", k: "video", links: [], p: { video_submode: "extend", prompt: "x" } };
  assert.match(studioAdapter.validate(extend, { prompt: "x", video_submode: "extend" }, () => undefined), /续写/);
  const image = { id: "i", k: "image", links: [], p: { image_submode: "inpaint", prompt: "x" } };
  assert.match(studioAdapter.validate(image, { prompt: "x", image_submode: "inpaint" }, () => undefined), /原图/);
  const twoImages = {
    id: "v",
    k: "video",
    links: ["a", "b"],
    p: { video_submode: "standard", prompt: "x" },
  };
  const nodes = { a: { id: "a", k: "file", path: "a.png" }, b: { id: "b", k: "file", path: "b.png" } };
  assert.match(
    studioAdapter.validate(twoImages, { prompt: "x", video_submode: "standard" }, (id) => nodes[id]),
    /只接受 1 张/,
  );
});

test("新建生成节点写入默认工作流，缺字段可以定位", () => {
  assert.equal(createNode("video", 0, 0).p.video_submode, "standard");
  assert.equal(createNode("image", 0, 0).p.image_submode, "standard");
  const fl2va = workflowForKind("video").workflows.find((item) => item.value === "fl2va");
  assert.equal(workflowMissingField(fl2va, {}), "first_frame");
  assert.equal(workflowMissingField(fl2va, { first_frame: "a.png" }), null);
  const inpaint = workflowForKind("image").workflows.find((item) => item.value === "inpaint");
  assert.equal(workflowMissingField(inpaint, {}), "canvas_path");
  assert.equal(workflowMissingField(workflowForKind("video").workflows[0], {}), null);
});

test("画布、引擎、存档、属性栏与编辑卡都从单一来源读取工作流", () => {
  for (const file of ["js/board-graph.js", "js/engines.js", "js/persistence.js", "js/inspector.js", "js/app.js", "js/job-lifecycle.js"]) {
    assert.match(sourceOf(file), /from "\.\/workflows\.js"/, file);
  }
  assert.match(sourceOf("js/inspector.js"), /workflowValues\("video_submode"\)/);
  assert.match(sourceOf("js/engines.js"), /applyWorkflowRefs/);
  assert.match(sourceOf("js/engines.js"), /validateWorkflowRefs/);
  assert.match(sourceOf("js/persistence.js"), /workflowMediaFields/);
  const app = sourceOf("js/app.js");
  assert.match(app, /workflowTitle\(n\)/);
  assert.match(app, /workflowRestore/);
  assert.match(app, /markValidation/);
});
