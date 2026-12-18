# AI 布景与受约束建模 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 AI 在受约束的场景语言、尺寸规范和构件库内完成布景与局部修改，经确定性求解、程序质检和候选确认后，成为可编辑、可渲染、可进入视频生成工作流的场景。

**Architecture:** 浏览器侧新增纯数据的 standards / components / plan 模块：AI 只输出 ScenePlan 或 SceneEdit，求解器把关系与镜头意图编译为 SceneDoc v3，程序校验后做最多一次修复。场景卡用内存候选承载“预览 → 应用/放弃”，应用才写入唯一渲染事实源；Python 镜像校验 SceneDoc，Blender 按构件展开并支持背景板、人物立牌和整体走位；目标视频节点按 `scene_ref` 把原始人物/场景图与首尾帧、引导视频一起送入 Studio。

**Tech Stack:** 浏览器 ES modules + Canvas 2D，CanvasHost（aiohttp / Python），Blender 5.3.1 + Python，FFmpeg/FFprobe，node:test、Python unittest、Playwright E2E。

**Spec:** `docs/superpowers/specs/2026-12-18-ai-scene-studio-design.md`

**本计划范围：** P0 能力门禁、P1 受约束场景核心、P2 AI 布景闭环、P3 2.5D / 人物走位 / 视频桥接。**P4 CC0 本地资产库在 P3 验收后另出计划**（先交付自建构件，资产库只预留构件接口，不在本计划里下载或引入任何外部资产）。

## Global Constraints

- 不新增前端运行时依赖；复用现有 `prod()`、`upload`、`snapshot()`、`draw()`、`save()`、`sceneBusy`、Playwright、Python unittest、Blender 与 FFmpeg。
- 旧 `boxes`、旧 `sceneDoc v2`、旧 `POST /prod/scene {boxes}`、旧 `scene_ref`（只带 guide/首尾帧）必须继续可用。
- AI 不直接输出世界坐标（ScenePlan 的相机字段只允许 `side/shot/move/subject/lens_mm` 意图，由 solver 拟合）；AI 不写任意 `bpy`、不访问网络/任意文件。
- 场景卡渲染/导出仍是服务端重新校验；所有新增图片路径必须在工作区允许目录内，拒绝 `..`、绝对路径越界、符号链接、非图片扩展名和不存在文件。
- Blender 仍只用 `--factory-startup --disable-autoexec --python-exit-code 1`，失败/超时只清理本次新建半成品。
- 新增前端运行时模块必须登记到 `scripts/portable.py` 的 `RUNTIME`。
- 候选只存在内存（按节点 ID 的 Map），不写 localStorage/备份；应用前 `node.sceneDoc` 不变；应用时先 `snapshot()`。
- 自动修复最多 1 轮；不合法或修复后仍不合法不得产生可应用候选；保留旧场景和旧参考包。
- 不改现有视频工作流语义；`scene_ref` 只增加来自同一场景、`sendToVideo=true` 的 character/scene 图片参考，其他额外文件继续拒绝。
- 真实 Studio 组合参考门禁（G0.1）未通过前不得开始 Task 10 的提交；不得静默退化为“只送三件套”。
- 模型是否支持视觉由本机配置决定；图片发送失败/模型拒绝时必须明确报错，不能假装看过图。
- 不写真实用户 localStorage、模板、素材或链接数据；验证在隔离画布/mock 或隔离 host 中做。

## Review Focus

1. **旧数据不丢**：只有 `boxes` 或 v2 `sceneDoc` 的旧节点迁移后对象/相机/旧参考渲染等价；非法 AI 输出不能覆盖原文档。测试落在 Task 1、3、4、5。
2. **手工编辑不被 AI 冲掉**：局部修改应用后，未列出对象的每个字段与 ID 集合逐字节不变；候选未决时手工字段被禁用；放弃/刷新后原数据与渲染状态不变。测试落在 Task 3、4、5、6。
3. **约束失败不静默**：未知构件/参数、循环关系、负数尺寸、无落地/无支撑、相机穿模、主体完全出画必须拒绝；修复一次仍失败就不产生候选；不能把错误吞成警告。测试落在 Task 2、3、4。
4. **参考图和视频端能力不确定**：AI 模型不支持看图、Studio 不接受“首尾帧 + guide + 人物图”组合时必须明确失败；不能丢图、不能只送三件套冒充完成。测试/门禁落在 Task 7、10。
5. **2.5D 被误当 3D**：背景板/立牌只用于预演；大角度相机移动的警告与退回体块行为必须可见；人物 `motion` 只做整体平移/转身，不生成骨骼或假动作。测试落在 Task 8、9。

