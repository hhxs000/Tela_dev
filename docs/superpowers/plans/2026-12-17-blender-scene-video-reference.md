# Blender 场景建模与视频参考 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让场景节点从“生成方块并保存 `.blend`”升级为可编辑的结构化场景，能导出可继续加工的基础工程和一条真正接入 Tela 视频节点的镜头参考包（引导视频 + 首尾帧 + 元数据）。

**Architecture:** 浏览器用一个版本化的 SceneDoc（对象 + 起止相机）作为唯一编辑源，纯 JS 模块负责校验、迁移、运镜与轻量透视预览；Python 做镜像校验，Blender 脚本把同一文档生成命名清晰的场景并逐帧烘焙相机、渲染首尾静帧和无音轨引导视频；CanvasHost 新增场景导出/参考渲染接口，前端再把三类结果节点接入目标视频节点的专用 `scene_ref` 工作流，由适配层转换为 Studio 的 `shots` 组合请求。

**Tech Stack:** Browser ES modules + Canvas 2D，CanvasHost（aiohttp / Python），Blender 5.3.1 后台脚本，FFmpeg/FFprobe，Playwright E2E + node:test + Python unittest。

**Spec:** `docs/superpowers/specs/2026-12-17-blender-scene-video-reference-design.md`

## Global Constraints

- 第一版只做**单镜头**参考：实时引擎灰模/分类色渲染、环境体块、道具占位、人偶占位、相机路径；不做写实材质、人物动画、外部 `.blend` 导入或深度/法线/ID/ControlNet 硬控制。
- “场景参考”是**首尾帧锚定 + 引导视频软参考**；UI、文档与验收不得承诺逐帧锁死。
- 不新增前端运行时依赖；优先复用 Canvas 2D、现有 `prod()`、`workGate`、Playwright、Blender 与 FFmpeg。
- 旧场景数据（`node.boxes` / `node.angle`）和旧 `POST /prod/scene` 的 `boxes` 调用必须继续工作；新数据放 `node.sceneDoc`，并同步旧 `node.boxes` 镜像。
- 服务端不信任浏览器：所有场景与镜头参数重新校验；所有输出文件名由服务端生成，不能由请求中的路径拼接。
- Blender 子进程必须使用 `--factory-startup --disable-autoexec --python-exit-code 1`；失败/超时只清理本次新建的半成品，不删除既有场景文件。
- 每新增一个前端运行时模块，同步登记到 `scripts/portable.py` 的 `RUNTIME`。
- 所有场景渲染预览统一：**长边 960、偶数像素、24fps、无音轨 MP4**，时长取目标视频节点（默认 5 秒，接受 1–30 秒），实际时长以整帧取整。
- 修改 JS/CSS 后必须重启 CanvasHost，并用 `/canvas/identity` 确认 17888 / 17891 同一构建；不得写真实用户的 localStorage 或模板/素材数据。
- 正式接入前先过组合参考门禁：实际 Studio/Tela 必须接受“单镜 `shots` + `ref_items=[guide]` + `first_frame` + `last_frame`”。2026-12-17 运行中的 Studio `/api/status` 报 `0.4.15`；若实际版本不支持，停在上报并选择升级/降级，不能把未验证的路径伪装成可用。

## Review Focus

1. **旧场景升级**：只有 `boxes`/`angle`、没有 `sceneDoc` 的旧场景节点必须能打开、预览、导出和参与原有功能；非法 AI 返回不能覆盖原文档。测试落在 Task 1/3/4。
2. **参考过期**：渲染后修改对象、相机、目标视频、时长或画幅，旧渲染必须立即标记过期，接入按钮不可悄悄复用旧视频；测试落在 Task 7。
3. **Blender 失败**：未安装 Blender、脚本异常、超时、只产出一部分文件或空文件时，接口返回明确中文错误，不留半成品引用；测试落在 Task 5/6。
4. **组合参考降级**：Studio/Tela 版本不支持或引用角色缺失、混入额外文件时，`scene_ref` 必须明确报错或保持不可提交，不能退回普通 `fl2va` 并假装仍满足设计；测试落在 Task 8/9。
5. **边界输入**：非有限数、布尔冒充数字、重复 ID、非正尺寸、相机位置等于目标、非法画幅/超长时长、路径穿越/符号链接均被拒绝；测试落在 Task 1/2/5/6。

---

## 文件职责图

| 文件 | 责任 |
|---|---|
| `js/scene-doc.js`（新建） | SceneDoc v2 默认值、校验、旧 boxes 迁移、boxes 镜像、相机动效预设、目标 shot 推导、AI JSON 解析 |
| `js/scene-view.js`（新建） | 与 Blender 相同缓动公式的相机姿态、透视投影、Canvas 预览绘制 |
| `js/app.js`（修改） | 场景节点新 UI、对象/相机编辑、渲染按钮、过期状态、生成引用文件节点与接入 |
| `js/director.js`（修改） | `layout` 动作改为请求并落地结构化场景 |
| `js/workflows.js`（修改） | 新增 `scene_ref` 视频工作流条目 |
| `js/engines.js`（修改） | `scene_ref` → Studio `shots` 的 payload 映射与前置校验 |
| `assets/scene_build.py`（修改） | Blender 端：旧 boxes 兼容 + v2 场景搭建与渲染 |
| `backend/scene_document.py`（新建） | Python 镜像校验 |
| `backend/scene_export.py`（修改） | 文档导出、参考渲染编排与返回结构 |
| `backend/media_cli.py`（修改） | Blender 构建/渲染调用、产物检查、失败清理 |
| `backend/media_workspace.py`（修改） | `场景/` 内受控文件解析 URL |
| `backend/server.py`（修改） | `/prod/scene/export`、`/prod/scene/render`、`/prod/scene-file/` |
| `scripts/portable.py`（修改） | 新前端运行时模块进入打包白名单 |
| 对应 `tests/...` | 每个任务先写失败测试，再实现 |

