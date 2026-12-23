# Round 08 确认变化再下载，断开可恢复（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **08 确认变化再下载，断开可恢复**，参考 `02-技术与设计依据.md` 第 3 节。

在 `07 按创作用途组合模型，先不下载` 的基础上，把「核对 → 确认 → 交给 Studio → 看进度 → 只重试缺项」接通，**真实的模型下载只在用户于确认弹窗点确认后才会发生**（本轮所有自动化验证只用假 Studio / mock，没有点击真实确认；真实界面只做了只读核对）。

- **变化清单分四块**（确认弹窗）：
  1. **写入路径和偏好**：下载源偏好（只有改源才写 `model_download_source`，不改则标「保持不改」）、模型文件写入位置（主目录与类别子目录由 Studio 创建）、附加目录与已装文件（只读复用，不删不覆盖）、剧本工程与 Studio 目录设置（不改 `project.json` / 不改模型目录 / 不安装启动结束任何进程）。
  2. **新增文件**：只列缺失项（名称、`类别/文件名`、大小、共享 ×N 只下一次），对应 `POST /api/download-models` 的 `model_ids`。
  3. **已有复用**：已安装文件（含附加目录），不重新下载；重试时只把缺项列为新增。
  4. **将运行的依赖安装**：CUDA 12 运行库 / FFmpeg·FFprobe（按 Studio `/api/status` 的 `cublas_ok` / `ffmpeg_ok` 标「已就绪 / 将运行 / 下载前检查」）、下载组件（ModelScope / HuggingFace Hub，说明由 Studio 下载前检查、缺失才装到 Studio 自己的环境）。
- **下载源可选**：`auto` / `hf_mirror` / `huggingface` / `modelscope`（与上游 0.5.x `MODEL_DOWNLOAD_SOURCES` 一致）；在弹窗里切换只重新核对清单、不下载不改设置。
- **确认后交给 Studio**：`env.download.start` 要求 `confirm: true` 且 `planId` 与重新核对的结果一致；服务端只把 `{ model_ids: 缺失项, download_source }` POST 给 Studio 的 `/api/download-models`（**不使用** `download-bundle`，它写设置建目录，不用于核对）。成功后在 `<dataDir>/studio-download.json` 持久化任务记录（无密钥），响应返回任务与清单。
- **进度显示**：任务卡显示状态（下载中 / 已完成 / 部分完成 / 未完成）、当前文件与阶段（下载 / 校验）、整体项数进度条（已下好 N/M 项）、已下载量（GB）、耗时、每个文件的状态（等待下载 / 下载中 / 校验中 / 已安装 / 失败 / 已取消 / 任务结束时未开始的标「未完成」）、失败原因；**没有全局停止按钮，也不调用任何取消/清空接口**（`POST /api/task/cancel`、`DELETE /api/queue/*`、`queue/clear` 都不碰），提示要停止请到 Studio 界面操作。
- **离开页面后仍可查看**：
  - 任务记录由服务端持久化；App 启动时与运行中每 1.2 秒轮询 `env.download.status`（完成即停），离开环境页去写剧本不中断。
  - 顶栏在任务进行中 / 未完成时显示下载标记（`模型下载 N/M` / `下载缺 N 项`），点击回到环境页并滚到任务卡；完成后标记消失。
  - 切到剧本页可直接编辑正文（`textarea.block-text`），下载继续进行。