---

## 文件职责图

| 文件 | 责任 |
|---|---|
| `js/scene-standards.js`（新增） | 尺寸基准、调色板、关系词表、场景原型、配额与硬规则标签 |
| `js/scene-components.js`（新增） | 10 个首批构件的参数 schema、默认尺寸、预览包围盒/轮廓；无 DOM |
| `js/scene-plan.js`（新增） | ScenePlan/SceneEdit 校验、关系/相机求解、SceneDoc v3 生成、局部补丁应用、差异摘要、JSON 回答解析 |
| `js/scene-ai.js`（新增） | 场景上下文文本、提示词构造、结构解析、一次修复编排、候选结果返回；模型调用由外部注入 |
| `js/scene-doc.js`（修改） | SceneDoc v3 校验/迁移/boxes 镜像；新增 shape/refs/motion 规则 |
| `js/scene-view.js`（修改） | 预览按候选文档绘制；背景板、立牌与人物走位按时间插值 |
| `js/app.js`（修改） | 场景卡 AI/候选/参考图 UI、上传、事件分发、候选生命周期；把模型调用接进 `scene-ai` |
| `js/engines.js` / `js/workflows.js`（修改） | `scene_ref` 额外原始参考图校验和 payload |
| `backend/scene_document.py`（修改） | SceneDoc v2/v3 镜像校验与归一；v3 新增字段、assets 约束 |
| `backend/scene_export.py` / `backend/server.py` / `backend/media_workspace.py`（修改） | 渲染/导出请求带 assets 的校验、路径白名单、产物 URL；旧接口兼容 |
| `assets/scene_components.py`（新增） | 构件在 Blender 内的展开函数；不访问网络/文件系统 |
| `assets/scene_build.py`（修改） | 消费 SceneDoc v3：构件展开、背景板、立牌、人物走位关键帧；旧 boxes 分支保留 |
| `scripts/portable.py`（修改） | 新前端运行时模块登记 |
| `tests/js/...` `tests/py/...` `tests/e2e/...` | 每个任务先写失败测试，再实现，再回归 |

---

## P0 能力门禁（先于对应实现，未过不改生产行为）

### Gate G0: 参考能力与基线

**Files:**
- Read: `backend/engine_adapters.py`（`chat_director` / `prepare_story_material`）、`backend/server.py`、`js/app.js`、`docs/superpowers/specs/2026-12-18-ai-scene-studio-design.md`

- [ ] **G0.1 Studio 组合参考真实预检**：用一个已有的真实引导视频、首帧、尾帧 PNG 加至少 1 张真实人物图，通过运行中的 Studio `/api/preview-cmd` 发送单镜 `shots` 请求；确认 `ref_items` 可同时含 1 个视频 + N 张图，且不冲突。记录 Studio/Tela 版本、HTTP、`readiness.ready`、`conflicts`、最大图片数。**未通过：Task 10 阻塞并报用户；不得把未验证当已支持。**
- [ ] **G0.2 视觉模型能力真实探测**：用当前提示词模型配置通过 `/prod/ai` 的 `refs` 传 1 张本地测试图 + 一句要求描述图的指令；记录是否支持、返回/错误；不支持时 P2 只能先交付纯文字，图片入口明确提示，不阻塞文字主线。
- [ ] **G0.3 基线记录**：记录当前 `git rev-parse HEAD`、`npm run test:js`、Python unittest、真实 Blender 用例、Canvas E2E 的通过情况；后续每个任务只做目标回归，不写真实用户数据。

> **Gate 规则：** G0.1 通过才允许开始 Task 10；G0.2 不阻断 Task 5（生成/候选）与 Task 7 的文字路径；G0.3 只记录不阻断。

---

## P1 受约束场景核心

### Task 1: SceneDoc v3 骨架与 v2 迁移

**Files:**
- Modify: `js/scene-doc.js`
- Modify: `backend/scene_document.py`
- Modify: `tests/js/scene-doc.test.mjs`, `tests/py/test_scene_document.py`
- Possibly modify existing call sites/tests that assert `version === 2`（只改为 v3 期望，另加旧输入回归）

