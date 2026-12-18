import test from "node:test";
import assert from "node:assert/strict";

import {
  BoardStore,
  NODE_GLYPHS,
  NODE_NAMES,
  canConnect,
  createNode,
  duplicateBoard,
  fileTitle,
  findBoardEntry,
  imagesForNode,
  isGen,
  isPic,
  pictureIndex,
  toggleConnection,
} from "../../js/board-graph.js";
import { createBackup, inspectBoardArchive, mediaPaths, normalizeBoardArchive, parseBackup } from "../../js/persistence.js";
import {
  WHITEBOX_ROLE_LABELS,
  WHITEBOX_ROLES,
  artifactRecordId,
  clearInputDirty,
  clearWhiteboxNodeRunState,
  isWhiteboxArtifact,
  isWhiteboxNode,
  materializeWhiteboxRun,
  removeWhiteboxNodeArtifacts,
  staleWhiteboxLinks,
  updateWhiteboxLinks,
  whiteboxArtifacts,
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
    bytes: 1000 + role.length,
    ...(role === "guide" ? { fps: 24, frames: 120, seconds: 5 } : {}),
  };
}

function jobFor(id, overrides = {}) {
  const outputs = Object.fromEntries(WHITEBOX_ROLES.map((role) => [role, outputFor(role, id)]));
  return {
    id,
    pipeline: "modeling",
    status: "succeeded",
    stage: "done",
    currentAttempt: 1,
    attempts: [{ n: 1, status: "kept", summary: "卧室白模摘要" }],
    outputs,
    updatedAt: "2026-12-18T12:00:00.000+00:00",
    ...overrides,
  };
}

function freshBoard() {
  const node = createNode("whitebox", 100, 80, [], () => "wbnode");
  const board = { title: "白模测试", nodes: [node], artifacts: [] };
  return { board, node };
}

function artifact(board, jobId, role) {
  return board.artifacts.find((item) => item.id === artifactRecordId(jobId, role));
}

test("whitebox node defaults, labels, glyph and .blend title", () => {
  const node = createNode("whitebox", 10, 20, ["p1"], () => "wb1");
  assert.equal(node.k, "whitebox");
  assert.deepEqual(node.p, { aspect: "16:9" });
  assert.deepEqual(node.whitebox, { currentRunId: "", runs: [] });
  assert.deepEqual(node.links, ["p1"]);
  assert.equal(NODE_NAMES.whitebox, "白模建模");
  assert.equal(typeof NODE_GLYPHS.whitebox, "string");
  assert.ok(NODE_GLYPHS.whitebox.length > 0);
  assert.deepEqual(WHITEBOX_ROLES, ["first", "mid", "last", "guide", "blend"]);
  assert.equal(WHITEBOX_ROLE_LABELS.first, "首帧");
  assert.equal(WHITEBOX_ROLE_LABELS.mid, "中帧");
  assert.equal(WHITEBOX_ROLE_LABELS.last, "尾帧");
  assert.equal(WHITEBOX_ROLE_LABELS.guide, "引导视频");
  assert.equal(WHITEBOX_ROLE_LABELS.blend, "Blender 工程");
  assert.equal(new Set(Object.values(WHITEBOX_ROLE_LABELS)).size, 5);

  const second = createNode("whitebox", 0, 0, [], () => "wb2");
  second.whitebox.runs.push({ jobId: "x" });
  assert.deepEqual(node.whitebox.runs, []);
  assert.equal(isWhiteboxNode(node), true);
  assert.equal(isWhiteboxNode({ k: "image" }), false);
  assert.equal(isWhiteboxArtifact(node), false);
  assert.equal(fileTitle({ path: "D:/out/scene.blend" }), "Blender 工程");
  assert.equal(fileTitle({ path: "D:/out/scene.png" }), "图像参考");
  assert.equal(fileTitle({ path: "D:/out/scene.mp4" }), "视频参考");
  assert.equal(fileTitle({ path: "D:/out/song.flac" }), "音频参考");
});

