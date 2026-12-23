# Round 07 按创作用途组合模型，先不下载（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **07 按创作用途组合模型，先不下载**，参考 `02-技术与设计依据.md` 第 3 节。在「环境与模型」页新增「模型方案（先核对，不下载）」卡片：

- 默认只选「按首帧生成视频」；可多选生图、单图/多参考、超分放大（RelayVSR ×2/×4、SeedVR2 3B/7B）、潜空间二采、结构控制；每个用途标注「插件内首版」或「暂未接入插件」。
- 推荐精度给依据（50 系推荐 NVFP4、30/40 系推荐 INT4 等），允许切换兼容精度；不兼容精度按钮禁用并写明原因；可切换估算显卡；可展开到具体模型文件。
- 列出已安装复用、缺少、共享依赖（只算一次）、冲突、不兼容原因、净新增体积、目标盘余量与差额；支持主目录 + 附加目录（附加目录只读复用，里面的文件算已安装）。
- 高级选择可手动勾选兼容组合；去掉必需项、混选同用途互斥精度或手选精度不一致时给出中文提示和「修复」按钮（补回必需项 / 移除多余项 / 移除冲突项 / 改用推荐精度）；可一键「恢复推荐组合」。
- 空选保持为空，**不会回落到上游默认的 swap 包**；空间不够时明确指出差额（如「空间不够：还差 6.1 GB（需要 54.1 GB，目标盘 D:\Tela\models 可用 48 GB）」）。

