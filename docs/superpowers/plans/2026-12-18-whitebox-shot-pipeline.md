# TelaCanvas 白模镜头到 AI 成片实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从 TelaCanvas 画布输入一句话和可选参考图，一键让 AI 借 Blender 做可辨认的白模场景与人物、真实渲染 5 秒引导素材，再调用现有本机视频模型产出可播放成片；同时保留白模、`.blend`、每轮版本、导入/回传和旧历史。

**Architecture:** 新增独立 `WhiteboxService` 与持久化 `WhiteboxStore`，由线程池在后台串行执行“大脑写 Blender 程序 → 隔离 Blender 建模/渲染 → 云端看图复核/返工 → 本机 Studio 视频生成”。HTTP 路由 `/prod/whitebox/*` 只负责验证、任务管理和文件服务；前端 `whitebox-ui.js` 在现有画布中打开一个面板，读取分镜并轮询任务。旧 ScenePlan/SceneDoc 生成链不被新链当成功兜底。

**Tech Stack:** Python 3.12、asyncio/aiohttp 主服务、标准库 `urllib`/`subprocess`/`ThreadPoolExecutor`、Pillow、Blender 5.3.1 的 `bpy`、现有 Tela Studio HTTP、浏览器原生模块与现有 CSS。

**Spec:** `docs/superpowers/specs/2026-12-18-whitebox-shot-pipeline-design.md`

> **实施后订正（2026-12-18）：** 初版计划中的视频桥 Task 4 采用 `shots` 路线；真机证明它只复制灰模外观，最终按 Spec §8 的 Ruling 改为本机 `inpaint` 全帧重绘（640×360 → 640×352/5.000s）。持久工作区也从 `场景/whitebox` 改到仓库根 `whitebox/` 以避免旧 AssetLifecycle sweep。最终可复现证据以 verification 记录和本文件后续实现为准。

## Global Constraints

- 所有旧对话决策均已作废；只按上述 Spec 的 Q1–Q22 表实现。
- 首版：5 秒、单镜头、无声；场景/人物只做中性白模；3D 是软指导，成片必须由 AI 视频模型实际生成。
- TelaCanvas 不自己建模；AI 程序的几何和渲染由独立后台 Blender 执行。云端大脑配置只读 `studio_config.json`（现有 `base=https://api.deepseek.com`, `model=deepseek-flash`），不得把 `llm_api_key` 打印、落盘、写入异常或响应。
- 不增付费服务、不安装随机软件、不下载资产库。允许大脑看参考图和真实渲染图；图片/视频仍由现有本机模型生成。
- 任务与尝试都持久化、新任务不覆盖旧任务；失败/取消不能伪装成功，不能删除旧作品。
- 白模工作区在 gitignored 仓库根 `whitebox/`；HTTP 文件访问不能越过任务目录。不得放在 `场景/` 下：`AssetLifecycle` 会把该目录媒体当临时素材 sweep。
- 用 TDD：每个生产行为先写失败测试并看到它失败；每任务跑定向与回归。真实 Blender/Studio 失败不得用 mock 结果代替。

## Review Focus

1. 模型返回的不是合法 JSON、没有 `script`、或只给解释不给程序 → 应留下失败尝试并返工/报错，不执行空文件。
2. 作者程序崩溃、超时、不生成相机/网格、只生成空/全黑画面 → 应判该轮失败并保留日志，不调用视频模型。
3. 取消发生在 Blender 正在跑或 Studio 已提交后 → 任务最终为 `cancelled`，已完成轮次保留，不接续下一步，不取消无关任务。
4. 重复点击、刷新页面、服务重启、上传同名文件或带 `../` 的路径 → 每次新任务、可恢复/孤儿失败、文件名清洗且读取不越界。
5. 本机 Studio 不可用/预检未就绪/任务失败或输出是错的时长/带音轨 → 任务在 `generate_video` 失败，保留白模；不得用假视频或旧模板冒充。

