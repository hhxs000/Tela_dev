// Targeted Chrome flow for the whitebox node card, typed artifact ports and
// wiring. The whitebox service and Studio calls are routed to deterministic
// in-memory jobs; everything else uses the normal mock host UI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { artifactRecordId, WHITEBOX_ROLES } from "../../js/whitebox-graph.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const JOB_ID = "wb_aaaaaaaaaa";
const ROLE_EXT = { first: "png", mid: "png", last: "png", guide: "mp4", blend: "blend" };
const ROLE_MIME = {
  first: "image/png",
  mid: "image/png",
  last: "image/png",
  guide: "video/mp4",
  blend: "application/octet-stream",
};

function tinyMp4() {
  const tmp = path.join(os.tmpdir(), `tela-wb-e2e-${process.pid}.mp4`);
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

function jobFor(id, status = "succeeded") {
  const outputs =
    status === "succeeded"
      ? Object.fromEntries(
          WHITEBOX_ROLES.map((role) => [
            role,
            {
              role,
              path: `D:\\Tela\\e2e\\${id}\\attempt-01\\${role}.${ROLE_EXT[role]}`,
              url: `/prod/whitebox/file/${id}/attempt-01/${role}.${ROLE_EXT[role]}`,
              name: `${role}.${ROLE_EXT[role]}`,
              mime: ROLE_MIME[role],
              width: 960,
              height: 544,
              bytes: 1234,
              ...(role === "guide" ? { fps: 24, frames: 120, seconds: 5 } : {}),
            },
          ]),
        )
      : {};
  return {
    id,
    pipeline: "modeling",
    status,
    stage: status === "succeeded" ? "done" : status === "queued" ? "queued" : "render",
    currentAttempt: status === "succeeded" ? 1 : 0,
    attempts: status === "succeeded" ? [{ n: 1, status: "kept", summary: "卧室白模" }] : [],
    events:
      status === "running"
        ? [{ at: new Date().toISOString(), stage: "render", message: "第 1 轮：Blender 受控渲染" }]
        : [],
    outputs,
    updatedAt: "2026-12-18T12:00:00.000+00:00",
  };
}

function seedNodes() {
  const wbText = "图中的小女孩慢慢走到床上睡觉";
  const colorText = "彩色真人实拍：黑色长直发女孩穿紫色针织外套，真实卧室木地板与自然光";
  return [
    {
      id: "wp",
      k: "whitebox",
      x: 40,
      y: 30,
      links: ["wbPrompt"],
      p: { aspect: "16:9" },
      whitebox: { currentRunId: "", runs: [] },
    },
    { id: "wbPrompt", k: "text", x: 40, y: 560, links: [], text: wbText, p: {} },
    { id: "colorPrompt", k: "text", x: 470, y: 480, links: [], text: colorText, p: {} },
    {
      id: "img",
      k: "image",
      x: 480,
      y: 30,
      links: ["colorPrompt"],
      p: { aspect: "16:9", megapixels: "4mp", image_submode: "inpaint" },
    },
    { id: "vPrompt", k: "text", x: 900, y: 360, links: [], text: "镜头缓慢推近", p: {} },
    {
      id: "vid",
      k: "video",
      x: 900,
      y: 30,
      links: ["vPrompt"],
      p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "standard" },
    },
  ];
}

async function dragTo(page, sourceSelector, targetSelector) {
  const source = await page.locator(sourceSelector).first().boundingBox();
  const target = await page.locator(targetSelector).first().boundingBox();
  assert.ok(source && target, "drag source and target are visible");
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2 + 10, source.y + source.height / 2 + 6, { steps: 4 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 14 });
  await page.mouse.up();
}