**这一步只估算与核对**：不下载任何文件、不写 Studio 配置或系统环境变量、不调用 `download-bundle` / `download-models` / `settings`、不启动或结束任何进程、不占用显卡。真正的「确认变化并下载」留到第 08 步。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\modelPlan.ts`（新） | 共享类型与纯计算：`ModelPurposeId`（9 个用途，`MODEL_PURPOSES` 含标题/说明/插件接入标注）、`ModelPrecision`（`nvfp4 / int4 / int8`）、`ModelCatalogItem / ModelIncompatibleItem / ModelExtraDir / ModelGpuDevice / StudioModelSnapshot / ModelOverrides / ModelConflict / ModelPlan`、`resolvePurposeIds`（对齐上游 0.5.x `build_bundle_model_ids`，但空选不回退 swap）、`precisionOptionsForGpu` / `recommendedPrecisionForGpu`、`purposeSubtitle`、`formatGb1/2`、`applyModelFixToOverrides`、`buildModelPlan`：按用途 + 精度 + 估算显卡生成必需文件，合并手选 include/exclude，去重后计算净新增（共享文件只算一次）、已装复用、共享依赖、空间差额、冲突与修复动作、首句结论。INT8 模式下生图仍映射 INT4 并在明细注明；50 系才开放 NVFP4；不支持的旧卡提示不在官方范围。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.ts` | 新增 `parseModelSnapshot`：从已连接的 `/api/status` 只挑白名单字段（`models.catalog` 的 id/name/category/filename/size_gb/group/precision/role/installed/has_download_cache/from_fallback、`models.incompatible_dit` 的 filename/size_gb/role/precision/reason、`models.extra_roots_summary` 摘要、`env.gpus` 与 `doctor` 的显卡/CC 字段、`config.models_dir` / `extra_models_dirs` / `model_download_source`），不复制 `llm_api_key` / `mcp_lan_token` / 原始配置 / 文件绝对路径；没有 `models.catalog` 时返回 `catalogAvailable:false` 并说明，不猜下载量。`probeStudioEnv` 在 connected 时附带 `models` 快照并把目录项数/不兼容数写进安全日志；磁盘余量仍由只读 `statfs` 得出。只发一次 `GET /api/status`，不新增任何写请求。 |
| `E:\small model\plugins\storydesk\src\core\studioEnv.ts` | `StudioEnvReport` 增加 `models: StudioModelSnapshot \| null`；`StudioEnvNextStep.action` 增加 `model-plan`；连接且环境齐全时的唯一推荐下一步改为「查看模型方案：按用途核对还缺哪些文件（先不下载）」；缺少模型目录时也指向页面下方「模型方案」；其他状态文案不变。 |
| `E:\small model\plugins\storydesk\src\ui\state\env.ts` | 模型方案本地状态：`modelPurposes`（默认 `['video']`）、`modelPrecision`（默认 `auto` 跟随推荐）、`modelGpuIndex`（估算显卡）、`modelOverrides`（手选 include/exclude）、`modelPlan` computed（随快照与选择立即重算）；`toggleModelPurpose / setModelPrecision / setModelGpuIndex / toggleModelCatalogItem / applyModelConflictFix / resetModelOverrides / resetModelPlanSelection`；mock 专用 `modelMockPreset` 与 `setMockModelPreset`（仅 `?mock=1` 生效）。全部为面板内存状态，不写工程也不写配置。 |
| `E:\small model\plugins\storydesk\src\ui\views\ModelPlanCard.tsx`（新） | 模型方案卡片：首句结论、仅预览的已装预设切换、用途多选（标「插件内首版 / 暂未接入插件」）、估算显卡芯片与精度分段（禁用精度写明原因、推荐依据、手选后可「跟随推荐」）、已安装/缺少/共享依赖/净新增四格、空间够用或指出差额、共享依赖说明、冲突提示 + 修复按钮、可展开文件明细（缺少/已安装/来自附加目录/共享 ×N · 只计一次/必需/手选/INT8 生图映射说明）、不兼容文件与原因、主目录 + 附加目录（只读说明）、可展开高级选择（按类别勾选全部目录文件 + 恢复推荐组合）。文件明细/不兼容/高级选择的展开状态由组件状态控制，勾选必需项或修复冲突时不会被重排关掉。 |
| `E:\small model\plugins\storydesk\src\ui\views\EnvView.tsx` | 在「设备与依赖」下方渲染 `ModelPlanCard`；推荐下一步支持 `model-plan`（滚动到模型方案并避开悬浮顶栏）；页头/页脚说明更新为「模型方案只估算，不下载、不改 Studio 设置」。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mockModels.ts`（新） | 预览用目录与硬件快照：40 个模型条目（id/名称/大小/类别/精度/角色与 Tela Studio 0.5.0 `catalog/definitions.py` 一致，只用于预览，真实服务端读 Studio 自己的 status）；3 个模拟显卡（RTX 4070 SUPER sm_89 / RTX 5090 sm_120 / GTX 1660 旧卡 sm_75）；2 个不兼容文件示例；已装预设 `fresh` / `core-vaes`（3 个 VAE，其中音频 VAE 在附加目录 `E:\Tela\models-extra`）/ `video`（首帧视频全套）。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` | connected 模拟报告附带同结构 `models` 快照；新增 mock RPC `env.setMockModelPreset`；镜像 `globalThis.__storydeskMockModels`（`installedPreset / presetCalls / downloadCalls / settingsWrites`，后两项恒为 0 供只读断言）；切换模拟环境状态时复位模型方案选择。 |
| `E:\small model\plugins\storydesk\src\ui\styles\env.css` | 模型方案卡片全部样式（用途网格、显卡芯片、精度分段、四格统计、空间/冲突、折叠明细、文件行与徽章、目录、高级选择列表、760px 以下单列/两列与换行）。 |
| `E:\small model\plugins\storydesk\src\core\modelPlan.test.ts`（新） | 12 项单测：默认首帧视频 6 个文件 32.48 GB；加生图 44.27 GB（4 个核心共享只算一次）再取消回到 32.48；已有 3 个 VAE（含附加目录）缺 3 个 28.47 GB、加生图 40.26 GB、取消回 28.47；全部已装显示已就绪；INT8 文件切换 + 差额 6.07 GB + 生图映射 INT4；5090 推荐 NVFP4 / 手选 NVFP4 切到 4070 提示 + 修复 / 旧卡不支持；空选不回退 swap 默认包；磁盘未知/不足差额；高级选择缺必需项 + 修复；互斥重复（文本编码器/FL2VA）与精度不一致提示 + 修复；兼容手选（Remake INT4）允许、未知 id 不猜；超分独立小包与 SeedVR2 共享 VAE 只算一次；快照不可用时不猜。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.test.ts` | 连接齐全断言更新为 `model-plan / 查看模型方案` 并检查 `models` 快照存在；新增快照白名单单测（目录/不兼容/附加目录/双显卡/下载源/磁盘，断言报告全文不含 `sk-secret`、`lan-secret`、`llm_api_key`、`mcp_lan_token`、`abs_path`、`hf_path`）；新增缺少 `models.catalog` 时 `catalogAvailable:false` 不猜。 |
| `E:\small model\plugins\storydesk\dev\e2e-model.mjs`（新） | 31 项浏览器联调（`?mock=1&env=connected`）：推荐下一步滚动到卡片且不被顶栏遮挡；默认只选首帧视频 32.5 GB 与插件接入标注；推荐精度依据与禁用原因；加生图 44.3 GB / 共享 4 项只算一次 / 文件明细各出现一次；取消生图回到 32.48 与共享 0；INT8 立即更新 54.1 GB 并指出还差 6.1 GB；RTX 5090 自动改推荐 NVFP4 34.5 GB；手选 NVFP4 后换回 4070 提示并修复；旧卡 GTX 1660 明确不支持；空选 0 文件不下载默认包；已有 3 个 VAE（含附加目录）28.5 GB / 加生图 40.3 GB / 取消回 28.5 GB；全套已装就绪；高级选择缺必需项修复、互斥重复修复、精度不一致修复、兼容手选允许、恢复推荐组合；不兼容原因与主/附加目录；模型卡无下载/安装/启动/停止按钮且 mock 无下载/改设置调用；键盘 Space 切换用途与复选项；1600 亮色/暗色/420 窄屏截图且无横向滚动；控制台干净。 |
| `E:\small model\plugins\storydesk\dev\e2e-env.mjs` / `dev\e2e-install.mjs` | 连接且齐全的下一步断言更新为「查看模型方案」；其余不变。 |
| `E:\small model\plugins\storydesk\docs\ROUND-07-MODELS.md`（新） | 本记录。 |

### 上游依据与可核对算例

- 目录、用途与精度映射按本机 `E:\small model\Tela\studio`（0.5.0）源码只读核对：`catalog/definitions.py` 的 `MODEL_CATALOG` 与 `build_bundle_model_ids(precision, playstyles, gpu_cc)`、`catalog/scanner.py` 的 `installed/from_fallback` 字段、`services/media_gallery.py` 的 `/api/status` 结构、`services/model_env_ops.py` 的 `start_download_bundle_service`（下载会写配置/建目录，所以**没有**拿来估算）与 `static/js/modals/system-modals.js` 的 `renderModelManager`。
- 文件大小直接来自目录条目，不写成产品常量；以下是按 0.5.0 目录条目可手工复核的算例（也是 mock 预设与单测的期望值）：
  - INT4 首帧视频：文本编码器 14.73 + 视频 VAE 2.4 + 音频 VAE 0.5 + 生图 VAE 1.11 + FL2VA 11.78 + 加速 LoRA 1.96 = **32.48 GB**（6 个文件）。
  - 已有三个 VAE（2.4 + 0.5 + 1.11）时只缺 3 个：14.73 + 11.78 + 1.96 = **28.47 GB**；再选生图 +11.79 = **40.26 GB**；取消生图回到 **28.47 GB**。
  - INT8 首帧视频：27.1 + 2.4 + 0.5 + 1.11 + 21.0 + 1.96 = **54.07 GB**；目标盘 48 GB → 还差 **6.07 GB**。
  - RTX 5090 NVFP4 首帧视频：15.69 + 2.4 + 0.5 + 1.11 + 12.83 + 1.96 = **34.49 GB**。
- 空选拦截：上游 `build_bundle_model_ids` 在未给任何用途时会回落到 `swap`；本插件 `buildModelPlan` 在用途为空时直接返回空方案，前端与服务端（后续下载轮次）都按空方案处理。
- 不兼容原因来自 Studio 扫描结果的 `models.incompatible_dit`（只取文件名、大小、角色/精度与原因文本），不展示文件绝对路径。

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,785,457 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,727,584 字节，含真实接入后的小修：连接后安装目录取 Studio `env.root_dir`、FFmpeg 版本只保留版本号）
- 浏览器预览（17898 仍在运行、每次请求读最新 `panel.html`）：
  - 环境齐全 + 模型方案：`http://127.0.0.1:17898/?mock=1&env=connected` → 顶栏「环境与模型」→ 点唯一推荐下一步「查看模型方案」（或向下滚到「模型方案」卡片）。
  - 其他模拟状态（`env=installed-not-running` / `not-found` / `port-conflict` / `incompatible`）的模型卡只说明「连接 Studio 后才能读取模型目录」，不猜测。
