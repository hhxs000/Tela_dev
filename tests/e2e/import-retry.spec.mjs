import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const asset = {
  contentType: "image/svg+xml",
  body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 135"><rect width="240" height="135" fill="#4b6d81"/><circle cx="170" cy="48" r="19" fill="#ffe2b8"/><path d="M0 112L76 43L146 100L205 72L240 102V135H0" fill="#263947"/></svg>',
};
const file = name => ({ name, mimeType: "image/png", buffer: Buffer.from("mock") });

export async function runImportRetrySuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  const pass = name => { counts.cases++; console.log("PASS " + name); };
  const errors = [];
  try {
    const page = await browser.newPage({ colorScheme: "dark", viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(7000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route(url => url.origin !== base, route => route.abort());
    await page.route("http://127.0.0.1:17860/media/**", route => route.fulfill(asset));
    await page.route(base + "/t/api/status", route => route.fulfill({ status: 502, json: { detail: "offline" } }));
    let missing = true;
    await page.route(base + "/old.png", route => route.fulfill(missing ? { status: 404, body: "" } : asset));
    await page.route(base + "/deleted.png", route => route.fulfill({ status: 404, body: "" }));
    await page.addInitScript(() => {
      const board = {
        title: "湖畔清晨", x: 0, y: 60, z: 1, nodes: [
          { id: "ref1", k: "file", links: [], x: 115, y: 75, path: "角色正面.png", url: "/old.png", note: "清晨" },
          { id: "film1", k: "video", links: ["ref1"], p: {}, x: 560, y: 75 },
        ],
      };
      const second = structuredClone(board);
      second.title = "第二张";
      second.nodes[0].url = "/deleted.png";
      second.nodes[0].result = { session_id: "old", attempt_id: "a1" };
      localStorage.telaBoards = JSON.stringify({ index: 0, boards: [board, second] });
    });
    const posts = [];
    let online = false;
    await page.route(base + "/t/api/upload", route => {
      const name = route.request().postData().match(/filename="([^"]+)"/)[1];
      posts.push(name);
      return online || name === "ok.png"
        ? route.fulfill({ json: { path: name, url: "/media/" + name } })
        : route.fulfill({ status: 502, json: { detail: "secret debug output" } });
    });
    const shot = name => page.screenshot({ animations: "disabled", path: artifactPath("screenshots/import-" + name + ".png") });
    const choose = async (button, names) => {
      const chooser = page.waitForEvent("filechooser");
      await button.click();
      await (await chooser).setFiles(names.map(file));
    };
    const switchBoard = async index => {
      await page.locator("#boards").click();
      await page.locator('[data-action="change-board"][data-arg="' + index + '"]').click();
    };
    const state = () => page.evaluate(() => {
      const { nodes } = window.telaCanvas.getBoard();
      const ref = nodes.find(n => n.id === "ref1");
      return [ref.path, ref.note, nodes.find(n => n.id === "film1").links.map(id => nodes.find(n => n.id === id).path)];
    });
    const original = ["角色正面.png", "清晨", ["角色正面.png"]];
    const relink = page.locator("#ref1 .fileFoot button");
    const retry = page.getByRole("button", { name: "重试导入" });
    await page.goto(base);
    await page.locator("#ref1 .fileUnavailable").waitFor();
    await page.locator("#film1 .missingThumb").waitFor();
    eq(await page.locator("#film1 .pictures [data-action=jump]:visible").count(), 1, "无法预览时只保留一个定位按钮");
    eq(await relink.textContent(), "重新关联", "无法预览时可改选文件");
    await shot("missing");
    missing = false;
    await page.getByRole("button", { name: "刷新预览" }).click();
    await page.waitForFunction(() => ["#ref1 img.media", "#film1 .pictures img"].every(s => document.querySelector(s)?.naturalWidth > 0));
    eq(await state(), original, "刷新成功不改原节点");
    eq(await page.locator("#film1 .missingThumb").count(), 0, "下游缩略图同步刷新");
    eq(posts, [], "刷新预览不上传");
    pass("预览不可用后原地刷新，保留备注和连线");

    missing = true;
    await switchBoard(1);
    await page.locator("#ref1 .fileUnavailable").waitFor();
    await choose(relink, ["new.png", "ok.png"]);
    await retry.waitFor();
    eq(await state(), ["角色正面.png", "清晨", ["角色正面.png", "ok.png"]], "首项失败时不会用后续文件替换");
    eq((await page.locator("#importIssues").innerText()).includes("secret"), false, "隐藏内部错误");
    eq(await page.evaluate(() => localStorage.telaBoards.includes("new.png")), false, "失败项不进存档");
    await shot("offline");
    await switchBoard(0);
    eq(await retry.count(), 0, "只在原画布显示重试");
    eq(await state(), original, "切换画布不替换同名节点");
    await switchBoard(1);
    online = true;
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    eq(posts, ["new.png", "ok.png", "new.png"], "只上传失败项");
    eq(await state(), ["new.png", "清晨", ["new.png", "ok.png"]], "重试替换原文件，保留连接、顺序和备注");
    await shot("relinked");
    await page.keyboard.press("Control+z");
    eq(await state(), ["角色正面.png", "清晨", ["角色正面.png", "ok.png"]], "单独撤销重试");
    await page.keyboard.press("Control+z");
    eq(await state(), original, "撤销第一批");
    pass("导入部分成功，按画布重试与撤销");

    online = false;
    await page.setViewportSize({ width: 360, height: 720 });
    await page.emulateMedia({ colorScheme: "light" });
    await choose(page.locator('nav [data-action="add"][data-arg="file"]'), ["very-long-file-name-unavailable.png"]);
    await retry.waitFor();
    await shot("narrow");
    eq(await page.locator("#importIssues").evaluate(box =>
      box.scrollWidth <= box.clientWidth && box.getBoundingClientRect().top >= document.querySelector("#backendHint").getBoundingClientRect().bottom),
    true, "窄窗失败提示不溢出且不覆盖离线提示");
    await page.getByRole("button", { name: "放弃重试" }).click();
    eq(await retry.count(), 0, "放弃后不再显示重试");
    eq(await state(), original, "放弃失败的导入不改当前画布");
    pass("窄窗导入错误、放弃重试");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route(base + "/lib/roots", route => route.fulfill({ json: ["mock"] }));
    await page.route(base + "/vault/tree?*", route => route.fulfill({ json: [] }));
    await page.route(base + "/lib/search?*", route => route.fulfill({ json: {} }));
    await page.route(base + "/recovered.png*", route => route.fulfill(asset));
    await page.route(base + "/vault/browse?*", route => route.fulfill({ json: {
      total: 1, items: [{ rel: "recovered.png", name: "recovered.png", path: "mock/recovered.png", kind: "image", url: "/recovered.png" }],
    } }));
    await page.mouse.move(90, 610);
    await page.mouse.down();
    await page.mouse.move(540, 610, { steps: 5 });
    await page.mouse.up();
    await page.locator('[data-action="open-lib"]').click();
    await page.locator("#assets .asset").dragTo(page.locator("#ref1 .fileUnavailable strong"));
    await page.waitForFunction(() => window.telaCanvas.getNode("ref1").path === "mock/recovered.png");
    eq(await state(), ["mock/recovered.png", "清晨", ["mock/recovered.png"]], "拖入素材库文件重连当前节点");
    eq(await page.locator("#cards .fileNode").count(), 1, "关联不创建额外节点");
    eq(posts.length, 4, "本地素材库重新关联不要求 Studio");
    eq(await page.evaluate(() => window.telaCanvas.getNode("ref1").result), undefined, "素材库替换后不沿用旧来源");
    await shot("library");
    await page.keyboard.press("Control+z");
    eq(await state(), original, "撤销恢复旧引用");
    eq(errors, [], "页面无异常");
    pass("从素材库拖入离线文件原位恢复");
    await page.locator('[data-action="close-vault"]').click();
    await page.route(base + "/m/api/sessions", r => r.fulfill({ json: [{ id: "s1", title: "旧预览" }] }));
    await page.route(base + "/m/api/sessions/s1", r => r.fulfill({ json: {
      id: "s1", attempts: [{ id: "a1", video_url: "/media/s1/old.mp4", status: "done" }],
    } }));
    await page.route(base + "/prod/catalog", r => r.fulfill({ json: { items: [], trash: [] } }));
    await page.route(base + "/m/api/health", r => r.fulfill({ json: { ok: true } }));
    const refinements = [];
    await page.route(base + "/m/api/sessions/*/refine", r => {
      refinements.push([new URL(r.request().url()).pathname, r.request().postDataJSON().attempt_id]);
      return r.fulfill({ json: { job: { id: "mock-hd", session_id: "s1", refine_id: "r1" } } });
    });
    await page.locator('header [data-action="history-panel"]').click();
    await page.getByRole("button", { name: "接重建" }).click();
    await page.keyboard.press("Escape");
    const reference = () => page.evaluate(() => {
      const canvas = window.telaCanvas;
      const hd = canvas.getBoard().nodes.find(n => n.k === "hd");
      return canvas.getNode(hd.links[0]);
    });
    const before = await reference();
    eq(before.result, { session_id: "s1", attempt_id: "a1" }, "历史预览带有重建会话");
    await choose(page.locator('article[id="' + before.id + '"] .fileFoot button'), ["replacement.png"]);
    await retry.waitFor();
    eq((await reference()).result, before.result, "失败时保持会话");
    online = true;
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    const after = await reference();
    eq([after.id, after.path, after.result], [before.id, "replacement.png", undefined], "替换成功时清除失效的会话");
    await page.locator(".hd .run").click();
    await page.locator("#toast").filter({ hasText: "需要先生成或从历史导入 Mie 预览" }).waitFor();
    eq(refinements, [], "替换后不会重建旧预览");
    await page.keyboard.press("Control+z");
    eq((await reference()).result, before.result, "撤销重新关联恢复原会话");
    const submit = page.waitForResponse("**/m/api/sessions/*/refine");
    await page.locator(".hd .run").click();
    await submit;
    eq(refinements, [["/m/api/sessions/s1/refine", "a1"]], "撤销后可重建原预览");
    eq(errors, [], "历史素材重试无脚本异常");
    pass("Mie 旧预览更换文件后不再误提交旧会话，撤销后恢复");
    await page.locator("#toast").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 360, height: 640 });
    let connected = false;
    let available = false;
    await page.route(base + "/lib/roots", route => route.fulfill({ json: connected ? ["D:/mock"] : [] }));
    await page.route(base + "/vault/tree?*", route => route.fulfill(available
      ? { json: [] } : { status: 503, json: { detail: "mock offline" } }));
    await page.route(base + "/lib/search?*", route => route.fulfill({ json: { items: [], total: 0 } }));
    await page.locator('header [data-action="open-lib"]').click();
    const library = page.locator("#vault");
    const connect = library.getByRole("button", { name: "接入素材" });
    await connect.waitFor();
    eq(await connect.evaluate(button => document.activeElement === button), true, "空库焦点落在接入入口");
    eq(await library.locator('[data-action="lib-refresh"]').count(), 0, "空库不显示无效刷新入口");
    await shot("empty-library");
    connected = true;
    await connect.press("Enter");
    await page.locator("#libAttach[open]").waitFor();
    await page.locator('#libAttach [data-action="lib-pick"]').click();
    await library.getByText("读取失败", { exact: true }).waitFor();
    available = true;
    await library.getByRole("button", { name: "重新读取" }).click();
    const add = library.locator('[data-action="put-asset"]');
    await add.waitFor();
    const query = library.getByRole("searchbox");
    await query.fill("not-found");
    await library.getByText(/没有匹配的素材/).waitFor();
    await query.fill("");
    await add.waitFor();
    await page.waitForFunction(() => document.querySelector("#assets img")?.naturalWidth > 0);
    await shot("library-narrow");
    eq(await library.evaluate(v => v.scrollWidth <= v.clientWidth && v.querySelector("#results").clientHeight >= 120),
      true, "窄屏素材库不横向溢出并留出预览空间");
    const count = await page.locator("#cards .fileNode").count();
    await add.click();
    eq(await library.isVisible(), false, "窄屏添加素材后可看到画布");
    eq(await page.locator("#cards .fileNode").count(), count + 1, "只添加一次");
    eq(await page.locator("#toast").textContent(), "已添加到画布 · recovered.png", "添加成功反馈素材名称");
    eq(errors, [], "素材库交互无脚本错误");
    pass("空库接入、读取失败重试、窄屏搜索与添加");
    await page.close();
    await librarySafety(browser, base, eq, pass);
    return counts;
  } finally {
    await browser.close();
  }
}