---

### Task 1: SceneDoc v2 纯数据模块与旧场景迁移

**Files:**
- Create: `js/scene-doc.js`
- Create: `tests/js/scene-doc.test.mjs`
- Modify: `scripts/portable.py`（`RUNTIME` 增加 `js/scene-doc.js`）

**Interfaces:**
- Produces:
  - `export const SCENE_VERSION = 2`
  - `export function defaultSceneDoc(): SceneDoc`
  - `export function validateSceneDoc(value): { ok: boolean, issues: string[] }`
  - `export function sceneDocFromNode(node): SceneDoc`
  - `export function boxesFromSceneDoc(doc): number[][]`
  - `export function applyCameraPreset(doc, preset): SceneDoc`
  - `export function sceneShotForTarget(target): { shot: SceneShot | null, issues: string[] }`
- `SceneDoc = { version: 2, objects: SceneObject[], camera: SceneCamera }`
- `SceneObject = { id, name, role: "environment"|"prop"|"mannequin", shape: "box"|"cylinder"|"mannequin", center: [x,y,z], size: [w,d,h], yaw, color: "#rrggbb" }`
- `SceneCamera = { lens_mm, start: { position, target }, end: { position, target }, motion, easing }`
- `SceneShot = { seconds, fps: 24, width, height, frames }`
- `motion` 允许：`static | push_in | pull_out | truck_left | truck_right | pan_left | pan_right | tilt_up | tilt_down | custom`；`easing` 允许：`linear | ease_in_out`（`ease(t)=t*t*(3-2*t)`）。
- 限制：1–80 个对象；ID `[A-Za-z0-9_-]{1,64}` 且唯一；name 1–80 字；center 各分量与相机坐标 ±100；size 各分量 0.05–100；yaw、lens_mm 等由对象/相机归一化；`lens_mm` 12–135；相机位置不等于目标点；color 只接受 `#rrggbb` 小写化。
- `sceneShotForTarget(videoNode)`：`videoNode` 可为 `null`/无 `p`，此时默认 5s / 16:9；`seconds` 非有限、<1 或 >30 时 `shot:null`；`fps` 固定 24；长边 960、短边按比例四舍五入到偶数；`frames = Math.max(24, Math.round(seconds*24))`，返回实际 `seconds = frames/24`。

- [ ] **Step 1: 写失败测试**

```js
test("旧 boxes 迁移到 v2 且包围盒可回写", () => {
  const doc = sceneDocFromNode({ boxes: [[0,0,0,10,8,0.2], [-3,1,1.5,2,3,3]], angle: 35 });
  assert.equal(doc.version, 2);
  assert.equal(doc.objects.length, 2);
  assert.deepEqual(doc.objects[0].center, [0,0,0]);
  assert.deepEqual(boxesFromSceneDoc(doc), [[0,0,0,10,8,0.2], [-3,1,1.5,2,3,3]]);
});

test("校验拒绝重复 ID、坏尺寸、非有限数与无效相机", () => {
  const doc = defaultSceneDoc();
  const bad = structuredClone(doc);
  bad.objects[0].size[0] = 0;
  assert.equal(validateSceneDoc(bad).ok, false);
  bad.objects[0].size[0] = NaN;
  assert.equal(validateSceneDoc(bad).ok, false);
  bad.objects.push({ ...bad.objects[0] });
  assert.equal(validateSceneDoc(bad).ok, false);
  const cam = structuredClone(doc);
  cam.camera.end.position = cam.camera.start.position;
  cam.camera.end.target = cam.camera.start.target;
  assert.equal(validateSceneDoc(cam).ok, false);
});

test("相机预设改变终点，静止预设终点等于起点", () => {
  const doc = defaultSceneDoc();
  assert.deepEqual(applyCameraPreset(doc, "static").camera.end, doc.camera.start);
  const pushed = applyCameraPreset(doc, "push_in");
  const d0 = distance(pushed.camera.start.position, pushed.camera.start.target);
  const d1 = distance(pushed.camera.end.position, pushed.camera.end.target);
  assert.ok(d1 < d0, "push_in 后相机应更靠近目标");
});

test("9:16 / 5 秒的目标生成 24fps 540x960、120 帧的 shot", () => {
  const { shot, issues } = sceneShotForTarget({ p: { seconds: 5, aspect: "9:16" } });
  assert.deepEqual(issues, []);
  assert.deepEqual(shot, { seconds: 5, fps: 24, width: 540, height: 960, frames: 120 });
  assert.equal(sceneShotForTarget({ p: { seconds: 31, aspect: "16:9" } }).shot, null);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/js/scene-doc.test.mjs`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `js/scene-doc.js`**

按 Interfaces 实现；默认文档使用 `BASE_SCENE_BOXES` 的三个环境块与一个 35mm 静态三分之四机位。`sceneDocFromNode` 对已有合法 `sceneDoc` 进行规范化拷贝，否则从 `node.boxes || BASE_SCENE_BOXES` 迁移；旧 `angle` 仅用于生成初始相机，不写入 v2。`boxesFromSceneDoc` 对 box/cylinder/mannequin 返回包络盒 `[center..., size...]`。

- [ ] **Step 4: 运行测试并登记运行时清单**

Run: `node --test tests/js/scene-doc.test.mjs`
Expected: PASS。
Run: `python -m unittest tests.py.test_portable.PortableTests.test_worktree_runtime_closure -v`（用项目 `.venv` Python）
Expected: 通过；若报缺 `js/scene-doc.js`，补进 `RUNTIME` 后重跑。

- [ ] **Step 5: 提交**

```bash
git add js/scene-doc.js tests/js/scene-doc.test.mjs scripts/portable.py
git commit -m "feat(scene): add editable scene document and legacy migration"
```

---

### Task 2: Python 端 SceneDoc 镜像校验