**Interfaces:**
- `export const SCENE_VERSION = 3`
- `validateSceneDoc(value): { ok: boolean, issues: string[], doc?: SceneDocV3 }`；接受 v2 或 v3，返回归一后的 v3；对非法版本/字段仍返回 `ok:false`
- `sceneDocFromNode(node): SceneDocV3`；旧 `sceneDoc v2`、旧 `boxes` 均迁移；`boxesFromSceneDoc(doc)` 保持
- Python `validate_scene_document(value: object) -> dict[str, Any]`：接受 v2/v3，返回归一化 v3；既有调用继续可用
- v3 此任务只放开 v2 已有 shape；`component`/`billboard`/`motion` 在 Task 2/8/9 追加

**Steps:**
- [ ] 在 `tests/js/scene-doc.test.mjs` 增加：v2 输入归一后 `version===3` 且对象/相机逐字段不变；旧 boxes 节点迁移为 v3；v3 非法版本/非法形状被拒。Python 同步增加 v2→v3、非法版本、布尔冒充数字用例。
- [ ] 运行 `node --test tests/js/scene-doc.test.mjs` 与 `.\.venv\Scripts\python.exe -m unittest tests.py.test_scene_document -v`，确认旧实现红。
- [ ] 实现 v2/v3 归一与迁移；更新所有依赖 `SCENE_VERSION` 的比较和测试；保留 boxes 镜像。
- [ ] 重跑上述命令及 `node --test tests/js/scene-ref.test.mjs tests/js/scene-view.test.mjs`，全绿。
- [ ] `git add js/scene-doc.js backend/scene_document.py tests/js/scene-doc.test.mjs tests/py/test_scene_document.py` 并提交 `feat(scene): upgrade scene documents to v3 with v2 migration`。

### Task 2: 内建规范与参数化构件（JS + Python/Blender）

**Files:**
- Create: `js/scene-standards.js`, `js/scene-components.js`, `assets/scene_components.py`, `tests/js/scene-components.test.mjs`
- Modify: `js/scene-doc.js`, `backend/scene_document.py`, `assets/scene_build.py`, `scripts/portable.py`
- Modify/Create: `tests/py/test_scene_components.py` 或 `tests/py/test_scene_render_blender.py`
- `tests/fixtures/scene-components.json`（共享对的 ID/默认尺寸/参数快照，防止 JS/Python 漂移）

**Interfaces:**
- 导出：
  - `export const SCENE_STANDARDS_VERSION = 1`
  - `SCENE_SIZES`（`person`, `door_w`, `door_h`, `window_sill`, `storey`, `curb`, `bench_seat`, `streetlamp` 等）
  - `SCENE_RELATIONS`（`ground, against, on, left_of, right_of, in_front_of, behind, near, between, aligned_x, aligned_y, same_depth, row, facing`）
  - `SCENE_ARCHETYPES`（`room, street, alley, platform, generic`）与每原型的 zones/必备构件/默认镜头
  - `SCENE_COMPONENTS` + `getSceneComponent(type)` + `normalizeSceneComponent(type, params): { ok, issues, component?, size? }`
- 首批 10 个构件 id：`door, window, stairs, railing, streetlamp, bench, table, tree, roof_gabled, vehicle_simple`
- JS 与 Python 的组件 id/参数/默认尺寸必须与 `tests/fixtures/scene-components.json` 一致
- `scene_doc.validate_scene_document` 接受 `shape:"component"` 且必须有合法 `component:{type,params}`
- Blender `build_component(spec, prefix, collection, materials, index)`（或等价内部函数）返回带命名子物体的 root；`assets/scene_build.py` 调用它

**Steps:**
- [ ] 先写 `tests/js/scene-components.test.mjs`：10 个 id 存在、默认尺寸为正、非法/缺参被拒、fixture 对比一致；`scene-doc` 对合法/非法组件对象校验。
- [ ] 写 Python 单测：fixture 对齐、`validate_scene_document` 的组件校验；写一个真 Blender 小用例构建至少 3 种代表性构件，断言 root/子物体命名、包围盒尺寸误差在容差内、材质存在。
- [ ] 运行 JS/Python 定向测试，确认红。
- [ ] 实现 standards/components、Blender 构件展开、Python 镜像、portable 登记；浏览器预览对 `component` 先按包围盒绘制并保留 shape 标签。
- [ ] 运行 `node --test tests/js/scene-components.test.mjs tests/js/scene-doc.test.mjs`、`.\.venv\Scripts\python.exe -m unittest tests.py.test_scene_document tests.py.test_scene_components -v`、真实 Blender 定向用例；全绿。
- [ ] 提交 `feat(scene): add scene standards and parametric component catalog`。