async function librarySafety(browser, base, eq, pass) {
  const page = await browser.newPage({ colorScheme: "dark", viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(url => url.origin !== base, route => route.abort());
  await page.addInitScript(() => {
    localStorage.activeRoot = "A";
    localStorage["folder:A"] = "subA";
  });
  const methods = [];
  const old = Promise.withResolvers();
  const pendingB = Promise.withResolvers();
  const loads = [];
  let failB = true;
  await page.route(base + "/lib/roots", async route => {
    methods.push(route.request().method());
    if (methods.length === 1) {
      await old.promise;
      return route.fulfill({ json: ["stale"] });
    }
    if (methods.length === 3 || route.request().method() === "POST") {
      return route.fulfill({ status: 503, json: { detail: "mock internal" } });
    }
    return route.fulfill({ json: ["A", "B"] });
  });
  await page.route(base + "/vault/tree?*", async route => {
    if (new URL(route.request().url()).searchParams.get("root") === "A") return route.fulfill({ json: ["subA"] });
    if (failB) {
      await pendingB.promise;
      return route.fulfill({ status: 503, json: { detail: "offline" } });
    }
    return route.fulfill({ json: [] });
  });
  await page.route(base + "/lib/search?*", route => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has("refresh")) loads.push([params.get("root"), params.get("folder")]);
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  await page.route(base + "/image.png*", route => route.fulfill(asset));
  await page.route(base + "/vault/browse?*", route => {
    const params = new URL(route.request().url()).searchParams;
    loads.push([params.get("root"), params.get("folder")]);
    return route.fulfill({ json: {
      total: 1, items: [{ rel: "image.png", name: "image.png", path: "mock/image.png", kind: "image", url: "/image.png" }],
    } });
  });
  await page.goto(base);
  const open = page.locator('header [data-action="open-lib"]');
  const vault = page.locator("#vault");
  const query = vault.getByRole("searchbox");
  const add = vault.locator('[data-action="put-asset"]');
  const focused = control => control.evaluate(el => el === document.activeElement);
  const shot = name => page.screenshot({ animations: "disabled", path: artifactPath("screenshots/library-" + name + ".png") });
  const first = page.waitForRequest(base + "/lib/roots");
  await open.click();
  const request = await first;
  await open.click();
  await add.waitFor();
  eq(await focused(query), true, "接入后默认聚焦搜索");
  await page.keyboard.press("Escape");
  eq(await focused(open), true, "关闭后归焦顶栏");
  old.resolve();
  await (await request.response()).finished();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  eq(await vault.isVisible(), false, "旧目录响应不能重新打开素材库");
  eq(await page.evaluate(() => localStorage.activeRoot), "A", "旧目录响应不能覆盖当前目录");
  pass("两次读取目录，关闭后忽略迟到响应");

  await open.click();
  const retry = vault.getByRole("button", { name: "重新读取" });
  await retry.waitFor();
  eq(await focused(retry), true, "首次读取失败后可以直接回车重试");
  await shot("roots-error");
  await retry.press("Enter");
  await add.waitFor();
  eq(methods.slice(-2), ["GET", "GET"], "获取目录失败后只重试读取");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator('nav [data-action="history-panel"]').click();
  await page.locator("aside.historyView").waitFor();
  eq(await vault.isVisible(), false, "生成历史不会与素材库叠放");
  await open.click();
  await add.waitFor();
  eq(await page.locator("aside.historyView").isVisible(), false, "返回素材库时收起历史");
  const scale = await page.evaluate(() => window.telaCanvas.getBoard().z);
  await add.click();
  eq(await page.evaluate(() => {
    const board = window.telaCanvas.getBoard();
    const card = document.getElementById(board.nodes.at(-1).id);
    const box = card.getBoundingClientRect();
    return [board.z, box.left >= document.querySelector("#vault").getBoundingClientRect().right,
      card.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))];
  }), [scale, true, true], "新增卡片没有藏在面板背后，保留缩放");
  await shot("insert-visible");
  const ids = () => page.evaluate(() => window.telaCanvas.getBoard().nodes.map(n => n.id));
  const saved = await ids();
  eq(await focused(add), true, "添加后焦点仍在素材操作按钮");
  await page.keyboard.press("Delete");
  eq(await ids(), saved, "素材库内 Delete 不删除画布节点");
  await page.keyboard.press("Control+z");
  eq(await ids(), saved, "素材库内撤销不作用于画布");
  await query.fill("needle");
  await vault.getByText(/没有匹配的素材/).waitFor();
  await page.keyboard.press("Escape");
  await add.waitFor();
  eq(await query.inputValue(), "", "第一次 Esc 清空搜索");
  await add.press("Escape");
  eq(await vault.isVisible(), false, "第二次 Esc 收起素材库");
  eq(await focused(open), true, "素材操作按钮退出后归焦顶栏");
  pass("素材库快捷键不影响背后的画布");

  await open.click();
  await add.waitFor();
  await vault.locator('[data-action="lib-attach"]').click();
  await page.locator("#libAttach[open]").waitFor();
  await page.locator('#libAttach [data-action="lib-pick"]').click();
  await retry.waitFor();
  eq(await focused(retry), true, "接入失败后可以直接回车读取目录");
  await retry.press("Enter");
  await add.waitFor();
  eq(methods.slice(-2), ["POST", "GET"], "重试只读目录，绝不重放接入操作");
  eq(await vault.locator("#breadcrumb span").textContent(), "subA", "恢复 A 的上次目录");
  const start = loads.length;
  await vault.locator('[data-action="activate-root"][data-idx="1"]').click();
  const mkdir = vault.locator('[data-action="new-folder"]');
  eq(await mkdir.isDisabled(), true, "新目录就绪前禁止创建文件夹");
  eq(await vault.locator("#kind").isDisabled(), true, "新目录就绪前禁止切换类型");
  eq(await vault.locator("#breadcrumb").textContent(), "", "不再显示旧目录");
  await vault.locator("#kind").dispatchEvent("change");
  await query.fill("pending");
  pendingB.resolve();
  await retry.waitFor();
  await query.fill("later");
  await query.press("Escape");
  await shot("tree-error");
  eq(await retry.isVisible(), true, "搜索和清空都不覆盖目录重试入口");
  eq(await mkdir.isDisabled(), true, "树失败禁止在旧路径新建目录");
  failB = false;
  await retry.click();
  await add.waitFor();
  eq(loads.slice(start), [["B", ""]], "新根目录只读 B 根，不请求 B/subA");
  eq(await mkdir.isEnabled(), true, "树恢复后可操作");
  eq(errors, [], "素材库读取恢复无脚本异常");
  pass("目录读取失败只读重试，切根不串路径");
  await page.close();
}