**Files:**
- Create: `backend/scene_document.py`
- Create: `tests/py/test_scene_document.py`

**Interfaces:**
- `validate_scene_document(value: object) -> dict`: 返回规范化深拷贝；不合法抛 `ValueError("场景数据无效：...")`。
- `validate_scene_shot(shot: object) -> dict`: 返回 `{seconds, fps, width, height, frames}`；`fps` 必须 24，`width/height` 为 64–1920 的偶数，`seconds` 1–30，`frames == round(seconds*24)` 且≥24。
- 常量与 JS 一致：1–80 对象、`shape`/`role`/`motion`/`easing` 枚举、颜色 `#[0-9a-fA-F]{6}`、ID 唯一、名称非空、坐标/尺寸/镜头范围。

- [ ] **Step 1: 写失败测试**

```python
def test_rejects_bool_and_nonfinite(self):
    doc = valid_doc()
    doc["objects"][0]["center"][0] = True
    with self.assertRaisesRegex(ValueError, "场景数据无效"):
        validate_scene_document(doc)
    doc = valid_doc()
    doc["objects"][0]["size"][2] = float("nan")
    with self.assertRaises(ValueError):
        validate_scene_document(doc)

def test_shot_matches_render_limits(self):
    shot = validate_scene_shot({"seconds": 5, "fps": 24, "width": 540, "height": 960})
    self.assertEqual(shot["frames"], 120)
    with self.assertRaises(ValueError):
        validate_scene_shot({"seconds": 5, "fps": 24, "width": 541, "height": 960})
    with self.assertRaises(ValueError):
        validate_scene_shot({"seconds": 31, "fps": 24, "width": 960, "height": 540})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `.\.venv\Scripts\python.exe -m unittest tests.py.test_scene_document -v`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `backend/scene_document.py`**

用纯标准库（`math`、`re`），布尔必须排除，因为 `isinstance(True, int)` 为真。校验角色与形状的相容性：`role == "mannequin"` 当且仅当 `shape == "mannequin"`。返回仅含白名单字段的规范化字典，避免未知字段透传给 Blender。

- [ ] **Step 4: 运行测试确认通过**

Run: `.\.venv\Scripts\python.exe -m unittest tests.py.test_scene_document -v`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add backend/scene_document.py tests/py/test_scene_document.py
git commit -m "feat(scene): validate scene documents and shots on the host"
```

---

### Task 3: AI 布景返回结构化场景

**Files:**
- Modify: `js/scene-doc.js`
- Modify: `js/director.js`（`action === "layout"` 分支）
- Modify: `tests/js/scene-doc.test.mjs`
- Modify: `tests/js/director.test.mjs`

**Interfaces:**
- 在 `scene-doc.js` 新增 `export function parseSceneLayoutAnswer(answer: string, fallbackIdea = "街道"): SceneDoc | null`。
- `director.execute(sceneNode, "layout")` 成功时写入 `node.sceneDoc`（规范化 v2）和 `node.boxes = boxesFromSceneDoc(doc)`；失败抛 `Error("模型没有返回有效场景")` 且原 `sceneDoc/boxes` 不变。
- AI 输出协议：JSON 对象 `{ objects: SceneObject[], camera: SceneCamera }`；允许代码围栏；也接受旧 `[[x,y,z,w,d,h],...]` 二维数组并迁移为环境 blocks。新对象字段不合法或数量 >40 返回 `null`（AI 侧上限 40，存储上限 80）。
- AI 文本指令必须说明：米制、Z 向上、地面在 z≈0、街道两侧高低楼房应拆成地面/路/建筑/墙/门窗/路灯等可读对象，道具≤关键件，人偶≤3，颜色只从分类色对应 hex 中选择，并给出 1 个 35mm 起止相机；只输出 JSON。

- [ ] **Step 1: 写失败测试**

```js
test("解析 AI 场景 JSON；非法回答返回 null", () => {
  const doc = parseSceneLayoutAnswer('```json\n{"objects":[...],"camera":{...}}\n```');
  assert.equal(doc.version, 2);
  assert.equal(parseSceneLayoutAnswer('{"objects":[{"id":"x"}],"camera":{}}'), null);
});

test("director.layout 使用 sceneDoc 并保留旧 boxes 镜像；非法回答不改旧值", async () => {
  const n = createNode("scene", 0, 0);
  n.idea = "雨夜街道";
  n.boxes = BASE_SCENE_BOXES;
  await engine.execute(n.id, "layout");
  assert.equal(n.sceneDoc.version, 2);
  assert.equal(n.boxes.length, n.sceneDoc.objects.length);
  const previous = structuredClone(n.sceneDoc);
  aiResult = "not json";
  await assert.rejects(() => engine.execute(n.id, "layout"), /模型没有返回有效场景/);
  assert.deepEqual(n.sceneDoc, previous);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/js/scene-doc.test.mjs tests/js/director.test.mjs`
Expected: FAIL（`parseSceneLayoutAnswer` 未定义 / layout 仍写 boxes）。

- [ ] **Step 3: 实现解析与 director 改造**

