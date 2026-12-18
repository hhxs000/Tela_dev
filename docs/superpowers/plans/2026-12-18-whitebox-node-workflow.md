# TelaCanvas 白模节点工作流实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 TelaCanvas 中把白模一键出片拆成可连线、可单步重跑、可换素材的“白模建模 → Tela 图片彩色定妆 → Tela 视频 FL2VA”节点流程，同时保留一键快捷入口，并让默认成片稳定脱离灰白素模外观。

**Architecture:** 后端只把现有白模服务拆出“仅建模”任务；默认配方的图片/视频仍由现有 Studio 适配器和本机模型执行。前端新增白模节点适配器、附属产物端口和可恢复的配方编排器；一键表单在后台创建独立节点图，不切走当前画布。下游连线固定到不可变产物 ID，上游重跑只产生新版本。

**Tech Stack:** Python 3.12、aiohttp、现有 `WhiteboxStore/Brain/BlenderWorker`、Studio 17860 本机模型、TelaCanvas 原生 ESM JS、现有 `BoardStore`/`persistence`/`job-lifecycle`/`engines`、Pillow/ffmpeg/ffprobe。无新增依赖。

**Spec:** `docs/superpowers/specs/2026-12-18-whitebox-node-workflow-design.md`

## Global Constraints

- 基线 `D:\Tela\TelaCanvas` 分支 `integration/three-repos-20261216`、提交 `38b5291`；先读规格全文。未确认的决策不得倒退。
- 默认正式成片必须无灰模/素模人偶外观；失败必须停在真实阶段，不能用旧灰模 inpaint 冒充成功。颜色门禁只判颜色/真人实拍，不承诺无局部瑕疵。
- 建模是单节点，内部 author/build/render/review 不拆给用户；输出 `first/mid/last/guide/blend` 五个有类型的端口。
- 默认彩链只取 `first`：H3 Image 局部重绘出彩色定妆图，再由 FL2VA 从这张彩色首帧续演；不连接 `guide/mid/last` 进默认成片。三张独立彩化不默认拼首尾帧。
- 复用现有 `Tela 图片`/`Tela 视频` 节点和现有模型；不买服务、不下载模型、不改通用节点对他人的默认行为。
- 手动节点只手动运行；版本不可变、下游固定引用。一键自动串行是用户点“一键生成”的显式配方，不是连线自动触发。
- 默认配方真机已验证的基础值：彩色图 640×352、`image_submode:inpaint`、`denoise:0.95`、6 步、cfg 1.0、lora/sampler auto、seed 42、约 21–24 秒；视频 `fl2va`、640×352、24fps、原生 124 帧/5.167 秒、约 101 秒；交付副本裁到 120 帧/5.000 秒、无音轨。所有阶段串行，禁止同机并发抢显存。
- 产出放 gitignored `whitebox/`；不得移回 `场景/`（会被 AssetLifecycle sweep）。所有新增运行时文件同时进 `scripts/portable.py` RUNTIME。不得把 API key、原始配置、任意宿主路径暴露进响应/提示词/日志。
- 旧 `/prod/whitebox/jobs`、`submit_generation`、旧历史和 `.blend` 回流保持可用；新快捷任务只走新节点引擎。
- TDD：每任务先写失败断言再实现；小步局部提交；真实模型失败不得以 mock 绿灯冒充。各任务命令从仓库根 `D:\Tela\TelaCanvas` 运行，Python 用 `.venv\Scripts\python.exe -B`，JS 用 `node --test`。

## Review Focus

1. **刷新/重复点击/提交响应丢失**：一键配方、适配器提交、轮询完成钩子都可能重入；同一个阶段只能创建一个服务任务，不能重复扣 GPU 时间或重复运行。
2. **上游重跑或失败时下游仍有效**：下游连的是旧 artifact ID，不能因上游 `currentRunId` 变了就悄悄换素材、删旧产物或让旧成片失效；只有显式更新/重跑才变。
3. **产物端口的悬空引用/删除/复制/旧存档**：删除建模节点、复制节点/画布、导入旧备份、产物路径暂失时，不能让连线指向不可解析的幽灵或把 artifact 当普通生成节点；应保留合法引用或给出可见缺失提示。
4. **路径、类型与边界输入**：中文/空格路径、`.blend`、带 `..` 或越界 `refPaths`、超过 9 图、视频当图片、空提示、模型输出禁用灰模词，都必须得到准确拒绝/失败而不是静默乱连。
5. **通过门禁的产物与交付不一致**：门禁检查的必须是即将交付的静帧/视频；失败时不得进入下一阶段；FL2VA 原生 5.167 秒、无音轨裁剪须以探针为准，裁剪失败不能显示成功。

---

### Task 1: 后端仅建模任务与受控参考路径

**Files:**
- Modify: `backend/whitebox_store.py`（如需在创建任务时记录 pipeline）
- Modify: `backend/whitebox_service.py`
- Modify: `backend/whitebox_api.py`
- Modify: `backend/server.py`（给 API 注入受控媒体解析器）
- Modify: `backend/job_receipts.py`（把新提交路由纳入回执）
- Test: Create `tests/py/test_whitebox_modeling.py`; Update `tests/py/test_whitebox_api.py` only where constructor/route fixtures need it.

