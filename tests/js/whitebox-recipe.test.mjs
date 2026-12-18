import assert from "node:assert/strict";
import test from "node:test";

import {
  WHITEBOX_COLOR_PRESET,
  WHITEBOX_MODEL_PRESET,
  WHITEBOX_RECIPE,
  WHITEBOX_VIDEO_PRESET,
  buildWhiteboxColorBoard,
} from "../../js/whitebox-recipe.js";

function seqUid() {
  let n = 0;
  return () => `n${++n}`;
}

const FIXED_NOW = 1766030400000;
const refs = [
  { id: "asset_a", name: "room.png", path: "D:\\refs\\room.png", url: "/media/room.png" },
  { id: "asset_b", name: "girl.jpg", path: "D:\\refs\\girl.jpg", url: "/media/girl.jpg" },
];

test("recipe constants and presets match the frozen spec §5.3 values", () => {
  assert.equal(WHITEBOX_RECIPE, "whitebox_color_v1");
  assert.deepEqual(WHITEBOX_MODEL_PRESET, { aspect: "16:9" });
  assert.deepEqual(WHITEBOX_COLOR_PRESET, {
    image_submode: "inpaint",
    denoise: 0.95,
    megapixels: "custom",
    size: "640x352",
    aspect: "16:9",
    steps: 6,
    cfg: 1.0,
    lora: "auto",
    sampler: "auto",
    seed: 42,
    batch_count: 1,
  });
  assert.deepEqual(WHITEBOX_VIDEO_PRESET, {
    video_submode: "fl2va",
    seconds: 5,
    mp: "custom",
    size: "640x360",
    aspect: "16:9",
    seed: 42,
    audio_mode: "none",
    batch_count: 1,
  });
  // Video auto-resolution stays with the existing workflow (no pinned
  // checkpoint/LoRA/steps in the preset).
  for (const key of ["checkpoint", "lora", "steps"]) {
    assert.equal(key in WHITEBOX_VIDEO_PRESET, false, key);
  }
});

test("without references the board has exactly six nodes and the default chain links", () => {
  const board = buildWhiteboxColorBoard({ description: "女孩走到床边" }, { uid: seqUid(), now: () => FIXED_NOW });
  assert.equal(board.title.startsWith("白模出片 · "), true);
  assert.equal(board.artifacts.length, 0);
  assert.equal(board.z, 1);
  assert.equal(board.x, 0);
  assert.equal(board.y, 0);
  assert.deepEqual(
    board.nodes.map((node) => node.k),
    ["text", "whitebox", "text", "image", "text", "video"],
  );
  const [desc, model, colorPrompt, colorImage, videoPrompt, video] = board.nodes;
  const map = board.recipe.nodes;
  assert.equal(map.descId, desc.id);
  assert.equal(map.modelId, model.id);
  assert.equal(map.colorPromptId, colorPrompt.id);
  assert.equal(map.colorImageId, colorImage.id);
  assert.equal(map.videoPromptId, videoPrompt.id);
  assert.equal(map.videoId, video.id);
  assert.deepEqual(map.refIds, []);
  assert.deepEqual(new Set(board.nodes.map((node) => node.id)).size, 6);

  assert.equal(desc.text, "女孩走到床边");
  assert.equal(colorPrompt.text, "");
  assert.equal(videoPrompt.text, "");
  assert.match(colorPrompt.note || "", /建模后自动生成/);

  assert.deepEqual(model.p, { aspect: "16:9" });
  assert.deepEqual(colorImage.p, WHITEBOX_COLOR_PRESET);
  assert.deepEqual(video.p, WHITEBOX_VIDEO_PRESET);
  assert.deepEqual(model.links, [desc.id]);
  assert.deepEqual(colorImage.links, [colorPrompt.id]);
  assert.deepEqual(video.links, [colorImage.id, videoPrompt.id]);
  assert.deepEqual(desc.links, []);
  assert.deepEqual(colorPrompt.links, []);
  assert.deepEqual(videoPrompt.links, []);
  for (const node of [model, colorImage, video]) assert.equal("auto" in node, false);

  // No gray-model guide/mid/last/first artifact or raw reference is wired
  // into the default video chain before modeling succeeds.
  for (const link of video.links) {
    assert.notEqual(link, model.id);
    assert.notEqual(link, colorImage.id + "_first");
  }
  assert.equal(JSON.stringify(board.recipe.nodes).includes("first"), false);
});