### Task 3: ScenePlan / SceneEdit 校验、关系求解与差异摘要

**Files:**
- Create: `js/scene-plan.js`, `tests/js/scene-plan.test.mjs`
- Modify: `scripts/portable.py`（登记 `js/scene-plan.js`）

**Interfaces:**
- `validateScenePlan(value): { ok, issues, plan? }`
- `validateSceneEdit(value): { ok, issues, edit? }`
- `compileScenePlan(plan, options: { shot }): { ok, issues, warnings, doc? }`
- `applySceneEdit(baseDoc, edit, options: { shot }): { ok, issues, warnings, doc? }`
- `scenePlanFromAnswer(text): { ok, plan?, issues }` / `sceneEditFromAnswer(text): { ok, edit?, issues }`（容忍代码围栏/前后说明，用平衡 JSON 提取；解析失败返回 `ok:false`）
- `sceneChangeSummary(beforeDoc, afterDoc): string`（按对象增/删/改/相机变化计数）
- solver 采用内建规则，**不能**调用模型/网络；相同输入必须得到相同文档
- `options.shot` 使用现有 `sceneShotForTarget` 产出的 shot；求解器据此拟合相机，结果交给 SceneDoc

**Steps:**
- [ ] 写失败测试覆盖：合法简单 Plan 生成 v3 doc 且对象数/ID 稳定；`ground` 保证底面 z≈0；`left_of/right_of` 满足左右关系；`against` 贴墙偏移；`row` 排列；循环关系/未知关系/未知构件/非法数量/无法落地报 `ok:false`；同一输入两次输出 `JSON.stringify` 相同；相机拟合后 `focus` 对象投影在画幅内；改动一个 `PlannedObject` 只影响依赖它的对象（尽量局部）。
- [ ] 写 SceneEdit 失败测试：只有 `ops` 列出的字段变化；未列出对象 JSON 完全不变；未知 ID/改动不允许的字段拒绝；`add` 需要关系求解；`set_camera` 合法/非法路径；`sceneChangeSummary` 的增删改计数。
- [ ] 运行 `node --test tests/js/scene-plan.test.mjs` 确认红。
- [ ] 实现纯数据模块：严格字段校验 → 原型的默认 zones/必备件 → 关系解析与顺序求解（检测缺失目标/环/冲突）→ 构件/尺寸规范化 → 相机求解 → `validateSceneDoc` 复核。错误带稳定 `code`、`message`、可选 `objectId`。
- [ ] 重跑本文件及 `scene-doc` 测试；全绿后提交 `feat(scene): compile scene plans and edits through a constrained solver`。

---

## P2 AI 布景闭环

### Task 4: AI 编排器（提示词、解析、候选结果、最多一次修复）

**Files:**
- Create: `js/scene-ai.js`, `tests/js/scene-ai.test.mjs`
- Modify: `scripts/portable.py`

**Interfaces:**
- `sceneContextText(input: { scene, story?, target? }): string`：按规格的优先级输出描述、创作方向/角色/场景/分镜、目标提示词/画幅/时长；不含无关画布文本；没有上下文时返回空信号
- 「搭建场景」入口创建/跳转场景时记录 `sourceStoryId`（或既有等价字段）；`sceneContextText` 优先使用它，其次才在画布恰有一张 AI 创作卡时回退
- `scenePlanInstruction(mode)` / `sceneEditInstruction()`（或等价内部常量）：固定 JSON 契约、规范、构件表、禁止项
- `async runSceneAi(args: { mode: "generate"|"revise", instruction, baseDoc?, contextText, refs, shot, ask, maxRepair?:1 }): Promise<{ ok, doc?, summary?, warnings?, attempts, issues?, error? }>`
  - `ask(instruction, text, refs)` 由 `app.js` 注入；返回模型文本；测试用 fake
  - mode `generate` 调 `scenePlanFromAnswer` + `compileScenePlan`；`revise` 调 `sceneEditFromAnswer` + `applySceneEdit`
  - 初次校验失败 → 把结构化 issues 回给模型一次 → 再校验；总调用数 >2 返回失败
  - 只有最终 `validateSceneDoc(doc).ok` 才返回 `ok:true`；任何失败不返回 `doc`
  - `refs` 原样传给 `ask`，不得在解析失败时丢弃或忽略
