import assert from "node:assert/strict";
import test from "node:test";

import {
  WHITEBOX_COLOR_PRESET,
  WHITEBOX_MODEL_PRESET,
  WHITEBOX_RECIPE,
  WHITEBOX_VIDEO_PRESET,
  buildWhiteboxColorBoard,
  createWhiteboxRecipeRunner,
} from "../../js/whitebox-recipe.js";
import { duplicateBoard, findBoardEntry } from "../../js/board-graph.js";
import {
  WHITEBOX_ROLES,
  materializeWhiteboxRun,
  whiteboxArtifacts,
} from "../../js/whitebox-graph.js";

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

// ---------------------------------------------------------------------------
// Resumable colored recipe runner (Task 7)
// ---------------------------------------------------------------------------

const RUNNER_JOB_ID = "wb_aaaaaaaaaa";

function runnerModelJob(id = RUNNER_JOB_ID) {
  return {
    id,
    pipeline: "modeling",
    status: "succeeded",
    stage: "done",
    currentAttempt: 1,
    attempts: [{ n: 1, status: "kept", summary: "卧室白模" }],
    outputs: Object.fromEntries(
      WHITEBOX_ROLES.map((role) => {
        const ext = role === "guide" ? "mp4" : role === "blend" ? "blend" : "png";
        return [
          role,
          {
            role,
            path: `D:\\wb\\${id}\\attempt-01\\${role}.${ext}`,
            url: `/prod/whitebox/file/${id}/attempt-01/${role}.${ext}`,
            name: `${role}.${ext}`,
            mime: role === "guide" ? "video/mp4" : role === "blend" ? "application/octet-stream" : "image/png",
            width: 960,
            height: 544,
            bytes: 10,
            ...(role === "guide" ? { fps: 24, frames: 120, seconds: 5 } : {}),
          },
        ];
      }),
    ),
    updatedAt: "2026-12-18T12:00:00.000+00:00",
  };
}

function makeRunner(overrides = {}) {
  const currentBoard = { title: "当前编辑的画布", id: "current", nodes: [] };
  const boards = overrides.boards || [currentBoard];
  const calls = { run: [], api: [], changed: [], persist: 0 };
  const runnerBox = {};
  const completeFake = (nodeId, board) => {
    const node = findBoardEntry(board, nodeId);
    const map = board.recipe.nodes;
    if (nodeId === map.modelId) {
      if (overrides.modelFail) {
        node.failed = overrides.modelFail;
        node.completed = false;
      } else {
        node.result = runnerModelJob();
        node.completed = true;
        materializeWhiteboxRun(board, node, node.result);
      }
    } else if (nodeId === map.colorImageId) {
      if (overrides.imageFail) {
        node.failed = overrides.imageFail;
        node.completed = false;
      } else {
        node.path = "C:\\out\\colored.png";
        node.url = "/media/colored.png";
        node.completed = true;
        node.failed = null;
      }
    } else if (nodeId === map.videoId) {
      if (overrides.videoFail) {
        node.failed = overrides.videoFail;
        node.completed = false;
      } else {
        node.path = "C:\\out\\raw.mp4";
        node.url = "/media/raw.mp4";
        node.completed = true;
        node.failed = null;
      }
    }
    runnerBox.runner.onNodeSettled(board, node);
  };
  const defaultApi = async (path, body) => {
    if (path.endsWith("/visual-plan")) {
      if (overrides.plan instanceof Error) throw overrides.plan;
      return (
        overrides.plan || {
          colorPrompt: "彩色真人实拍：紫色针织外套女孩与真实卧室。",
          videoPrompt: "从彩色真人首帧继续走到床边，保持服装与房间陈设一致。",
        }
      );
    }
    if (path === "/prod/whitebox/color-review") {
      const value = body.kind === "still" ? overrides.stillReview : overrides.clipReview;
      if (value instanceof Error) throw value;
      return { ...(value || { verdict: "pass", issues: [], warnings: [] }) };
    }
    if (path === "/prod/whitebox/finalize") {
      if (overrides.finalize instanceof Error) throw overrides.finalize;
      return (
        overrides.finalize || {
          path: "C:\\exports\\final.mp4",
          url: "/prod/whitebox/exports/final.mp4",
          width: 640,
          height: 352,
          fps: 24,
          frames: 120,
          seconds: 5,
          hasAudio: false,
        }
      );
    }
    throw new Error("unexpected api " + path);
  };
  const ports = {
    getBoard: (id) => boards.find((b) => b.id === id || b.recipe?.id === id),
    boards: () => boards,
    persistBoard: () => {
      calls.persist += 1;
      return true;
    },
    runNode: async (nodeId, board) => {
      calls.run.push(nodeId);
      if (overrides.runNode) return await overrides.runNode(nodeId, board, runnerBox.runner, completeFake);
      completeFake(nodeId, board);
    },
    getNode: (nodeId, board) => findBoardEntry(board, nodeId),
    isBusy: () => (overrides.isBusy ? overrides.isBusy(calls, boards) : false),
    api: async (path, body, method) => {
      calls.api.push({ path, body: body === undefined ? undefined : structuredClone(body), method });
      if (overrides.api) {
        const value = await overrides.api({ path, body, method, calls, boards });
        if (value !== undefined) return value;
      }
      return defaultApi(path, body);
    },
    now: () => 1766030400000,
    onBoardChanged: (id) => calls.changed.push(id),
  };
  runnerBox.runner = createWhiteboxRecipeRunner(ports);
  return { runner: runnerBox.runner, boards, calls };
}

