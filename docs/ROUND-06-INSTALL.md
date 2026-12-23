# Round 06 新机器能装，老机器能接（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **06 新机器能装，老机器能接**。本轮在「环境与模型」页加入两条路：

- **连接现有 Studio**：填 Studio 地址（端口）和安装目录，校验后只写入 StoryDesk 自己的本机配置，再重新检测；优先使用用户选择的路径和端口。
- **引导安装**：未安装时先看「安装前核对」（上游来源、版本、许可、目标路径、预计空间、依赖、环境变量、下载项、安装后步骤），单独确认后才装；只安装 Tela Studio 主程序到独立目录，不下载模型、不装引擎、不改系统环境变量、不捆绑旧画布；下载后先核对 SHA-256 与包内结构，再解压到临时目录并原子改名到目标目录；失败清理临时文件与半成品，可重试；已有目录（已有 Studio、非空目录、已有 Studio 里面的路径）一律不覆盖、不写入。

**未启动、结束或重启任何 Studio 进程**：安装代码不包含任何进程控制调用；Studio 已经在运行时只提示先写剧本，不引导安装，也没有结束/停止按钮；已有 Studio 目录在安装预览里会被拦下并改为「连接这个目录并检测」。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\studioInstall.ts`（新） | 共享类型与文案：`UPSTREAM_STUDIO`（固定上游来源 `panxxpan/Tela-H3-Studio` v0.5.7、发行页/许可链接、包名、大小、SHA-256、许可 1.1 等）、`StudioInstallTargetStatus`（`new / existing-empty / existing-studio / existing-nonempty / inside-studio / invalid`）、`StudioInstallPlan`（planId、来源、版本、目标检查、是否可装、端口/启动地址、预计空间、下载项、依赖、环境变量、安装后步骤、注意事项）、`StudioInstallResult`、`StudioConnection`、`makeInstallPlanId`、`formatBytes`、`installRequiredBytes`。`buildStudioInstallPlan` 给出中文预览：下载约 1.35 MB（`Tela-H3-Studio-v0.5.7.zip` 1,410,688 B + `SHA256SUMS.txt` 93 B）、解压约 4.48 MB（4,702,020 B）；模型、引擎、Python 依赖均注明不在本步；目标盘空间不足、已有 Studio、非空目录、已有 Studio 内的路径都会 `installable:false` 并给出原因。 |
| `E:\small model\plugins\storydesk\src\server\studioInstall.ts`（新） | 只读预览 `planStudioInstall`：目标默认是 `dataDir/studio/TelaStudio-0.5.7`，优先复用配置的 `studio.installDir` 与 `studio.baseUrl` 端口；`checkStudioInstallTarget` 检查新目录 / 空目录 / 已有 Studio / 非空目录 / 位于已有 Studio 里面 / 文件或上级不是目录，完全只读，不创建任何目录。安装 `executeStudioInstall`：确认后才执行——下载上游 `SHA256SUMS.txt` 并核对条目必须是固定 SHA-256 → 下载程序包并核对 SHA-256 → 校验所有压缩包路径（拒绝绝对路径、盘符、`..`、超量条目/体积）→ 解压到目标同盘的临时兄弟目录 → 核对 `studio/app.py` 的 `STUDIO_VERSION = "0.5.7"` 与 `LICENSE` → 再次检查目标未变化 → 原子改名到目标目录；任何一步失败都会删除临时目录/暂存目录与本轮新建的空父目录（原本存在的空目录失败后仍保持为空），可重试；已有空目录会先移走再改名，失败则恢复空目录。没有导入 `child_process`，不启动、结束、重启任何进程；不下载模型、不改系统环境变量。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.ts` | 导出 `looksLikeStudioInstall`、`readStudioInstallVersion`、`defaultStatfs`；修复 `findStudioInstall` 之前没有把配置的 `studio.installDir` 真正加入检查的问题（现在配置的目录存在且是 Studio 就返回 `installed-not-running`，目录存在但不是 Studio 会写日志）；保持只读、只允许回环地址、只启动 `nvidia-smi` / `ffmpeg` 只读探针。 |
| `E:\small model\plugins\storydesk\src\server\config.ts` | `PublicConfig` 增加 `studio: { baseUrl, installDir, modelDir }`（只含本机路径与地址，无密钥），供「连接现有 Studio」表单回显当前保存值。 |
| `E:\small model\plugins\storydesk\src\server\api.ts` | 新增 RPC `env.studio.save`（校验回环地址；安装目录非空时必须含 Studio 文件；保存到本机 config.json）；`env.install.plan`（只读预览）；`env.install`（必须 `confirm:true` 且 `planId` 与当前重算计划一致；目录被占/已有 Studio 时 `blocked`；成功后把安装目录写入 `config.studio.installDir` 并返回 `studio` 与日志）。`StoryDeskApp` 增加第二个可选参数 `StoryDeskDeps`（仅测试注入本地假上游包/时间/磁盘）；默认始终使用固定的 `UPSTREAM_STUDIO`。 |
| `E:\small model\plugins\storydesk\src\core\studioEnv.ts` | `StudioEnvNextStep.action` 增加 `install-plan`；`not-found` 的结论与唯一推荐下一步改为「先安装 Tela Studio 主程序（不下载模型）」+ 按钮「查看安装计划」，并提示已有 Studio 可在下面「连接现有 Studio」填目录和端口；`installed-not-running` 仍只推荐启动 Studio 后重新检测。 |
| `E:\small model\plugins\storydesk\src\ui\state\env.ts` | 新增安装预览状态（`envInstallPlan / envInstallLoading / envInstallBusy / envInstallError`）与连接表单状态（`envConnectBusy / envConnectError`）；`fetchInstallPlan`（只读）、`confirmInstall`（唯一带确认的安装调用，失败保留计划可重试，成功后更新本机配置并 `probeEnv`）、`saveStudioSettings`（保存并重新检测）。 |
| `E:\small model\plugins\storydesk\src\ui\views\InstallDialog.tsx`（新） | 「安装前核对」模态框：来源、版本与许可（社区许可 1.1，非 MIT，附上游 LICENSE 链接）、目标路径输入 +「重新核对」、目录检查结论/拦截提示（已有 Studio 时给「连接这个目录并检测」按钮）、预计空间、下载项、环境变量、依赖、确认后会发生什么、安装后步骤；底部固定操作条含「返回」「确认安装并检查」（预览模式为「模拟安装并检查」和「模拟一次下载失败」开关）；失败错误显示在固定底栏，可直接重试；改了目标路径未重新核对时禁用确认并提示；全程不写文件、取消不调用安装。 |
| `E:\small model\plugins\storydesk\src\ui\views\EnvView.tsx` | 新「连接现有 Studio」卡片（Studio 地址、安装目录、保存并重新检测、行内错误）；推荐下一步支持 `install-plan` 打开安装前核对；页头说明与页脚更新为「检测只读；安装只在核对后写入目标目录，不启动/结束/重启 Studio，不下载模型」。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` / `src\ui\lib\types.ts` | 预览 mock：`studio` 配置、`env.studio.save`、`env.install.plan`、`env.install`（模拟新目录 / 已有 Studio 目录 `D:\Apps\TelaStudio` / 非空目录 `D:\Apps` / 位于已有 Studio 内 / 非法路径；模拟失败一次后重试）；暴露 `__storydeskMockInstall` 供 e2e 断言；mock transport 的 `call` 改为与真实传输一致地 `unwrap` 错误信封（之前预览里失败信封不会抛错）。`PublicConfig` 类型增加 `studio`。 |
| `E:\small model\plugins\storydesk\src\ui\styles\env.css` | 连接卡片、安装核对模态框、固定底栏（失败提示在底栏内可见）、窄屏与暗色样式。 |
| `E:\small model\plugins\storydesk\src\server\studioInstall.test.ts`（新） | 7 项单测：预览字段与只读、目录检查（已有 Studio / 非空 / Studio 内路径 / 空目录 / 文件 / 空间不足）、隔离安装（本地 HTTP 假上游包，核对 SHA-256 与结构、中文启动脚本文件名、不碰旁边已有 Studio、无临时残留）、失败回退与重试（HTTP 500、篡改包、校验文件不符、空目录失败后仍为空再重试）、危险压缩包（zip-slip / 缺 `studio/app.py` / 缺 LICENSE / 版本不符）、`env.studio.save` + `env.install` RPC（回环校验、非 Studio 目录拒绝、confirm/planId 必须、成功保存配置并复检为 installed-not-running）、已有空目录经 RPC 安装。 |
| `E:\small model\plugins\storydesk\src\server\studioEnv.test.ts` | 未安装状态的下一步更新为 `查看安装计划`（`install-plan`）。 |
| `E:\small model\plugins\storydesk\dev\e2e-install.mjs`（新） | 19 项浏览器联调（`?mock=1`）：未安装唯一推荐下一步 + 连接卡片；安装预览展示来源/版本/许可/目标/空间/依赖/环境变量/下载项/步骤；返回与 Esc 取消前无改动（无安装调用、无目录记录）；已有 Studio 目录被拦（不覆盖、确认禁用、可改为连接）；非空目录被拦；新独立目录通过检查；改路径未核对时确认禁用、改回后恢复；已有目录直接连接且不安装；隔离新目录安装并复检为已装未启动 + 启动指引 + 只记录新目录；模拟失败留在弹框可重试、第二次成功；连接现有 Studio 拒绝非回环地址、保存所选目录/端口并复检；Studio 运行中不推安装、无结束/停止按钮；暗色、420 窄屏无横向滚动、控制台干净。 |
| `E:\small model\plugins\storydesk\dev\e2e-env.mjs` | 未安装状态断言随本轮更新为「查看安装计划 + 连接现有 Studio」。 |
| `E:\small model\plugins\storydesk\docs\ROUND-06-INSTALL.md`（新） | 本记录。 |

### 上游包核对（只读）

核对日期 2026-12-21，发布页 `https://github.com/panxxpan/Tela-H3-Studio/releases/tag/v0.5.7`：