---

### Task 1: 持久化任务与资产库

**Files:** Create `backend/whitebox_store.py`; Test `tests/py/test_whitebox_store.py`.

**Interfaces (Produces):**

- `class WhiteboxStore(root: Path)`；`root` 为 `<repo>/whitebox`，构造时建 `uploads/`、`jobs/`，并恢复中断任务。
- `add_asset(filename: str, data: bytes) -> dict`，返回 `{id,name,kind,bytes,sha256,relPath}`；`kind∈{image,blend}`，仅按扩展名校验；空文件/未知扩展名/超大文件抛 `ValueError`。
- `asset(asset_id: str) -> dict`、`asset_path(asset_id: str) -> Path`、`asset_path_from_record(asset) -> Path`；只接受库内 id。
- `create_job(source: dict, limits: dict) -> dict`、`load(job_id: str) -> dict`、`save(job: dict) -> dict`、`list(limit=50) -> list[dict]`、`delete(job_id: str) -> None`、`job_dir(job_id: str) -> Path`、`resolve_file(job_id: str, relative: str) -> Path`。
- 任务 id 形如 `wb_<10位十六进制>`；记录含 `schemaVersion:1,status,stage,source,limits,attempts:[],video:{status:"idle"},events:[],createdAt,updatedAt`。
- `save` 校验状态白名单，原子写 `job.json`；`recover_interrupted` 把 `queued/running` 改 `failed`、`error="服务重启中断"`、`stage="interrupted"` 并写事件，失败不抛使宿主起不来。
- `resolve_file` 拒绝绝对路径、`..`、越界与符号链接逃逸；`delete` 只删该 id 的 `jobs/<id>` 目录。`list` 新到旧，仅元数据。
- 所有修改加 `threading.RLock`。

**Steps:**
- [ ] 写失败测试：新增资产分类/清洗（`..\evil.png` 文件名）、创建/保存/重载任务、状态非法拒绝、保存不留下 tmp、列表排序、中断恢复、越过任务目录/绝对路径抛 `ValueError`、删除只删指定任务。
- [ ] 跑 `D:\Tela\TelaCanvas\.venv\Scripts\python.exe -B -m unittest tests.py.test_whitebox_store -v`，确认因模块不存在失败。
- [ ] 实现单向职责的 store（不导入 server/aiohttp/浏览器）；原子写与所有路径校验集中于此。
- [ ] 重跑定向测试通过；`python -B -m compileall backend/whitebox_store.py`。

---

### Task 2: 云端大脑：作者提示词、JSON 解析、视觉复核

**Files:** Create `backend/whitebox_brain.py`; Test `tests/py/test_whitebox_brain.py`.

**Interfaces (Produces):**

- `class WhiteboxBrainError(RuntimeError)`。
- `class WhiteboxBrain(base_url: str, model: str, api_key: str, *, request_fn: Callable[[str,dict,dict,float],tuple[int,bytes]]|None=None, timeout:float=180.0, max_tokens:int=8192)`。
- `WhiteboxBrain.from_tela_dir(tela_dir: Path) -> WhiteboxBrain` 读取现有 `studio_config.json`；缺配置时 `available` 为假且调用时报清楚错误。`available` 只检查字段非空，不外传 key；`describe() -> {base,model,available,hasKey}`。
- `author(description: str, *, reference_paths: list[Path], width:int, height:int, fps:int, seconds:float, frames:int, previous_script: str|None=None, feedback: str|None=None) -> dict` 返回 `{summary:str,script:str,raw:str}`；prompt 要求纯 JSON `{summary,script}`。首次给清楚建模目标；返工时带上一轮源码、真实问题反馈。脚本非空、包含 `bpy` 主逻辑即可进入执行，不做固定构件/坐标白名单。
- `review(description: str, images: list[Path], *, summary:str="") -> dict` 返回 `{verdict:"pass"|"revise"|"fail",summary:str,issues:list[str],revision_instruction:str,raw:str}`；图片用 Pillow 缩到最长边 ≤1024 的 JPEG data URL，按标签顺序送给 `image_url`；参考图同样支持。
- 工具函数 `parse_json_object(text)->dict`、`author_from_text(raw)->dict`、`review_from_text(raw)->dict`、`image_data_url(path)->str`；解析剥围栏/前后杂文只接受一个完整 JSON 对象；错误不含 key。
- 请求 JSON：`model,stream:false,max_tokens`；multimodal content 为 `[{"type":"text","text":...},{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,..."}}]`。从 choices[0].message.content 取文本；空即报错（该模型会把推理放 reasoning_content，不把推理当最终答案）。