function recipeOf(boards, boardId) {
  return boards.find((b) => b.id === boardId).recipe;
}

const DEFAULT_REPORT = {
  path: "C:\\exports\\final.mp4",
  url: "/prod/whitebox/exports/final.mp4",
  width: 640,
  height: 352,
  fps: 24,
  frames: 120,
  seconds: 5,
  hasAudio: false,
};

test("runner executes the colored recipe serially and persists the final report without switching boards", async () => {
  const { runner, boards, calls } = makeRunner();
  const boardId = await runner.start({
    description: "女孩走到床边",
    refs: [{ id: "asset_a", name: "room.png", path: "D:\\refs\\room.png", url: "/media/room.png" }],
  });
  assert.equal(boards.length, 2);
  assert.equal(boards[0].id, "current");
  assert.equal(boards[0].title, "当前编辑的画布");
  assert.equal(boards[0].nodes.length, 0);
  const board = boards.find((b) => b.id === boardId);
  assert.ok(board?.recipe);
  assert.equal(board.recipe.boardId, boardId);
  const map = board.recipe.nodes;
  assert.deepEqual(calls.run, [map.modelId, map.colorImageId, map.videoId]);
  assert.deepEqual(
    calls.api.map((call) => call.path),
    [
      `/prod/whitebox/model-jobs/${RUNNER_JOB_ID}/visual-plan`,
      "/prod/whitebox/color-review",
      "/prod/whitebox/color-review",
      "/prod/whitebox/finalize",
    ],
  );
  assert.equal(calls.api.every((call) => call.method === "POST"), true);
  assert.deepEqual(calls.api[0].body, {});
  assert.deepEqual(calls.api[1].body, { kind: "still", path: "C:\\out\\colored.png" });
  assert.deepEqual(calls.api[2].body, { kind: "clip", path: "C:\\out\\raw.mp4" });
  assert.deepEqual(calls.api[3].body, { path: "C:\\out\\raw.mp4", key: board.recipe.id });
  assert.equal(board.recipe.status, "done");
  assert.equal(board.recipe.stage, "done");
  assert.equal(board.recipe.error, "");
  assert.deepEqual(board.recipe.finalReport, DEFAULT_REPORT);
  assert.equal(board.recipe.export, board.recipe.finalReport);
  assert.deepEqual(board.recipe.issues, []);

  const promptText = (id) => board.nodes.find((node) => node.id === id).text;
  assert.match(promptText(map.colorPromptId), /彩色真人实拍/);
  assert.match(promptText(map.videoPromptId), /从彩色真人首帧继续/);

  const image = board.nodes.find((node) => node.id === map.colorImageId);
  const first = whiteboxArtifacts(board, map.modelId).find((item) => item.role === "first");
  assert.ok(first);
  assert.deepEqual(image.links, [map.colorPromptId, first.id]);
  assert.equal(image.links.filter((id) => id === first.id).length, 1);
  assert.equal(whiteboxArtifacts(board, map.modelId).length, 5);
  const video = board.nodes.find((node) => node.id === map.videoId);
  assert.deepEqual(video.links, [map.colorImageId, map.videoPromptId]);
  assert.equal(
    video.links.some((id) => whiteboxArtifacts(board, map.modelId).some((item) => item.id === id)),
    false,
    "default video never consumes a whitebox artifact",
  );
  assert.equal(board.nodes.find((node) => node.id === map.modelId).completed, true);
  assert.ok(calls.persist > 0);
  assert.ok(calls.changed.includes(boardId));
});

