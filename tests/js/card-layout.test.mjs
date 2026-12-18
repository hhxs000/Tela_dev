import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sourceOf = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const ruleOf = (css, selector) =>
  css.match(new RegExp(`${selector.replaceAll(".", "\\.")} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";

test("空态生成卡把提示词与结果占位分成上下两区", () => {
  const app = sourceOf("js/app.js");
  const css = sourceOf("styles/nodes.css");

  assert.match(app, /class="drop empty composer"><textarea class="inlinePrompt/);
  assert.match(app, /class="emptyRow"><button data-action="pick"/);

  const composer = ruleOf(css, "#cards article.gen > .drop.composer");
  assert.match(composer, /flex-direction: column/, "提示词与结果占位改为上下排列");

  const prompt = ruleOf(css, "#cards article.gen > .drop.composer > .inlinePrompt");
  assert.match(prompt, /min-height:/, "提示词区有自己的高度");
  assert.match(prompt, /max-height:/, "提示词区有上限，空态不会变成大块空白");
  assert.match(prompt, /resize: none/, "提示词不会被拖拽撑破分区");

  const row = ruleOf(css, "#cards article.gen > .drop.composer > .emptyRow");
  assert.match(row, /border-top:/, "参考与结果占位有分隔线");
});

test("卡片标题最多两行，不再用单行省略号截断", () => {
  const title = ruleOf(sourceOf("styles/nodes.css"), "#cards article > .title .titles b");
  assert.match(title, /-webkit-line-clamp: 2/);
  assert.doesNotMatch(title, /white-space: nowrap/);
  assert.doesNotMatch(title, /max-width: 13em/);
  assert.match(title, /overflow-wrap: anywhere/);
});

test("AI 创作卡把启动托管与白模出片并进底部主操作行", () => {
  const app = sourceOf("js/app.js");
  const flow = app.match(/<div class="prepFlow workBtns">([\s\S]*?)<div class="sp"><\/div>/)?.[1] ?? "";

  for (const label of ["生成分镜", "生成分镜节点", "一致性检查", "启动托管", "白模出片"]) {
    assert.ok(flow.includes(label), label);
  }
  assert.match(flow, /一致性检查[\s\S]*启动托管[\s\S]*白模出片/, "托管与白模出片排在分镜操作之后");

  // 折叠区外只保留托管进行中的状态操作，不再重复一套启动/场景入口。
  assert.match(app, /<\/details>\$\{n\.batch \? `<div class="workBtns">\$\{b\("continue"/);
  assert.doesNotMatch(app, /<\/details><div class="workBtns">\$\{b\("auto"/);
});

test("旧低模场景创建入口退场，历史节点只变成只读视图", () => {
  const app = sourceOf("js/app.js");
  assert.match(app, /kind !== "scene"/, "节点选择器不再能新建 scene");
  assert.match(app, /if \(k === "scene"\) return whiteboxUi\.open\(\)/, "旧创建调用转到白模出片");
  assert.doesNotMatch(app, /actionBtn\("new-work", "场景"/);
  assert.doesNotMatch(app, /\$\{b\("scene", "搭建场景"/);
  assert.match(app, /body = legacySceneHtml\(n\)/);
  assert.match(app, /旧版低模编辑器已退场/);
});
