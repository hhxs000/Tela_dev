import assert from "node:assert/strict";
import test from "node:test";

import { api } from "../../js/api.js";
import { createNode, findBoardEntry } from "../../js/board-graph.js";
import {
  getAdapter,
  mieAdapter,
  seedvrAdapter,
  studioAdapter,
  validateUpstreamReady,
  whiteboxAdapter,
} from "../../js/engines.js";
import { createJobController } from "../../js/job-lifecycle.js";
import {
  WHITEBOX_ROLES,
  artifactRecordId,
  materializeWhiteboxRun,
  reconcileWhiteboxRuns,
} from "../../js/whitebox-graph.js";

function outputFor(role, jobId) {
  const ext = role === "guide" ? "mp4" : role === "blend" ? "blend" : "png";
  return {
    role,
    path: `D:\\whitebox\\jobs\\${jobId}\\attempt-01\\${role}.${ext}`,
    url: `/prod/whitebox/file/${jobId}/attempt-01/${role}.${ext}`,
    name: `${role}.${ext}`,
    mime: role === "guide" ? "video/mp4" : role === "blend" ? "application/octet-stream" : "image/png",
    width: 960,
    height: 544,
    bytes: 1000,
    ...(role === "guide" ? { fps: 24, frames: 120, seconds: 5 } : {}),
  };
}

function jobFor(id, overrides = {}) {
  return {
    id,
    pipeline: "modeling",
    status: "succeeded",
    stage: "done",
    currentAttempt: 1,
    attempts: [{ n: 1, status: "kept", summary: "卧室白模" }],
    outputs: Object.fromEntries(WHITEBOX_ROLES.map((role) => [role, outputFor(role, id)])),
    updatedAt: "2026-12-18T12:00:00.000+00:00",
    ...overrides,
  };
}

function textNode(id, text) {
  const node = createNode("text", 0, 0, [], () => id);
  node.text = text;
  return node;
}

function entriesFor(...list) {
  return Object.fromEntries(list.map((item) => [item.id, item]));
}

function makeController(board, { fetchImpl, getAdapter: getAdapterFn = getAdapter, onNodeCompleted } = {}) {
  const logs = { toasts: [], marked: [] };
  const apiPort = fetchImpl
    ? (url, data, method, override) => api(url, data, method, override || fetchImpl)
    : api;
  const controller = createJobController({
    getBoards: () => [board],
    getCurrentBoard: () => board,
    getNode: (id) => findBoardEntry(board, id),
    hasRunningJobs: () => board.nodes.some((node) => Boolean(node.busy || node.job || node.submissionId)),
    isBoardWriter: () => true,
    persistBoard: () => true,
    persistAndCheck: () => {},
    save: () => {},
    clearHistory: () => {},
    isManagedLocked: () => false,
    isInActiveBatch: () => false,
    onNodeCompleted:
      onNodeCompleted ??
      ((b, node) => {
        if (node.k === "whitebox" && node.result) materializeWhiteboxRun(b, node, node.result);
      }),
    getAdapter: getAdapterFn,
    validateUpstreamReady,
    estimateLocalPressure: () => {
      throw new Error("pressure estimation must not run for whitebox");
    },
    allowPressure: () => {
      throw new Error("pressure prompt must not run for whitebox");
    },
    showPressure: () => {},
    prepareMedia: async (payload) => payload,
    api: apiPort,
    statusStore: {},
    readPref: () => null,
    writePref: () => true,
    locks: { request: async (_key, fn) => fn() },
    confirm: () => true,
    toast: (message) => logs.toasts.push(String(message)),
    markValidation: (_node, message) => logs.marked.push(String(message)),
    clearValidation: () => {},
    draw: () => {},
    lines: () => {},
    renderStatus: () => {},
    updateHistoryJobs: () => {},
    refreshTakeTray: () => {},
    queuePressure: () => {},
    pushTake: (node, take) => {
      node.url = take.url;
      node.path = take.path;
    },
    completedTake: (_node, res) => res,
    getNodeLabel: (node) => node.id,
    fetchImpl,
  });
  return { controller, logs };
}

