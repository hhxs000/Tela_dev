# Round 05 先只检测，给出下一步（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **05 先只检测，给出下一步**。本轮新增：顶栏「环境与模型」入口与独立页面；先只读检测本机与 Tela Studio，分清 **Studio 已连接 / 已安装未启动 / 找不到 / 端口被其他程序占用 / 版本不兼容** 五种状态；展示 Studio 与引擎版本、显卡/显存、内存、驱动、CUDA、FFmpeg、模型目录、磁盘余量；**只突出推荐一条下一步**；技术日志默认折叠；随时「先写剧本」回到原镜。单镜面板新增「生成视频」按钮：第一次点若环境未就绪（或已连接但缺项）也进入同一页，**不启动任何任务、模型或显卡**。本轮只检测：不安装、不下载、不启动/结束任何程序、不改任何系统设置。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\studioEnv.ts`（新） | 共享类型与文案：`StudioEnvState`（`connected / installed-not-running / not-found / port-conflict / incompatible`）、`StudioEnvFacts`（studioVersion / engineVersion / gpu / vramTotalGb / vramFreeGb / ramTotalGb / driver / cuda / cudaOk / ffmpeg / ffmpegOk / modelDir / diskFreeGb / diskPath）、`StudioEnvReport`（state / stateLabel / summary / checkedAt / baseUrl / installDir / version / compatible / ready / supported / facts / nextStep / log / simulated）。`STUDIO_SUPPORTED = '0.5.x'`（按本机 Studio 0.5.0 源码核对的接口版本）；`isCompatibleStudioVersion` 只认 `0.5.x`，其它版本或带后缀一律走诊断；`buildStudioEnvReport` 负责每种状态的中文结论、**唯一一条**推荐下一步（标题/说明/按钮 `重新检测` 或 `先写剧本`）；已连接但缺项时只突出第一个问题（缺引擎/显卡/FFmpeg → 重新检测；仅缺模型目录 → 先写剧本）。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.ts`（新） | 只读探针 `probeStudioEnv`：只允许本机回环地址（`127.0.0.1 / localhost / ::1`，拒绝账号密码与非 http(s)）；只发一次 `GET {baseUrl}/api/status`（默认 8 秒超时）。200 JSON 且含 `version` + `env` + (`config`/`models`) 视为 Studio：读 `version`、`env.doctor.tela_version`、`env.gpus[active]`（name / vram_total_gb / vram_free_gb / driver_version）、`env.ram_total_gb`、`env.doctor.cuda_runtime_version|cuda_driver_version`（12080 → 12.8）、`env.cublas_ok`、`env.ffmpeg_ok|ffmpeg_version`、`config.models_dir`。200 非 JSON / 缺少 Studio 字段 / 非 200 → `port-conflict`（日志写明「没有结束、重启或改动任何进程」）；无响应 → 查找安装目录（配置 `studio.installDir`、环境变量 `STORYDESK_STUDIO_DIR / TELA_STUDIO_DIR / TELA_DIR`、常见目录 `~/Tela`、`~/Tela Studio`、`~/Tela-H3-Studio`、`%LOCALAPPDATA%/Tela Studio`、`%LOCALAPPDATA%/Programs/Tela Studio`、`%LOCALAPPDATA%/Tela`、`%ProgramFiles%/Tela Studio`、`%ProgramFiles%/Tela`；识别标志 `studio/app.py` 或 Studio 版 `app.py`），命中 → `installed-not-running`（可从 `studio_config.json` 读 `models_dir` 只作展示），否则 `not-found`。Studio 未连接时用只读本机探针补事实：`nvidia-smi --query-gpu=...`、`nvidia-smi`（解析 `CUDA Version:`）、`ffmpeg -version`、`os.totalmem`，超时 1.8 秒，失败安静降级；磁盘余量用 `fs.statfsSync` 查模型目录/安装目录所在盘。**绝不**读取 `llm_api_key` 等字段到报告或日志；只启动 `nvidia-smi` / `ffmpeg` 两种只读命令，绝不 kill / taskkill / start / 安装。 |
| `E:\small model\plugins\storydesk\src\server\config.ts` | `Config` 增加 `studio: { baseUrl, installDir, modelDir }`（默认 `http://127.0.0.1:17860`、空目录）；`normalizeConfig` / `applyConfigPatch` 接受并修剪 `studio`，旧配置文件无此块时自动补默认；不影响原 AI 供应商/Key 结构（本轮 UI 还不改它，给 06 复用用户选择的路径和端口）。 |
| `E:\small model\plugins\storydesk\src\server\api.ts` | 新增 RPC `env.probe`：把 `config.studio` 传给 `probeStudioEnv`，返回 `{ report: StudioEnvReport }`。 |
| `E:\small model\plugins\storydesk\src\ui\state\env.ts`（新） | `envReport / envLoading / envError / envReturnView / envFromShotNo` 信号；`openEnvView()` 记住来处视图与镜头号；`closeEnvView()` 回原视图（原选中镜头不丢）；`probeEnv()` 调 `env.probe`；`setMockEnvState(state)` 仅 mock 预览切状态。 |
| `E:\small model\plugins\storydesk\src\ui\views\EnvView.tsx`（新） | 「环境与模型」页：页头（重新检测 / 先写剧本）→ 仅开发预览的「模拟状态」切换（环境齐全 / 已装未启动 / 未安装 / 端口被占用 / 版本不兼容）→ 来自生成请求时的提示行 → 结论卡（色点+状态名+一句话结论+检查时间，重新检测时显示「正在重新检测…」）→ **蓝色「推荐下一步」卡（全页唯一高亮下一步，一个主按钮）** → 「设备与依赖」卡（Studio 版本 / 引擎版本 / 显卡 / 显存 / 内存 / 驱动 / CUDA / FFmpeg / 模型目录 / 磁盘余量，以及 Studio 地址 / 安装目录 / 已核对版本）→ 折叠的「技术日志」`<details>` → 页脚「只做检测：不安装、不下载、不启动或结束任何程序，也不触发生成」。新增 `data-env-*` 测试属性。 |
| `E:\small model\plugins\storydesk\src\ui\chrome\TopBar.tsx` | 顶栏加「环境与模型」按钮（`data-open-env`，带 activity 图标，当前在此页高亮，点击可往返）。 |
| `E:\small model\plugins\storydesk\src\ui\main.tsx` / `state\state.ts` | `ViewId` 加 `'env'`（不加入底部 Dock 的 `VIEWS`，所以 Dock 仍是原来 6 项）；`main` 渲染 `EnvView`（没有工程也能看环境页）；`env` 视图不显示底部 Dock。启动时恢复上次视图只认 `VIEWS`，不会把 `env` 当默认视图。 |
| `E:\small model\plugins\storydesk\src\ui\components\ShotPanel.tsx` | 「首帧」下新增「出片」段：主按钮「生成视频」（`data-shot-generate`）。点击先 `env.probe`：`report.ready !== true` → 打开同一「环境与模型」页并带「来自镜头 1-1 的生成请求：先检查环境；这里不会启动生成。」提示；环境齐全但缺首帧 → toast「环境已就绪；这一镜还没有首帧，请先选择首帧」；环境齐全有首帧 → toast「环境已就绪；真正的出片流程会在后续步骤接入，现在不会启动任务」。全程不发任务、不调模型、不改工程。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` / `lib\transport.ts` | mock 仅预览实现 `env.probe` / `env.setMockState`；五种状态的模拟报告与真实服务端同结构（`simulated:true`）；`?mock=1&env=<state>` 可选初始模拟状态（默认 `connected`）。 |
| `E:\small model\plugins\storydesk\src\ui\styles\env.css`（新） / `build.mjs` | 环境页样式（模拟切换条、结论卡左侧状态色条、推荐下一步高亮卡、两列事实网格、技术日志折叠、`生成视频` 行、760px 以下单列与顶栏按钮文字隐藏）；加入 CSS 合并顺序。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.test.ts`（新） | 12 项单测：URL 规范化与回环限制；已连接读全字段且不泄露 Studio key、只发一次 `GET /api/status`；已连接但缺 FFmpeg → 不 ready 且只推荐修 FFmpeg；200 HTML / 404 JSON → 端口占用且日志无 kill；0.4.9 → 版本不兼容；已装未启动（临时目录 + `studio/app.py` + `studio_config.json` + 假 nvidia-smi/ffmpeg 输出）→ 事实齐全、不引导重装、只启动只读命令；未安装 → 先写剧本；挂起请求超时；非回环地址不发请求；版本范围/文案；配置 studio 默认/修剪/独立 patch；`StoryDeskApp.handle('env.probe')` 真接线。 |
| `E:\small model\plugins\storydesk\dev\e2e-env.mjs`（新） | 17 项浏览器联调（`?mock=1`）：顶栏入口；环境齐全 10 项事实；唯一推荐下一步 + 先写剧本 + 模拟标签；技术日志默认折叠/展开含 URL 无 key；已装未启动不引导重装且按钮无重装；未安装建议先写剧本且按钮无安装；先写剧本回画布；端口异常文案与无停止进程按钮；版本不兼容；选 1-1（有首帧）出提案 → 点生成（未就绪）打开同页并带镜头提示 → 返回后同一镜、同一首帧、同一提案仍在；环境齐全点生成不跳转、不启任务、提案不动；缺首帧提示；420 宽无横向滚动；控制台干净。 |
| `E:\small model\plugins\storydesk\dev\e2e-proposal.mjs` | 新增 1 项（共 24 项）：真 `dist/server.mjs` 上 `env.probe` 返回合法只读报告且不含 `llm_api_key`。 |
| `E:\small model\plugins\storydesk\docs\ROUND-05-ENV.md`（新） | 本记录。 |

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,704,521 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,684,408 字节）
- 浏览器预览（已启动、每次请求读最新 `panel.html`）：
  - 环境齐全：`http://127.0.0.1:17898/?mock=1`（顶栏「环境与模型」）
  - 直接看某状态：`http://127.0.0.1:17898/?mock=1&env=installed-not-running` / `not-found` / `port-conflict` / `incompatible`（也可以在页内「模拟状态」切换）
