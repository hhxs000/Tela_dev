# 白模节点工作流 — 真实本机施工与验收记录

**日期：** 2026-12-18（Asia/Shanghai）
**分支：** `integration/three-repos-20261216`
**计划冻结提交：** `ed9ae12`；**基线：** `38b5291`
**施工提交：** `aab4b52` → `e74e315` → `d056aa4` → `9f2fc1e` → `840b27c` → `63e0c88` → `5895b67` → `14ec7a2`（便携清单）
**结论：** 默认彩色节点配方已在本机真实 CanvasHost 17888 / Studio 17860 / Blender 上从一句话 + 原设定图跑到 120 帧交付副本；手动端口连线、失败/取消保留旧产物、显式更新版本与 `inputDirty`、旧历史下载与真实 `.blend` 回流建模都有真机证据。6 GB 显存下的画质与一次性预检 OOM 边界见 §9，未用 mock 冒充最终证据。

> 真机运行使用真实 `http://127.0.0.1:17888` 与真实 Chrome（独立 context，沙箱内的 `localStorage` 才注入了待检快照，**没有改用户浏览器的存储**）。`tests/e2e/whitebox-*.mjs` 的 mock Chrome 用例与真实流程分开统计（§3）。

## 1. 真实环境与启动核对

- CanvasHost 17888：`/prod/whitebox/health` → `brain.model=deepseek-flash`、`hasKey=true`、`blender=true`、`studio.available=true`（Studio 0.4.15）；`/prod/capabilities` → `busy=false`。
- Studio 17860：`/api/status` 0.4.15，开跑前 `/api/task` → `running=false`、`queue.active=null`、`pending_count=0`。
- 旧白模 store 里两条历史 job（`wb_ba225d1c01`、`wb_77b5b7b704`）都是 `succeeded/done`，没有在飞任务后**只重启了 CanvasHost** 加载新后端（重启后 `/prod/whitebox/model-jobs` 从 404 变 200）；Studio 进程未重启。
- 真实运行开始前 `/prod/whitebox/model-jobs` 为空；真实参考图是基线原始文件 `whitebox/uploads/asset_b24c3c9a84/source.png`（sha256 `c2de144038c3dfbd44a2b0d144f04b26e231d795bffdea920c6608a27fae7edd`）。
- 本机：RTX 4050 Laptop 6 GB，Studio `vram_budget_mode=custom`、`vram_budget_custom_gb=4.0`；ffmpeg/ffprobe 9.0-full_build。

## 2. 默认彩色配方：一次真实全链路

### 2.1 输入与任务

- 原文：**“图中的女孩慢慢走到床上睡觉”**；原设定图经 `/prod/whitebox/assets` 真实上传为 `asset_7a9f1d87d2`。
- Board：`wbr_6142d0cb-839`，标题 **“白模出片 · 图中的女孩慢慢走到床上睡觉”**；7 个节点（描述、白模、彩色提示词、图片、视频提示词、视频、参考素材），配方 `whitebox_color_v1`。
- 真实 Chrome 点击快捷入口「白模出片 → 生成并出片」，点击后当前画布仍是原“真实 E2E · 当前编辑画布”（index 0、文本节点内容未变）；新配方在后台板 index 1 创建。完成时再点「打开节点图」才切换。
- 端到端耗时：点击到 UI 读到 `done` **294.8 s**；recipe `createdAt=07:42:22.828Z → updatedAt=07:47:13.520Z`（**290.7 s**）。

### 2.2 真实 job / 耗时

| 阶段 | 真实 job / 标识 | 实际结果与耗时 |
|---|---|---|
| 白模建模 | `wb_7d52f9b3c7`（`pipeline=modeling`，attempts=1） | 07:42:23.132 开始 → 07:44:46.020 `done`；约 **142.9 s**（author 约 136 s，Blender build 1.1 s、render 4.7 s、复核 1 s）。5 个输出角色 `first/mid/last/guide/blend`。 |
| 视觉方案 | `POST /prod/whitebox/model-jobs/wb_7d52f9b3c7/visual-plan` | 07:44:51 左右完成；返回并缓存 `colorPrompt`(362 字)/`videoPrompt`(336 字)；无禁用灰模词。 |
| 彩色首帧 | Studio image job `20261218_154454_712209` | 07:44:54 提交 → 07:45:21 完成；约 **24 s**；产物 `img_1218_154454_640x352.png`。 |
| 静帧门禁 | `POST /prod/whitebox/color-review {kind:"still", path:<彩色首帧>}` | `verdict:"pass"`；有风格化/肢体衔接 issues 与分辨率 warning（见 §2.4），仍继续。 |
| 视频 | Studio video job `20261218_154523_023702` | 07:45:23 提交 → 07:47:07 `saved ...vid_1218_154523_5s_640x352.mp4`；约 **104 s**。 |
| 片段门禁 | `POST /prod/whitebox/color-review {kind:"clip", path:<raw>}` | `verdict:"pass"`；issues/warnings 见 §2.4。 |
| 交付裁剪 | `POST /prod/whitebox/finalize {path:<raw>, key:"wbr_6142d0cb-839"}` | 07:47:13.520 `done`；写 `whitebox/exports/wbr_6142d0cb-839/final.mp4`。 |