**Steps:**
- [ ] 测试失败：用注入 `request_fn` 校验 URL/headers/body、JSON 剥离、缺脚本/空正文/非 JSON 抛错、review verdict 白名单、返工把反馈和源码放入消息、图片 data URL 前缀、异常脱敏。
- [ ] 实现 prompt 与 HTTP；prompt 含用户描述、画幅/时长/24fps、参考图顺序、Z-up/米、人物落地/可辨形体、相机、关键帧 1–120、仅中性灰、不要写 `.blend`（包装器保存）、不要启动渲染/联网/读外部资产；复核标准按 Spec §6.3。
- [ ] 重跑测试通过。真实调用仅作为 Task 9 的能力门禁，不在单测里打云端。

---

### Task 3: 隔离 Blender 建模与受控渲染

**Files:** Create `backend/whitebox_blender.py`, `assets/whitebox_render.py`; Test `tests/py/test_whitebox_blender.py`, `tests/py/test_whitebox_blender_real.py`.

**Interfaces (Produces):**

- `class WhiteboxBlenderError(RuntimeError)`；`DEFAULT_SPEC = {"width":960,"height":544,"fps":24,"seconds":5.0,"frames":120}`。
- `class BlenderWorker(*, blender_exe: str|None=None, render_script: Path|None=None, run_fn=None, probe_fn=None)`；`available -> bool`；`blender_version -> str`（读缓存的 `--version`）；`default_script` 为 `assets/whitebox_render.py`。
- `build_from_script(script: str, attempt_dir: Path, spec: dict, *, cancel_event=None, timeout: float=90) -> dict`：写 `script.py` 与包装 `run_build.py`；命令带 `-b --factory-startup --disable-autoexec --python-exit-code 1 --python <wrapper>`；包装器先 `read_factory_settings(use_empty=True)`，再执行作者脚本，最后由包装器 `save_as_mainfile` 到 `attempt_dir/scene.blend`；日志写 `logs/build.log`；返回 `{blend:"scene.blend",log:"logs/build.log"}`，缺失抛错。
- `render(blend_path: Path, attempt_dir: Path, spec: dict, *, cancel_event=None, timeout: float=240) -> dict`：调用 `blender -b ... --python assets/whitebox_render.py -- <config.json>`；输出 `renders/first.png,last.png,mid.png,guide.mp4,render.json`；校验文件存在/非空、必需相机与网格、ffprobe 的 codec/分辨率/24fps/120帧/5.000秒/无音轨；返回相对 attempt_dir 的 `{blend,first,last,mid,guide,meta,width,height,fps,frames,seconds,engine,blenderVersion}`；失败清理本轮临时输出并抛 `WhiteboxBlenderError`。
- `run_fn(args: list[str], *, cwd: Path, timeout: float, cancel_event)-> CompletedProcess` 可注入；默认真实 `Popen` 轮询，取消时 kill 并抛 `WhiteboxBlenderError("已取消")`；超时同样终止。`probe_fn(path)->dict` 默认 `ffprobe` JSON；模型返回字段包括 codec_name,width,height,r_frame_rate,nb_frames,duration,has_audio。
- 白模渲染脚本：打开 blend，找 `scene.camera` 或首个 CAMERA（缺失报错），至少一个可见 MESH；设置 `BLENDER_WORKBENCH`、STUDIO 光、阴影/腔隙/轮廓、SINGLE 色约 (0.72,0.72,0.72)；设分辨率/fps/帧范围与 PNG，再渲染首/中/尾静帧与 MP4(H264,yuv420p,无音)；写 render.json 并回存这些渲染设置到受管副本；不修改几何/动画。