test("artifactRecordId is stable and unique per role and job", () => {
  const ids = WHITEBOX_ROLES.map((role) => artifactRecordId("wb_aaaaaaaaaa", role));
  assert.equal(new Set(ids).size, 5);
  for (const role of WHITEBOX_ROLES) {
    const id = artifactRecordId("wb_aaaaaaaaaa", role);
    assert.equal(id, artifactRecordId("wb_aaaaaaaaaa", role));
    assert.match(id, /^wba_[A-Za-z0-9]+_/);
    assert.ok(id.endsWith("_" + role));
  }
  assert.notEqual(
    artifactRecordId("wb_aaaaaaaaaa", "first"),
    artifactRecordId("wb_bbbbbbbbbb", "first"),
  );
  assert.throws(() => artifactRecordId("wb_aaaaaaaaaa", "unknown"));
  assert.throws(() => artifactRecordId("", "first"));
});

test("materialize adds five typed immutable artifacts once and is idempotent", () => {
  const { board, node } = freshBoard();
  const job = jobFor("wb_aaaaaaaaaa");
  const first = materializeWhiteboxRun(board, node, job);
  assert.equal(first.addedArtifacts, 5);
  assert.equal(first.run.jobId, job.id);
  assert.equal(first.run.ordinal, 1);
  assert.equal(first.run.attempt, 1);
  assert.equal(first.run.summary, "卧室白模摘要");
  assert.equal(first.run.finishedAt, job.updatedAt);
  assert.deepEqual(
    first.run.artifactIds,
    WHITEBOX_ROLES.map((role) => artifactRecordId(job.id, role)),
  );
  assert.equal(node.whitebox.currentRunId, job.id);
  assert.equal(node.whitebox.runs.length, 1);
  assert.equal(board.artifacts.length, 5);

  for (const role of WHITEBOX_ROLES) {
    const item = artifact(board, job.id, role);
    assert.equal(item.id, artifactRecordId(job.id, role));
    assert.equal(item.k, "file");
    assert.equal(item.artifact, true);
    assert.equal(item.role, role);
    assert.equal(item.sourceNodeId, node.id);
    assert.equal(item.jobId, job.id);
    assert.equal(item.versionOrdinal, 1);
    assert.equal(item.path, job.outputs[role].path);
    assert.equal(item.url, job.outputs[role].url);
    for (const forbidden of ["job", "busy", "completed", "submissionId", "result"]) {
      assert.equal(forbidden in item, false, `${role} has ${forbidden}`);
    }
    assert.equal(isWhiteboxArtifact(item), true);
    assert.equal(isGen(item), false);
  }
  assert.equal(isPic(artifact(board, job.id, "first")), true);
  assert.equal(isPic(artifact(board, job.id, "mid")), true);
  assert.equal(isPic(artifact(board, job.id, "last")), true);
  assert.equal(isPic(artifact(board, job.id, "guide")), false);
  assert.equal(isPic(artifact(board, job.id, "blend")), false);
  assert.equal(artifact(board, job.id, "guide").frames, 120);
  assert.equal(artifact(board, job.id, "guide").seconds, 5);
  assert.deepEqual(
    whiteboxArtifacts(board, node.id).map((item) => item.role),
    WHITEBOX_ROLES,
  );
  assert.deepEqual(
    whiteboxArtifacts(board).map((item) => item.role),
    WHITEBOX_ROLES,
  );
  assert.equal(findBoardEntry(board, node.id), node);
  assert.equal(findBoardEntry(board, artifact(board, job.id, "first").id), artifact(board, job.id, "first"));
  assert.equal(findBoardEntry(board, "missing"), undefined);

  const artifactsSnapshot = structuredClone(board.artifacts);
  const runSnapshot = structuredClone(node.whitebox);
  const changed = jobFor(job.id);
  changed.outputs.first.path = "D:\\elsewhere\\changed.png";
  changed.attempts[0].summary = "改过的摘要";
  const again = materializeWhiteboxRun(board, node, changed);
  assert.equal(again.addedArtifacts, 0);
  assert.deepEqual(board.artifacts, artifactsSnapshot);
  assert.deepEqual(node.whitebox, runSnapshot);
  assert.equal(again.run.jobId, job.id);
});