- 候选结构（app 持有）：`{ kind, doc, summary, warnings, attempts, baseHash }`

**Steps:**
- [ ] 写测试：合法首答一次调用成功，`doc` 是 v3；首答非法/校验失败且二次合法则 `attempts===2` 且第二请求文本包含第一条 issue；两次失败返回 `ok:false` 无 doc；模型路径 `mode:revise` 不改变未列出字段；代码围栏 JSON 可解析；`sceneContextText` 按 `sourceStoryId` 优先级和空上下文测试；refs 在 `ask` 入参中保持原数量。
- [ ] 运行 `node --test tests/js/scene-ai.test.mjs` 确认红。
- [ ] 实现 `scene-ai.js`，提示词由规范/构件表生成而非手写漂移；严格 2 次上限；错误转用户可读中文但不泄露内部路径。
- [ ] 重跑 `scene-ai`、`scene-plan` 测试；提交 `feat(scene): add bounded AI scene planning and revision loop`。

### Task 5: 场景卡 AI 入口、候选预览、应用/放弃与撤销

**Files:**
- Modify: `js/app.js`
- Modify: `tests/e2e/canvas-ui.spec.mjs`（新增场景 AI 区）
- Possibly Modify: `tests/e2e/run.mjs` / mock host routes only if the E2E fixture needs `/prod/ai`

**Interfaces:**
- 模块级内存状态：`const sceneCandidates = new Map();`、`const sceneAiBusy = new Set();`
- 稳定 DOM hooks（测试/验收用）：`.sceneAiBar`、`.sceneAiBusy`、`.sceneCandidateBar`、`.sceneCandidateSummary`、`[data-action="scene-ai-run"]`、`[data-action="scene-ai-reset"]`、`[data-action="scene-candidate-apply"]`、`[data-action="scene-candidate-discard"]`；修改输入 `[data-input="scene-ai-instruction"]`
- 场景预览与编辑读 `sceneCandidates.get(n.id)?.doc || sceneDocFromNode(n)`；候选存在时对象/相机输入禁用
- 新 app helper：`async function askSceneModel(instruction, text, refs)`，与现有 `askDirector` 共用模型配置校验、云端确认、`prod("ai", ...)` 调用（抽共用最小 helper，不改 `askDirector` 现有响应/确认语义）
- 应用候选：`snapshot()` → 校验后写 `n.sceneDoc`、同步 `n.boxes` → 清候选 → `save()` → `draw()`；旧的 `sceneRender` 由现有 `sceneRenderKeyFor` 自动判过期
- 放弃候选：只删候选/恢复 busy；不调用 snapshot、不改 `node.sceneDoc`
- 点「AI 布景」走 `scene-ai-run` 的新生成；原旧 `director.execute("layout")` 仅保留给旧调用/测试，不删除

**Steps:**
- [ ] 在隔离 E2E 节点上拦截 `/prod/ai` 返回固定合法 ScenePlan：点 AI 布景后显示 `AI 候选 · 未应用`，`getNode("sc").sceneDoc` 不变，预览对象数变化；点放弃后预览/文档回原样；再触发一次并点应用，断言 doc 改变、boxes 同步、`undo` 可恢复。
- [ ] 测试候选未决时 `[data-change="scene-field"]` 等编辑控件 disabled；busy 时 AI 按钮 disabled。
- [ ] 测试旧 `sceneRender` 存在时应用候选后 `.sceneRenderState` 显示过期、`scene-attach` disabled；旧渲染文件仍在。
- [ ] 运行 E2E 定向用例确认红，然后实现候选 map/UI/handlers；`draw()`/`paintScene()` 统一读候选 doc。
- [ ] 重跑 `node --test tests/js/*.test.mjs`（至少 scene 相关）与 `node tests/e2e/run.mjs` 的场景用例；提交 `feat(scene): preview and apply AI scene candidates`。

### Task 6: 自然语言局部修改与重新搭建

**Files:**
- Modify: `js/app.js`, `js/scene-ai.js` if needed
- Modify: `tests/e2e/canvas-ui.spec.mjs`, `tests/js/scene-ai.test.mjs`