- 真实服务端 `env.probe` 由 `npm test` + `dev/e2e-proposal.mjs` 验证；真实 ZCode 宿主里的点击未验证（未更新插件）。

## 3. 三步内试法

1. 打开 `http://127.0.0.1:17898/?mock=1`，点顶栏「环境与模型」：默认「环境齐全」——结论 `Studio 已连接`，下面蓝色「推荐下一步」只有一条（环境已就绪，先写剧本或回到这一镜），事实卡列出 Studio v0.5.0、tela 0.5.21、显卡/显存、内存、驱动、CUDA、FFmpeg、模型目录、磁盘余量；「技术日志」是折叠的，点开才看到模拟日志。
2. 在页内「模拟状态」依次点「已装未启动」「未安装」「端口被占用」「版本不兼容」：已装未启动的下一步是「启动 Tela Studio，然后重新检测」，文案写明不需要重新安装；未安装推荐「先写剧本」；端口被占用写明没有改动或结束任何程序；版本不兼容显示检测到的 v0.4.9 与已核对 0.5.x。点「先写剧本」回到画布。
3. 点任一镜头行（如 1-1，已有首帧）→ 右侧面板点「模拟收到提案（预览）」出现提案卡 → 点面板里的「生成视频」：因为环境当前是「已装未启动」，会进入同一个「环境与模型」页，上方带「来自镜头 1-1 的生成请求：先检查环境；这里不会启动生成。」→ 点「先写剧本」回到画布：仍是镜头 1-1，首帧缩略图和提案卡都还在。把模拟状态切回「环境齐全」后再点「生成视频」→ 留在原镜并提示「真正的出片流程会在后续步骤接入，现在不会启动任务」。