test("materialize rejects non-success jobs and incomplete outputs without mutating", () => {
  const { board, node } = freshBoard();
  for (const overrides of [
    { pipeline: "shot" },
    { status: "failed" },
    { status: "cancelled" },
    { status: "running" },
  ]) {
    assert.equal(materializeWhiteboxRun(board, node, jobFor("wb_aaaaaaaaaa", overrides)), null);
  }
  const missingRole = jobFor("wb_aaaaaaaaaa");
  delete missingRole.outputs.guide;
  assert.equal(materializeWhiteboxRun(board, node, missingRole), null);
  const missingPath = jobFor("wb_aaaaaaaaaa");
  delete missingPath.outputs.first.path;
  assert.equal(materializeWhiteboxRun(board, node, missingPath), null);
  assert.equal(materializeWhiteboxRun(board, { k: "image" }, jobFor("wb_aaaaaaaaaa")), null);
  assert.deepEqual(board.artifacts, []);
  assert.deepEqual(node.whitebox, { currentRunId: "", runs: [] });
  assert.equal(materializeWhiteboxRun(board, node, jobFor("wb_aaaaaaaaaa")).addedArtifacts, 5);
});

test("a second successful run adds a new version and never rewrites old artifacts or links", () => {
  const { board, node } = freshBoard();
  const job1 = jobFor("wb_aaaaaaaaaa");
  materializeWhiteboxRun(board, node, job1);
  const oldArtifacts = structuredClone(board.artifacts);
  const oldFirst = artifact(board, job1.id, "first");
  const image = createNode("image", 400, 0, [oldFirst.id], () => "img1");
  board.nodes.push(image);

  const job2 = jobFor("wb_bbbbbbbbbb", {
    currentAttempt: 2,
    attempts: [
      { n: 1, status: "rejected", summary: "第一版被退" },
      { n: 2, status: "kept", summary: "第二版" },
    ],
  });
  const second = materializeWhiteboxRun(board, node, job2);
  assert.equal(second.addedArtifacts, 5);
  assert.equal(second.run.ordinal, 2);
  assert.equal(second.run.attempt, 2);
  assert.equal(second.run.summary, "第二版");
  assert.equal(node.whitebox.currentRunId, job2.id);
  assert.equal(node.whitebox.runs.length, 2);
  assert.equal(board.artifacts.length, 10);
  for (const old of oldArtifacts) {
    assert.deepEqual(board.artifacts.find((item) => item.id === old.id), old);
    assert.equal(old.versionOrdinal, 1);
  }
  for (const role of WHITEBOX_ROLES) {
    const fresh = artifact(board, job2.id, role);
    assert.equal(fresh.versionOrdinal, 2);
    assert.equal(fresh.jobId, job2.id);
  }
  // The downstream link still resolves to the old immutable artifact.
  assert.equal(findBoardEntry(board, oldFirst.id), oldFirst);
  assert.deepEqual(image.links, [oldFirst.id]);
  assert.deepEqual(
    whiteboxArtifacts(board, node.id).map((item) => item.role),
    WHITEBOX_ROLES,
  );
  assert.ok(whiteboxArtifacts(board, node.id).every((item) => item.jobId === job2.id));
  assert.equal(whiteboxArtifacts(board).length, 10);
});