test("modeling failure stops before any downstream stage", async () => {
  const { runner, boards, calls } = makeRunner({ modelFail: "Blender 崩溃了" });
  const boardId = await runner.start({ description: "失败样例", refs: [] });
  const recipe = recipeOf(boards, boardId);
  assert.equal(recipe.status, "failed");
  assert.equal(recipe.stage, "modeling_failed");
  assert.match(recipe.error, /Blender 崩溃了/);
  assert.deepEqual(calls.run, [recipe.nodes.modelId]);
  assert.equal(calls.api.length, 0);
  assert.equal(whiteboxArtifacts(boards.find((b) => b.id === boardId), recipe.nodes.modelId).length, 0);
  assert.equal(boards.find((b) => b.id === boardId).recipe.issues, undefined);
});

test("a submission awaiting receipt confirmation does not hang forever when the receipt is rejected", async () => {
  let waiting = null;
  const { runner, boards, calls } = makeRunner({
    runNode: async (nodeId, board, r) => {
      const node = findBoardEntry(board, nodeId);
      if (nodeId !== board.recipe.nodes.modelId) return;
      node.submissionId = "token-waiting";
      node.msg = "提交结果待确认 · 请先核对队列，避免重复生成";
      waiting = { board, node, runner: r };
    },
  });
  const boardId = await runner.start({ description: "等待回执", refs: [] });
  const recipe = recipeOf(boards, boardId);
  assert.equal(recipe.status, "running");
  assert.equal(recipe.stage, "modeling");
  assert.deepEqual(calls.run, [recipe.nodes.modelId]);
  assert.equal(waiting.node.job, undefined);
  // The job loop's receipt check settles the node as failed (and reports the
  // state change through onLoopNode -> onNodeSettled).
  delete waiting.node.submissionId;
  waiting.node.failed = "提交未通过 · 请核对生成参数和服务设置";
  waiting.node.msg = "提交未通过 · 请核对生成参数和服务设置";
  waiting.runner.onNodeSettled(waiting.board, waiting.node);
  await runner.resume();
  assert.equal(recipe.status, "failed");
  assert.equal(recipe.stage, "modeling_failed");
  assert.match(recipe.error, /提交未通过/);
  assert.deepEqual(calls.run, [recipe.nodes.modelId]);
  assert.equal(calls.api.length, 0);
});

test("still color-review failure stops before video and keeps gray artifacts and the still path", async () => {
  const { runner, boards, calls } = makeRunner({
    stillReview: { verdict: "fail", issues: ["仍是灰模分面人偶"], warnings: ["局部肢体过渡略僵"] },
  });
  const boardId = await runner.start({ description: "静帧门禁", refs: [] });
  const board = boards.find((b) => b.id === boardId);
  const recipe = board.recipe;
  assert.equal(recipe.status, "failed");
  assert.equal(recipe.stage, "color_review_failed");
  assert.match(recipe.error, /静帧颜色复核未通过/);
  assert.match(recipe.error, /仍是灰模分面人偶/);
  assert.deepEqual(recipe.issues, ["仍是灰模分面人偶"]);
  assert.equal(recipe.reviewStills.verdict, "fail");
  assert.deepEqual(recipe.reviewStills.warnings, ["局部肢体过渡略僵"]);
  assert.deepEqual(calls.run, [recipe.nodes.modelId, recipe.nodes.colorImageId]);
  assert.deepEqual(
    calls.api.map((call) => call.path),
    [`/prod/whitebox/model-jobs/${RUNNER_JOB_ID}/visual-plan`, "/prod/whitebox/color-review"],
  );
  assert.equal(whiteboxArtifacts(board, recipe.nodes.modelId).length, 5);
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.colorImageId).path, "C:\\out\\colored.png");
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.videoId).completed, undefined);
  assert.equal(recipe.finalReport, null);
});