## 4. 正常与失败表现

- **正常**：顶栏按钮随时进入/返回；环境页进入时只读检测一次，点「重新检测」再检一次；`env.probe` 返回五状态之一 + 事实 + 唯一推荐下一步 + 日志；已连接且引擎/显卡/FFmpeg/模型目录齐全 → `ready:true`、结论「环境齐全」；已连接但缺项 → 结论列出缺项，只推荐处理第一项；已装未启动 → 明确说「启动 Studio 后重新检测，不需要重新安装」，不出现安装/重装按钮；未安装 → 推荐先写剧本，不出现安装按钮（安装引导留给 06）；端口被占用 → 说明端口有响应但不是 Studio，日志写明没有结束/重启/改动任何进程，没有任何停止/结束进程按钮；版本不兼容 → 显示检测版本与已核对范围 `0.5.x`，不继续使用接口；技术日志默认折叠且不含密钥；「先写剧本」回原视图，原镜头、首帧、提案卡保持不变；点「生成视频」环境未就绪进环境页、环境齐全不跳转也不创建任务/候选、不改 `project.json`。
- **失败/异常**：真实检测只接受回环地址，非回环配置不发请求并写日志；Studio 请求超时（默认 8 秒）按「没有响应」处理，继续查安装目录并给下一步；端口有响应但 200 HTML / 非 200 / 缺少 Studio 字段都判端口占用而不是误认 Studio；`GET /api/status` 里的 `llm_api_key` 等密钥字段不会进入报告/日志（单测断言不含 `sk-` 与 `llm_api_key`）；本机没有 `nvidia-smi` 或 `ffmpeg` 时事实显示「未检测到 / 不可用」并继续；本轮不存在安装、下载、启动、停止、修改设置或触发生成的代码路径。

## 5. 截图与测试结果（本机实跑）

