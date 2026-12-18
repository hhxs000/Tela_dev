import assert from "node:assert/strict";
import test from "node:test";

import { connectionRule, createNode } from "../../js/board-graph.js";
import {
  WHITEBOX_ROLES,
  artifactRecordId,
  materializeWhiteboxRun,
  removeWhiteboxNodeArtifacts,
  stripWhiteboxArtifactLinks,
  whiteboxArtifacts,
  whiteboxLatestRun,
  whiteboxPortRowHtml,
  whiteboxPortsHtml,
  whiteboxVersionLabel,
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

function jobFor(id, ordinal = 1) {
  return {
    id,
    pipeline: "modeling",
    status: "succeeded",
    stage: "done",
    currentAttempt: 1,
    attempts: [{ n: 1, status: "kept", summary: `卧室白模第 ${ordinal} 版` }],
    outputs: Object.fromEntries(WHITEBOX_ROLES.map((role) => [role, outputFor(role, id)])),
    updatedAt: "2026-12-18T12:00:00.000+00:00",
  };
}

function boardWithJob(jobId = "wb_aaaaaaaaaa") {
  const node = createNode("whitebox", 0, 0, [], () => "wbm");
  const board = { title: "白模", nodes: [node], artifacts: [] };
  const job = jobFor(jobId);
  materializeWhiteboxRun(board, node, job);
  return { board, node, job };
}

function tagForPort(html, id) {
  const match = html.match(new RegExp(`<[^>]*data-wb-port="${id}"[^>]*>`));
  return match ? match[0] : "";
}

test("the card's artifact markup renders five distinct typed ports without creating nodes", () => {
  const { board, node } = boardWithJob();
  const nodesBefore = board.nodes.length;
  const artifacts = whiteboxArtifacts(board, node.id);
  assert.equal(artifacts.length, 5);
  const html = whiteboxPortsHtml(artifacts);
  assert.equal(board.nodes.length, nodesBefore);
  assert.equal(artifacts.length, 5);

  for (const role of WHITEBOX_ROLES) {
    assert.match(html, new RegExp(`data-wb-role="${role}"`));
  }
  for (const label of ["首帧", "中帧", "尾帧", "引导视频", "Blender 工程"]) {
    assert.ok(html.includes(`<b>${label}</b>`), label);
  }
  const portIds = [...html.matchAll(/data-wb-port="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(portIds, artifacts.map((item) => item.id));
  assert.equal(new Set(portIds).size, 5);
  for (const id of portIds) {
    const tag = tagForPort(html, id);
    assert.ok(tag.length > 0, id);
    assert.ok(!tag.startsWith("<button"), "artifact handles are not buttons");
    assert.ok(tag.includes(`id="wbport-${id}"`), "unique DOM id for measuring");
  }
  for (const role of ["first", "mid", "last", "guide"]) {
    const tag = tagForPort(html, artifactRecordId("wb_aaaaaaaaaa", role));
    assert.ok(tag.includes('data-wb-drag="1"'), `${role} is draggable`);
    assert.ok(tag.includes("cursor") === false);
  }
  const blendId = artifactRecordId("wb_aaaaaaaaaa", "blend");
  const blendTag = tagForPort(html, blendId);
  assert.ok(!blendTag.includes("data-wb-drag"), "blend has no drag attribute");
  assert.ok(!blendTag.includes("<button"));
  assert.ok(!/draggable\s*=\s*["']true["']/.test(blendTag));
  const blendRow = html.slice(html.indexOf(`data-wb-artifact="${blendId}"`));
  assert.ok(blendRow.includes('data-lucide="box"'));
  assert.ok(html.includes("<video "), "guide has a video poster/preload");
  assert.equal((html.match(/<img /g) || []).length, 3, "only the three frames use img thumbnails");
  assert.equal((html.match(/class="wbPortDownload"/g) || []).length, 5);
  assert.ok(html.includes('download="'));
  assert.ok(blendRow.includes('download="blend.blend"'));
  assert.ok(blendRow.includes('href="/prod/whitebox/file/wb_aaaaaaaaaa/attempt-01/blend.blend"'));
  assert.ok(html.includes(`title="首帧`));
  assert.ok(html.includes("首帧 · image/png"), "title exposes the type and version only");
  assert.ok(!html.includes(artifacts[0].path), "artifact UI never displays an absolute local path");
});

test("empty or missing artifacts show run/missing hints, never fake thumbnails", () => {
  const empty = whiteboxPortsHtml([]);
  assert.match(empty, /运行成功/);
  assert.equal(empty.includes("data-wb-port"), false);
  assert.equal(empty.includes("<img"), false);
  assert.equal(empty.includes("<video"), false);
  assert.match(whiteboxPortsHtml(null), /运行成功/);

  const missing = whiteboxPortRowHtml({
    id: "wba_x_first",
    role: "first",
    versionOrdinal: 1,
    path: "",
    url: "",
    name: "first.png",
  });
  assert.match(missing, /文件缺失/);
  assert.equal(missing.includes("<img"), false);
  assert.equal(missing.includes("data-wb-port"), false);
});

test("artifact HTML escapes unknown metadata and keeps roles addressable", () => {
  const { board, node } = boardWithJob();
  const first = whiteboxArtifacts(board, node.id).find((item) => item.role === "first");
  const evil = {
    ...first,
    name: '<img src=x onerror="alert(1)">.png',
    path: 'D:\\out\\a&b<first>.png',
  };
  const html = whiteboxPortRowHtml(evil);
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;.png"));
  assert.ok(!html.includes("D:\\out"));
  assert.ok(!html.includes("a&amp;b&lt;first&gt;.png"));
  assert.ok(html.includes(`data-wb-port="${first.id}"`));
});

test("version label follows the current successful run (e.g. 版本 2/2)", () => {
  const node = createNode("whitebox", 0, 0, [], () => "wbv");
  assert.equal(whiteboxVersionLabel(node), "尚未运行");
  assert.equal(whiteboxLatestRun(node), null);
  const board = { nodes: [node], artifacts: [] };
  materializeWhiteboxRun(board, node, jobFor("wb_aaaaaaaaaa"));
  assert.equal(whiteboxVersionLabel(node), "版本 1/1");
  const secondJob = jobFor("wb_bbbbbbbbbb", 2);
  secondJob.attempts = [{ n: 1, status: "rejected" }, { n: 2, status: "kept", summary: "第二版" }];
  materializeWhiteboxRun(board, node, secondJob);
  assert.equal(whiteboxVersionLabel(node), "版本 2/2");
  assert.equal(whiteboxLatestRun(node).jobId, secondJob.id);
  assert.equal(whiteboxLatestRun(node).summary, "第二版");
});

test("removing a whitebox node strips its artifacts and all links to them, keeping other owners", () => {
  const a = createNode("whitebox", 0, 0, [], () => "wbA");
  const b = createNode("whitebox", 0, 300, [], () => "wbB");
  const image = createNode("image", 400, 0, [], () => "img");
  const board = { nodes: [a, b, image], artifacts: [] };
  materializeWhiteboxRun(board, a, jobFor("wb_aaaaaaaaaa"));
  materializeWhiteboxRun(board, b, jobFor("wb_bbbbbbbbbb"));
  const aFirst = artifactRecordId("wb_aaaaaaaaaa", "first");
  const bFirst = artifactRecordId("wb_bbbbbbbbbb", "first");
  image.links = [aFirst, "plain", bFirst];

  const removed = removeWhiteboxNodeArtifacts(board, a.id);
  assert.equal(removed.length, 5);
  assert.equal(board.artifacts.length, 5);
  assert.ok(board.artifacts.every((item) => item.sourceNodeId === b.id));
  const touched = stripWhiteboxArtifactLinks(board, removed);
  assert.equal(touched, 1);
  assert.deepEqual(image.links, ["plain", bFirst]);
  assert.equal(stripWhiteboxArtifactLinks(board, ["missing"]), 0);
});

test("connectionRule gives typed reasons for artifact sources and keeps cycle checks", () => {
  const { board, node, job } = boardWithJob();
  const first = board.artifacts.find((item) => item.role === "first");
  const guide = board.artifacts.find((item) => item.role === "guide");
  const blend = board.artifacts.find((item) => item.role === "blend");
  const image = createNode("image", 400, 0, [], () => "img1");
  const video = createNode("video", 500, 0, [], () => "vid1");
  const seed = createNode("seedvr", 600, 0, [], () => "seed1");
  const cut = createNode("cut", 600, 200, [], () => "cut1");
  const text = createNode("text", 0, 200, [], () => "txt1");
  board.nodes.push(image, video, seed, cut, text);

  assert.deepEqual(connectionRule(board, first, image), { ok: true, reason: "" });
  assert.deepEqual(connectionRule(board, first, video), { ok: true, reason: "" });
  assert.deepEqual(connectionRule(board, guide, video), { ok: true, reason: "" });
  assert.deepEqual(connectionRule(board, guide, cut), { ok: true, reason: "" });
  const guideToImage = connectionRule(board, guide, image);
  assert.equal(guideToImage.ok, false);
  assert.match(guideToImage.reason, /视频|图片/);
  const firstToSeed = connectionRule(board, first, seed);
  assert.equal(firstToSeed.ok, false);
  assert.match(firstToSeed.reason, /图片|不兼容/);
  const blendToVideo = connectionRule(board, blend, video);
  assert.equal(blendToVideo.ok, false);
  assert.match(blendToVideo.reason, /下载|导入/);
  assert.match(connectionRule(board, blend, image).reason, /下载|导入/);
  assert.equal(connectionRule(board, first, text).ok, false);
  // Feeding the owner's own artifact back into it closes a cycle.
  const selfCycle = connectionRule(board, first, node);
  assert.equal(selfCycle.ok, false);
  assert.match(selfCycle.reason, /不兼容|回路/);

  // A second whitebox node can accept this image artifact as a reference.
  const other = createNode("whitebox", 800, 0, [], () => "wb2");
  board.nodes.push(other);
  assert.deepEqual(connectionRule(board, first, other), { ok: true, reason: "" });

  // After materializing the second run, old links are still connectable and
  // carry the same type-based rules.
  const oldFirstId = first.id;
  materializeWhiteboxRun(board, node, jobFor("wb_bbbbbbbbbb"));
  const oldFirst = board.artifacts.find((item) => item.id === oldFirstId);
  const freshImage = createNode("image", 900, 0, [], () => "img2");
  board.nodes.push(freshImage);
  assert.deepEqual(connectionRule(board, oldFirst, freshImage), { ok: true, reason: "" });
  assert.equal(job.id, "wb_aaaaaaaaaa");
});