原始请求/响应摘要保存在 [`requests.json`](assets/2026-12-18-whitebox-node-e2e/requests.json)、[`responses.json`](assets/2026-12-18-whitebox-node-e2e/responses.json)，配方完整板与文本见 [`board-done.json`](assets/2026-12-18-whitebox-node-e2e/board-done.json)。时间线摘录：

```
07:42:22.828Z recipe created (modeling)
07:42:23.132Z wb_7d52f9b3c7 [author] 第 1 轮：编写 Blender 程序
07:44:39.216Z [build] → 07:44:40.306Z [render] → 07:44:45.006Z [review]
07:44:46.020Z [done] 白模建模完成
07:45:21.132Z colorizing 完成 → 07:45:21.132Z video 阶段
07:47:07.087Z Studio saved raw clip → 07:47:10Z final_review → 07:47:13.520Z done
```

真实下发的参数（从 `requests.json` 直接读出）：

- 建模请求：`{description:"图中的女孩慢慢走到床上睡觉", aspect:"16:9", refPaths:["D:\\Tela\\TelaCanvas\\whitebox\\uploads\\asset_7a9f1d87d2\\source.png"]}`。
- 图片：`image_submode=inpaint`、`denoise=0.95`、`megapixels=custom`、`size=640x352`、`aspect=16:9`、`steps=6`、`cfg=1`、`lora=auto`、`sampler=auto`、`seed=42`、`batch_count=1`；`canvas_path` 为放置后的 `D:\Tela\Tela\outputs\uploads\canvas_f72babfd9230ce6d755d848e17984450.png`，它和 `wb_7d52f9b3c7` 的首帧 `renders/first.png` 字节相同（sha256 均为 `f72babfd…28204`）。
- 视频：`video_submode=fl2va`、`seconds=5`、`mp=custom`、`size=640x360`、`aspect=16:9`、`seed=42`、`audio_mode=none`、`batch_count=1`、`first_frame=<彩色首帧>`；请求里 **没有 `last_frame`、没有 guide**；实际自动解析 FL2VA int4 底座并走 8 步。recipe 默认视频节点的 links 只有 `[彩色图片节点, 视频提示词节点]`。
- 最终化：只对真实 raw 视频重编码裁剪，不覆盖 raw；源/目标路径见上表与下面的探针。

### 2.3 产物、ffprobe 与哈希（实际值）

| 产物 | 路径 | 字节 / sha256 | ffprobe |
|---|---|---|---|
| 白模首帧（输入给彩化） | `whitebox/jobs/wb_7d52f9b3c7/attempt-01/renders/first.png` | — / `f72babfd9230ce6d755d848e17984450b6557a018316413a37515a4c54328204` | — |
| 彩色静帧 | `D:\Tela\Tela\outputs\images\img_1218_154454_640x352.png` | 353195 / `d706912ca550d8d1fc31b4f0a7d2de8c2d8c5a012b161a75e2cf2d0900b0bfc8` | 640×352 |
| Raw 视频（Studio） | `D:\Tela\Tela\outputs\videos\vid_1218_154523_5s_640x352.mp4` | 1134196 / `b3cafdccf9fc3bbdc2e271647c372233087858ab33e7995739a4dacd09f5dd25` | h264 / yuv420p / 640×352 / 24 fps / **124 帧 / 5.166667 s** / 无音轨 |
| **交付 final** | `D:\Tela\TelaCanvas\whitebox\exports\wbr_6142d0cb-839\final.mp4` | 762605 / `b13acd93629825d73027eb32a361c04fa3fc130d648cd26015e1c23f5b6e3616` | h264 / yuv420p / 640×352 / **24/1 fps / 120 帧 / 5.000 s / 无音轨** |
| 交付 URL | `http://127.0.0.1:17888/prod/whitebox/exports/wbr_6142d0cb-839/final.mp4` | — | — |

复跑探针：`ffprobe -v error -count_frames -show_streams -show_format -of json`；原始数据在 [`probe-evidence.json`](assets/2026-12-18-whitebox-node-e2e/probe-evidence.json)。最终 MP4 与 raw 副本也随证据保存在 [`2026-12-18-whitebox-node-final.mp4`](assets/2026-12-18-whitebox-node-final.mp4)、[`2026-12-18-whitebox-node-raw-124f.mp4`](assets/2026-12-18-whitebox-node-raw-124f.mp4)（与上面哈希一致）。