- `Tela-H3-Studio-v0.5.7.zip`：1,410,688 字节，SHA-256 `e1fb868530c5a69d0b09a7a0f369262d924cf8e643756be23841fa23be03d7d5`（与同发布 `SHA256SUMS.txt` 一致）；解压 88 个文件，4,702,020 字节；根目录直接是 `studio/app.py`（`STUDIO_VERSION = "0.5.7"`）、`LICENSE`、`requirements.txt`、`run_tela.py`、`启动Tela创作中台.bat`。
- `LICENSE`：`Source-Available Community License, Version 1.1`（非 MIT；涉及再分发、署名与完整性要求，界面里明确先看上游许可）。
- 核对方式是下载到临时目录只读查看文件清单、版本号和校验和，没有解压执行安装、没有运行批处理、没有启动 Studio；临时目录已删除。

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,732,699 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,721,210 字节）
- 浏览器预览（仍在运行、每次请求读最新 `panel.html`）：
  - 未安装 → 安装预览：`http://127.0.0.1:17898/?mock=1&env=not-found`（顶栏「环境与模型」→「查看安装计划」）
  - 已装未启动：`http://127.0.0.1:17898/?mock=1&env=installed-not-running`（页内可切模拟状态、试「连接现有 Studio」）
- 真实服务端 `env.probe` 由 `npm test` + `dev/e2e-proposal.mjs` 继续验证；`env.studio.save / env.install.plan / env.install` 由 `src/server/studioInstall.test.ts` 用本地假上游包 + 临时目录验证；**没有在真实界面上点过真实下载安装**（按约定留给用户在界面触发）。

