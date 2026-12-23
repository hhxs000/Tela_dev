# Round 03 让右下角对话认出“这一镜”（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **03 让右下角对话认出“这一镜”**。只做会话内选镜上下文 + 只读 MCP 工具 `get_selected_shot` + 面板「引用此镜」；**没有改剧本、没有接生成/提案**（04 再做）。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\server\api.ts` | 会话内选镜记录（只在内存，按视图 `viewId` 保存工程 ID/工程标识/集/场/镜头/选择序号/选中时修订号），`selection.set` / `selection.clear` / `selection.ping` 三个面板 RPC；切工程（`open/create/sample.load/import/close` 等只要活动工程路径变化）清空所有选择；每次读取重新校验目标仍存在；`seq` 单调防止旧请求覆盖新选择；60 秒无心跳按断联失效；多个视图选不同镜头返回 `ambiguous` 让用户指定；`selectionSnapshot()` 返回工程、集、场、镜头 ID、显示镜号、修订号、镜头字段、首帧/尾帧摘要（含文件是否存在）、已选版本摘要与 `changedSinceSelected`。**选镜不写 `project.json`、不改修订号。** |
| `E:\small model\plugins\storydesk\src\server\mcp.ts` | 新增只读 MCP 工具 `get_selected_shot`（模型可见）：描述明确要求用户问「我选的哪镜/这一镜」先调它、不要从剧本猜、不要把能读剧本当成能读选中镜头；返回结构化内容 + 一段可直接回答用户的中文文本（含「首帧：没有 / 素材名」、第几版、是否在选中后有改动）；`selected:false` 时提示用户先点选；`ambiguous` 时让用户明确目标；更新 server instructions。 |
| `E:\small model\plugins\storydesk\skills\storydesk\SKILL.md` | 工具速查加 `get_selected_shot` 行；新增「当前选中镜头（这一镜）」使用说明（只读、先调工具、不猜、多任务互不串）。 |
| `E:\small model\plugins\storydesk\src\ui\state\selectionSync.ts`（新） | 每个面板页/标签一个 `viewId`（`sessionStorage['storydesk:view-id:v1']`，不可用时退回内存随机值）；用 signals `effect` 跟随 `S.selectedShotId`：选中即 `selection.set`（带集/场/镜头与递增 `seq`），取消/删镜/切集/切工程即 `selection.clear`，相同选择不重复发送；选中期间每 10 秒 `selection.ping` 保活；请求失败静默并把 key 标成可重试，不打断编辑。 |
| `E:\small model\plugins\storydesk\src\ui\state\store.ts` | `start()` 里启动 `startSelectionSync()`。 |
| `E:\small model\plugins\storydesk\src\ui\state\shotSelection.ts` | `locateShot` 先切换集再设置选中镜头，避免同步效果看到跨集的瞬时选择。 |
| `E:\small model\plugins\storydesk\src\ui\components\ShotPanel.tsx` | 操作区新增「引用此镜」：复制可读引用（如 `镜头 1-1（第 1 集「第 1 集」· 第 1 场「码头」）·《雨夜灯塔》`）并 toast 提示；面板底部说明改为“右下角对话会只读读取当前选中的这一镜；也可点引用此镜把镜号贴进对话”；选中行蓝环与面板标题本来就同时可见（本轮新增断言）。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` | 仅 `?mock=1` 的内存 mock 补齐 `selection.set / clear / ping`（含目标校验与 seq 防旧），并在 `globalThis.__storydeskMockSelection` 留一个只读镜像供浏览器测试检查；不写任何工程文件。 |
| `E:\small model\plugins\storydesk\src\server\selection.test.ts`（新） | 10 项服务端单测：返回结构与工程标识、选镜不写工程、首帧摘要（文件存在/缺失）、切镜与乱序 seq/clear、目标校验与无工程、删镜失效与同工程重载保留、切工程/关工程清空、双视图歧义/按 viewId 指定/同镜不歧义、ping 与 TTL 过期、代理改动后 `changedSinceSelected`、两个独立 app 实例不串镜。 |
| `E:\small model\plugins\storydesk\dev\e2e-selection.mjs`（新） | 22 项真机式联调：起真实 `dist/server.mjs`（MCP stdio + 临时 HTTP 侧服务），用 Edge 打开真实整页面板，MCP 调 `get_selected_shot`；覆盖选 1-1（无首帧）、首帧摘要跟同一 `Shot.firstFrame`、`引用此镜`、切 2-1、取消选中（`read_script` 仍可用但不能当选中镜头）、双视图歧义与关闭解决、删镜即失效且面板自动关闭、两个独立服务进程不串镜、切工程清空且切回不恢复、`project.json` 字节不变、控制台干净。 |
| `E:\small model\plugins\storydesk\dev\e2e-shots.mjs` | 新增 2 项（共 21 项）：选 1-2 后 mock 镜像收到同一 `shotId` 的 `selection.set` 且面板有「引用此镜」；关闭选择后上下文同步清空。 |

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`（用户 ZCode 里装的仍是第 01 步状态的 0.1.6）。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,655,284 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,627,571 字节）
- 浏览器网站入口（已启动、每次请求读最新 `panel.html`）：`http://127.0.0.1:17898/?mock=1`（数据只在内存，不写工程）。
- 真 MCP 工具用 `dev/e2e-selection.mjs` 对着真实 `dist/server.mjs` 验证（不是 mock 结果）；**真实 ZCode 宿主/右侧面板里的对话还未验证**（要等 0.1.6 更新到这份构建并重启 ZCode，见第 6 节）。