test("stale detection and explicit update change links, keep old results and set inputDirty", () => {
  const { board, node } = freshBoard();
  const job1 = jobFor("wb_aaaaaaaaaa");
  const job2 = jobFor("wb_bbbbbbbbbb");
  materializeWhiteboxRun(board, node, job1);
  const prompt = createNode("text", 0, 200, [], () => "prompt");
  const image = createNode("image", 400, 0, [artifactRecordId(job1.id, "first"), "prompt"], () => "img1");
  image.completed = true;
  image.url = "/old-result.png";
  image.path = "D:/old-result.png";
  image.result = { id: "old-result" };
  const video = createNode("video", 500, 0, [artifactRecordId(job1.id, "first")], () => "vid1");
  const direct = createNode("image", 600, 0, [], () => "imgdirect");
  direct.links = [node.id];
  board.nodes.push(prompt, image, video, direct);

  // While job1 is current, nothing is stale (including a direct parent link).
  assert.deepEqual(staleWhiteboxLinks(board, image), []);
  assert.deepEqual(staleWhiteboxLinks(board, direct), []);
  assert.equal(updateWhiteboxLinks(board, direct), 0);
  assert.deepEqual(direct.links, [node.id]);

  materializeWhiteboxRun(board, node, job2);
  const oldFirstId = artifactRecordId(job1.id, "first");
  const newFirstId = artifactRecordId(job2.id, "first");
  assert.deepEqual(staleWhiteboxLinks(board, image), [
    { artifactId: oldFirstId, parentId: node.id, role: "first", currentArtifactId: newFirstId },
  ]);
  assert.deepEqual(staleWhiteboxLinks(board, video), [
    { artifactId: oldFirstId, parentId: node.id, role: "first", currentArtifactId: newFirstId },
  ]);
  assert.deepEqual(staleWhiteboxLinks(board, direct), []);

  const resultBefore = structuredClone({ ...image });
  const changed = updateWhiteboxLinks(board, image);
  assert.equal(changed, 1);
  assert.ok(image.links.includes(newFirstId));
  assert.ok(!image.links.includes(oldFirstId));
  assert.ok(image.links.includes("prompt"));
  assert.equal(image.inputDirty, true);
  assert.equal(image.completed, true);
  assert.equal(image.url, resultBefore.url);
  assert.equal(image.path, resultBefore.path);
  assert.deepEqual(image.result, resultBefore.result);
  assert.equal(image.job, undefined);
  assert.equal(image.busy, undefined);
  assert.deepEqual(staleWhiteboxLinks(board, image), []);
  assert.equal(updateWhiteboxLinks(board, image), 0);
  assert.equal(board.artifacts.length, 10);

  // A target without a prior result gets no dirty flag.
  assert.equal(updateWhiteboxLinks(board, video), 1);
  assert.ok(video.links.includes(newFirstId));
  assert.equal("inputDirty" in video, false);

  // Removing both old and new versions in one link list dedupes after update.
  const duplicate = createNode("image", 700, 0, [], () => "imgdup");
  duplicate.links = [oldFirstId, newFirstId, "prompt"];
  duplicate.completed = true;
  board.nodes.push(duplicate);
  assert.equal(updateWhiteboxLinks(board, duplicate), 1);
  assert.deepEqual(duplicate.links, [newFirstId, "prompt"]);
  assert.equal(duplicate.inputDirty, true);

  assert.equal(clearInputDirty(image), true);
  assert.equal("inputDirty" in image, false);
  assert.equal(clearInputDirty(image), false);
});

test("artifact views resolve as read-only file sources in picture helpers and graph rules", () => {
  const { board, node } = freshBoard();
  const job = jobFor("wb_aaaaaaaaaa");
  materializeWhiteboxRun(board, node, job);
  const first = artifact(board, job.id, "first");
  const guide = artifact(board, job.id, "guide");
  const blend = artifact(board, job.id, "blend");
  const image = createNode("image", 400, 0, [first.id], () => "img1");
  const video = createNode("video", 500, 0, [], () => "vid1");
  const text = createNode("text", 0, 0, [], () => "txt1");
  board.nodes.push(image, video, text);

  assert.equal(isPic(first), true);
  assert.equal(isPic(guide), false);
  assert.equal(isGen(first), false);
  assert.deepEqual(imagesForNode(board, image), [first]);
  const index = pictureIndex(board);
  assert.deepEqual(index.inputs.get(image), [first]);
  assert.deepEqual(index.consumers.get(first), [image]);

  assert.equal(canConnect(board, first, image), true);
  assert.equal(canConnect(board, first, video), true);
  assert.equal(canConnect(board, guide, image), false);
  assert.equal(canConnect(board, guide, video), true);
  assert.equal(canConnect(board, blend, video), false);
  assert.equal(canConnect(board, blend, image), false);
  assert.equal(canConnect(board, blend, node), false);
  // The parent node id is not a port source.
  assert.equal(canConnect(board, node, image), false);
  assert.equal(canConnect(board, node, video), false);
  // Whitebox accepts prompts, image files/results and .blend import files.
  const textFile = createNode("file", 0, 100, [], () => "fileimg");
  textFile.path = "D:/refs/room.png";
  const blendFile = createNode("file", 0, 200, [], () => "fileblend");
  blendFile.path = "D:/refs/room.blend";
  const videoFile = createNode("file", 0, 300, [], () => "filevideo");
  videoFile.path = "D:/refs/clip.mp4";
  const imageResult = createNode("image", 700, 0, [], () => "imgres");
  imageResult.path = "D:/out/colored.png";
  board.nodes.push(textFile, blendFile, videoFile, imageResult);
  assert.equal(canConnect(board, text, node), true);
  assert.equal(canConnect(board, textFile, node), true);
  assert.equal(canConnect(board, imageResult, node), true);
  // The existing image already consumes this parent's port: a new edge back
  // into the parent would close a cycle.
  assert.equal(canConnect(board, image, node), false);
  assert.equal(canConnect(board, blendFile, node), true);
  assert.equal(canConnect(board, videoFile, node), false);
  // Feeding a parent's own output port back into it is a cycle.
  assert.equal(canConnect(board, first, node), false);

  assert.equal(toggleConnection(board, first.id, image.id), true); // toggles an existing link off
  assert.equal(image.links.includes(first.id), false);
  assert.equal(toggleConnection(board, first.id, image.id), true);
  assert.equal(image.links.includes(first.id), true);
  assert.equal(toggleConnection(board, text.id, node.id), true);
  assert.ok(node.links.includes(text.id));
  assert.equal(toggleConnection(board, guide.id, image.id), false);
  assert.equal(toggleConnection(board, blend.id, video.id), false);
  assert.deepEqual(video.links, []);
});