test("final clip-review failure stops before finalize and preserves the raw video", async () => {
  const { runner, boards, calls } = makeRunner({
    clipReview: { verdict: "fail", issues: ["第三帧仍是未纹理化人偶"], warnings: [] },
  });
  const boardId = await runner.start({ description: "成片门禁", refs: [] });
  const board = boards.find((b) => b.id === boardId);
  const recipe = board.recipe;
  assert.equal(recipe.status, "failed");
  assert.equal(recipe.stage, "final_review_failed");
  assert.match(recipe.error, /成片颜色复核未通过/);
  assert.deepEqual(recipe.issues, ["第三帧仍是未纹理化人偶"]);
  assert.equal(recipe.reviewClip.verdict, "fail");
  assert.deepEqual(calls.run, [recipe.nodes.modelId, recipe.nodes.colorImageId, recipe.nodes.videoId]);
  assert.equal(calls.api.some((call) => call.path === "/prod/whitebox/finalize"), false);
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.videoId).path, "C:\\out\\raw.mp4");
  assert.equal(recipe.finalReport, null);
  assert.equal(recipe.export, undefined);
});

test("finalize failure is not done and keeps the reviewed raw video", async () => {
  const { runner, boards, calls } = makeRunner({ finalize: new Error("ffmpeg 编码失败") });
  const boardId = await runner.start({ description: "裁剪失败", refs: [] });
  const board = boards.find((b) => b.id === boardId);
  const recipe = board.recipe;
  assert.equal(recipe.status, "failed");
  assert.equal(recipe.stage, "finalize_failed");
  assert.match(recipe.error, /ffmpeg 编码失败/);
  assert.equal(recipe.finalReport, null);
  assert.equal(recipe.export, undefined);
  assert.equal(recipe.reviewClip.verdict, "pass");
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.videoId).path, "C:\\out\\raw.mp4");
  assert.equal(calls.api.at(-1).path, "/prod/whitebox/finalize");
  assert.equal(calls.api.at(-1).body.key, recipe.id);
  assert.equal(recipe.issues.length, 0);
});

test("visual-plan failure stops the chain and leaves a retryable failed recipe", async () => {
  const { runner, boards, calls } = makeRunner({ plan: new Error("大脑返回禁用外观词") });
  const boardId = await runner.start({ description: "视觉计划失败", refs: [] });
  const board = boards.find((b) => b.id === boardId);
  const recipe = board.recipe;
  assert.equal(recipe.status, "failed");
  assert.equal(recipe.stage, "visual_plan_failed");
  assert.match(recipe.error, /禁用外观词/);
  assert.deepEqual(calls.run, [recipe.nodes.modelId]);
  assert.deepEqual(
    calls.api.map((call) => call.path),
    [`/prod/whitebox/model-jobs/${RUNNER_JOB_ID}/visual-plan`],
  );
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.colorPromptId).text, "");
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.videoPromptId).text, "");
  assert.equal(whiteboxArtifacts(board, recipe.nodes.modelId).length, 5);
  assert.equal(recipe.finalReport, null);

  // A failed recipe never auto-continues on later settle/idle notifications.
  runner.onNodeSettled(board, board.nodes.find((node) => node.id === recipe.nodes.modelId));
  runner.onIdle();
  await runner.resume();
  assert.equal(calls.run.length, 1);
  assert.equal(calls.api.length, 1);
  assert.equal(recipe.status, "failed");
});