**Interfaces:**
- 场景卡新增「告诉 AI 怎么改」输入框 + 修改按钮（`data-action="scene-ai-revise"`）和「重新搭一版」（`data-action="scene-ai-reset"`）
- 修改模式以未决候选为底稿（若有），否则 `sceneDocFromNode(n)`；重新搭建一律 `generate`，提示「会生成整场候选，应用前不替换」
- 修改后若有未决候选则替换候选（不是套多层），仍先预览

**Steps:**
- [ ] E2E：先应用一个场景，再手工改对象 A 的名称/位置；拦截 AI 返回只 update 对象 B 的 SceneEdit；点修改后应用，断言 A 手工字段完全保留、B 按补丁变。再测存在候选时输入「左边楼再高一点」修改候选而不改已应用 doc。
- [ ] E2E：「重新搭一版」后预览整场变化、应用前 `sceneDoc` 不变；放弃后原样。
- [ ] 验证无指令时不发请求；修改请求的 `refs` 与上下文仍带齐。
- [ ] 运行 E2E 定向；实现缺失部分后重跑；提交 `feat(scene): revise staged scenes without overwriting manual edits`。

### Task 7: 参考图选择/上传、视觉通道与场景引用同步

**Files:**
- Modify: `js/app.js`
- Modify: `js/scene-doc.js` / `backend/scene_document.py`（`references` 字段校验）
- Modify: `tests/e2e/canvas-ui.spec.mjs`, `tests/js/scene-doc.test.mjs`, `tests/py/test_scene_document.py`

**Interfaces:**
- 参考图由 `file` 节点表达：`sceneRefOwner: sceneId`, `sceneRefKind: "scene"|"character"|"sketch"`, `sceneRefLabel`（角色名/显示名）, `sceneRefSend: boolean`；这些节点不设置旧 `sceneOwner`/`sceneRole`（与渲染产物区分）
- `sceneDoc.references: [{ id, kind, label, fileNodeId, sendToVideo }]`；更新参考图时由 app 的 `syncSceneRefs(n)` 从 file 节点单向生成并写回 `n.sceneDoc`（先 snapshot）；没有引用时省略该字段
- `sceneRefNodesOf(n)` 只取 `sceneRefOwner===n.id` 的图片 file 节点；上传用现有 `upload()`（得到 path/url）后创建/更新 file 节点；从画布已有 file 节点选时不复制文件
- 上限：scene≤1、sketch≤1、character≤6、人物≤3，总视觉帧 ≤12；超出提示并不发送
- `askSceneModel(instruction, text, refs)` 的 refs：`[{ path, note }]`，note 带角色/场景/草图标签；复用 `/prod/ai` 的 `refs`，并保留现有云端确认
- `sendToVideo`：character 默认 true；scene 按“美术参考”勾选；sketch 默认 false

**Steps:**
- [ ] JS/Python 单测：`references` 合法类型/ID/上限；缺 `fileNodeId`/未知 kind 拒绝；旧 v3 无 references 仍合法。
- [ ] E2E：页面点击上传（mock `/t/api/upload`）后出现参考行/file 节点，`syncSceneRefs` 写回 doc；删除/改角色名/切换送视频后 `sceneDoc.references` 正确；候选未决时参考区禁用。
- [ ] E2E/fake `/prod/ai`：mock 服务断言请求 JSON 的 `refs` 数量/note 与界面一致；模拟 400/“不支持图片”返回时场景卡显示明确错误、不生成候选；纯文字（无图）请求 `refs` 为空仍可跑。
- [ ] 运行 `scene-doc`、`test_scene_document`、E2E 参考图用例；提交 `feat(scene): attach reference images to scene AI and documents`。

---

## P3 2.5D、人物走位与视频桥接

### Task 8: 背景板与人物立牌（浏览器预览 + Blender + 服务端资源校验）

**Files:**
- Modify: `js/scene-doc.js`, `js/scene-view.js`, `js/app.js`（参考区/预览调用）
- Create: `assets/scene_media.py`（如需专门的图片板助手）或修改 `assets/scene_build.py`
- Modify: `backend/scene_document.py`, `backend/scene_export.py`, `backend/server.py`, `backend/media_workspace.py`
- Modify tests: `tests/js/scene-view.test.mjs`, `tests/js/scene-doc.test.mjs`, `tests/py/test_scene_document.py`, `tests/py/test_canvas_host.py`, `tests/py/test_scene_render_blender.py`, E2E

