# Round 04 只生成提案，保留自配 API（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **04 只生成提案，保留自配 API**。本轮新增：原生 ZCode 通过新 MCP 工具 `propose_shot_change` 给当前选中的镜头（或指定 `shotId`）生成结构化修改提案 → 内存保存 → 面板「当前镜头」顶部弹出紫色提案卡 → 用户核对「旧值 → 新值」和本次将送出的首帧、时长、画幅、最终提示词 → 选「忽略 / 仅本次（默认）/ 写回分镜」。接受提案不会启动生成；不写 `project.json`（除非用户明确点「写回分镜」）；原生提案不需要任何自配 API Key，也不会自动回退到 `run_skill` / 外部接口。原设置、Key、预设、创作台和 `run_skill` 全部保留，并明确标注「使用自配 API」。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\proposals.ts`（新） | 提案纯数据层：允许修改的镜头字段（`movement/size/angle/duration/visual/dialogue/sfx/music/transition/prompt/negative/notes/firstFrame/lastFrame/refs`，不含 id/sceneId/status）、中文标签、新旧值格式化（时长「N 秒」、首/尾帧解析素材名、refs 解析人物/地点/素材名、空值「（无）/（空）」）、`applyProposalChanges`（不改原镜）、`proposalPreview`（算出 effective 首帧、时长、画幅、单镜上限、最终提示词及来源：手写 `shot.prompt` 优先，否则按 `promptTemplates.t2v/i2v` 用 `composeShotPrompt` 组合；`promptMode` 取决于是否有图片参考/首尾帧）、共享类型 `ProposalView` / `ProposalDraftView` / `ProposalChange`。 |
| `E:\small model\plugins\storydesk\src\server\api.ts` | `StoryDeskApp` 增加内存表 `proposals`（按 `shotId` 保存，最新提案替换旧的）与 `drafts`（按 `viewId::shotId` 保存「仅本次」草稿）；切工程/关工程在 `onActive` 里与 `selections` 一起清空。`proposeShotChange({ shotId?, viewId?, baseRevision?, changes, summary? })`：缺省目标取当前唯一选中镜头（无选中 `no-selection`、多视图不同镜 `ambiguous`）；`baseRevision` 与当前 `revision` 不符直接 `stale`；校验字段/类型/长度，`duration` 夹到 0.5–600，首尾帧必须是已存在图片素材，refs 必须是已存在人物/地点/素材，忽略无变化字段，全部无变化报错；生成 `ProposalView`（含 `preview`、首帧摘要、`changedSinceProposed`），返回 `defaultScope:'once'`、`projectUnchanged:true`、`tasksStarted:0`、`generationStarted:false`；**不写 project.json、不 bump revision、不调用任何生成/Studio/AI 接口**。面板 RPC：`proposal.poll`（按 `viewId+shotId` 返回待核对提案与「仅本次」草稿；每次对照最新工程重新校验，字段被改/镜头被删/过期/切工程即删除并返回 `invalidated`）、`proposal.accept`（必须带 `viewId/proposalId/shotId/scope`；`scope:'once'` 只存会话草稿、工程不变；`scope:'write'` 经 `store.commit([{op:'update_shot', patch}])` 写回，bump revision，清该镜草稿；两者都先复核目标存在、提案属于当前选中的 `shotId`、每个改动字段的旧值仍等于当前值，否则 `stale` 拒绝；响应带 `tasksStarted:0`/`generationStarted:false`）、`proposal.dismiss`（删待核对提案，不改工程）、`proposal.clearDraft`（删会话草稿）。`selectionSnapshot()` 额外带只读 `pendingProposal` / `acceptedDraft` 提示。常量 `PROPOSAL_TTL_MS=30min`、`PROPOSAL_DRAFT_TTL_MS=4h`。 |
| `E:\small model\plugins\storydesk\src\server\mcp.ts` | 新增模型可见工具 `propose_shot_change`（description 标明「默认方式，不需要自配 API Key / 不修改工程 / 不写回分镜 / 不启动生成或 GPU / 不会调用 run_skill 或外部 API / 不要同时用 edit_storyboard 直接改」）；返回结构化提案 + 中文回答文本（`运镜：固定 → 缓慢推近`、`本次将送出：首帧…；时长…；画幅…`、最终提示词及来源，并提醒模型等用户自己点「仅本次 / 写回分镜 / 忽略」）。`get_selected_shot` 文本补待核对提案/已接受仅本次草稿提示。`edit_storyboard` 描述加「默认先用 propose_shot_change」；`run_skill` 描述改「【使用自配 API】…不要用本工具替代，也不要自动回退」；server instructions 同步。 |
| `E:\small model\plugins\storydesk\skills\storydesk\SKILL.md` | 工具速查加 `propose_shot_change`；新增「给这一镜提修改提案（默认路径，不需要自配 API Key）」5 步说明（先 `get_selected_shot`、传 `baseRevision`、只传要改字段、不要同时 `edit_storyboard` / 不要调 `run_skill`、告诉用户面板可核对并等用户自己点、`stale` 时重新读再提案）；「内置 AI 技能」标题改为 `run_skill · 使用自配 API` 并说明仅用户明确选择时使用；「别做的事」补两条。 |
| `E:\small model\plugins\storydesk\src\ui\state\proposalSync.ts`（新） | 面板侧 `proposal` / `draft` 信号；`pollProposalNow()` 在选中镜头存在时调 `proposal.poll`（带 `viewId` 与选中的 `shotId`），切镜/切工程立即清空本地卡片；服务端返回 `invalidated` 且之前有提案时 toast「提案已失效…」；`startProposalSync()` 用 signals `effect` 在选中镜头变化时立即拉一次，另有 1.2s 定时与窗口 focus 重试；响应带请求时 key 核对，旧响应不会挂到新目标。 |
| `E:\small model\plugins\storydesk\src\ui\state\store.ts` / `queue.ts` | `start()` 启动 `startProposalSync()`；`onExternalChange` 同时 `syncNow()` + `pollProposalNow()`（surface 工具结果 nudge 即时出卡）。`adoptServerWrite(project)`：采纳服务端已提交的「写回分镜」结果时 `remember(current)` 保留一步撤销，更新 `S.project`/`serverRevision`，所以 `Ctrl+Z` 能撤销写回。 |
| `E:\small model\plugins\storydesk\src\ui\components\ShotPanel.tsx` | 面板顶部新增提案卡（`.proposal-card`，紫色仅用于提案）：标题 `ZCode 提案` + 范围 chip、`summary`、逐项 `字段 旧值 → 新值`、`本次将送出`（首帧缩略图+名称/没有首帧、时长/画幅+超上限提示、最终提示词+来源「手写提示词 / 按模板组合」）、分段选择「仅本次（默认）/ 写回分镜」、说明（仅本次不改原分镜 / 写回可撤销，均注明不启动生成）、主按钮「用作本次输入」或「写回分镜」+「忽略」。接受「仅本次」后显示蓝色边框的草稿卡（`本次输入已采用提案 · 仅本次`、旧→新、本次将送出、`取消本次修改`），原分镜字段不变。新提案自动重置范围回「仅本次」。mock 模式（`?mock=1`）操作区多一个「模拟收到提案（预览）」按钮便于网页试玩。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` | 仅 mock 实现 `proposal.mockCreate/poll/accept/dismiss/clearDraft`（同样校验目标与旧值、`only once` 不改镜头、`write` 走 `applyOps` + revision+1），镜像 `globalThis.__storydeskMockProposals`（pending/drafts/dismissed/acceptedOnce/acceptedWrite/lastProposalId/lastAcceptedScope）供 e2e 检查；切工程/载入示例清空。 |
| `E:\small model\plugins\storydesk\src\ui\styles\nodes.css` | 新增提案卡样式（紫边/淡紫底、草稿卡蓝边、旧值删除线、新值加粗、范围分段按钮、提示词滚动区、首帧缩略图、焦点环）与创作台方式分段样式（`.console-mode` / `.console-instruction-text`），沿用 tokens.css 间距/字号/圆角。 |
| `E:\small model\plugins\storydesk\src\ui\views\settings\ai.tsx` | 区块标题改「AI 服务（使用自配 API）」，说明默认由 ZCode 对话出提案不需要在这里填 Key，创作台顶部可随时切换「ZCode 对话（默认）」和「使用自配 API」，这里的接口用于自配模式和 `run_skill`。 |
| `E:\small model\plugins\storydesk\src\ui\state\aiMode.ts`（新） | 创作台 AI 方式本机偏好 `localStorage['storydesk:ai-mode:v1']`：`native`（ZCode 对话，默认，不用 Key）/ `custom`（使用自配 API）；不进 project.json。 |
| `E:\small model\plugins\storydesk\src\ui\nodes\ConsoleNode.tsx` | 创作台顶部加可切换分段「ZCode 对话（默认 · 不用 Key） / 使用自配 API」；原生模式：徽标「ZCode 对话」+说明，主按钮「复制指令，去右下角发送」把「请用 storydesk 技能：… 目标：… 要求：… 先读最新内容，先给我草稿或修改提案，等我确认后再写回工程，不要整份覆盖」复制到剪贴板并在下方显示（不调任何 API/不调 run_skill）；自配模式：徽标「使用自配 API」+说明，保留原 `hasAi` / 生成草稿 / 去配置 AI 接口流程与预览/应用；切换时清空旧结果与指令。弹窗标题改为「ZCode 对话 / 使用自配 API 可切换 · 草稿先预览，再应用」。 |
| `E:\small model\plugins\storydesk\src\server\proposal.test.ts`（新） | 12 项服务端单测：提案结构/旧→新/预览/不改工程与 revision/零任务；默认取选中镜与无选中/歧义/viewId/shotId/同镜新提案替换；字段校验（未知字段/status/id、duration、文字类型、首尾帧不存在或非图片、refs 非法/数组、无变化、duration 夹取）；`baseRevision` 不符 `stale`；手改同字段 poll 失效 + 直接 accept `stale` 且不改工程，无关字段改动仍有效并标 `changedSinceProposed`；仅本次草稿（字节不变、按视图隔离、另一视图无草稿、`get_selected_shot` 提示、`clearDraft`）；写回分镜（只改目标字段、revision+1、落盘、提案消费、零任务）；切镜后旧提案不能套新目标且不消费原提案；删镜失效 + 切工程清空且切回不恢复；预览（首帧摘要 available/label、手写 prompt 覆盖模板、模板组合、超上限标记、清空首帧、refs 文本）；TTL 过期（提案/草稿）与忽略；两个独立 app 不共享提案/草稿。 |
| `E:\small model\plugins\storydesk\dev\e2e-proposal.mjs`（新） | 23 项真机式联调：真 `dist/server.mjs` MCP stdio + 临时 HTTP 侧服务 + Edge 整页面板；确认全新配置无任何 Key、`propose_shot_change` / `run_skill` 工具描述；选 2-1 → 提案（固定→缓慢推近，默认仅本次、不改工程、任务 0、文本提醒勿直接 edit_storyboard/run_skill）→ 面板卡片字段/首帧/时长画幅/最终提示词/默认范围 → 忽略（无改动）→ 仅本次（草稿卡、原镜仍固定、字节不变、`get_selected_shot` acceptedDraft）→ 取消本次修改 → 写回分镜（只改字段、revision+1、面板更新）→ Ctrl+Z 撤销回固定 → 表格手改同一字段（提案卡消失并 toast 失效，旧提案无法再接受，手改值未被覆盖）→ 切到 1-1（新目标无卡片，旧提案带错目标被 `stale` 拒绝且工程字节不变，原目标提案仍等待）→ 切工程清空且切回不复活 → 控制台干净。 |
| `E:\small model\plugins\storydesk\dev\e2e-shots.mjs` | 新增 4 项（共 25 项）：mock 预览「模拟收到提案」出卡（旧值→新值、默认仅本次、本次将送出/最终提示词）、忽略不改镜头、仅本次保留草稿不改原镜、写回分镜就地更新字段。 |
| `E:\small model\plugins\storydesk\dev\e2e-behavior.mjs` | 新增 3 项（共 28 项）：创作台默认「ZCode 对话」模式（segmented on、按钮「复制指令，去右下角发送」、无「生成草稿」、徽标 ZCode 对话）；点按钮生成指令（含技能 id/目标要求、要求先给草稿）；切到「使用自配 API」后恢复徽标与「生成草稿」原流程（假的 OpenAI 兼容端点回归）。 |
| `E:\small model\plugins\storydesk\docs\ROUND-04-PROPOSAL.md`（新） | 本记录。 |

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`（用户 ZCode 里装的仍是 round 01 状态的 0.1.6）。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,680,176 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,660,926 字节）
- 浏览器预览（已启动、每次请求读最新 `panel.html`）：`http://127.0.0.1:17898/?mock=1`，点任一镜头行 → 面板操作区点「模拟收到提案（预览）」即可试完整提案卡。
- 真 MCP 工具/提案流程由 `dev/e2e-proposal.mjs` 对着真实 `dist/server.mjs` + 真实整页面板验证（不是 mock）；**真实 ZCode 宿主对话与右侧面板里的实际点击未验证**（要等把这份 0.1.6 构建更新进插件并重启 ZCode）。