test("artifact connections that would close a cycle through the parent are rejected", () => {
  const node = createNode("whitebox", 0, 0, ["imgcycle"], () => "wbcycle");
  const image = createNode("image", 400, 0, [], () => "imgcycle");
  const board = { nodes: [node, image], artifacts: [] };
  const job = jobFor("wb_cccccccccc");
  materializeWhiteboxRun(board, node, job);
  const first = artifact(board, job.id, "first");
  assert.equal(canConnect(board, first, image), false);
  assert.equal(toggleConnection(board, first.id, image.id), false);
  assert.deepEqual(image.links, []);

  node.links = [];
  assert.equal(canConnect(board, first, image), true);
  assert.equal(toggleConnection(board, first.id, image.id), true);
  assert.deepEqual(image.links, [first.id]);
});

test("BoardStore.getNode resolves both nodes and artifacts with node precedence", () => {
  const { board, node } = freshBoard();
  const job = jobFor("wb_aaaaaaaaaa");
  materializeWhiteboxRun(board, node, job);
  const store = new BoardStore({ index: 0, boards: [board] });
  assert.equal(store.getNode(node.id), node);
  const first = artifact(board, job.id, "first");
  assert.equal(store.getNode(first.id), first);
  assert.equal(store.getNode("nope"), undefined);
  const clash = { id: first.id, k: "text", links: [] };
  board.nodes.push(clash);
  assert.equal(findBoardEntry(board, first.id), clash);
  assert.equal(store.getNode(first.id), clash);
});

test("removeWhiteboxNodeArtifacts only clears the specified node's ports", () => {
  const nodeA = createNode("whitebox", 0, 0, [], () => "wbA");
  const nodeB = createNode("whitebox", 0, 300, [], () => "wbB");
  const board = { nodes: [nodeA, nodeB], artifacts: [] };
  materializeWhiteboxRun(board, nodeA, jobFor("wb_aaaaaaaaaa"));
  materializeWhiteboxRun(board, nodeA, jobFor("wb_bbbbbbbbbb"));
  materializeWhiteboxRun(board, nodeB, jobFor("wb_cccccccccc"));
  const beforeB = structuredClone(board.artifacts.filter((item) => item.sourceNodeId === nodeB.id));
  const removed = removeWhiteboxNodeArtifacts(board, nodeA.id);
  assert.equal(removed.length, 10);
  assert.deepEqual(board.artifacts, beforeB);
  assert.equal(removeWhiteboxNodeArtifacts(board, "missing").length, 0);
  assert.deepEqual(board.artifacts, beforeB);
});

