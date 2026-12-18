# 白模镜头到 AI 成片 — 实施与验证记录

**日期：** 2026-12-18（Asia/Shanghai）
**基线：** `integration/three-repos-20261216`，改动前 `55eadfcf2515eb134daa59b8896c0efdce8c7245`
**结论：** 首版 5 秒单镜头链路已真实跑通并产出可播放成片；真实产物和界面证据见下。属于首版可用验证，不是任意题材/照片级写实承诺。

## 1. 本次范围与设计落点

- 新面板「白模出片」在现有画布顶栏、分镜卡入口、导演台入口进入；不再从节点选择器创建旧 scene 节点。旧 scene 节点只读显示旧产物/旧 JSON，不删除磁盘历史文件。
- 新增 `backend/whitebox_store.py`、`whitebox_brain.py`、`whitebox_blender.py`、`whitebox_video.py`、`whitebox_service.py`、`whitebox_api.py`、`assets/whitebox_render.py`、`js/whitebox-ui.js`、`styles/whitebox.css` 及对应测试。
- `/prod/whitebox/*` 在宿主内提供素材上传、建任务、查询/取消/重试/删除、产物下载；`CanvasHost` 通过注入 service 做测试，未改变 `/prod/ai`、`/prod/scene/*`、旧历史文件读取路径。
- 最终成片只在本机 Tela Studio 上生成，复用现有云端大脑配置（`studio_config.json`，`deepseek-flash`）和本机视频模型；不增加第三方服务或密钥落盘。

## 2. 实施中真实发现与裁定（Ruling）

1. **白模持久工作区不能放在 `场景/`**：旧 `AssetLifecycle` 把 `场景/` 下的媒体当临时资产并定时 sweep。首份任务完成后曾发生 `first/mid/last/guide/ blend` 被清走，只剩 JSON 与 `.blend1`。已把新工作区迁到仓库根 `whitebox/`（已 gitignore），`WhiteboxService.from_workspace` 与测试 `test_from_workspace_keeps_durable_media_outside_scene_sweeper_root` 固化该边界；最终样本由 `.blend1` 恢复重建了白模三件套，最终成片另存保留。旧 `场景/` 留在原处不动。
2. **`deepseek-flash` 的推理预算**：该接口把 `reasoning_content` 计入 completion；32k token 在复杂首稿/返工上出现“只有推理没有正文”。最终策略：首轮正常推理，返工 `reasoning_effort:"low"`，复核 `thinking:{"type":"disabled"}`，首轮 `max_tokens=65536`（本机 API 实测接受 65536/131072 上限）。相应读取失败/空正文都会留下 `WhiteboxBrainError`，不会当成功。
3. **复核不能变成无限加戏**：第一次真实复核以作者自拟但用户未要求的柜子/台灯/镜子缺失反复要求返工。已收缩复核标准为只以“用户原始描述”的核心要求为准；作者自述不是验收单，首轮核心空间/主体成立即可 pass，额外家具缺失不构成返工。相应提示在 `REVIEW_SYSTEM`。
4. **视频路线修正（关键）**：
   - 原设计的 `shots + first_frame + last_frame + guide` 经本机 Tela 0.4.15 / tela 0.5.20 真机跑通，但成片抽帧几乎是灰模 guide 的缩放/重编码，未生成真实皮肤、服装、材质，不满足 Q4/Q5。该路线不作为新白模链的成片路线。
   - 改用本机支持的**全帧视频重绘**：`video_submode:"inpaint"`、`canvas_path=上传的 guide.mp4`、`denoise=0.95`、`mp:"custom", size:"640x360"`、`audio_mode:"none"`，在提示词中明确“灰模仅作空间/调度参考，重绘为彩色真人实拍，真实皮肤/头发/服装/材质，不保留灰模外观”。实测同一白模生成 640×352、120 帧、5.000 秒无声成片，人物从门口走向床边且镜头推近，已补出真实皮肤、头发、牛仔裤、床品/灯光质感。
   - 0.4MP (`mp:"0.4"`, 832×480) 的 inpaint 在本机 6G 显存上实际 OOM（3.8GiB free / 2.0GiB used，1.6 秒失败），所以最终固定安全档 `640x360`（实际 640×352）。预检的非硬 `fix_patch` 只在白名单内自动应用并复检；`inpaint_frames_auto_aligned` info 不阻断；硬冲突/readiness 假仍失败。旧 `scene_ref` 节点协议不改。
   - 成片首版不是照片级：640×352 较低分辨率，房间风格偏素净；可看、可辨、非灰模，但达不到商业成片质感。这是当前 6GB 显存/现有本地模型下的首版真实边界。
5. **视频失败可只重试视频**：为避免一次预检/OOM 让 AI 白模白做，新增 `POST /prod/whitebox/jobs/{id}/retry-video` 与 UI 按钮「只重新生成视频（复用白模）」；复用 kept attempt，绝不隐含重新调用大脑/Blender。完整重试仍创建新任务。旧成功/失败记录保留。