**Steps:**
- [ ] 写 `test_whitebox_blender.py`：mock run/probe 验证安全参数、包装器、缺失产物/坏 ffprobe/取消/超时、源脚本不直接写盘；再写真实 `test_whitebox_blender_real.py`（skipUnless PATH 有 blender/ffprobe）：自含一个床/墙/人偶/相机的最小 bpy 脚本→build→render 到小画幅 480×270/24帧?（测试可用 `frames=24` + `seconds=1.0`、尺寸 320×180，以保持快；生产常量仍5秒）→ ffprobe 与 PNG 字节数；验证重新打开 `.blend` 可见相机、fps=24、frame_end=120/ setting 被保存。
- [ ] 先跑 mock 测试至失败，再实现；真实测试在具备工具时跑，不 gated 旧 scene 代码。
- [ ] 跑 `python -B -m unittest tests.py.test_whitebox_blender -v`；随后真实测试 `...test_whitebox_blender_real -v`，记录实测退出与时长。

---

### Task 4: 现有 Studio 视频桥

**Files:** Create `backend/whitebox_video.py`; Test `tests/py/test_whitebox_video.py`.

**Interfaces (Produces):**

- `class WhiteboxVideoError(RuntimeError)`；`class StudioVideoGateway(studio_url="http://127.0.0.1:17860", *, request_fn=None, sleep_fn=time.sleep, now_fn=time.monotonic)`。
- `health(timeout=2.0) -> dict` 用 `/api/status` 或 `/api/task` 判断可用；状态只记录 version 等必要字段。
- `generate(*, prompt: str, first_frame: Path, last_frame: Path, guide: Path, refs: list[Path], aspect:str, mp:str, seconds:float, output_path:Path, job_key:str, on_submit:Callable[[str],None]|None=None, cancel_event=None, timeout:float=1800.0) -> dict`。
  1. `upload_file(path)`：multipart `file` 发 `/api/upload`，取返回 `path`，验证是 Studio 返回的真实本地路径；4 个必需 + refs≤9 张，重复可去重但上传不串任务。
  2. payload 按 Spec §8：`prompt,seconds,aspect,mp,video_submode:"shots",shots:[{prompt,seconds}],first_frame,last_frame,ref_items:[guide_path,*ref_paths],audio_mode:"none",batch_count:1,seed:-1`。
  3. POST `/api/preview-cmd` `{task:"video",params:payload}`；不拿到 `readiness.ready == true` 或存在冲突（顶层 `conflicts` 非空 / readiness 假）即抛错，含原始原因。再 POST `/api/generate/video`，取 `tasks[0].id`，立即调 `on_submit(id)`。
  4. 每约 1s GET `/api/history/{id}`（注入 sleep 便于测试）；轮询时查 cancel_event（为真则 STOP，不提交新步骤）；终态 `done` 取 `result.path`（或下载 `result.url` 从 Studio origin），`failed/canceled` 抛含 `error` 的 `WhiteboxVideoError`。对运行中进度可调 `/api/task`（可选，不阻塞）。
  5. 复制/读取成片到 `output_path`（在任务目录内）；ffprobe 或注入 probe 验证存在、>0、视频可解码、时长约5秒（接受本机帧网格向上取整 5.0–5.25s并记录真实值）、宽高合理、无音轨。若有音轨用 ffmpeg `-an -c copy` 复制为静音并在结果记录原/去音轨；如无 ffmpeg 则失败。返回 `{providerJobId,file:"final/final.mp4",width,height,fps,seconds,hasAudio:false,sourceDuration}`。