- 真实服务端：`env.probe` 现在会附带白名单 `models` 快照（`npm test` 用本地假 Studio 状态验证，`dev/e2e-proposal.mjs` 继续验证真实 `dist/server.mjs` 的 `env.probe` 不泄露密钥）。
- **真实本地接入（2026-12-21 晚补充）**：已在本机启动本地 Tela Studio v0.5.0（`E:\small model\Tela`，不加载模型、不占显卡）并用真实 `dist/server.mjs --web=17900`（独立预览数据目录 `dev/shots/real-data`，已保存 `studio.baseUrl=http://127.0.0.1:17860`、`studio.installDir=E:\small model\Tela`）接上真实 `/api/status` 与模型目录 `E:\small model\Tela\models`：
  - 真实环境：Studio v0.5.0 / tela 0.5.21 / RTX 4060 Laptop GPU 8 GB（sm_89）/ 驱动 591.74 / CUDA 12.8 / FFmpeg v9.0.2-full_build-www.gyan.dev / 模型目录 `E:\small model\Tela\models` / 磁盘可用 149.3 GB / 安装目录 `E:\small model\Tela`。
  - 真实目录：40 项、已安装 16 项、不兼容 0 项；默认「首帧视频」推荐 INT4 → 已安装复用 5 项、缺 1 项（`qwen3vl_int4`，14.73 GB，本地装的是 INT8 文本编码器）；切 INT8 → 缺 `dit_fl2va_int8`（21 GB，文本编码器 `qwen3vl_int8` 复用）；加「单图参考/多参考」→ 7 个文件里 6 已装，仅缺 `qwen3vl_int4`，共享 4 项；生图 `dit_image_int4` 本地已装。与 Studio 目录清单逐项一致。