test("whitebox adapter is registered before the studio fallback without changing other adapters", () => {
  assert.equal(getAdapter("whitebox"), whiteboxAdapter);
  assert.equal(whiteboxAdapter.id, "whitebox");
  assert.equal(whiteboxAdapter.history, false);
  assert.equal(whiteboxAdapter.matches("whitebox"), true);
  assert.equal(whiteboxAdapter.matches("video"), false);
  assert.equal(getAdapter("video"), studioAdapter);
  assert.equal(getAdapter("mie"), mieAdapter);
  assert.equal(getAdapter("seedvr"), seedvrAdapter);
  assert.equal(studioAdapter.id, "studio");
});

test("buildInput joins normalized unique text prompts and only image paths", () => {
  const entries = entriesFor(
    textNode("t1", "图1 里的女孩走到床边"),
    textNode("t2", "图1 里的女孩走到床边"),
    textNode("t3", "镜头缓慢推近"),
    { id: "img1", k: "file", path: "D:\\refs\\room.png" },
    { id: "art1", k: "file", artifact: true, role: "first", path: "D:\\out\\first.png" },
    { id: "vid1", k: "file", path: "D:\\refs\\clip.mp4" },
    { id: "blend1", k: "file", path: "D:\\refs\\x.blend" },
    { id: "guide1", k: "file", artifact: true, role: "guide", path: "D:\\out\\guide.mp4" },
    { id: "audio1", k: "file", path: "D:\\refs\\voice.wav" },
  );
  const node = {
    id: "wb",
    k: "whitebox",
    p: { aspect: "9:16" },
    links: ["t1", "t2", "t3", "img1", "art1", "vid1", "blend1", "guide1", "audio1"],
  };
  const getNode = (id) => entries[id];
  const payload = whiteboxAdapter.buildInput(node, getNode);
  assert.equal(
    payload.description,
    "<Picture 1> 里的女孩走到床边\n镜头缓慢推近",
  );
  assert.equal(payload.aspect, "9:16");
  assert.deepEqual(payload.refPaths, ["D:\\refs\\room.png", "D:\\out\\first.png"]);
  assert.equal("blendAssetId" in payload, false);
  assert.equal(payload.refPaths.includes("D:\\refs\\clip.mp4"), false);
  assert.equal(payload.refPaths.includes("D:\\refs\\x.blend"), false);
});

test("valid prompt and image references pass; empty input and non-image links are rejected with reasons", () => {
  const validText = textNode("t", "卧室里女孩走到床边");
  const validImage = { id: "img", k: "file", path: "D:/refs/room.png" };
  const validNode = { id: "wb", k: "whitebox", p: {}, links: ["t", "img"] };
  const validMap = entriesFor(validText, validImage);
  const validPayload = whiteboxAdapter.buildInput(validNode, (id) => validMap[id]);
  assert.equal(validPayload.aspect, "16:9");
  assert.deepEqual(validPayload.refPaths, ["D:/refs/room.png"]);
  assert.equal(whiteboxAdapter.validate(validNode, validPayload, (id) => validMap[id]), null);

  const emptyNode = { id: "wb", k: "whitebox", p: {}, links: [] };
  const emptyPayload = whiteboxAdapter.buildInput(emptyNode, () => undefined);
  assert.equal(emptyPayload.description, "");
  assert.deepEqual(emptyPayload.refPaths, []);
  const emptyError = whiteboxAdapter.validate(emptyNode, emptyPayload, () => undefined);
  assert.ok(emptyError);
  assert.match(emptyError, /提示词|描述/);

  const blankText = textNode("t", "   \n ");
  const blankNode = { id: "wb", k: "whitebox", p: {}, links: ["t"] };
  const blankPayload = whiteboxAdapter.buildInput(blankNode, (id) => (id === "t" ? blankText : undefined));
  assert.equal(blankPayload.description, "");
  assert.ok(whiteboxAdapter.validate(blankNode, blankPayload, (id) => (id === "t" ? blankText : undefined)));

  for (const [entry, pattern] of [
    [{ id: "v", k: "file", path: "D:/refs/clip.mp4" }, /图片|视频/],
    [{ id: "a", k: "file", path: "D:/refs/voice.wav" }, /图片|音频/],
    [{ id: "b", k: "file", path: "D:/refs/scene.blend" }, /wbAssetId|导入|blend/i],
    [{ id: "g", k: "file", artifact: true, role: "guide", path: "D:/out/guide.mp4" }, /图片|视频/],
    [{ id: "bl", k: "file", artifact: true, role: "blend", path: "D:/out/scene.blend" }, /wbAssetId|导入|blend/i],
    [{ id: "img", k: "image" }, /路径|先生成|图片/],
    [{ id: "vv", k: "video", path: "D:/out/v.mp4" }, /图片|视频|不兼容/],
  ]) {
    const map = entriesFor(validText, entry);
    const node = { id: "wb", k: "whitebox", p: {}, links: ["t", entry.id] };
    const payload = whiteboxAdapter.buildInput(node, (id) => map[id]);
    assert.equal(payload.refPaths.includes(entry.path), false, entry.id);
    const error = whiteboxAdapter.validate(node, payload, (id) => map[id]);
    assert.ok(error, entry.id);
    assert.match(error, pattern, entry.id);
  }

  assert.ok(whiteboxAdapter.validate(validNode, { description: "x", refPaths: ["  "] }, () => undefined));
  assert.match(
    whiteboxAdapter.validate(validNode, { description: "x", refPaths: ["D:/x.mp4"] }, () => undefined),
    /图片/,
  );
});