- 取消已提交的 Studio 任务：只在 `/api/task` 的 active.id 等于我们的 id 时 POST `/api/task/cancel`；否则不取消别人的任务。失败信息必须不含敏感头。

**Steps:**
- [ ] 写测试用本地 aiohttp TestServer 模拟 `/api/upload`, `/api/preview-cmd`, `/api/generate/video`, `/api/history/{id}`, `/api/task`, `/api/task/cancel`、`/outputs/x.mp4`：验证上传 multipart、队列 payload（shots/首尾/guide/refs/无音）、预检拒绝不发生成、done 拉回校验、failed/cancel、取消只针对本任务、无音轨清理调用。
- [ ] 跑 `python -B -m unittest tests.py.test_whitebox_video -v` 先确认失败；实现后通过。
- [ ] 保持依赖注入；默认请求用标准库 `urllib`，不要新增 requirements。

---

### Task 5: 白模服务编排（任务状态机）

**Files:** Create `backend/whitebox_service.py`; Test `tests/py/test_whitebox_service.py`.

**Interfaces (Produces):**

- `class WhiteboxService(store, brain, blender, video, *, max_attempts:int=4, model_budget_sec:float=600.0, video_budget_sec:float=1800.0, start_worker:bool=True)`。
- `DEFAULT_LIMITS` 可通过环境变量 `TELA_WHITEBOX_MAX_ATTEMPTS/TELA_WHITEBOX_MODEL_BUDGET_SEC/TELA_WHITEBOX_VIDEO_BUDGET_SEC` 调整；初始 4/600/1800，Task 9 按实测确认，写入每个任务。
- `add_asset(name,data)->dict`；`submit_generation(payload)->dict` 验证 `description` 非空、ref assets 均 image、aspect 在既有可选(`16:9,9:16,1:1,4:3,3:4`)、强制 seconds=5/fps=24，依据 aspect 计算 width/height（默认 960×544，纵横互换/方形）；`submit_import(payload)->dict` 验证 blendAssetId；二者各建新 job 并交后台线程池（`start_worker=False` 测试时只创建）。返回任务快照。
- `list/get/cancel/retry/delete/health/shutdown`。`get` 不存在抛 `WhiteboxNotFoundError`；`cancel` 设置该任务 event（未开始/运行中/已结束幂等）；`retry` 从旧 `source` 新 id；`delete` 只删已结束或先取消再删；`shutdown` 通知所有任务并等线程池收尾。
- `run_job(job_id)` 同步执行（测试直接调；后台线程只需 submit）：阶段事件/状态每一步都 `store.save`。
  - 生成模式：最多 `max_attempts` 轮；每轮先查取消与预算 → 写 attempt 初始 → `brain.author`（后续提供 `previous_script` 与上一轮 review/issues/error）→ 保存 `script.py`、摘要 → `blender.build_from_script` → `blender.render` → 保存 render 相对路径和引擎/宽度等 → `brain.review(description, images=[first,mid,last])` → 写 review。`verdict=="pass"` 才结束；`revise/fail` 或技术异常记入事件并进入下一轮；全部失败则 job failed,error 摘要清楚，保留轮次，不视频。
  - 导入模式：复制 `source.blend` 到 `attempt-01/scene.blend`，直接 `blender.render`；技术校验通过即可（不调用 brain.author；可选不调用 review）。若缺相机等失败并保留日志。
  - 成功白模后：stage=generate_video；调用 `video.generate`（传 prompt、attempt 的 first/last/guide、用户可选参考图绝对路径、aspect/mp、output_path、job_key、on_submit、cancel_event、timeout）；`on_submit` 写 `video.providerJobId`。成功即 job succeeded；失败/取消准确更新，不删白模。
  - 取消在任何安全点抛内部 `Cancelled`；终态 `cancelled`。超预算 → failed 附“达到本轮…上限”和最后可用轮次。