截图（`E:\small model\plugins\storydesk\dev\shots\`，已 gitignore，留在本机）：

- `round-05-env-connected-1600.png`（环境齐全：Studio 已连接 + 唯一推荐下一步 + 10 项事实）
- `round-05-env-installed-not-running-1600.png`（已安装未启动：推荐启动 Studio 后重新检测，不引导重装）
- `round-05-env-not-found-1600.png`（未安装：推荐先写剧本）
- `round-05-env-port-conflict-1600.png`（端口被其他程序占用：不结束进程）
- `round-05-env-incompatible-1600.png`（版本不兼容：v0.4.9 对比已核对 0.5.x）
- `round-05-env-from-generate-1600.png`（从镜头 1-1 点「生成视频」进入同一页，带镜头来源提示）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 151 / 151 通过（新增 `studioEnv.test.ts` 12 项） |
| `npm run build` | 0.1.6 构建成功（`dist/ui/panel.html` 3,704,521 B、`dist/server.mjs` 1,684,408 B） |
| `node dev/e2e-env.mjs`（新增） | 17 / 17 通过（顶栏、五状态、唯一下一步、日志折叠、生成入口、回原镜首帧/提案仍在、420 窄屏、控制台干净） |
| `node dev/e2e-proposal.mjs` | 24 / 24 通过（新增真服务端 `env.probe` 1 项） |
| `node dev/e2e-shots.mjs` | 25 / 25 通过 |
| `node dev/e2e-layout.mjs` | 44 / 44 通过 |
| `node dev/e2e-tidy.mjs` | 16 / 16 通过 |
| `node dev/e2e-web.mjs` | 16 / 16 通过 |
| `node dev/e2e-selection.mjs` | 22 / 22 通过 |
| `node dev/e2e-surface.mjs` | 10 / 10 通过 |
| `node dev/e2e-mock.mjs` | 5 / 5 通过 |
| `node dev/e2e-settings.mjs` | exit 0 |
| `node dev/e2e-behavior.mjs`（配 `node dev/fake-ai.mjs 17896`，跑完已停） | 28 / 28 通过 |

## 6. 未验证项

- **真实 ZCode 宿主**：本机装的插件仍是 round 01 的 0.1.6；本轮没有升版本 / `plugins update` / 重启 ZCode。顶栏「环境与模型」在真实右侧面板/全屏里的观感未点过。
- **真实 Tela Studio 0.5.0 已连接状态**：本机 Studio 没启动（也不允许我启动本地模型/GPU 服务），所以 `connected` 的字段解析是用仿 `/api/status` 结构（按本机 `E:\small model\Tela\studio` 0.5.0 源码字段核对）在单测与 mock 里验证的，没有对着真正运行中的 Studio 请求过；真实本机检测在 `e2e-proposal` 里实测返回 `not-found`（端口未开、默认常见目录无安装）。本机 `E:\small model\Tela` 不在自动搜索的常见位置里，等 06 做连接/安装设置时由用户选路径或写进 `config.json` 的 `studio.installDir`。
- 真实机器的 `nvidia-smi` / `ffmpeg` 输出解析只在单测里用假输出验证过，本机实跑只验证了「找不到命令时安静降级」路径（实际本机有无命令未在报告里断言）。
- 已装未启动的自动发现只查配置/环境变量/常见目录，不做全盘扫描；端口被占用只用本地假服务模拟，未对真实占用 17860 的其它程序试验（也按要求没有去停任何进程）。
- 「关闭再回原镜，首帧和提案还在」在浏览器 mock 里验证；真实服务端的候选/提案跨视图保持由同一状态模型支撑（`e2e-proposal` 验证了提案与切镜/切工程，未单独再跑一次真服务端 + 环境页往返）。

## 7. 单独回退

本轮改动集中在新增的环境页与探针；单独回退：还原 `build.mjs`、`src/server/api.ts`、`src/server/config.ts`、`src/ui/chrome/TopBar.tsx`、`src/ui/components/ShotPanel.tsx`、`src/ui/dev/mock.ts`、`src/ui/lib/transport.ts`、`src/ui/main.tsx`、`src/ui/state/state.ts`，删除新增的 `src/core/studioEnv.ts`、`src/server/studioEnv.ts`、`src/server/studioEnv.test.ts`、`src/ui/state/env.ts`、`src/ui/views/EnvView.tsx`、`src/ui/styles/env.css`、`dev/e2e-env.mjs`、`docs/ROUND-05-ENV.md`，然后 `npm run build`。不影响 round 00–04；`config.json` 里多出的 `studio` 块可留可删（无此块自动用默认值）。

## 8. 下一步

按清单 **06 新机器能装，老机器能接**：连接现有 Studio / 引导安装；优先复用用户选择的路径和端口；新装先预览来源、版本、许可、目标路径、预计空间、依赖、环境变量和下载项，单独确认；支持上游安装包 + 分步指引 + 启动和重新检测；插件托管安装必须隔离目录、事务回退；主程序与模型分开；绝不结束用户自己开的 Studio。等用户试完 05 并确认后再开始。