test("reference images are capped at nine before submission", () => {
  const text = textNode("t", "很多参考图");
  const images = Array.from({ length: 10 }, (_, index) => ({
    id: `img${index}`,
    k: "file",
    path: `D:/refs/${index}.png`,
  }));
  const map = entriesFor(text, ...images);
  const nodeFor = (count) => ({
    id: "wb",
    k: "whitebox",
    p: {},
    links: ["t", ...images.slice(0, count).map((item) => item.id)],
  });
  const nine = nodeFor(9);
  const payloadNine = whiteboxAdapter.buildInput(nine, (id) => map[id]);
  assert.equal(payloadNine.refPaths.length, 9);
  assert.equal(whiteboxAdapter.validate(nine, payloadNine, (id) => map[id]), null);
  const ten = nodeFor(10);
  const payloadTen = whiteboxAdapter.buildInput(ten, (id) => map[id]);
  assert.equal(payloadTen.refPaths.length, 10);
  assert.match(whiteboxAdapter.validate(ten, payloadTen, (id) => map[id]), /最多 9 张/);
});

test("import payloads come from p.blendAssetId or a linked blend with wbAssetId", () => {
  const direct = {
    id: "wb",
    k: "whitebox",
    p: { aspect: "16:9", blendAssetId: "asset_abcd123456" },
    links: [],
  };
  const directPayload = whiteboxAdapter.buildInput(direct, () => undefined);
  assert.deepEqual(directPayload, {
    aspect: "16:9",
    description: "导入 .blend 白模",
    refPaths: [],
    blendAssetId: "asset_abcd123456",
  });
  assert.equal(whiteboxAdapter.validate(direct, directPayload, () => undefined), null);

  const blend = { id: "b", k: "file", path: "D:\\refs\\scene.blend", wbAssetId: "asset_blend001" };
  const linked = { id: "wb", k: "whitebox", p: {}, links: ["b"] };
  const linkedPayload = whiteboxAdapter.buildInput(linked, (id) => (id === "b" ? blend : undefined));
  assert.equal(linkedPayload.blendAssetId, "asset_blend001");
  assert.equal(linkedPayload.description, "导入 .blend 白模");
  assert.equal(
    whiteboxAdapter.validate(linked, linkedPayload, (id) => (id === "b" ? blend : undefined)),
    null,
  );

  const withText = {
    id: "wb",
    k: "whitebox",
    p: {},
    links: ["t", "b"],
  };
  const text = textNode("t", "把这张白模改成卧室");
  const map = entriesFor(text, blend);
  const payload = whiteboxAdapter.buildInput(withText, (id) => map[id]);
  assert.equal(payload.description, "把这张白模改成卧室");
  assert.equal(payload.blendAssetId, "asset_blend001");
  assert.equal(whiteboxAdapter.validate(withText, payload, (id) => map[id]), null);
});