**Interfaces:**

- `WhiteboxService.submit_modeling(payload: dict) -> dict`；接受与旧生成相同的 `description/refAssetIds/aspect` 或 `blendAssetId`，创建 `pipeline:"modeling"` 的任务并按单线程队列运行。
- `WhiteboxService.run_modeling_job(job_id: str) -> None`：仅处理 `queued` 且 `pipeline == "modeling"`；成功条件是既有建模循环返回 accepted attempt，然后写 `status:"succeeded", stage:"done"`，**不调用 `_finish_video` / `video.generate`**。
- `WhiteboxService.list_modeling(limit: int = 50) -> list[dict]`；旧 `list(limit)` 保持只返回 legacy shot 任务，避免新任务混进旧历史。
- `WhiteboxApi(service, *, resolve_media: Callable[[str], str] | None = None)`；`server._get_whitebox_api()` 传 `resolve_media=self.workspace.stage_media`。`POST /prod/whitebox/model-jobs` 把 `refPaths` 逐张交给该解析器，读取解析后的文件并 `service.add_asset`，最多 9 张；`refAssetIds` 原样支持。不得直接信任请求里的任意本地路径。
- `GET /prod/whitebox/model-jobs/{id}` 返回 `public_job(service.get(id), service=...)`；`POST /prod/whitebox/model-jobs/{id}/cancel` 复用取消语义。响应中的 `outputs` 为 §6.2 的结构，包含可用 `path/url`；既有 `artifacts` URL 字典保持不变。
- `GET /prod/whitebox/asset-file/{assetId}` 可读已登记白模素材；`POST /prod/whitebox/assets` 响应保留 `asset` 并增 `path`、`url`，旧 `asset.id` 用法不破。
- `job_receipts.SUBMIT_ROUTE` 接受 `/prod/whitebox/model-jobs`（`fullmatch`）；相同 `X-Tela-Submission` 只登记一次，未知/冲突按现有回执语义。

**Steps:**
- [ ] 写失败测试：fake brain/blender 成功时建模任务 `succeeded/done` 且 `video` 从未被调用；生成、导入、首轮返工后通过、最终失败、取消、重启中断各断言状态/`attempts` 保留；旧 `submit_generation` 仍会进入视频阶段（回归）。
- [ ] 写接口测试：POST model-jobs 的完整任务、GET 轮询、cancel、输出 `outputs` 的 `path` 落在该 job 内且 `url` 可 GET、上传返回 `path/url`；非法 job、越界 relative 均 404；`refPaths` 非法/超过 9 张/不存在返回 400，合法路径通过注入解析器登记；带合法 `X-Tela-Submission` 重放不创建第二个任务。
- [ ] 先只加路由/空方法跑上述测试确认失败；实现时给 `WhiteboxStore.create_job` 默认 `pipeline="shot"`，旧数据缺字段按 shot；现有 `run_job` 的 shot 分支不改语义，新 `run_modeling_job` 只共享 `_run_generation/_run_import/_finalize_*`。
- [ ] 运行 `.venv\Scripts\python.exe -B -m unittest tests.py.test_whitebox_modeling tests.py.test_whitebox_api tests.py.test_whitebox_service tests.py.test_job_receipts -v`，全部通过。
- [ ] `git diff --check`，提交：`git add backend tests/py && git commit -m "feat(whitebox): add modeling-only jobs for graph nodes"`。

---

### Task 2: 下游提示词、彩色复核与 5 秒交付副本

**Files:**
- Modify: `backend/whitebox_brain.py`
- Create: `backend/whitebox_color.py`
- Modify: `backend/whitebox_api.py`（三个新方法路由）
- Test: Create `tests/py/test_whitebox_color.py`; Update `tests/py/test_whitebox_brain.py`.

**Interfaces:**

- `WhiteboxBrain.plan_visuals(description: str, reference_paths: list[Path]) -> dict` 返回 `{"color_prompt": str, "video_prompt": str, "raw": str}`。系统只给原始描述+原始参考图；输出限 1..1800 字；`color_prompt` 必须正向写彩色真人实拍、可见发型/服装/配饰/实景，`video_prompt` 写从彩色首帧继续的动作/镜头/一致性。两字段不得命中 `白模|灰模|素模|网格分面|未完成.{0,4}3D|素模人偶`；不读取作者 summary。
- `WhiteboxBrain.review_color(images: list[Path], *, kind: "still" | "clip") -> dict` 返回 `{"verdict":"pass"|"fail","issues":[str],"raw":str}`。只以“彩色真人实拍/真实材质，而非灰模/分面人偶/3D 预览”为硬标准；局部姿态问题列 issues/warning，不被当成灰模但需在结果中可见。`mode="off"` 调用（沿用现有 deepseek 预算策略）。
- `backend/whitebox_color.py`（纯/工具层，不导入 aiohttp）：
  - `color_metrics(path: Path) -> dict`：只做诊断（平均饱和度/低饱和占比等），不是拒绝依据。
  - `sample_video_frames(path: Path, out_dir: Path, frames: tuple[int, int, int] = (0, 60, 119)) -> list[Path]`：用现有 ffmpeg/probe，动态尾帧不能超过实际帧数；失败抛明确异常。
  - `trim_to_delivery(source: Path, target: Path, *, frames: int = 120, fps: float = 24.0) -> dict`：用 ffmpeg 重新编码成首 120 帧、无音轨、原分辨率的 H.264/yuv420p；原子落盘，ffprobe 复核 `nb_frames==120` 且 `duration` 在 4.99..5.01；无音轨（有则去除后复检）；不覆盖 source。