## 3. 三步内试法

1. 打开 `http://127.0.0.1:17898/?mock=1&env=not-found`，点顶栏「环境与模型」：推荐下一步是「先安装 Tela Studio 主程序（不下载模型）」，按钮「查看安装计划」。点它打开「安装前核对」：看来源、版本与许可、目标路径、预计空间、下载项、环境变量、依赖和安装后步骤；点底部「返回」——页面还是未安装，什么都没变。
2. 再点「查看安装计划」，把目标路径改成 `D:\Apps\TelaStudio` 点「重新核对」：提示已有 Studio 安装、不会覆盖、确认按钮变灰，可点「连接这个目录并检测」直接连接；改成 `D:\Apps` 点「重新核对」：提示目录非空不会写入；改成新目录 `D:\Apps\TelaStudio-0.5.7` 点「重新核对」后确认可点。勾选「模拟一次下载失败」再点「模拟安装并检查」→ 底部红字提示失败、可重试；取消勾选再点一次 → 装好并自动回到「已安装，未启动」，安装目录显示新目录，按下一步指引启动 Studio 后点「重新检测」。
3. 在页面下方「连接现有 Studio」：地址填非本机地址（如 `http://192.168.1.50:17861`）点保存 → 红字提示必须是本机回环地址；改成 `http://127.0.0.1:17861`、目录填 `E:\small model\Tela` → 保存并重新检测，页面显示所选地址和目录、状态为已安装未启动。切到「环境齐全」：只推荐「先写剧本」，没有安装/结束进程按钮。