test("clearWhiteboxNodeRunState makes a duplicated definition independent", () => {
  const node = createNode("whitebox", 10, 20, ["p"], () => "orig");
  node.p.aspect = "9:16";
  Object.assign(node, {
    job: "wb_aaaaaaaaaa",
    submissionId: "tok",
    busy: true,
    completed: true,
    msg: "已完成",
    inputDirty: true,
    started: 1,
    finishedAt: 2,
    last: { description: "x" },
    result: { id: "wb_aaaaaaaaaa" },
    failed: "x",
  });
  node.whitebox = { currentRunId: "wb_aaaaaaaaaa", runs: [{ jobId: "wb_aaaaaaaaaa", ordinal: 1 }] };
  const copy = structuredClone(node);
  copy.id = "copy1";
  clearWhiteboxNodeRunState(copy);
  assert.deepEqual(copy.whitebox, { currentRunId: "", runs: [] });
  for (const key of [
    "job",
    "result",
    "busy",
    "completed",
    "msg",
    "inputDirty",
    "submissionId",
    "started",
    "finishedAt",
    "last",
    "failed",
  ]) {
    assert.equal(key in copy, false, key);
  }
  assert.deepEqual(copy.p, { aspect: "9:16" });
  assert.deepEqual(copy.links, ["p"]);
  assert.equal(copy.k, "whitebox");
  assert.notEqual(copy.whitebox, node.whitebox);
  assert.equal(node.whitebox.currentRunId, "wb_aaaaaaaaaa");
  assert.equal(node.job, "wb_aaaaaaaaaa");
});

test("legacy archives without artifacts still normalize and validate", () => {
  const legacy = {
    index: 0,
    boards: [{ title: "旧画布", nodes: [{ id: "t", k: "text", links: ["f"] }, { id: "f", k: "file", links: [] }] }],
  };
  const normalized = normalizeBoardArchive(legacy);
  assert.deepEqual(normalized.db.boards[0].artifacts, []);
  assert.deepEqual(normalized.db.boards[0].nodes[0].links, ["f"]);
  assert.equal("artifacts" in legacy.boards[0], false);
  const inspected = inspectBoardArchive(JSON.stringify(legacy));
  assert.equal(inspected.status, "VALID");
  assert.deepEqual(inspected.db.boards[0].artifacts, []);
});

test("normalize keeps valid node→artifact links and artifact unknown fields while stripping dangling links", () => {
  const { board, node } = freshBoard();
  const job = jobFor("wb_aaaaaaaaaa");
  materializeWhiteboxRun(board, node, job);
  const first = artifact(board, job.id, "first");
  first.customField = { keep: true };
  const text = createNode("text", 0, 0, [], () => "txt");
  const image = createNode("image", 400, 0, [], () => "img");
  image.links = [first.id, "ghost", text.id];
  board.nodes.push(text, image);
  node.links = [text.id];

  const normalized = normalizeBoardArchive({ index: 0, boards: [board] });
  const fresh = normalized.db.boards[0];
  assert.deepEqual(fresh.nodes.find((n) => n.id === "img").links, [first.id, text.id]);
  assert.deepEqual(fresh.artifacts.find((item) => item.id === first.id), first);
  assert.equal(fresh.artifacts.find((item) => item.id === first.id).customField.keep, true);
  assert.ok(normalized.issues.some((item) => item.endsWith(".links.dangling")));
  assert.deepEqual(image.links, [first.id, "ghost", text.id]);
  assert.equal(image.links.includes("ghost"), true);

  board.artifacts = "not-an-array";
  const repaired = normalizeBoardArchive({ index: 0, boards: [board] });
  assert.deepEqual(repaired.db.boards[0].artifacts, []);
  assert.ok(repaired.issues.includes("board-0.artifacts"));
});

test("media collection, backup round-trip and canvas duplication keep artifact media and links", () => {
  const { board, node } = freshBoard();
  const job = jobFor("wb_aaaaaaaaaa");
  materializeWhiteboxRun(board, node, job);
  const first = artifact(board, job.id, "first");
  const image = createNode("image", 400, 0, [first.id], () => "img");
  board.nodes.push(image);

  const paths = mediaPaths([board]);
  for (const role of WHITEBOX_ROLES) assert.ok(paths.includes(artifact(board, job.id, role).path));
  assert.ok(paths.includes(first.path));

  const backup = createBackup({ index: 0, boards: [board] });
  assert.ok(backup.mediaPaths.includes(first.path));
  const parsed = parseBackup(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.boards[0].artifacts, board.artifacts);
  assert.deepEqual(
    parsed.boards[0].nodes.find((n) => n.id === "img").links,
    [first.id],
  );

  const copy = duplicateBoard(board);
  assert.deepEqual(copy.artifacts, board.artifacts);
  assert.notEqual(copy.artifacts[0], board.artifacts[0]);
  assert.deepEqual(copy.nodes.find((n) => n.id === "img").links, [first.id]);
  assert.equal(copy.nodes.find((n) => n.k === "whitebox").whitebox.currentRunId, job.id);
});