## 3. 三步内试法

1. 打开 `http://127.0.0.1:17898/?mock=1`（画布 100%）：点 1-2 行 → 行蓝环与右侧「当前镜头 1-2」面板标题同时可见；面板操作区有「定位 / 在表格中编辑 / 引用此镜」；点「引用此镜」→ 底部 toast「已复制镜头引用：镜头 1-2」，剪贴板是 `镜头 1-2（第 1 集「第 1 集」· 第 1 场「码头」）·《雨夜灯塔》`。
2. 点 2-1 → 标题变 2-1；点面板 × 关闭 → 蓝环和面板一起消失，选中上下文同步清空（mock 镜像 `window.__storydeskMockSelection.current === null`）；刷新页面后无残留选择。
3. ZCode 对话验收（需先把这份构建更新进插件并重启 ZCode 后做；见第 6 节）：选 1-1 问「我选的哪镜，有首帧吗」→ 应答镜头 1-1、真实工程里没有首帧；换 2-1 再问 → 应答 2-1、第 2 场「值班室」；取消选中再问 → 提示先在分镜卡点选一镜；两个 ZCode 任务各开不同工程互不串镜。

## 4. 正常与失败表现

- **正常**：选镜后 `selection.set` 带 `viewId / kind / seq / episodeId / sceneId / shotId / 工程标识` 登记到当前服务进程内存；`get_selected_shot` 返回工程、集、场、镜头 ID、显示镜号、修订号、必要字段、首帧/尾帧摘要、已选版本摘要；首帧取同一 `Shot.firstFrame`（文件存在标 `available:true`，缺失标 `false` 不崩溃）；选镜、切镜、取消都不写 `project.json`、不改修订号；选中后代理改了镜头（如挂首帧/改画面）工具读当前内容并把 `changedSinceSelected` 标为 true；同一镜头被两个视图选中不算冲突；不同镜头则返回 `ambiguous` 列出候选项，让用户明确；切工程/关工程清空且切回不恢复；两个独立服务进程（两个 ZCode 任务）各自持有选择，互不可见。
- **失败/异常**：取消选中或从未选择 → `selected:false`，`message` 明确提示先点选，不拿剧本猜；选中的镜头被删除/移出这一场 → 即时 `reason:'target-missing'` 并清空，面板随同步自动关闭；目标参数不合法（镜头不属于该场、镜头/场/集不存在）→ `selection.set` 报错不改状态；乱序的旧 `set/clear` 被忽略；面板关闭/断联后停止 ping，60 秒后服务端按 `stale` 丢弃（单测用注入时间验证）；无工程 → 说明先打开工程；剪贴板不可用 → toast 报错并显示当前镜号；探针/控制台无错误。

## 5. 截图与测试结果（本机实跑）

