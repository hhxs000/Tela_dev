import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const sizes = [
  [1536, 864], [1280, 720], [1024, 660], [768, 580],
  [601, 540], [420, 740], [381, 600], [360, 640], [320, 550],
];

// A toolbar's own rect can fit while the last buttons spill out, or the zoom
// controls below it can be visible through the glass but impossible to click.
function blockedControls(menu) {
  const issues = [];
  const nav = document.querySelector("nav");
  const footer = document.querySelector("footer");
  const positions = document.querySelector("#positions");
  const inspect = (box, selector) => {
    const frame = box.getBoundingClientRect();
    // 多选才出现的按钮（如删除所选）默认隐藏，不参与可见性检查。
    const buttons = [...box.querySelectorAll(selector)].filter((button) => !button.hidden);
    for (const button of buttons) {
      const name = button.title || button.ariaLabel || button.dataset.action || button.textContent;
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.top < -0.5 || rect.left < -0.5 ||
          rect.bottom > innerHeight + 0.5 || rect.right > innerWidth + 0.5) {
        issues.push(name + " 未完整显示");
      }
      if (rect.top < frame.top - 0.5 || rect.bottom > frame.bottom + 0.5 ||
          rect.left < frame.left - 0.5 || rect.right > frame.right + 0.5) {
        issues.push(name + " 超出 " + box.tagName);
      }
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (!button.contains(hit)) {
        issues.push(name + " 被 " + (hit?.closest("aside, nav, footer")?.tagName || hit?.tagName || "视口边界") + " 遮挡");
      }
    }
    return buttons.length;
  };
  if (menu) {
    if (inspect(positions, "button[data-side]") !== 4) issues.push("换边菜单缺少方向");
  } else {
    if (inspect(nav, ":scope > button") !== 8) issues.push("工具栏按钮缺失");
    if (inspect(footer, "button") !== 4) issues.push("缩放按钮缺失");
    const a = nav.getBoundingClientRect();
    const b = footer.getBoundingClientRect();
    const bar = document.querySelector("header").getBoundingClientRect();
    if (!(bar.top > 0 && bar.left > 0 && bar.right < innerWidth)) issues.push("顶部栏没有浮动留白");
    if (nav.dataset.side === "bottom" && innerWidth >= 900 &&
        Math.abs(a.left + a.width / 2 - innerWidth / 2) > 1) issues.push("底部工具栏未居中");
    for (const item of document.querySelectorAll("aside:not([hidden]), header")) {
      const panel = item.getBoundingClientRect();
      for (const box of [a, b]) {
        if (Math.min(panel.right, box.right) - Math.max(panel.left, box.left) > 0.5 &&
            Math.min(panel.bottom, box.bottom) - Math.max(panel.top, box.top) > 0.5) {
          issues.push((item.id || item.className || item.tagName) + " 与浮动控件重叠");
        }
      }
    }
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) issues.push("工具栏与缩放条相交");
  }
  return issues;
}