## 3. 三步内试法

1. 打开 `http://127.0.0.1:17898/?mock=1`，点 1-2 行 → 右侧「当前镜头 1-2」面板里点「模拟收到提案（预览）」→ 出现紫色「ZCode 提案」卡：`运镜 跟拍 → 缓慢推近`，下方「本次将送出」有首帧缩略图与名称、`5 秒 · 16:9`、最终提示词；默认选中「仅本次」，按钮是「用作本次输入」+「忽略」。
2. 点「忽略」→ 卡片消失，镜头信息仍是「中景 · 平拍 · 跟拍」；再点模拟提案 → 直接点「用作本次输入」→ 卡片变蓝色「本次输入已采用提案 · 仅本次」，镜头信息仍是 跟拍；点「取消本次修改」→ 草稿消失。
3. 再点模拟提案 → 切到「写回分镜」→ 按钮变「写回分镜」→ 点它 → 卡片消失，镜头信息变「中景 · 平拍 · 缓慢推近」（可 Ctrl+Z 撤销）；或切到表格手改「运镜」→ 提案卡自动消失并提示失效。真实 ZCode 对话验收（需先更新插件并重启 ZCode）：选 2-1 对右下角说「改成慢推，再出一版」→ 不填任何 API Key 也应出提案卡，原镜不变，再选仅本次/写回分镜。
4. 创作台切换：底部切到「剧本页」→「AI 写整集」→ 顶部默认「ZCode 对话（默认 · 不用 Key）」，填一句要求点「复制指令，去右下角发送」→ 下方出现可直接粘贴的指令；切到「使用自配 API」→ 变回「生成草稿」/「去配置 AI 接口」原流程。两种方式随时可切。