## 3. 三步内试法（浏览器预览）

1. 打开 `http://127.0.0.1:17898/?mock=1&env=connected`，点顶栏「环境与模型」，点「查看模型方案」。卡片首句显示「按首帧生成视频还缺 6 个文件，净新增 32.5 GB」。看用途卡片：默认只勾「按首帧生成视频」，标「插件内首版」；其他用途标「暂未接入插件」。看显卡与精度：推荐 INT4 并写了依据，NVFP4 灰掉并注明需要 RTX 50 系。
2. 再点「生成首帧 / 生图」：结论变 44.3 GB（缺 7 个），「共享依赖」变 4 项，共享说明列出 4 个核心文件；展开「文件明细」可见这 4 个文件各只出现一次并标「共享 ×2 · 只计一次」。再点一次「生成首帧 / 生图」取消：结论回到 32.5 GB，共享回到 0，明细没有生图文件。点「INT8」：结论变 54.1 GB，下面红字「空间不够：还差 6.1 GB（需要 54.1 GB，目标盘 D:\Tela\models 可用 48 GB）」；点回「INT4」恢复够用。
3. 在模拟显卡里点「RTX 5090」：立即改用推荐 NVFP4、文件与依据一起更新（34.5 GB）；再点「NVFP4」后再切回「RTX 4070 SUPER」：出现「NVFP4 在当前显卡不可用，已按推荐的 INT4 估算」和「改用推荐精度」，点它恢复。点「GTX 1660（旧卡）」：提示不在支持范围，所有精度禁用。取消勾选「按首帧生成视频」到空选：提示「还没有选择用途：不会自动下载默认包」，0 文件 0 GB。在「模拟状态」切「已有 3 个 VAE」：3 项已装（音频 VAE 标「附加目录」），首帧视频缺 3 个 / 28.5 GB；再加生图变 40.3 GB，取消回 28.5 GB；「模型目录」里能看到主目录 `D:\Tela\models` 与附加目录 `E:\Tela\models-extra`。展开「高级选择」：去掉一个必需项会出现「缺少必需项」+「补回必需项」；勾一个 INT8 的互斥主模型会出现重复提示 +「移除多余项」；勾一个 INT8 模型会出现精度不一致提示 +「移除冲突项」；勾同精度 Remake 模型不报错（净新增增加 11.78 GB）；「恢复推荐组合」一键清空手选。