- **断开与恢复**：任务进度来自 Studio `GET /api/task` 的白名单字段（`running / task_type / title / progress_text / elapsed_sec / last_error / download_items`）。若 Studio 暂时连不上，任务保持「下载中」并显示「暂时连不上 Tela Studio」提示，恢复后刷新继续；若 Studio 的任务已经不在运行（中断 / 取消 / 重启 / 被别的任务顶掉），先用 `GET /api/status` 重新扫描目录确认哪些文件已在，再结算为部分完成 / 未完成并写明还缺几项。
- **只重试缺失项**：失败 / 部分完成后，「只重试缺失项」重新走一次核对弹窗（服务端重新探一次 Studio），新增文件只列缺项，已下好的进入「已有复用」；确认后第二次 POST 只带缺失的 `model_ids`。
- **下载结束重新扫描**：任务从「下载中」变为结束时自动调用一次 `env.probe` 重新扫描模型目录；全部装齐后模型方案按钮变成「验证并返回」，点击重新检测并回到来源页（画布或剧本页），不会重复下载。已装齐的方案直接显示「验证并返回」，没有下载入口。
- **阻止态**：空选（不回退 swap 默认包）、空间不足（写明差额）、必需冲突未修复、显卡不受支持、Studio 未设置 `models_dir` 时下载入口禁用并写明原因；`env.download.start` 服务端同样拦截；Studio 正在执行其他任务（`/api/task` running）时拒绝提交（避免上游先写下载源偏好再因忙碌失败）；同一时间只允许一个下载任务（重复确认会得到「已有任务在进行中」，不会重复 POST）；全部已装时 `start` 直接返回 `started:false, allInstalled:true`，不 POST。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\modelDownload.ts`（新） | 共享类型与纯逻辑：下载源 `DOWNLOAD_SOURCES / DOWNLOAD_SOURCE_LABELS / normalizeDownloadSource / isValidDownloadSource`；`parseDownloadRequest` 校验用途/精度/显卡/手选/下载源；`buildDownloadChangeList` 生成四块变化清单（写入路径和偏好、新增文件、已有复用、将运行的依赖安装）、`planId`（稳定哈希，绑定 Studio 地址、模型目录、源、现有源、缺失/复用 id、用途/精度）与阻止原因；任务记录类型 `DownloadPreview / DownloadJob / DownloadJobItem / DownloadJobStatus`、`downloadProgress`、`jobItemStateLabel`、`downloadJobStatusLabel`、`formatElapsedSec`。全部只读计算，不发请求。 |
| `E:\small model\plugins\storydesk\src\server\studioDownload.ts`（新） | `fetchStudioTask`（GET `/api/task`，只取白名单字段）、`startStudioModelDownload`（POST `/api/download-models`，只发 `model_ids` + `download_source`，解析 FastAPI `detail` 错误）、任务持久化 `loadDownloadJob / saveDownloadJob`（`<dataDir>/studio-download.json`，原子写、无密钥）、`reconcileDownloadJob`（运行中跟随任务状态；完成结算 done/partial/failed；任务不在了用 `/api/status` 重扫文件；连不上保留 running 并返回 reachable:false；不取消不重启不结束进程）。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.ts` | 导出 `describeFetchError`；新增 `probeStudioModelSnapshot(baseUrl)`：只 GET `/api/status`，走 `parseModelSnapshot` 白名单，供任务丢失后核对已装文件。 |
| `E:\small model\plugins\storydesk\src\server\api.ts` | `StoryDeskApp` 载入持久化任务；新增 `env.download.preview`（只读，实时探 Studio + `buildModelPlan` + `buildDownloadChangeList`）、`env.download.start`（需要 `confirm:true` + 当前 `planId`；拦截 blocked / allInstalled（不 POST）/ 已有任务 / Studio 忙碌；POST 后建任务并持久化）、`env.download.status`（每次对运行中任务做 reconcile，有变化才落盘）。不新增任何取消/停止 RPC。 |
| `E:\small model\plugins\storydesk\src\ui\state\env.ts` | 下载状态：`downloadSourceChoice`（null=跟随 Studio 当前）、`downloadPreview / Loading / Error`、`downloadConfirmBusy / Error`、`downloadJob`、`downloadStudioReachable / Detail`；`effectiveDownloadSource`、`resetDownloadPreview`、`downloadRequestParams`、`fetchDownloadPreview`、`confirmDownload`（确认成功后设置任务、重置源选择、滚到任务卡）、`refreshDownloadStatus`（运行中→结束自动 `probeEnv` 重扫）、`verifyAndReturn`（重新检测；全装齐则返回来源页）；mock 切换预设后刷新任务状态。 |
| `E:\small model\plugins\storydesk\src\ui\views\DownloadDialog.tsx`（新） | 「确认变化再下载」模态框：首句结论、下载源四选一（切换即重新核对）、四块清单（写入路径和偏好 / 新增文件 / 已有复用 / 将运行的依赖安装）、空间信息、阻止原因、mock 专用「模拟一项中断」开关、固定底栏（返回 / 确认并交给 Studio 下载（N 项 · X GB）；全部已装时变为「关闭并重新检测」）、错误展示；无停止按钮，脚注说明停止去 Studio 界面。 |
| `E:\small model\plugins\storydesk\src\ui\views\DownloadJobCard.tsx`（新） | 任务卡：状态徽章、当前文件与阶段、项数进度条、当前文件 / 整体进度 / 已下载量 / 耗时四格、下载源与模式、Studio 连不上提示、失败原因、逐文件状态列表（来源标记）、刷新进度、只重试缺失项（N 项）按钮、完成后「已重新扫描模型目录」提示；无停止按钮。 |
| `E:\small model\plugins\storydesk\src\ui\views\ModelPlanCard.tsx` | 模型卡底部新增操作区：显示当前下载源提示；有缺项时「核对变化并下载（N 项 · X GB）」（阻止态禁用并写明原因）；全部已装时「验证并返回」；空选/无文件时只说明不下载。页脚文案更新为「点下载会先打开变化核对，确认后才交给 Studio」。 |
| `E:\small model\plugins\storydesk\src\ui\views\EnvView.tsx` | 渲染 `DownloadJobCard`（在模型方案下方）；进入页面同时刷新任务状态；页头/页脚文案更新。 |
| `E:\small model\plugins\storydesk\src\ui\chrome\TopBar.tsx` | 有进行中/未完成的模型下载时显示顶栏标记（`模型下载 N/M` / `下载缺 N 项` / `下载未完成`），点击回到环境页并滚到任务卡；完成（done）后隐藏。 |
| `E:\small model\plugins\storydesk\src\ui\main.tsx` | 启动时拉一次任务状态，运行中每 1.2 秒轮询；离开环境页也持续更新顶栏标记与完成后的重扫。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mockModels.ts` | `createMockModelSnapshot` 支持 `downloadedIds`（模拟下载完成后的已装文件）与 `downloadSource`；附加目录已装计数同步。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` | mock 下载状态与 RPC：`env.download.preview / start / status`；逐文件 pending→downloading→verifying→installed 定时推进（每个文件约 0.66 秒）；支持 `simulateFailure`（第 2 项失败、其余标未完成）与只重试缺项（按当前已装重新算 planId）；确认时才 `downloadCalls++`、源变化才 `settingsWrites++`；镜像 `__storydeskMockModels` 增加 `previewCalls / cancelCalls(恒 0) / lastDownloadRequest / jobStatus / downloadSource`；切换环境状态/已装预设复位下载状态。 |
| `E:\small model\plugins\storydesk\src\ui\styles\env.css` | 下载操作区、确认弹窗（写入/新增/复用/依赖列表、文件行、徽章不拉伸）、任务卡（进度、统计、逐文件列表、状态色）、窄屏换行与按钮/选项自动换行、顶栏下载标记样式。 |
| `E:\small model\plugins\storydesk\src\core\modelDownload.test.ts`（新） | 8 项单测：源标准化与请求校验；全新视频清单（6 项 32.48 GB、四块写入/依赖、未改源不写、共享只下一次、`planId`）；改源写偏好并改变 `planId`；部分已装只送缺项；全部已装；阻止态（空选/空间差额 27.5 GB/缺 models_dir/旧卡）；依赖行随 `cudaOk/ffmpegOk` 与下载源变化；进度与文件状态文案。 |
| `E:\small model\plugins\storydesk\src\server\studioDownload.test.ts`（新） | 8 项假 Studio 集成测试：预览只读且四块清单正确、响应/任务文件不含密钥（`sk-secret`/`lan-secret`/`llm_api_key`/`mcp_lan_token`/`hf_path`/`abs_path`）；依赖行与复用；确认/`planId`/空选/Studio 忙碌不 POST/全部已装不 POST；确认后只 POST 缺项与源、持久化、重复运行被拒、不触碰任何 cancel/queue/stop 接口；运行→完成状态跟随且完成后不再请求 Studio；一项中断后的失败原因与只重试缺项（第二次只送 5 项）；服务端重启后从磁盘恢复、Studio 任务丢失后按 `/api/status` 重扫结算、Studio 断开时任务保留；非回环地址拒绝。 |
| `E:\small model\plugins\storydesk\dev\e2e-download.mjs`（新） | 21 项浏览器联调（`?mock=1`）：未确认前只有入口无调用；确认弹窗四块清单/四源/依赖/无停止按钮且只读；改源只刷新清单；返回与 Esc 无副作用；模拟一项中断后任务卡显示当前文件/整体/已下载量/失败原因/只重试 5 项；顶栏未完成标记与离开再回看；只重试缺项清单（5 新增 + 1 复用）与第二次只送 5 项；下载中切到剧本页改字；结束自动重扫→「验证并返回」→ 不重复下载返回原处；已装预设直接「验证并返回」；空间不够禁用入口并写明差 6.1 GB；暗色、420 窄屏无横向溢出；全页无停止按钮、mock `cancelCalls=0`；控制台干净。 |
| `E:\small model\plugins\storydesk\dev\e2e-model.mjs` | 只读断言更新：允许「核对变化并下载」入口，仍禁止安装/启动/停止按钮；未确认前 `previewCalls/downloadCalls/settingsWrites/installCalls` 全为 0。 |
| `E:\small model\plugins\storydesk\docs\ROUND-08-DOWNLOAD.md`（新） | 本记录。 |