## 4. 正常与失败表现

- **正常**：`propose_shot_change` 缺省对准当前选中镜头（`shotId` 可显式指定）；生成提案后 1.2 秒内（surface 工具 nudge 时即时）面板出现提案卡；卡片显示 summary、每个改动字段的旧值→新值、首帧缩略图/名称、时长、画幅、超单镜上限提醒、最终提示词及来源（手写 `prompt` 优先 / 否则 `promptTemplates.t2v|i2v` 组合）；默认「仅本次」。忽略 → 删除提案、toast「已忽略提案，分镜没有改动」、工程字节不变、revision 不变、任务数 0。仅本次 → 服务端只存 `viewId::shotId` 会话草稿，草稿卡可核对并「取消本次修改」，原分镜字段与 `project.json` 字节不变、revision 不变、任务数 0；`get_selected_shot` 会提示已接受「仅本次」提案。写回分镜 → 服务端复核后 `update_shot` 只改提案字段、revision +1、写盘；面板立即显示新字段并可 `Ctrl+Z` 撤销（一次撤销回旧值）；其他字段不变；任务数 0。
- **失败/异常**：没有自配 API Key 完全不影响原生提案（全新配置四家供应商 `hasKey:false` 下 e2e 通过）。`run_skill` 仍在且标「使用自配 API」，未配 Key 时照旧返回明确错误，不会被提案流程自动调用。提案字段校验失败（未知字段/id/status、duration 非数字、文字非字符串、首尾帧素材不存在或非图片、refs 无效、无实际变化、changes 空）→ 返回明确中文错误，不建提案、不改工程。`baseRevision` 过期（AI 思考期间用户改了工程/或传旧版本号）→ 工具返回 `stale` 并要求重新 `get_selected_shot`，不会生成基于旧值的提案。提案生成后用户手改同一字段 → 下次 poll（约 1.2s 内，或下次表编辑保存后）服务端判 `stale` 删提案，面板卡片消失并 toast「提案已失效：这一镜在你核对后已被改动…」；即使面板没轮询到，直接 `proposal.accept` 也会被服务端 `stale` 拒绝且工程字节不变。切到别的镜头 → 面板立即清卡片，新目标不会出现旧提案；拿旧提案 id 带新 `shotId` 点接受 → `stale`「不是当前选中的镜头」，不改新目标也不消费原目标的提案。删镜/移场 → poll 判 `target-missing` 并删卡片，accept 拒绝。切工程/关工程 → 清空提案与草稿，切回不复活。提案 30 分钟、草稿 4 小时过期（单测通过改 `expiresAt` 验证，非真等）。多视图各自持有草稿，同一提案被一个视图接受/忽略后其他视图卡片随之下架。