- HTTP：`POST /prod/whitebox/model-jobs/{id}/visual-plan`（成功 job 才有，缓存进任务不重复收费）；`POST /prod/whitebox/color-review` `{kind,path}`；`POST /prod/whitebox/finalize` `{path,key}`。API 用注入的 resolver 校验输入路径；finalize 的 `key` 白名单 `^[A-Za-z0-9_-]{1,80}$`，写入 `whitebox/exports/<key>/final.mp4`，返回 `{path,url,width,height,fps,frames,seconds,hasAudio}`。不得将 `/color-review` 的原始 `raw` 或密钥回给浏览器。

**Steps:**
- [ ] 写失败测试：`visual_plan_from_text/review_color_from_text` 合法/非法 JSON；提示词含禁用外观词或为空时拒绝；`plan_visuals` 发给 fake request 的消息含原描述与参考图、不含旧 summary；`color_metrics` 对已知灰模/彩色样本只作数值不对 verdict；抽帧数量/索引；裁剪后 probe 为 120 帧/5s/无音轨、source 哈希不变；非法 key/路径拒绝。
- [ ] 集成端点测试：visual-plan 调 fake brain 并缓存；颜色 review pass/fail/失败状态；finalize 返回可 GET URL 且文件在 exports/key。确认缺失文件/空解析结果给可读错误，不返回成功。
- [ ] 实现解析常量/方法，先跑定向测试见失败；实现纯函数与路由；调用现有 brain `_chat/_user_content`，不新增客户端或依赖。
- [ ] 全跑 `tests.py.test_whitebox_color tests.py.test_whitebox_brain tests.py.test_whitebox_api -v`；`git diff --check`；提交：`git add backend tests/py && git commit -m "feat(whitebox): add color planning, review and delivery trim"`。

---

### Task 3: 产物端口与不可变版本图基础

**Files:**
- Create: `js/whitebox-graph.js`
- Modify: `js/board-graph.js`
- Modify: `js/persistence.js`
- Test: Create `tests/js/whitebox-graph.test.mjs`; Update archive-related tests as needed.

**Interfaces:**

- `board-graph.js`：`NODE_NAMES.whitebox = "白模建模"`、相应 glyph；`createNode("whitebox", …)` 返回 `p:{aspect:"16:9"}`、`whitebox:{currentRunId:"",runs:[]}`；导出 `findBoardEntry(board,id)`，先查 `nodes` 再查 `board.artifacts`，找不到 undefined。`canConnect`/`toggleConnection` 用该函数解析来源；`fileTitle` 识别 `.blend` 为“Blender 工程”（不误当图片）。
- `whitebox-graph.js`（DOM-free）：
  - `WHITEBOX_ROLES = ["first","mid","last","guide","blend"]`；`WHITEBOX_ROLE_LABELS`；`isWhiteboxNode(n)`；`isWhiteboxArtifact(x)`；`whiteboxArtifacts(board,nodeId?)` 返回本节点产物按角色顺序；`artifactRecordId(jobId, role) -> "wba_<jobSuffix>_<role>"`。
  - `materializeWhiteboxRun(board, node, job) -> {run, addedArtifacts:int}`。仅接受 `job.pipeline==="modeling"` 且 `job.status==="succeeded"` 且有 `outputs.first/mid/last/guide/blend`；给每个输出写一条 `board.artifacts` 记录（见下），run 存 `{jobId,ordinal,summary,attempt,finishedAt,artifactIds}`，把 `whitebox.currentRunId=job.id`。同一 job 重复调用不重复加 artifact，不覆盖旧记录；不删除任何其他 run；失败返回 null 不修改。
  - artifact 记录形状：`{id, k:"file", artifact:true, role, sourceNodeId, jobId, versionOrdinal, path, url, name, mime, width?, height?, frames?, seconds?}`（可带 `bytes`）。纯素材视图无 `job/busy/completed`，`isGen/isPic` 对其行为正确。
  - `staleWhiteboxLinks(board,target) -> [{artifactId, parentId, role, currentArtifactId}]`：仅针对 target.links 中能解析的 artifact；父节点 `whitebox.currentRunId` 与 artifact.jobId 不同则列出。`updateWhiteboxLinks(board,target) -> int`：逐个替换为当前 run 同角色 artifact ID，去重；若 target 已有结果（`completed || url || path`）则设置 `target.inputDirty=true`。不自动启动任务、不删旧结果/上游产物。`inputDirty` 只能在目标节点一次新的**成功完成**后由完成钩子清除；失败/取消不得清除。
  - `removeWhiteboxNodeArtifacts(board,nodeId)` 返回从 `board.artifacts` 移除的 IDs；`target.links` 清理由现有 removeNodes 扩展集成。`clearWhiteboxNodeRunState(node)` 给重复节点用。