> **运行目录清理观察**：本轮后半段（约 16:00:44）Tela 清空了 `D:\Tela\Tela\outputs\images` 与 `outputs\videos` 下的生成片（raw 视频与其后的彩色静帧都不在原路径；旧 job 元数据仍在），`whitebox/exports/.../final.mp4` 与 `whitebox/jobs/...` 未受影响。上面两个 MP4 与彩色静帧证据副本是在清理前/用已保存的字节副本保留的（哈希一致）。这导致手动复跑视频时首次 prepareMedia 报“素材不存在或不在已接入的目录中”；处理见 §5.4 与 §9。

### 2.4 真实视觉验收（人工看画面，不只看 verdict）

抽出的首/中/尾帧是交付 final 的 n=0/60/119；连同彩色静帧组成的联系表：[`2026-12-18-whitebox-node-color-contact-sheet.jpg`](assets/2026-12-18-whitebox-node-color-contact-sheet.jpg)。分项：[彩色静帧](assets/2026-12-18-whitebox-node-colored-still.png)、[final 0](assets/2026-12-18-whitebox-node-final-frame-000.png)、[final 60](assets/2026-12-18-whitebox-node-final-frame-060.png)、[final 119](assets/2026-12-18-whitebox-node-final-frame-119.png)。联系表左上=彩化静帧，右上=final 0，左下=final 60，右下=final 119。

- **去灰通过**：四格都是彩色真人实拍的摄影观感，床上与房间有暖色床头灯、浅色床品、窗帘与冷色窗；没有灰模/素模人偶/分面材质。颜色与轮廓不是把灰模着色，而是明确的彩色写实画面。
- **人物跟随**：深青蓝近黑的长卷发、黑色猫耳发箍、深紫色露肩短款上衣（袖口蓬起）、薄荷青大蝴蝶结腰带、黑色百褶短裙、黑色过膝长筒袜与黑色短靴均清晰可辨；猫耳/配色偏 cos 造型是参考图本身特征与造型取舍，不是灰模残留。场景由卧室床/床品/床头柜/暖灯构成。
- **动作/连续性**：静帧坐在床面；final 0 是同一彩色角色坐在床上，60 帧已闭眼坐在床上，119 帧仰躺/侧躺到枕头床品之间、眼睛闭上，动作确实从坐到躺，构图有推近再略拉远。镜头和人物颜色整体连续。
- **人工可见的瑕疵（未隐藏）**：面部妆效/磨皮偏强，五官略平滑、有一定 CG/人偶感（不是完全自然的皮肤质感）；末段躺姿的手臂与躯干衔接、肩臂关系略生硬，右腿/小腿与袜靴透视局部略生硬；背景窗与床品光影偏平；640×352 档皮肤毛孔/织物细纹有限，不能当商业写实高清成片。自动视觉复核也提出同类 issues：静帧“面部妆效/发色偏强风格化、五官略平滑、有一定人偶感”“腰后右臂衔接/右腿透视略生硬”等；片段“面部柔光/磨皮观感略 CG/人像滤镜”“图 2/3 面部细节略软、图 3 鼻唇/手部略软、腿部黑袜交界压缩模糊”。两条 verdict 都是 `pass`，但这里如实逐条披露，**门禁通过不等于照片级无瑕**。
- **画质边界**：640×352、单色首帧→FL2VA 续演，没有多帧一致化或高清修复；6 GB 显存下 640 档是当前可用档位，未拿它冒充商业成片。

## 3. 门禁结果（最终代码状态）

| 门禁 | 结果 |
|---|---|
| 全量 Python：`.venv\Scripts\python.exe -B -m unittest discover -s tests/py -p "test_*.py" -v` | **Ran 358 tests, OK (skipped=1)**，88.974 s；含 `test_portable` 8 tests OK |
| 全量 JS：`node --test tests/js/*.test.mjs` | **429 pass / 0 fail**（含提交回执拒收、视频输入守卫、复制画布与评审修复的回归） |
| `npm run lint` | exit 0，Checked 139 files，No fixes applied |
| `npm run typecheck` | exit 0，48 个文件，存量 0，新增 0 |
| `npm run build` | exit 0（UI 构建成功） |
| 定向 Chrome mock e2e `tests/e2e/whitebox-node.mjs` | **PASS 1 case / 28 assertions**（真实 Chrome 指针拖拽，mock backend） |
| 定向 Chrome mock e2e `tests/e2e/whitebox-recipe.mjs` | **PASS 2 cases / 81 assertions**（真实 Chrome + 真 store/runner/UI，mock 模型与 Studio） |
| 真实本机链路（不计入 mock 统计） | §2、§5–§7 的真实 CanvasHost/Studio/Blender/Chrome 证据 |