### 上游依据（本机 `E:\small model\Tela\studio` 0.5.0 只读核对）

- `routes/system_ops_routes.py`：`POST /api/download-models`（`DownloadReq { model_ids, download_source }`）、`POST /api/download-bundle`（会 `set_persistent_env_models`、写 `models_dir` / `onboarding_done` / `model_download_source`、建目录——**未使用**）、`POST /api/task/cancel`（全局取消——**未使用**）。
- `services/model_env_ops.py`：`start_download_models_service` 在传入不同 `download_source` 时先写 `model_download_source` 再启动 `download` 任务（所以本插件先查 `/api/task` 是否忙碌再提交，且在清单里把源偏好写入单独列出）；`_worker_download_models` 写 `download_items`（`id/name/state/source/models_dir`，state = `pending/downloading/verifying/installed/failed/cancelled`），下载前自检 CUDA 12 运行库与 FFmpeg（缺失自动补齐）、按源检查并安装 `modelscope` / `huggingface_hub` 下载组件；文件落盘到 `models_dir/<category>/<filename>`，临时目录 `models_dir/_studio_dl_tmp`。
- `routes/workspace_routes.py` `GET /api/task`：`running/task_type/title/progress_text/elapsed_sec/elapsed_text/last_error/last_result/download_items/queue`（只取白名单字段）；`services/media_gallery.py` `GET /api/status` 每次重新扫描 `models.catalog` 并返回 `task`、`env.cublas_ok/ffmpeg_ok` 等；`runtime.py` `TaskManager` 单任务串行，`start_task` 忙碌返回 409，任务结束把未完成的 downloading/verifying 标 failed/cancelled。
- 下载源标签：`core/config_store.py` `MODEL_DOWNLOAD_SOURCES = (auto, hf_mirror, huggingface, modelscope)` 与 `MODEL_DOWNLOAD_SOURCE_LABELS`。

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,824,986 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,774,320 字节）
- 浏览器预览（17898 仍在运行、每次请求读最新 `panel.html`）：
  - mock：`http://127.0.0.1:17898/?mock=1&env=connected` → 顶栏「环境与模型」→ 模型方案底部「核对变化并下载（6 项 · 32.5 GB）」。
  - 真实本地连接：`dev/shots/real-data` 数据目录 + `dist/server.mjs --web=17900`（已保存 `studio.baseUrl=http://127.0.0.1:17860`、`studio.installDir=E:\small model\Tela`，日志 `dev/shots/real-server-err.log` 里给出带 `#k=` 的地址，每次重启会变）；真实界面只做只读核对，未点确认。