- `BoardStore.getNode(id,board)` 改为 `findBoardEntry(board,id)`；`normalizeBoardArchive` 的 known 集合包含合法 artifact ID 并保证 `artifacts` 是数组（缺省 `[]`，旧档案无需显式新增也兼容）；指向未知 ID 的 links 仍剥离，产物记录保留未知字段。

**Steps:**
- [ ] 写失败纯测试：五个角色的 ID 稳定/唯一；首次 materialize 加 5 产物并设 current，重复调用幂等；新 job 更新 current 且旧 artifacts/links 仍在；状态未成功不产记录；解析 artifact 后 `isPic/isGen` 正确；旧节点的父 ID 不会替代 artifact ID。
- [ ] 写失败图/存档测试：旧存档加载后无 artifacts 仍可用；节点-产物 links 经过 normalize 保留；悬空仍清理；产物 path 被媒体路径收集；remove 只清指定节点端口，其他保留；复制节点定义不带 run；复制画布保留其媒体和 links；更新提示返回 stale 列表，显式更新后目标 links 换新 ID 且旧下游结果字段未变。
- [ ] 跑 `node --test tests/js/whitebox-graph.test.mjs` 和相关 persistence/graph 测试确认失败；实现纯模块并更新 board-graph/persistence。不要在此任务改 DOM/请求。
- [ ] 跑定向 + `node --test tests/js/*.test.mjs`（既有测试不得回归）；提交：`git add js/whitebox-graph.js js/board-graph.js js/persistence.js tests/js && git commit -m "feat(canvas): add typed whitebox artifact ports"`。

---

### Task 4: `whitebox` 适配器与单节点真实运行入口

**Files:**
- Create: `js/whitebox-engine.js`
- Modify: `js/engines.js`, `js/job-lifecycle.js`（仅查找/完成钩子需要）、`js/app.js`
- Test: Create `tests/js/whitebox-engine.test.mjs`; extend relevant job-lifecycle tests.

**Interfaces:**

- `export const whiteboxAdapter`：`matches(kind) => kind === "whitebox"`；在 `engines.js` 注册到 `ENGINE_ADAPTERS`，不改 Studio/Mie/seedvr 适配器语义。`getAdapter("whitebox")===whiteboxAdapter`。
- `buildInput(node,getNode)`：取 `node.links` 的文本节点 `text`（`normalizePromptTags`，换行连接去重）为 `description`；图片文件/产物用 `path` 组成 `refPaths`；若 `node.p.blendAssetId` 或连接了带 `wbAssetId` 的 blend 则返回 import payload。其他类型不能当参考，保留给 `validate` 报错。
- `validate(node,payload,getNode)`：生成必须非空 description；参考仅图片且 ≤9，路径非空；import 必须 blendAssetId（description 可缺并补“导入 .blend 白模”）；`.blend`/视频/音频不能进 refPaths；错误文案指出应接什么。
- `submit(node,payload,ctx)`：`const job = await ctx.submitJob("/prod/whitebox/model-jobs", payload); return {job,current:null};`。走现有 `startSubmission` 的 `X-Tela-Submission` 回执；不调用 `/t/api/preview-cmd`、不调用 Studio 压力提示、不调用 `/prod/whitebox/jobs` 旧管线或 `retry-video`。
- `cancel(node,ctx)`：仅当 `node.job` 仍一致时 POST `/prod/whitebox/model-jobs/{job}/cancel`。`poll(node,ctx)`：GET 任务；`queued/running` → running（text 取最新 event.message 或中文阶段名、queued、可给 elapsed）；`succeeded` → `{status:"done", result:job, elapsedSec}`；`failed` → error 带 `job.error`；`cancelled` → `{status:"error",cancelled:true}`。不把“渲染技术通过”当模型任务整体成功以外的状态。
- `js/job-lifecycle.js` 的 `runNode` 用能解析 artifact 的查找器（由 app port 提供或 `findBoardEntry`）；在 `pollNode` 的 done 分支继续调用 `ports.onNodeCompleted(board,n)`，让 app 的完成钩子 `materializeWhiteboxRun(board,n,n.result)`（幂等）；对带 `inputDirty` 的节点只在成功完成时清除，失败/取消分支不动它。`on init/reload` 对所有 board 的建模节点以已存 `n.result` 重新执行同一幂等固化，随后重画/保存。
- 建模节点 `isGen` 为 true，运行按钮/取消/状态沿用现有 job lifecycle；不自动触发通过 artifact ID 连到下游的节点（`children` 按正常节点 ID 查找天然不包含它们）。

