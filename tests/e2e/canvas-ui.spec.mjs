// Canvas UI regression for the Apple Blue pass: tokens, node structure, accent
// discipline, dock sides, zoom/port alignment and button-vs-drag behaviour.
// Run: CHROME_PATH=/path/to/chrome node tests/e2e/run.mjs
import { defaultSceneDoc } from "../../js/scene-doc.js";

const TINY =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%23555'/%3E%3C/svg%3E";

const TINY2 =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%2367e8f9'/%3E%3C/svg%3E";

const BIG_IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300'%3E%3Crect width='400' height='300' fill='%23223'/%3E%3Ccircle cx='200' cy='150' r='90' fill='%2367e8f9'/%3E%3C/svg%3E";

const PROMPT =
  "雨夜的深夜咖啡馆，窗外霓虹被雨水拉成长条。她坐在靠窗的位置，手指沿着杯口缓慢划过，抬头看向门口。手持镜头，浅景深，暖色钨丝灯与少量薄荷绿霓虹并存。镜头缓慢推近，停在眼睛的反射上。";

const SCENE_AI_PLAN = {
  version: 1,
  summary: "雨夜街道，一个人偶和路灯",
  archetype: "street",
  zones: [{ id: "ground", kind: "ground" }],
  focus: ["hero"],
  objects: [
    {
      id: "hero", name: "人偶", role: "mannequin", kind: "mannequin",
      size: [0.6, 0.45, 1.7], color: "#7fb0d0",
      placement: [{ type: "ground" }, { type: "facing", target: "camera" }],
    },
    {
      id: "lamp", name: "路灯", role: "prop", kind: "component",
      component: { type: "streetlamp" },
      placement: [{ type: "left_of", target: "hero", gap: 1 }],
    },
  ],
  camera: { shot: "wide", move: "static", subject: "hero", side: "front" },
};

const baseNodes = () => [
  { id: "p1", k: "text", x: 40, y: 96, links: [], p: {}, note: "", text: PROMPT, width: 342 },
  { id: "f1", k: "file", x: 40, y: 402, links: [], p: {}, note: "", url: TINY, path: "cafe-night.png", width: 300 },
  {
    id: "v1", k: "video", x: 452, y: 82, links: ["p1", "f1"], p: { aspect: "16:9", mp: "0.5", seconds: 5 },
    note: "", url: TINY, path: "out.mp4", msg: "已完成 · 12 秒", completed: true,
  },
  { id: "s1", k: "seedvr", x: 902, y: 118, links: ["v1"], p: { resolution: 1088, batch_size: 5 }, note: "", msg: "" },
  { id: "m1", k: "mie", x: 1338, y: 96, links: ["v1"], p: { aspect: "16:9", mp: 0.5, frames: 107 }, note: "", msg: "" },
  { id: "h1", k: "hd", x: 1768, y: 96, links: ["m1"], p: { target_mp: 2, denoise: 0.3 }, note: "", msg: "" },
];

