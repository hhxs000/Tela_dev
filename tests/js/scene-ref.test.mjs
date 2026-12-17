import test from "node:test";
import assert from "node:assert/strict";

import { studioAdapter } from "../../js/engines.js";

function makeNodes(extraLinks = [], extraNodes = []) {
  const nodes = {
    p1: { id: "p1", k: "text", path: "", text: "雨夜街道中的镜头" },
    first: { id: "first", k: "file", path: "C:/场景/scene_0123456789_first.png", sceneRole: "first", sceneOwner: "sc" },
    last: { id: "last", k: "file", path: "C:/场景/scene_0123456789_last.png", sceneRole: "last", sceneOwner: "sc" },
    guide: { id: "guide", k: "file", path: "C:/场景/scene_0123456789_guide.mp4", sceneRole: "guide", sceneOwner: "sc" },
    v: {
      id: "v", k: "video", p: { video_submode: "scene_ref", seconds: 5, aspect: "16:9", mp: "0.5" },
      links: ["p1", "first", "last", "guide", ...extraLinks],
    },
  };
  for (const n of extraNodes) nodes[n.id] = n;
  return { nodes, get: (id) => nodes[id] };
}

test("scene_ref 映射为单镜 shots：首尾帧与引导视频各走正确字段", () => {
  const { nodes, get } = makeNodes();
  const payload = studioAdapter.buildInput(nodes.v, get);
  assert.equal(payload.video_submode, "shots");
  assert.deepEqual(payload.ref_items, ["C:/场景/scene_0123456789_guide.mp4"]);
  assert.equal(payload.first_frame, "C:/场景/scene_0123456789_first.png");
  assert.equal(payload.last_frame, "C:/场景/scene_0123456789_last.png");
  assert.deepEqual(payload.shots, [{ prompt: "雨夜街道中的镜头", seconds: 5 }]);
  assert.equal(payload.aspect, "16:9");
  assert.equal(payload.seconds, 5);
  assert.equal(studioAdapter.validate(nodes.v, payload, get), null);
});

test("scene_ref 缺首尾帧或 guide 时拒绝，不退回 fl2va", () => {
  for (const removed of ["first", "last", "guide", "p1"]) {
    const { nodes, get } = makeNodes();
    nodes.v.links = nodes.v.links.filter((id) => id !== removed);
    const payload = studioAdapter.buildInput(nodes.v, get);
    const message = studioAdapter.validate(nodes.v, payload, get);
    assert.ok(message, `${removed} 缺失应报错`);
    assert.notEqual(payload.video_submode === "fl2va", true);
  }
});

test("scene_ref 拒绝重复角色、混入其他文件或扩展名不匹配", () => {
  let { nodes, get } = makeNodes(
    ["other"],
    [{ id: "other", k: "file", path: "C:/other.png", sceneRole: "", sceneOwner: "" }],
  );
  assert.match(studioAdapter.validate(nodes.v, studioAdapter.buildInput(nodes.v, get), get) || "", /额外|只支持|参考/);

  ({ nodes, get } = makeNodes(
    ["guide2"],
    [{ id: "guide2", k: "file", path: "C:/more.mp4", sceneRole: "guide", sceneOwner: "sc" }],
  ));
  assert.match(studioAdapter.validate(nodes.v, studioAdapter.buildInput(nodes.v, get), get) || "", /重复|只能|一个/);

  ({ nodes, get } = makeNodes());
  nodes.first.path = "C:/wrong.mp4";
  const payload = studioAdapter.buildInput(nodes.v, get);
  assert.match(studioAdapter.validate(nodes.v, payload, get) || "", /首帧/);
});

test("scene_ref 不把首尾静帧塞进 ref_items，也不影响普通工作流", () => {
  const { nodes, get } = makeNodes();
  const payload = studioAdapter.buildInput(nodes.v, get);
  assert.equal(payload.ref_items.length, 1);
  assert.ok(!payload.ref_items.includes(payload.first_frame));
  const normal = { ...nodes.v, id: "normal", links: ["p1", "guide"], p: { video_submode: "multiref", seconds: 5, aspect: "16:9" } };
  const normalPayload = studioAdapter.buildInput(normal, get);
  assert.equal(normalPayload.video_submode, "multiref");
  assert.deepEqual(normalPayload.ref_items, ["C:/场景/scene_0123456789_guide.mp4"]);
});