> 上表为完成 fresh-context 双轴 code review 并修复其发现后的最终数字（2026-12-18 下午复跑）；Python 358 含 1 skipped，JS 429。定向 Chrome 两套用例在评审修复后再次通过（节点 28 assertions、配方 81 assertions）。

- **未跑** `npm run test:e2e` 全量旧套件：本轮按 Task 8 允许的定向方式跑了新链路的两套 Chrome 用例与真实 Chrome 真机流程，没有把全量旧 e2e 历史场景（旧 scene 退场/旧基线耗时）冒充通过；旧白模与旧扫描接口回归已由 Python/JS 单测及 §7 的真实下载/建模复查覆盖。
- 便携包：`scripts/portable.py` RUNTIME 补入 `js/whitebox-graph.js`、`js/whitebox-engine.js`、`js/whitebox-recipe.js` 和 `backend/whitebox_color.py`（`styles/whitebox.css` 原本已在清单）；`tests.py.test_portable` **8 tests OK**，ZIP 只从已提交对象组装并解开导入 host 成功。

## 4. 刷新 / 重开与节点图恢复（真实）

- 配方完成后由「打开节点图」显式切换：index `0 → 1`，标题为配方标题，7 节点 / 5 artifacts / 5 个白模端口，dialog 关闭。
- 重新载入（先回到保存快照，再经真实白盒弹窗「打开节点图」）：`index=1`、`nodeCount=7`、`artifactCount=5`、`portCount=5`、`imageHasFirst=true`、`recipeStage=done`、`videoReadyState=4`、`videoPath` 与 `finalUrl` 原样恢复。见 [`05-node-graph-reloaded-fit.png`](assets/2026-12-18-whitebox-node-e2e/05-node-graph-reloaded-fit.png)（截图在重载后立即截取，缩略图/连通提示尚在重新探测；随后手动拖线/运行均正常，见 §5）；整板与结果见 [`followup-results.json`](assets/2026-12-18-whitebox-node-e2e/followup-results.json) 的 `afterReload`。
- 白模卡片上 5 个端口：首帧/中帧/尾帧/引导视频各有拖动属性与缩略图/「下载」，Blender 工程行仅下载、不参与拖动；首帧端口可实拖连线（§5）。原快捷弹窗在完成态仍显示配方卡片「已完成 · 成片可交付 / 交付副本 120 帧 · 5 秒 / 下载成片 / 打开节点图」，截图 [`03-recipe-done-dialog.png`](assets/2026-12-18-whitebox-node-e2e/03-recipe-done-dialog.png)。节点图总览 [`04-node-graph-done.png`](assets/2026-12-18-whitebox-node-e2e/04-node-graph-done.png)。

## 5. 手动端口连线（真实 Chrome 指针事件 + 真实运行）

在真实配方板上加了测试节点后，用真实鼠标 `mouse.move/down/up` 从白模端口拖到新卡片，**不是直接改 `links`**。

1. **首帧 → 新的 Tela 图片（局部重绘 / inpaint）**
   - 拖动后新图片节点 links=`[彩色提示词节点, wba_7d52f9b3c7_first]`；新节点参数为 `image_submode=inpaint, denoise=0.95, megapixels=custom, size=640x352, aspect=16:9, steps=6, cfg=1, lora=auto, sampler=auto, seed=43, batch_count=1`。
   - 点该节点「开始生成」→ 真实 Studio image job 成功，**已完成 · 21 秒**，生成 `D:\Tela\Tela\outputs\images\img_1218_155338_640x352.png`。
   - 真实 `/t/api/generate/image` 请求里 `canvas_path=D:\Tela\Tela\outputs\uploads\canvas_f72babfd9230ce6d755d848e17984450.png`；prepareMedia 将其从产物路径放入 Tela uploads，校验 sha256 **等于**被拖的首帧 `f72babfd…28204`。请求字段 `seed=43`、`image_submode=inpaint`、`denoise=0.95`、`size=640x352` 与节点参数一致。
   - 截图（新图左下的彩色结果就是这次手动 inpaint 的产物）：[`06-manual-first-to-inpaint.png`](assets/2026-12-18-whitebox-node-e2e/06-manual-first-to-inpaint.png)。
2. **引导视频 → 新的 Tela 视频（局部重绘 / inpaint）**
   - 拖动后新视频节点 links=`[wba_7d52f9b3c7_guide]`；默认视频节点的 links 仍是 `[彩色图片节点, 视频提示词节点]`（没有 guide），证明 guide 只是手动可选，不在默认链路里。
   - 新节点实际为 `video_submode=inpaint`，截图 [`07-manual-guide-to-video-inpaint.png`](assets/2026-12-18-whitebox-node-e2e/07-manual-guide-to-video-inpaint.png)。**本轮只真实验证了拖动连线合法与默认链路无 guide，没有点运行这个可选的 guide inpaint**（不把它冒称已跑通成片）。
