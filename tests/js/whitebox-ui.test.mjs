import test from "node:test";
import assert from "node:assert/strict";

import {
  artifactUrl,
  isWhiteboxActive,
  whiteboxResultHtml,
  whiteboxStageLabel,
} from "../../js/whitebox-ui.js";

test("stage labels distinguish active, succeeded, failed and cancelled states", () => {
  assert.equal(whiteboxStageLabel({ status: "queued", stage: "queued" }), "排队中");
  assert.equal(whiteboxStageLabel({ status: "running", stage: "author" }), "AI 编写 Blender 程序");
  assert.equal(whiteboxStageLabel({ status: "running", stage: "build" }), "Blender 建模");
  assert.equal(whiteboxStageLabel({ status: "running", stage: "render" }), "Blender 白模渲染");
  assert.equal(whiteboxStageLabel({ status: "running", stage: "review" }), "真实渲染复核");
  assert.equal(whiteboxStageLabel({ status: "running", stage: "generate_video" }), "本机 AI 生成视频");
  assert.equal(whiteboxStageLabel({ status: "succeeded", stage: "done" }), "已完成 · 白模与成片已就绪");
  assert.equal(whiteboxStageLabel({ status: "cancelled", stage: "cancelled" }), "已取消");
  assert.match(whiteboxStageLabel({ status: "failed", stage: "generate_video" }), /失败.*本机 AI 生成视频/);
  assert.equal(isWhiteboxActive({ status: "running" }), true);
  assert.equal(isWhiteboxActive({ status: "succeeded" }), false);
});

test("artifact URLs are encoded and never join traversal outside the job route", () => {
  assert.equal(
    artifactUrl("wb_0123456789", "attempt-01/renders/首 帧.png"),
    "/prod/whitebox/file/wb_0123456789/attempt-01/renders/%E9%A6%96%20%E5%B8%A7.png",
  );
  assert.equal(
    artifactUrl("wb_1", "/leading/../odd path.mp4"),
    "/prod/whitebox/file/wb_1/leading/odd%20path.mp4",
  );
});

test("result HTML keeps whitebox previews and final video paired, with downloads", () => {
  const job = {
    id: "wb_0123456789",
    status: "succeeded",
    stage: "done",
    source: { description: "卧室镜头", mode: "generate" },
    limits: { maxAttempts: 4 },
    createdAt: "2026-12-18T05:00:00.000Z",
    attempts: [{ n: 1, status: "kept", summary: "有床的卧室", review: { verdict: "pass", issues: [] } }],
    artifacts: {
      first: "/prod/whitebox/file/wb_0123456789/attempt-01/renders/first.png",
      last: "/prod/whitebox/file/wb_0123456789/attempt-01/renders/last.png",
      guide: "/prod/whitebox/file/wb_0123456789/attempt-01/renders/guide.mp4",
      blend: "/prod/whitebox/file/wb_0123456789/attempt-01/scene.blend",
      final: "/prod/whitebox/file/wb_0123456789/final/final.mp4",
    },
    video: { status: "done", file: "final/final.mp4" },
  };
  const html = whiteboxResultHtml(job);
  assert.match(html, /首帧白模/);
  assert.match(html, /5 秒白模引导视频/);
  assert.match(html, /最终 AI 成片/);
  assert.match(html, /attempt-01\/renders\/guide\.mp4/);
  assert.match(html, /final\/final\.mp4/);
  assert.match(html, /下载可编辑 \.blend/);
  assert.match(html, /下载最终成片/);
  assert.match(html, /第 1 轮/);
  assert.match(html, /有床的卧室/);
});

test("failed whitebox does not pretend final video exists", () => {
  const html = whiteboxResultHtml({
    id: "wb_aaaaaaaaaa",
    status: "failed",
    stage: "failed",
    source: { description: "失败的房间" },
    attempts: [{ n: 1, status: "failed", error: "Blender 运行失败" }],
    artifacts: { first: "/prod/whitebox/file/wb_aaaaaaaaaa/attempt-01/renders/first.png" },
    video: { status: "idle" },
    error: "达到自动返工上限仍无合格白模",
  });
  assert.doesNotMatch(html, /最终 AI 成片/);
  assert.doesNotMatch(html, /下载最终成片/);
  assert.match(html, /本次没有产出合格白模/);
  assert.match(html, /Blender 运行失败/);
});

test("video-stage failure keeps the whitebox and offers video-only retry", () => {
  const html = whiteboxResultHtml({
    id: "wb_bbbbbbbbbb",
    status: "failed",
    stage: "generate_video",
    currentAttempt: 1,
    source: { description: "卧室" },
    attempts: [{ n: 1, status: "kept", summary: "可用白模" }],
    artifacts: { guide: "/prod/whitebox/file/wb_bbbbbbbbbb/attempt-01/renders/guide.mp4" },
    video: { status: "failed", error: "预检冲突" },
    error: "视频预检存在冲突",
  });
  assert.match(html, /白模已经保留/);
  assert.match(html, /只重新生成视频（复用白模）/);
  assert.match(html, /预检冲突/);
  assert.match(html, /5 秒白模引导视频/);
  assert.doesNotMatch(html, /下载最终成片/);
});