test("colorizing and video node failures stop at their stage without review calls", async () => {
  const imageFail = makeRunner({ imageFail: "显存不足（图片）" });
  const imageId = await imageFail.runner.start({ description: "图片失败", refs: [] });
  const imageRecipe = recipeOf(imageFail.boards, imageId);
  assert.equal(imageRecipe.status, "failed");
  assert.equal(imageRecipe.stage, "colorizing_failed");
  assert.match(imageRecipe.error, /显存不足（图片）/);
  assert.deepEqual(imageFail.calls.run, [imageRecipe.nodes.modelId, imageRecipe.nodes.colorImageId]);
  assert.equal(imageFail.calls.api.some((call) => call.path === "/prod/whitebox/color-review"), false);
  assert.equal(whiteboxArtifacts(imageFail.boards.find((b) => b.id === imageId), imageRecipe.nodes.modelId).length, 5);

  const videoFail = makeRunner({ videoFail: "显存不足（视频）" });
  const videoId = await videoFail.runner.start({ description: "视频失败", refs: [] });
  const videoRecipe = recipeOf(videoFail.boards, videoId);
  assert.equal(videoRecipe.status, "failed");
  assert.equal(videoRecipe.stage, "video_failed");
  assert.match(videoRecipe.error, /显存不足（视频）/);
  assert.deepEqual(videoFail.calls.run, [videoRecipe.nodes.modelId, videoRecipe.nodes.colorImageId, videoRecipe.nodes.videoId]);
  assert.equal(videoFail.calls.api.some((call) => call.path === "/prod/whitebox/finalize"), false);
  assert.equal(videoFail.calls.api.filter((call) => call.path === "/prod/whitebox/color-review").length, 1);
});

test("busy systems wait with a persistent message and onIdle resumes exactly once", async () => {
  let busy = true;
  const { runner, boards, calls } = makeRunner({ isBusy: () => busy });
  const boardId = await runner.start({ description: "等待空闲", refs: [] });
  const board = boards.find((b) => b.id === boardId);
  const recipe = board.recipe;
  assert.equal(recipe.status, "waiting");
  assert.equal(recipe.stage, "modeling");
  assert.equal(recipe.msg, "等待本机空闲");
  assert.equal(calls.run.length, 0);
  assert.equal(calls.api.length, 0);
  assert.equal(board.nodes.find((node) => node.id === recipe.nodes.modelId).job, undefined);

  runner.onIdle();
  runner.onIdle();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls.run.length, 0);
  assert.equal(recipe.status, "waiting");

  busy = false;
  runner.onIdle();
  runner.onIdle();
  await runner.resume();
  assert.equal(recipe.status, "done");
  assert.equal(recipe.msg, "");
  assert.deepEqual(calls.run, [recipe.nodes.modelId, recipe.nodes.colorImageId, recipe.nodes.videoId]);
  assert.equal(calls.api.filter((call) => call.path.endsWith("/visual-plan")).length, 1);
  assert.equal(calls.api.filter((call) => call.path === "/prod/whitebox/color-review").length, 2);
  assert.equal(calls.api.filter((call) => call.path === "/prod/whitebox/finalize").length, 1);
  assert.equal(boards[0].id, "current");
});

test("repeated settled/advance callbacks during an in-flight advance coalesce to one submission per stage", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let gated = false;
  const { runner, boards, calls } = makeRunner({
    runNode: async (nodeId, board, r, complete) => {
      if (!gated && nodeId === board.recipe.nodes.modelId) {
        gated = true;
        await gate;
      }
      complete(nodeId, board);
    },
  });
  const startPromise = runner.start({ description: "重入合并", refs: [] });
  const board = boards.find((b) => b.recipe);
  const model = board.nodes.find((node) => node.id === board.recipe.nodes.modelId);
  for (let i = 0; i < 12 && calls.run.length === 0; i++) await Promise.resolve();
  assert.deepEqual(calls.run, [board.recipe.nodes.modelId]);
  runner.onNodeSettled(board, model);
  runner.onNodeSettled(board, model);
  runner.advance(board);
  runner.advance(board);
  runner.onIdle();
  release();
  await startPromise;
  await runner.resume();
  assert.deepEqual(calls.run, [board.recipe.nodes.modelId, board.recipe.nodes.colorImageId, board.recipe.nodes.videoId]);
  assert.equal(new Set(calls.run).size, 3);
  assert.equal(calls.api.filter((call) => call.path.endsWith("/visual-plan")).length, 1);
  assert.equal(calls.api.filter((call) => call.path === "/prod/whitebox/color-review").length, 2);
  assert.equal(calls.api.filter((call) => call.path === "/prod/whitebox/finalize").length, 1);
  assert.equal(board.recipe.status, "done");
});