**Steps:**
- [ ] 写失败测试：adapter 匹配/注册；入参拼接文本+图片、空输入、9 张上限、视频/.blend 拒绝、import；mock `submitJob` 返回 job；mock poll 的 queued/running/succeeded/failed/cancelled 映射，错误包含 job.error；取消只匹配当前 job；回执请求带 token（如现有生命周期测试可观察）。
- [ ] 写 job-lifecycle/集成测试：runNode 通过 adapter 提交并在 poll done 后设置节点 completed/result，再让 fake board 的 artifacts/runs 固化；重复完成回调不重复；重连已 done job 不重复提交；建模未完成时下游无法生成。
- [ ] 跑 `node --test tests/js/whitebox-engine.test.mjs tests/js/job-lifecycle*.test.mjs` 确认失败；实现 adapter 与 app 接线。需要把 `getAdapter` 导入/注册处同步；若 job-lifecycle 的 local-pressure 分支误拦 whitebox，显式豁免并加测试。
- [ ] 跑全部 JS 单测回归；提交：`git add js tests/js && git commit -m "feat(canvas): run whitebox modeling as a native node"`。

---

### Task 5: 建模卡片、五类产物端口、拖线与失效更新交互

**Files:**
- Modify: `js/app.js`（`cardHtml` 分支、draw、pointerdown/out、nodeMenu/placeNode、remove/duplicate、action）
- Modify: `js/wires.js`
- Modify: `js/board-graph.js` / `js/job-lifecycle.js` 必要的 remove/child 查找
- Modify: `styles/whitebox.css`（端口、版本、失效/更新按钮；不新开无谓样式文件）
- Test: Create `tests/js/whitebox-node-ui.test.mjs`（可测试 HTML 片段生成/纯辅助）；扩充 `tests/e2e` 或新增定向浏览器用例。

**Interfaces / DOM:**

- `cardHtml` 在 `k==="whitebox"` 时走专用卡片：`article#<nodeId>` 保持 `.gen.whitebox`、拖拽带/运行按钮/状态容器；不套用视频的图片输出或空媒体文案。卡片显示最近/当前 run 的说明/错误/版本号（如“版本 2/2”）与 `badge`。生成成功后调用 `whiteboxArtifacts(board,node.id)` 渲出五行输出，每行含：
  - `[data-wb-port="<artifact.id>"]` 的可见元素（图像缩略图/视频 poster/工程图标、标签、`title` 显示地址/类型；仅图片/视频可拖，blend 只下载）。每个产物元素带唯一 DOM id 或可供线端点测量的位置；产物不是 `<button>`，避免被普通交互控件过滤提前截断 pointerdown。
  - 下载链接（使用 artifact.url，`.blend` 用 `download`），没有文件/路径异常时显示缺失而非假缩略图。
- 拖线：`pointerdown` 对 `[data-wb-port]` 优先于按钮/输入过滤，得到 artifact；`temp.n` 为产物视图，`selectNodes([父节点.id])`；它作为来源进入既有 `nodeMenu/placeNode/pointerup` 的 `toggleConnection`。`wires.render` 对产物解析其 owner（sourceNodeId）的卡片，用同一 `portOffset` 机制把线从 owner 右边对应端口行连到 target；普通节点/普通连线路径保持原行为。`target.port` 不用于多个产物；每条 `target.links` 中 artifact ID 自己决定端点。
- `connectionRule`：artifact 作为 sources 时按 k/file 及 role 判定；`blend` 拒绝连线并明确“仅可下载/导入”；图片/视频可接对应目标（如 Tela 图片局部重绘、Tela 视频对应工作流、SeedVR/剪辑等按现有规则），非法目标给既有人类可读理由。不得形成回路的通用检查仍有效。
- 目标卡片（任何连到 artifact 的普通节点）在 `draw` 显示 `staleWhiteboxLinks` 的提示和“使用最新版本”按钮；点击调用 `updateWhiteboxLinks`、保存、重画但不自动运行。若 `target.inputDirty` 为真，在旧结果旁显示“输入已更新，旧结果未重跑”，直到成功完成的新结果写入；中途失败/取消仍保留提示，不能因 `finishedAt` 被失败更新而误清除。
- 删除/复制：`removeNodes` 删除建模节点时移除其 artifacts，并从所有节点 links 剔除这些 ID；不删磁盘任务。`duplicateNode` 清理新节点的 job/result/current/whitebox runs（定义复制，不共享运行状态），不复制 artifacts。`removeNodes` 的 busy/job guard 同样作用于建模运行。