- 本轮真实验证结果（2026-12-21 晚，真实 Studio v0.5.0 + 真实目录 40 项 / 16 项已装）：模型方案底部显示「核对变化并下载（1 项 · 14.7 GB）」；确认弹窗显示「将新增 1 个文件（14.7 GB），复用 5 个已安装文件」，新增 `qwen3vl_int4`（14.73 GB），复用 5 个已装，写入项为「下载源 保持不改 / 模型文件写入位置 将写入 `E:\small model\Tela\models` / 附加目录 只读 / 工程与目录设置 不改动」，依赖为 CUDA 已就绪、FFmpeg 已就绪、下载组件下载前检查，目标盘 149.3 GB 够用（装完余约 134.6 GB）；取消后 Studio 保持空闲、无任务文件、无设置改动。截图 `dev/shots/round-08-real-confirm-1600.png`。

## 3. 试法（浏览器预览 ?mock=1）

1. 打开 `http://127.0.0.1:17898/?mock=1&env=connected`，顶栏「环境与模型」→ 滚到模型方案底部，看到下载源提示和按钮「核对变化并下载（6 项 · 32.5 GB）」。点开确认弹窗：核对四块清单，切换下载源看第一项变成「将写入」；点「返回」或按 Esc，什么都不变。
2. 再点开确认弹窗，勾选「模拟一项下载中断」，点「确认并交给 Studio 下载（6 项 · 32.5 GB）」。等约 1–2 秒：任务卡出现「模拟一项中断…（还缺 5 项）」，显示已下好 1/6 项、14.7/32.5 GB，顶栏出现「下载缺 5 项」。点「先写剧本」回画布（顶栏标记还在），或切到剧本页改字；点顶栏「下载缺 5 项」回来，失败原因和「只重试缺失项（5 项）」还在。
3. 点「只重试缺失项（5 项）」：新清单只列 5 个新增文件，已下好的 `qwen3vl_int4` 在「已有复用」里；再确认，下载进行中可切去剧本页继续写，完成后自动重扫，模型方案变成「验证并返回」，点它回到原处，没有重复下载。切预设「已有首帧视频全套」可直接看到「验证并返回」。切到「全新空目录」+「INT8」可看空间不够时下载入口禁用并写明差额。

