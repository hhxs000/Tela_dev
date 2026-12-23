# StoryDesk（剧本分镜台）架构文档

面向第一次接触这份代码的开发者 / AI agent。所有路径、命令、标识符均以仓库实际内容为准（本文写于
2026-12；版本、测试数与行数以 `package.json` 和仓库现状为准）。

## 1. 一句话定位与目录地图

StoryDesk 是 ZCode 右侧面板里的「剧本 → 分镜」工作台：无限画布上的场次卡（卡内是积木块）+
分镜表 + 设定库 + 素材库；对话里的 agent 通过 MCP 工具读写**同一份** `project.json`，改动实时出现在面板上。

| 目录 | 管什么 | 不许依赖什么 |
| --- | --- | --- |
| `src/core/` | 纯领域逻辑：类型、op 词汇、fountain/markdown/csv/xlsx/pipeline 导出、lint、提示词、示例工程 | 不许 import Node 或 DOM API，不依赖 preact / server / ui（同一份代码打进服务端和面板） |
| `src/core/ops/` | op 词汇表 + `applyOps`（原 `ops.ts` 拆分：`index.ts` 公共面 + 按家族分发到 project/episodes/scenes/blocks/shots/bible/assets/layout/previz，`shared.ts` 小工具，`normalize.ts` AI 输入规整） | 同 `src/core/`，家族文件之间不许互相 import，一律经 `shared.ts` |
| `src/core/previz.ts` | 预演辅助：镜头字段快照 `snapshotOfShot`、过期检测 `previzDrift`、`normalizeScenePreviz`、任务状态类型与查询（`core` 与 `ui` 共用） | 同 `src/core/` |
| `src/server/` | Node 服务：`index.ts` 入口（stdio MCP 默认，`--web[=port]` 可选）、`mcp.ts` 工具薄壳、`api.ts` RPC 分发、`store.ts` project.json 读写、`skills.ts` 技能执行、`config.ts`/`env.ts` 配置与路径 | 不许 import `src/ui/`；只能用 `src/core/` |
| `src/server/previzTasks.ts` | 预演任务队列 `PrevizTaskStore`：持久化 `<dataDir>/previz-tasks.json`（pending/active/done/failed/cancelled，逐镜状态由 `import_previz` 推进） | 只经 `api.ts` 调用 |
| `src/ui/` | 面板（Preact 10 + @preact/signals），esbuild 打成单文件 `dist/ui/panel.html` | 不许 import Node / `src/server/`；只经 `ui/lib/transport.ts` 与服务进程通信 |
| `src/ui/state/` | 状态层：`store.ts` 是唯一 facade（所有视图从这里 import），内部拆为 `state.ts`（signals）、`history.ts`（undo 栈）、`pipeline.ts`（提交队列 + seq 守卫）、`live.ts`（打字会话 + adoptServer）、`queue.ts`（commit/undo/redo/whenSaved）、`config.ts`（AI/配置/快照 RPC）、`assets.ts`（素材预览）、`previz.ts`（预演任务轮询 + 发给 ZCode 的指令 / `ui/message` handoff） | 依赖单向：state ← history/pipeline ← live ← queue ← config ← store；`pipeline.ts` 通过 `setServerAdopt` 注入 `live.ts` 的 adoptServer 以避免环 |
| `src/ui/components/`、`src/ui/nodes/PrevizNode.tsx` | 预演台 UI：`PrevizNode.tsx` 画布卡片（镜头格子、悬停播放、生成/取消）；`PrevizShared.tsx` 首尾帧采用/覆盖确认；`PrevizStage.tsx` 大预演台弹窗（视频、参数、首尾帧对比） | 只经 `state/store` 与 `transport` 读写 |
| `src/ui/canvas/` | 无限画布：`CanvasView.tsx`（舞台 + 手势 + 文件夹 facade）、`geometry.ts`（**纯函数**：computeWires/锚点/marquee 命中，有单测 `geometry.test.ts`）、`viewport.ts`（vp 信号 + 放置/露出助手）、`WireLayer.tsx`（连线层）、`chrome.tsx`（NodeFrame/MenuItem/添加菜单） | `geometry.ts` 不许碰 DOM / signals / store；`CanvasView.tsx` 与 `src/ui/nodes/*` 之间存在**既有**的相互 import（NodeCard ↔ 节点组件），拆分时保持原状、未新增环 |
| `src/ui/views/` | 六个视图 + `settings/`（`SettingsView.tsx` 是外壳：`.settings-nav` + 分区开关；每个分区一个文件：`ai.tsx`、`duration.tsx`（时长+预设）、`columns.tsx`、`blocks.tsx`、`vocab.tsx`、`prompts.tsx`、`frameworks.tsx`、`storage.tsx`（存储+快照）、`about.tsx`、`shared.tsx`（editCustom/NumInput/rand）） | 视图之间不许互相 import（`dialogs.tsx` 例外，它被 main 调） |
| `src/ui/styles/` | 纯 CSS，由 `build.mjs` 按 `CSS_ORDER` 串联进 panel.html | 不许用构建器/预处理器 |
| `skills/storydesk/` | agent 技能：`SKILL.md`（工具用法 + op 词汇表入口）、`references/*.md`（5 份知识文件，被 `core/skills.ts` 的 `SKILL_KNOWLEDGE` 按技能引用） | 不进 UI/server 代码，运行时由 `server/skills.ts` 直接读文件 |
| `dev/` | e2e 与探索脚本（playwright-core，取自 `TelaCanvas` 项目，经 `NODE_PATH` 引用） | 不属于构建产物；端口约定见 §5 |
| `tools/` | `smoke-stdio.mjs`（对 `dist/server.mjs` 走一遍完整 stdio JSON-RPC 冒烟）、`reload.mjs`（列出/停止加载旧构建的 StoryDesk 服务进程）、`ui-shot.mjs`（无头 Edge/Chrome 截图与点击，走 CDP、无额外依赖） | — |
| `dist/` | 构建产物（`server.mjs`、`ui/panel.html`），**不许手改** | — |
| `.zcode-plugin/` | 插件清单 `plugin.json`（版本、mcpServers 入口 `${ZCODE_PLUGIN_ROOT}/dist/server.mjs`） | — |
| `docs/` | 本文档 | — |