## 4. 正常与失败表现

- **正常**：只连接 Studio 且版本在 0.5.x 时显示模型方案；首屏结论先说明缺几个文件/净新增多少（或已就绪/空选/需先修复）；用途多选按需组合，核心文件（文本编码器 + 3 个 VAE）由基础用途共享并只计一次；换精度或估算显卡立即重算推荐、文件与体积；已安装文件（含附加目录里的）算复用，不计入净新增；主目录与附加目录只读展示，不在此页修改；不兼容文件单列原因；全程没有任何下载、安装、启动、停止或生成按钮。
- **异常/边界**：空选 → 不下载默认包（不出现任何 swap 模型文件，净新增 0）；磁盘不够 → 红色提示写明需要、可用与差额；显卡不支持（如 sm_75 旧卡）→ 明确说明支持范围、所有精度禁用、不给可用组合；手选缺少必需项 / 同用途互斥版本 / 精度不一致 → 中文冲突提示 + 对应修复按钮，修复后冲突消失且体积恢复；手选不同精度但无角色冲突的额外模型 → 精度冲突提示 +「移除冲突项」；目录清单里找不到的手选 id → 「先不估算」而不是猜大小；Studio 未连接/版本不兼容/没有返回模型目录清单 → 只说明原因，不给数字；模型方案不修改 Studio 设置、不调用下载接口、不启动进程（`__storydeskMockModels.downloadCalls/settingsWrites` 恒为 0，源码中无下载/安装/进程调用）。

## 5. 截图与测试结果（本机实跑）