**Steps:**
- [ ] 写失败测试：渲染含首/中/尾/guide/blend 五个身份和可区分标签，不生成五个普通 node；无产物时显示运行提示而非假素材；blend 无拖线属性。纯 helper 测试 stale/update 设置 `inputDirty`；模拟一次失败运行不清除、成功完成才清除。
- [ ] 写浏览器用例（mock 后端/任务响应即可）：建模节点运行→成功后五个端口出现→从 first 拖到 Tela 图片(inpaint)形成 link→其 prompt/结果存在→静态节点连线在重启/刷新后保留；非法把 blend 拖到视频给 toast 且不新增 link；删除建模节点后目标进入缺输入状态。若当前 e2e harness 无法稳定做实际拖拽，至少用真实 pointer events 在 Chrome 验证一次，并在计划执行记录说明，不用 DOM 直接改 links 冒充拖拽。
- [ ] 先跑失败测试；实现卡渲染、动作事件、拖拽/wires、删除/复制级联。注意现有 `renderStatus/status` 假设生成节点有 `.run`，为 whitebox 保证有；`isGen` 的 child 自动/尾帧/超分按钮不要误显示给 whitebox。
- [ ] 跑 `node --test tests/js/*.test.mjs` 和定向 Chrome 测试；终端无 pageerror/console error。提交：`git add js styles/whitebox.css tests/js tests/e2e && git commit -m "feat(canvas): wire whitebox artifacts into node graph"`。

---

### Task 6: 默认彩色节点图构建器

**Files:**
- Create: `js/whitebox-recipe.js`（先做纯构建与常量，下一任务同文件补编排）
- Test: Create `tests/js/whitebox-recipe.test.mjs`

**Interfaces:**

- 导出 `WHITEBOX_RECIPE = "whitebox_color_v1"`、`WHITEBOX_COLOR_PRESET`、`WHITEBOX_VIDEO_PRESET`（字段严格采用规格 §5.3）。
- `buildWhiteboxColorBoard(input,{uid=defaultUid, now=Date.now, title?}) -> board`；input `{description, refs?: [{id,name,path,url}], width?}`。返回一张独立 board：`{title:"白模出片 · …",z:1,x:0,y:0,nodes,artifacts:[],recipe}`，不调用 store/DB。
- 无参考时恰好 6 个普通节点：描述 text、建模 whitebox、彩色提示词 text（空白 text，初始 note 可提示“建模后自动生成”）、图片 image(`image_submode:"inpaint"`, 规格值)、视频提示词 text（空白）、视频 video(`video_submode:"fl2va"`, 规格值)；有 N 参考则另有 N 个 file 节点并接建模。不使用新类型（除 whitebox）。
- 初始 links：`model.links=[desc,...refs]`；`colorImage.links=[colorPrompt]`（first artifact 待建模成功由编排器按 ID 加入）；`video.links=[colorImage.id,videoPrompt]`；没有 guide/mid/last 进默认成片，不连原始参考到图片/视频。模型/图片/视频不带 `auto`。
- `recipe = {version:1, kind:WHITEBOX_RECIPE, id:<安全 id>, status:"queued", stage:"queued", boardId?, nodes:{descId,modelId,colorPromptId,colorImageId,videoPromptId,videoId,refIds:[]}, inputs:{description,refAssets:[{...}]}, error:"", finalReport:null}`。`recipe.id` 可等于新 board 分配的 id 或独立安全 ID；持久引用用 node ID 映射而非数组下标/标题。文本/文件节点 id 存入 mapping，禁止靠找 title 推断。
- 所有预设在创建后用户可改；构建器不得共享可变 defaults 对象。

**Steps:**
- [ ] 写失败测试：无参考节点数 6、有 1/多参考节点数 6+N 且连线方向正确；五类 artifact 中只有 first 属未来默认链路，`video.links` 初始没有 model/mid/last/guide/refs；节点类型/预设值逐项等于规格；prompts 初始空；不改变传入 input；ID/recipe.nodes 映射一致；多次调用不共享 links/p 对象；title 截断描述无 HTML 注入（纯文本）。
- [ ] 跑 `node --test tests/js/whitebox-recipe.test.mjs` 确认失败；实现纯构建器/常量。不在本任务发请求或修改 store。
- [ ] 跑 `node --test tests/js/whitebox-recipe.test.mjs` 通过，`npm run lint` 检查新模块；提交：`git add js/whitebox-recipe.js tests/js && git commit -m "feat(whitebox): add colored node-graph recipe builder"`。

---

### Task 7: 可恢复的一键串行编排与旧/新入口衔接

**Files:**
- Modify: `js/whitebox-recipe.js`（runner/状态机）
- Modify: `js/whitebox-ui.js`（提交新配方、进度、打开节点图；保留旧记录）
- Modify: `js/app.js`, `js/whitebox-graph.js`, `js/job-lifecycle.js`（onNodeSettled 通知/启动恢复/查看定位）
- Modify: `styles/whitebox.css`（进度/操作按钮）
- Test: Extend `tests/js/whitebox-recipe.test.mjs`, `tests/js/whitebox-ui.test.mjs`; add browser flow test.

**Interfaces:**

- `createWhiteboxRecipeRunner(ports)`，ports 最小契约：
  - `getBoard(id)`, `boards()`, `persistBoard()`, `runNode(nodeId, board)`, `getNode(nodeId,board)`, `isBusy()`, `api(path,body,method)`, `now()`, `onBoardChanged(boardId)`（可选）。
  - 返回 `{start(input,{fromDialog?:true}) -> Promise<boardId>, resume() -> Promise<void>, onNodeSettled(board,node) -> void, onIdle() -> void}`；用 per-recipe in-flight promise/布尔锁，任何异步等待期间重入只能 coalesce。