## 4. 正常与失败表现

- **正常**：未安装只突出一条推荐下一步（查看安装计划），已有 Studio 走下方「连接现有 Studio」；安装预览只读、打开不写任何文件、不联网；预览展示上游来源/版本/许可/目标路径/预计空间/依赖/环境变量/下载项/安装后步骤；确认按钮是唯一触发安装的入口（服务端还要求 `confirm:true` + 当前重算的 `planId`）；新目录或空目录才允许安装，默认目标在 StoryDesk 数据目录下的 `studio/TelaStudio-0.5.7`（与用户已有 Studio 隔离）；下载后同时核对上游校验文件与固定 SHA-256，再核对包内路径、`studio/app.py` 版本与 `LICENSE`，才解压到临时目录并原子改名；失败会清理临时文件、暂存目录和本轮创建的空父目录，目标目录不留半成品，可重试；成功后把安装目录写入本机 `config.json` 的 `studio.installDir` 并自动重新检测；安装指引让用户手动启动 Studio，再回来点「重新检测」。
- **失败/异常**：已有 Studio 目录（如 `D:\Apps\TelaStudio`）→ 预览直接标 `existing-studio`、不可安装、不覆盖，提供「连接这个目录并检测」；非空目录 → `existing-nonempty` 拒绝写入；目标位于已有 Studio 目录内 → `inside-studio` 拒绝；目标是文件或上级是文件/相对路径 → `invalid`；目标盘空间不足 → 不可安装并说明差额；上游下载 500/超时/校验文件缺条目/校验值不一致/程序包 SHA-256 不一致 → 停止并回退，可重试；压缩包含 `..`、绝对路径、缺 `studio/app.py`/`LICENSE`、包内版本不是 0.5.7 → 拒绝，不写目标与目标外路径；目录在预览后被占用 → 安装时再次检查并拒绝；目标路径改了但没点「重新核对」→ 确认按钮禁用并提示先核对；连接表单填非回环地址或非 Studio 目录 → 服务端拒绝并显示原因，不改配置；安装/连接代码都不启动、结束或重启任何进程（源码无 `child_process`/kill/taskkill/Stop-Process 调用），Studio 运行中只引导先写剧本或修改连接地址。

## 5. 截图与测试结果（本机实跑）