## 2. 数据怎么流

```
 对话代理 (ZCode 会话里的 agent)
   │  MCP 工具: open_board / read_script / edit_script / edit_storyboard /
   │            edit_bible / run_skill / check_script / snapshot …
   │            （改动 → 工具结果通知 → 面板 1 秒内刷新）
   ▼
 ┌──────────────────── 服务进程 dist/server.mjs ────────────────────┐
 │ mcp.ts（stdio JSON-RPC，工具全是对 api.ts 的薄壳）                 │
 │   └─► store.ts：project.json 读/写、revision、refreshIfStale、    │
 │        别名记忆、script.md 镜像、snapshots/                       │
 │           └─► core/ops/applyOps（与面板同一套词汇与校验）          │
 │ api.ts `handle(method)`：bootstrap / project.commit / ai.run / …  │
 │   ▲  面板的所有 RPC（含隐藏通道 storydesk_app）都走这一个分发器      │
 │ web.ts（--web 或随附的临时端口）：GET / 面板 HTML，POST /api/<m>，   │
 │   token 在 URL 片段 `#k=…` 里，请求头 x-storydesk-key             │
 └──────────────────────────────┬───────────────────────────────────┘
                                ▼ writeJsonAtomic（临时文件 + rename，绝不写坏）
   <工程根>/storydesk/<slug>/project.json   ← 唯一事实（single source of truth）
     旁置：script.md（人类可读镜像）、assets/、exports/、snapshots/
                                ▲ project.check 比对 revision（面板每 2.5s + 事件推动）
   面板 dist/ui/panel.html：本地先行 —— 先在内存里 applyOps 立即生效，
     再把同一批 op 排进提交队列发给服务端（project.commit）