3. **mid / last → 新图片节点（兼容）与 guide → 图片节点（不兼容拒绝）**
   - 真实拖 `mid` 到新图片节点：links=`[彩色提示词节点 fc867d03-7b5, wba_7d52f9b3c7_mid]`；拖 `last` 到另新图片节点：links=`[fc867d03-7b5, wba_7d52f9b3c7_last]`；均未运行。
   - 真实拖 `guide` 到新建的图片节点：**被拒绝**，toast 文案“引导视频是视频产物，只能接到视频处理节点（Tela 视频、SeedVR2、剪辑台等）”；目标节点 links 仍只有 `[fc867d03-7b5]`，没有 guide；默认视频 links 仍 `[a5c364a8-913, 98373ccc-6a2]`（彩色图与视频提示词），没有 guide。截图 [`14-incompatible-guide-to-image-rejected.png`](assets/2026-12-18-whitebox-node-e2e/14-incompatible-guide-to-image-rejected.png)，数据 [`manual-drag-extra.json`](assets/2026-12-18-whitebox-node-e2e/manual-drag-extra.json)。
4. **真实手动运行一条“彩色首帧 → 视频”（复用默认视频节点另起一次运行）**
   - 在保存的真实配方板快照上重新打开，默认视频节点 links 仍是 `[彩色图片节点 a5c364a8-913, 视频提示词节点 98373ccc-6a2]`；手动点该节点「开始生成」。真实 Studio video job `20261218_161256_112117` 完成（**已完成 · 110 秒**，attempts=1），新 raw 路径 `D:\Tela\Tela\outputs\videos\vid_1218_161256_5s_640x352.mp4`（124 帧、h264、yuv420p、640×352、24 fps、1134196 字节，sha256 `b3cafdcc…`，与第一次 raw **字节相同**，固定 seed 42）。
   - 真实 `/t/api/generate/video` 请求：`video_submode=fl2va, seconds=5, mp=custom, size=640x360, aspect=16:9, seed=42, audio_mode=none, batch_count=1`，`prompt` 长 336 字，`first_frame=…img_1218_154454_640x352.png`，**无 `last_frame`**。节点 `completed=true`、`finishedAt` 更新；recipe 仍 `done/done`、原 `finalReport.url` 未被改写（这次是手动节点运行，不驱动新 finalize）。截图 [`13-manual-colored-first-to-video-rerun.png`](assets/2026-12-18-whitebox-node-e2e/13-manual-colored-first-to-video-rerun.png)，数据 [`manual-video-evidence.json`](assets/2026-12-18-whitebox-node-e2e/manual-video-evidence.json)，新视频副本 [`2026-12-18-whitebox-node-manual-video-rerun.mp4`](assets/2026-12-18-whitebox-node-manual-video-rerun.mp4)。
   - **中间失败与恢复（如实记录）**：Tela 在约 16:00:44 清理 outputs/images 后，第一次尝试这个手动视频复跑在 `prepareMedia` 处报“素材不存在或不在已接入的目录中：img_1218_154454_640x352.png”，没有创建 job。把证据目录中的彩色静帧字节副本（sha256 `d706912c…`）复制回它记录的原路径 `D:\Tela\Tela\outputs\images\img_1218_154454_640x352.png` 后重跑，才得到上面的真实 110 s 成功。这说明 Tela outputs 是会被清理的运行目录，长期复用应以白模持久目录/证据副本为准，不能把 Tela 中间输出当永久素材；默认配方在同一会话内按顺序运行不受影响。**未把第一次无 job 的尝试算成成功。**
5. **默认视频守卫（Review 修复后）**：配方自动视频阶段现在除要求色图与提示词连线外，还要求 `video_submode=fl2va`、`audio_mode=none`，并拒绝视频节点上任何额外非文本输入（guide/mid/last/原始参考素材）；否则在提交前 `video_failed` 并给出可读原因。JS 回归覆盖四种额外输入与两种预设改动；真实默认配方原本就只有彩色图+视频提示词，因此不受影响。手动用户在非配方驱动的手动重跑里仍可自行改节点设置（这是显式手动操作，不是默认链路）。
6. **未做**：guide→视频 inpaint 仅拖线合法验证并手动运行了彩色首帧→视频（上条）；mid/last 仅验证拖线合法，没有运行它们；未把 guide 路径当默认成片或视觉通过证据。

## 6. 版本固定、失败/取消、显式更新与脏标记（真实）

完整链路结果：[`followup-results.json`](assets/2026-12-18-whitebox-node-e2e/followup-results.json)，关键日志：[`followup.log`](assets/2026-12-18-whitebox-node-e2e/followup.log)、[`version-continue.log`](assets/2026-12-18-whitebox-node-e2e/version-continue.log)。