test("references add one file node each and only connect to the modeling node", () => {
  const board = buildWhiteboxColorBoard(
    { description: "两个参考", refs },
    { uid: seqUid(), now: () => FIXED_NOW },
  );
  assert.equal(board.nodes.length, 8);
  const [desc, model, , colorImage, , video, refA, refB] = board.nodes;
  assert.deepEqual(
    board.nodes.map((node) => node.k),
    ["text", "whitebox", "text", "image", "text", "video", "file", "file"],
  );
  assert.equal(refA.x, 40);
  assert.notEqual(refA.y, refB.y);
  assert.equal(refA.path, "D:\\refs\\room.png");
  assert.equal(refA.url, "/media/room.png");
  assert.equal(refA.name, "room.png");
  assert.equal(refB.path, "D:\\refs\\girl.jpg");
  assert.equal(refA.k, "file");
  assert.deepEqual(refA.links, []);
  assert.deepEqual(refB.links, []);
  assert.deepEqual(model.links, [desc.id, refA.id, refB.id]);
  assert.deepEqual(board.recipe.nodes.refIds, [refA.id, refB.id]);
  assert.deepEqual(colorImage.links, [board.recipe.nodes.colorPromptId]);
  assert.deepEqual(video.links, [colorImage.id, board.recipe.nodes.videoPromptId]);
  assert.equal(video.links.includes(refA.id), false);
  assert.equal(video.links.includes(refB.id), false);
  assert.equal(colorImage.links.includes(refA.id), false);

  const one = buildWhiteboxColorBoard({ description: "一个参考", refs: [refs[0]] }, { uid: seqUid() });
  assert.equal(one.nodes.length, 7);
  assert.deepEqual(one.recipe.nodes.refIds, [one.nodes[6].id]);
  assert.deepEqual(one.nodes[1].links, [one.recipe.nodes.descId, one.nodes[6].id]);
});

test("recipe maps explicit node ids and stores immutable input copies", () => {
  const input = { description: "原始描述 A", refs: structuredClone(refs), width: 16 };
  const before = structuredClone(input);
  const board = buildWhiteboxColorBoard(input, { uid: seqUid(), now: () => FIXED_NOW });
  assert.deepEqual(input, before, "input not mutated");
  const recipe = board.recipe;
  assert.equal(recipe.version, 1);
  assert.equal(recipe.kind, "whitebox_color_v1");
  assert.equal(recipe.status, "queued");
  assert.equal(recipe.stage, "queued");
  assert.equal(recipe.error, "");
  assert.equal(recipe.finalReport, null);
  assert.match(recipe.id, /^[A-Za-z0-9_-]{1,80}$/);
  assert.equal(recipe.createdAt, new Date(FIXED_NOW).toISOString());
  assert.equal(recipe.inputs.description, input.description);
  assert.deepEqual(recipe.inputs.refAssets, refs);
  assert.notEqual(recipe.inputs.refAssets, input.refs);
  assert.notEqual(recipe.inputs.refAssets[0], input.refs[0]);
  assert.equal(board.title, "白模出片 · 原始描述 A");

  // Mutating the recipe's stored input copy and node presets does not affect
  // the caller's objects or the exported presets.
  recipe.inputs.refAssets[0].name = "mutated.png";
  assert.equal(input.refs[0].name, "room.png");
  board.nodes[3].p.denoise = 0.5;
  assert.equal(WHITEBOX_COLOR_PRESET.denoise, 0.95);
});

test("repeated builds never share links, params, refs or recipe state", () => {
  const first = buildWhiteboxColorBoard({ description: "同描述", refs }, { uid: seqUid() });
  const second = buildWhiteboxColorBoard({ description: "同描述", refs }, { uid: seqUid() });
  assert.notEqual(first, second);
  assert.notEqual(first.nodes, second.nodes);
  for (let i = 0; i < first.nodes.length; i++) {
    assert.notEqual(first.nodes[i], second.nodes[i], `node ${i}`);
    assert.notEqual(first.nodes[i].links, second.nodes[i].links, `links ${i}`);
    assert.notEqual(first.nodes[i].p, second.nodes[i].p, `p ${i}`);
  }
  assert.notEqual(first.recipe, second.recipe);
  assert.notEqual(first.recipe.nodes, second.recipe.nodes);
  assert.notEqual(first.recipe.nodes.refIds, second.recipe.nodes.refIds);
  assert.notEqual(first.recipe.inputs.refAssets, second.recipe.inputs.refAssets);

  first.nodes[3].p.seed = 7;
  first.nodes[1].links.push("tampered");
  first.recipe.nodes.refIds.push("tampered");
  first.recipe.inputs.refAssets[0].name = "changed";
  assert.equal(second.nodes[3].p.seed, 42);
  assert.equal(second.nodes[1].links.length, 3);
  assert.equal(second.recipe.nodes.refIds.length, 2);
  assert.equal(second.recipe.inputs.refAssets[0].name, "room.png");
});

test("title truncates description as plain single-line text and honours width/title options", () => {
  const description = `第一行\n<img src=x onerror="boom()"> ${"很长的描述".repeat(30)}`;
  const board = buildWhiteboxColorBoard({ description }, { uid: seqUid() });
  assert.equal(board.title.startsWith("白模出片 · "), true);
  assert.equal(board.title.includes("\n"), false);
  assert.ok(board.title.length < 40, String(board.title.length));
  assert.ok(board.title.endsWith("…"));
  assert.equal(board.title.includes("<img"), false, "description was truncated before the markup");
  assert.equal(typeof board.title, "string");

  const wider = buildWhiteboxColorBoard(
    { description: "abcdefghijklmnopqrstuvwxyz", width: 10 },
    { uid: seqUid() },
  );
  assert.equal(wider.title, "白模出片 · abcdefghij…");
  const custom = buildWhiteboxColorBoard({ description: "x" }, { uid: seqUid(), title: "自定义标题" });
  assert.equal(custom.title, "自定义标题");
  const empty = buildWhiteboxColorBoard({ description: "   " }, { uid: seqUid() });
  assert.equal(empty.title, "白模出片 · 新配方");
  assert.equal(empty.nodes[0].text, "   ");
});