- `start(input)`：先 `buildWhiteboxColorBoard` → append `store.db.boards` 但保持 `store.db.index` 不变 → persist → 启动 advance，不打开/选中新画布。`input.refs` 的 path/url 来自上传结果。启动前若系统有其他任务，`status:"waiting", msg:"等待本机空闲"`，`onIdle` 后自动继续（不能取消别任务）。
- `advance(board)` 仅由 runner 调用：根据 `recipe.stage` 与节点实况幂等推导：
  1. `modeling`：若模型 node 无 job 且无成功结果 → `ports.runNode(modelId,board)`；如果运行中 return；失败则 recipe.status failed/error 停该阶段。
  2. 模型完成：`materializeWhiteboxRun` 已由 app 完成钩子做；缺 artifact 时再调用同函数自愈；确保 first artifact 加入 colorImage.links（只一次）并 persist；POST visual-plan(jobId)，填两 prompt 文本节点。网络/解析失败标 `visual_plan_failed`，不跳过继续生成。
  3. `colorizing`：确认图节点 preset、prompt 非空，runNode(imageId)；完成/失败根据 node 状态；只在此阶段之后用 image node 的 `path` 调 color-review `{kind:"still",path}`。verdict 非 pass → `color_review_failed` 保存 issues，不启动 video。
  4. `video`：确认 video.links 含彩色 imageId 和 videoPrompt，runNode(videoId)；完成/失败；用最终视频 `path` 调 color-review `{kind:"clip",path}`；非 pass → `final_review_failed` 保存 issues。
  5. `finalizing`：POST finalize `{path:videoNode.path,key:recipe.id}`→探针结果存 `recipe.finalReport`/export；成功后 `status:"done",stage:"done"`，否则 `finalize_failed`。
- 每个阶段在提交前先把 stage/status 持久化；失败保存可读 `error`（脱敏）；禁止在 `*_failed`/最终但旧结果存在时继续提交下游。`resume()` 扫描所有 board 的 recipes（含未选中画布）：修正运行中已完成节点的推进；如果 `recipe.status=="running"` 但对应节点早已失败，按失败落状态；不为已 done 配方再调模型。页面重启/应用初始化调用。
- 完成钩子：app 的 `onNodeSettled(board,node)` 先（若 whitebox）materialize/save，再总是通知 runner.onNodeSettled；任何其他任务释放后调用 `runner.onIdle()` 让等待配方继续。只在当前画布上 draw/toast；后台 board 仍持久化状态。
- `whitebox-ui.js`：描述/可选图/分镜/导入表单提交成功后调用 runner.start（上传仍可用现有 `/assets`，新响应有 path/url）；关闭/刷新弹窗不取消后台任务。进度显示当前 recipe stage/节点状态，不把 mock/旧历史当本次状态。成功/失败按钮 `open-recipe-board`→`store.changeBoard(index)` + 定位建模/图片/视频/失败节点；当前画布在任务期间不变。旧 `/prod/whitebox/jobs` 旧历史继续展示并下载；新快捷任务绝不 POST 旧 `/jobs`。导入表单生成带 blend asset 的图标并启动 modeling 阶段（跳过描述必填）；旧 .blend 兼容回归保留。
- 失败与重开：在图上手动改提示词/参数/种子后点该节点运行仍用现有 job lifecycle；配方不会自动继续，用户可手动推进。再次点击一键是新配方新画布，不覆盖旧失败/成功图。

**Steps:**
- [ ] 用 fake ports（同步 fake runNode 在完成时调用 `onNodeSettled`）先写失败测试：成功路径只见 model→image→video 的调用顺序、visual-plan/review/finalize 各一次、finalReport 写回/status done、current board index 不变；model 失败不再调下游；静帧 review fail 不生成视频；成片 review fail 不 finalize；finalize 失败非 done。
- [ ] 写忙等待/幂等/恢复测试：`isBusy()` true 不 submit、onIdle 只推进一次；重复 onNodeSettled/advance 同时进入只提交一次；刷新时各中间 stage（node 已成功但未推进、node 运行中、node 已失败、finalizing 已产 final）恢复正确；done 的配方不会再运行；异常 API 在 stage 落 failed 且旧 artifact 保持。测试不要 sleep；用 controllable promises/假时钟。
- [ ] 写 UI 单测/浏览器用例：快捷表单提交调用 runner 而非旧 `/jobs`；按钮/进度文案；旧历史仍在；点击“打开节点图”才切当前 board（用真实调用/spy），任务执行中 current 不变；页面 reload 后 recipes 仍存在并续走。
- [ ] 跑 `node --test tests/js/whitebox-recipe.test.mjs tests/js/whitebox-ui.test.mjs tests/js/whitebox-graph.test.mjs` 先红灯再实现；更新 app 启动恢复/回调接线，注意 `getNode` 能解析 artifact。不要直接向 Studio 发模型请求绕过节点适配器。
- [ ] 跑全部 JS 单测 + 定向 Chrome e2e（可 mock 模型动作接口，但必须用真实 store/runner/UI）；提交：`git add js styles tests/js tests/e2e && git commit -m "feat(whitebox): run the colored graph from the quick entry"`。