1. **再点建模节点运行 → 取消（旧产物不动）**
   - 在已成功节点上点「开始建模」，新 job `wb_cecb842446` 进入 author；随即再点取消。
   - 取消是在白模作者当前同步大脑调用返回后的安全检查点生效的：15:54 左右发起，节点在 **15:56:28** 才 settled 为 `cancelled=true`、`msg=已取消`（约 2 分钟，见 §9 边界）。
   - 取消后：`artifactIds` 仍是原 5 个 `wba_7d52f9b3c7_*`；`currentRunId` 仍 `wb_7d52f9b3c7`；默认图片节点仍链旧 first（`firstStillLinked=true`）。没有删旧产物、没有换 links。截图 [`08-version-cancel-keeps-old-artifacts.png`](assets/2026-12-18-whitebox-node-e2e/08-version-cancel-keeps-old-artifacts.png)。
2. **再次真跑成功 → 新版本与提示**
   - 新 job `wb_d76ff5a999` 真实成功：attempts=2（第 1 轮复核要求返工，第 2 轮 kept），从 15:56:29 起约 166 s。节点 `runs=2`，`board.artifacts=10`（每个角色 v1/v2 各 5），`oldFirstStillPresent=true`；`board.artifacts` 中旧版本全在。默认图片节点 links **仍指旧** `wba_7d52f9b3c7_first`（没有静默更新）。
   - 卡片出现：`上游有新版本 · 首帧` + 「使用最新版本」按钮；旧视频路径仍是 `vid_1218_154523_5s_640x352.mp4`。截图 [`09-version-stale-notice.png`](assets/2026-12-18-whitebox-node-e2e/09-version-stale-notice.png)。
3. **点击「使用最新版本」→ 只显式换 link，旧结果保留，不自动跑**
   - 默认图片 links 变为 `[彩色提示词节点 fc867d03-7b5, wba_d76ff5a999_first]`；`inputDirty=true`；`completed` 仍 true；`path` 仍是旧彩色图 `img_1218_154454_640x352.png`；`job` 不存在（**没有自动开始生成**）；卡片显示 **“输入已更新，旧结果未重跑”**；stale 按钮消失。截图 [`10-input-dirty-old-result-kept.png`](assets/2026-12-18-whitebox-node-e2e/10-input-dirty-old-result-kept.png)。
   - 截图里手动建的图片与视频 inpaint 节点也各自提示其上游 old 版本（它们没有被自动迁移）。
4. **手动重跑图片成功 → 清脏标记**
   - 点图片节点「开始生成」→ 真实 Studio image job 成功（15:59:20 左右点击 → 15:59:44 成功，约 24 秒），新路径 `img_1218_155920_640x352.png`；`inputDirty` 字段消失（undefined），UI 脏提示文字为空。最终板 9 个节点（原 7 + 手动建 2），仍有 10 个 artifacts（全部来自两轮建模的 5 个端口角色），默认视频路径仍是旧 raw、未被自动重跑。截图 [`11-input-dirty-cleared-after-success.png`](assets/2026-12-18-whitebox-node-e2e/11-input-dirty-cleared-after-success.png)。
   - 失败/取消分支不删 `inputDirty` 的语义由 JS 单测覆盖；本轮真机取消验证了不删旧 artifacts/不换 links。

## 7. 旧历史与真实 `.blend` 回流（真实）

### 7.1 旧历史下载仍可用

- 旧历史列表仍只有 `wb_ba225d1c01`、`wb_77b5b7b704`（未被新配方任务混入/替换）；同一 `/prod/whitebox/jobs` 旧接口可读。`wb_ba225d1c01` 的 final/blend/first/mid/last/guide 真实 HTTP GET **全部 200**，哈希/字节见 [`legacy-download-evidence.json`](assets/2026-12-18-whitebox-node-e2e/legacy-download-evidence.json)：

| 角色 | HTTP | 字节 | sha256（前 12 位） |
|---|---|---|---|
| final | 200 | 773947 | `bada279b5462` |
| .blend | 200 | 158587 | `2fa8212e8ce6` |
| first | 200 | 507765 | `7a525e81f715` |
| mid | 200 | 517268 | `48e8f4985b36` |
| last | 200 | 507721 | `e9a88d576a02` |
| guide | 200 | 306857 | `c3e5a3d07592` |

- 真实 Chrome 打开旧弹窗，历史里两条旧记录（原文样例与“导入 .blend 白模”）仍显示；点原文样例后结果区有「下载可编辑 .blend」「下载白模引导视频」「下载最终成片」「下载首帧/尾帧/中间帧」等链接（href 为旧 file 路径、`download` 属性齐全）。截图 [`12-legacy-history-downloads.png`](assets/2026-12-18-whitebox-node-e2e/12-legacy-history-downloads.png)，DOM 摘要 [`legacy-dialog-evidence.json`](assets/2026-12-18-whitebox-node-e2e/legacy-dialog-evidence.json)。