- 重试/轮次不得改旧 attempts 的其他轮。所有更新通过 store.save 原子化。
- 事件字段 `{at,stage,status,message,attempt?,providerJobId?}`；无绝对敏感路径/密钥。

**Steps:**
- [ ] 先写失败测试，使用真实 `WhiteboxStore` + 内存 fake brain/blender/video：成功路径的调用顺序与落盘、首轮 revise 第二轮 pass 的版本保留、模型坏 JSON/崩溃/无相机最终失败、预算设小使第二轮不启动、取消于首轮/建模后/视频提交后、导入跳过 brain、retry 新 id 旧历史不动、delete、重构/取消不删旧尝试。
- [ ] 跑测试（模块不存在/行为缺）确认失败；实现状态机；不把真实服务调用放单测。
- [ ] 跑 `python -B -m unittest tests.py.test_whitebox_service -v`；再跑 store/brain/blender/video 的定向测试。

---

### Task 6: `/prod/whitebox/*` HTTP 接口与 CanvasHost 装配

**Files:** Create `backend/whitebox_api.py`; Modify `backend/server.py`（import、`__init__` 参数/属性、路由、cleanup）；Test `tests/py/test_whitebox_api.py`（独立 TestServer）+ 增加 host 冒烟.

**Interfaces (Produces):**

- `class WhiteboxApi(service)`；`async handle(request: web.Request) -> web.StreamResponse` 处理 `/prod/whitebox/{tail}`。
- 路由：`GET health`→`service.health`；`POST assets` 读 multipart `file`（≤128MB、仅图片/blend），传 `name/data`→`service.add_asset`；`POST jobs`、`POST jobs/import` JSON→submit；`GET jobs`；`GET jobs/{id}`；`POST jobs/{id}/cancel`；`POST jobs/{id}/retry`；`DELETE jobs/{id}`；`GET file/{id}/{relative:.*}` 通过 `service.artifact_path` 返回 FileResponse，媒体按扩展名安全，blend 附 `Content-Disposition: attachment`，缺文件 404。方法不允许 405；业务 `WhiteboxNotFoundError`→404、ValueError→400、冲突→409。
- `get/list` 返回的任务 JSON 所有路径均为相对任务目录的 POSIX 字符串，不含服务端绝对路径或密钥；加 `artifacts` URL 供前端（至少 blend/first/last/mid/guide/meta/final 各绝对 URL 以 `/prod/whitebox/file/<id>/<rel>`；只对存在产物生成）。
- `CanvasHost.__init__` 接受可选 `whitebox: WhiteboxService|None=None`；未注入时 `WhiteboxService.from_workspace(self.workspace)` 延迟在首个请求才创建真实服务，保证已有测试构造 CanvasHost 不额外启动线程/要求模型配置。`create_main_app` 注册路由；cleanup 调用 `whitebox.shutdown()`（没有则不创）。
- 安全：上传/请求沿用现有 local_guard；`handle_whitebox` 不经过 `work_gate.ai`，独立后台任务不阻塞旧 AI（但不启动新视频以外的付费调用）。

**Steps:**
- [ ] 写 API 测试用 fake service 检查路由、上传、JSON 错误、404/405、下载 content-disposition、路径穿越拒绝、任务 JSON 无密钥/绝对路径；再用真实 `WhiteboxService(..., start_worker=False)`+fake 三元组创建并 GET。
- [ ] 跑 `python -B -m unittest tests.py.test_whitebox_api -v`，再跑 `tests.py.test_canvas_host.CanvasHostIntegrationTests.test_scene_export_render_and_contained_files` 等宿主基线，确保旧测试不破。
- [ ] 实现并验证；若需要 add `STATIC_ROOT_FILES` 无需，新前端 JS 由 `JS_MODULE_PATTERN` 静态服务。

---

### Task 7: 画布里的白模出片面板