export async function runCanvasUiSuite({ base, chromePath }) {
  const { chromium } = await import("playwright-core");
  const assert = (await import("node:assert/strict")).default;
  const browser = await chromium.launch(
    chromePath
      ? { executablePath: chromePath, headless: true, args: ["--no-sandbox"] }
      : { channel: "chrome", headless: true },
  );
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions += 1;
    assert.equal(actual, expected, message);
  };
  const ok = (value, message) => {
    counts.assertions += 1;
    assert.ok(value, message);
  };
  const close = (a, b, tol, message) => ok(Math.abs(a - b) <= tol, `${message} (${a} vs ${b})`);

  async function open({
    theme = "dark",
    width = 1920,
    height = 1080,
    nodes = baseNodes(),
    zoom = 0.86,
    prefs = {},
    setup = null,
  } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: "zh-CN" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(
      ({ nodes, theme, prefs }) => {
        if (nodes && !localStorage.telaBoards) localStorage.setItem(
          "telaBoards",
          JSON.stringify({ index: 0, boards: [{ title: "咖啡馆 · 镜头 01", x: 30, y: 40, z: 0.86, nodes }] }),
        );
        localStorage.setItem("themeChoice", theme);
        localStorage.setItem("canvasPalette", "graphite");
        localStorage.setItem("telaDock", "bottom");
        for (const [key, value] of Object.entries(prefs || {})) localStorage.setItem(key, value);
      },
      { nodes, theme, prefs },
    );
    if (setup) await setup(page, base);
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    if (zoom !== 0.86) {
      await page.evaluate((z) => {
        const b = window.telaCanvas.getBoard();
        b.z = z;
        window.telaCanvas.draw();
      }, zoom);
      await page.waitForTimeout(200);
    }
    return { context, page, errors };
  }

  async function caseRun(name, fn, opts = {}) {
    counts.cases += 1;
    const { context, page, errors } = await open(opts);
    try {
      await fn(page);
      eq(errors.length, 0, `${name} · 无未捕获错误 ${errors.join(" | ")}`);
      console.log(`PASS ${name} · ${counts.assertions} assertions`);
    } catch (error) {
      console.log(`FAIL ${name} · ${error.message}`);
      throw error;
    } finally {
      await context.close();
    }
  }

  await caseRun("苹果蔚蓝深色 token 与节点底色", async (page) => {
    const v = await page.evaluate(() => {
      const resolve = (token) => {
        const probe = document.createElement("i");
        probe.style.color = `var(${token})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const card = getComputedStyle(document.querySelector("#cards article.video"));
      return {
        canvas: resolve("--canvas"),
        sheet: resolve("--sheet"),
        wire: resolve("--wire"),
        card: card.backgroundColor,
      };
    });
    eq(v.canvas, "rgb(11, 12, 15)", "canvas token");
    eq(v.sheet, "rgb(22, 24, 29)", "sheet token");
    eq(v.wire, "rgb(90, 200, 250)", "dark wire token");
    eq(v.card, "rgb(22, 24, 29)", "node card uses sheet");
  });

  await caseRun("浅色连线与端口加深", async (page) => {
    const v = await page.evaluate(() => {
      const resolve = (token) => {
        const probe = document.createElement("i");
        probe.style.color = `var(${token})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      return { canvas: resolve("--canvas"), wire: resolve("--wire"), port: resolve("--port") };
    });
    eq(v.canvas, "rgb(243, 244, 246)", "light canvas token");
    eq(v.wire, "rgb(124, 138, 156)", "light wire deepened");
    eq(v.port, "rgb(111, 125, 144)", "light port deepened");
  }, { theme: "light" });

  await caseRun("新画布留出节点间距，旧项目不移动", async page => {
    await page.locator("#cards .gen .pressure summary").first().waitFor({ timeout: 5000 });
    const measure = () => page.evaluate(() => {
      const text = document.querySelector(".promptNode");
      const file = document.querySelector(".fileNode");
      const card = document.querySelector("article.gen");
      const controls = [...card.querySelectorAll(":scope > .row > div")];
      return {
        gap: file.offsetTop - text.offsetTop - text.offsetHeight,
        y: window.telaCanvas.getNode(file.id).y,
        columns: controls.length,
        rows: new Set(controls.map(field => field.offsetTop)).size,
        filled: getComputedStyle(card.querySelector(".run")).backgroundColor,
      };
    });
    const first = await measure();
    ok(first.gap >= 24, "模板的提示词和素材有留白");
    eq(first.columns, 3, "视频生成三项快捷参数");
    eq(first.rows, 1, "快捷参数在同一行");
    eq(first.filled, "rgb(10, 132, 255)", "默认唯一生成操作高亮");
    await page.evaluate(() => {
      const api = window.telaCanvas;
      api.getNode(document.querySelector(".fileNode").id).y = 236;
      api.draw();
    });
    const old = await measure();
    eq(old.y, 236, "既有坐标保持不变");
    ok(old.gap >= 8, "旧默认布局的卡片也不重叠");
  }, {width: 1366, height: 768, nodes: null});

  await caseRun("单图缩略图可定位，连接多图后可以重新排序", async page => {
    const strip = page.locator("#v1 .pictures");
    eq(await strip.locator("select").count(), 0, "只有一个编号时不显示下拉框");
    eq(await page.locator("#f1 .fileNumber").count(), 0, "素材端也收起单一选项");
    const thumb = await strip.locator("img").boundingBox();
    ok(thumb?.width > 0, "显示单图预览");
    await page.mouse.click(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    eq(await page.locator("#cards article.current").getAttribute("id", { timeout: 2000 }), "f1", "点击缩略图定位原素材");
    await page.evaluate(() => {
      const api = window.telaCanvas;
      const ref = { ...api.getNode("f1"), id: "f2", path: "next.png", y: 760 };
      api.getNode("v1").links.push(ref.id);
      api.setNodes([...api.getBoard().nodes, ref]);
      api.draw();
    });
    eq(await strip.locator("select").count(), 2, "两张参考图各有编号");
    eq(await page.locator("#f1 .fileNumber").count(), 1, "素材端同步恢复编号");
    await strip.locator("select").first().selectOption("1");
    eq(await strip.locator("img").first().getAttribute("data-ref"), "f2", "调整编号同步到预览顺序");
  });

  await caseRun("完成节点的参数摘要、焦点切换和连线保持稳定", async page => {
    const media = page.locator("#cards article.gen > img.media");
    eq(await media.count(), 2, "图片与视频卡均显示模拟输出");
    await media.evaluateAll(images => Promise.all(images.map(img => img.decode())));
    await page.mouse.move(0, 0);
    const layout = () => page.evaluate(() => JSON.stringify({
      cards: [...document.querySelectorAll("#cards article.gen")].map(c => c.getBoundingClientRect().toJSON()),
      paths: [...document.querySelectorAll("#lines .wireBase")].map(p => p.getAttribute("d")),
    }));
    eq(await page.locator("#lines .wireBase").count(), 2, "两个生成节点均有输入连线");
    const initial = await layout();
    const title = id => page.locator("#" + id + " .title").first().click({ position: { x: 55, y: 14 } });
    const check = async (id, collapsed, count) => {
      const row = page.locator("#" + id + " > .row");
      eq(await row.locator(".quickSummary:visible").count(), collapsed ? count : 0, id + " 摘要数量");
      eq(await row.locator("[data-field-key]").evaluateAll(fields => fields.map(f =>
        getComputedStyle(f).opacity).join("")), (collapsed ? "0" : "1").repeat(count), id + " 快捷参数可见性");
      eq(await layout(), initial, id + " 切换状态不移动卡片和连线");
    };
    await check("v1", true, 3);
    await check("imageDone", true, 2);
    await check("blank", false, 2);
    const seconds = await page.locator("#v1 .quickSummary").last().boundingBox();
    await page.mouse.click(seconds.x + seconds.width / 2, seconds.y + seconds.height / 2);
    eq(await page.evaluate(() => document.activeElement.dataset.fieldKey), "seconds", "点击时长摘要中心直接编辑");
    await check("v1", false, 3);
    await title("v1");
    await check("v1", false, 3);
    await title("imageDone");
    await check("v1", true, 3);
    await check("imageDone", false, 2);
    const aspect = page.locator('#v1 > .row [data-field-key="aspect"]');
    await aspect.focus();
    await check("v1", false, 3);
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    eq(await page.evaluate(() => window.telaCanvas.getNode("v1").p.aspect), "9:16", "键盘修改画幅写回节点");
    await page.keyboard.press("Tab");
    eq(await page.evaluate(() => document.activeElement.dataset.fieldKey), "mp", "Tab 到下一项参数");
    await title("p1");
    await check("v1", true, 3);
    eq(await page.locator("#v1 .quickSummary").first().innerText(), "9:16", "编辑后摘要同步");
    await page.locator('#imageDone > .row [data-field-key="megapixels"]').selectOption("8mp");
    eq(await page.evaluate(() => window.telaCanvas.getNode("imageDone").p.megapixels), "8mp", "图片分辨率写回");
  }, { nodes: [
    baseNodes()[0],
    { ...baseNodes()[2], links: ["p1"] },
    { id: "imageDone", k: "image", x: 918, y: 82, links: ["p1"], p: { aspect: "16:9", megapixels: "4mp" },
      completed: true, path: "still.png", url: TINY },
    { id: "blank", k: "image", x: 1380, y: 82, links: [], p: { aspect: "16:9", megapixels: "4mp" } },
  ] });

  await caseRun("点击参数标签可展开下拉并修改设置", async page => {
    for (const [id, key, index, next] of [["blankV", "aspect", 0, "9:16"], ["blankI", "megapixels", 1, "8mp"]]) {
      const field = page.locator(`#${id} > .row [data-field-key="${key}"]`);
      await page.locator(`#${id} > .row label`).nth(index).click();
      eq(await field.evaluate(el => el.matches(":open")), true, `${key} 标签点击展开下拉`);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      eq(await page.evaluate(([node, prop]) => window.telaCanvas.getNode(node).p[prop], [id, key]), next, `${key} 选择写回节点`);
    }
  }, { nodes: [
    { id: "blankV", k: "video", x: 452, y: 82, links: [], p: { aspect: "16:9", mp: "0.5", seconds: 5 }, note: "", msg: "" },
    { id: "blankI", k: "image", x: 918, y: 82, links: [], p: { aspect: "16:9", megapixels: "4mp" }, note: "", msg: "" },
  ] });

  await caseRun("属性栏临时适配小画布，收起还原，手动变焦优先", async page => {
    const view = () => page.evaluate(() => {
      const { x, y, z } = window.telaCanvas.getBoard();
      return [x, y, z];
    });
    const initial = await view();
    const details = page.locator("#v1 [data-action=details]");
    await details.click();
    const bounds = await page.evaluate(() => {
      const left = document.querySelector("#p1").getBoundingClientRect().left;
      const end = document.querySelector("#v1").getBoundingClientRect().right;
      const edge = document.querySelector("aside").getBoundingClientRect().left;
      return [left, edge - end];
    });
    ok(bounds.every(n => n >= 16), "两侧都留出可见间距 " + bounds);
    ok((await view())[2] < initial[2], "只略微缩小即可容纳全部输入");
    await page.keyboard.press("Escape");
    eq(JSON.stringify(await view()), JSON.stringify(initial), "自动平移和缩放可还原");
    await details.click();
    await page.locator('[data-action="actual-size"]').click();
    await page.locator("aside [data-action=close-panel]").click();
    eq((await view())[2], 1, "手动恢复原始大小后不再自动重置");
    await page.route(base + "/lib/roots", route => route.fulfill({ json: [] }));
    await page.locator("header [data-action=open-lib]").click();
    await page.locator("#vault").waitFor();
    await page.locator("#v1 .oneRef button").click();
    ok(await page.evaluate(() => {
      const card = document.querySelector("#f1").getBoundingClientRect();
      return card.left >= document.querySelector("#vault").getBoundingClientRect().right && card.right <= innerWidth;
    }), "定位参考素材时避开素材库");
  }, { width: 1366, height: 800, zoom: 1, nodes: baseNodes().slice(0, 3).map(n =>
    n.id === "v1" ? { ...n, x: 540, width: 560 } : n) });

  await caseRun("工作流预览失败或迟到时保留当前参数", async page => {
    await page.locator("#v1 [data-action=details]").click();
    await page.locator("aside .nodeTools > summary").click();
    const inspect = page.locator('aside [data-action="inspect"]');
    const path = "**/t/api/preview-cmd";
    await page.route(path, r => r.fulfill({ status: 502, json: { detail: "offline" } }));
    await inspect.click();
    await page.locator("#toast").filter({ hasText: "暂时无法查看工作流" }).waitFor({ timeout: 4000 });
    ok(await inspect.isEnabled(), "请求失败后仍可重试");
    const pending = new Promise(resolve => page.route(path, resolve, { times: 1 }));
    await inspect.click();
    const request = await pending;
    ok(await inspect.isDisabled(), "请求期间防止重复操作");
    await page.locator('#v1 [data-field-key="aspect"]').selectOption("9:16");
    await request.fulfill({ json: { ok: true } });
    await page.locator("#toast").filter({ hasText: "参数已改变" }).waitFor({ timeout: 4000 });
    eq(await page.locator("aside.editor").getAttribute("data-node"), "v1", "迟到结果不替换侧栏");
    eq(await page.locator('#v1 [data-field-key="aspect"]').inputValue(), "9:16", "保留新画幅");
  }, { nodes: baseNodes().slice(0, 3).map(n => n.id === "v1" ? { ...n, links: [] } : n) });

  await caseRun("节点按用途命名并带类型行", async (page) => {
    const titles = await page.$$eval("#cards article .titles", (list) =>
      list.map((x) => [x.querySelector("b").textContent.trim(), x.querySelector(".nodeType").textContent.trim()]),
    );
    // 卡片标题现在带官方工作流后缀（如「Tela 视频（文生 / 单图）」），按前缀匹配。
    const byName = Object.fromEntries(titles);
    const typeOf = (prefix) =>
      Object.entries(byName).find(([name]) => name.startsWith(prefix))?.[1] || "";
    ok(typeOf("提示词")?.includes("PROMPT"), "提示词类型行");
    ok(typeOf("参考素材")?.includes("REFERENCE"), "参考素材类型行");
    ok(typeOf("Tela 视频")?.includes("GENERATE"), "Tela 视频类型行");
    ok(typeOf("SeedVR2")?.includes("UPSCALE"), "SeedVR2 类型行");
    ok(typeOf("Mie 预览抽卡")?.includes("GENERATE"), "Mie 预览类型行");
    ok(typeOf("Mie 高清重建")?.includes("UPSCALE"), "Mie 高清类型行");
  });

  await caseRun("选中节点只有一个亮蓝主操作", async (page) => {
    await page.locator("#v1 .title").click({ position: { x: 55, y: 10 } });
    const v = await page.evaluate(() => {
      const runs = [...document.querySelectorAll("#cards article .run")];
      return {
        current: document.querySelectorAll("#cards article.current").length,
        filled: runs.filter((b) => getComputedStyle(b).backgroundColor === "rgb(10, 132, 255)").length,
        others: runs.filter((b) => b.closest("article.current") === null).map((b) => getComputedStyle(b).backgroundColor),
      };
    });
    eq(v.current, 1, "单个当前节点");
    eq(v.filled, 1, "只有一个填充蓝色主按钮");
    eq(await page.locator("#cards .run svg").count(), 1, "只装载当前主按钮的图标");
    eq(await page.locator("#v1 .run svg").count(), 1, "图标跟随当前节点");
    ok(v.others.every((c) => c === "rgba(0, 0, 0, 0)"), "其余主按钮为描边");
  });

  await caseRun("无产物时不留大块空白", async (page) => {
    const h = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      delete n.url;
      delete n.path;
      window.telaCanvas.draw();
      return document.querySelector("#v1 .drop.empty")?.getBoundingClientRect().height || 0;
    });
    ok(h > 0, "显示空状态占位");
    ok(h < 90, `空状态高度受控 (${h})`);
  });

  await caseRun("禁用按钮显示原因", async (page) => {
    const v = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      n.busy = true;
      window.telaCanvas.draw();
      const b = document.querySelector("#v1 .run");
      return { disabled: b.disabled, text: b.textContent.trim(), title: b.title };
    });
    eq(v.disabled, true, "忙碌时禁用");
    ok(v.text.includes("正在检查"), "禁用文案说明状态");
    ok(v.title.includes("不能重复提交"), "禁用原因在 title");
  });

  await caseRun("长中文提示词与窄节点不撑破画布", async (page) => {
    await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      n.width = 268;
      window.telaCanvas.draw();
    });
    const v = await page.evaluate(() => {
      const card = document.querySelector("#cards article.video").getBoundingClientRect();
      const area = document.querySelector("#p1 textarea");
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        card: card.width,
        textOverflow: area.scrollWidth - area.clientWidth,
        promptHeight: area.scrollHeight,
      };
    });
    eq(v.overflow, 0, "画布无横向滚动");
    ok(v.card <= 372, `窄节点宽度保持 (${v.card})`);
    ok(v.textOverflow <= 1, "提示词不横向溢出");
    ok(v.promptHeight > 80, "长提示词换行显示");
  });

  await caseRun("85% 缩放端口与连线端点对齐", async (page) => {
    await page.evaluate(() => {
      const b = window.telaCanvas.getBoard();
      b.z = 0.85;
      window.telaCanvas.draw();
    });
    await page.waitForTimeout(250);
    const v = await page.evaluate(() => {
      const line = document.querySelector("#lines .wireBase");
      const d = line.getAttribute("d");
      const m = d.match(/^M([-\d.]+) ([-\d.]+)/);
      const src = document.querySelector("#p1").getBoundingClientRect();
      const b = window.telaCanvas.getBoard();
      const port = document.querySelector("#p1 .port.out").getBoundingClientRect();
      const view = document.querySelector("#view").getBoundingClientRect();
      return {
        startX: Number(m[1]) * b.z + b.x + view.left,
        startY: Number(m[2]) * b.z + b.y + view.top,
        portX: port.left + port.width / 2,
        portY: port.top + port.height / 2,
        portW: port.width,
        srcRight: src.right,
      };
    });
    close(v.startX, v.portX, 2.5, "连线起点 x 对齐端口");
    close(v.startY, v.portY, 2.5, "连线起点 y 对齐端口");
    ok(v.portW >= 8.5, `85% 下端口仍可辨认 (${v.portW})`);
    close(v.portX, v.srcRight, 1.5, "端口贴在卡片右缘");
  });

  await caseRun("点击按钮不会带动节点", async (page) => {
    const before = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      return [n.x, n.y];
    });
    await page.locator("#v1 .title button").click();
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      return { xy: [n.x, n.y], panel: !document.querySelector("aside").hidden };
    });
    eq(after.xy[0], before[0], "x 不变");
    eq(after.xy[1], before[1], "y 不变");
    eq(after.panel, true, "细节面板打开");
  });

  await caseRun("拖动节点后撤销回原位", async (page) => {
    const band = await page.locator("#v1 .dragBand").boundingBox();
    const before = await page.evaluate(() => window.telaCanvas.getNode("v1").x);
    await page.mouse.move(band.x + band.width / 2, band.y + band.height / 2);
    await page.mouse.down();
    await page.mouse.move(band.x + band.width / 2 + 90, band.y + band.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const moved = await page.evaluate(() => window.telaCanvas.getNode("v1").x);
    ok(moved > before + 40, `拖动改变位置 (${before} → ${moved})`);
    await page.locator('nav [data-action="undo"]').click();
    await page.waitForTimeout(250);
    const restored = await page.evaluate(() => window.telaCanvas.getNode("v1").x);
    close(restored, before, 0.6, "撤销回到原位");
  });

  await caseRun("端口拖线建立连接", async (page) => {
    const id = await page.evaluate(() => {
      const n = window.telaCanvas.createNode("text", 120, 690, []);
      window.telaCanvas.getBoard().nodes.push(n);
      window.telaCanvas.draw();
      return n.id;
    });
    await page.waitForTimeout(250);
    const port = await page.locator(`[id="${id}"] .port.out`).boundingBox();
    const target = await page.locator("#v1").boundingBox();
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const linked = await page.evaluate((id) => window.telaCanvas.getNode("v1").links.includes(id), id);
    eq(linked, true, "新节点连到视频节点");
  });

  await caseRun("新画布拒绝素材连入创作台，旧画布保留连线", async (page) => {
    await page.evaluate(() => {
      window.telaCanvas.getBoard().storyStrict = true;
    });
    const drag = async () => {
      const port = await page.locator("#f1 .port.out").boundingBox();
      const target = await page.locator("#story").boundingBox();
      await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + 60, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(250);
    };
    await drag();
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").links.length), 0, "新画布拒绝连线");
    ok((await page.locator("#toast").innerText()).includes("创作台只连分镜节点"), "提示明确原因");
    await page.evaluate(() => {
      window.telaCanvas.getBoard().storyStrict = false;
      window.telaCanvas.draw();
    });
    await drag();
    eq(
      await page.evaluate(() => window.telaCanvas.getNode("story").links.includes("f1")),
      true,
      "旧画布仍允许素材连线",
    );
  }, {
    nodes: [
      { id: "story", k: "story", x: 40, y: 96, links: [], p: {}, md: "", assets: [] },
      { id: "f1", k: "file", x: 1000, y: 96, links: [], p: {}, path: "ref.png", url: TINY },
    ],
  });

  await caseRun("切换与新建画布", async (page) => {
    await page.locator("#boards").click();
    await page.locator('[data-action="create-board"][data-arg="video"]').click();
    await page.waitForTimeout(250);
    const created = await page.locator("#boards").textContent();
    ok(created.includes("Tela 视频"), `新画布标题 (${created.trim()})`);
    await page.locator("#boards").click();
    await page.locator('[data-action="change-board"][data-arg="0"]').click();
    await page.waitForTimeout(250);
    const back = await page.locator("#boards").textContent();
    ok(back.includes("咖啡馆"), "切回原画布");
  });

  await caseRun("参数编辑写回节点", async (page) => {
    const input = page.locator('#v1 input[data-field-key="seconds"]');
    await input.fill("8");
    await input.blur();
    await page.waitForTimeout(250);
    const seconds = await page.evaluate(() => window.telaCanvas.getNode("v1").p.seconds);
    eq(Number(seconds), 8, "时长写回");
  });

  await caseRun("键盘焦点可见", async (page) => {
    await page.keyboard.press("Tab");
    const v = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return { tag: el.tagName, outline: cs.outlineStyle, width: cs.outlineWidth };
    });
    ok(v.outline === "solid", `焦点描边可见 (${v.tag} ${v.outline})`);
    ok(parseFloat(v.width) >= 1.5, "描边宽度足够");
  });

  await caseRun("旧皮肤与明暗切换保持可用", async (page) => {
    const v = await page.evaluate(async () => {
      window.telaCanvas.applyPalette("press");
      window.telaCanvas.setTheme("light");
      await new Promise((r) => setTimeout(r, 120));
      const card = getComputedStyle(document.querySelector("#cards article.video"));
      const run = document.querySelector("#v1 .run");
      window.telaCanvas.setTheme("dark");
      return {
        palette: document.documentElement.dataset.palette,
        theme: document.documentElement.dataset.theme,
        card: card.backgroundColor,
        runText: run.textContent.trim(),
        stored: localStorage.canvasPalette,
      };
    });
    eq(v.palette, "press", "皮肤切换生效");
    eq(v.theme, "dark", "明暗切换生效");
    eq(v.stored, "press", "皮肤写入本地设置");
    ok(v.card !== "rgba(0, 0, 0, 0)", "卡片仍有底色");
    ok(v.runText.length > 0, "主按钮仍有文案");
  });

  await caseRun("工具栏换边后按钮仍在视口内", async (page) => {
    await page.locator("#dock").click();
    await page.locator('#positions [data-side="right"]').click();
    await page.waitForTimeout(250);
    const v = await page.evaluate(() => {
      const nav = document.querySelector("nav");
      const box = nav.getBoundingClientRect();
      // 多选才出现的按钮此刻是隐藏的，不计入可见按钮宽度。
      const shown = [...nav.querySelectorAll(":scope > button")].filter((b) => !b.hidden);
      const labels = shown.map((b) => b.getBoundingClientRect().width);
      return {
        side: nav.dataset.side,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        minW: Math.min(...labels),
        count: shown.length,
      };
    });
    eq(v.side, "right", "切到右侧");
    ok(v.right <= 1920, "工具栏不出视口");
    ok(v.top >= 0 && v.bottom <= 1080, "工具栏纵向在视口内");
    ok(v.minW >= 20, "每个按钮仍可点击");
    ok(v.count >= 7, `添加/导入/撤销/生成结果都在 (${v.count})`);
  });

  await caseRun("1366×768 下工具栏与缩放条不出界", async (page) => {
    const v = await page.evaluate(() => {
      const nav = document.querySelector("nav").getBoundingClientRect();
      const foot = document.querySelector("footer").getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        nav: [nav.left, nav.right, nav.top, nav.bottom],
        foot: [foot.left, foot.right, foot.top, foot.bottom],
      };
    });
    eq(v.overflow, 0, "无横向滚动");
    ok(v.nav[0] >= 0 && v.nav[1] <= 1366 && v.nav[3] <= 768, "工具栏在视口内");
    ok(v.foot[0] >= 0 && v.foot[1] <= 1366 && v.foot[3] <= 768, "缩放条在视口内");
  }, { width: 1366, height: 768 });

  await caseRun("框选多节点时不再有填充蓝主按钮", async (page) => {
    await page.keyboard.down("Control");
    await page.mouse.move(10, 90);
    await page.mouse.down();
    await page.mouse.move(420, 420, { steps: 8 });
    await page.mouse.move(1010, 660, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up("Control");
    await page.waitForTimeout(300);
    const v = await page.evaluate(() => {
      const filled = [...document.querySelectorAll("#cards .run")].filter(
        (b) => getComputedStyle(b).backgroundColor === "rgb(10, 132, 255)",
      ).length;
      return {
        focus: document.querySelectorAll("#cards article.focus").length,
        current: document.querySelectorAll("#cards article.current").length,
        filled,
        selectedText: document.querySelector("#selectionInfo").textContent,
      };
    });
    ok(v.focus >= 2, `框选到多个节点 (${v.focus})`);
    eq(v.current, 0, "多选时没有单一当前节点");
    eq(v.filled, 0, "多选时没有填充蓝主按钮");
    ok(v.selectedText.includes("已选"), "多选提示可见");
  });

  const batchNodes = () => [
    { id: "story", k: "story", x: 40, y: 100, links: [], p: {}, shots: ["shot"], shotGate: true, cutGate: true },
    { id: "shot", k: "text", x: 600, y: 100, links: ["story"], text: PROMPT, shot: "镜头 1", video: "v1", p: {} },
    { id: "v1", k: "video", x: 1020, y: 100, links: ["shot"], p: { aspect: "16:9", mp: "0.5", seconds: 5 } },
  ];
  for (const stop of ["结束托管", "切换画布"]) {
    const nodes = batchNodes();
    Object.assign(nodes[2], { completed: true, path: "previous.mp4" });
    await caseRun(`预检中${stop}，迟到的预检不触发生成`, async (page) => {
      let posts = 0;
      const hold = Promise.withResolvers();
      await page.route("**/t/api/preview-cmd", async (route) => {
        await hold.promise;
        await route.continue();
      });
      page.on("request", (request) => {
        if (request.url().endsWith("/t/api/generate/video")) posts++;
      });
      try {
        const pending = page.waitForRequest("**/t/api/preview-cmd");
        await page.evaluate(() => {
          const app = window.telaCanvas;
          app.setDirectorPorts({ confirm: () => true });
          window.batchRun = app.work("story", "auto");
        });
        await pending;
        eq(await page.evaluate(() => window.telaCanvas.getNode("v1").busy), true, "正预检托管镜头");
        if (stop === "结束托管") {
          await page.locator('#batchStatus [data-work="end"]').click();
        } else {
          await page.locator("#boards").click();
          await page.locator('[data-action="create-board"][data-arg="video"]').click();
          await page.locator("#boards").click();
          await page.locator('[data-action="change-board"][data-arg="0"]').click();
        }
      } finally {
        hold.resolve();
      }
      await page.evaluate(() => window.batchRun);
      eq(posts, 0, "预检返回后未提交");
      const [story, , video] = await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].nodes);
      eq(story.batch?.phase, stop === "结束托管" ? undefined : "video", "保留正确的中断状态");
      eq(video.job, undefined, "没有后台任务");
      eq(video.submissionId, undefined, "没有待核对的回执");
      eq(video.managed, undefined, "清除托管标记");
      eq(video.completed, true, "保留上次成片的完成状态");
      eq(video.path, "previous.mp4", "保留上次成片");
    }, { nodes });
  }

  await caseRun("新镜头预检失败，不能把上次成片当作新结果", async (page) => {
    await page.route("**/t/api/preview-cmd", (route) => route.fulfill({
      json: {
        vram_plan: { level: "ok", summary: "显存正常", vram_budget_gb: 0 },
        readiness: { ready: false, reasons: ["缺少模型"] },
      },
    }));
    const state = await page.evaluate(async () => {
      const app = window.telaCanvas;
      app.setDirectorPorts({ confirm: () => true });
      Object.assign(app.getNode("v1"), { completed: true, path: "previous.mp4" });
      await app.work("story", "auto");
      return { story: app.getNode("story"), video: app.getNode("v1") };
    });
    eq(state.story.batch.phase, "video", "仍停在视频生成阶段");
    eq(state.story.batch.index, 0, "没有跳过该镜头");
    ok(state.story.note.includes("缺少模型"), "提示预检失败原因");
    eq(state.video.completed, true, "保留上次成片的完成状态");
    eq(state.video.path, "previous.mp4", "上次成片可用");
  }, { nodes: batchNodes() });

  await caseRun("托管审核时刷新，批准只继续剪辑与导出", async (page) => {
    const setup = () => page.evaluate(() => {
      const app = window.telaCanvas;
      app.setDirectorPorts({
        confirm: () => true,
        runNode: async (id) => {
          sessionStorage.batchRuns = Number(sessionStorage.batchRuns || 0) + 1;
          Object.assign(app.getNode(id), { completed: true, path: "mock.mp4" });
        },
        renderCut: async (cut) => {
          sessionStorage.exports = Number(sessionStorage.exports || 0) + 1;
          cut.path = "final.mp4";
        },
      });
    });
    await setup();
    await page.evaluate(() => window.telaCanvas.work("story", "auto"));
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").batch.phase), "next", "等待审片");
    await page.reload();
    await page.waitForFunction(() => window.telaCanvas?.getNode("story")?.batch?.phase === "next");
    await setup();
    const approve = page.locator('#batchStatus [data-work="continue"]');
    await approve.click({ timeout: 5000 });
    await page.waitForFunction(() => window.telaCanvas.getNode("story").batch.phase === "export");
    eq(await page.evaluate(() => sessionStorage.exports), undefined, "等待导出批准");
    await approve.click({ timeout: 5000 });
    await page.waitForFunction(() => !window.telaCanvas.getNode("story").batch);
    eq(await page.evaluate(() => sessionStorage.batchRuns), "1", "只生成一次");
    eq(await page.evaluate(() => sessionStorage.exports), "1", "只导出一次");
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").note), "成片已导出 · final.mp4", "完成导出");
  }, { nodes: batchNodes() });

  await caseRun("视频节点可手动抽尾帧为素材，不自动改连线", async (page) => {
    const calls = [];
    const framePath = "outputs/frames/frame_manual_tail.png";
    await page.route("**/prod/frame", async (route) => {
      calls.push(route.request().postDataJSON());
      await route.fulfill({ json: { path: framePath, url: TINY } });
    });
    const button = page.locator('#cards [data-action="tail-frame"][data-node="v1"]');
    eq(await button.count(), 1, "只有带成片的视频节点显示抽帧按钮");
    eq(await page.locator('#cards .fileNode [data-action="tail-frame"]').count(), 0, "参考素材节点没有抽帧按钮");
    const first = page.waitForResponse("**/prod/frame");
    await button.click();
    await first;
    await page.waitForFunction(
      (path) => window.telaCanvas.getBoard().nodes.some((n) => n.k === "file" && n.path === path),
      framePath,
    );
    eq(calls.length, 1, "发出一次抽帧请求");
    eq(calls[0].path, "out.mp4", "用来源视频的路径");
    eq(calls[0].at, 0.98, "默认取 98% 处");
    const after = await page.evaluate((path) => {
      const board = window.telaCanvas.getBoard();
      const files = board.nodes.filter((n) => n.k === "file" && n.path === path);
      return {
        count: files.length,
        msg: files[0]?.msg,
        links: [...(files[0]?.links || [])],
        videoLinks: [...board.nodes.find((n) => n.id === "v1").links],
      };
    }, framePath);
    eq(after.count, 1, "生成一个参考素材节点");
    eq(after.msg, "尾帧素材 · 98%", "节点保留来源说明");
    eq(after.links.length, 0, "不自动连线");
    eq(JSON.stringify(after.videoLinks), JSON.stringify(["p1", "f1"]), "不改来源视频连线");
    const second = page.waitForResponse("**/prod/frame");
    await page.evaluate(() => document.querySelector('#cards [data-action="tail-frame"][data-node="v1"]').click());
    await second;
    await page.waitForTimeout(100);
    const count = await page.evaluate(
      (path) => window.telaCanvas.getBoard().nodes.filter((n) => n.k === "file" && n.path === path).length,
      framePath,
    );
    eq(count, 1, "同一帧再次点击复用素材");
    eq(calls.length, 2, "再次抽帧仍请求同一帧");
  });

  await caseRun("抽尾帧失败时保留原画布并提示", async (page) => {
    await page.route("**/prod/frame", (route) => route.fulfill({
      status: 400,
      json: { detail: "抽帧失败，未生成图片" },
    }));
    const before = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    const response = page.waitForResponse("**/prod/frame");
    await page.locator('#cards [data-action="tail-frame"][data-node="v1"]').click();
    await response;
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("抽帧失败"));
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), before, "失败不新增节点");
    eq(
      await page.evaluate(() => JSON.stringify(window.telaCanvas.getNode("v1").links)),
      JSON.stringify(["p1", "f1"]),
      "失败不改原视频连线",
    );
  });

  const imageTargetNodes = [
    { id: "p1", k: "text", x: 40, y: 96, links: [], p: {}, note: "", text: "old prompt", width: 342 },
    {
      id: "img1", k: "image", x: 452, y: 82, links: ["p1"],
      p: { aspect: "16:9", megapixels: "4mp" }, note: "", url: TINY, path: "out.png",
      msg: "已完成", completed: true,
    },
  ];

  await caseRun("图片目标也可使用六段结构入口，模板仍可用", async (page) => {
    const buttons = await page.locator("#cards article.promptNode .writeButtons button").allInnerTexts();
    eq(JSON.stringify(buttons.map((text) => text.trim())), JSON.stringify(["模板", "AI 扩写", "六段结构"]), "提示词节点保留模板、AI 扩写和六段结构入口");
    const sixPart = page.locator('[data-action="write-prompt"][data-node="p1"][data-method="structure"]');
    eq(await sixPart.isEnabled(), true, "图片目标可使用六段结构");
    await sixPart.click();
    await page.locator("#writer[open]").waitFor();
    ok((await page.locator("#draft").inputValue()).startsWith("subject_definitions:"), "图片目标也能生成六段草稿");
    await page.locator('#writer [data-action="close-dialog"]').click();
    await page.waitForFunction(() => !document.querySelector("#writer")?.open);
    await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
    await page.locator("#promptTemplates[open]").waitFor();
    const values = await page.locator("#templatePick option").evaluateAll(
      (options) => options.map((option) => option.value),
    );
    ok(values.length >= 8, "显示内置图片模板");
    ok(values.includes("image.character.turnaround"), "包含角色三视图");
    ok(!values.includes("video.reference.six-sections"), "图片目标不含视频六段模板");
    await page.locator("#templatePick").selectOption("image.character.turnaround");
    await page.locator("#templateReplace").click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates").open);
    let text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.includes("character turnaround sheet"), "模板已替换正文");
    await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
    await page.locator("#promptTemplates[open]").waitFor();
    await page.locator("#templatePick").selectOption("image.style.pixel");
    await page.locator("#templateAppend").click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates").open);
    const appended = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(appended.startsWith(text) && appended.includes("pixel-art scene"), "追加模板保留原文");
  }, { nodes: imageTargetNodes });

  await caseRun("视频多参考目标可生成六段结构并写回节点", async (page) => {
    const sixPart = page.locator('[data-action="write-prompt"][data-node="p1"][data-method="structure"]');
    eq(await sixPart.isEnabled(), true, "视频多参考目标启用六段结构");
    await sixPart.click();
    await page.locator("#writer[open]").waitFor();
    const draft = await page.locator("#draft").inputValue();
    ok(draft.startsWith("subject_definitions:") && draft.includes("<Subject 1>"), "生成六段草稿");
    await page.locator("#applyDraft").click();
    await page.waitForFunction(
      () => document.querySelector("#applyDraft")?.textContent === "已应用"
        && window.telaCanvas.getNode("p1").text.startsWith("subject_definitions:"),
    );
    await page.locator('#writer [data-action="close-dialog"]').click();
    await page.waitForFunction(() => !document.querySelector("#writer")?.open);
    const text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.startsWith("subject_definitions:") && text.includes("<Subject 1>"), "六段草稿已写回节点");
  }, {
    nodes: baseNodes().map((node) =>
      node.id === "p1" ? { ...node, text: "雨夜，咖啡馆暖光下，她坐在窗边缓缓抬头。" } : node),
  });

  await caseRun("视频多参考目标可以使用六段结构模板", async (page) => {
    await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
    await page.locator("#promptTemplates[open]").waitFor();
    const values = await page.locator("#templatePick option").evaluateAll(
      (options) => options.map((option) => option.value),
    );
    ok(values.includes("video.reference.six-sections"), "视频多参考目标包含六段模板");
    ok(!values.includes("image.character.turnaround"), "视频目标不显示图片模板");
    await page.locator("#templatePick").selectOption("video.reference.six-sections");
    const preview = await page.locator("#templatePreview").inputValue();
    ok(preview.startsWith("subject_definitions:") && preview.includes("<Subject 1>"), "生成六段骨架");
    await page.locator("#templateReplace").click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates").open);
    const text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.startsWith("subject_definitions:") && text.includes("<Subject 1>"), "六段骨架已填入节点");
  });

  await caseRun("提示词模板可新增、搜索、修改、删除并重新载入", async (page) => {
    let saved = null;
    const saves = [];
    await page.route("**/prompt-templates", async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { templates: saved } });
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        saves.push(body);
        saved = body.templates;
        return route.fulfill({ json: { templates: saved } });
      }
      return route.fulfill({ status: 405, json: { detail: "method not allowed" } });
    });

    const open = async () => {
      await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
      await page.locator("#promptTemplates[open]").waitFor();
      await page.waitForFunction(() => !document.querySelector("#templateNew")?.disabled);
    };
    await open();
    eq(await page.locator("#templateNew").isEnabled(), true, "模板库读取完成后可新建");

    await page.locator("#templateNew").click();
    await page.locator("#templateEdit[open]").waitFor();
    await page.locator("#templateEditName").fill("我的水彩模板");
    await page.locator("#templateEditCategory").fill("我的分类");
    await page.locator("#templateEditTarget").selectOption("image");
    await page.locator("#templateEditDescription").fill("用于测试的原创模板");
    await page.locator("#templateEditText").fill("zebra-moon-937 watercolor landscape with a quiet fox.");
    await page.locator("#templateEditSave").click();
    await page.waitForFunction(() => !document.querySelector("#templateEdit")?.open);
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value.startsWith("custom."));
    eq(saves.length, 1, "新建模板保存一次");
    const created = saves[0].templates.find((template) => template.name === "我的水彩模板");
    ok(created && created.id.startsWith("custom."), "自定义模板获得独立 ID");
    eq(created.target, "image", "新建模板保存适用范围");
    eq(created.builtin, false, "新建模板标记为自定义");
    eq(created.category, "我的分类", "新建模板保存分类");
    eq(created.description, "用于测试的原创模板", "新建模板保存说明");
    eq(created.text, "zebra-moon-937 watercolor landscape with a quiet fox.", "新建模板保存正文");

    await page.locator("#templateSearch").fill("zebra-moon-937");
    await page.waitForFunction(() => document.querySelectorAll("#templatePick option").length === 1);
    eq(await page.locator("#templatePick").inputValue(), created.id, "可按正文关键词查到新模板");
    await page.locator("#templateEditAction").click();
    await page.locator("#templateEdit[open]").waitFor();
    eq(await page.locator("#templateEditName").inputValue(), "我的水彩模板", "编辑模板时带出原内容");
    await page.locator("#templateEditName").fill("我的水彩模板（已修改）");
    await page.locator("#templateEditDescription").fill("修改后的说明");
    await page.locator("#templateEditText").fill("zebra-moon-937 updated watercolor landscape.");
    await page.locator("#templateEditSave").click();
    await page.waitForFunction(() => !document.querySelector("#templateEdit")?.open);
    await page.waitForFunction(() => document.querySelector("#templatePick option:checked")?.textContent.includes("已修改"));
    eq(saves.length, 2, "修改模板保存一次");
    const edited = saves[1].templates.find((template) => template.id === created.id);
    eq(edited.name, "我的水彩模板（已修改）", "修改后的名称已保存");
    eq(edited.description, "修改后的说明", "修改后的说明已保存");
    eq(edited.text, "zebra-moon-937 updated watercolor landscape.", "修改后的正文已保存");
    eq(saves[1].templates.length, saves[0].templates.length, "修改不会改变模板数量");

    await page.locator('#promptTemplates [data-action="close-dialog"]').click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates")?.open);
    await open();
    await page.locator("#templateSearch").fill("zebra-moon-937");
    await page.waitForFunction(() => document.querySelectorAll("#templatePick option").length === 1);
    eq(await page.locator("#templatePick option").innerText(), "我的水彩模板（已修改）", "重新打开后读取已保存模板");
    eq(await page.locator("#templatePreview").inputValue(), "zebra-moon-937 updated watercolor landscape.", "重新载入时正文一致");

    await page.locator("#templateSearch").fill("完全不可能匹配的词-xyz");
    await page.waitForFunction(() => document.querySelector("#templatePick option")?.textContent.includes("没有匹配"));
    eq(await page.locator("#templatePick").isDisabled(), true, "无匹配时模板下拉禁用");
    await page.locator("#templateScope").selectOption("all");
    await page.locator("#templateSearch").fill("六段结构");
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value === "video.reference.six-sections");
    eq(await page.locator("#templateReplace").isDisabled(), true, "全部模板范围中不适用模板只读");
    await page.locator("#templateScope").selectOption("target");
    await page.locator("#templateSearch").fill("zebra-moon-937");
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value.startsWith("custom."));

    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#templateDelete").click();
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value === "");
    eq(saves.length, 3, "删除模板保存一次");
    eq(saves[2].templates.some((template) => template.id === created.id), false, "删除后模板不再进入模板库");
    ok(saves[2].templates.some((template) => template.id === "image.character.turnaround"), "删除不会影响内置模板");
  }, { nodes: imageTargetNodes });

  await caseRun("图片目标的 AI 扩写仍使用 image 模式", async (page) => {
    let call;
    await page.route("**/tools/config", (route) => route.fulfill({
      json: { base: "http://127.0.0.1:11434/v1", model: "test-model", hasKey: false },
    }));
    await page.route("**/tools/write", async (route) => {
      call = route.request().postDataJSON();
      await route.fulfill({ json: { prompt: "A single studio portrait." } });
    });
    await page.locator('[data-action="write-prompt"][data-node="p1"][data-method="write"]').click();
    await page.locator("#writer[open]").waitFor();
    await page.locator("#aiGo").click();
    await page.waitForFunction(() => document.querySelector("#draft")?.value.includes("studio portrait"));
    eq(call.args.mode, "image", "图片目标使用 image 模式");
    eq(call.method, "polish", "无参考图片时使用 polish 接口");
    eq(await page.evaluate(() => window.telaCanvas.getNode("p1").text), "old prompt", "应用前不改原文");
  }, { nodes: imageTargetNodes });

  await caseRun("素材库接入可选添加网址或本地文件夹", async (page) => {
    const root = "D:\\Tela\\_testlib";
    const asset = {
      name: "hero.png", path: root + "\\hero.png", rel: "hero.png", kind: "image", url: TINY,
    };
    let links = [];
    const posts = [];
    const picks = [];
    await page.route(/\/lib\/roots(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        const data = route.request().postDataJSON();
        if (data?.pick) picks.push(data);
      }
      await route.fulfill({ json: [root] });
    });
    await page.route(/\/lib\/links$/, async (route) => {
      if (route.request().method() === "POST") {
        const data = route.request().postDataJSON();
        posts.push(data);
        if (typeof data.remove === "string") links = links.filter((url) => url !== data.remove);
        else if (typeof data.url === "string" && !links.includes(data.url)) links.push(data.url);
      }
      await route.fulfill({ json: links });
    });
    await page.route(/\/lib\/search\?/, (route) => route.fulfill({ json: { items: [{ ...asset }], total: 1 } }));
    await page.route(/\/vault\/tree\?/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/vault\/browse\?/, (route) => route.fulfill({ json: { items: [{ ...asset }], total: 1 } }));
    await page.locator('header [data-action="open-lib"]').click();
    await page.locator("#vault:not([hidden])").waitFor();
    await page.locator("#assets .asset").first().waitFor();
    eq(await page.locator("#assets .asset > a.assetPreview").count(), 1, "素材预览链接保留");
    eq(await page.locator("#assets .asset .assetSource").count(), 0, "素材卡片不再显示来源网址");
    eq((await page.locator("#assets .asset").first().innerText()).includes("添加来源"), false, "素材卡片不再有添加来源入口");

    await page.locator('#vault > .title [data-action="lib-attach"]').click();
    await page.locator("#libAttach[open]").waitFor();
    eq(await page.locator('#libAttach [data-action="lib-pick"]').count(), 1, "接入菜单提供选择本地文件夹");
    eq(await page.locator("#libAttach #libLinkUrl").count(), 1, "接入菜单提供网址输入框");
    await page.locator("#libLinkUrl").fill("javascript:alert(1)");
    await page.locator("#libLinkAdd").click();
    await page.waitForFunction(() => document.querySelector("#libLinkState")?.textContent.includes("只支持"));
    eq(posts.length, 0, "危险协议不发送来源请求");

    await page.locator("#libLinkUrl").fill("https://example.com/hero");
    await page.locator("#libLinkAdd").click();
    await page.locator("#links .linkRoot a").waitFor();
    eq(posts.length, 1, "合法网址只提交一次");
    eq(posts[0].url, "https://example.com/hero", "来源网址已规范化");
    eq(posts[0].root, undefined, "网址来源不绑定单个素材");
    const sourceLink = page.locator("#links .linkRoot a");
    eq(await sourceLink.getAttribute("href"), "https://example.com/hero", "来源列表显示可点击网址");
    eq(await sourceLink.getAttribute("rel"), "noopener noreferrer", "外部链接安全属性");
    eq(await page.locator("#assets .asset .assetSource").count(), 0, "添加来源后素材卡片仍无来源入口");

    await page.locator('#vault > .title [data-action="lib-attach"]').click();
    await page.locator("#libAttach[open]").waitFor();
    await page.locator('#libAttach [data-action="lib-pick"]').click();
    await page.waitForFunction(() => !document.querySelector("#libAttach")?.open);
    await page.waitForFunction(() => document.querySelectorAll("#tree .root").length >= 1);
    eq(picks.length, 1, "本地文件夹选项触达目录选择器");
    eq(picks[0].pick, true, "选择本地文件夹走既有系统目录选择");

    page.once("dialog", (dialog) => dialog.accept());
    await page.locator('#links .linkRoot [data-action="detach-link"]').click();
    await page.waitForFunction(() => document.querySelectorAll("#links .linkRoot").length === 0);
    eq(posts.length, 2, "移除来源会发送请求");
    eq(posts[1].remove, "https://example.com/hero", "移除对应网址来源");
    eq(await page.locator("#assets .asset .assetSource").count(), 0, "来源移除后素材卡片不变");
  });


  const STORY_MD = `## 镜头 1
- 时长：5 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：文生 / 单图
- 状态：待生成
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

雨夜车站，她回头看向镜头。

## 镜头 2
- 时长：4 秒
- 画幅：9:16
- 分辨率：0.5
- 模式：文生 / 单图
- 状态：待生成
- 键：S2

清晨天台，风把衣角吹起。`;

  await caseRun("分镜表格与 MD 原文双向同步", async (page) => {
    const table = page.locator("#story .shotTable");
    await table.waitFor({ timeout: 5000 });
    eq(await table.locator("thead th").count(), 9, "分镜表九列（含素材）");
    eq(await table.locator("tbody tr").count(), 2, "两镜各一行");
    const duration = table.locator('[data-prop="seconds"]').first();
    eq(await duration.inputValue(), "5", "读入镜头时长");
    await duration.fill("8");
    await duration.blur();
    await page.waitForTimeout(200);
    ok(
      await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("时长：8 秒")),
      "表格改动写回 MD",
    );
    await table.locator('[data-prop="aspect"]').first().selectOption("9:16");
    await page.waitForTimeout(200);
    ok(
      await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("画幅：9:16")),
      "画幅写回 MD",
    );

    const materials = table.locator('[data-change="shot-material"]').first();
    eq(await materials.inputValue(), "角色·林默｜必需｜参考｜1", "读入素材声明");
    await materials.fill("场景·S1|必需|参考|1");
    await materials.blur();
    await page.waitForTimeout(200);
    eq(await materials.inputValue(), "场景·S1｜必需｜参考｜1", "半角分隔符归一成全角");
    ok(
      await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("- 素材：场景·S1｜必需｜参考｜1")),
      "素材声明写回 MD",
    );

    const cards = page.locator("#story .assetCardTable");
    eq(await cards.locator("tbody tr").count(), 2, "素材卡两行");
    eq((await cards.locator("tbody tr code").first().innerText()).trim(), "char.林默", "键由类型与名称派生");
    const nameField = cards.locator('[data-field="name"]').first();
    await nameField.fill("阿默");
    await nameField.blur();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(() => window.telaCanvas.getNode("story").assets[0].key),
      "char.阿默",
      "改名重新派生键",
    );
    await page.locator("#story .shotMd > summary").click();
    await page.locator('#story textarea[data-prop="md"]').fill("## 镜头 1\n- 时长：6 秒\n- 键：S1\n\n只留一镜。");
    await page.waitForTimeout(200);
    eq(await table.locator("tbody tr").count(), 1, "改写 MD 后表格就地同步");
    eq(await table.locator('[data-prop="seconds"]').first().inputValue(), "6", "新时长进表格");
  }, {
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      md: STORY_MD,
      assets: [
        {
          key: "char.林默",
          role: "角色",
          name: "林默",
          aliases: ["阿默"],
          brief: "黑短发、深灰长风衣",
          views: ["正", "侧"],
          requirement: "必需",
          generate: { kind: "image", prompt: "灰底三视图" },
        },
        {
          key: "loc.s1",
          role: "场景",
          name: "S1 站台",
          aliases: ["站台"],
          brief: "顶灯冷白",
          views: ["全景"],
          requirement: "必需",
          generate: null,
        },
      ],
    }],
  });

  await caseRun("分镜节点一键生成视频节点，素材自动填充与缺失可见", async (page) => {
    await page.locator("#story .shotTable").waitFor({ timeout: 5000 });
    eq(await page.locator("#story .shotMiss").count(), 1, "分镜表标出缺失镜头");
    ok((await page.locator("#story .shotMiss").innerText()).includes("黄铜钥匙"), "缺失写到镜头行");
    const set = page.locator("#set");
    ok((await set.locator(".setMissing").innerText()).includes("黄铜钥匙"), "分镜卡列出缺失清单");
    await set.locator('[data-action="set-video-batch"]').click();
    await page.waitForFunction(
      () => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "batch").length === 2,
    );
    const state = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const v1 = nodes.find((n) => n.sbKey === "S1");
      const v2 = nodes.find((n) => n.sbKey === "S2");
      return {
        texts: nodes.filter((n) => n.k === "text").length,
        v1: {
          id: v1.id,
          shot: v1.shot,
          links: v1.links.length,
          seconds: v1.p.seconds,
          aspect: v1.p.aspect,
          mp: v1.p.mp,
          sub: v1.p.video_submode,
          refs: v1.materialRefs.length,
          missing: v1.materialMissing.length,
          title: document.getElementById(v1.id)?.querySelector(".title b")?.textContent,
        },
        v2: {
          id: v2.id,
          missing: v2.materialMissing.map((item) => item.name),
          line: document.getElementById(v2.id)?.querySelector(".materialLine")?.textContent.trim() || "",
        },
        setMissing: document.querySelector("#set .setMissing")?.textContent || "",
        manual: nodes.find((n) => n.id === "manual").sbKey,
      };
    });
    eq(state.texts, 0, "默认不建提示词节点");
    eq(state.v1.shot, "镜头 1", "节点记录镜号");
    eq(state.v1.title, "镜头 1", "标题带镜号");
    eq(state.v1.seconds, 6, "按时长创建");
    eq(state.v1.aspect, "9:16", "按画幅创建");
    eq(state.v1.mp, "0.98", "按分辨率创建");
    eq(state.v1.sub, "multiref", "按生成模式创建");
    eq(state.v1.links, 1, "自动填入参考素材");
    eq(state.v1.refs, 1, "记录素材快照");
    eq(state.v1.missing, 0, "命中素材不标缺失");
    ok(state.v2.missing.includes("黄铜钥匙"), "缺失素材记在视频节点");
    ok(state.v2.line.includes("缺 1"), "视频卡展示缺失清单");
    ok(state.setMissing.includes("黄铜钥匙"), "生成后分镜卡仍显示缺失");
    eq(state.manual, undefined, "手工节点不被标记");
    eq(await page.locator("#cards article.video").count(), 3, "两个分镜视频加一个手工视频");
    await set.locator('[data-action="set-video-batch"]').click();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(
        () => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "batch").length,
      ),
      2,
      "重复执行只更新不重复建",
    );
  }, {
    nodes: [
      {
        id: "story",
        k: "story",
        x: 40,
        y: 96,
        links: [],
        p: {},
        md: `## 镜头 1
- 时长：6 秒
- 画幅：9:16
- 分辨率：0.98
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

雨夜站台，林默回头。

## 镜头 2
- 时长：4 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：首尾帧
- 素材：道具·黄铜钥匙｜必需｜参考｜1
- 键：S2

钥匙在掌心转动。`,
        assets: [
          { key: "char.林默", role: "角色", name: "林默", aliases: [], requirement: "必需", generate: null },
          { key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙", aliases: [], requirement: "必需", generate: null },
        ],
      },
      {
        id: "set",
        k: "shotset",
        x: 1000,
        y: 96,
        links: [],
        p: {},
        owner: "story",
        createdBy: "storyboard",
        portCount: 3,
        ports: [],
      },
      { id: "ref-img", k: "file", x: 40, y: 760, links: [], p: {}, path: "ref.png", url: TINY, assetKey: "char.林默", assetName: "林默" },
      { id: "ref-model", k: "file", x: 380, y: 760, links: [], p: {}, path: "key.blend", assetKey: "prop.黄铜钥匙" },
      { id: "manual", k: "video", x: 1450, y: 760, links: [], p: { aspect: "16:9", mp: "0.5", seconds: 5 } },
    ],
  });

  await caseRun("素材缺口扩源与生成节点复用", async (page) => {
    await page.route("**/prod/temp", (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: "tmp-lin",
              kind: "image",
              state: "temp",
              name: "林默.png",
              media: { path: "S:/MieTela/outputs/林默.png", ext: ".png", digest: "abc" },
            },
          ],
          counts: {},
        },
      }),
    );
    await page.route("**/lib/roots", (route) => route.fulfill({ json: [] }));
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(
      () => document.querySelectorAll("#story .materialGaps li").length === 1,
      null,
      { timeout: 8000 },
    );
    const gapText = await page.locator("#story .materialGaps").innerText();
    ok(gapText.includes("黄铜钥匙"), "缺口汇总保留未命中素材");
    ok(!gapText.includes("林默"), "临时素材命中后不再列为缺口");
    ok(gapText.includes("镜头 2"), "缺口记录引用镜头");

    await page.locator('#set [data-action="set-video-batch"]').click();
    await page.waitForFunction(
      () => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "batch").length === 2,
    );
    const linked = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const v1 = nodes.find((n) => n.sbKey === "S1");
      const ref = nodes.find((n) => n.assetRef === "temp:tmp-lin");
      return {
        refs: v1.materialRefs.length,
        links: v1.links.length,
        hasRef: Boolean(ref),
        readOnly: ref?.readOnly,
        source: ref?.assetSource,
        path: ref?.path,
      };
    });
    eq(linked.refs, 1, "外部临时素材接入参考");
    eq(linked.hasRef, true, "建立只读引用节点");
    eq(linked.readOnly, true, "引用节点只读");
    eq(linked.source, "temp", "引用节点记录来源");
    eq(linked.path, "S:/MieTela/outputs/林默.png", "引用节点保留宿主路径");

    await page.locator('#story [data-action="material-gap-all"]').click();
    await page.waitForFunction(
      () => window.telaCanvas.getBoard().nodes.some((n) => n.materialKey),
    );
    const made = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const gens = nodes.filter((n) => n.materialKey);
      const prompts = nodes.filter((n) => n.materialFor);
      return {
        gens: gens.map((n) => ({
          k: n.k,
          key: n.materialKey,
          assetKey: n.assetKey,
          prompt: n.p.prompt,
          msg: n.msg,
          job: n.job,
          createdBy: n.createdBy,
          linked: n.links.includes(prompts[0]?.id),
        })),
        prompts: prompts.map((n) => ({ k: n.k, text: n.text, shot: n.shot })),
      };
    });
    eq(made.gens.length, 1, "同一 assetKey 只搭一组节点");
    eq(made.gens[0].k, "image", "按素材卡生成列建图片节点");
    eq(made.gens[0].assetKey, "prop.黄铜钥匙");
    eq(made.gens[0].msg, "待运行", "状态停在待运行");
    eq(made.gens[0].job, undefined, "不自动入队");
    eq(made.gens[0].prompt, undefined, "提示词不再写进生成节点");
    eq(made.prompts.length, 1, "同时建一个提示词节点");
    eq(made.prompts[0].k, "text");
    ok(made.prompts[0].text.includes("铜钥匙特写"), "提示词来自素材卡");
    eq(made.gens[0].linked, true, "提示词节点自动接到生成节点");
    const gapAfter = await page.locator("#story .materialGaps").innerText();
    ok(gapAfter.includes("节点待运行"), "缺口行显示待运行");
    eq(
      await page.locator('#story .materialGaps [data-action="material-gap-gen"]').count(),
      0,
      "已搭台不再出现建节点按钮",
    );
    await page.locator('#story [data-action="material-gap-all"]').click();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(
        () => window.telaCanvas.getBoard().nodes.filter((n) => n.materialKey).length,
      ),
      1,
      "重复执行复用素材节点",
    );
    eq(
      await page.evaluate(
        () => window.telaCanvas.getBoard().nodes.filter((n) => n.materialFor).length,
      ),
      1,
      "提示词节点也不重复",
    );
  }, {
    nodes: [
      {
        id: "story",
        k: "story",
        x: 40,
        y: 96,
        links: [],
        p: {},
        md: `## 镜头 1
- 时长：5 秒
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

林默走进雨里。

## 镜头 2
- 时长：5 秒
- 模式：多参合拍
- 素材：道具·黄铜钥匙｜必需｜参考｜1
- 键：S2

钥匙在掌心转动。`,
        assets: [
          { key: "char.林默", role: "角色", name: "林默", aliases: [], requirement: "必需", generate: null },
          {
            key: "prop.黄铜钥匙",
            role: "道具",
            name: "黄铜钥匙",
            aliases: [],
            requirement: "必需",
            generate: { kind: "image", prompt: "铜钥匙特写" },
          },
        ],
      },
      {
        id: "set",
        k: "shotset",
        x: 1800,
        y: 96,
        links: [],
        p: {},
        owner: "story",
        createdBy: "storyboard",
        portCount: 3,
        ports: [],
      },
    ],
  });

  await caseRun("建模缺口只提示负责人，不建任何节点", async (page) => {
    await page.locator("#story .materialGaps").waitFor({ timeout: 5000 });
    const gapText = await page.locator("#story .materialGaps").innerText();
    ok(gapText.includes("建模由建模负责人处理，暂不支持自动生成"), "建模缺口给出负责人提示");
    ok(gapText.includes("厨房"), "缺口保留素材名");
    eq(
      await page.locator('#story .materialGaps [data-action="material-gap-gen"]').count(),
      0,
      "建模缺口没有生成按钮",
    );
    await page.locator('#story [data-action="material-gap-all"]').click();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(() => window.telaCanvas.getBoard().nodes.length),
      1,
      "建模缺口不生成任何节点",
    );
    ok(
      (await page.locator("#toast").innerText()).includes("建模由建模负责人处理"),
      "全部建节点也跳过建模",
    );
  }, {
    nodes: [
      {
        id: "story",
        k: "story",
        x: 40,
        y: 96,
        links: [],
        p: {},
        md: `## 镜头 1
- 时长：5 秒
- 素材：模型·厨房｜必需｜模型预览｜1
- 键：S1

厨房全景。`,
        assets: [
          {
            key: "model.厨房",
            role: "模型",
            name: "厨房",
            aliases: [],
            requirement: "必需",
            generate: { kind: "model3d", prompt: "厨房白模" },
          },
        ],
      },
    ],
  });

  await caseRun("启动托管入口默认隐藏，设置开关后显示", async (page) => {
    await page.locator("#story").waitFor({ timeout: 5000 });
    eq(await page.locator('#story [data-work="auto"]').count(), 0, "默认不显示托管入口");
    await page.locator('header [data-action="preferences"]').click();
    const toggle = page.locator('#preferences [data-change="toggle-managed"]');
    await toggle.waitFor({ timeout: 5000 });
    eq(await toggle.isChecked(), false, "设置开关默认关闭");
    await toggle.check();
    await page.locator("#preferences [data-action='close-dialog']").click();
    await page.waitForTimeout(250);
    eq(await page.locator('#story [data-work="auto"]').count(), 1, "打开后显示托管入口");
    ok(
      (await page.locator('#story [data-work="auto"]').innerText()).includes("启动托管"),
      "入口仍使用原有托管逻辑",
    );
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, md: "", assets: [] }],
  });

  await caseRun("空创作台只显示使用手册、对话和素材接口", async (page) => {
    await page.locator("#story .deskSkeleton").waitFor({ timeout: 5000 });
    eq(await page.locator("#story .prepTabs").count(), 0, "不显示剧本/分镜/素材页签");
    eq(await page.locator("#story .shotTable").count(), 0, "空态不显示分镜表");
    eq(await page.locator("#story .materialGaps").count(), 0, "空态不显示素材缺口");
    eq(await page.locator("#story .scriptCard").count(), 0, "还没有剧本卡");
    ok((await page.locator("#story .deskManual summary").innerText()).includes("使用手册"), "顶部有使用手册入口");
    await page.locator("#story .deskManual summary").click();
    ok((await page.locator("#story .deskManual").innerText()).includes("拖到画布"), "手册展开为静态说明");
    eq(await page.locator('#story [data-input="desk-chat"]').count(), 1, "有对话输入框");
    const materials = await page.locator("#story .deskMaterials button").allInnerTexts();
    eq(materials.join("/"), "图像/视频/音频/文本", "素材接口一排四类");
    eq(await page.locator('#story [data-work="auto"]').count(), 0, "空态不出现托管入口");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskInput: "" }],
  });

  await caseRun("对话生成剧本卡，失败重试保留输入", async (page) => {
    const prompt = "雨夜站台，男人在列车进站前找回丢失的车票，30 秒。";
    await page.locator('#story [data-input="desk-chat"]').fill(prompt);
    await page.locator('#story [data-action="desk-send"]').click();
    await page.locator("#story .deskError").waitFor({ timeout: 10000 });
    ok((await page.locator("#story .deskError").innerText()).includes("重试"), "失败给出重试入口");
    eq(await page.locator('#story [data-input="desk-chat"]').inputValue(), prompt, "失败后输入不丢");
    await page.locator("#story .scriptCard").waitFor({ timeout: 5000 });
    ok((await page.locator("#story .scriptBody").innerText()).includes("还没有正文"), "剧本卡先占位");
    await page.locator('#story [data-action="desk-retry"]').click();
    await page.waitForFunction(
      () => document.querySelector("#story .scriptBody")?.textContent.includes("林默"),
      undefined,
      { timeout: 10000 },
    );
    await page.waitForTimeout(300);
    eq(await page.locator("#story .deskError").count(), 0, "重试成功后清掉错误");
    ok((await page.locator("#story .scriptBody").innerText()).includes("雨夜站台"), "阅读显示剧本正文");
    eq(await page.locator('#story [data-action="script-next"]').count(), 2, "给出两个快捷入口");
    eq(await page.locator('#story .scriptCard[data-docked="desk"]').count(), 1, "剧本卡放在台内");
    eq(await page.locator('#story [data-input="desk-chat"]').inputValue(), "", "成功后清空输入");
    const saved = await page.evaluate(() => {
      const n = window.telaCanvas.getBoard().nodes.find((x) => x.id === "story");
      return { script: n.script, busy: n.deskBusy, job: n.job, links: n.links.length };
    });
    ok(saved.script.includes("雨夜站台"), "正文写回 story.script");
    eq(saved.busy, false, "生成完成后解除忙碌");
    eq(saved.job, undefined, "不自动入队");
    eq(saved.links, 0, "空态没有额外连线");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskInput: "" }],
    setup: async (page, base) => {
      let calls = 0;
      await page.route(base + "/tools/config", (route) =>
        route.fulfill({ json: { base, model: "local-test", hasKey: false } }));
      await page.route(base + "/prod/ai", (route) => {
        calls += 1;
        return route.fulfill({
          json: calls === 1
            ? { text: "这次先不按分类返回。" }
            : { text: JSON.stringify({ script: "雨夜站台，林默在列车进站前找回丢失的车票。", inventory: "暂无", missing: "暂无" }) },
        });
      });
    },
  });

  await caseRun("剧本卡阅读/编辑/保存，放到画布后收回", async (page) => {
    await page.locator("#story .scriptCard").waitFor({ timeout: 5000 });
    eq(await page.locator("#story .scriptBody").innerText(), "第一版正文", "阅读只显示正文");
    eq(await page.locator("#story .scriptCard textarea").count(), 0, "阅读模式没有编辑框");
    await page.locator('#story [data-action="script-next"][data-arg="self"]').click();
    await page.locator("#story .scriptDocEdit").waitFor({ timeout: 3000 });
    eq(await page.locator("#story .scriptBlockEdit").count(), 1, "编辑按块列出");
    const editor = page.locator('#story [data-input="script-block"][data-prop="content"]').first();
    eq(await editor.inputValue(), "第一版正文", "编辑先带入现有正文");
    await editor.fill("第二版正文\n第二段。");
    await page.locator('#story [data-action="script-save"]').click();
    await page.waitForTimeout(250);
    const reading = await page.locator("#story .scriptBody").innerText();
    ok(reading.includes("第二版正文") && reading.includes("第二段"), "保存后回到阅读");
    const saved = await page.evaluate(() => window.telaCanvas.getBoard().nodes.find((n) => n.id === "story").script);
    eq(saved, "第二版正文\n第二段。", "保存写回现有 story 数据");

    await page.locator('#story [data-action="script-detach"]').click();
    await page.locator("#cards article.script").waitFor({ timeout: 5000 });
    eq(await page.locator("#story .scriptCard").count(), 0, "拖到画布后台内不再重复显示");
    ok((await page.locator("#story .scriptDockNote").innerText()).includes("收回"), "台内保留收回提示");
    ok((await page.locator("#cards article.script .scriptBody").innerText()).includes("第二段"), "画布卡复用同一份正文");
    const detached = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const card = nodes.find((n) => n.k === "script");
      return { owner: card.owner, id: card.id, pos: nodes.find((n) => n.id === "story").scriptPos };
    });
    eq(detached.owner, "story", "画布剧本卡归属不变");
    eq(detached.pos, "canvas");

    await page.locator('#cards article.script [data-action="script-recall"]').click();
    await page.waitForTimeout(250);
    eq(await page.locator("#cards article.script").count(), 0, "收回移除画布卡");
    eq(await page.locator("#story .scriptCard").count(), 1, "正文回到台内");

    const head = await page.locator('#story .scriptCard[data-docked="desk"] .scriptCardHead').boundingBox();
    const cardBox = await page.locator("#story").boundingBox();
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
    await page.mouse.down();
    await page.mouse.move(cardBox.x + cardBox.width + 260, cardBox.y + 120, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(350);
    const dragged = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      return {
        cards: nodes.filter((n) => n.k === "script").length,
        pos: nodes.find((n) => n.id === "story").scriptPos,
      };
    });
    eq(dragged.cards, 1, "拖动剧本卡到画布会生成画布卡");
    eq(dragged.pos, "canvas", "拖出后位置切到画布");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true, script: "第一版正文" }],
  });

  await caseRun("剧本按场阅读，编辑块并把转场留在场尾", async (page) => {
    await page.locator("#story .scriptCard").waitFor({ timeout: 5000 });
    eq(await page.locator("#story .scriptSceneRead").count(), 2, "阅读按场分节");
    ok(
      (await page.locator("#story .scriptSceneTitle").first().innerText()).includes("场 1 · 内景 · 站台 · 夜"),
      "场头显示场号、地点与时间",
    );
    eq(
      await page.locator("#story .scriptDialogue .scriptSpeaker").first().innerText(),
      "林默（低声）",
      "对白带说话人",
    );
    eq(
      await page.locator("#story .scriptDialogue .scriptLine").first().innerText(),
      "I thought you'd be gone.",
      "对白单独成行",
    );
    const reading = await page.locator("#story .scriptBody").innerText();
    ok(!reading.includes("说话人") && !reading.includes("对白"), "阅读不显示字段名");

    await page.locator('#story [data-action="script-edit"]').click();
    await page.locator("#story .scriptSceneEdit").first().waitFor({ timeout: 3000 });
    eq(await page.locator("#story .scriptSceneEdit").count(), 2, "编辑按场列出块");

    const transition = page.locator('#story .scriptBlockEdit[data-type="transition"]').first();
    eq(
      await transition.locator('[data-change="script-block-type"]').inputValue(),
      "transition",
      "转场块类型正确",
    );
    await transition.locator('[data-action="script-block-move"][data-arg="up"]').click();
    await page.locator("#toast").filter({ hasText: "场尾" }).waitFor({ timeout: 3000 });
    const lastType = await page
      .locator("#story .scriptSceneEdit")
      .first()
      .locator(".scriptBlockEdit")
      .last()
      .locator('[data-change="script-block-type"]')
      .inputValue();
    eq(lastType, "transition", "转场自动回到场尾");

    const firstScene = page.locator("#story .scriptSceneEdit").first();
    await firstScene
      .locator(".scriptBlockEdit")
      .first()
      .locator('[data-input="script-block"][data-prop="content"]')
      .fill("雨刷停了。");
    const before = await firstScene.locator(".scriptBlockEdit").count();
    await firstScene.locator('[data-action="script-add-block"][data-arg="dialogue"]').click();
    eq(await firstScene.locator(".scriptBlockEdit").count(), before + 1, "可以增加块");

    await page.locator('#story [data-action="script-save"]').click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => {
      const n = window.telaCanvas.getBoard().nodes.find((x) => x.id === "story");
      return {
        script: n.script,
        scenes: n.scriptDoc.scenes.length,
        last: n.scriptDoc.scenes[0].blocks.at(-1).type,
        dialogue: n.scriptDoc.scenes[0].blocks.find((block) => block.type === "dialogue")?.content,
      };
    });
    eq(after.scenes, 2, "scriptDoc 保留两场");
    eq(after.last, "transition", "保存后转场仍在场尾");
    eq(after.dialogue, "I thought you'd be gone.", "结构保留对白");
    ok(after.script.includes("雨刷停了。"), "正文写回 story.script");
    ok(after.script.includes("I thought you'd be gone."), "对白同步写回纯文本");
    ok((await page.locator("#story .scriptBody").innerText()).includes("雨刷停了。"), "保存后回到阅读");
  }, {
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      deskSkeleton: true,
      deskSent: true,
      script: [
        "场 1｜内景·站台·夜",
        "摘要：雨夜，林默在站台等车。",
        "",
        "△ 雨刷扫过玻璃。",
        "林默（低声）：I thought you'd be gone.",
        "音效：远处列车进站。",
        "转场：切至站台外。",
        "",
        "场 2｜外景·站台外·清晨",
        "他抬头看向电子屏。",
      ].join("\n"),
    }],
  });

  await caseRun("图片缩略图双击放大、滚轮拖动与键盘切换", async (page) => {
    const view = await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      return { z: board.z, x: board.x, y: board.y };
    });
    await page.locator("#img1 img.media").dblclick();
    eq(await page.locator("#zoomLayer").isVisible(), true, "画布内浮层打开");
    const fitted = await page.locator("#zoomImage").evaluate((img) => img.style.transform);
    ok(/scale\(/.test(fitted), "打开后适应窗口");
    const box = await page.locator("#zoomCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(150);
    const afterWheel = await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      return {
        z: board.z,
        x: board.x,
        y: board.y,
        transform: document.querySelector("#zoomImage").style.transform,
        meta: document.querySelector("#zoomMeta").textContent,
      };
    });
    eq(afterWheel.z, view.z, "放大时滚轮不缩放画布");
    eq(afterWheel.x, view.x, "滚轮不横向平移画布");
    eq(afterWheel.y, view.y, "滚轮不纵向平移画布");
    ok(afterWheel.transform !== fitted, "滚轮放大了图片");
    ok(afterWheel.meta.includes("·"), "状态栏显示张数与比例");

    await page.mouse.move(box.x + 300, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 380, box.y + 340, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(120);
    const afterDrag = await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      return { x: board.x, y: board.y, transform: document.querySelector("#zoomImage").style.transform };
    });
    eq(afterDrag.x, view.x, "拖动不横向平移画布");
    eq(afterDrag.y, view.y, "拖动不纵向平移画布");
    ok(afterDrag.transform !== afterWheel.transform, "拖动平移了图片");

    await page.locator('[data-action="zoom-reset"]').click();
    ok(
      /scale\(1\)$/.test(await page.locator("#zoomImage").evaluate((img) => img.style.transform)),
      "复位到 100%",
    );
    await page.locator('[data-action="zoom-fit"]').click();
    ok(
      (await page.locator("#zoomMeta").innerText()).includes("339%"),
      "适应窗口重新计算比例",
    );
    await page.keyboard.press("Escape");
    eq(await page.locator("#zoomLayer").isVisible(), false, "Esc 关闭浮层");

    await page.locator("#v1 .pictures img").first().dblclick();
    eq(await page.locator("#zoomMeta").innerText(), "1 / 2 · 800%", "参考组从第一张开始");
    const firstSrc = await page.locator("#zoomImage").getAttribute("src");
    await page.keyboard.press("ArrowRight");
    const secondSrc = await page.locator("#zoomImage").getAttribute("src");
    ok(secondSrc !== firstSrc, "方向键切换同组图片");
    eq(await page.locator("#zoomMeta").innerText(), "2 / 2 · 800%", "切到第二张");
    await page.mouse.click(box.x + 20, box.y + 20);
    await page.waitForTimeout(100);
    eq(await page.locator("#zoomLayer").isVisible(), false, "点击遮罩关闭");

    await page.locator("#img1 img.media").dblclick();
    await page.locator('[data-action="zoom-close"]').click();
    eq(await page.locator("#zoomLayer").isVisible(), false, "关闭按钮生效");
  }, {
    nodes: [
      { id: "f1", k: "file", x: 40, y: 96, links: [], p: {}, path: "ref.png", url: TINY },
      { id: "f2", k: "file", x: 40, y: 400, links: [], p: {}, path: "next.png", url: TINY2 },
      {
        id: "v1", k: "video", x: 460, y: 96, links: ["f1", "f2"],
        p: { aspect: "16:9", mp: "0.5", seconds: 5 }, url: TINY, path: "out.mp4",
      },
      {
        id: "img1", k: "image", x: 1120, y: 96, links: [], url: BIG_IMAGE, path: "out.png",
        completed: true, p: { aspect: "16:9", megapixels: "4mp" },
      },
    ],
  });

  await caseRun("节点选择器按工作流分组，插入即带预设", async (page) => {
    const picker = page.locator("#nodePicker");
    await page.locator('[data-action="menu"]').click();
    await picker.locator('[data-action="picker-group"]').first().waitFor({ timeout: 5000 });
    eq(await picker.locator('[data-action="insert-node"][data-arg="video"]').count(), 0, "视频不再单列入口");
    eq(await picker.locator('[data-action="picker-group"][data-arg="video"]').count(), 1, "视频收进分组");
    await picker.locator('[data-action="picker-group"][data-arg="video"]').click();
    eq((await picker.locator(".pickerTitle").innerText()).trim(), "Tela 视频 · 选择工作流", "分组内显示标题");
    eq(await picker.locator('[data-action="insert-node"]').count(), 8, "列出 8 个视频工作流（含场景参考）");
    await picker.locator('[data-action="picker-back"]').click();
    eq(await picker.locator('[data-action="picker-group"][data-arg="video"]').count(), 1, "可返回一级列表");
    await picker.locator('[data-action="picker-group"][data-arg="video"]').click();
    await picker.locator('button[data-workflow="video/fl2va"]').click();
    await page.waitForTimeout(300);
    const added = await page.evaluate(() => {
      const n = window.telaCanvas.getBoard().nodes.at(-1);
      return {
        id: n.id,
        k: n.k,
        mode: n.p.video_submode,
        current: document.querySelector("#cards article.current")?.id === n.id,
      };
    });
    eq(added.k, "video", "插入视频节点");
    eq(added.mode, "fl2va", "按所选工作流预设参数");
    eq(added.current, true, "插入后选中新节点");
    await page.locator(`[id="${added.id}"] [data-action=details]`).click();
    const select = page.locator('aside select[data-change="workflow"]');
    await select.waitFor({ timeout: 5000 });
    eq(await select.inputValue(), "video/fl2va", "属性栏显示当前工作流");
    await select.selectOption("video/extend");
    await page.waitForTimeout(300);
    eq(
      await page.evaluate((id) => window.telaCanvas.getNode(id).p.video_submode, added.id),
      "extend",
      "属性栏切换工作流",
    );
    ok((await page.locator(`[id="${added.id}"] .titles b`).innerText()).includes("视频续写"), "卡片标题跟随工作流");
  });

  await caseRun("Ctrl 多选后一次删除，撤销恢复", async (page) => {
    const button = page.locator("#deleteSelected");
    eq(await button.isHidden(), true, "未多选时不显示删除按钮");
    const before = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    await page.keyboard.down("Control");
    await page.locator("#s1 .title").click({ position: { x: 55, y: 12 } });
    await page.locator("#h1 .title").click({ position: { x: 55, y: 12 } });
    await page.keyboard.up("Control");
    await page.waitForTimeout(250);
    eq(await button.isVisible(), true, "多选后出现删除按钮");
    ok((await button.getAttribute("title")).includes("2 个节点"), "按钮说明删除数量");
    await button.click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({
      count: window.telaCanvas.getBoard().nodes.length,
      gone: !window.telaCanvas.getNode("s1") && !window.telaCanvas.getNode("h1"),
    }));
    eq(after.count, before - 2, "一次删除两个节点");
    eq(after.gone, true, "删除的正是所选节点");
    await page.locator('nav [data-action="undo"]').click();
    await page.waitForTimeout(300);
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), before, "撤销恢复节点");
  });

  await caseRun("服务灯按四项本地服务显示三态", async (page) => {
    await page.locator("#health .dot").waitFor({ timeout: 5000 });
    eq(
      await page.evaluate(() => document.querySelector("#health .dot").classList.contains("partial")),
      true,
      "只连上一部分服务时为部分在线",
    );
    ok((await page.locator("#health").innerText()).includes("0.4.15-test"), "顶栏显示 Studio 版本");
    await page.locator("#health").click();
    await page.locator(".serviceCheck .svcDot").first().waitFor({ timeout: 5000 });
    eq(await page.locator(".serviceCheck .svcDot").count(), 3, "每个本地服务一条状态灯");
    eq(
      await page.evaluate(() => document.querySelector("#mieState").closest("div").classList.contains("svc-offline")),
      true,
      "未连接的 Mie 标为离线",
    );
  });

  await caseRun("生成卡提示词与结果空态分区不重叠，长标题不被截断", async (page) => {
    const card = page.locator("#pic");
    await card.waitFor({ timeout: 5000 });
    eq(await card.locator(".composer .inlinePrompt").count(), 1, "提示词在 composer 内");
    eq(await card.locator(".composer .emptyRow").count(), 1, "结果占位在 composer 内");
    const layout = await card.evaluate((el) => {
      const box = (node) => node.getBoundingClientRect();
      const prompt = el.querySelector(".composer .inlinePrompt");
      const row = el.querySelector(".composer .emptyRow");
      const composer = el.querySelector(".composer");
      const title = el.querySelector(".titles b");
      return {
        direction: getComputedStyle(composer).flexDirection,
        overlap: box(prompt).bottom > box(row).top + 0.5,
        rowInside: box(row).bottom <= box(composer).bottom + 1,
        lines: Math.round(box(title).height / parseFloat(getComputedStyle(title).lineHeight)),
        clipped: title.scrollHeight > title.clientHeight + 1,
        text: title.textContent.trim(),
      };
    });
    eq(layout.direction, "column", "提示词与结果占位上下排列");
    eq(layout.overlap, false, "提示词不压进结果区");
    eq(layout.rowInside, true, "导入参考仍完整落在卡片内");
    eq(layout.text, "Tela 图片（局部重绘 / FaceFix）", "标题显示完整工作流名");
    ok(layout.lines <= 2, "完整标题最多两行");
    eq(layout.clipped, false, "标题不再被省略号截断");

    await card.locator(".composer .inlinePrompt").fill(
      "1) 霓虹雨夜，镜头缓慢推进。/ 2) 角色回头，发梢滴水。/ 3) 远处列车驶过，灯光扫过玻璃。".repeat(3),
    );
    await page.waitForTimeout(200);
    const edited = await card.evaluate((el) => {
      const box = (node) => node.getBoundingClientRect();
      const prompt = el.querySelector(".composer .inlinePrompt");
      const composer = el.querySelector(".composer");
      return {
        overlap: box(prompt).bottom > box(el.querySelector(".composer .emptyRow")).top + 0.5,
        inside: box(prompt).bottom <= box(composer).bottom + 1,
        scrolls: prompt.scrollHeight > prompt.clientHeight,
      };
    });
    eq(edited.overlap, false, "长提示词编辑时仍不重叠");
    eq(edited.inside, true, "提示词留在自己的分区里");
    eq(edited.scrolls, true, "超长提示词在分区内滚动");
  }, { nodes: [{ id: "pic", k: "image", x: 80, y: 120, links: [], p: { image_submode: "inpaint", aspect: "16:9", megapixels: 4 } }] });

  await caseRun("视频卡不显示提示词，缺提示词给出接线提示", async (page) => {
    const withPrompt = page.locator("#vid");
    const bare = page.locator("#vid2");
    await withPrompt.waitFor({ timeout: 5000 });
    eq(await withPrompt.locator("textarea, .inlinePrompt").count(), 0, "视频卡没有提示词输入框");
    eq(await bare.locator("textarea, .inlinePrompt").count(), 0, "空态视频卡也没有提示词框");
    eq(
      (await withPrompt.innerText()).includes("SECRET_PROMPT_XYZ"),
      false,
      "视频卡一个字也不显示提示词",
    );
    ok((await withPrompt.innerText()).includes("生成结果将在这里显示"), "空态只保留结果占位");
    await bare.locator('[data-action="run"]').click();
    await page.waitForTimeout(300);
    ok(
      (await page.locator("#toast").innerText()).includes("接一个提示词节点，或从分镜节点生成"),
      "缺提示词语义改为接线提示",
    );
    ok(
      (await bare.locator(".validationHint").innerText()).includes("接一个提示词节点"),
      "卡内提示不再指向输入框",
    );
    eq(await bare.locator(".inlinePrompt").count(), 0, "校验后仍不出现提示词输入框");
  }, {
    nodes: [
      { id: "t1", k: "text", x: 40, y: 96, links: [], p: {}, text: "SECRET_PROMPT_XYZ" },
      {
        id: "vid", k: "video", x: 520, y: 96, links: ["t1"],
        p: { aspect: "16:9", mp: "0.5", seconds: 5 },
      },
      {
        id: "vid2", k: "video", x: 520, y: 420, links: [],
        p: { aspect: "16:9", mp: "0.5", seconds: 5 },
      },
    ],
  });

  await caseRun("AI 创作卡把托管与场景按钮并进底部主操作行", async (page) => {
    await page.locator("#story").waitFor({ timeout: 5000 });
    const row = await page.evaluate(() => {
      const card = document.getElementById("story");
      const flow = card.querySelector(".prepFlow");
      const buttons = [...flow.querySelectorAll("button")];
      const tops = buttons.map((button) => Math.round(button.getBoundingClientRect().top));
      return {
        labels: buttons.map((button) => button.textContent.trim()),
        sameRow: Math.max(...tops) - Math.min(...tops) <= 2,
        auto: flow.querySelectorAll('[data-work="auto"]').length,
        scene: flow.querySelectorAll('[data-work="scene"]').length,
        wholeCardAuto: card.querySelectorAll('[data-work="auto"]').length,
        wholeCardScene: card.querySelectorAll('[data-work="scene"]').length,
        audit: [...card.querySelectorAll("details > summary")].some((s) => s.textContent.includes("托管与审核")),
        gates: card.querySelectorAll('details [data-change="node-bool"][data-prop="shotGate"]').length,
      };
    });
    ok(row.labels.includes("启动托管") && row.labels.includes("搭建场景"), "托管与场景在底部主操作行");
    eq(row.labels[0], "生成分镜", "分镜操作仍在最前");
    eq(row.labels[1], "生成分镜节点", "第二个仍是分镜节点");
    ok(row.labels[2].startsWith("一致性检查"), "第三个仍是一致性检查");
    eq(row.sameRow, true, "五个按钮排在同一行");
    ok(!row.labels.includes("批准并继续"), "未托管时不显示托管状态操作");
    eq(row.auto, 1, "启动托管只有一个入口");
    eq(row.scene, 1, "搭建场景只有一个入口");
    eq(row.wholeCardAuto, 1, "卡内没有重复的启动托管");
    eq(row.wholeCardScene, 1, "卡内没有重复的搭建场景");
    eq(row.audit, true, "托管与审核折叠区保留");
    eq(row.gates, 1, "审核开关仍在折叠区里");
  }, {
    prefs: { managedEntry: "on" },
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      md: STORY_MD,
      assets: [
        {
          key: "char.林默",
          role: "角色",
          name: "林默",
          aliases: ["阿默"],
          brief: "黑短发、深灰长风衣",
          views: ["正", "侧"],
          requirement: "必需",
          generate: { kind: "image", prompt: "灰底三视图" },
        },
        {
          key: "loc.s1",
          role: "场景",
          name: "S1 站台",
          aliases: ["站台"],
          brief: "顶灯冷白",
          views: ["全景"],
          requirement: "必需",
          generate: null,
        },
      ],
    }],
  });

  await caseRun("提示词弹窗：两个页签一份草稿，扩写→结构化→应用不关窗", async (page) => {
    await page.route("**/tools/config", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ base: "http://127.0.0.1:8181/v1", model: "local-test", hasKey: true }),
      }),
    );
    await page.route("**/tools/write", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          prompt:
            "雨夜，穿荧光雨衣的外卖员在楼下等客户开门，右手提着餐袋，左手按了两次门铃。\n补：陈设=单元门；光=暖黄门灯",
        }),
      }),
    );

    const card = page.locator("#wr");
    await card.waitFor({ timeout: 5000 });
    await card.locator('[data-action="write-prompt"][data-method="structure"]').click();
    const dialog = page.locator("dialog[open]");
    await dialog.waitFor({ timeout: 5000 });

    eq(await dialog.locator("#writerTabs button").count(), 2, "扩写与结构化在同一弹窗的两个页签");
    const structureTab = dialog.locator('#writerTabs button[data-step="structure"]');
    eq(await structureTab.getAttribute("aria-pressed"), "true", "六段结构入口直接落在结构化页签");
    const draft = dialog.locator("#draft");
    ok((await draft.inputValue()).includes("subject_definitions:"), "结构化页签预填六段草稿");

    await dialog.locator("#applyDraft").click();
    await page.waitForTimeout(200);
    ok(await dialog.isVisible(), "应用后弹窗不关闭");
    eq(await dialog.locator("#applyDraft").textContent(), "已应用", "应用后按钮标记已应用");
    ok(
      (await page.evaluate(() => window.telaCanvas.getNode("wr").text)).includes("subject_definitions:"),
      "应用把六段草稿写回节点",
    );

    await dialog.locator('#writerTabs button[data-step="expand"]').click();
    const kept = await draft.inputValue();
    ok(kept.includes("subject_definitions:"), "切页签保留同一份草稿");

    await draft.fill("雨夜，外卖员在楼下等客户开门");
    await dialog.locator("#aiGo").click();
    await page.waitForFunction(
      () => document.querySelector("#draft")?.value.includes("荧光雨衣"),
      null,
      { timeout: 8000 },
    );
    ok((await draft.inputValue()).includes("补："), "扩写结果带上补充项");
    const chain = dialog.locator("#writerChain");
    ok(await chain.isVisible(), "扩写成功后出现「接着结构化」");

    await chain.click();
    eq(await structureTab.getAttribute("aria-pressed"), "true", "串联后切到结构化页签");
    ok((await draft.inputValue()).includes("荧光雨衣"), "串联时草稿不丢");

    const before = await page.evaluate(() => window.telaCanvas.getNode("wr").text);
    await draft.fill("no camera movement, cinematic");
    await dialog.locator("#applyDraft").click();
    await page.waitForTimeout(200);
    eq(await page.evaluate(() => window.telaCanvas.getNode("wr").text), before, "error 级问题阻断写回");
    ok((await dialog.locator("#writerLint").textContent()).includes("阻断"), "阻断原因可见");
  }, {
    nodes: [
      { id: "wr", k: "text", x: 60, y: 80, links: [], p: {}, text: "雨夜，外卖员在楼下等客户开门" },
      { id: "wv", k: "video", x: 440, y: 80, links: ["wr"], p: {} },
    ],
  });

  await caseRun("历史面板三视图与资产页分类筛选", async (page) => {
    await page.route(base + "/prod/catalog", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], trash: [] }) }),
    );
    // P2 之前宿主没有 /prod/temp；视图必须降级到同结构的示例数据并标注。
    await page.route(base + "/prod/temp", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: "{}" }),
    );
    await page.locator('header [data-action="history-panel"]').click();
    const views = page.locator(".historyView .histViews");
    await views.waitFor({ timeout: 5000 });
    eq(await views.locator("button").count(), 3, "记录 / 资产 / 回收区三个视图");

    await views.locator('[data-action="show-assets"]').click();
    const bar = page.locator(".historyView .assetBar");
    await bar.waitFor({ timeout: 5000 });
    eq(await page.locator(".assetNotice").count(), 1, "未接 /prod/temp 时标注示例数据");
    eq(await page.locator(".assetGroups button").count(), 4, "全部 + 建模 / 图像 / 视频");
    const labels = await page.locator(".assetGroups button").allInnerTexts();
    ok(
      labels.some((t) => t.includes("建模 · 1")) &&
        labels.some((t) => t.includes("图像 · 3")) &&
        labels.some((t) => t.includes("视频 · 2")),
      "分类计数：" + labels.join(" / "),
    );
    eq(await page.locator(".assetCard").count(), 2, "默认只看临时");
    eq((await page.locator(".historyView h3").first().innerText()).trim(), "建模 · 1", "按分类分块");

    await bar.locator("select").selectOption("");
    await page.waitForTimeout(200);
    eq(await page.locator(".assetCard").count(), 6, "全部状态 6 条");
    await page.locator('.assetGroups button[data-arg="video"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator(".assetCard").count(), 2, "视频分类 2 条");
    const badges = await page.locator(".assetCard .assetBadge").allInnerTexts();
    ok(badges.includes("5s") && badges.includes("124 帧"), "视频展示秒数与帧数");
    ok(badges.includes("基础 928x544"), "超分版本显示基础尺寸");

    await views.locator('[data-action="show-records"]').click();
    await page.waitForSelector(".histBar", { timeout: 5000 });
    eq(await page.locator(".histBar").count(), 1, "可回到记录视图");
  }, { nodes: [] });

  await caseRun("资产页读真实 /prod/temp，保留入库展示路径与摘要", async (page) => {
    let kept = false;
    const record = (over = {}) => ({
      id: "tmp_keep01",
      kind: "image",
      state: "temp",
      media: { path: "D:/tmp/img_a.png", ext: ".png", size: 2048, digest: "0123456789abcdef" },
      job: { engine: "studio", state: "done" },
      meta: { size: "1920x1080", aspect: "16:9", megapixels: "2mp", seed: 12 },
      leases: [],
      attempts: 0,
      lastError: null,
      ...over,
    });
    await page.route(base + "/prod/temp", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            record(),
            record({
              id: "tmp_fail01",
              state: "delete_failed",
              lastError: "关闭清理时文件被占用",
              media: { path: "D:/tmp/img_b.png", size: 1024, digest: "fedcba9876543210" },
            }),
            record({
              id: "tmp_pend01",
              kind: "video",
              state: "keep_pending",
              lastError: "磁盘已满",
              media: { path: "D:/tmp/clip.webm", size: 4096, digest: "aaaabbbbccccdddd" },
            }),
          ],
          counts: { image: 2, video: 1, model: 0 },
        }),
      }),
    );
    await page.route(base + "/lib/roots", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(["S:/lib"]) }),
    );
    await page.route(base + "/vault/tree*", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(["shots", "refs"]) }),
    );
    await page.route(base + "/prod/temp/keep", (route) => {
      kept = true;
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          state: "kept",
          item: record({
            state: "kept",
            media: { path: "D:/tmp/img_a.png", size: 2048, digest: "0123456789abcdef" },
            keep: { targetDir: "S:/lib/shots", mediaPath: "S:/lib/shots/img_a.png", digest: "0123456789abcdef" },
          }),
        }),
      });
    });

    await page.locator('header [data-action="history-panel"]').click();
    await page.locator('.histViews [data-action="show-assets"]').click();
    await page.locator(".historyView .assetBar").waitFor({ timeout: 5000 });
    eq(await page.locator(".assetNotice").count(), 0, "接口可用时不再标注示例数据");
    eq(await page.locator(".assetCard").count(), 1, "默认只看临时状态");
    await page.locator('.historyView select[data-change="asset-state"]').selectOption("");
    await page.waitForTimeout(150);
    eq(await page.locator(".assetCard").count(), 3, "全部状态三条");
    const hints = await page.locator(".assetHint").allInnerTexts();
    ok(hints.some((t) => t.includes("关闭清理时文件被占用")), "delete_failed 展示原因");
    ok(hints.some((t) => t.includes("磁盘已满") && t.includes("重试保留")), "keep_pending 展示原因与下一步");

    await page.locator('[data-action="keep-retry"][data-arg="tmp_fail01"]').click();
    const dialog = page.locator("dialog#keep");
    await dialog.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelector("#keepRoot")?.options.length > 0);
    await page.locator("#keepFolder").selectOption("shots");
    eq(await page.locator("#keepPath").inputValue(), "S:/lib/shots", "目标路径按素材库根与子目录拼接");
    await page.locator("#keepGo").click();
    await page.waitForFunction(() => (document.querySelector("#keepState")?.textContent || "").includes("已保留"));
    const state = await page.locator("#keepState").innerText();
    ok(state.includes("S:/lib/shots/img_a.png"), "展示入库后的目标路径：" + state);
    const tail = await page.locator("#keepTail").innerText();
    ok(tail.includes("0123456789abcdef".slice(0, 16)), "展示 digest 摘要：" + tail);
    eq(kept, true, "调用了一次 /prod/temp/keep");
    await page.locator("dialog#keep [data-action='close-dialog']").click();
    const keptCard = page.locator(".assetCard", { has: page.locator(".assetKept") }).first();
    const keptText = await keptCard.locator(".assetKept").innerText();
    ok(keptText.includes("S:/lib/shots/img_a.png"), "卡片展示入库后的目标路径：" + keptText);
    ok(keptText.includes("摘要 0123456789ab"), "卡片展示 digest 摘要：" + keptText);
    eq(await keptCard.locator(".assetHint").count(), 0, "已保留卡片不再重复提示");
  }, { nodes: [] });

  await caseRun("保留失败按 403/500 分别提示，500 后卡片落到待归档", async (page) => {
    let calls = 0;
    const item = (state, lastError = null) => ({
      id: "tmp_keep02",
      kind: "image",
      state,
      lastError,
      media: { path: "D:/tmp/img_c.png", size: 512, digest: "abababababababab" },
      job: { engine: "studio", state: "done" },
      meta: null,
      leases: [],
      attempts: state === "keep_pending" ? 1 : 0,
    });
    await page.route(base + "/prod/temp", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ items: [calls === 0 ? item("temp") : item("keep_pending", "校验失败")] }),
      }),
    );
    await page.route(base + "/lib/roots", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(["S:/lib"]) }),
    );
    await page.route(base + "/vault/tree*", (route) =>
      route.fulfill({ contentType: "application/json", body: "[]" }),
    );
    await page.route(base + "/prod/temp/keep", (route) => {
      calls += 1;
      if (calls === 1) {
        route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ detail: "目标目录不在已接入的素材库内" }),
        });
        return;
      }
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ detail: "校验失败", state: "keep_pending" }),
      });
    });

    await page.locator('header [data-action="history-panel"]').click();
    await page.locator('.histViews [data-action="show-assets"]').click();
    await page.locator(".assetCard").first().waitFor({ timeout: 5000 });
    await page.locator('[data-action="keep-asset"]').first().click();
    await page.waitForFunction(() => document.querySelector("#keepRoot")?.options.length > 0);
    await page.locator("#keepGo").click();
    await page.waitForFunction(() => (document.querySelector("#keepState")?.textContent || "").includes("403"));
    ok((await page.locator("#keepState").innerText()).includes("不在已接入的素材库内"), "403 指向素材库目录问题");

    await page.locator("#keepGo").click();
    await page.waitForFunction(() => (document.querySelector("#keepState")?.textContent || "").includes("500"));
    ok((await page.locator("#keepState").innerText()).includes("待归档"), "500 提示已落到待归档");
    await page.locator("dialog#keep [data-action='close-dialog']").click();
    // 记录已从 temp 移到 keep_pending，切到「全部状态」才能看到它。
    await page.locator('.historyView select[data-change="asset-state"]').selectOption("");
    await page.waitForTimeout(300);
    const hint = await page.locator(".assetHint").first().innerText();
    ok(hint.includes("校验失败") && hint.includes("重试保留"), "刷新后卡片展示原因与重试入口：" + hint);
  }, { nodes: [] });

  const sceneEditorNodes = () => [
    {
      id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道",
      boxes: [[0, 0, -0.1, 10, 8, 0.2], [-3, 1, 1.5, 2, 3, 3]], angle: 35,
    },
  ];

  await caseRun("旧场景节点显示对象列表、可以选中修改并撤销", async (page) => {
    const rows = page.locator('#sc .sceneObjects [data-action="scene-select"]');
    eq(await rows.count(), 2, "旧 boxes 迁移为两个可编辑对象");
    await rows.nth(1).click();
    eq(await rows.nth(1).getAttribute("aria-pressed"), "true", "选中的对象高亮");
    const name = page.locator('#sc [data-change="scene-field"][data-field="name"]');
    await name.fill("左楼");
    await name.blur();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc?.objects[1]?.name === "左楼");
    const cx = page.locator('#sc [data-change="scene-field"][data-field="center.0"]');
    await cx.fill("-4.5");
    await cx.blur();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc?.objects[1]?.center[0] === -4.5);
    const boxMirror = await page.evaluate(() => window.telaCanvas.getNode("sc").boxes[1]);
    ok(boxMirror[0] === -4.5 && boxMirror[4] === 3, "旧 boxes 镜像同步更新");
    await page.locator('nav [data-action="undo"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc?.objects[1]?.center[0] === -3);
    ok((await page.locator("#sc .sceneObjects").count()) === 1, "场景编辑区域仍可操作");
  }, { nodes: sceneEditorNodes() });

  await caseRun("场景可添加、复制、删除人偶和道具", async (page) => {
    const rows = page.locator('#sc .sceneObjects [data-action="scene-select"]');
    await page.locator('#sc [data-action="scene-add-box"]').click();
    await page.locator('#sc [data-action="scene-add-prop"]').click();
    await page.locator('#sc [data-action="scene-add-mannequin"]').click();
    eq(await rows.count(), 5, "新增体块、道具、人偶");
    await page.locator('#sc [data-action="scene-duplicate"]').click();
    eq(await rows.count(), 6, "复制选中对象");
    eq(await page.locator('#sc .sceneObjects [aria-pressed="true"]').count(), 1, "只有一行选中");
    await page.locator('#sc [data-action="scene-delete"]').click();
    eq(await rows.count(), 5, "删除选中对象");
    const mannequins = await page.locator('#sc [data-change="scene-field"][data-field="role"]').inputValue();
    eq(mannequins, "mannequin", "可查看/编辑人偶角色");
  }, { nodes: sceneEditorNodes() });

  await caseRun("运镜预设更新终点与预览，不影响对象", async (page) => {
    const oldBoxes = await page.evaluate(() => JSON.stringify(window.telaCanvas.getNode("sc").boxes));
    await page.locator('#sc [data-change="scene-camera-preset"]').selectOption("push_in");
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc?.camera.motion === "push_in");
    const moved = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc);
    ok(moved.camera.motion === "push_in", "运镜预设已写入相机");
    ok(
      JSON.stringify(moved.objects.map((o) => [...o.center, ...o.size])) === oldBoxes,
      "不改场景对象",
    );
    await page.locator('#sc [data-change="scene-camera-preset"]').selectOption("static");
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc?.camera.motion === "static");
    const still = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.camera);
    eq(JSON.stringify(still.end), JSON.stringify(still.start), "静止运镜终点等于起点");
    await page.locator('#sc [data-input="scene-preview-t"]').fill("50");
    eq(await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.camera.motion), "static", "拖动预览不写相机");
  }, { nodes: sceneEditorNodes() });

  const sceneRenderNodes = (extra = []) => [
    {
      id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道", targetId: "v1",
      boxes: [[0, 0, -0.1, 10, 8, 0.2], [-3, 1, 1.5, 2, 3, 3]], angle: 35,
    },
    {
      id: "v1", k: "video", x: 620, y: 96, links: [], p: { aspect: "16:9", seconds: 5, mp: "0.5", video_submode: "standard" },
      note: "镜头一", width: 340,
    },
    ...extra,
  ];

  await caseRun("场景渲染后创建并复用三个引用文件节点", async (page) => {
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪"));
    const state1 = await (await fetch(base + "/__state")).json();
    const req = state1.sceneRenders.at(-1);
    eq(req.scene.version, 3, "渲染请求携带 v3 场景");
    eq(req.shot.fps, 24, "镜头帧率 24fps");
    eq(req.shot.frames, 120, "5 秒目标为 120 帧");
    eq(req.shot.width, 960, "16:9 预览宽 960");
    eq(req.shot.height, 540, "16:9 预览高 540");
    const refs1 = await page.evaluate(() =>
      window.telaCanvas.getBoard().nodes
        .filter((n) => n.sceneOwner === "sc")
        .map((n) => ({ id: n.id, role: n.sceneRole, path: n.path, url: n.url, render: n.sceneRenderId })),
    );
    eq(refs1.length, 3, "创建首帧、尾帧、引导三个文件节点");
    ok(refs1.some((n) => n.role === "first" && n.path.endsWith("_first.png")), "首帧节点路径");
    ok(refs1.some((n) => n.role === "guide" && n.url.endsWith("_guide.mp4")), "引导视频 URL");
    ok(await page.locator(`[id="${refs1.find((n) => n.role === "guide").id}"]`).count() === 1, "引导视频节点出现在画布");
    const idsBefore = refs1.map((n) => n.id).sort();
    const oldRenderId = refs1[0].render;
    const name = page.locator('#sc [data-change="scene-field"][data-field="center.0"]');
    await name.fill("1");
    await name.blur();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("已过期"));
    eq(await page.locator('#sc [data-action="scene-attach"]').isDisabled(), true, "过期参考包禁止接入");
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(
      (old) => {
        const n = window.telaCanvas.getNode("sc");
        return n?.sceneRender?.id !== old && document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪");
      },
      oldRenderId,
    );
    const refs2 = await page.evaluate(() =>
      window.telaCanvas.getBoard().nodes.filter((n) => n.sceneOwner === "sc").map((n) => ({ id: n.id, render: n.sceneRenderId })),
    );
    eq(JSON.stringify(refs2.map((n) => n.id).sort()), JSON.stringify(idsBefore), "重新渲染复用原三个节点");
    ok(refs2.every((n) => n.render !== oldRenderId), "文件节点更新为新渲染");
    eq(await (await fetch(base + "/__state")).json().then((s) => s.sceneRenders.length >= 2), true, "记录两次渲染请求");
  }, { nodes: sceneRenderNodes() });

  const multiTargetNodes = sceneRenderNodes([
      { id: "v2", k: "video", x: 620, y: 500, links: [], p: { aspect: "9:16", seconds: 8, mp: "0.5", video_submode: "standard" }, note: "竖屏镜头", width: 340 },
  ]);
  await caseRun("场景目标变化后参考包过期，重新渲染按新目标出片", async (page) => {
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪"));
    await page.locator('#sc [data-change="scene-target"]').selectOption("v2");
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("已过期"));
    eq(await page.locator('#sc [data-action="scene-attach"]').isDisabled(), true, "目标改变后旧参考包不可接入");
    ok((await page.locator("#sc .sceneShotInfo").innerText()).includes("540×960"), "目标画幅信息更新");
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪"));
    const req = (await (await fetch(base + "/__state")).json()).sceneRenders.at(-1);
    eq(req.shot.width, 540, "竖屏宽 540");
    eq(req.shot.height, 960, "竖屏高 960");
    eq(req.shot.frames, 192, "8 秒 192 帧");
  }, { nodes: multiTargetNodes });

  const manualLinkNodes = sceneRenderNodes([
      { id: "g1", k: "file", x: 1050, y: 96, links: [], p: {}, path: "D:/manual/ref.png", note: "手工参考" },
  ]);
  manualLinkNodes[1].links = ["g1"];
  await caseRun("接入视频节点保留手工链接并切换场景参考工作流", async (page) => {
    eq(await page.locator('#sc [data-action="scene-attach"]').isDisabled(), true, "未渲染时不可接入");
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪"));
    eq(await page.locator('#sc [data-action="scene-attach"]').isEnabled(), true, "渲染后可以接入");
    await page.locator('#sc [data-action="scene-attach"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("v1").p.video_submode === "scene_ref");
    const target = await page.evaluate(() => {
      const v = window.telaCanvas.getNode("v1");
      const refs = v.links.map((id) => window.telaCanvas.getNode(id));
      return {
        ids: v.links,
        manual: refs.filter((n) => n.sceneOwner !== "sc").map((n) => n.id),
        roles: refs.filter((n) => n.sceneOwner === "sc").map((n) => n.sceneRole).sort(),
      };
    });
    eq(JSON.stringify(target.manual), JSON.stringify(["g1"]), "保留用户手工链接");
    eq(JSON.stringify(target.roles), JSON.stringify(["first", "guide", "last"]), "接入首尾帧与引导视频");
    ok((await page.locator('[id="v1"]').innerText()).includes("场景参考"), "目标卡切换为场景参考工作流");
    await page.locator('#sc [data-action="scene-attach"]').click();
    const again = await page.evaluate(() => window.telaCanvas.getNode("v1").links.length);
    eq(again, 4, "重复接入不重复追加链接");
  }, { nodes: manualLinkNodes });

  await caseRun("保存 .blend 调用新文档导出接口", async (page) => {
    await page.locator('#sc [data-action="scene-export"]').click();
    await page.waitForFunction(() => (window.telaCanvas.getNode("sc").note || "").includes(".blend"));
    const state = await (await fetch(base + "/__state")).json();
    eq(state.sceneExports.at(-1).scene.version, 3, "导出请求携带 v3 场景");
    ok((await page.locator("#sc .workNote").innerText()).includes(".blend"), "节点显示保存路径");
  }, { nodes: sceneRenderNodes() });

  const sceneAiNodes = () => [
    {
      id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道", sourceStoryId: "s1",
      boxes: [[0, 0, -0.1, 10, 8, 0.2], [-3, 1, 1.5, 2, 3, 3]], angle: 35,
    },
    {
      id: "s1", k: "story", x: 40, y: 900, links: [], p: {},
      idea: "一个归家的故事", cast: "小林｜黑发", scenes: "S1 雨夜街口", md: "镜头 1：雨夜远景",
    },
  ];

  await caseRun("AI 布景先生成候选，可放弃/应用/撤销，并读取创作上下文", async (page) => {
    await page.locator('#sc [data-action="scene-ai-run"]').click();
    await page.locator("#sc .sceneCandidateBar").waitFor();
    ok((await page.locator("#sc .sceneCandidateSummary").innerText()).includes("新增"), "候选显示改动摘要");
    eq(await page.locator('#sc .sceneObjects [data-action="scene-select"]').count(), 3, "候选预览包含自动地面、人偶和路灯");
    eq(await page.locator('#sc .sceneObjectFields [data-change="scene-field"]').first().isDisabled(), true, "候选未决时手工字段禁用");
    eq(await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc ?? null), null, "候选未应用时不写事实源");
    ok(globalThis.__sceneAiSeen[0].text.includes("雨夜街道"), "请求包含场景描述");
    ok(globalThis.__sceneAiSeen[0].text.includes("一个归家的故事"), "请求包含 sourceStoryId 指向的创作方向");
    ok(globalThis.__sceneAiSeen[0].text.includes("镜头 1：雨夜远景"), "请求包含分镜上下文");
    ok(Array.isArray(globalThis.__sceneAiSeen[0].refs) && globalThis.__sceneAiSeen[0].refs.length === 0, "无参考图时不伪造 refs");

    await page.locator('#sc [data-action="scene-candidate-discard"]').click();
    await page.waitForFunction(() => !document.querySelector("#sc .sceneCandidateBar"));
    eq(await page.locator('#sc .sceneObjects [data-action="scene-select"]').count(), 2, "放弃后回到原场景");
    eq(await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc ?? null), null, "放弃不写事实源");

    await page.locator('#sc [data-action="scene-ai-run"]').click();
    await page.locator("#sc .sceneCandidateBar").waitFor();
    await page.locator('#sc [data-action="scene-candidate-apply"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc?.version === 3);
    eq(await page.locator("#sc .sceneCandidateBar").count(), 0, "应用后候选消失");
    const applied = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("sc");
      return { ids: n.sceneDoc.objects.map((o) => o.id), boxes: n.boxes.length };
    });
    ok(applied.ids.includes("hero") && applied.ids.includes("lamp"), "应用写入候选场景");
    eq(applied.boxes, 3, "旧 boxes 镜像同步");
    await page.locator('nav [data-action="undo"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc === undefined);
    eq(await page.locator("#sc .sceneCandidateBar").count(), 0, "撤销不会留下候选");
  }, {
    nodes: sceneAiNodes(),
    setup: async (page, base) => {
      globalThis.__sceneAiSeen = [];
      await page.route(base + "/tools/config", (route) => route.fulfill({ json: { base, model: "local-test", hasKey: false } }));
      await page.route(base + "/prod/ai", (route) => {
        globalThis.__sceneAiSeen.push(JSON.parse(route.request().postData() || "{}"));
        return route.fulfill({ json: { text: JSON.stringify(SCENE_AI_PLAN) } });
      });
    },
  });

  await caseRun("AI 修改只改指定对象并保留手工编辑；重新搭一版也要先应用", async (page) => {
    await page.locator('#sc .sceneObjects [data-action="scene-select"]').nth(1).click();
    const name = page.locator('#sc [data-change="scene-field"][data-field="name"]');
    await name.fill("手工左楼");
    await name.blur();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.objects[1].name === "手工左楼");
    await page.locator('#sc [data-input="scene-ai-instruction"]').fill("把右边体块改名为右楼");
    await page.locator('#sc [data-action="scene-ai-revise"]').click();
    await page.locator("#sc .sceneCandidateBar").waitFor();
    ok(globalThis.__sceneAiSeen[0].text.includes("当前场景"), "修改请求带当前场景");
    ok(globalThis.__sceneAiSeen[0].text.includes("把右边体块改名为右楼"), "修改请求带用户指令");
    await page.locator('#sc [data-action="scene-candidate-apply"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.objects[2].name === "右楼");
    const afterEdit = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.objects.map((o) => o.name));
    eq(afterEdit[1], "手工左楼", "未列出的手工编辑保留");
    eq(afterEdit[2], "右楼", "列出的对象按补丁修改");

    await page.locator('#sc [data-action="scene-ai-reset"]').click();
    await page.locator("#sc .sceneCandidateBar").waitFor();
    const beforeResetApply = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.objects.map((o) => o.id));
    ok(beforeResetApply.includes("env_3"), "重新搭一版在应用前不改事实源");
    await page.locator('#sc [data-action="scene-candidate-apply"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.objects.some((o) => o.id === "hero"));
    ok((await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.objects.map((o) => o.id))).includes("ground_plane"), "重新搭一版应用后替换整场");
  }, {
    nodes: [{
      id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道",
      sceneDoc: defaultSceneDoc(),
    }],
    setup: async (page, base) => {
      let calls = 0;
      globalThis.__sceneAiSeen = [];
      await page.route(base + "/tools/config", (route) => route.fulfill({ json: { base, model: "local-test", hasKey: false } }));
      await page.route(base + "/prod/ai", (route) => {
        calls += 1;
        globalThis.__sceneAiSeen.push(JSON.parse(route.request().postData() || "{}"));
        const text = calls === 1
          ? JSON.stringify({ version: 1, summary: "把右楼改名", ops: [{ op: "update", id: "env_3", changes: { name: "右楼" } }] })
          : JSON.stringify(SCENE_AI_PLAN);
        return route.fulfill({ json: { text } });
      });
    },
  });

  await caseRun("场景参考图可从画布添加或上传，并作为 refs 交给 AI", async (page) => {
    await page.locator('#sc select[data-change="scene-ref-add"]').selectOption("character:f1");
    await page.locator('#sc .sceneRefRow').waitFor();
    eq(await page.locator('#sc .sceneRefRow').count(), 1, "从画布添加一张人物参考图");
    let ref = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.references[0]);
    eq(ref.kind, "character", "参考用途写入文档");
    eq(ref.fileNodeId, "f1", "文档记录文件节点 ID");
    eq(ref.label, "角色 1", "人物图默认命名");
    eq(ref.sendToVideo, true, "人物图默认送视频");
    eq(await page.evaluate(() => window.telaCanvas.getNode("f1").sceneRefOwner), "sc", "文件节点归属场景");
    const labelInput = page.locator(`#sc .sceneRefRow[data-ref-id="${ref.id}"] [data-change="scene-ref-label"]`);
    await labelInput.fill("小林");
    await labelInput.blur();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.references[0].label === "小林");
    await page.locator('#sc [data-change="scene-ref-upload"][data-kind="scene"]').setInputFiles({
      name: "scene.png",
      mimeType: "image/png",
      buffer: Buffer.from("89504e470d0a1a0a", "hex"),
    });
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.references.length === 2);
    const refs = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.references.map((r) => ({ kind: r.kind, label: r.label, send: r.sendToVideo })));
    ok(refs.some((r) => r.kind === "scene" && r.label === "场景图" && r.send === false), "上传的场景图默认只作 AI 参考");
    ok(refs.some((r) => r.kind === "character" && r.label === "小林" && r.send === true), "人物参考保留送视频标记");
    await page.locator('#sc [data-action="scene-ai-run"]').click();
    await page.locator("#sc .sceneCandidateBar").waitFor();
    eq(globalThis.__sceneRefAiSeen[0].refs.length, 2, "AI 请求携带两张参考图");
    ok(globalThis.__sceneRefAiSeen[0].refs.some((r) => r.note.includes("character：小林")), "人物图用途传给模型");
    ok(globalThis.__sceneRefAiSeen[0].refs.some((r) => r.note.includes("scene：场景图")), "场景图用途传给模型");
    await page.locator('#sc [data-action="scene-candidate-discard"]').click();
    await page.waitForFunction(() => !document.querySelector("#sc .sceneCandidateBar"));
    await page.locator(`#sc .sceneRefRow[data-ref-id="${ref.id}"] [data-action="scene-ref-remove"]`).click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.references.length === 1);
    eq(await page.evaluate(() => window.telaCanvas.getNode("f1").sceneRefOwner), undefined, "移除后文件节点不再归场景");
  }, {
    nodes: [
      { id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道" },
      { id: "f1", k: "file", x: 1200, y: 96, links: [], p: {}, path: "D:/pics/hero.png", url: TINY, note: "角色图" },
    ],
    setup: async (page, base) => {
      globalThis.__sceneRefAiSeen = [];
      await page.route(base + "/tools/config", (route) => route.fulfill({ json: { base, model: "local-test", hasKey: false } }));
      await page.route(base + "/t/api/upload", (route) => route.fulfill({
        json: { path: "D:/studio/uploads/canvas_ref_scene.png", url: "/t/api/file?path=scene" },
      }));
      await page.route(base + "/prod/ai", (route) => {
        globalThis.__sceneRefAiSeen.push(JSON.parse(route.request().postData() || "{}"));
        return route.fulfill({ json: { text: JSON.stringify(SCENE_AI_PLAN) } });
      });
    },
  });

  await caseRun("场景图可设背景板、人物图可设立牌，渲染导出携带 assets", async (page) => {
    await page.locator('#sc select[data-change="scene-ref-add"]').selectOption("scene:f1");
    await page.locator('#sc .sceneRefRow').waitFor();
    await page.locator('#sc select[data-change="scene-ref-add"]').selectOption("character:f2");
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.references.length === 2);
    const refs = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.references);
    const sceneRef = refs.find((r) => r.kind === "scene");
    const charRef = refs.find((r) => r.kind === "character");
    const backplate = page.locator(`#sc .sceneRefRow[data-ref-id="${sceneRef.id}"] [data-change="scene-ref-backplate"]`);
    await backplate.check();
    await page.waitForFunction(() => Boolean(window.telaCanvas.getNode("sc").sceneDoc.backplate));
    eq(await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.backplate.refId), sceneRef.id, "背景板引用场景图");
    await page.waitForFunction(() => {
      const c = document.querySelector("#sc canvas");
      const p = c.getContext("2d").getImageData(2, 2, 1, 1).data;
      return p[0] < 150 && p[1] < 150 && p[2] < 150;
    });
    ok(true, "预览画布绘制了背景图");
    const billboard = page.locator(`#sc .sceneRefRow[data-ref-id="${charRef.id}"] [data-change="scene-ref-billboard"]`);
    await billboard.check();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.objects.some((o) => o.shape === "billboard"));
    const bill = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.objects.find((o) => o.shape === "billboard"));
    eq(bill.role, "mannequin", "立牌计入人物");
    eq(bill.imageRef, charRef.id, "立牌引用人物图");
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪"));
    const renderReq = (await (await fetch(base + "/__state")).json()).sceneRenders.at(-1);
    eq(renderReq.scene.backplate.refId, sceneRef.id, "渲染请求携带背景板");
    ok(renderReq.assets[sceneRef.id].path.endsWith("bg.png"), "渲染 assets 含场景图路径");
    ok(renderReq.assets[charRef.id].path.endsWith("hero.png"), "渲染 assets 含人物图路径");
    await page.locator('#sc [data-action="scene-export"]').click();
    await page.waitForFunction(() => (window.telaCanvas.getNode("sc").note || "").includes(".blend"));
    const exportReq = (await (await fetch(base + "/__state")).json()).sceneExports.at(-1);
    ok(exportReq.assets[sceneRef.id] && exportReq.assets[charRef.id], "导出请求携带 assets");
    await page.locator('#sc [data-action="scene-attach"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("v1").p.video_submode === "scene_ref");
    const linked = await page.evaluate(() => window.telaCanvas.getNode("v1").links);
    ok(linked.includes("f2"), "接入时连上送视频的人物图");
    ok(!linked.includes("f1"), "未勾选送视频的场景图不接入目标视频");
  }, {
    nodes: [
      {
        id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道", targetId: "v1",
        boxes: [[0, 0, -0.1, 10, 8, 0.2]], angle: 35,
      },
      { id: "v1", k: "video", x: 620, y: 96, links: [], p: { aspect: "16:9", seconds: 5, mp: "0.5", video_submode: "standard" }, note: "镜头一", width: 340 },
      { id: "f1", k: "file", x: 1100, y: 96, links: [], p: {}, path: "D:/pics/bg.png", url: TINY, note: "背景图" },
      { id: "f2", k: "file", x: 1100, y: 390, links: [], p: {}, path: "D:/pics/hero.png", url: TINY2, note: "主角图" },
    ],
  });

  await caseRun("人物可设置整体走位两端字段，渲染请求携带 motion", async (page) => {
    await page.locator('#sc [data-action="scene-add-mannequin"]').click();
    await page.waitForFunction(() => window.telaCanvas.getNode("sc").sceneDoc.objects.some((o) => o.role === "mannequin"));
    const heroId = await page.evaluate(() => window.telaCanvas.getNode("sc").sceneDoc.objects.find((o) => o.role === "mannequin").id);
    await page.locator('#sc [data-action="scene-motion-enable"]').click();
    await page.waitForFunction((id) => Boolean(window.telaCanvas.getNode("sc").sceneDoc.objects.find((o) => o.id === id)?.motion), heroId);
    const endX = page.locator('#sc [data-change="scene-motion"][data-part="end"][data-field="center.0"]');
    await endX.fill("2");
    await endX.blur();
    await page.waitForFunction((id) => window.telaCanvas.getNode("sc").sceneDoc.objects.find((o) => o.id === id)?.motion.end.center[0] === 2, heroId);
    await page.locator('#sc [data-change="scene-motion"][data-part="end"][data-field="yaw"]').fill("45");
    await page.locator('#sc [data-change="scene-motion"][data-part="end"][data-field="yaw"]').blur();
    await page.waitForFunction((id) => window.telaCanvas.getNode("sc").sceneDoc.objects.find((o) => o.id === id)?.motion.end.yaw === 45, heroId);
    await page.locator('#sc [data-action="scene-render"]').click();
    await page.waitForFunction(() => document.querySelector("#sc .sceneRenderState")?.textContent.includes("参考包已就绪"));
    const req = (await (await fetch(base + "/__state")).json()).sceneRenders.at(-1);
    const hero = req.scene.objects.find((o) => o.id === heroId);
    eq(hero.motion.end.center[0], 2, "渲染携带走位终点 X");
    eq(hero.motion.end.yaw, 45, "渲染携带走位终点朝向");
    await page.locator('#sc [data-action="scene-motion-clear"]').click();
    await page.waitForFunction((id) => !window.telaCanvas.getNode("sc").sceneDoc.objects.find((o) => o.id === id).motion, heroId);
  }, {
    nodes: [
      { id: "sc", k: "scene", x: 40, y: 96, links: [], p: {}, idea: "雨夜街道", targetId: "v1", sceneDoc: defaultSceneDoc() },
      { id: "v1", k: "video", x: 620, y: 96, links: [], p: { aspect: "16:9", seconds: 5, mp: "0.5", video_submode: "standard" }, note: "镜头一", width: 340 },
    ],
  });

  await browser.close();
  return counts;
}