**Interfaces:**
- SceneDoc v3 新增：`backplate: { refId }`；`shape:"billboard"` 对象须 `role:"mannequin"`、`imageRef` 指向 `references` 中 kind=character 的 ref；仍占用人物上限 3
- `validate_scene_document(value, assets: dict[str, dict] | None = None)`：有 `references`/`backplate`/`imageRef` 时必须给 assets；每项 `{path,url}` 校验为允许目录内真实图片；未知 refId 拒绝
- `/prod/scene/render` 与 `/prod/scene/export` 接受 payload `assets`（`{refId:{path}}`）；只传场景实际引用的 ref，不能任意多传；返回既有结构不变
- `paintSceneCanvas(canvas, doc, t, options?: { assets?: Map<refId,{url}> })`：背景板/立牌按现有投影近似绘制；图像加载失败退回轮廓占位
- Blender builder：有 `backplate` 时生成按相机覆盖的背景图板（或相机背景图，具体实现二选一并写进测试）；有 billboard 时生成面向相机/带 alpha 的图片板，透明 PNG 保留 alpha；不改写用户文件
- 相机大幅移动与背景板冲突时给 `warnings`；检验/UI 不把它称为 3D 重建

**Steps:**
- [ ] 写 JS：v3 文档合法/非法 billboard、ref、backplate；paint 不抛错且 canvas 非空；无图时回落。
- [ ] 写 Python：assets 缺/多/不存在的 refId、路径越界/symlink/非图像拒绝；server 只把合法 assets 传给 exporter。
- [ ] 写真实 Blender 用例：用临时小 PNG 作为 scene ref + character ref，构建带背景板和立牌的场景，渲染首帧成功非空、图像被引用/材质存在；不真实依赖用户素材。
- [ ] 运行定向测试确认红→实现→重跑 JS/Python/Blender；提交 `feat(scene): support image backplates and character billboards`。

### Task 9: 人物整体走位（起点/终点关键帧）

**Files:**
- Modify: `js/scene-doc.js`, `js/scene-plan.js`, `js/scene-view.js`, `js/app.js`, `backend/scene_document.py`, `assets/scene_build.py`
- Modify tests: `tests/js/scene-doc.test.mjs`, `scene-plan.test.mjs`, `scene-view.test.mjs`, `tests/py/test_scene_document.py`, `tests/py/test_scene_render_blender.py`, E2E

**Interfaces:**
- SceneObjectV3 可选 `motion: { start:{center:[x,y,z], yaw:number}, end:{center:[x,y,z], yaw:number}, easing:"linear"|"ease_in_out" }`，仅 `role === "mannequin"`（含 billboard）
- `scenePoseAt(doc, t)` 或等价纯函数返回 t 时刻人物中心/yaw（沿用 scene-doc 的 `easeSceneTime`）；`paintSceneCanvas` 用它；相机与人物走位共用相同缓动公式
- `assets/scene_build.py` 对有人物 motion 的 root 插帧位置与 z 旋转；首帧=start，尾帧=end，中间仅整体平移/转；无 motion 保持现状
- solver 将 PlannedObject.motion 解成合法 start/end；SceneEdit `set_motion` 修改单个对象
- 校验：仅 mannequin 可设；start/end 落地/界内/首尾在取景；中段不与静态实体严重穿插（至少 5 个采样点）；违背给 error
- UI：选中 mannequin 时增加「走位起点/终点」坐标+yaw 字段（不强制使用）；与旧字段同风格，候选未决时禁用

**Steps:**
- [ ] 写 JS/Python 校验失败测试（给 box 设 motion、缺字段、越界、非法 easing）；view 插值测试；solver 生成 motion 测试。
- [ ] 写真实 Blender 小场景（1 个带 start/end 的 mannequin）：渲染首/尾帧并验证包围盒中心不同、中间帧在两者之间；ffprobe 帧率/时长不变。
- [ ] 运行定向测试红→实现→重跑；E2E 编辑走位字段后应用/预览/旧渲染过期；提交 `feat(scene): animate character blocking with start and end poses`。

### Task 10: 目标视频 `scene_ref` 接收原始人物/场景参考图