```

- **`project.json` 是唯一事实**：面板内存、agent、磁盘三方都以它为准；服务端每次保存 `revision + 1`，
  整份原子写。工程目录旁自动生成 `script.md` 镜像（`store.writeMirror`）。
- **提交队列与 seq 守卫**（`ui/state/pipeline.ts`）：面板本地先应用，然后 `enqueue` 一个 batch（带产生
  时刻的 `seq`）。flush 循环按序发 `project.commit`；只有 `batch.seq === 当前 seq`（期间用户没有再打字）
  才采纳服务端回传的整份工程（`adoptServer`），否则只更新 revision。网络错误 → 3 秒重试；其他错误 →
  清空队列、重载服务端版本并 toast。
- **打字会话**（`ui/state/live.ts`，`commitLive` / `flushLive`）：每个键击立即本地 `applyOps`，停顿 350ms
  或换字段时把整段 burst 作为**一个**队列条目（也是一步 undo）发出。未 flush 的会话绝不能丢：
  `adoptServer` 会把这批 op 重放在服务端回传的工程上 —— 否则一次慢回复（布局保存、上传、agent 改动）
  会抹掉用户正在输入的字，中文 IME 的组合输入也会被打断。
- **agent 侧同样先读后写**：每个工具调用前 `store.refreshIfStale()`（按 mtime 发现别的进程写过就重新读盘）；
  整份替换走 `project.replace` 并带 `expectedRevision`，不匹配抛 `conflict`（面板 undo/redo 用它）。
- **跨进程编辑**：面板 `syncNow`（`ui/state/store.ts`；2.5s 定时轮询（页面可见时）+ transport 的
  `toolresult` 通知）
  调 `project.check`，revision 变了就 `project.load` 并 `adoptServer`，同时清空 undo 历史（旧快照会把 agent 的
  工作覆盖掉）。
- **发明 id 重映射 + 别名记忆**：AI 草稿常自己起 id（`sc_ai01`、`b_x1`）。服务端 commit 时
  `remapUnknownIdsWithMap` 把不存在的 id 统一换成新真 id（同一批内引用保持一致），返回 `ids` 映射并记入
  `idAliases`；下一批 agent 用旧名字写引用时 `applyIdAliases` 先翻译，所以「删掉我刚才加的那块」仍然有效。
  `split_shot` 的前半→后半 id 也放进同一个 `ids`。
- **commit 结果里的 `warnings` / `ids`**：`warnings` 是被丢弃的「只接受已存在 id」字段（refs / cast /
  firstFrame / lastFrame）按字段汇总的人类可读行；`ids` 是 `发明名 → 真 id`（含拆分镜头的后半 id）。
  `changes` 是每步一句的中文摘要（也写进 UI toast）。

### 白模预演（预演台）的数据流

- 画布上的独立卡片 `previz:<n>` 通过 `layout.nodes[...].sceneId` 绑定一个单场分镜表卡/场次卡（`computeWires` 画连线；删场次会级联删掉绑定它的预演卡）。绑定不会自动生成。
- 用户在卡片 / 弹窗里点生成 → 面板调用 `previz.task.create`，服务端 `PrevizTaskStore` 把任务（场次 + 镜头列表 + 逐镜状态）持久化到 `<dataDir>/previz-tasks.json`（不写 `project.json`）。面板随后尝试通过 MCP Apps 的 `ui/message`（`Transport.sendMessage`）把中文指令发给当前 ZCode 对话；宿主不支持时回退为展示可复制的指令面板。
- 代理（ZCode）先用 `previz_requests` 读取待处理任务，用 `update_previz_request` 认领 / 报进度 / 报失败；在工程内 `previz/<sceneId>/` 搭白模、渲染 PNG 首尾帧与 MP4 预演视频，写 `storydesk.previz@1` 清单（`previz.json`），再调用 `import_previz(manifestPath)`。
- `import_previz`（`api.ts` 的 `importPrevizManifest`）校验 schema / 工程 / 场次 / 镜头归属与所有引用文件（缺失直接报错不写入；未知 shotId 跳过并告警），把文件复制进 `assets/` 登记（标签「预演」），记录当前镜头字段快照与源文件相对路径，合并进 `scene.previz.shots`，然后把对应任务的该镜标成 done（面板每秒轮询 `previz.tasks.list`，卡片逐镜亮起）。
- 采用首尾帧是用户在面板里的显式动作（`PrevizShared.tsx` 的 `adoptPlan` / `adoptFrames`，覆盖前确认旧 → 新）；代理不替用户写 `shot.firstFrame/lastFrame`。

## 3. 核心模型与词汇

- **Project**（`src/core/types.ts`，schema v1）：`title/logline/genre/format/settings` + `episodes[]`
  （集，含画布 `layout.nodes/viewport` 与场次顺序 `scenes[]`）→ `scenes{}`（场：积木块 `blocks[]`、
  `shots[]` 顺序、cast/refs/locationId）→ `blocks[]`（积木块：type 指向积木类型定义，对白带 speaker）
  与 `shots{}`（镜头：一行 = 一段 AI 视频，时长被夹在 0.5–600 秒之间且不能超项目上限
  `settings.maxShotSeconds`——超上限**不报错**：照常保存、面板标红、lint 报 `shot.over_limit`，靠
  `split_shot` 拆）。ids 形如 `sc_/ep_/sh_/b_/c1_…`（`core/ids.ts`）。
- **预演记录** `Scene.previz`（`src/core/types.ts`，schema `storydesk.previz@1`，`core/previz.ts` 归一化）：
  `shots` 按 shotId 存 `PrevizShot`——`snapshot`（生成时的景别/角度/运镜/时长/画面快照，`previzDrift` 拿来
  标「预演已过期」）、`video`/`firstFrame`/`lastFrame`（素材 id）、`files`（原始文件名）、`lens`、`actors`、
  `cameraKeys`/`targetKeys`（`{frame, position:[x,y,z]}`）、`renderedAt`；记录级有 `fps/resolution/
  keyframeResolution/blockout/source/notes/updatedAt`，`source` 存 `previz/<sceneId>/` 相对路径。
- **op 词汇 + `applyOps`**（`src/core/ops/`）：见下表。一个批次要么全成要么抛 `OpError`（**1 起**
  的出错下标在 message 里：`第 N 个操作：…`）；`afterXxxId` 约定：缺省=追加、`null`=最前、id=插到它后面。
  refs/cast/帧 id 宽松处理：不存在的直接丢并记 warning。面板、agent 工具、AI 草稿三方走同一个
  `applyOps`，校验、副作用、变更摘要只有一份。

  | op | 作用 | op | 作用 |
  | --- | --- | --- | --- |
  | `set_project` | 片名/logline/类型/体量 | `update_shot` | 改镜头字段（时长被夹取） |
  | `set_settings` | 时长/语速/画幅（`presetId` → 预设秒数；改秒数则 `presetId='custom'`） | `move_shot` | 跨场移动镜头 |
  | `add_episode` | 加集（标题自动「第 N 集」） | `remove_shot` | 删镜头 |
  | `update_episode` | 改集信息 | `split_shot` | 按秒拆镜头，`splits` 返回后半 id |
  | `remove_episode` | 删集（连场带镜头；至少留一集） | `upsert_character` | 人物按 id 或名字匹配；创建后按名字回链对白 |
  | `add_scene` | 加场（可嵌套 blocks/shots；自动上画布） | `remove_character` | 删人物并清理 cast/对白/refs |
  | `update_scene` | 改场（内/外、地点、tag…） | `upsert_location` | 地点 upsert，同步 `scene.locationText` |
  | `move_scene` | 移场（可跨集） | `remove_location` | 删地点并回退到自由文本 |
  | `remove_scene` | 删场（级联删镜头与画布节点） | `update_asset` | 素材改名/标签 |
  | `add_block` | 加积木块 | `remove_asset` | 删素材并清掉所有引用与首/尾帧 |
  | `update_block` | 改块（type/text/speaker/aside/note） | `set_layout` | 画布节点盒子/视口（部分更新，`null` 字段清该项） |
  | `move_block` / `remove_block` | 移动/删块 | `set_previz` / `clear_previz` | 写入（校验场次归属并丢弃悬空素材/人物引用）或清除 `scene.previz` |

  一批的形状（agent 视角）：

  ```json
  { "op": "add_shot", "sceneId": "sc_x1", "afterShotId": null,
    "shot": { "id": "shot-1", "size": "特写", "duration": 4, "visual": "…" } }
  ```

- **`Custom`（用户可改的内置东西）**（`core/defaults.ts` `defaultCustom`）：积木类型 `blockTypes`（10 种
  内置 + 自定义，`BlockKind` 决定导出行为）、分镜列 `columns`、时长预设 `presets`（Wan 2.2 / H3 / Kling /
  Sora…）、词表 `vocab`、提示词模板 `promptTemplates`、结构模板 `frameworks`。存插件数据目录
  （`STORYDESK_DATA`，默认 `~/.zcode/storydesk`），`custom.save` 持久化；面板 `withDefaults`
  （`ui/state/state.ts`）把新增内置项合并进老数据，所以升级后新内置类型会自动出现。
- **AI 技能**：12 个内置技能。三层：
  1. `src/core/skills.ts` —— `SKILLS` 元数据（id/label/scope/output/needsInstruction，面板菜单用，
     必须保持无依赖）+ `SKILL_KNOWLEDGE`（技能 → references 文件名）；
  2. `src/server/skills.ts` —— 每技能 prompt、工程上下文序列化、知识文件拼装、模型输出解析
     （`extractJson` 取平衡 JSON）+ `applyOps` 预校验；
  3. `skills/storydesk/SKILL.md` + `references/*.md` —— agent 使用指南与写作知识（`server/skills.ts`
     直接从插件根读这两个目录）。
  `run_skill` 工具可带 `apply: true` 让服务端直接 `store.commit(ops, { remap: true })`。
- **lint**：`src/core/lint.ts` `LINT_RULES` 19 条（scene.heading / block.dialogue_no_speaker /
  shot.over_limit / bible.speaker_unknown / budget.over…，severity error/warning/info），
  `runLint` 返回逐条 issue；面板「体检」和 agent 的 `check_script` 都用它。
- **导出**：`export.run` 支持 `markdown`（`core/markdown.ts`）、`fountain`（`core/fountain.ts`）、
  `csv`（`core/csv.ts`，带 UTF-8 BOM）、`xlsx`（`core/xlsx.ts`，fflate 打包）、`pipeline`
  （`core/pipeline.ts`，`storydesk/pipeline@1` JSON，含每镜提示词与素材路径，交给下游渲染自动化）。

## 4. 两个入口

同一个 `StoryDeskApp`（`src/server/api.ts`）挂两个传输层，`src/server/index.ts` 决定：

- **MCP stdio（默认）**：ZCode 按 `.zcode-plugin/plugin.json` 启动 `node dist/server.mjs`。`mcp.ts` 注册：
  - 面板资源 `ui://storydesk/panel.html`（`text/html;profile=mcp-app`，每次请求现读 dist）——MCP Apps
    桥把宿主 `ui/initialize` 握手后把这份 HTML 放进右侧面板（桥协议由 `@modelcontextprotocol/ext-apps` 承担）；
  - 模型可见工具（都是 `api.ts`/`store.ts` 的薄壳）：

    | 工具 | 说明 |
    | --- | --- |
    | `open_board` | 打开（不能新建）工程并返回总览；让面板弹出到前台 |
    | `get_overview` | 集/场/镜头计数 + 人物/地点/素材与缺口清单 |
    | `read_script` | 读剧本 Markdown（块与场景带 id 注释，便于后续编辑定位） |
    | `edit_script` / `edit_storyboard` / `edit_bible` | 同一个 commitTool 壳：`store.commit(ops, { remap: true })`，返回 `changes/revision/warnings/ids` |
    | `import_assets` | 按本机路径导入素材 |
    | `previz_requests` | 读取待处理/已完成的预演任务与镜头描述（只读） |
    | `update_previz_request` | 认领任务、报告某镜进度或失败 |
    | `import_previz` | 校验并写回 `storydesk.previz@1` 清单（复制素材、合并 `scene.previz`、推进任务） |
    | `run_skill` | 跑内置 AI 技能，`apply: true` 直接应用返回的 ops |
    | `check_script` | 跑 lint 并汇总问题 |
    | `export_project` | markdown/fountain/csv/xlsx/pipeline |
    | `snapshot` / `restore_snapshot` / `list_snapshots` | 快照三件套 |
  - **隐藏 RPC 通道 `storydesk_app`**（`_meta.ui.visibility: ['app']`）：面板的每个 RPC
    `{ method, params }` 原样转给 `api.ts` 的 `handle()`，模型不该直接调。面板侧（`ui/lib/transport.ts`
    的 surface 模式）用 ext-apps 的 `App.connect()`（postMessage 到宿主）完成 `ui/initialize` 握手、取主题、
    监听 `toolresult` 推动 `syncNow`；首次进面板时宿主经 `resources/read` 拿 panel.html。
  - stdio 进程还会顺手起一个**临时端口**的 web side-server（端口 0），供面板的「浏览器整页打开」等文件流。
- **`--web[=port]` 模式**：不挂 stdio，只在 127.0.0.1 上服务：`GET /` 出面板 HTML，`POST /api/<method>`
  收 RPC（信封 `{ok, error}`），每个进程一个随机 token，页面 URL 以 `#k=<token>` 片段携带（不进日志、
  不进服务端请求），请求头 `x-storydesk-key` 校验。默认端口 17899。测试与人工探索全靠它。
- 崩溃纪律：任何致命错误写 stderr、退出码非 0；stdout 只许 JSON-RPC。

`api.ts` 的 `handle()` 是两个传输层共用的唯一 RPC 分发器（信封 `{ok:true,…}` / 抛 `ApiError`），
方法一览：`bootstrap`、`projects.list/create/open/delete/close`、`project.load/check/commit/replace/importFile`、
`assets.importPaths/upload.begin/upload.chunk/upload.finish/read/remove`、`custom.get/save`、`config.save`、
`ai.test/ai.run`、`lint.run`、`overview.get`、`export.run`、`snapshot.create/list/restore`、`sample.load`、
`fountain.import`、`web.url`、`skills.list`、`previz.tasks.list`、`previz.task.create`、`previz.task.cancel`、
`previz.import`。API key 只存在 `<dataDir>/config.json`，不进工程文件。

## 5. 构建与测试

| 命令 | 做什么 |
| --- | --- |
| `npm run check` | `tsc --noEmit`（strict + `noUnusedLocals`，唯一静态检查，必须零输出） |
| `npm test` | `node build.mjs --tests-only` 把 `src/**/*.test.ts` 逐个 bundle 到 `.test-out/*.test.mjs`，再 `node --test` 跑全部单测 |
| `npm run build` | `node build.mjs --no-bump --no-stage`：esbuild 出 `dist/server.mjs` 与 `dist/ui/app.js`，CSS 按 `CSS_ORDER` 串联，合成自包含 `dist/ui/panel.html`；**不**升版本、**不**出 release |
| `npm run reload` | `npm run build` 之后停掉启动早于当前 `dist/server.mjs` 的 StoryDesk 服务进程（旧进程会用旧代码回写工程，见 `tools/reload.mjs`） |
| `node tools/reload.mjs` | 只列出正在运行的 StoryDesk 服务进程与 STALE 标记；`--stop` 停掉全部 STALE，`--pid <n>` 停指定进程 |
| `node tools/ui-shot.mjs <url> <out.png>` | 无头 Edge/Chrome 截图与点击验证（`--wait/--click/--eval/--theme/--viewport/--full`），直接走 CDP、无需 `NODE_PATH` |
| `node tools/smoke-stdio.mjs` | 对 `dist/server.mjs` 走一遍 stdio MCP 冒烟（含 `import_previz` 文本与任务完成） |
| `node build.mjs`（release） | 同上，但 patch 版本 +1（写回 `package.json`、`.zcode-plugin/plugin.json`、`../marketplace.json`），并把 `dist/server.mjs`、`dist/ui/panel.html`、`plugin.json`、`README.md`、`LICENSE`、`skills/` 复制到 `../storydesk-release`（ZCode 实际安装的东西）。**平时禁止裸跑**（会悄悄升版本、staging） |

e2e（都要 `NODE_PATH` 指向一个装了 playwright-core 的项目，如本机 `D:\Tela\TelaCanvas\node_modules`，headless Edge，自建临时工程、退出即清理）：

| 脚本 | 端口 | 证明什么 |
| --- | --- | --- |
| `dev/e2e-web.mjs` | 17893 | web 模式全链路 15 项：面板在真浏览器里跑、第二个 stdio 进程扮演 agent 同写、自带假 AI 端点（随机端口）、上传/导出、token 安全 |
| `dev/e2e-surface.mjs` | 17894 | 不装插件模拟 MCP Apps 桥 9 项：假宿主页完成 `ui/initialize` 握手、转发 `storydesk_app`、推工具结果通知；面板 HTML 来自 `resources/read` |
| `dev/e2e-behavior.mjs` | 17891 | 行为回归 25 项：必须真浏览器或真传输才能证明的修复（含 17896 假 AI 的 AI 链路、跨进程编辑） |
| `dev/e2e-layout.mjs` | 17892 | 布局回归 40 项 + 写 `dev/shots/layout-*.png`：420/560 宽度、深浅色逐视图/逐设置分区扫描、顶栏退化、分镜列菜单、缩放胶囊、对话框 |
| `dev/play.mjs <canvas\|shots\|ai>` | 自备服务器 | 对着 `PLAY_URL` 的活服务器跑探索剧本，产出 `play-*.png`；需要 `dist/server.mjs --web` 与 `dev/fake-ai.mjs` 已在跑 |

端口纪律：17891–17894 归 e2e；**17896 是常驻的假 OpenAI 兼容端点**（`dev/fake-ai.mjs`，只在 e2e-behavior /
play / ux 脚本的 config 里被引用），**不许重启它，更不许在测试里启动任何本地模型 / GPU 服务**。
自己起探索服务器用 17895：`STORYDESK_WORKSPACE=<tmp>/ws STORYDESK_DATA=<tmp>/data node dist/server.mjs --web=17895`。

数据在哪儿：插件数据目录 `STORYDESK_DATA`（默认 `~/.zcode/storydesk`，放 `config.json`（接口密钥、
projectsRoot）与自定义数据）；工程默认建在 `<workspace>/storydesk/<英文 slug>/`（面板设置里可改根目录）。
已安装插件本体在 ZCode 插件缓存 `~/.zcode/cli/plugins/cache/storydesk-dev/storydesk/<版本>/`，
只有构建产物 + skills。

## 6. 五份「怎么加」食谱

1. **加一种积木类型**：`src/core/defaults.ts` 的 `DEFAULT_BLOCK_TYPES` 加一项（`id` 用 `custom_` 前缀留给
   用户自建的约定，内置类型给 `builtIn: true`）。若要新的行为类别，先扩 `core/types.ts` 的 `BlockKind`
   联合，再让导出端认识它：`core/markdown.ts`、`core/fountain.ts`、`core/csv.ts`（按 kind 分支）、
   必要时 `core/xlsx.ts`。测试：`core/fountain.test.ts` / `core/exports.test.ts` 各补一条「新类型按预期
   序列化」；`withDefaults` 的合并（`ui/state/state.ts`）让老用户自动拿到新内置类型，可在 `core/defaults`
   相关测试里断言。
2. **加一个 op**：`src/core/ops/index.ts` 的 `Op` 联合加成员 → 在对应家族文件（`scenes.ts` / `shots.ts` /
   `bible.ts` …）加 `export function <name>(o, index, ctx: OpContext)`（函数体开头解构 ctx；锚点用
   `ctx.anchorPos`，插入用 `ctx.insertAt`，摘要 push 进 `ctx.changes`）→ `applyOps` 的 switch 加一行分发。
   面板内存假服务 `src/ui/dev/mock.ts` 的 switch 同步补。测试：`src/core/ops.test.ts` 加用例，至少覆盖：
   成功路径 + `changes` 摘要、找不到目标时 `OpError` 的 1 起下标、宽严边界（如时长夹取）。
3. **加一个 MCP 工具**：`src/server/mcp.ts` 里 `server.registerTool(...)`，`inputSchema` 用 zod，
   `_meta: UI_META`（模型可见、带面板资源元数据）或 `APP_ONLY_META`（隐藏）。工具必须是 `api.ts` /
   `store.ts` 的薄壳——业务逻辑放 `api.ts` 的 `handle()` 新 `case`，或直接复用 `store.commit`。
   出错统一走 `toolError`。测试：`src/server/api.test.ts` 补 RPC 层用例；`node tools/smoke-stdio.mjs`
   作为端到端冒烟（工具列表会自动出现在 `tools/list`）。
4. **加一个 AI 技能**：`src/core/skills.ts` 的 `SKILLS` 加元数据（`output: 'ops' | 'report' | 'mixed'`）；
   `src/server/skills.ts` 加该技能的 prompt 构造与输出解析（ops 必须先过 `applyOps` 预校验），技能知识放
   `skills/storydesk/references/NN-xxx.md` 并登记进 `SKILL_KNOWLEDGE`；`src/server/mcp.ts` 里 `run_skill`
   的 description 技能列表同步补。测试：`src/server/skills.test.ts`（prompt 含上下文、解析拒绝坏输出、
   ops 预校验），技能元数据与知识文件清单的一致性也可在 `core` 测试里断言。
5. **加一个视图**：`src/ui/views/<NewView>.tsx`（外壳 `<div class="page">` + `page-head`）；
   `src/ui/state/state.ts` 的 `ViewId` 联合与 `VIEWS`（Dock 的底栏入口从这儿渲染，`label`/`short`/`icon`）
   各加一项；`src/ui/main.tsx` 的视图 switch 挂上；样式进新文件 `src/ui/styles/<view>.css` 并登记进
   `build.mjs` 的 `CSS_ORDER`——**窄屏 `@media (max-width: 760px)` 的覆盖规则必须写在串联顺序更靠后的
   文件里**（等特异度规则后者胜；现在最后一个文件是 `settings.css`，新视图的 media 规则应排在它之后或
   写进更晚加载的文件）。测试：把视图名加进 `dev/e2e-layout.mjs` 的 `VIEWS_FOR_SWEEP`（420/560 × 深浅色
   自动扫描溢出与可点性），跑 `npm test` 之外至少手动过一遍 `dev/play.mjs`。

## 7. 约定与坑

- **注释英文、界面文案简体中文**；文件名英文（CSS/截图名可带数字与中文，如 `layout-dialog-导出-*.png`）。
- **CSS 串联顺序即优先级**：`CSS_ORDER = tokens, base, chrome, canvas, nodes, views, assets, bible,
  settings`。没有构建器；同特异度规则靠「加载更晚」取胜，所以 media-query 覆盖必须放在更晚的文件里，
  移动 CSS 时先想这条。
- **`noUnusedLocals`**：解构了不用的变量、import 了不用的名字都算错。`npx tsc --noEmit -p .` 必须零输出。
- **仓库有 git**：但工作区可能带大量未提交改动；大改动前先看 `git status`，需要时打快照/备份
  （本仓库外已有 `../storydesk-backup/src-2026-12-20-pre-split`，是拆分前快照，不要动它）。
- **旧服务进程会回写 `project.json`**：服务进程在内存里持有启动时加载的代码；`npm run build` 之后旧进程
  仍是上一版的 `normalizeProject` / op 集合，面板下一次 `project.check` 同步就可能把新字段抹掉或覆盖新改动。
  `normalizeProject` 现在会保留不认识的字段（`keepUnknown`，防旧版误删新字段），但根本办法是构建后
  `npm run reload`（或 `node tools/reload.mjs --stop`）停掉 STALE 进程，再重开面板。
- **Bash 大块写入会截断**：超过约 8KB 的命令（heredoc 追加 CSS / 长脚本）会被截断，半截文件比没写更糟；
  用 Write 工具写临时文件，再用短脚本拼接。
- **MCP 工具文本也算输出**：`import_previz` 这类返回给人看的中文行要在 `tools/smoke-stdio.mjs` 里断言
  （例如 `sceneTitle` 自带「第 N 场」，外面不要再拼一个「第 」）。

### 附：拆分后的关键文件速查（行数为 2026-12 拆分完成时的大致值）

| 文件 | 行数 | 职责一句话 |
| --- | --- | --- |
| `src/core/ops/index.ts` | ~300 | op 类型 + `applyOps` 分发 + AI 草稿 id 重映射/别名 |
| `src/core/ops/shared.ts` | ~145 | `OpError`、输入类型、warnings、小工具、`OpContext` |
| `src/core/ops/{project,episodes,scenes,blocks,shots,bible,assets,layout}.ts` | 20–90 | 每个家族的 op 处理函数（`normalize.ts` 是输入规整） |
| `src/ui/state/store.ts` | ~180 | 状态 facade + 启动/开工程/syncNow/goTo |
| `src/ui/state/{state,history,pipeline,live,queue,config}.ts` | 50–115 | signals / undo 栈 / 提交队列与 seq / 打字会话 / commit 编排 / RPC 包装 |
| `src/ui/canvas/CanvasView.tsx` | ~430 | 画布舞台（手势/快捷键/命令桥）+ 文件夹 facade + NodeCard |
| `src/ui/canvas/{geometry,viewport,WireLayer,chrome}.tsx?` | 15–315 | 纯几何（带单测）/ 视口与放置 / 连线 / 节点壳与添加菜单 |
| `src/core/previz.ts`、`src/core/ops/previz.ts`、`src/server/previzTasks.ts` | 250 / 50 / 210 | 预演快照与过期、`set_previz`/`clear_previz`、持久化任务队列 |
| `src/ui/state/previz.ts`、`src/ui/components/Previz{Shared,Stage}.tsx`、`src/ui/nodes/PrevizNode.tsx` | 110 / 180 / 300 / 240 | 预演任务轮询与 handoff、首尾帧采用、大预演台弹窗、画布预演台卡片 |
| `src/ui/views/SettingsView.tsx` | ~70 | 自定义中心外壳（`.settings-nav` + 分区开关） |
| `src/ui/views/settings/*.tsx` | 50–200 | 每个分区一个文件 + `shared.tsx`（editCustom/NumInput/rand） |
| 仍未拆（刻意保持完整） | — | `src/server/api.ts`(652)/`store.ts`(522)/`skills.ts`(473)：内聚的 RPC 分发、磁盘层与技能执行，没有干净的缝就不硬切；`src/core/fountain.ts`(415)、`src/ui/nodes/SceneParts.tsx`(411)、`src/ui/views/dialogs.tsx`(408) 均在 ~450 线内 |

快照与导出落在**工程目录**旁（不是数据目录）：`<工程>/snapshots/<yyyyMMdd-HHmmss>-*.json`（整份工程拷贝）、
`<工程>/exports/`、`<工程>/assets/`、`<工程>/previz/<sceneId>/`（代理写的白模源文件与 `previz.json` 清单）；
`script.md` 每次保存重新生成。预演任务队列在数据目录 `previz-tasks.json`。
- **同一时刻只允许一个 agent 改源码**；测试（e2e/unit）可以并行跑，但 17891–17896 端口与假 AI 端点是共享资源。
- **`dist/` 不手改**；面板 HTML 是自包含单文件（CSS 内联、JS 内联），改 UI 一律走 `src/` + `npm run build`。
- **版本流**：ZCode 的 `plugins update` 只在版本号变化时才更新插件——因此 release 构建（裸 `node build.mjs`）
  自动 +1 并四处盖章；日常构建用 `npm run build`（`--no-bump --no-stage`），否则会意外升版本。
- **`src/core/` 保持无依赖**：不能出现 `import 'node:…'` 或 DOM 类型（`document`、`localStorage`）；画布的
  `geometry.ts` 额外要求无 signals / 无 store，方便 `geometry.test.ts` 在纯 Node 里跑。
- **拆分文件时保持公共面**：旧 import 路径（如 `../core/ops`、`./state/store`、`../canvas/CanvasView`）
  必须继续可用——用原路径做 facade re-export；新文件之间不许出现循环 import（唯一例外是
  `CanvasView.tsx ↔ src/ui/nodes/*` 这一**拆分前就存在**的相互引用，保持原样即可）。
- **本地先行 ≠ 随便覆盖**：任何「整份替换工程」的请求（快照恢复、素材删除）必须先 `whenSaved()` 排空
  打字会话与队列（`ui/state/queue.ts`），否则旧编辑会在替换后「复活」——`replaceCall` 已封装，别绕开。