`parseSceneLayoutAnswer` 在 `scene-doc.js` 内实现独立的围栏剥离与 JSON 截取/解析（不能反向 import `director.js`，避免循环依赖）；若解析出数组则逐项转成 `role:"environment", shape:"box"` 的默认命名对象，再校验；若解析出对象则校验；任何异常返回 `null`。`director.js` 的 `layout` 不直接信任 `jsonAnswer` 结果，统一走解析器；成功后更新镜像与 note（例如 `草模已更新 · N 个对象，可在卡片里继续编辑`）。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/js/scene-doc.test.mjs tests/js/director.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add js/scene-doc.js js/director.js tests/js/scene-doc.test.mjs tests/js/director.test.mjs
git commit -m "feat(scene): generate structured editable layouts from scene briefs"
```

---

### Task 4: 浏览器对象编辑与相机透视预览

**Files:**
- Create: `js/scene-view.js`
- Create: `tests/js/scene-view.test.mjs`
- Modify: `js/app.js`（scene 节点 HTML、事件处理、paint 调用）
- Modify: `styles/style.css`
- Modify: `tests/e2e/canvas-ui.spec.mjs`
- Modify: `scripts/portable.py`（加入 `js/scene-view.js`）

**Interfaces:**
- `js/scene-view.js`:
  - `export function cameraPoseAt(doc, t): { position: number[], target: number[] }`（线性或 smoothstep，与 Blender 相同）
  - `export function projectScenePoint(point, pose, lensMm, width, height): [number, number] | null`（z-up 透视，点在相机后方返回 null）
  - `export function paintSceneCanvas(canvas, doc, t = 0): void`（只在 `<canvas>` 可绘制时执行，不改 doc）
- 节点 UI 的稳定标记：
  - 对象列表行：`button[data-action="scene-select"][data-arg="<id>"]`，`aria-pressed` 表示选中
  - 新增：`data-action="scene-add-box"`、`scene-add-prop`、`scene-add-mannequin`；复制/删除：`scene-duplicate` / `scene-delete`
  - 对象字段：`data-change="scene-field"` + `data-field="name|role|shape|center.0|center.1|center.2|size.0|size.1|size.2|yaw|color"`
  - 相机字段：`data-change="scene-camera"` + `data-field="lens_mm|start.position.0|...|end.target.2"`；运镜预设 `data-change="scene-camera-preset"`；目标 video 选择 `data-change="scene-target"`
  - 预览拖动：`input[data-input="scene-preview-t"]`（0–100，不写入节点）；目标视频选择改变时写 `node.targetId`；节点已有 `AI 布景` 和 `保存 .blend` 暂时保持旧 action，Task 5/7 再改保存按钮
- 选中对象/预览 t 只存内存 `Map`，不污染持久化文档。对象字段/添加/删除/预设每次提交前 `snapshot()` 一次，随后 `save()` + `draw()`；`draw()` 后 scene 节点用当前 `sceneDocFromNode(n)` 重绘 canvas（0 或所选 t），旧 `scene-angle` 滑块不再使用。
- 新增对象默认：新的 environment box 放在地面附近、ID `obj_<uuid>`、名称 `新体块`、颜色分类色；mannequin 高 1.7m。

- [ ] **Step 1: 写失败单测**

```js
test("cameraPoseAt 端点精确，缓动为 smoothstep", () => {
  const doc = defaultSceneDoc();
  doc.camera.easing = "ease_in_out";
  assert.deepEqual(cameraPoseAt(doc, 0).position, doc.camera.start.position);
  assert.deepEqual(cameraPoseAt(doc, 1).target, doc.camera.end.target);
  const mid = cameraPoseAt(doc, 0.25); // ease(0.25)=0.15625
  const expected = lerp(doc.camera.start.position[0], doc.camera.end.position[0], 0.15625);
  assert.ok(Math.abs(mid.position[0] - expected) < 1e-9);
});