function prebuiltResumeBoard() {
  const board = buildWhiteboxColorBoard({ description: "恢复测试" }, { uid: seqUid(), now: () => FIXED_NOW });
  board.id = board.recipe.id;
  board.recipe.boardId = board.id;
  board.recipe.status = "running";
  board.recipe.stage = "modeling";
  const map = board.recipe.nodes;
  const model = findBoardEntry(board, map.modelId);
  model.result = runnerModelJob();
  model.completed = true;
  materializeWhiteboxRun(board, model, model.result);
  const first = whiteboxArtifacts(board, map.modelId).find((item) => item.role === "first");
  const image = findBoardEntry(board, map.colorImageId);
  image.links = [map.colorPromptId, first.id];
  findBoardEntry(board, map.colorPromptId).text = "彩色真人实拍：紫色针织外套女孩。";
  findBoardEntry(board, map.videoPromptId).text = "从彩色真人首帧继续走到床边，保持服装与房间陈设一致。";
  return board;
}

test("resume after reload advances a completed modeling node without re-running it", async () => {
  const board = buildWhiteboxColorBoard({ description: "建模完成未推进" }, { uid: seqUid(), now: () => FIXED_NOW });
  board.id = board.recipe.id;
  board.recipe.boardId = board.id;
  board.recipe.status = "running";
  board.recipe.stage = "modeling";
  const map = board.recipe.nodes;
  const model = findBoardEntry(board, map.modelId);
  model.result = runnerModelJob();
  model.completed = true;
  const { runner, calls } = makeRunner({ boards: [board] });
  await runner.resume();
  assert.equal(board.artifacts.length, 5);
  assert.deepEqual(calls.run, [map.colorImageId, map.videoId]);
  assert.equal(board.recipe.status, "done");
  assert.equal(board.recipe.stage, "done");
  const image = findBoardEntry(board, map.colorImageId);
  assert.equal(image.links.includes(whiteboxArtifacts(board, map.modelId).find((item) => item.role === "first").id), true);
  assert.equal(calls.api.filter((call) => call.path.endsWith("/visual-plan")).length, 1);
});

test("resume after reload advances a completed video node through review and finalize", async () => {
  const board = prebuiltResumeBoard();
  const map = board.recipe.nodes;
  const image = findBoardEntry(board, map.colorImageId);
  image.completed = true;
  image.path = "C:\\out\\colored.png";
  const video = findBoardEntry(board, map.videoId);
  video.completed = true;
  video.path = "C:\\out\\raw.mp4";
  board.recipe.stage = "video";
  const { runner, calls } = makeRunner({ boards: [board] });
  await runner.resume();
  assert.equal(board.recipe.status, "done");
  assert.deepEqual(calls.run, []);
  assert.deepEqual(
    calls.api.map((call) => call.path),
    ["/prod/whitebox/color-review", "/prod/whitebox/finalize"],
  );
  assert.equal(calls.api[0].body.kind, "clip");
  assert.deepEqual(board.recipe.finalReport, DEFAULT_REPORT);
});

test("resume marks a running recipe failed when its current node already failed", async () => {
  const board = prebuiltResumeBoard();
  const image = findBoardEntry(board, board.recipe.nodes.colorImageId);
  image.failed = "显存不足";
  image.completed = false;
  board.recipe.stage = "colorizing";
  const { runner, calls } = makeRunner({ boards: [board] });
  await runner.resume();
  assert.equal(board.recipe.status, "failed");
  assert.equal(board.recipe.stage, "colorizing_failed");
  assert.match(board.recipe.error, /显存不足/);
  assert.deepEqual(calls.run, []);
  assert.equal(calls.api.length, 0);
  assert.equal(whiteboxArtifacts(board, board.recipe.nodes.modelId).length, 5);
});

test("resume leaves a genuinely running node alone and never resubmits it", async () => {
  const board = prebuiltResumeBoard();
  board.artifacts = [];
  const model = findBoardEntry(board, board.recipe.nodes.modelId);
  model.artifacts = undefined;
  model.completed = false;
  model.result = undefined;
  model.job = "wb_bbbbbbbbbb";
  const { runner, calls } = makeRunner({ boards: [board] });
  await runner.resume();
  assert.deepEqual(calls.run, []);
  assert.equal(calls.api.length, 0);
  assert.equal(board.recipe.status, "running");
  assert.equal(board.recipe.stage, "modeling");
  assert.equal(model.job, "wb_bbbbbbbbbb");
});