## 3. 真实能力门禁记录

### 3.1 云端大脑

- `WhiteboxBrain.from_tela_dir(D:\Tela\Tela)` 读到现有 `base=https://api.deepseek.com`、`model=deepseek-flash`、key 存在；真实看图测试（32×32 红色图）返回 HTTP 200 且认出红色；最终任务作者成功生成约 11.8KB Blender 程序并在第二次正常推理预算下只返回一个 JSON。
- 失败证据：早期实际调用出现 `WhiteboxBrainError: 云端大脑没有返回最终内容（只有推理内容没有最终正文）`，并把失败尝试保留在历史；没有把空结果送入 Blender 或伪造成成功。详情/凭据不写入日志。

### 3.2 Blender 与白模

- 真机版本 Blender `5.3.1`，FFmpeg/ffprobe `9.0-full_build`，GPU RTX 4050 Laptop 6GB；`tests.py.test_whitebox_blender_real` 真实构建→渲染→重新打开 `.blend` 全部通过。
- 最终任务 `wb_545f248a1d`：AI 首次正常推理约 123 秒，Blender build 约 2 秒，Workbench 120 帧渲染约 4.5 秒，真实渲染复核约 1.5 秒，一轮通过。程序没有使用旧 10 构件/ScenePlan 白名单；生成了墙/门/窗/床/床头柜/灯/衣柜/地毯与完整人偶，场景为 960×544、24fps、120 帧、无音轨 guide（5.000 秒）。`scene.blend` 可在 Blender 重新打开；实际文件哈希见 §4。
- 失败路径由 unit tests 覆盖：坏 JSON、空脚本、Blender 崩溃、超时/取消、无相机/无网格、黑帧/空帧、ffprobe 错时长/音轨；真实失败尝试保存在其他 job 历史（如 `wb_f219c6cef0`、`wb_464681bcd2`），未删除。

### 3.3 本机视频模型

- 真实 Studio：Tela Studio `0.4.15`、Tela `0.5.20`；最终 `inpaint` 请求经真实 `/api/preview-cmd` `ready=true`（仅 info 帧对齐提示），真实 `/api/generate/video` → 轮询 `/api/history` → done；任务耗时约 93.5 秒。
- 早期 `shots` 路线真实产物 `wb_...` 的 `final.mp4` 已确认近似灰模复制；其为反面证据，未用作最终交付。0.4MP inpaint 真机 OOM；0.4MP 以上不盲目重试，640×360 成功。
- 最终成片 ffprobe：H264/yuv420p、640×352、24/1fps、120 帧、**5.000000s**、无 audio stream、631,274 字节。
- **真实导入/精修回流验证：** 将最终样本的 `scene.blend` 经真实 `POST /prod/whitebox/assets` 上传得到 blend asset，再 `POST /prod/whitebox/jobs/import` 创建任务 `wb_1d5cf22065`：跳过大脑作者调用，受控 Blender 重新渲染约 4.5 秒，记录 `attempt-01 status=kept`，再自动走同一 inpaint 视频桥并成功返回 640×352/5.000s/120 帧/无声成片，任务状态 `succeeded/done`。说明外部 `.blend` 上传和“改完再回流出片”的实际后端路径已经跑通。

## 4. 最终交付样本（真实任务）

- **任务编号：** `wb_545f248a1d`
- **用户输入：** “一位女性从卧室门口走到床边停下，镜头缓慢推近”（16:9，首版 5 秒）
- **状态：** succeeded / done；当前轮次：1；尝试 1 次（kept/pass）
- **最终 AI 模型任务：** `20261218_134145_327053`（`video_submode=inpaint`, `denoise=0.95`, service actual `seconds=5.0`）
- **目录：** [whitebox/jobs/wb_545f248a1d](</D:/Tela/TelaCanvas/whitebox/jobs/wb_545f248a1d>)

| 产物 | 相对路径 | 大小（bytes） | SHA-256 |
|---|---|---:|---|
| 最终 AI 成片 | `final/final.mp4` | 631274 | `46ece8a493615ba24affeba5ed86c92769535ec86ba795ae6474a765f3d641f9` |
| 可编辑 Blender 工程 | `attempt-01/scene.blend` | 156176 | `a602e390296fbf43e9da53f97beaad781b0871681d2f014b85fee73cef79f104` |
| 白模首帧 | `attempt-01/renders/first.png` | 522809 | `d6db12092cfacf0f2bb0a9c18bafb15bab864fbfd64ef1d27e4b792340a8a1ab` |
| 白模尾帧 | `attempt-01/renders/last.png` | 500247 | `d09850273ecf3c223eb62b1b2f99f7218ec4298d67f2550c3ea8424e7c13e78a` |
| 白模引导 MP4 | `attempt-01/renders/guide.mp4` | 318801 | `bf246c29f2185a38a35d7011a93ebee7015344a8ee759bd9ae46954aa9f77e9c` |