test("projectScenePoint 将目标点放在画幅中心，相机后方返回 null", () => {
  const pose = { position: [0,-5,1], target: [0,0,1] };
  const p = projectScenePoint([0,0,1], pose, 35, 400, 232);
  assert.ok(Math.abs(p[0] - 200) < 1e-6 && Math.abs(p[1] - 116) < 1e-6);
  assert.equal(projectScenePoint([0,-10,1], pose, 35, 400, 232), null);
});
```

- [ ] **Step 2: 写失败 E2E 用例（追加到 `runCanvasUiSuite`）**

用例名与关键断言：
1. `"旧场景节点显示对象列表、可以选中修改并撤销"`：初始化 `{k:"scene", boxes:[[0,0,-0.1,10,8,0.2],[-3,1,1.5,2,3,3]]}`；断言 `.sceneObjects [data-action="scene-select"]` 数量为 2；点第二行，改 name/center.0/size.2/color，断言 `window.telaCanvas.getNode(id).sceneDoc.objects[1]...` 和 `boxes` 同步；撤销恢复旧值；画布像素非空/不抛错。
2. `"场景可添加、复制、删除人偶和道具"`：点新增框/道具/人偶，列表数量 +3；复制选中后再删除，数量与选中状态正确；`aria-pressed` 只有一行。
3. `"运镜预设更新终点与预览，不影响对象"`：选 `push_in`，断言 camera.motion/end 改变、start 不变、对象不变；切 `static` 后 end 与 start 相等；改预览 t 滑块不改变 `sceneDoc`。
4. 旧节点无 `sceneDoc` 的初始预览不抛错且对象列表由迁移生成。

- [ ] **Step 3: 运行测试确认失败**

Run: `node --test tests/js/scene-view.test.mjs`
Expected: FAIL（模块不存在）。
Run 定向 canvas-ui（使用仓库现有套件入口或临时隔离 runner，不跑真实用户数据）
Expected: 新用例 FAIL（旧 scene HTML 没有这些控件）。

- [ ] **Step 4: 实现 `scene-view.js`、节点 HTML 与事件处理**

Canvas 预览用真实相机视角投影对象包围盒/圆柱/人偶占位（纯 Canvas，painter depth sort），背景浅灰，对象用 `color` 填充较亮/较暗面；目标视频节点画幅与时长显示在相机区域。所有输入变更走 `sceneDoc` 克隆后更新，保持旧 `boxes` 镜像；列表/画布不依赖全局新库。同步 `scripts/portable.py`。

- [ ] **Step 5: 运行测试确认通过**

Run: `node --test tests/js/scene-view.test.mjs`
Expected: PASS。
Run: 定向 canvas-ui
Expected: 新增用例与现有用例全部 PASS。
Run: `node --test tests/js/*.test.mjs`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add js/scene-view.js js/app.js styles/style.css tests/js/scene-view.test.mjs tests/e2e/canvas-ui.spec.mjs scripts/portable.py
git commit -m "feat(scene): edit structured objects and camera with live preview"
```

---

### Task 5: Blender 构建与渲染脚本（v2 文档）

**Files:**
- Modify: `assets/scene_build.py`
- Modify: `backend/media_cli.py`
- Modify: `tests/py/test_setup_and_render.py`（保留旧 boxes 用例）
- Create: `tests/py/test_scene_render_blender.py`（真实 Blender 冒烟，可跳过无 Blender）

**Interfaces:**
- 保留 `MediaCLI.build_blender_scene(boxes: list[list[float]], scenes_dir: Path) -> Path` 行为与旧 `/prod/scene` 兼容；内部继续调用同一 `assets/scene_build.py`，但脚本按输入是数组还是 v2 对象分流。
- 新增：
  - `MediaCLI.build_scene_document(self, document: dict, scenes_dir: Path) -> Path`
  - `MediaCLI.render_scene_reference(self, document: dict, shot: dict, scenes_dir: Path, timeout: float = 600.0) -> dict[str, Path]`
  返回键固定：`spec, blend, first, last, guide, meta`（构建文档只返回 blend 路径，spec 与其同 stem `.json`）。
- 文件名固定模板：`scene_<10位小写hex>.blend/.json`、`scene_<hex>_first.png`、`_last.png`、`_guide.mp4`、`_render.json`。`scene_<hex>.json` 保存 v2 文档并附 `shot` 元数据；`_render.json` 保存 `{id, files, shot, blender}`。
- Blender 脚本职责：`scene_build.py` 读入文档后构建 `scene` 世界（命名集合、命名对象、分类色 Principled 材质、真实灰模人偶组合体、地面接收阴影、三盏基础灯与灰色世界、相机），再保存 `.blend`；当输入带 shot 时逐帧烘焙相机与目标点、渲染首尾 PNG 和 MP4（24fps、无音轨），失败退出码非零。
- 相机逐帧姿态使用与 JS 相同的 `ease`，位置/目标线性，避免依赖 Blender F-Curve 插值造成预览不一致。

- [ ] **Step 1: 写失败测试（Python seam）**

```python
def test_render_scene_reference_outputs_all_files(self):
    cli = MediaCLI(which_fn=lambda t: "C:/blender.exe" if t == "blender" else None, exec_fn=..., scenes_dir...)
    files = cli.render_scene_reference(valid_doc(), valid_shot(), tmp_path)
    self.assertEqual(set(files), {"spec", "blend", "first", "last", "guide", "meta"})
    self.assertTrue(all(p.exists() for p in files.values()))
    self.assertIn("--disable-autoexec", cli.last_cmd)
    self.assertIn("--factory-startup", cli.last_cmd)
```
再加：Blender 返回非零时抛 `ValueError`；缺任一产物时清理本次文件并抛错；旧 `build_blender_scene` 测试保持通过。

- [ ] **Step 2: 写真实 Blender 冒烟测试**

`@unittest.skipUnless(shutil.which("blender"), "需要本机 Blender")`：用 2 个对象（含 1 个 ground、1 个 mannequin）+ 1 个 1 秒 shot（480×270，24fps）真跑 Blender；断言 `.blend` 非空、首尾 PNG 存在且非空、`ffprobe` 报出 24fps/480x270/约 1 秒/24 帧且无音轨；第二次启动 Blender 打开 `.blend` 打印结论，断言对象名包含 `ENV_`/`MANNEQUIN_`，相机对象和材质存在，相机位置在起止帧不同。先运行看失败，再实现。

- [ ] **Step 3: 实现脚本与 `MediaCLI` 方法**

保留旧数组路径；新增 v2 路径。脚本接收 `--python assets/scene_build.py -- <spec.json>`；v2 输入中无 shot 时只保存 `.blend`，有 shot 时渲染。用 Blender EEVEE/可用实时引擎；引擎选择或素材失败要 `sys.exit(1)`，不要吞错误。`MediaCLI` 将 `--python-exit-code 1`、`--factory-startup`、`--disable-autoexec` 传给 Blender，并在 `finally` 清理仅本次产生的临时 spec 当构建失败；渲染成功后保留全部产物。

- [ ] **Step 4: 运行测试**

Run: `.\.venv\Scripts\python.exe -m unittest tests.py.test_setup_and_render tests.py.test_scene_render_blender -v`
Expected: PASS；真实 Blender 用例实跑并通过（不是 skip；若本机无 Blender 则明确报告为未验证）。

- [ ] **Step 5: 提交**

```bash
git add assets/scene_build.py backend/media_cli.py tests/py/test_setup_and_render.py tests/py/test_scene_render_blender.py
git commit -m "feat(scene): build named Blender scenes and render reference packages"
```

---

### Task 6: 导出/渲染接口与场景文件安全读取

**Files:**
- Modify: `backend/scene_export.py`
- Modify: `backend/media_workspace.py`
- Modify: `backend/server.py`
- Modify: `tests/py/test_canvas_host.py`
- Modify: `tests/py/test_media_workspace.py`
- Modify: `tests/e2e/mock-host.mjs`

**Interfaces:**
- `SceneExporter.export_document(document: object) -> dict[str,str]`: 校验后调用 `build_scene_document`，返回 `{"file": abs_blend, "spec": abs_spec}`。
- `SceneExporter.render_reference(document: object, shot: object) -> dict`: 校验后调用 `render_scene_reference`，返回 `{"id": "scene_<hex>", "files": {blend,spec,guide,first,last,meta}, "shot": normalized_shot}`；URL 由 server 层补（Blender 版本写进 `_render.json`）。
- `MediaWorkspace.resolve_scene_file(filename: str) -> Path`: 仅允许 `^scene_[0-9a-f]{10}(?:_(?:guide|first|last))?\.(?:mp4|png)$`，解析后必须位于 `scenes_dir` 内且不是 symlink/不存在则报错。
- HTTP：
  - `POST /prod/scene/export`，body `{"scene": SceneDoc}` → `{"ok": true, "file": "...", "spec": "..."}`
  - `POST /prod/scene/render`，body `{"scene": SceneDoc, "shot": SceneShot}` → `{"ok": true, "id": "scene_...", "files": {...abs paths...}, "urls": {"guide": "/prod/scene-file/...", "first": "...", "last": "..."}, "shot": {...}}`
  - `GET /prod/scene-file/<filename>` → 对应 PNG/MP4 的 FileResponse（Content-Type 正确）
  - 旧 `POST /prod/scene` `{"boxes":[...]}` 行为保持；新增 POST 分支位于现有 `work_gate.ai` 锁内，GET 分支不占锁。
- 渲染失败/校验失败返回 400 + 中文 `detail`；路径违规返回 400/403；不泄露系统绝对路径到非本地调用？此应用仅本地，但错误文案不能回显任意请求路径。

- [ ] **Step 1: 写失败测试**

`tests/py/test_canvas_host.py` 的 FakeCLI 加新方法；测试新 POST 路由需要合法场景/镜头，非法 `scene` 或 `shot` 时不调用 CLI 并返回 400；成功后断言返回 `id/files/urls/shot`、GET `/prod/scene-file/...` 200 正确 content-type；`..`、反斜杠、非白名单扩展、symlink 被拒绝。`tests/py/test_media_workspace.py` 单测 `resolve_scene_file`。

`tests/e2e/mock-host.mjs` 加：
- `POST /prod/scene/export` → `{ok:true,file:"C:/test/scene_aaaaaaaaaa.blend"}`
- `POST /prod/scene/render` → 记录请求并按 id 返回 fixtures（guide/first/last 的绝对路径 + `/prod/scene-file/...` URL + shot）
- `GET /prod/scene-file/...` 返回 tiny 占位媒体或 204/正确 headers，供前端 e2e 拦截/断言。

- [ ] **Step 2: 运行测试确认失败**

Run: `.\.venv\Scripts\python.exe -m unittest tests.py.test_canvas_host tests.py.test_media_workspace -v`
Expected: FAIL（无新路由/方法）。

- [ ] **Step 3: 实现导出、渲染路由与安全读取**

`handle_prod` 的顺序：GET `/scene-file/...` 在 `request.method != "POST"` 之前处理；POST `/scene/export` 与 `/scene/render` 放在 `async with self.work_gate.ai` 内，先于旧 `/scene` 判断。`SceneExporter` 捕获并区分 `ValueError`。`server` 根据 response id 构建 urls，不把用户输入文件名反射到 URL。`media_workspace` 用 resolve+relative_to+symlink 检查，拒绝 Windows 交替斜杠绕过。

- [ ] **Step 4: 运行测试确认通过**

Run: `.\.venv\Scripts\python.exe -m unittest tests.py.test_canvas_host tests.py.test_media_workspace -v`
Expected: PASS。
Run: `node --test tests/js/*.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add backend/scene_export.py backend/media_workspace.py backend/server.py tests/py/test_canvas_host.py tests/py/test_media_workspace.py tests/e2e/mock-host.mjs
git commit -m "feat(scene): expose scene export, reference render and safe file routes"
```

---

### Task 7: 场景卡片渲染参考包、过期状态与引用节点

**Files:**
- Modify: `js/app.js`
- Modify: `styles/style.css`
- Modify: `tests/e2e/canvas-ui.spec.mjs`

**Interfaces:**
- 场景节点新增持久化字段：`targetId`（目标 video 节点 id）、`sceneRender: { id, inputKey, shot, files:{blend,spec,guide,first,last,meta}, urls:{guide,first,last} } | null`、`sceneBusy?: boolean`。
- `inputKey` 为 `JSON.stringify({ scene: sceneDocFromNode(n), shot })`；当前算出的 key 与 `sceneRender.inputKey` 不相等即过期。`sceneBusy` 只用于本次请求期间禁用，不持久化到最终文档（或失败时清除）。
- 场景卡片按钮改为/新增：
  - `data-action="scene-export"`（原「保存 .blend」新行为：`prod("scene/export", {scene})`，成功 note 含保存路径）
  - `data-action="scene-render"`（「渲染参考包」：`prod("scene/render", {scene, shot})`，成功写入 sceneRender、更新/创建三个引用文件节点）
  - `data-action="scene-attach"`（「接入视频节点」：仅在 sceneRender 存在、未过期、targetId 有效时可用）
- 三个场景生成的引用文件节点固定字段：`k:"file"`、`path`、`url`、`note`、`sceneOwner: sceneId`、`sceneRole: "first"|"last"|"guide"`、`sceneRenderId`。初次渲染在场景节点右下方按 `freeSpot`/固定 y 偏移创建 3 个节点；重渲染原地更新同样三个节点（按 `sceneOwner+sceneRole` 或 `n.sceneRefNodes` 映射），不重复创建、不删除用户文件节点。
- `attach`：先校验不过期；将目标视频 `links` 中旧的 sceneOwner 生成节点移出，再加入当前 first/last/guide 三个 id（保留其他手工链接）；设置 `target.p.video_submode = "scene_ref"`、`target.sceneRef = { sceneId, renderId }`；保存并 `draw()`。
- 目标 video 列表来自 `store.current.nodes.filter(n=>n.k==="video")`；无目标时仍允许渲染（默认 5s/16:9/24fps）但不显示可用接入，接入按钮禁用并给出提示。目标参数来自 `sceneShotForTarget(target)`，无效时禁止渲染并 toast 具体原因。

- [ ] **Step 1: 写失败 E2E 用例**

在 `runCanvasUiSuite` 追加：
1. `"场景渲染后创建并复用三个引用文件节点"`：在 `page.route` 上捕获 `/prod/scene/render`，返回 fixtures；断言请求 body 含规范 `scene` 与 `shot:{fps:24,...}`；点击渲染后状态文字完成、存在 first/last/guide 三个 `article` 节点且 `sceneRole`、`path`、`url` 正确；视频目标存在预览控件；再次修改对象并渲染，三个 `sceneRole` 节点数量仍为 3、path 更新。
2. `"场景改动或目标变化后参考包过期，禁止接入"`：渲染完成后改对象 center 或目标 seconds/aspect，断言提示“已过期”/`scene-attach` disabled；重新渲染后恢复可接入。
3. `"接入视频节点保留手工链接并切换场景参考工作流"`：给目标 video 预置一个无关手工 `g1` 链接；点击接入后 `target.links` 包含 g1 + first/last/guide，旧场景生成链接被替换，`target.p.video_submode==="scene_ref"`；无目标/无渲染时按钮禁用。
4. `"保存 .blend 调用新文档导出"`：点击保存，捕获 `/prod/scene/export` body.scene.version===2，note/toast 含 `.blend`。

同时保留旧 `/prod/scene` boxes 兼容相关现有用例不回归。

- [ ] **Step 2: 运行失败测试确认失败**

Run: 定向 canvas-ui 套件
Expected: 新用例 FAIL。

- [ ] **Step 3: 实现前端渲染/过期/接入**

导入 `sceneDocFromNode`、`boxesFromSceneDoc`、`sceneShotForTarget`。渲染前校验 `validateSceneDoc` 与 shot，设 busy 并禁用重复点击；`try/finally` 清除 busy。接口错误用 `toast`/note 显示服务端中文 detail，不创建引用节点。渲染成功更新文档并保持旧 `boxes` 镜像；接入只由用户点击，渲染完成本身不自动改目标节点。

- [ ] **Step 4: 运行测试**

Run: 定向 canvas-ui 套件
Expected: PASS（含新增与旧用例）。
Run: `npm run test:js`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add js/app.js styles/style.css tests/e2e/canvas-ui.spec.mjs
git commit -m "feat(scene): render reference packages and attach generated references"
```

---

### Task 8: 「场景参考」视频工作流与 Studio 组合请求适配

**前提门禁（Task 8 第一步，未通过则停下报告）：**

- [ ] 用真实 Studio/Tela 做最小请求验证：请求体为 `video_submode:"shots"`、`ref_items:[guideVideo]`、`first_frame:firstPng`、`last_frame:lastPng`、`shots:[{prompt:"...",seconds:1}]`，确认预检接受并（用小尺寸）可提交/完成；如当前运行版本（2026-12-17 为 Studio 0.4.15）不支持，不继续假装集成，记录实际版本与拒绝原因，上报用户选择升级或降级为「首尾帧」/「多参」二选一。

**Files:**
- Modify: `js/workflows.js`
- Modify: `js/engines.js`
- Modify: `js/app.js`（场景接入后和新工作流的验证提示，必要时在状态栏显示不支持说明）
- Create: `tests/js/scene-ref.test.mjs`
- Modify: `tests/js/engines.test.mjs`
- Modify: `tests/e2e/canvas-ui.spec.mjs`
- Modify: `tests/e2e/mock-host.mjs`（如需 Studio 预检路由）

**Interfaces:**
- 在 `WORKFLOW_GROUPS` 的 video 列表加 `{ id:"scene_ref", kind:"video", value:"scene_ref", label:"场景参考（首尾帧+视频）", title:"Tela 视频（场景参考）", accepts:"由场景接入：首尾帧锚定 + 引导视频软参考", refs:null, requires:[], limits:[], restore:false, restoreGuard:null }`（文案不得承诺逐帧锁死）。
- `studioAdapter.buildInput(node, getNode)` 对 `node.k==="video" && node.p.video_submode==="scene_ref"`，必须在通用 `applyWorkflowRefs` / `payloadDefault` 自动覆盖逻辑**之前**分支并直接 `return p`，避免 `shots` 被自动改写成 `scene_ref` 或 `standard`：
  - 从 linked nodes 中取 `sceneRole==="first"|"last"|"guide"` 的路径；仅在这些角色齐全且扩展名分别为 png(/jpg) / png(/jpg) / mp4 时构建。
  - 输出 payload 覆盖：`video_submode:"shots"`、`ref_items:[guidePath]`、`first_frame:firstPath`、`last_frame:lastPath`、`shots:[{prompt: promptText, seconds: Number(node.p.seconds)||5}]`、`seconds` 保留目标 seconds、`aspect` 保留；不把 first/last 再塞进 `ref_items`，不把 guide 放 `first_frame`。
  - 其他普通视频工作流 payload 必须与修改前完全相同（现有 `engines.test.mjs` 锁定）。
- `studioAdapter.validate(node, payload, getNode)` 对 `scene_ref`：
  - 依次检查：目标提示词非空、三角色齐全且唯一、无其他 file 引用混入、图片/视频扩展名正确、seconds 在 1–30；返回明确中文原因，不全通过不提交。
  - 不通过时不要调用 Studio 预检/提交。

- [ ] **Step 1: 写失败 JS 单测**

```js
test("scene_ref 映射为 shots + 全局首尾帧 + 单一 guide 参考", () => {
  const target = videoNode({ p: { video_submode: "scene_ref", seconds: 5, aspect: "16:9" } });
  target.links = ["p1", "first", "last", "guide"];
  const payload = studioAdapter.buildInput(target, get);
  assert.equal(payload.video_submode, "shots");
  assert.deepEqual(payload.ref_items, ["C:/场景/scene_x_guide.mp4"]);
  assert.equal(payload.first_frame, "C:/场景/scene_x_first.png");
  assert.equal(payload.last_frame, "C:/场景/scene_x_last.png");
  assert.deepEqual(payload.shots, [{ prompt: "雨夜街道", seconds: 5 }]);
});

test("scene_ref 缺 guide/首尾之一或其他参考混入时 validate 拒绝", () => {
  assert.match(studioAdapter.validate(node, payload, get) || "", /需要.*首帧|需要.*引导/);
  // 其他引用文件或重复 role 同样返回错误
});

test("普通 multiref/fl2va 的 payload 不受 scene_ref 分支影响", () => { /* 既有行为对照 */ });
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/js/scene-ref.test.mjs tests/js/engines.test.mjs`
Expected: FAIL（工作流尚不存在）。

- [ ] **Step 3: 实现工作流条目、映射与校验；E2E 接入后目标视频标题/下拉显示「场景参考」并可预览显示三类引用**

`workflows.js` 仅加文案与条目；`engines.js` 只对 `scene_ref` 特判并提前返回，不改变 applyWorkflowRefs 对其他工作流的路径。接入后 `draw()` 更新目标视频标题。若真实 Studio 版本不支持，UI 在提交失败时显示 Studio 返回的原因并保留已渲染文件，不自动回退到错误工作流。

同时追加 E2E：接入后目标视频卡标题含“场景参考”，`#v... [data-action="run"]` 的校验：缺少首尾/guide 时显示校验提示，不提交网络请求；补齐后提交 `/tools/video` 的 body 符合映射（使用 mock host 捕获）。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/js/scene-ref.test.mjs tests/js/engines.test.mjs`
Expected: PASS。
Run: 定向 canvas-ui
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add js/workflows.js js/engines.js js/app.js tests/js/scene-ref.test.mjs tests/js/engines.test.mjs tests/e2e/canvas-ui.spec.mjs tests/e2e/mock-host.mjs
git commit -m "feat(scene): bridge rendered references into scene_ref video workflow"
```

---

### Task 9: 打包、文档与端到端验收

**Files:**
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `scripts/portable.py`（最终核对所有新 JS 模块）

- [ ] **Step 1: 文档更新**

README 场景段落写清：AI 布景/对象编辑/相机预设、`渲染参考包` 产物（`.blend` + 首尾 PNG + 24fps 引导 MP4 + 元数据）、`场景参考` 是首尾锚定 + 软引导、Blender 必需、当前运行 Studio/Tela 的组合模式前置条件与失败表现、旧 boxes 兼容。CHANGELOG 增加本次改动与未做项（不做硬控制/人物动画/外部 blend 导入）。

- [ ] **Step 2: 全量静态与单元验收**

Run（均在 `D:\Tela\TelaCanvas`）：
```powershell
npm run build
npm run lint
npm run typecheck
npm run test:js
.\.venv\Scripts\python.exe -m unittest discover -s tests/py -p 'test_*.py'
.\.venv\Scripts\python.exe tests\e2e\host_smoke.py
```
Expected：全部 PASS；Python 现有 261 用例与本计划新增用例通过，唯一 skip 是既有环境条件 skip 并明确记录。

- [ ] **Step 3: 定向浏览器与真实 Blender 验收**

- 运行 canvas-ui 套件：新增场景用例 + 原有 57 例全部 PASS。
- 真实 Blender 用例：`.\.venv\Scripts\python.exe -m unittest tests.py.test_scene_render_blender -v` 实跑 PASS；核对产物尺寸/帧率/时长/无音轨与对象命名。
- 真实 CanvasHost：提交一个隔离场景导出/渲染（不写用户 localStorage），验证 `/prod/scene/export`、`/prod/scene/render`、`/prod/scene-file/...`、`/canvas/identity`；重启宿主并核对构建标识一致；截图/记录参考包预览。
- 真实 Studio/Tela：仅当 Task 8 门禁通过时，运行一条最小单镜场景参考生成，记录它确实接收了首尾+guide；不通过则明确标为阻塞项，不以 mock 充数。

- [ ] **Step 4: 回归与数据保护**

- `prompt-templates.json`、`library-links.json`、`libraries.json`、`.asset-lifecycle.json` 在验收前后 SHA-256 一致（测试不碰真实用户看板）。
- 旧节点读取、旧 `/prod/scene` boxes、六段结构、模板库、素材库 URL 来源、尾帧功能回归通过。
- `git status` 清理临时文件，必要时把实现提交留在整合分支；不擅自推送远端。

- [ ] **Step 5: 提交**

```bash
git add README.md CHANGELOG.md scripts/portable.py docs/superpowers/specs/2026-12-17-blender-scene-video-reference-design.md docs/superpowers/plans/2026-12-17-blender-scene-video-reference.md
git commit -m "docs(scene): document Blender scene reference workflow and verification"
```

---

## 自检结果（写计划后）

- **Spec coverage**：Q1/Q7/Q8 由 Task 5（Blender 工程与参考包）覆盖；Q2/Q3 由 Task 1–3 和 Task 4 覆盖；Q4/Q9 由 Task 4 与 Task 5 相机烘焙覆盖；Q6 由 Task 7–8 与门禁覆盖；旧兼容/路径安全/运行时清单/真实环境验收在 Task 1/5/6/9 均有任务和测试。
- **类型与命名一致性**：`sceneDocFromNode`、`validateSceneDoc`、`sceneShotForTarget`、`sceneRender.inputKey`、`sceneRole`、`scene_ref` 在各任务中的字段名统一；`files` 键固定为 `spec/blend/first/last/guide/meta`。
- **Review Focus 测试归属**：旧数据在 Task 1/3/4；过期在 Task 7；Blender 失败在 Task 5/6；组合降级在 Task 8/9；边界输入在 Task 1/2/5/6。
- **已知前提**：真实 Studio/Tela 组合模式与 Blender 实时引擎后台出片是实施门禁，不是已证明事实；未通过前不得把对应验收标绿或宣称功能完成。