**Precondition:** Gate G0.1 已通过并记录（未通过：本任务不做，保持旧 `scene_ref` 行为；在最终报告写明阻塞项）。

**Files:**
- Modify: `js/engines.js`, `js/workflows.js`, `js/app.js`（`attachSceneReference` 与状态展示）
- Modify tests: `tests/js/scene-ref.test.mjs`, `tests/js/workflows.test.mjs`, `tests/e2e/canvas-ui.spec.mjs`
- Update docs: `README.md`, `CHANGELOG.md`, 必要时的设计规格验证记录

**Interfaces:**
- `scene_ref` 额外允许：链接到目标视频且 `sceneRefOwner === sceneId`、`sceneRefKind ∈ {"character","scene"}`、`sceneRefSend === true` 的图片 file 节点；其他类型/其他场景/未勾选/非图片仍拒绝
- `attachSceneReference(n)`：在原有三类渲染节点之外，把当前场景中 `sendToVideo` 的 character/scene 引用节点连到目标视频；清掉同一场景旧的 sceneRef 输入节点，保留用户手工 prompt 与其他引用（其他引用由校验提示断开）
- `studioAdapter.buildInput`：`p.ref_items = [guide.path, ...sceneExtraRefs.map(r=>r.path)]`（guide 在前，人物/场景原图在后）；`first_frame`/`last_frame`/`prompt`/`shots` 语义不变
- `studioAdapter.validate`：三类场景渲染节点齐全且角色唯一；额外引用只接受上一接口的合法集合；人物图按 `sceneRefLabel` 分组至少 1 张；总图数不超 G0.1 记录的上限；提示词节点仍必需；时长 1–30s
- `workflows.js` 中 `scene_ref` 的 `accepts` 文案更新为“首尾帧 + guide + 原始人物/场景参考图”

**Steps:**
- [ ] 写测试：合法场景+人物图 → payload 的 `ref_items` 顺序/数量正确；缺人物图引用的目标视频仍可用旧三件套；额外普通图片/音频/其他场景的引用被拒绝；未发送的 sketch 不进入 payload；切换工作流/保留 prompt 的旧回归通过；`attachSceneReference` 添加/替换引用不重复。
- [ ] 运行 `node --test tests/js/scene-ref.test.mjs tests/js/workflows.test.mjs` 确认红；实现；再跑全量 JS。
- [ ] 真实编排验收：用隔离 CanvasHost 的真实 `/prod/scene/render` 产出样式 + 通过 G0.1 的真实 `/api/preview-cmd` 发送带原始人物图的请求，记录 HTTP/readiness/conflicts；不实际提交耗显存生成。
- [ ] 更新 README/CHANGELOG；提交 `feat(scene): pass original character art through scene reference videos`。

---

## 收尾验证（全部任务完成后）

- [ ] `npm run build`、`npm run lint`、`npm run typecheck`。
- [ ] `npm run test:js` 全量通过（覆盖新增 modules）。
- [ ] `.\.venv\Scripts\python.exe -m unittest discover -s tests/py -v` 全量通过；真实 Blender 用例实跑通过（未安装 Blender 时按既有约定显式 skip，不得伪装 PASS）。
- [ ] `node tests/e2e/run.mjs` 与 `node tests/legacy/resize-test.cjs --mock` 全量通过；新增场景 AI 用例在隔离画布中跑。
- [ ] 真实隔离 CanvasHost：`/prod/scene/render` 生成 v3 构件/候选场景，首尾/guide 可读；实际 Studio 预检带人物图通过（按 G0.1 证据）。
- [ ] 运行数据哈希/隔离检查：不写真实 `prompt-templates.json`、`library-links.json`、`libraries.json`、`.asset-lifecycle.json`；仅动新增代码/测试/文档。
- [ ] 重启宿主后核对 `/canvas/identity` 双端口同一构建（真实环境验证时）；文档与变更记录同步。
- [ ] 代码审查：新增函数/类型/字段名在 JS/Python/测试间一致；保留 v2 与 boxes 路径；没有未登记的运行时模块。

---

## P4（本计划不展开）

**CC0 本地资产库**：等 P3 验收后另出计划。届时定义 `scene_library_manifest`（id/name/file/license/source/sha256/bbox/anchor/faces/tags）、本地白名单目录、导入校验和 `shape:"asset"` 的 Blender 追加；不得在未核对授权/哈希前自动下载或引入外部资产。