- 白模 guide ffprobe：H264/yuv420p、960×544、24fps、120 帧、5.000000s、无音轨。
- 成片抽帧/目视检查：起始为灰模卧室/女性人偶在门口；最终为实拍质感女性（皮肤、长发、浅色上衣、蓝色牛仔裤）从门口走向床侧，镜头推近，房间/床/床头灯等结构一致；不是灰模复制。可见模型把灰模人偶体块翻译成衣物体态，没有真实素材身份要求，故不评价 likeness。
- **视觉对照：** [白模三段 vs 成片三段 contact sheet](</D:/Tela/TelaCanvas/docs/superpowers/verification/assets/2026-12-18-whitebox-final-contact-sheet.jpg>)
- **真实界面：** [白模出片面板真实 Chrome 截图](</D:/Tela/TelaCanvas/docs/superpowers/verification/assets/2026-12-18-whitebox-shot-pipeline-ui.png>)

## 5. 界面与接口真实验证

- Chrome（`playwright-core`，真实 `http://127.0.0.1:17888`）：打开页面→顶栏「白模出片」→选择任务→最终页面显示 **3 张白模静帧、2 个 video（白模引导与最终成片）、`.blend`/首帧/尾帧/成片下载**，历史 5 条；最终 `<video>` `readyState=4`、真实 `play()` 后播放头到 1.21s，无 console/page error。截图见上。
- 界面「生成并出片」真实点击用网络拦截验证 POST body：`description/aspect="16:9"/mp="0.5"/refAssetIds/shot` 正确，收到任务后进度区与历史立即出现新任务（mock 仅用于验证 UI 提交契约，不冒充真实建模）。
- 真实 HTTP：上传→创建→轮询→完成；`GET /prod/whitebox/jobs`、`/health`、文件下载；`.blend` 响应 `Content-Disposition: attachment`。真实 `/retry-video` 修复了视频预检失败、保留白模复用；真实 `/cancel` 采集中断；旧 `/prod/capabilities` 仍可达。
- UI 修复：历史侧栏曾因全局 `aside` 样式变成 400px 并压住第三张白模图，CSS 已改为静态 224px 列，截图验证三图完整。

## 6. 自动化验证（最终代码）

- `node --test tests/js/*.test.mjs`：**368 tests / 368 pass**（含新增 `whitebox-ui.test.mjs` 5 例、更新 `card-layout` 新入口/旧退场断言）。
- `npm run lint`：**0**；`npm run build`：**成功**（16 modules）；`npm run typecheck`：**通过，45 files，新增0/存量0**。
- `tests.py.test_whitebox_*`（6 模块 + 真实 Blender）：单元/接口测试通过；`test_whitebox_blender_real` 真实 Blender 通过。
- 全量 Python：`D:\Tela\TelaCanvas\.venv\Scripts\python.exe -B -m unittest discover -s tests/py -p "test_*.py" -v` → **327 tests OK，1 skipped**（真实工具/平台条件跳过），`exit=0`。`test_portable` 已随 RUNTIME 补全新后端/JS/CSS/资源；第一次全量暴露的白模 store 同毫秒排序问题已用 `sequence` 修复并回归。
- 未把 `npm run test:e2e` 全量当成新功能证据：旧场景 E2E 用例仍假定可编辑旧 scene，有意退场；真实新面板已通过真实 Chrome 验证。未自动 push。
- 真实运行数据未纳管：`whitebox/` 已加入 `.gitignore`；历史 `场景/`、`.canvas-backups` 等没有删除或改写。

## 7. 明确边界 / 后续

- 成片为 640×352、偏素净室内，尚非商用写实成片；6GB 显存下 0.4MP inpaint 会 OOM。要提升分辨率/写实度需更高显存或新模型能力，不能靠把请求改回 `shots` 伪装。
- 自动大脑对任意描述的效果、稳定性未证明；首版只验收固定样例。首屏大脑/图表等依赖真实 API key 与本机服务。
- 全局 `AssetLifecycle` 仍按原规则扫描 `场景/`；新 `whitebox/` 不在此目录。若未来移动工作区，必须同步改 `WhiteboxService.from_workspace` 及回归测试，禁止放回 `场景/`。
- 旧 scene 历史节点只读；已新增通配仅限旧命名与 `场景/` 内的 `/prod/scene-download/<scene_xxx>.blend`（只读），旧引导/首尾帧仍走 `/prod/scene-file` 并可下载。旧编辑器/生成入口不再可用；新链路 `.blend` 下载完整。
- 可选参考图在真实 inpaint 预检中通过（额外图放 `ref_items`）且单元/接口覆盖上传与传参；最终固定样例没有使用参考图，未做带图 inpaint 的实际成片验收。
