import test from "node:test";
import assert from "node:assert/strict";

import {
  artifactUrl,
  isWhiteboxActive,
  RECIPE_STAGE_LABELS,
  whiteboxRecipeProgressHtml,
  whiteboxRecipeStageLabel,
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

function recipeBoard(overrides = {}) {
  const nodes = [
    { id: "model", k: "whitebox", completed: true, links: [] },
    { id: "image", k: "image", completed: true, path: "C:/out/color.png", links: [] },
    { id: "video", k: "video", completed: true, path: "C:/out/raw.mp4", links: [] },
  ];
  for (const [id, patch] of Object.entries(overrides.nodes || {})) {
    Object.assign(nodes.find((node) => node.id === id), patch);
  }
  return {
    id: "wbr_board1",
    nodes,
    recipe: {
      version: 1,
      kind: "whitebox_color_v1",
      id: "wbr_board1",
      status: "running",
      stage: "colorizing",
      nodes: {
        descId: "desc",
        modelId: "model",
        colorPromptId: "cp",
        colorImageId: "image",
        videoPromptId: "vp",
        videoId: "video",
        refIds: [],
      },
      inputs: { description: "卧室走位", refAssets: [] },
      error: "",
      msg: "",
      finalReport: null,
      ...overrides.recipe,
    },
  };
}

test("recipe stage labels cover every active and failed stage", () => {
  assert.equal(whiteboxRecipeStageLabel(null), "尚未创建");
  assert.equal(whiteboxRecipeStageLabel({ status: "queued", stage: "queued" }), "排队中");
  assert.equal(whiteboxRecipeStageLabel({ status: "modeling", stage: "modeling" }), "白模建模");
  assert.equal(whiteboxRecipeStageLabel({ status: "running", stage: "visual_plan" }), "生成下游提示词");
  assert.equal(whiteboxRecipeStageLabel({ status: "running", stage: "colorizing" }), "Tela 图片 · 彩色定妆");
  assert.equal(whiteboxRecipeStageLabel({ status: "running", stage: "color_review" }), "静帧颜色复核");
  assert.equal(whiteboxRecipeStageLabel({ status: "running", stage: "video" }), "Tela 视频 · 首帧续演");
  assert.equal(whiteboxRecipeStageLabel({ status: "running", stage: "final_review" }), "成片颜色复核");
  assert.equal(whiteboxRecipeStageLabel({ status: "running", stage: "finalizing" }), "裁剪 5 秒交付副本");
  assert.equal(whiteboxRecipeStageLabel({ status: "waiting", stage: "modeling" }), "等待本机空闲");
  assert.equal(whiteboxRecipeStageLabel({ status: "done", stage: "done" }), RECIPE_STAGE_LABELS.done);
  assert.equal(whiteboxRecipeStageLabel({ status: "failed", stage: "color_review_failed" }), "静帧颜色复核未通过");
  assert.equal(whiteboxRecipeStageLabel({ status: "failed", stage: "finalize_failed" }), "交付裁剪失败");
});

test("running recipe progress shows stage, node states and opens the graph only on click", () => {
  const html = whiteboxRecipeProgressHtml(
    recipeBoard({ nodes: { image: { completed: false, job: "job-1" }, video: { completed: false } } }),
  );
  assert.match(html, /data-recipe-status="running"/);
  assert.match(html, /data-recipe-stage="colorizing"/);
  assert.match(html, /Tela 图片 · 彩色定妆/);
  assert.match(html, /建模：已完成/);
  assert.match(html, /彩色定妆：运行中/);
  assert.match(html, /视频：待运行/);
  assert.match(html, /data-wb-action="open-recipe"/);
  assert.match(html, /data-board="wbr_board1"/);
  assert.match(html, /data-focus="image"/);
  assert.match(html, />查看节点图</);
  assert.doesNotMatch(html, />打开节点图</);
});

test("completed recipe progress offers the final download and the open-graph button", () => {
  const board = recipeBoard({
    recipe: {
      status: "done",
      stage: "done",
      finalReport: {
        url: "/prod/whitebox/exports/wbr_board1/final.mp4",
        path: "C:/exports/final.mp4",
        frames: 120,
        seconds: 5,
      },
      export: { url: "/prod/whitebox/exports/wbr_board1/final.mp4" },
    },
  });
  const html = whiteboxRecipeProgressHtml(board);
  assert.match(html, /data-recipe-status="done"/);
  assert.match(html, /已完成 · 成片可交付/);
  assert.match(html, /建模：已完成/);
  assert.match(html, /最终|交付副本 120 帧/);
  assert.match(html, /\/prod\/whitebox\/exports\/wbr_board1\/final\.mp4/);
  assert.match(html, /下载成片/);
  assert.match(html, />打开节点图</);
  assert.match(html, /data-focus="video"/);
});

test("failed recipe progress shows stage, issues and the failed node, escaping text", () => {
  const html = whiteboxRecipeProgressHtml(
    recipeBoard({
      nodes: { image: { completed: false, failed: "仍是灰模" } },
      recipe: {
        status: "failed",
        stage: "color_review_failed",
        error: "静帧颜色复核未通过：仍是灰模 <img src=x onerror=boom>",
        issues: ["仍是灰模 <script>alert(1)</script>"],
        msg: "",
      },
    }),
  );
  assert.match(html, /data-recipe-status="failed"/);
  assert.match(html, /data-recipe-stage="color_review_failed"/);
  assert.match(html, /静帧颜色复核未通过/);
  assert.match(html, /仍是灰模 &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=boom&gt;/);
  assert.equal(html.includes("<img src=x onerror=boom>"), false);
  assert.match(html, /彩色定妆：失败/);
  assert.match(html, />打开节点图处理</);
  assert.match(html, /data-focus="image"/);
});

test("waiting recipe progress uses the explicit waiting message", () => {
  const html = whiteboxRecipeProgressHtml(
    recipeBoard({
      nodes: { model: { completed: false }, image: { completed: false }, video: { completed: false } },
      recipe: { status: "waiting", stage: "modeling", msg: "等待本机空闲" },
    }),
  );
  assert.match(html, /等待本机空闲/);
  assert.match(html, /建模：待运行/);
  assert.match(html, />查看节点图</);
  assert.match(html, /data-focus="model"/);
  assert.equal(whiteboxRecipeProgressHtml({ recipe: null }), "");
});