### 7.2 已有 `.blend` 真实上传 → modeling-only 成功

- 真实读取旧 job `wb_77b5b7b704/attempt-01/scene.blend`，multipart 上传 `/prod/whitebox/assets` → `asset_afbe02d945`（`source.blend`，真实 217554 字节）；再 POST `/prod/whitebox/model-jobs {blendAssetId:"asset_afbe02d945"}`。
- 新 modeling job **`wb_835a99c31c`**（pipeline=modeling）queued → running/import render → **succeeded/done，6.1 s，attempts=1**；输出角色 `first/mid/last/guide/blend` 五个真实文件都存在。响应 **无 `video` 字段**，job 目录下**无 `final/` 目录**，旧 `/prod/whitebox/jobs` 列表仍是原两条（没有进入旧 shot 视频阶段、没有伪造新配方成片）。证据：[`import-modeling-evidence.json`](assets/2026-12-18-whitebox-node-e2e/import-modeling-evidence.json)、[`probe-evidence`](assets/2026-12-18-whitebox-node-e2e/probe-evidence.json)（后者是默认配方那次，不是本次导入）。本轮走的是真实 upload + modeling 接口，没有跑旧 `/jobs/import` 旧视频链路；旧 shot 接口继续由 Python 单测回归。

## 8. 施工中暴露的真实问题与本轮修复（Ruling）

1. **真实首次提交被 400 拒绝：`refPaths` 到白模自身上传目录不在 Tela 接入根目录**
   - 现象：第一次真实点击生成后 recipe 停在 `modeling`、无 job；真实 `POST /prod/whitebox/model-jobs` 返回 400 `参考图不存在或不在已接入的目录中`。根因：前端上传返回的是 `D:\Tela\TelaCanvas\whitebox\uploads\asset_*/source.png`，而 `MediaWorkspace.stage_media` 只认库根/输出根，不认 TelaCanvas 下的 `whitebox`。这是 Task 8 真机才暴露的集成断点（mock 没盖住解析器真实路径）。
   - 修复：`backend/media_workspace.py::stage_media` 的**暂存允许源**加入 `(self.here / "whitebox").resolve()`；只对这个由服务端拥有的白模工作区放行，仍拒绝 `TelaCanvas` 下其他任意文件（新增 `tests/py/test_media_workspace.py` 断言）。重启 CanvasHost 后，实际请求解析通过；真实链路随后一次成功。没有把该 400 隐藏成成功或跳过。
   - 首次 400 发生在建 job 前（没有发生模型调用或伪造产物）；`model-jobs` 列表为空，随后才创建 `wb_7d52f9b3c7`。