**Files:** Create `js/whitebox-ui.js`, `styles/whitebox.css`; Modify `index.html`（link + `#whiteboxOpen`），`js/app.js`（import、初始化、action `whitebox-open`、传入读取当前分镜的回调与 notify/toast），Test `tests/js/whitebox-ui.test.mjs` + `tests/e2e/canvas-ui.spec.mjs` 新用例/适当 mock-host.

**Interfaces (Produces):**

- `createWhiteboxUi({api, notify, getShots, root=document}) -> {open, close, refresh, destroy}`；`api(path, {method,body,form})=>Promise<json>` 由 app 注入（app 的 `api` 已有 base/origin）；`getShots()` 返回 `[{key,label,text,aspect}]`（从当前画布 `story`/`shotset` 的 shots 解析，不破坏现有 store）。
- `whitebox-open` 打开 `<dialog id="whiteboxDialog">`。`replaceWith` 首次创建 DOM；打开时 `GET /prod/whitebox/jobs?limit=30` 和 `/health`。渲染分镜下拉 `#whiteboxShot`、textarea `#whiteboxDescription`（选择后填文本但不作为硬关联）、`#whiteboxRefs`（`multiple accept=image/*`）、`#whiteboxBlend`（accept `.blend`）、`#whiteboxGenerate`、`#whiteboxImport`、进度区 `#whiteboxProgress`、当前结果 `#whiteboxResult`、历史 `#whiteboxHistory`。
- 生成：若 refs 有文件，逐个 `POST assets` multipart -> 拿 asset id -> `POST jobs` `{description,refAssetIds,aspect:"16:9",mp:"0.5",shot:{key,label}}`；导入：上传 blend→`POST jobs/import` `{blendAssetId,description?,aspect:"16:9",mp:"0.5"}`。提交后选中新任务、立即轮询 `GET jobs/{id}`，步骤约 1s；任务结束停止；关闭重开仍可获取历史。网络错误保留错误文案，不清空结果。
- 显示阶段中文映射（理解/写程序/建模/渲染/复核/生成视频/成功/失败/已取消）及尝试次数、耗时；取消按钮调 POST cancel；删除需用户点确认（`confirm` 可用）。渲染 `first`,`last`,`mid` 图片、guide/final `<video controls muted>`、下载链接。历史卡片列出每次状态/摘要/日期与当前指示，点击切换查看。播放/下载的 URL 都从 relative path 用 `encodeURIComponent` 分段生成 `/prod/whitebox/file/${id}/${path}`。
- 可选导出纯函数 `whiteboxStageLabel(job)`, `artifactUrl(job,rel)`, `whiteboxResult(job)` 便于 Node 单测；DOM 代码只在浏览器 `document` 可用时执行。
- 在 `index.html` header 加按钮（图标用已有 `film`），`styles/whitebox.css` 仅用现有色彩变量+少量排版样式。`app.js` 在初始化和 action switch 接线；`getShots` 读取当前 `store.current`，如无则返回空，不阻断直接输入。

**Steps:**
- [ ] 先写 Node 纯测：阶段标签、URL 编码（含空格/中文/项目符号）、结果区展示字段、轮询停止/取消/失败状态（可抽 `whiteboxPollDelay`/状态机函数）；再写缺少模块失败。
- [ ] 实现模块与静态资源；添加浏览器用例至少验证：打开面板、无描述报错不发 POST、选择分镜填描述、显示历史、完成状态同时有 guide 和 final 两个 video/下载链接（mock 响应，不执行 Blender）；运行 `node --test tests/js/whitebox-ui.test.mjs` 和现有 JS 单测。
- [ ] 如果 E2E mock-host 无服务端 whitebox，实现测试端 mock 路由或注入 fake API，保持与真实后端相同形状；跑定向 Canvas UI。

---

### Task 8: 旧场景入口退场、历史保留