## 4. 实测结果

- `npm run check`：0 错误。
- `npm test`：**189/189** 通过（原有 173 + 本轮 core 8 + server 8）。
- 新 `dev/e2e-download.mjs`：**21/21** 通过；截图 `dev/shots/round-08-download-confirm-1600.png`、`round-08-download-failed-1600.png`、`round-08-download-failed-card-1600.png`、`round-08-download-done-1600.png`、`round-08-download-confirm-dark-1600.png`、`round-08-download-420.png`、`round-08-real-confirm-1600.png`。
- 回归（全部通过）：`e2e-model` 31/31（更新入口断言）、`e2e-env` 17/17、`e2e-install` 19/19、`e2e-proposal` 24/24、`e2e-shots` 25/25、`e2e-layout` 44/44、`e2e-tidy` 16/16、`e2e-web` 16/16、`e2e-selection` 22/22、`e2e-surface` 10/10、`e2e-mock` 5/5、`e2e-settings` exit 0、`e2e-behavior` 28/28（fake-ai 17896 临时启动后停止）。
- 真实连接只读验证：`env.download.preview` 对真实 Studio 返回 1 新增 / 5 复用 / 32.5→14.7 GB 一致；未点击确认，Studio `/api/task` 保持空闲、无 `_studio_dl_tmp`、`real-data` 无 `studio-download.json`、模型目录没有新文件。

## 5. 未验证 / 留给后续

- **真实权重下载**：按约定由用户在界面点确认触发；本轮没有在真实 Studio 完成一次真实下载（真实下载的断点/网络中断表现、真实 `download_items` 进度更新、重新扫描 `qwen3vl_int4` 到 16 项后的变化留待用户试）。逻辑用假 Studio 单测覆盖了提交、进度、失败、重试、重启、断开。
- 真实 Studio 下载过程中关闭/重启 StoryDesk 服务端后的恢复（单测用新 app 实例模拟）；真实 ZCode 宿主面板（装的仍是 round 01 的 0.1.6 构建，未装/未重启）；真实系统代理/镜像源差异。
- **事故记录与测试防呆**：本轮调试 `studioDownload.test.ts` 时，`makeApp` 最初没有把临时配置的 `baseUrl` 写入配置，测试误连本机真实 Studio（17860），其中一次 `env.download.start` 调用真正触发了 `qwen3vl_int4` 的 ModelScope/HF-Mirror 下载（21:18 启动，21:31 发现时 21%、14.7 GB 临时文件在 `E:\small model\Tela\models\_studio_dl_tmp`）。已立即通过 Studio 自己的停止接口（`POST /api/task/cancel`，等同在 Studio 界面点停止）取消、删除 `_studio_dl_tmp` 临时文件、重启了本机 Studio 回到干净空闲状态；`studio_config.json` 的下载源/模型目录未改（传入源与现有一致，上游不写配置），最终模型文件未落盘（目录仍 16 项已装）。修复：测试 `makeApp` 一律先 `env.studio.save` 把假 Studio 回环地址写入临时配置，且每个断言都对照假 Studio 的请求记录；以后任何会发 POST 的测试都必须确认地址是随机临时端口，绝不指向 17860。
- 下游 `09 把“模型齐了”和“这镜能跑”分开` 留待下一步。

## 6. 下一步

- 等用户在两处试完确认：mock 预览 `http://127.0.0.1:17898/?mock=1&env=connected`（勾「模拟一项下载中断」走一遍失败→只重试缺项）与真实预览（只读核对变化清单；若要真实下载，先核对 14.7 GB 体积再点确认）。
- 用户确认后再做 **09 把“模型齐了”和“这镜能跑”分开**。