test("resume finalizes an already produced final report and never runs a done recipe", async () => {
  const board = prebuiltResumeBoard();
  board.recipe.stage = "finalizing";
  board.recipe.status = "running";
  board.recipe.finalReport = { ...DEFAULT_REPORT };
  const { runner, calls, boards } = makeRunner({ boards: [board] });
  await runner.resume();
  assert.equal(board.recipe.status, "done");
  assert.equal(board.recipe.stage, "done");
  assert.equal(board.recipe.export, board.recipe.finalReport);
  assert.equal(calls.run.length, 0);
  assert.equal(calls.api.length, 0);

  board.recipe.status = "done";
  board.recipe.stage = "done";
  await runner.resume();
  await runner.start({ description: "另一个配方", refs: [] });
  const before = calls.run.length;
  await runner.resume();
  assert.equal(calls.run.length, before);
  assert.equal(calls.run.length, 3);
  assert.equal(boards.every((item) => item === board || item.id === "current" || item.recipe?.status === "done"), true);
});

test("video stage refuses guide/mid/last and original references added to the default video node", async () => {
  for (const role of ["guide", "mid", "last", "ref"]) {
    const { runner, boards, calls } = makeRunner({
      api: async ({ body, boards: all }) => {
        if (body?.kind === "still") {
          const board = all.find((b) => b.recipe);
          const map = board.recipe.nodes;
          const video = board.nodes.find((n) => n.id === map.videoId);
          if (role === "ref") video.links.push(map.refIds[0]);
          else video.links.push(whiteboxArtifacts(board, map.modelId).find((a) => a.role === role).id);
        }
        return undefined;
      },
    });
    const boardId = await runner.start({
      description: `拒绝额外输入 ${role}`,
      refs: [{ id: "asset_a", name: "ref.png", path: "D:\\refs\\ref.png", url: "/media/ref.png" }],
    });
    const recipe = recipeOf(boards, boardId);
    assert.equal(recipe.status, "failed", role);
    assert.equal(recipe.stage, "video_failed", role);
    assert.match(recipe.error, /只允许彩色/, role);
    assert.deepEqual(calls.run, [recipe.nodes.modelId, recipe.nodes.colorImageId], role);
    assert.equal(calls.api.some((call) => call.path === "/prod/whitebox/finalize"), false, role);
  }
});

test("video stage refuses an edited default-video preset before any video submission", async () => {
  for (const mutate of [
    (video) => { video.p.video_submode = "inpaint"; },
    (video) => { video.p.audio_mode = "keep"; },
  ]) {
    const { runner, boards, calls } = makeRunner({
      api: async ({ body, boards: all }) => {
        if (body?.kind === "still") {
          const board = all.find((b) => b.recipe);
          mutate(board.nodes.find((n) => n.id === board.recipe.nodes.videoId));
        }
        return undefined;
      },
    });
    const boardId = await runner.start({ description: "拒绝改过的视频预设", refs: [] });
    const recipe = recipeOf(boards, boardId);
    assert.equal(recipe.status, "failed");
    assert.equal(recipe.stage, "video_failed");
    assert.deepEqual(calls.run, [recipe.nodes.modelId, recipe.nodes.colorImageId]);
    assert.equal(calls.api.some((call) => call.path === "/prod/whitebox/finalize"), false);
  }
});

test("duplicating a recipe board copies only the definition and never copies recipe run state", async () => {
  const { runner, boards } = makeRunner({ isBusy: () => true });
  const boardId = await runner.start({ description: "画布复制", refs: [] });
  const board = boards.find((b) => b.id === boardId);
  assert.equal(board.recipe.status, "waiting");
  const copy = duplicateBoard(board, () => "copy-board-id");
  assert.equal(copy.id, "copy-board-id");
  assert.notEqual(board.id, copy.id);
  assert.equal(copy.recipe, undefined);
  assert.equal(board.recipe.status, "waiting");
  assert.deepEqual(copy.nodes.map((n) => n.id), board.nodes.map((n) => n.id));
  assert.notEqual(copy.nodes[0], board.nodes[0]);
  copy.nodes[0].text = "副本改动";
  assert.notEqual(board.nodes[0].text, "副本改动");
});