test("submit only posts to the new modeling job route and returns a job receipt", async () => {
  const calls = [];
  const job = { id: "wb_aaaaaaaaaa" };
  const result = await whiteboxAdapter.submit({ k: "whitebox" }, { description: "x" }, {
    submitJob: async (url, data) => {
      calls.push({ url, data });
      return job;
    },
  });
  assert.deepEqual(calls, [{ url: "/prod/whitebox/model-jobs", data: { description: "x" } }]);
  assert.deepEqual(result, { job, current: null });
});

test("cancel targets only the current job id", async () => {
  const calls = [];
  const node = { job: "wb_aaaaaaaaaa" };
  const ctx = {
    api: async (url, data) => {
      calls.push({ url, data });
      return { id: "wb_aaaaaaaaaa", status: "queued" };
    },
  };
  await whiteboxAdapter.cancel(node, ctx);
  assert.deepEqual(calls, [
    { url: "/prod/whitebox/model-jobs/wb_aaaaaaaaaa/cancel", data: {} },
  ]);
  await whiteboxAdapter.cancel({ job: "" }, ctx);
  await whiteboxAdapter.cancel({}, ctx);
  assert.equal(calls.length, 1);
});

test("poll maps queued, running, succeeded, failed and cancelled with progress text", async () => {
  const calls = [];
  const node = { k: "whitebox", job: "wb_aaaaaaaaaa" };
  const ctxFor = (job) => ({
    api: async (...args) => {
      calls.push(args);
      if (job instanceof Error) throw job;
      return job;
    },
  });
  const startedAt = new Date(Date.now() - 5000).toISOString();

  const queued = await whiteboxAdapter.poll(
    node,
    ctxFor({ id: node.job, status: "queued", stage: "queued", events: [], startedAt }),
  );
  assert.equal(queued.status, "running");
  assert.equal(queued.queued, true);
  assert.equal(queued.text, "排队中");
  assert.equal(typeof queued.elapsedSec, "number");
  assert.equal(calls[0].length, 1);
  assert.equal(calls[0][0], "/prod/whitebox/model-jobs/wb_aaaaaaaaaa");

  const running = await whiteboxAdapter.poll(
    node,
    ctxFor({
      id: node.job,
      status: "running",
      stage: "render",
      events: [
        { stage: "author", message: "第 1 轮：编写 Blender 程序" },
        { stage: "render", message: "第 1 轮：Blender 受控渲染" },
      ],
      startedAt,
    }),
  );
  assert.equal(running.status, "running");
  assert.equal(running.queued, false);
  assert.equal(running.text, "第 1 轮：Blender 受控渲染");
  const beforeElapsed = Date.now();
  const staged = await whiteboxAdapter.poll(
    node,
    ctxFor({ id: node.job, status: "running", stage: "render", events: [] }),
  );
  assert.equal(staged.text, "渲染白模");

  const succeededJob = jobFor(node.job);
  const succeeded = await whiteboxAdapter.poll(node, ctxFor(succeededJob));
  assert.equal(succeeded.status, "done");
  assert.deepEqual(succeeded.result, succeededJob);
  assert.equal(typeof succeeded.elapsedSec, "number");
  assert.ok(succeeded.elapsedSec >= 0);

  const failed = await whiteboxAdapter.poll(
    node,
    ctxFor({ id: node.job, status: "failed", error: "达到自动返工上限（2 轮）仍无合格白模" }),
  );
  assert.equal(failed.status, "error");
  assert.match(failed.error, /达到自动返工上限/);
  assert.ok(!failed.cancelled);

  const failedWithoutDetail = await whiteboxAdapter.poll(
    node,
    ctxFor({ id: node.job, status: "failed" }),
  );
  assert.equal(failedWithoutDetail.status, "error");
  assert.ok(failedWithoutDetail.error);

  const cancelled = await whiteboxAdapter.poll(
    node,
    ctxFor({ id: node.job, status: "cancelled", error: "用户已取消" }),
  );
  assert.equal(cancelled.status, "error");
  assert.equal(cancelled.cancelled, true);

  const unknown = await whiteboxAdapter.poll(
    node,
    ctxFor({ id: node.job, status: "invented" }),
  );
  assert.equal(unknown.status, "unknown");

  const mismatch = await whiteboxAdapter.poll(
    node,
    ctxFor({ ...succeededJob, id: "wb_bbbbbbbbbb" }),
  );
  assert.equal(mismatch.status, "unknown");

  const missing = await whiteboxAdapter.poll(
    node,
    ctxFor(Object.assign(new Error("not found"), { status: 404 })),
  );
  assert.equal(missing.status, "unknown");
  await assert.rejects(
    () => whiteboxAdapter.poll(node, ctxFor(new Error("boom"))),
    /boom/,
  );
  assert.ok(beforeElapsed <= Date.now());
});