2. **回执拒收会让配方停在提交待确认**：首次真实 400 后，现有 `job-lifecycle` 保留 `submissionId` 等回执复核；`recoverSubmission` 将 receipt 置 rejected 后只在 job 循环里改变节点，没有通知 recipe runner，本会永远 `running/modeling`。修复：`js/app.js` 的 `onLoopNode` 把节点状态变化通知给 `whiteboxRunner.onNodeSettled`（仅配方板）并 `onIdle`；新增 JS 回归 `whitebox-recipe.test.mjs`「a submission awaiting receipt confirmation does not hang forever when the receipt is rejected」。这样真实 4xx 回执最终进入 `modeling_failed` 而不是假运行。
3. **真实 GPU preflight 一次性 OOM**：在 §5 手动 inpaint 的早期尝试中，Studio 实时预检返回 `GPU 0 ... out of memory: 3.9 / 6.0 GiB free (1.9 GiB used) [preflight]`（当时已跑过 FL2VA，显存仍被占用；`vram_budget_custom_gb=4.0` 属本机设置），经手动重试后同一节点真实成功（21–23 s）。最终 §5 证据是成功那次（`img_1218_155338`），但这次失败/重试如实记录为 6 GB 显存的边界；没有通过改阈值/删截图把它抹掉。
4. **取消延迟**：取消请求会设置 event，但要等当前同步大脑 author 调用返回后才在下一检查点生效（本轮约 2 分钟）。产物/链接保护正确；但“取消”不是立即打断 HTTP/Blender 子步骤，应在后续 UX/服务层作为已知边界。本轮未改服务取消架构。
5. **便携清单**：`scripts/portable.py` 原本缺新运行时文件（`tests.py.test_portable` 在 Task 8 全量 Python 首跑时 RED）；补 `backend/whitebox_color.py` 与 3 个新 JS 后 8 tests OK。该修改单独提交为 `14ec7a2`。
6. **fresh-context 双轴 code review 后的修复**（评审发现均以先写失败测试再实现的方式回归；见 `git log` 里 review 修复提交）：
   - **禁词表补全**：`APPEARANCE_FORBIDDEN` 原先漏 `人偶`、`3D 预览` 同义/独立词（只匹配了 `素模人偶`/`未完成…3D`）；现正则含 `人偶`、`3D\s*预览`，只用在下游提示词校验（不影响复核 issues 文本），新增两个拒绝用例。
   - **默认视频输入端点级守卫**：原先只 `includes(colorImageId, videoPromptId)`，用户多接 guide/mid/last/原始参考仍会被自动执行；现检查额外非文本输入与 `video_submode`/`audio_mode`，提交前失败（§5.5）。新增 runner 回归；防止默认链路被手动连线偷偷变成灰模 inpaint 或带额外参考。
   - **交付副本不覆盖旧版本**：`trim_to_delivery` 原先 `os.replace` 会静默覆盖同 key 旧 final；现在目标已存在时只复用并返回已通过探针的现有交付（不重写、mtime/字节/hash 不变），无效/不完整或尺寸不符则拒绝；真正落盘前再查存在性，源覆盖仍禁止。`托管工作手册.md` “合成新文件，不覆盖旧版本” 得到满足；重复 finalize 幂等、崩溃恢复安全。新增 color/API 回归。
   - **复制配方画布不复制运行态**：`duplicateBoard` 原先复制 `recipe`（同 id、active 状态）导致副本永远卡 running；现在配方画布副本去掉 `recipe` 编排状态、给带 id 的板新 uid，节点/连线定义深拷贝保留，原件不动。新增 JS 回归（普通白模节点的媒体引用复制行为保持原测试）。
   - **界面不显示绝对产物路径**：白模端口行 title 去掉 `artifact.path`，仅保留类型/版本（API 的 `path` 为规格 §6.2 明确要求、供 Tela 暂存，必须保留）；旧单测更新为断言 HTML 不含绝对路径。README 旧“任务 JSON 不含绝对路径”承诺与新规格冲突，已在 README 顶部加新节点工作流说明并限定旧 shot 语义（密钥始终不返回）。
   - 评审中未修的非阻断判断项（重复的 review 分支/board 查找、`modelArtifactsReady` 命名、未用 `_options` 参数、阶段字符串多处列举）保留现状并记录为后续整理项，不影响本轮正确性。
   - 时间顺序说明：§2 的默认配方完整真机首跑发生在这次评审修复之前；修复后已重跑全部 Python/JS 单测与定向 Chrome 两套用例，并在重启 CanvasHost 后完成 §5.4 的真实手动视频复跑（默认预设与默认链路未被本次修复改变；新增的是提交前守卫、交付不覆盖、复制态与提示词禁词回归）。

## 9. 明确的未做 / 边界 / 非验收声称

- 没有跑 `npm run test:e2e` 全量旧 E2E；本轮只跑两套新链路 mock Chrome 用例（28+81 assertions）与独立真实 Chrome 真机流程，因此本记录不声称“全量 e2e 绿”。旧 scene 退场类历史失败未拿来替换真机记录。
- 没有做多帧一致化、首尾帧联合约束、高清修复、超分或照片级写实承诺；最终 640×352 仅 6 GB 显存可用档，人物面部仍有磨皮/CG 观感与局部肢体瑕疵（§2.4）。
- 未做多用户/多并发/断网弱网压测；配方按串行执行，本机只有一个 GPU，真实流程没有并行任务。
- guide→视频 inpaint 只真实验证了拖线合法且默认链路不用 guide；没有实际运行这个可选 inpaint（避免拿旧灰模引导路线冒充彩色验收）。手动彩色首帧→图片（first/mid/last 拖线，first 真实运行）已真实跑过；手动彩色首帧→视频也在默认节点上真实另起一次运行并成功（§5.4）。
- **Tela outputs 是临时运行目录**：本轮看到 Tela 自行清理 `outputs/images`、`outputs/videos`（约 16:00:44），因此画布上旧的 Tela 输出路径可能过期；默认配方同会话内按序运行没问题，长期复用/手动复跑需以白模持久目录（`whitebox/exports`、`whitebox/jobs`）或证据副本为准，必要时恢复输入再跑（§5.4 已如实记录）。这属于 Tela 侧行为，不是本仓库新增清理逻辑；未改 Tela。
- `.blend` 真实回流是 modeling-only 的真实 upload + model-jobs 验证（5 产物、无 video、无 final）；没有在本轮重新跑旧 `/jobs/import` 全旧视频流程。
- 未 commit 的运行数据：`whitebox/`、`.superpowers/` 日志、`D:\Tela\Tela\outputs` 均不入库；仅选定截图/探针/摘要/两个 MP4 副本在 `docs/superpowers/verification/assets/2026-12-18-whitebox-node-e2e` 与 `2026-12-18-whitebox-node-*`。未 push。