**Files:** Modify `js/app.js`/`js/director.js` only where old "场景" creation/editor action is exposed; Test `tests/js` relevant + `tests/e2e` old scene expectations adjusted；do not delete saved data/code path needed to read.

- [ ] 先只读取证旧入口的可见性（toolbar/node picker/director action/案头“搭建场景”）。选定最小替换：禁止新建旧场景并由白模按钮/面板接管该入口；已有 `k:"scene"` 节点仍能显示旧快照/下载其已有产物，不自动改写或删除；旧 `scene-ai-*`/candidate/edit 操作不再提供（或只读提示），不静默清除旧字段。
- [ ] 更新/新增 JS 与 E2E 测试：不再能从新建入口创建旧场景；历史 scene 数据仍可加载并显示只读/下载；新“白模出片”入口可用。若旧测试专门测旧手工编辑，应改标为不再提供的界面契约或保留底层兼容单测，避免为了绿灯保留一个产品入口。
- [ ] 跑定向测试，修相关回归；不要把删除历史文件作为清理。

---

### Task 9: 真实能力门禁、端到端出片与最终验证

**Files:** Add verification record `docs/superpowers/verification/2026-12-18-whitebox-shot-pipeline.md`; optional real tests `tests/py/test_whitebox_capability.py` gated explicitly; adjust only measured defaults in service and final spec note.

- [ ] 启动真实 CanvasHost/Studio（按现有 launch 方式，可 managed background），等待 `/api/status`、`/ports`；只读记录版本、GPU显存、模型可用。
- [ ] Gate A：用真实 `WhiteboxBrain` 发含小图请求确认 content 非空；用固定描述 author 一次，确认 JSON/script 可解析、key 不落日志。真实调用按 Q18/Q22 授权，不新服务。
- [ ] Gate B：运行真实 `BlenderWorker` 执行作者脚本（或最小固定脚本先测引擎），实际出首尾帧与 guide，ffprobe 校验，记录 AI 脚本质量；若失败，把真实错误与最后产物留下并返工。
- [ ] Gate C：启动现有 Studio，真实上传三件套+描述，调用 `/api/preview-cmd` 确认 readiness；真实 `/api/generate/video` 并轮询完成；拉回 5 秒成片，cp 到任务目录，ffprobe 记录真实时长/画幅/音轨/大小；实际打开成片（extract frame + view）与白模首尾帧并排检查。
- [ ] 将真实默认值按耗时调整（max_attempts/budget）；更新 Spec 的验收实测时长说明。
- [ ] 真实 UI：启动 CanvasHost 后在 Chrome 打开/用 Playwright 真机输入固定描述并生成（或复用后端真实任务并刷新界面），确认页面能查看首/尾、双视频、`.blend` 下载和版本记录；留存截图与最终文件路径。若浏览器自动提交受时间限制，至少必须用真实后端完整任务+真实界面可回看/播放，不能只测假数据。
- [ ] 全量：`.venv\Scripts\python.exe -B -m unittest discover -s tests/py -v`，`npm run test:js`，尽量 `npm run test:e2e`；报告任何既有/环境失败。`git diff --check`，review改动范围与旧历史文件未动。
- [ ] 如真实 gate 失败且超出可修范围，停止并报告证据；不把 mock 绿灯当最终完成。最终交付包括代码/规格/验证记录、实际成片路径、白模产物路径、已知边界与未决风险；不自动 push。

## 自检记录

- 覆盖：Q1–Q22 对应目标/构建/渲染/导入/回传/历史/分支/UI/验收；真实能力门禁单独列出；旧入口退场不删历史。
- 接口一致性：各模块间用 `source`、`attempts[]` 相对路径、`video` 字段沟通；`WhiteboxService` 依赖的 fake 方法与 Task 2–4 公共签名一致。
- 发现风险已进 Review Focus 与 Task 5/9。
- 无 TBD 占位：预算初值可调但 Task 9 必须按实测落地；若未达到真实成片，任务不算完成。