---

### Task 8: 真实本机端到端、便携打包与施工记录

**Files:**
- Modify: `scripts/portable.py`（`RUNTIME` 增加 `js/whitebox-graph.js`, `js/whitebox-engine.js`, `js/whitebox-recipe.js`；确认 `styles/whitebox.css` 已在）
- Create evidence: `docs/superpowers/verification/2026-12-18-whitebox-node-workflow.md`
- Add selected screenshots/contact sheets under `docs/superpowers/verification/assets/2026-12-18-whitebox-node-*` (gitignored image needs explicit `git add -f` only for evidence chosen)
- Optional test: `tests/py/test_whitebox_capability.py` 或定向真实脚本，仅在显式真实环境/路径可用时执行；绝不把真实失败当 skip 隐藏。

**Steps:**
- [ ] 先运行全量定向门禁：`.venv\Scripts\python.exe -B -m unittest discover -s tests/py -p "test_*.py" -v`；`node --test tests/js/*.test.mjs`；`npm run lint`；`npm run typecheck`；`npm run build`；如跑 `npm run test:e2e`，对旧 scene 退场类失败按既有基线归因披露，不能把新真实 Chrome 记录替换成全量绿。
- [ ] 在真实 CanvasHost 17888、Studio 17860 可用时（先查 `/prod/whitebox/health`、Studio `/api/status`、队列无运行任务再开始）用真实 Chrome 走完整快捷键样例（基线 `wb_ba225d1c01` 的原文与原设定图，或经用户确认的等值极简样例）；记下实际 jobId、模型参数、耗时、失败/重试、最终路径/哈希/探针结果。必须等真实模型工作完成，不以 mock 作最终证据。
- [ ] 复跑至少一条从第一帧手动连到图片/视频的流程（可重用默认图节点但手动重跑），证明端口拖拽/工作流映射真实可用；验证刷新后画布/端口/链接/状态恢复；验证把 guide 拖到 inpaint 是手动可选且不被默认链路调用。
- [ ] 验证版本：对已成功节点再点运行→在模型或图片阶段失败/取消都不删旧 artifact、不换下游 links；新成功后出现更新提示，点击更新不会自动启动，旧输出处显示输入已更新；手动重跑成功才清除标记。记录 UI 截图/actions。
- [ ] 验证旧：打开旧白模历史仍可下载旧 final/blend/帧；真实上传一个已有 `.blend` 回流成功输出建模产物（不强制走新默认视频，仅证明导入兼容）；旧 shot 单测/接口回归通过。不要把旧灰模任务结果当新配方验收。
- [ ] 抽首/中/尾帧并人工查看彩色静帧+最终视频：必须无灰模/素模人偶/分面材质，人物/场景为彩色真人实拍；按 §7.2 记录实际观感、服饰特征是否显著、局部瑕疵（例如肢体过渡）和 640 档画质限制。用 ffprobe 验证交付 final：640×352/H264/yuv420p/24fps/120帧/5.000s/无音轨；raw 是 124帧/5.167s。写实际时间/哈希/URL 链接。
- [ ] 在验证文档写清：真实通过项、失败/重试项、未跑的全量旧 E2E 及原因、未做多帧一致化/高清等边界；证据图链接可直接打开并随提交。
- [ ] `git diff --check`；`git add scripts/portable.py docs/superpowers/verification tests/py ...`；提交：`git add ... && git commit -m "docs(whitebox): verify colored node pipeline end to end"`。最终检查 `git status --short` 无临时垃圾；未 push 除非用户明确要求。

## 自检记录

- **规格覆盖**：D1 默认去灰/门禁→Task2+7+8；D2 单节点→Task1+4；D3 一键同引擎→Task6+7；D4 独立端口→Task3+5；D5 手动/版本固定→Task3+5+7；D6 单色首帧→Task6+7；D7 人物特征/正向提示词→Task2+7；D8 复用节点→Task4/6/7；D9 不切当前画布→Task7+8；D10 旧兼容→Task1/7/8；D11 交付 120 帧→Task2+7+8。
- **类型/命名一致性**：`whitebox` 节点→`whiteboxAdapter`；产物=`board.artifacts`、ID=`wba_*`、`node.whitebox.currentRunId/runs`；API=`/prod/whitebox/model-jobs`、`visual-plan`、`color-review`、`finalize`；recipe=`whitebox_color_v1`/`board.recipe`。后续任务使用同一组名称。
- **Review Focus 对应测试**：Task7 重入/恢复/忙等待；Task3+5 旧版本与删除/复制；Task2+4+5 路径/类型/禁用词；Task2+7 门禁与裁剪。真实模型的最终证据只在 Task8 计入，mock/单元测试不冒充。
- **范围控制**：未改旧场景/旧 shot 语义；没有新增模型/付费服务；默认只画一条已验证链路，自由组合由现有兼容节点承担。
