// One-click colored recipe browser flow: real store/runner/UI with deterministic
// model/review endpoints. Covers background board creation, reload recovery,
// open-graph switching, the legacy history list and a gate-failure path.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { WHITEBOX_ROLES } from "../../js/whitebox-graph.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const MODEL_JOB = "wb_aaaaaaaaaa";
const LEGACY_JOB = "wb_01d0000001";
const ROLE_EXT = { first: "png", mid: "png", last: "png", guide: "mp4", blend: "blend" };
const ROLE_MIME = { first: "image/png", mid: "image/png", last: "image/png", guide: "video/mp4", blend: "application/octet-stream" };
const COLOR_PROMPT = "彩色真人实拍：黑色长直发女孩穿紫色针织外套，真实卧室木地板与自然光";
const VIDEO_PROMPT = "从彩色真人首帧继续：女孩走到床边侧身坐下，保持发型服装与房间陈设一致";

function tinyMp4() {
  const tmp = path.join(os.tmpdir(), `tela-wb-recipe-e2e-${process.pid}.mp4`);
  try {
    execFileSync(process.env.FFMPEG_PATH || "ffmpeg", [
      "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=96x54:r=24:d=0.25",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", tmp,
    ], { stdio: "ignore" });
    return fs.readFileSync(tmp);
  } catch {
    return Buffer.alloc(0);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

function modelJob(status) {
  const outputs =
    status === "succeeded"
      ? Object.fromEntries(WHITEBOX_ROLES.map((role) => [role, {
          role,
          path: `D:\\Tela\\e2e\\${MODEL_JOB}\\attempt-01\\${role}.${ROLE_EXT[role]}`,
          url: `/prod/whitebox/file/${MODEL_JOB}/attempt-01/${role}.${ROLE_EXT[role]}`,
          name: `${role}.${ROLE_EXT[role]}`,
          mime: ROLE_MIME[role],
          width: 960,
          height: 544,
          bytes: 1234,
          ...(role === "guide" ? { fps: 24, frames: 120, seconds: 5 } : {}),
        }]))
      : {};
  return {
    id: MODEL_JOB,
    pipeline: "modeling",
    status,
    stage: status === "succeeded" ? "done" : status === "queued" ? "queued" : "render",
    currentAttempt: status === "succeeded" ? 1 : 0,
    attempts: status === "succeeded" ? [{ n: 1, status: "kept", summary: "卧室白模" }] : [],
    events: status === "running" ? [{ at: new Date().toISOString(), stage: "render", message: "第 1 轮：Blender 受控渲染" }] : [],
    outputs,
    updatedAt: "2026-12-18T12:00:00.000+00:00",
  };
}

function legacyJob() {
  const base = `/prod/whitebox/file/${LEGACY_JOB}/attempt-01/renders`;
  return {
    id: LEGACY_JOB,
    status: "succeeded",
    stage: "done",
    source: { description: "旧白模任务", mode: "generate", shot: null },
    limits: { maxAttempts: 4 },
    createdAt: "2026-12-17T10:00:00.000Z",
    attempts: [{
      n: 1,
      status: "kept",
      summary: "旧房间白模",
      review: { verdict: "pass", issues: [] },
      artifacts: { first: `${base}/first.png`, last: `${base}/last.png` },
    }],
    artifacts: {
      first: `${base}/first.png`,
      last: `${base}/last.png`,
      guide: `${base}/guide.mp4`,
      blend: `/prod/whitebox/file/${LEGACY_JOB}/attempt-01/scene.blend`,
      final: `/prod/whitebox/file/${LEGACY_JOB}/final/final.mp4`,
    },
    video: { status: "done", file: "final/final.mp4" },
  };
}

function installRoutes(page, state) {
  const png = PNG;
  const mp4 = tinyMp4();
  const calls = [];
  const record = (pathname, method, body) => calls.push({ pathname, method, body });

  page.route("**/prod/whitebox/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    let body;
    try {
      body = request.postDataJSON();
    } catch {
      body = undefined;
    }
    record(pathname, method, body);
    if (pathname === "/prod/whitebox/health" && method === "GET") {
      return route.fulfill({ json: { brain: { available: true, model: "fake-brain" }, blender: true, studio: { available: true, version: "e2e" } } });
    }
    if (pathname === "/prod/whitebox/jobs" && method === "GET") {
      return route.fulfill({ json: { jobs: state.withLegacy ? [legacyJob()] : [] } });
    }
    if (pathname === `/prod/whitebox/jobs/${LEGACY_JOB}` && method === "GET") {
      return route.fulfill({ json: legacyJob() });
    }
    if (pathname === "/prod/whitebox/assets" && method === "POST") {
      return route.fulfill({
        json: {
          asset: { id: "asset_upload0001", name: "ref.png", kind: "image" },
          path: "D:\\e2e\\uploads\\ref.png",
          url: "/prod/whitebox/asset-file/asset_upload0001",
        },
      });
    }
    if (pathname === "/prod/whitebox/model-jobs" && method === "POST") {
      state.modelPosts.push({ payload: body, headers: request.headers() });
      return route.fulfill({ json: modelJob("queued") });
    }
    if (pathname === `/prod/whitebox/model-jobs/${MODEL_JOB}` && method === "GET") {
      state.modelGets += 1;
      const status = state.allowModelDone ? "succeeded" : "running";
      return route.fulfill({ json: modelJob(status) });
    }
    if (pathname === `/prod/whitebox/model-jobs/${MODEL_JOB}/visual-plan` && method === "POST") {
      state.visualPlans.push(body);
      return route.fulfill({ json: { colorPrompt: COLOR_PROMPT, videoPrompt: VIDEO_PROMPT } });
    }
    if (pathname === "/prod/whitebox/color-review" && method === "POST") {
      state.reviews.push(body);
      if (state.failStill && body?.kind === "still") {
        return route.fulfill({ json: { verdict: "fail", issues: ["仍是灰模分面人偶"], warnings: [] } });
      }
      return route.fulfill({ json: { verdict: "pass", issues: [], warnings: [] } });
    }
    if (pathname === "/prod/whitebox/finalize" && method === "POST") {
      state.finalizes.push(body);
      const key = body?.key || "missing";
      return route.fulfill({
        json: {
          path: `C:\\Tela\\e2e\\exports\\${key}\\final.mp4`,
          url: `/prod/whitebox/exports/${key}/final.mp4`,
          width: 640,
          height: 352,
          fps: 24,
          frames: 120,
          seconds: 5,
          hasAudio: false,
        },
      });
    }
    if (pathname.startsWith("/prod/whitebox/file/") || pathname.startsWith("/prod/whitebox/exports/")) {
      if (pathname.endsWith(".png")) return route.fulfill({ status: 200, contentType: "image/png", body: png });
      if (pathname.endsWith(".mp4")) return route.fulfill({ status: 200, contentType: "video/mp4", body: mp4 });
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.from("BLEND") });
    }
    if (pathname.startsWith("/prod/whitebox/asset-file/")) {
      return route.fulfill({ status: 200, contentType: "image/png", body: png });
    }
    if (method === "POST" && pathname === "/prod/whitebox/jobs") {
      return route.fulfill({ status: 500, json: { detail: "legacy job creation must not be called" } });
    }
    return route.fulfill({ status: 404, json: { detail: "unexpected whitebox route " + pathname } });
  });

  page.route("**/t/api/preview-cmd", async (route) => {
    const payload = route.request().postDataJSON();
    state.previews.push(payload);
    return route.fulfill({
      json: {
        vram_plan: { level: "ok", summary: "ok", vram_budget_gb: 0 },
        readiness: { ready: true, reasons: [] },
        conflicts: [],
      },
    });
  });
  page.route("**/t/api/generate/image", async (route) => {
    state.generates.push({ kind: "image", payload: route.request().postDataJSON() });
    return route.fulfill({ json: { tasks: [{ id: "job-color" }] } });
  });
  page.route("**/t/api/generate/video", async (route) => {
    state.generates.push({ kind: "video", payload: route.request().postDataJSON() });
    return route.fulfill({ json: { tasks: [{ id: "job-video" }] } });
  });
  page.route("**/t/api/history/job-color", (route) =>
    route.fulfill({
      json: {
        task: {
          id: "job-color",
          status: "done",
          result_url: "/media/colored.png",
          result: { path: "C:\\Tela\\e2e\\out\\colored.png" },
          elapsed_sec: 1,
        },
      },
    }),
  );
  page.route("**/t/api/history/job-video", (route) =>
    route.fulfill({
      json: {
        task: {
          id: "job-video",
          status: "done",
          result_url: "/media/raw.mp4",
          result: { path: "C:\\Tela\\e2e\\out\\raw.mp4" },
          elapsed_sec: 1,
        },
      },
    }),
  );
  page.route("**/media/colored.png", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
  page.route("**/media/raw.mp4", (route) => route.fulfill({ status: 200, contentType: "video/mp4", body: mp4 }));
  return calls;
}

