// Canvas UI regression for the Apple Blue pass: tokens, node structure, accent
// discipline, dock sides, zoom/port alignment and button-vs-drag behaviour.
// Run: CHROME_PATH=/path/to/chrome node tests/e2e/run.mjs

const TINY =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%23555'/%3E%3C/svg%3E";

const PROMPT =
  "雨夜的深夜咖啡馆，窗外霓虹被雨水拉成长条。她坐在靠窗的位置，手指沿着杯口缓慢划过，抬头看向门口。手持镜头，浅景深，暖色钨丝灯与少量薄荷绿霓虹并存。镜头缓慢推近，停在眼睛的反射上。";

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

  async function open({ theme = "dark", width = 1920, height = 1080, nodes = baseNodes(), zoom = 0.86 } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: "zh-CN" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(
      ({ nodes, theme }) => {
        if (nodes && !localStorage.telaBoards) localStorage.setItem(
          "telaBoards",
          JSON.stringify({ index: 0, boards: [{ title: "咖啡馆 · 镜头 01", x: 30, y: 40, z: 0.86, nodes }] }),
        );
        localStorage.setItem("themeChoice", theme);
        localStorage.setItem("canvasPalette", "graphite");
        localStorage.setItem("telaDock", "bottom");
      },
      { nodes, theme },
    );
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
    const byName = Object.fromEntries(titles);
    ok(byName["提示词"]?.includes("PROMPT"), "提示词类型行");
    ok(byName["参考素材"]?.includes("REFERENCE"), "参考素材类型行");
    ok(byName["Tela 视频"]?.includes("GENERATE"), "Tela 视频类型行");
    ok(byName["SeedVR2 · 视频超分"]?.includes("UPSCALE"), "SeedVR2 类型行");
    ok(byName["Mie · 预览抽卡"]?.includes("GENERATE"), "Mie 预览类型行");
    ok(byName["Mie · 高清重建"]?.includes("UPSCALE"), "Mie 高清类型行");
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
      const labels = [...nav.querySelectorAll(":scope > button")].map((b) => b.getBoundingClientRect().width);
      return {
        side: nav.dataset.side,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        minW: Math.min(...labels),
        count: nav.querySelectorAll(":scope > button").length,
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

  await caseRun("图片目标只有图片模板并禁用六段结构入口", async (page) => {
    const buttons = await page.locator("#cards article.promptNode .writeButtons button").allInnerTexts();
    eq(JSON.stringify(buttons.map((text) => text.trim())), JSON.stringify(["模板", "AI 扩写", "六段结构"]), "提示词节点恢复六段结构入口");
    eq(await page.locator('[data-action="six-part"][data-node="p1"]').isDisabled(), true, "图片目标禁用六段结构");
    eq(await page.locator('[data-action="six-part"][data-node="p1"]').getAttribute("title"), "六段结构仅用于视频多参考目标", "图片目标显示禁用原因");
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
    const sixPart = page.locator('[data-action="six-part"][data-node="p1"]');
    eq(await sixPart.isEnabled(), true, "视频多参考目标启用六段结构");
    await sixPart.click();
    await page.locator("#writer[open]").waitFor();
    const draft = await page.locator("#draft").inputValue();
    ok(draft.startsWith("subject_definitions:") && draft.includes("<Subject 1>"), "生成六段草稿");
    await page.locator("#applyDraft").click();
    await page.waitForFunction(() => !document.querySelector("#writer")?.open);
    const text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.startsWith("subject_definitions:") && text.includes("<Subject 1>"), "六段草稿已写回节点");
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
    await page.locator('[data-action="write-prompt"][data-node="p1"]').click();
    await page.locator("#writer[open]").waitFor();
    await page.locator("#aiGo").click();
    await page.waitForFunction(() => document.querySelector("#writeState")?.textContent.includes("已生成"));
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

  await browser.close();
  return counts;
}