截图（`E:\small model\plugins\storydesk\dev\shots\`，已 gitignore，留在本机）：

- `round-07-model-default-1600.png`（默认：只选首帧视频，INT4 推荐与依据，32.5 GB）
- `round-07-model-shared-1600.png`（加生图：44.3 GB，共享 4 项只算一次，文件明细展开）
- `round-07-model-int8-short-1600.png`（INT8：54.1 GB，空间不够还差 6.1 GB）
- `round-07-model-nvfp4-1600.png`（RTX 5090：推荐 NVFP4，34.5 GB）
- `round-07-model-conflict-1600.png`（手选冲突：互斥 FL2VA INT4/INT8 提示 + 移除多余项 + 高级选择）
- `round-07-model-core-vaes-1600.png`（已有 3 个 VAE：缺 3 个 / 28.5 GB，音频 VAE 来自附加目录）
- `round-07-model-empty-1600.png`（空选：不会自动下载默认包）
- `round-07-model-dark-1600.png`（暗色）
- `round-07-model-420.png`（420 窄屏，单列无横向滚动）
- 真实本地 Studio 接入截图：
  - `round-07-real-default-1600.png`（真实环境页：Studio 已连接、RTX 4060、安装目录与模型目录）
  - `round-07-real-plan-default-1600.png`（真实默认：首帧视频缺 1 个 / 净新增 14.7 GB）
  - `round-07-real-plan-image-1600.png`（真实加生图：共享 4 项，生图主模型已装）
  - `round-07-real-plan-int8-1600.png`（真实切 INT8：缺 `dit_fl2va_int8` / 21 GB）
  - `round-07-real-plan-swap-1600.png`（真实加多参考：7 个文件 6 已装）
  - `round-07-real-image-1600.png` / `round-07-real-int8-1600.png` / `round-07-real-swap-1600.png`（整页版）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 173 / 173 通过（新增 `modelPlan.test.ts` 12 项；`studioEnv.test.ts` 新增快照白名单/缺清单/FFmpeg 版本行 3 项并更新连接下一步与安装目录断言） |
| `npm run build` | 0.1.6 构建成功（`dist/ui/panel.html` 3,785,457 B、`dist/server.mjs` 1,727,584 B） |
| `node dev/e2e-model.mjs`（新增） | 31 / 31 通过（默认/加生图/取消生图、共享只算一次、INT8 差额、换显卡、手选冲突修复、旧卡不支持、空选、3-VAE 预设与附加目录、已装齐、高级选择、不兼容与目录、只读无下载按钮、键盘、暗色、420、控制台干净） |
| `node dev/e2e-env.mjs` | 17 / 17 通过（连接齐全下一步更新为查看模型方案） |
| `node dev/e2e-install.mjs` | 19 / 19 通过（运行中下一步更新为查看模型方案，仍无安装/结束按钮） |
| `node dev/e2e-proposal.mjs` | 24 / 24 通过 |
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

- **真实 ZCode 宿主**：插件仍是 round 01 的 0.1.6；未升版本 / `plugins update` / 重启 ZCode，右侧面板里的真实观感未点过。
- **真实连接的 Studio 页面**：已在本机真实 Studio 0.5.0 上点过（见上面真实本地接入一节与 `round-07-real-*.png`）；密钥不泄露由单测与实测报告扫描覆盖。真实 Studio 版本若不在 0.5.x 或 `/api/status` 缺 `models.catalog`，页面会显示不兼容/「没有读到模型目录清单」而不猜。
- **真实模型目录与真实文件大小**：净新增体积来自 Studio 目录清单的 `size_gb`；真实 Studio 已返回 40 项 / 16 项已安装并与本机 `E:\small model\Tela\models` 文件对应；未逐个用磁盘字节数复核 `size_gb`；附加目录计数取 Studio 的 `extra_roots_summary`，真实多目录切换未点过（本机附加目录为空）。
- **换显卡**：真实模式下的「估算显卡」只改本页估算，不会调用 `POST /api/settings` 去切换 Studio 的运行显卡（写操作与各自确认留到后续/由用户在 Studio 里完成）；真实多显卡机器上的切换只按快照里的 `env.gpus` 计算。
- **下载**：本轮按任务要求不下载、不写 Studio 配置、不改主目录/附加目录；这些写入与下载进度在第 08 步接入并单独确认。
- **mock 与真实 GPU 对应**：RTX 5090 / GTX 1660 是预览里的模拟显卡档位，不代表本机实际硬件。

## 7. 单独回退

- 只撤本轮：`git revert <本轮提交>`（或 `git checkout 8731a01 -- .` 后重新 `npm run build`）。
- 本轮没有数据迁移、没有改写工程/配置/模型文件，也没有升版本或装插件；回退只影响「环境与模型」页的模型方案卡片与 `models` 快照字段。

## 8. 下一步（08 确认变化再下载，断开可恢复）

等用户试完本轮确认后再开始：把本轮的方案变成「确认变化」清单（写入路径和偏好、新增文件、已有复用、将运行的依赖安装），允许选择下载源；用户单独确认后交给 Studio 下载（不直接用会写配置的 `download-bundle` 做估算），显示当前文件/整体数量/已下载量/失败原因，离开页面仍可查看，结束后重新扫描并只重试缺失项；配置页不使用全局停止按钮。