export async function runDockSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (value, expected, message) => {
    counts.assertions++;
    assert.deepEqual(value, expected, message);
  };
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", deviceScaleFactor: 1.25, colorScheme: "dark" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route((url) => url.origin !== base, (route) => route.abort());
    await page.route(base + "/lib/roots", (route) => route.fulfill({ json: [] }));
    await page.goto(base);
    await page.waitForFunction(() => window.telaCanvas);
    await page.evaluate(() => {
      const app = window.telaCanvas;
      Object.assign(app.getBoard(), { x: 100, y: 120, z: 0.8 });
      app.setNodes([{ ...app.createNode("video", 0, 0), id: "video" }]);
      app.draw();
    });
    const dock = page.locator("#dock");
    const shot = (name) => page.screenshot({
      path: artifactPath("screenshots/dock-" + name + ".png"), scale: "css", animations: "disabled",
    });
    for (const side of ["bottom", "top", "left", "right"]) {
      const before = counts.assertions;
      await page.setViewportSize({ width: 1280, height: 720 });
      await dock.click();
      await page.locator('#positions [data-side="' + side + '"]').click();
      eq(await page.locator("nav").getAttribute("data-side"), side, "工具栏换边");
      for (const [width, height] of sizes) {
        const label = side + "-" + width;
        await page.setViewportSize({ width, height });
        if (width === 320 || width === 1280) await shot(label);
        eq(await page.evaluate(blockedControls, false), [], label + " 工具与缩放均可用");
        const open = page.locator('nav [data-action="menu"]');
        await open.click();
        const picker = page.locator("#nodePicker");
        await picker.waitFor();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        eq(await picker.evaluate(el => {
          const box = el.getBoundingClientRect();
          const b = document.querySelector('nav [data-action="menu"]').getBoundingClientRect();
          return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth && !el.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2)) &&
            Math.max(b.left - box.right, box.left - b.right,
              b.top - box.bottom, box.top - b.bottom) <= 32;
        }), true, label + " 添加菜单紧邻入口且不溢出");
        // 视频/图片/Mie 收进工作流分组；其余节点类型加分组共 12 个入口。
        eq(await picker.locator("button").count(), 12, label + " 全部节点可用");
        if (width === 320 || width === 1280) await shot(label + "-picker");
        await page.keyboard.press("ArrowDown");
        eq(await page.evaluate(() => document.activeElement.dataset.arg), "video", label + " 按列导航");
        await page.keyboard.press("Escape");
        await picker.waitFor({ state: "hidden" });
        eq(await open.evaluate(el => el === document.activeElement), true, label + " 关闭后焦点回到添加按钮");
        await dock.click();
        eq(await page.evaluate(blockedControls, true), [], label + " 换边菜单可用");
        await page.keyboard.press("Escape");
        eq(await page.evaluate(() => [document.activeElement.id, document.querySelector("#positions").hidden]),
          ["dock", true], label + " 关闭换边菜单后焦点归位");

        if (width === 1280 || width === 360) {
          const history = page.locator('nav [data-action="history-panel"]');
          await history.click();
          await page.locator("aside.historyView .histBar").waitFor();
          await shot(label + "-history");
          eq(await history.evaluate(el => {
            const box = document.querySelector("aside.historyView").getBoundingClientRect();
            const b = el.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && Math.max(b.left - box.right,
              box.left - b.right, b.top - box.bottom, box.top - b.bottom) <= 96;
          }), true, label + " 生成结果靠近工具栏");
          await page.keyboard.press("Escape");
          eq(await history.evaluate(el => el === document.activeElement), true, label + " 返回生成结果入口");
        }
        if (width >= 1024) {
          await page.locator("#video [data-action=details]").click();
          await page.locator("aside.editor").waitFor();
          if (width === 1024) await shot(label + "-editor");
          eq(await page.evaluate(blockedControls, false), [], label + " 参数侧栏未遮挡工具");
          await page.locator("aside.editor [data-action=close-panel]").click();
          await page.locator("aside.editor").waitFor({ state: "hidden" });
        }
        await page.locator("header [data-action=open-lib]").click();
        await page.locator("#vault").waitFor();
        if (width === 1024 || width === 420) await shot(label + "-library");
        eq(await page.evaluate(blockedControls, false), [], label + " 素材库未遮挡工具");
        if (width === 320 || width === 768) {
          eq(await page.evaluate(() => {
            const notice = document.querySelector("#backendHint");
            const text = notice.querySelector("#backendHintText");
            const original = [notice.hidden, text.textContent];
            notice.hidden = false;
            text.textContent = "Tela Studio 未连接 · 仍可编辑画布";
            const box = notice.getBoundingClientRect();
            const clear = box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
              box.bottom <= document.querySelector("#vault").getBoundingClientRect().top &&
              [...notice.querySelectorAll("button")].every(button => {
                const b = button.getBoundingClientRect();
                return button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
              });
            [notice.hidden, text.textContent] = original;
            return clear;
          }), true, label + " 离线提示与素材库不相交，提示操作均可达");
        }
        await page.locator("#vault [data-action=close-vault]").click();
        eq(await page.locator("nav").getAttribute("data-side"), side, label + " 关闭素材库保留换边偏好");
      }
      eq(errors, [], "无页面异常");
      counts.cases++;
      console.log("PASS 工具栏 " + side + " 与侧栏、素材库及换边菜单 · " + (counts.assertions - before) + " assertions");
    }
    await page.setViewportSize({ width: 1536, height: 864 });
    await page.evaluate(() => {
      const app = window.telaCanvas;
      app.setNodes([{ ...app.createNode("text", 5000, 0), id: "far" }]);
      Object.assign(app.getBoard(), { x: 0, y: 0, z: 0.9 });
      app.draw();
    });
    await page.locator('nav [data-action="menu"]').click();
    await page.locator('#nodePicker [data-arg="text"]').click();
    const added = page.locator('#cards article.text:not(#far)');
    await added.waitFor();
    eq(await page.evaluate(() => window.telaCanvas.getBoard().z), 0.9, "远处有卡片也保持工作比例");
    eq(await added.evaluate(el => {
      const box = el.getBoundingClientRect();
      const dock = document.querySelector("nav").getBoundingClientRect();
      return box.right <= dock.left && dock.left - box.right <= 32 && box.top >= 72;
    }), true, "新提示词在工具栏旁");
    await page.locator('nav [data-action="menu"]').click();
    await page.locator('#nodePicker [data-action="picker-group"][data-arg="video"]').click();
    await page.locator('#nodePicker button[data-workflow="video/standard"]').click();
    await page.locator("#cards article.video").waitFor();
    eq(await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      const [a, b] = board.nodes.slice(-2);
      const from = document.getElementById(a.id).getBoundingClientRect();
      const to = document.getElementById(b.id).getBoundingClientRect();
      return [b.links.includes(a.id), from.right < to.left,
        to.right <= document.querySelector("nav").getBoundingClientRect().left, board.z];
    }), [true, true, true, 0.9], "自动接线只平移，不重叠也不缩小整图");
    await shot("insert-connected");
    await page.locator('nav [data-action="history-panel"]').click();
    await dock.click();
    await page.keyboard.press("Escape");
    eq(await page.locator("aside.historyView").isVisible(), true, "Esc 只关闭换边菜单");
    await page.keyboard.press("Delete");
    eq(await page.locator("#cards article.video").count(), 1, "工具栏焦点不删除节点");
    await page.locator("#cards article.video .title").click({ button: "right", position: { x: 64, y: 16 } });
    await page.locator("#choices").waitFor();
    await page.keyboard.press("Escape");
    eq(await page.locator("#choices").isVisible(), false, "Esc 优先关闭节点右键菜单");
    eq(await page.locator("aside.historyView").isVisible(), true, "右键菜单关闭时保留历史");
    const refresh = page.locator('aside.historyView [data-action="reload-history"]');
    await refresh.focus();
    await page.keyboard.press("Delete");
    eq(await page.locator("#cards article.video").count(), 1, "历史按钮上的 Delete 不删除背后节点");
    await page.keyboard.press("Control+z");
    eq(await page.locator("#cards article.video").count(), 1, "历史操作不会删除或撤销背后的画布节点");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    eq(await page.locator("#cards article.video").count(), 0, "一次撤销只移除本次添加的节点");
    eq(await added.count(), 1, "保留上游");
    eq(errors, [], "添加过程无页面异常");
    counts.cases++;
    return counts;
  } finally {
    await browser.close();
  }
}