## 5. 截图与测试结果（本机实跑）

截图（`E:\small model\plugins\storydesk\dev\shots\`，已 gitignore，留在本机）：

- `round-04-proposal-1600.png`（真 MCP + 真 HTTP 面板：2-1「固定 → 缓慢推近」提案卡，含首帧/时长画幅/最终提示词与默认「仅本次」）
- `round-04-draft-1600.png`（真面板：接受「仅本次」后的蓝色草稿卡，原镜仍为「固定」）
- `round-04-mock-proposal-1600.png`（`?mock=1` 预览：1-2 带示例首帧缩略图的提案卡）
- `round-04-console-native-1600.png` / `round-04-console-native-copied-1600.png` / `round-04-console-custom-1600.png`（创作台：默认 ZCode 对话、点击后生成指令、切到使用自配 API）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 139 / 139 通过（新增 `proposal.test.ts` 12 项） |
| `npm run build` | 0.1.6 构建成功（`dist/ui/panel.html` 3,680,176 B、`dist/server.mjs` 1,660,926 B） |
| `node dev/e2e-proposal.mjs`（新增） | 23 / 23 通过（全新无 Key；MCP 提议 → 面板卡片 → 忽略 / 仅本次 / 取消草稿 / 写回分镜 / Ctrl+Z / 表格手改同字段失效 / 切镜隔离与错目标拒绝 / 切工程清空 / 控制台干净） |
| `node dev/e2e-shots.mjs` | 25 / 25 通过（新增 mock 模拟提案 4 项） |
| `node dev/e2e-behavior.mjs`（配 `node dev/fake-ai.mjs 17896`，跑完已停） | 28 / 28 通过（新增创作台 ZCode 对话默认/复制指令/切自配 API 3 项；原假端点回归） |
| `node dev/e2e-selection.mjs` | 22 / 22 通过 |
| `node dev/e2e-layout.mjs` | 44 / 44 通过 |
| `node dev/e2e-tidy.mjs` | 16 / 16 通过 |
| `node dev/e2e-web.mjs` | 16 / 16 通过 |
| `node dev/e2e-surface.mjs` | 10 / 10 通过 |
| `node dev/e2e-mock.mjs` | 5 / 5 通过 |
| `node dev/e2e-settings.mjs` | exit 0（AI 服务「使用自配 API」标题下 6 步检查全过、控制台干净） |

截图/日志位于 `E:\small model\plugins\storydesk\dev\shots\`（已 gitignore）。

## 6. 未验证项

- **真实 ZCode 宿主对话**：本机 ZCode 里装的插件仍是第 01 步的 0.1.6 构建；本轮没有升版本/`plugins update`/重启 ZCode。所以「在右下角对话里说『改成慢推，再出一版』→ 模型调 `propose_shot_change` → 面板出卡」这一整链没有在真宿主里点过；工具本身已用真实 `dist/server.mjs` + MCP stdio 验证，模型是否会稳定按 SKILL/描述操作需真机对话确认。要实机试需把当前 0.1.6 构建更新进插件（`E:\small model\plugins\storydesk\dist\` 已就绪；`node build.mjs` 升版本 + `plugins update storydesk` + 重启 ZCode，按约定留给用户确认/操作）。
- 真实 ZCode 右侧/全屏面板里的观感与点击（只在 Edge 无头 HTTP 页与 mock 预览验证）。
- 30 分钟提案 TTL / 4 小时草稿 TTL 用注入 `expiresAt` 验证，未真等时间；多集工程跨集切换沿用单集示例未单测。
- 写回分镜后 Ctrl+Z 在真实多标签/多视图并发下的表现；提案携带首帧素材的完整面板流程（服务端单测覆盖 `available/label`，真面板 e2e 的 2-1 无首帧；mock 预览截图有示例首帧缩略图）。
- 真机 GPU/Studio 生成未接（本轮不存在生成代码，响应里 `tasksStarted:0` / `generationStarted:false`，项目目录未生成任务账本）。

## 7. 单独回退

- 代码：本轮是 `feat/tela-shot` 上独立提交（父提交 `218313b`），`git revert <本轮提交>` 即可撤回全部改动；无 `project.json` 格式变更；`main` 与远端均未动、未推送。
- 构建：回退后重跑 `npm run build`，刷新 `http://127.0.0.1:17898/?mock=1` 即回第 03 步界面。
- 本机状态：提案/草稿只在服务进程内存，重启即清空；`project.json` 无任何本轮字段；没有改全局配置或 Key。
- 工具：`propose_shot_change` 是新增只读/仅提案工具，回退构建后消失；`get_selected_shot` / `edit_*` / `run_skill` 语义保持，`run_skill` 与创作台仅文案加「使用自配 API」。

## 8. 下一步

**05 先只检测，给出下一步**（等试完 04 确认后再开始）。