截图（`E:\small model\plugins\storydesk\dev\shots\`，已 gitignore，留在本机）：

- `round-06-install-preview-1600.png`（安装前核对：来源/版本与许可/目标路径/预计空间/下载项/环境变量/依赖/固定底栏）
- `round-06-install-blocked-existing-1600.png`（目标指向已有 Studio：拦截 + 「连接这个目录并检测」）
- `round-06-installed-after-1600.png`（隔离新目录装完后：已安装未启动 + 新目录 + 启动/重新检测指引）
- `round-06-install-failed-1600.png`（模拟下载失败：错误显示在固定底栏，可重试）
- `round-06-connect-1600.png`（连接现有 Studio：保存所选目录和端口并复检）
- `round-06-install-preview-dark-1600.png`（暗色）
- `round-06-install-preview-420.png`（420 窄屏）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 158 / 158 通过（新增 `studioInstall.test.ts` 7 项；`studioEnv.test.ts` 更新未安装断言） |
| `npm run build` | 0.1.6 构建成功（`dist/ui/panel.html` 3,732,699 B、`dist/server.mjs` 1,721,210 B） |
| `node dev/e2e-install.mjs`（新增） | 19 / 19 通过（预览字段、取消/Esc 无改动、已有/非空目录拦截、未核对拦截、连接已有目录、隔离安装并复检、失败重试、连接设置校验与保存、运行中不结束、暗色、420 窄屏、控制台干净） |
| `node dev/e2e-env.mjs` | 17 / 17 通过（未安装断言更新） |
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

- **真实 ZCode 宿主**：本机装的插件仍是 round 01 的 0.1.6；本轮没有升版本 / `plugins update` / 重启 ZCode。新页面在真实右侧面板里的观感未点过。
- **真实界面触发的真实安装**：按约定没有在界面上真的点「确认安装并检查」去下载并落地上游包。安装逻辑用本地假上游包（本地 HTTP 服务 + 临时目录）单测覆盖；固定的 v0.5.7 包大小、SHA-256、解压体积与包内路径是下载到临时目录只读核对过的，但真实下载→校验→解压→复检这条完整链路留待用户在界面里试；上游首次启动脚本安装 Python 依赖/引擎也没有运行。
- **真实 Studio 连接**：本机没有启动 Tela Studio（按约定不启动本地模型/GPU 服务），`installed-not-running` 的真实路径识别和「连接现有 Studio」用假目录/单测和 mock 验证；`E:\small model\Tela` 作为真实目录的探测只在日志与路径检查层面验证（本轮测试用临时 Studio 目录）。
- **真实安装后的启动指引**：启动 `启动Tela创作中台.bat`、便携 Python/依赖安装、Studio 打开地址是否与用户填的端口一致，均未在真机跑过。
- **Windows 权限/长路径/杀软拦截**等真实文件系统边界情形未验证；失败回退用模拟的 HTTP 500、篡改包、坏校验文件、缺文件/坏路径压缩包和空目录模拟。
- **mock 传输错误信封行为改动**：`src/ui/dev/mock.ts` 的 `call` 现在与真实传输一致地抛错；已重跑全部既有 e2e（settings/mock/proposal 等）通过。

## 7. 单独回退

本轮改动集中在环境页的连接/安装能力。单独回退：还原 `build.mjs`（本轮未改，不用动）、`src/core/studioEnv.ts`、`src/server/api.ts`、`src/server/config.ts`、`src/server/studioEnv.ts`、`src/server/studioEnv.test.ts`、`src/ui/dev/mock.ts`、`src/ui/lib/types.ts`、`src/ui/state/env.ts`、`src/ui/styles/env.css`、`src/ui/views/EnvView.tsx`、`dev/e2e-env.mjs`，删除新增的 `src/core/studioInstall.ts`、`src/server/studioInstall.ts`、`src/server/studioInstall.test.ts`、`src/ui/views/InstallDialog.tsx`、`dev/e2e-install.mjs`、`docs/ROUND-06-INSTALL.md`，然后 `npm run build`。不影响 round 00–05 的工程/画布/提案/环境检测；`config.json` 里的 `studio` 块可留可删（无此块自动用默认值）；如果曾真实装过独立目录，回退代码不会删除该目录，需要时由用户自行删除。

## 8. 下一步

按清单 **07 按创作用途组合模型，先不下载**：默认只选「按首帧生成视频」，可多选生图、多参考、放大等并标注哪些已能在插件内使用；推荐精度给依据，允许切换兼容精度、展开到具体模型文件；列出已安装、缺少、冲突、不兼容原因、共享依赖和净新增体积；支持主目录和附加目录；高级选择允许兼容组合，缺必需项给修复按钮；本轮不下载、不启动模型或显卡。等用户试完 06 并确认后再开始。