function freshState(overrides = {}) {
  return {
    allowModelDone: false,
    failStill: false,
    withLegacy: true,
    modelGets: 0,
    modelPosts: [],
    visualPlans: [],
    reviews: [],
    finalizes: [],
    previews: [],
    generates: [],
    ...overrides,
  };
}

function seedDb() {
  return {
    index: 0,
    boards: [
      {
        title: "我的编辑画布",
        x: 0,
        y: 0,
        z: 1,
        artifacts: [],
        nodes: [{ id: "editText", k: "text", x: 80, y: 90, links: [], text: "正在编辑的无关内容", p: {} }],
      },
    ],
  };
}

async function openDialog(page, base) {
  await page.goto(base);
  await page.waitForFunction(() => window.telaCanvas?.getBoard);
  await page.locator('[data-action="whitebox-open"]').first().click();
  await page.waitForSelector("#whiteboxDialog[open]");
}

export async function runWhiteboxRecipeSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, label) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, label);
  };
  const check = (condition, label) => {
    counts.assertions++;
    assert.ok(condition, label);
  };

  async function scenario(title, state, run) {
    const before = counts.assertions;
    const context = await browser.newContext({ viewport: { width: 1500, height: 980 } });
    const page = await context.newPage();
    const errors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await context.addInitScript((db) => {
      if (location.protocol !== "http:") return;
      if (!localStorage.telaBoards) localStorage.telaBoards = JSON.stringify(db);
    }, seedDb());
    await context.route((url) => url.origin !== base, (route) => route.abort());
    const calls = installRoutes(page, state);
    try {
      await run(page, state, calls);
      eq(errors, [], "no page errors");
      eq(consoleErrors, [], "no console errors");
      counts.cases++;
      console.log(`PASS ${title} · ${counts.assertions - before} assertions`);
    } finally {
      await context.close();
    }
  }

  try {
    await scenario("quick entry runs the colored recipe in the background, survives reload and opens the graph only on click", freshState(), async (page, state, calls) => {
      await openDialog(page, base);
      await page.waitForFunction(() => (document.querySelector("#whiteboxHistory")?.innerText || "").includes("旧白模任务"));
      check((await page.locator("#whiteboxHistory").innerText()).includes("旧白模任务"), "legacy history still listed");
      check((await page.locator("#whiteboxResult").innerText()).includes("旧白模任务"), "legacy job result still readable");
      check((await page.locator("#whiteboxResult").innerText()).includes("下载最终成片"), "legacy final still downloadable");

      await page.locator("#whiteboxDescription").fill("图中的小女孩慢慢走到床上睡觉");
      await page.locator("#whiteboxRefs").setInputFiles({
        name: "ref.png",
        mimeType: "image/png",
        buffer: PNG,
      });
      await page.locator("#whiteboxGenerate").click();
      await page.waitForFunction(() => document.querySelector("#whiteboxRecipe .wbRecipeCard"));
      const started = await page.evaluate(() => {
        const db = JSON.parse(localStorage.telaBoards);
        return {
          index: db.index,
          boards: db.boards.map((board) => ({ title: board.title, id: board.id, recipe: board.recipe || null })),
          current: window.telaCanvas.getBoard().title,
        };
      });
      eq(started.index, 0, "current board index unchanged while the recipe starts");
      eq(started.current, "我的编辑画布", "current board unchanged");
      eq(started.boards.length, 2, "recipe created a separate board");
      eq(started.boards[0].title, "我的编辑画布", "original board still first");
      check(started.boards[1].title.startsWith("白模出片 · "), "recipe board title");
      check(Boolean(started.boards[1].recipe), "recipe persisted on the new board");
      eq(started.boards[1].recipe.status, "running", "recipe is running in the background");
      eq(started.boards[1].recipe.stage, "modeling", "recipe is at modeling");
      check(
        (await page.locator("#whiteboxRecipe").innerText()).includes("白模建模"),
        "dialog shows recipe stage",
      );
      eq(state.modelPosts.length, 1, "one modeling submission");
      eq(state.modelPosts[0].payload.description, "图中的小女孩慢慢走到床上睡觉", "description sent");
      eq(state.modelPosts[0].payload.aspect, "16:9", "aspect");
      eq(state.modelPosts[0].payload.refPaths, ["D:\\e2e\\uploads\\ref.png"], "uploaded ref path wired");
      check(/^[0-9a-f-]{36}$/.test(state.modelPosts[0].headers["x-tela-submission"] || ""), "receipt token");
      eq(
        calls.some((call) => call.method === "POST" && call.pathname === "/prod/whitebox/jobs"),
        false,
        "quick entry never posts the legacy /jobs route",
      );
      check(
        (await page.locator("#whiteboxHistory").innerText()).includes("旧白模任务"),
        "legacy history remains after starting a recipe",
      );

      // Let the modeled job finish after a real reload; startup resume + polling
      // must continue the same recipe to done without user interaction.
      state.allowModelDone = true;
      await page.reload();
      await page.waitForFunction(() => window.telaCanvas?.getBoard);
      await page.waitForFunction(
        () => {
          const db = JSON.parse(localStorage.telaBoards);
          return db.boards.some((board) => board.recipe?.status === "done");
        },
        null,
        { timeout: 20000 },
      );
      const done = await page.evaluate(() => {
        const db = JSON.parse(localStorage.telaBoards);
        const index = db.boards.findIndex((board) => board.recipe);
        const board = db.boards[index];
        const recipe = board.recipe;
        const map = recipe.nodes;
        const byId = (id) => board.nodes.find((node) => node.id === id);
        const image = byId(map.colorImageId);
        const video = byId(map.videoId);
        return {
          index: db.index,
          current: window.telaCanvas.getBoard().title,
          boardId: board.id,
          status: recipe.status,
          stage: recipe.stage,
          error: recipe.error,
          finalReport: recipe.finalReport,
          colorText: byId(map.colorPromptId).text,
          videoText: byId(map.videoPromptId).text,
          colorPromptId: map.colorPromptId,
          colorImageId: map.colorImageId,
          videoPromptId: map.videoPromptId,
          imageLinks: image.links,
          videoLinks: video.links,
          imagePath: image.path,
          videoPath: video.path,
          artifacts: board.artifacts.map((a) => ({ role: a.role, id: a.id, path: a.path })),
          artifactCount: board.artifacts.length,
          modelShown: byId(map.modelId).completed === true,
        };
      });
      eq(done.index, 0, "index stayed on the original board after background completion");
      eq(done.current, "我的编辑画布", "current board still the original after reload");
      eq(done.status, "done", "recipe completed after reload");
      eq(done.stage, "done", "recipe stage done");
      eq(done.error, "", "no recipe error");
      eq(done.finalReport.frames, 120, "final report frames");
      eq(done.finalReport.seconds, 5, "final report seconds");
      eq(done.finalReport.hasAudio, false, "final report silent");
      check(done.finalReport.url.includes(`/exports/${done.boardId}/final.mp4`), "export key/url");
      eq(done.colorText, COLOR_PROMPT, "color prompt filled from visual-plan");
      eq(done.videoText, VIDEO_PROMPT, "video prompt filled from visual-plan");
      eq(done.artifactCount, 5, "five immutable artifacts materialized once");
      eq(done.artifacts.map((item) => item.role), ["first", "mid", "last", "guide", "blend"], "artifact roles");
      const first = done.artifacts.find((item) => item.role === "first");
      eq(done.imageLinks, [done.colorPromptId, first.id], "image receives first artifact after its prompt");
      eq(done.videoLinks, [done.colorImageId, done.videoPromptId], "video only receives the colored image and video prompt");
      eq(done.videoPath, "C:\\Tela\\e2e\\out\\raw.mp4", "raw video path retained on node");
      eq(done.imagePath, "C:\\Tela\\e2e\\out\\colored.png", "colored still path retained on node");
      eq(done.modelShown, true, "model node remains completed");

      // The real adapters carried the right payloads through the recipe.
      eq(state.visualPlans.length, 1, "visual-plan called once");
      eq(state.visualPlans[0], {}, "visual-plan body empty");
      eq(state.modelPosts.length, 1, "model still submitted once across reload");
      eq(state.reviews.map((item) => item.kind), ["still", "clip"], "both color reviews in order");
      eq(state.reviews[0].path, "C:\\Tela\\e2e\\out\\colored.png", "still review checks the colored still return");
      eq(state.reviews[1].path, "C:\\Tela\\e2e\\out\\raw.mp4", "clip review checks the raw video");
      eq(state.finalizes.length, 1, "finalize called once");
      eq(state.finalizes[0].path, "C:\\Tela\\e2e\\out\\raw.mp4", "finalize consumes the raw video");
      eq(state.finalizes[0].key, done.boardId, "finalize key is the recipe id");
      eq(state.generates.map((item) => item.kind), ["image", "video"], "Tela image then video");
      const imagePayload = state.generates[0].payload;
      eq(imagePayload.canvas_path, first.path, "inpaint canvas_path is the first artifact");
      eq(imagePayload.prompt, COLOR_PROMPT, "inpaint prompt is the generated color prompt");
      const videoPayload = state.generates[1].payload;
      eq(videoPayload.first_frame, "C:\\Tela\\e2e\\out\\colored.png", "FL2VA first_frame is the colored still");
      eq(videoPayload.prompt, VIDEO_PROMPT, "video prompt is the generated video prompt");
      eq(state.generates[1].payload.last_frame, undefined, "no last frame in the default recipe");
      for (const item of done.artifacts.filter((artifact) => artifact.role !== "first")) {
        check(JSON.stringify(state.generates).includes(JSON.stringify(item.path)) === false, "non-first gray artifact path never sent to Studio");
      }
      check(JSON.stringify(state.generates).includes("uploads\\\\ref.png") === false, "raw reference never sent to Studio image/video");

      // Open the dialog once more after reload: the latest completed recipe
      // card must be there, and only its button switches the board.
      await page.locator('[data-action="whitebox-open"]').first().click();
      await page.waitForSelector("#whiteboxDialog[open]");
      await page.waitForSelector('#whiteboxRecipe .wbRecipeCard[data-recipe-status="done"]');
      check((await page.locator("#whiteboxRecipe").innerText()).includes("已完成"), "done stage shown in dialog");
      check((await page.locator("#whiteboxHistory").innerText()).includes("旧白模任务"), "legacy history still listed after completion");
      eq(await page.evaluate(() => window.telaCanvas.getBoard().title), "我的编辑画布", "dialog does not switch the board");
      await page.locator('#whiteboxRecipe [data-wb-action="open-recipe"]').click();
      await page.waitForFunction(() => window.telaCanvas.getBoard().title.startsWith("白模出片 · "));
      eq(await page.evaluate(() => JSON.parse(localStorage.telaBoards).index), 1, "open graph switches to the recipe board");
      check((await page.locator("#whiteboxDialog").evaluate((dialog) => !dialog.open)), "dialog closes after opening graph");
      const selected = await page.evaluate(() => document.querySelector("#cards article.current")?.id || "");
      const videoNodeId = await page.evaluate(() => window.telaCanvas.getBoard().recipe.nodes.videoId);
      eq(selected, videoNodeId, "completed recipe focuses the video node");
      eq(
        await page.evaluate(() => document.querySelectorAll("#cards article").length),
        await page.evaluate(() => window.telaCanvas.getBoard().nodes.length),
        "artifacts are not rendered as ordinary node cards",
      );
    });

    await scenario("a failed color gate stops before video and its button opens the failed image node", freshState({ allowModelDone: true, failStill: true, withLegacy: false }), async (page, state) => {
      await openDialog(page, base);
      await page.locator("#whiteboxDescription").fill("失败的静帧颜色门禁");
      await page.locator("#whiteboxGenerate").click();
      await page.waitForFunction(
        () => {
          const db = JSON.parse(localStorage.telaBoards);
          return db.boards.some((board) => board.recipe?.status === "failed");
        },
        null,
        { timeout: 20000 },
      );
      const failed = await page.evaluate(() => {
        const db = JSON.parse(localStorage.telaBoards);
        const board = db.boards.find((item) => item.recipe);
        return { status: board.recipe.status, stage: board.recipe.stage, error: board.recipe.error, issues: board.recipe.issues, index: db.index };
      });
      eq(failed.status, "failed", "recipe failed");
      eq(failed.stage, "color_review_failed", "failed at still color gate");
      eq(failed.issues, ["仍是灰模分面人偶"], "failed issues saved");
      check(failed.error.includes("仍是灰模分面人偶"), "failed error readable");
      eq(failed.index, 0, "failure still keeps the current board");
      eq(state.generates.map((item) => item.kind), ["image"], "video was never submitted after the still gate failed");
      eq(state.finalizes.length, 0, "no finalize after a failed gate");
      eq(state.reviews.map((item) => item.kind), ["still"], "only the still review ran");
      await page.waitForSelector('#whiteboxRecipe .wbRecipeCard[data-recipe-status="failed"]');
      check((await page.locator("#whiteboxRecipe").innerText()).includes("静帧颜色复核未通过"), "failed stage shown");
      check((await page.locator("#whiteboxRecipe").innerText()).includes("仍是灰模分面人偶"), "issues shown");
      const button = page.locator('#whiteboxRecipe [data-wb-action="open-recipe"]');
      eq((await button.innerText()).trim(), "打开节点图处理", "failed action label");
      await button.click();
      await page.waitForFunction(() => window.telaCanvas.getBoard().recipe?.status === "failed");
      const focused = await page.evaluate(() => ({
        current: document.querySelector("#cards article.current")?.id || "",
        imageId: window.telaCanvas.getBoard().recipe.nodes.colorImageId,
      }));
      eq(focused.current, focused.imageId, "failed recipe focuses the failed image node");
      check((await page.locator("#cards").innerText()).includes("静帧颜色复核未通过") === false, "failure stays in the quick dialog, not baked into the canvas card");
    });
  } finally {
    await browser.close();
  }
  return counts;
}