test("runNode submits with a receipt token, polls to done, materializes and never resubmits a done job", async () => {
  const node = createNode("whitebox", 0, 0, ["t1"], () => "wbnode");
  const prompt = textNode("t1", "卧室里女孩慢慢走到床边躺下");
  prompt.id = "t1";
  node.links = [prompt.id];
  const board = { title: "白模", nodes: [node, prompt], artifacts: [] };
  const job = jobFor("wb_aaaaaaaaaa");
  const queued = { ...job, status: "queued", stage: "queued", events: [], outputs: {} };
  const running = {
    ...job,
    status: "running",
    stage: "render",
    events: [{ stage: "render", message: "第 1 轮：Blender 受控渲染" }],
    outputs: {},
  };
  let phase = 0;
  const fetchCalls = [];
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    if (url === "/prod/whitebox/model-jobs") {
      assert.equal(init.method, "POST");
      return new Response(JSON.stringify(queued), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === `/prod/whitebox/model-jobs/${job.id}`) {
      phase += 1;
      const body = phase === 1 ? queued : phase === 2 ? running : job;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error("unexpected fetch " + url);
  };
  const { controller, logs } = makeController(board, { fetchImpl });

  await controller.runNode(node.id, board);
  assert.equal(node.job, job.id);
  assert.equal(node.submissionId, undefined);
  assert.equal(node.busy, undefined);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/prod/whitebox/model-jobs");
  const token = fetchCalls[0].init.headers["X-Tela-Submission"];
  assert.match(token, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const payload = JSON.parse(fetchCalls[0].init.body);
  assert.equal(payload.description, "卧室里女孩慢慢走到床边躺下");
  assert.equal(payload.aspect, "16:9");
  assert.deepEqual(payload.refPaths, []);
  assert.equal(
    fetchCalls.some(
      (call) =>
        call.url.includes("/t/api/") ||
        call.url.includes("/prod/whitebox/jobs") ||
        call.url.includes("retry-video"),
    ),
    false,
  );

  await controller.pollNode(node, board);
  assert.equal(node.job, job.id);
  assert.equal(node.queued, true);
  assert.match(node.msg, /排队中/);
  await controller.pollNode(node, board);
  assert.equal(node.job, job.id);
  assert.match(node.msg, /Blender 受控渲染/);
  assert.equal(node.completed, false);

  await controller.pollNode(node, board);
  assert.equal(node.job, undefined);
  assert.equal(node.completed, true);
  assert.deepEqual(node.result, job);
  assert.equal(board.artifacts.length, 5);
  assert.equal(node.whitebox.currentRunId, job.id);
  assert.equal(node.whitebox.runs.length, 1);
  assert.match(node.msg, /已完成/);
  assert.equal(fetchCalls.filter((call) => call.init.method === "POST").length, 1);

  // A repeated completion/materialization callback is idempotent.
  const repeated = materializeWhiteboxRun(board, node, node.result);
  assert.equal(repeated.addedArtifacts, 0);
  assert.equal(board.artifacts.length, 5);
  assert.equal(node.whitebox.runs.length, 1);

  // Reload while still tracking a job that is already done: one GET, no POST.
  node.job = job.id;
  node.completed = false;
  const before = fetchCalls.length;
  await controller.pollNode(node, board);
  assert.equal(fetchCalls.length, before + 1);
  assert.equal(fetchCalls.at(-1).init.method, "GET");
  assert.equal(fetchCalls.filter((call) => call.init.method === "POST").length, 1);
  assert.equal(node.job, undefined);
  assert.equal(node.completed, true);
  assert.equal(board.artifacts.length, 5);
  assert.equal(node.whitebox.runs.length, 1);
  assert.equal(logs.toasts.some((message) => /预检|压力/.test(message)), false);
});

test("a downstream image does not run until its modeling artifact exists", async () => {
  const model = createNode("whitebox", 0, 0, [], () => "wbmodel");
  const image = createNode("image", 300, 0, [], () => "imgdown");
  const prompt = textNode("prompt", "彩色真人定妆");
  image.links = [prompt.id, artifactRecordId("wb_aaaaaaaaaa", "first")];
  const board = { nodes: [model, image, prompt], artifacts: [] };
  assert.match(
    validateUpstreamReady(image, (id) => findBoardEntry(board, id)),
    /白模|上游/,
  );
  let fetched = 0;
  const { controller, logs } = makeController(board, {
    fetchImpl: async () => {
      fetched += 1;
      throw new Error("no fetch expected");
    },
  });
  await controller.runNode(image.id, board);
  assert.equal(fetched, 0);
  assert.ok(logs.toasts.some((message) => /白模|上游/.test(message)));

  materializeWhiteboxRun(board, model, jobFor("wb_aaaaaaaaaa"));
  assert.equal(validateUpstreamReady(image, (id) => findBoardEntry(board, id)), null);
});

test("inputDirty is cleared only by a successful completion", async () => {
  const makeNode = (id) => ({
    id,
    k: "image",
    links: [],
    p: {},
    job: "job-" + id,
    inputDirty: true,
    completed: true,
    url: "/old.png",
    path: "D:/old.png",
  });
  const done = makeNode("done");
  const failed = makeNode("failed");
  const cancelled = makeNode("cancelled");
  const board = { nodes: [done, failed, cancelled], artifacts: [] };
  const outcomes = new Map([
    ["done", { status: "done", url: "/new.png", path: "D:/new.png", elapsedSec: 1 }],
    ["failed", { status: "error", error: "显存不足" }],
    ["cancelled", { status: "error", cancelled: true }],
  ]);
  const stub = { id: "stub", poll: async (node) => outcomes.get(node.id) };
  const { controller } = makeController(board, {
    fetchImpl: async () => {
      throw new Error("unexpected fetch");
    },
    getAdapter: () => stub,
  });

  await controller.pollNode(done, board);
  assert.equal(done.completed, true);
  assert.equal("inputDirty" in done, false);
  assert.equal(done.path, "D:/new.png");

  await controller.pollNode(failed, board);
  assert.equal(failed.inputDirty, true);
  assert.equal(failed.completed, false);
  assert.equal(failed.failed, "显存不足");

  await controller.pollNode(cancelled, board);
  assert.equal(cancelled.inputDirty, true);
  assert.equal(cancelled.cancelled, true);
});

test("reconcileWhiteboxRuns restores ports from stored completed job snapshots idempotently", () => {
  const node = createNode("whitebox", 0, 0, [], () => "wbreconcile");
  node.result = jobFor("wb_aaaaaaaaaa");
  const board = { nodes: [node], artifacts: [] };
  assert.equal(reconcileWhiteboxRuns([board]), true);
  assert.equal(board.artifacts.length, 5);
  assert.equal(node.whitebox.currentRunId, "wb_aaaaaaaaaa");
  assert.equal(reconcileWhiteboxRuns([board]), false);
  assert.equal(board.artifacts.length, 5);
  assert.equal(reconcileWhiteboxRuns(null), false);
});