截图（`E:\small model\plugins\storydesk\dev\shots\`，已 gitignore，留在本机）：

- `round-03-selected-1600.png`（选中 1-1：行蓝环 + 面板标题 + 引用此镜按钮 + toast）
- `round-03-frame-1600.png`（代理给 1-1 挂上首帧后：面板大图、行缩略图同步，选中保留）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 127 / 127 通过（新增 `selection.test.ts` 10 项） |
| `npm run build` | 0.1.6 构建成功（`dist/ui/panel.html` 3,655,284 B、`dist/server.mjs` 1,627,571 B） |
| `node dev/e2e-selection.mjs`（新增） | 22 / 22 通过：MCP 注册只读 `get_selected_shot`；选 1-1 行蓝环与面板标题同时可见；工具返回工程/集/场/镜头 ID、显示镜号 1-1、修订号与字段、`首帧：没有`；选择不改 `project.json`；引用此镜 toast+剪贴板正确；代理挂首帧后面板与摘要同步、`changedSinceSelected:true`；换 2-1 返回 2-1/值班室；取消后 `selected:false` 且提示先选、`read_script` 仍可读；双视图歧义列出 `1-1,2-1`，关一个视图后回到 1-1；删 1-1 即时 `target-missing` 且面板自动关闭；两个独立服务进程不串镜；切工程清空且切回不恢复；控制台干净 |
| `node dev/e2e-shots.mjs` | 21 / 21 通过（新增 mock 选镜同步与清空 2 项） |
| `node dev/e2e-tidy.mjs` | 16 / 16 通过 |
| `node dev/e2e-layout.mjs` | 44 / 44 通过 |
| `node dev/e2e-mock.mjs` | 5 / 5 通过 |
| `node dev/e2e-web.mjs` | 16 / 16 通过 |
| `node dev/e2e-surface.mjs` | 10 / 10 通过 |
| `node dev/e2e-settings.mjs` | exit 0（控制台干净） |
| `node dev/e2e-behavior.mjs`（配 `node dev/fake-ai.mjs 17896`，跑完已停） | 25 / 25 通过 |

日志位于 `E:\small model\plugins\storydesk\dev\shots\e2e-selection.log`、`e2e-shots.log`、`e2e-tidy.log`、`e2e-layout.log` 等（已 gitignore）。

## 6. 未验证项

- **真实 ZCode 宿主对话**：本机 ZCode 里装的插件仍是第 01 步的 0.1.6 构建；本轮没有升版本/`plugins update`/重启 ZCode。所以“在 ZCode 右下角对话框里问”这一步还没在真宿主里点过——工具的输入输出由真实 `dist/server.mjs` + 真 MCP stdio + 真实 HTTP 面板联调覆盖，但宿主是否能/如何把当前选择传入对话未验证；主流程不依赖宿主自动传递（工具直接读服务端会话选择；另给「引用此镜」兜底）。
- 真实 ZCode 右侧面板/全屏真机里「引用此镜」的剪贴板权限与观感（只在 Edge 无头 HTTP 页验证）。
- 60 秒断联过期用注入时间在单测里验证，没有真等 60 秒；关闭面板后 ping 停止这一实际网络行为未单独计时。
- 真实多集工程中切集清空选择已有逻辑（`selectionSync` 与画布守卫），但本轮只对单集示例建了 e2e。
- 若后续要实机在 ZCode 对话里试：需要把当前 0.1.6 构建更新进插件（`E:\small model\plugins\storydesk\dist\` 已就绪；`node build.mjs` 升版本 + `plugins update storydesk` + 重启 ZCode——按约定这一步留给用户确认/在界面完成）。

## 7. 单独回退

- 代码：本轮是 `feat/tela-shot` 上独立提交（父提交 `14b71ea`），`git revert <本轮提交>` 即可撤回全部改动；无工程格式变更；`main` 与远端均未动、未推送。
- 构建：回退后重跑 `npm run build`，刷新 `http://127.0.0.1:17898/?mock=1` 即回第 02 步界面。
- 本机状态：删除浏览器 `sessionStorage['storydesk:view-id:v1']`（只影响视图 ID）；选择只在服务进程内存，重启即清空；`project.json` 无任何本轮字段。
- 工具：`get_selected_shot` 是只读新增，回退构建后自然消失；已有工具（`read_script` / `edit_*` / `open_board` 等）行为未变。

## 8. 下一步

**04 只生成提案，保留自配 API**（等试完 03 确认后再开始）。