export async function runWhiteboxNodeSuite({ base, chromePath }) {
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
  const context = await browser.newContext({ viewport: { width: 1500, height: 980 } });
  const page = await context.newPage();
  const errors = [];
  const consoleErrors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const posts = [];
  const previewPayloads = [];
  const generatePayloads = [];
  let jobGets = 0;
  let studioPolls = 0;
  const mp4 = tinyMp4();
  const firstId = artifactRecordId(JOB_ID, "first");
  const blendId = artifactRecordId(JOB_ID, "blend");

  await context.addInitScript((nodes) => {
    if (location.protocol !== "http:") return;
    if (!localStorage.telaBoards) {
      localStorage.telaBoards = JSON.stringify({
        index: 0,
        boards: [{ title: "白模节点测试", x: 0, y: 0, z: 1, nodes }],
      });
    }
  }, seedNodes());
  await context.route((url) => url.origin !== base, (route) => route.abort());

  // Whitebox modeling service stand-in: exactly one accepted job.
  await page.route("**/prod/whitebox/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    if (pathname === "/prod/whitebox/model-jobs" && request.method() === "POST") {
      const payload = request.postDataJSON();
      posts.push({ payload, headers: request.headers() });
      return route.fulfill({ json: jobFor(JOB_ID, "queued") });
    }
    if (pathname === `/prod/whitebox/model-jobs/${JOB_ID}` && request.method() === "GET") {
      jobGets += 1;
      return route.fulfill({ json: jobFor(JOB_ID, jobGets <= 1 ? "running" : "succeeded") });
    }
    if (pathname === `/prod/whitebox/model-jobs/${JOB_ID}/cancel`) {
      return route.fulfill({ json: jobFor(JOB_ID, "cancelled") });
    }
    if (pathname.startsWith(`/prod/whitebox/file/${JOB_ID}/`)) {
      if (pathname.endsWith(".png")) {
        return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
      }
      if (pathname.endsWith(".mp4")) {
        return route.fulfill({ status: 200, contentType: "video/mp4", body: mp4 });
      }
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.from("BLEND") });
    }
    return route.fulfill({ status: 404, json: { detail: "unexpected whitebox route " + pathname } });
  });

  // Studio stand-in for the downstream Tela image node (inpaint).
  await page.route("**/t/api/preview-cmd", async (route) => {
    const payload = route.request().postDataJSON();
    if (payload?.task === "image") previewPayloads.push(payload);
    return route.fulfill({
      json: {
        vram_plan: { level: "ok", summary: "ok", vram_budget_gb: 0 },
        readiness: { ready: true, reasons: [] },
        conflicts: [],
      },
    });
  });
  await page.route("**/t/api/generate/image", async (route) => {
    const payload = route.request().postDataJSON();
    generatePayloads.push(payload);
    return route.fulfill({ json: { tasks: [{ id: "job-new" }] } });
  });
  await page.route("**/t/api/history/job-new", async (route) => {
    studioPolls += 1;
    if (studioPolls <= 2) {
      return route.fulfill({ json: { task: { id: "job-new", status: "running", progress_text: "采样 1 / 8" } } });
    }
    return route.fulfill({
      json: {
        task: {
          id: "job-new",
          status: "done",
          result_url: "/media/whitebox-color.png",
          result: { path: "/tmp/tela-projects/whitebox-color.png" },
          elapsed_sec: 1,
        },
      },
    });
  });
  await page.route("**/media/whitebox-color.png", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
  );

  try {
    await page.goto(base);
    await page.waitForSelector("#wp.gen.whitebox .run");
    eq(await page.locator("#wp [data-wb-port]").count(), 0, "no fake ports before a successful run");
    check((await page.locator("#wp").innerText()).includes("运行成功后"), "idle card shows a run hint");

    // 1) Run the modeling node; wait for the five typed ports.
    await page.locator("#wp .run").click();
    await page.waitForFunction(() => document.querySelectorAll("#wp [data-wb-port]").length === 5);
    eq(posts.length, 1, "one modeling submission");
    eq(posts[0].payload.description, "图中的小女孩慢慢走到床上睡觉", "prompt node text is the description");
    eq(posts[0].payload.aspect, "16:9", "default aspect");
    eq(posts[0].payload.refPaths, [], "no image refs");
    check(/^[0-9a-f-]{36}$/.test(posts[0].headers["x-tela-submission"] || ""), "receipt token sent");
    eq((await page.locator("#wp .badge.wbVersion").innerText()).trim(), "版本 1/1", "version badge");
    eq(
      await page.locator("#wp [data-wb-port]").evaluateAll((els) =>
        els.map((el) => el.closest("[data-wb-role]")?.getAttribute("data-wb-role")),
      ),
      ["first", "mid", "last", "guide", "blend"],
      "five ordered roles in the card",
    );
    check(
      await page.evaluate(
        () => window.telaCanvas.getNode("wp").whitebox?.currentRunId === "wb_aaaaaaaaaa"
          && window.telaCanvas.getBoard().artifacts.length === 5,
      ),
      "artifacts and run materialized",
    );

    // 2) Real pointer drag from the `first` port to the Tela image node.
    await dragTo(page, `[data-wb-port="${firstId}"]`, "#img");
    await page.waitForFunction(
      (id) => window.telaCanvas.getNode("img").links.includes(id),
      firstId,
    );
    const linked = await page.evaluate(
      (id) => ({ links: window.telaCanvas.getNode("img").links, prompt: window.telaCanvas.getNode("colorPrompt").text, id }),
      firstId,
    );
    check(linked.links.includes(firstId), "drag created a link targeting the artifact id");
    check(linked.prompt.includes("彩色真人实拍"), "prompt node still exists");

    // 3) Run the image node: the inpaint payload must carry the artifact path
    //    as canvas_path and the prompt text; the result exists after done.
    await page.locator("#img .run").click();
    await page.waitForFunction(() => window.telaCanvas.getNode("img").completed === true);
    const submitPayload = generatePayloads.find((item) => item?.prompt?.includes("彩色真人实拍"));
    check(Boolean(submitPayload), "image request was sent with the prompt");
    eq(submitPayload.canvas_path.startsWith("D:\\Tela\\e2e\\wb_aaaaaaaaaa\\attempt-01\\first"), true, "canvas_path is the first artifact");
    eq(submitPayload.prompt.includes("彩色真人实拍"), true, "prompt came from the color prompt node");
    check(
      (await page.evaluate(() => window.telaCanvas.getNode("img").url || "")).endsWith(
        "/media/whitebox-color.png",
      ),
      "image result url stored",
    );
    check(
      (await page.evaluate(() => window.telaCanvas.getNode("img").path || "")).includes("whitebox-color.png"),
      "image result path stored",
    );

    // 4) Reload: artifacts/links/result survive, static wires reconnect to the
    //    owned port explicitly (never through the parent node id).
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#wp [data-wb-port]").length === 5);
    await page.waitForFunction((id) => window.telaCanvas.getNode("img").links.includes(id), firstId);
    check(
      await page.evaluate(
        (id) =>
          window.telaCanvas.getNode("img").completed === true &&
          String(window.telaCanvas.getNode("img").url || "").endsWith("/media/whitebox-color.png") &&
          window.telaCanvas.getNode("img").links.includes(id) &&
          window.telaCanvas.getBoard().artifacts.length === 5,
        firstId,
      ),
      "reload kept artifacts, link and result",
    );
    eq(await page.locator(`[data-wb-port="${firstId}"]`).count(), 1, "same port id after reload");

    // 5) Illegal blend -> video drag gives a visible toast and adds no link.
    const videoBefore = await page.evaluate(() => structuredClone(window.telaCanvas.getNode("vid").links));
    const blendCursor = await page
      .locator(`[data-wb-port="${blendId}"]`)
      .evaluate((el) => getComputedStyle(el).cursor);
    eq(blendCursor, "default", ".blend port is not a drag handle visually");
    await dragTo(page, `[data-wb-port="${blendId}"]`, "#vid");
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("仅可下载"));
    check((await page.locator("#toast").innerText()).includes("仅可下载"), "blend drag is refused with reason");
    eq(
      await page.evaluate(() => structuredClone(window.telaCanvas.getNode("vid").links)),
      videoBefore,
      "illegal blend drag changed no link",
    );

    // 6) Delete the modeling node: ports and links vanish, old disk data is
    //    untouched, and the target now lacks its required original image.
    await page.keyboard.press("Delete");
    await page.waitForFunction(() => !window.telaCanvas.getNode("wp"));
    check(
      await page.evaluate(
        (id) =>
          window.telaCanvas.getNode("img").links.includes(id) === false &&
          window.telaCanvas.getBoard().artifacts.length === 0,
        firstId,
      ),
      "deleting the owner removed its artifacts and links",
    );
    eq(await page.locator("#wp [data-wb-port]").count(), 0, "ports removed with the card");
    const generateCount = generatePayloads.length;
    await page.locator("#img .run").click();
    await page.waitForFunction(() =>
      (document.querySelector("#img .validationHint")?.textContent || "").includes("局部重绘需要先接入待修改的原图"),
    );
    check(
      (await page.locator("#img .validationHint").innerText()).includes("局部重绘需要先接入待修改的原图"),
      "target reports the missing required input",
    );
    eq(generatePayloads.length, generateCount, "missing input did not submit another generation");

    eq(errors, [], "no page errors");
    eq(consoleErrors, [], "no console errors");
    counts.cases = 1;
    console.log(`PASS whitebox node card/ports/drag/update/delete · ${counts.assertions} assertions`);
    return counts;
  } finally {
    await context.close();
    await browser.close();
  }
}
