---
name: storydesk
description: 剧本分镜台（StoryDesk）——写剧本、拆分镜、管理人物地点设定与参考素材、处理白模预演任务时使用。用户的剧本在 ZCode 右侧「剧本分镜台」面板里，本技能通过 MCP 工具读写同一份工程：打开面板、读剧本、改剧本、拆分镜、补设定、导入素材、体检、导出、打快照、按预演台任务用 Blender 渲染白模并写回。触发词：剧本、分镜、分镜表、场次、镜头、台词、人物设定、故事架构、拆镜、片长预算、预演、预演台、白模。
metadata:
  author: Rafeal-Code
  version: "0.1.0"
license: MIT
---

# 剧本分镜台 · Agent 使用指南

## 它是什么

一个「剧本 → 分镜」工作台，装在 ZCode 右侧面板里。数据模型很小：

- **项目**：一个文件夹（默认在工作区下的 `storydesk/<英文名>/`，用户可在面板设置里改工程根目录），`project.json` 是唯一事实，旁边自动生成人类可读的 `script.md`、`assets/`（素材）、`exports/`（导出）、`snapshots/`（快照）。新建的工程自带 1 集 1 个空场。
- **集 → 场 → 积木块**：一场戏是一张卡，卡里每一行是一块「积木」：动作 / 环境 / 对白 / 转场 / 声音 / 音乐 / 歌词 / 字幕 / 镜头 / 便签（类型可由用户在面板里增改）。
- **镜头**：每场戏有一张分镜表，**一行 = 一段 AI 生成的视频**，有时长上限（预设 Wan2.2 5 秒、可灵 5/10 秒、Sora 20 秒……用户可改）。写入超上限的镜头**不报错**：照常保存、面板标红、`check_script` 报「镜头超时」，要靠 `split_shot` 拆。
- **设定库**：人物、地点（外形 / 服装 / 性格 / 说话方式 / 氛围），靠它们保持前后一致。
- **素材库**：参考图 / 视频 / 音频 / 文本，导入时复制进项目并改成英文文件名。

## 第一条规则：用户在面板里看着

面板和工具连的是同一个服务进程。你每次改工程，面板 **1 秒内自动刷新**，所以：

- 改之前先用 `read_script` / `get_overview` 读一遍，别凭记忆改。
- 一次只做用户要求的那件事；成批重写前先说明要改什么。
- 用户可能正在面板里打字。你的改动是「操作（op）」而不是整份覆盖，不会冲掉对方的输入；但**不要**整份替换工程。
- 大改动前打一个 `snapshot`，出问题能 `restore_snapshot`。

## 打开与新建工程

- **已有工程**：`open_board`（`path` 给 `project.json` 或它的文件夹；不给则沿用上次打开的）。它只能打开**已存在**的工程——路径不存在会报「打不开工程文件」。
- **新建工程**：agent 工具没有「新建」。让用户在面板里点「新建工程」，工程建好后 `open_board` 打开它（新工程自带一个空场，可以直接往里写，用不上就删掉）。

## 工具速查

| 要做的事 | 工具 | 关键参数 |
| --- | --- | --- |
| 打开右侧面板 / 切换工程 | `open_board` | `path?`（project.json 或其文件夹）、`episodeIndex?` |
| 看全貌（集/场/镜头、人物、地点、素材、缺失项、时长设置；每场的 `shots` 带镜头 id） | `get_overview` | — |
| 读用户当前选中的镜头（只读，不修改剧本） | `get_selected_shot` | `viewId?`（仅 ambiguous 后用户明确指定） |
| 给当前镜头生成修改提案（默认，不需要 Key） | `propose_shot_change` | `changes`（字段→新值）、`shotId?`、`baseRevision?`、`summary?` |
| 读剧本 | `read_script` | `episodeIndex?`、`sceneNo?`（都从 1 起） |
| 改剧本（场、积木块、集、项目信息） | `edit_script` | `ops` |
| 改分镜（镜头的景别/运镜/画面/时长/台词…） | `edit_storyboard` | `ops` |
| 改设定（人物、地点） | `edit_bible` | `ops` |
| 把文件收进素材库 | `import_assets` | `paths`（绝对路径） |
| 调用内置 AI 技能 | `run_skill` | `skill`、`instruction?`、`episodeIndex?`、`sceneNo?`、`apply?` |
| 快速体检（19 条规则，按错误/警告/信息分档） | `check_script` | `episodeIndex?` |
| 导出 | `export_project` | `formats`：`markdown` / `fountain` / `csv` / `xlsx` / `pipeline` |
| 快照 | `snapshot` / `list_snapshots` / `restore_snapshot` | `note?` / — / `id` |
| 读取白模预演任务（预演台卡片发出） | `previz_requests` | `includeFinished?` |
| 更新预演任务进度 / 报失败 | `update_previz_request` | `id`、`shotId?`、`status?`、`message?`、`error?` |
| 把渲染好的白模预演写回工程 | `import_previz` | `manifestPath`（`previz/<sceneId>/previz.json`） |

**当前选中镜头（这一镜）**：用户问「我选的哪镜」「这一镜有首帧吗」等指代画布当前选择的问题时，先调 `get_selected_shot`（只读）。不要用 `read_script` / `get_overview` 猜，也不要把「能读剧本」当作「能读到选中镜头」。它返回工程、集、场、镜头 ID、显示镜号、修订号、镜头字段、首帧/尾帧摘要和已选版本摘要；`selected:false` 时请用户先在分镜卡点选一镜，`ambiguous:true` 时让用户明确要哪一个，多个 ZCode 任务各有自己的会话与选中镜头。此工具不改剧本。

**给这一镜提修改提案（默认路径，不需要自配 API Key）**：用户说「改成慢推，再出一版」「这一镜时长改成 3 秒」「换某某当首帧」等针对当前镜头的要求时：

1. 先 `get_selected_shot` 读取最新内容、`revision` 和 `shotId`（用户没选镜就请用户先点选，不要猜）。
2. 调用 `propose_shot_change`：`shotId` 用刚读到的，`baseRevision` 传刚读到的 `revision`，`changes` 只写确实要改的字段（`movement` / `size` / `angle` / `duration` / `visual` / `dialogue` / `sfx` / `music` / `transition` / `prompt` / `negative` / `notes` / `firstFrame` / `lastFrame` / `refs`），再给一句 `summary`。
3. 工具只生成会话里的结构化提案并显示在面板，不改工程、不写回分镜、不启动生成/GPU、不需要任何 Key；**不要同时用 `edit_storyboard` 直接改这一镜，也不要调用 `run_skill`**。
4. 告诉用户提案已显示在右侧「当前镜头」面板：可核对「旧值 → 新值」和本次送出的首帧、时长、画幅、最终提示词；默认「仅本次」（不改原分镜），也可切「写回分镜」（可撤销）或「忽略」。等用户自己点，不要替用户点。
5. 「再出一版」目前只做到提案：不启动生成、不改原稿；如果用户要的是调整画面/运镜/提示词，把相应字段放进 `changes`（例如运镜 `缓慢推近`、必要时重写 `prompt`）。若工具返回 `stale`（你读取后镜头或工程被改动），重新 `get_selected_shot` 后按最新值再提案，**不要沿用旧值**。

**id 从哪来、怎么用**：`read_script` 的返回里有集 / 场 / 块的 id（`<!--ep_…-->`、`<!--sc_…-->`、`<!--b_…-->`）；人物 / 地点 / 素材的 id 在 `get_overview` 里，**每个场的 `shots` 数组也带镜头的 `id` / 镜号 / 时长**，用户在面板里建的镜头直接从那里拿。**改已有内容必须带这些 id**。另一处镜头 id 来源：`check_script` 问题详情的 `shotId` 字段。

新建内容时 `id` 可以自己起（`b_opening`、`shot-1` 都行）：保存时会换成规范 id，并把「你起的名字 → 真实 id」告诉你；之后两种写法都能用，同一批操作里前后也要一致。三个容易踩的坑：

1. `refs` / `cast` / `firstFrame` / `lastFrame` 只认已存在的 **id**（素材 `a_…`、人物 `c_…`、地点 `l_…`）。传文件路径或名字**不会报错，但会被忽略**——返回的 `warnings` 会明确列出每一个被忽略的值；先 `import_assets` 收进素材库、从返回或 `get_overview` 拿到 id 再挂。
2. 同一批操作里，`upsert_character` 要放在引用它的对白块**前面**；人物还没入库时，`speaker` 直接写名字（入库后自动关联），不要自造 `c_…` 当引用。
3. `split_shot` 拆出的后半镜是**新 id**——返回文本里直接给出（`后半段镜头 id：sh_…`），`ids` 映射里也有（前半镜 id → 后半镜 id），不用重新读。

## 操作（op）词汇表

所有改动都是一组 op，服务端按顺序原子应用；任何一个失败则整批不生效。

```
项目    set_project {patch: title?, logline?, genre?, format?}      set_settings {patch}
集      add_episode {afterId?, episode?:{id?, title?, synopsis?, hook?}}
        update_episode {id, patch}      remove_episode {id}
场      add_scene {episodeId, afterSceneId?, scene:{id?, title?, setting?("内"|"外"|"内外"), locationId?|locationText?, time?, tag?, synopsis?, cast?:[], refs?:[], blocks?:[]}}
        update_scene {id, patch}        move_scene {id, episodeId?, afterSceneId?}   remove_scene {id}
积木    add_block {sceneId, afterBlockId?, block:{id?, type, text, speaker?, aside?, note?}}
        update_block {id, patch}        move_block {id, toSceneId?, afterBlockId?}   remove_block {id}
镜头    add_shot {sceneId, afterShotId?, shot:{id?, duration, visual, size?, angle?, movement?, transition?, dialogue?, sfx?, music?, prompt?, negative?, notes?, status?, refs?:[], firstFrame?, lastFrame?}}
        update_shot {id, patch}         move_shot {id, toSceneId?, afterShotId?}    remove_shot {id}
        split_shot {id, atSeconds}（拆分点须在 0.5 到「时长-0.5」秒之间）
设定    upsert_character {character:{id?, name, aliases?, look?, wardrobe?, personality?, voice?, refs?}}   remove_character {id}
        upsert_location  {location:{id?, name, look?, mood?, refs?}}                            remove_location {id}
素材    update_asset {id, patch: label?|tags?}      remove_asset {id}
画布    set_layout {episodeId, nodes?:{"<kind>:<id>":{x, y, w?, h?}}, viewport?}
预演    set_previz {sceneId, previz}      clear_previz {sceneId}
```

**位置约定**：`afterXxxId` 省略 = 放到最后；`null` = 放到最前；给 id = 放在那个 id 之后。
**时长**：镜头 `duration` 自动夹到 0.5–600 秒；超过项目的单镜上限（`get_overview` 的 `settings.maxShotSeconds`）不拦截、照常保存，超了就 `split_shot` 或压缩画面。

积木块 `type` 用英文 id（`action` `environment` `dialogue` `transition` `sound` `music` `lyric` `super` `shot` `note`，以及用户在「自定义中心」里加的类型——`get_overview` 里能看到）。对白块的 `speaker` 可以是人物 id、设定库里的名字或别名（会自动对上）；都不是时当作自由文字标签。`aside` 是括号里的情绪提示（「压低声音」）。

## 内置 AI 技能（`run_skill` · 使用自配 API）

**这是可选的「使用自配 API」路径**：需要用户先在面板「设置与自定义 → AI 服务（使用自配 API）」里配好接口和 Key（智谱 GLM / DeepSeek / 自定义 OpenAI 兼容接口 / 本地 Ollama）。创作台顶部可在「ZCode 对话（默认 · 不用 Key）」和「使用自配 API」之间随时切换：默认模式下创作台按钮只会生成一段指令，由用户复制到右下角对话发给你——这时你直接按参考资料用 `read_*` / `edit_*` / `propose_shot_change` 完成，**不要调 `run_skill`**；只有用户切到「使用自配 API」并让创作台调用，或明确要求用自配 API 时才用 `run_skill`。日常给这一镜提修改默认用 `propose_shot_change`（原生对话直接推理，不需要 Key，也不自动回退到这里）。没配时 `run_skill` 会返回明确的错误——这时**由你自己按下面的参考资料来做**，不要反复重试，也不要因此改用别的外部接口。

| skill | 用途 | 目标 | `instruction` | 产出 |
| --- | --- | --- | --- | --- |
| `normalize` | 把大纲/草稿/纯文本整理成规范积木 | 集 | **必填**：原文 | ops |
| `architect` | 按结构框架搭出本集场景骨架 | 集 | 可选：一句话故事 | ops |
| `short_drama` | 短剧规划 / 扩写（黄金 3 秒、情绪锚点、结尾卡点） | 集 | 可选 | ops |
| `scene_doctor` | 诊断一场戏并给出重写 | **场** | 可选 | 报告 + ops |
| `breakdown` | 把一场戏拆成镜头 | **场** | 可选 | ops |
| `prompt_writer` | 给每个镜头写视频生成提示词 | **场** | 可选 | ops |
| `bible` | 从剧本提取人物与地点进设定库 | 集 | 可选 | ops |
| `budget` | 时长预算与调整建议 | 集 | 可选 | 报告 |
| `mv_mapper` | 歌词 → 画面节拍 → 镜头 | 集 | **必填**：歌词 | ops |
| `audit` | 32 条标准深度体检 | 集 | 可选 | 报告 |
| `clip_review` | 成片问题对照镜头表定位返工 | **场** | **必填**：你观察到的成片问题 | 报告 |
| `pack` | 分集打包：排期、镜头数、缺失参考 | 整个项目 | 可选 | 报告 |

`episodeIndex` / `sceneNo` 都从 1 起，不带 `episodeIndex` 默认第一集；**目标为「场」的技能必须带 `sceneNo`，不带会退回整集**。`apply` 默认 false：技能结果先回到对话里（`summary` + `ops`），你看过、向用户说清楚之后再决定是否用 `edit_*` 应用，或让用户在面板里点「应用」。`apply: true` 会直接写入工程。

## 参考资料（按需读，别一次全读）

都在本技能目录的 `references/` 下：

- `01-screenplay-blocks.md` —— 积木类型表、中文分场规范、美式格式、Fountain 语法、对白与场景硬规则。**写/改剧本、规范化文本之前读。**
- `02-story-frameworks.md` —— 三幕式、Save the Cat、英雄之旅、故事圈、短剧节奏、MV 段落映射。**搭结构、规划集数之前读。**
- `03-lint-checklist.md` —— 32 条体检标准。**用户要你评审剧本时读。**
- `04-shot-language.md` —— 景别、角度、运镜、焦段、连续性、覆盖模式、分镜表列结构。**拆分镜、改镜头之前读。**
- `05-ai-video-practice.md` —— 各模型单条时长上限、拆镜规则、时间码提示词、跨镜头一致性、时长预算。**拆分镜、写提示词、估算片长之前读。**

拆镜时的硬约束（来自 05）：每个镜头不超过项目的单镜上限（`get_overview` 的 `settings.maxShotSeconds`，默认 5 秒）；台词按语速估算（`settings.speechRate`，默认 4 字/秒，另有句间停顿），说不完就拆或删；一个镜头只讲一个视觉节拍；人物 / 地点的参考要挂到镜头 `refs` 上（只认 id，见上面的坑 1）。

## 常见任务的推荐路径

**「帮我把这场戏拆成分镜」**
1. `read_script`（指定集和场）→ 读 `04`、`05` 的相关小节。
2. 自己拆或 `run_skill breakdown`（记得带 `sceneNo`；默认只生成）。
3. 把结果讲给用户：几镜、各几秒、总时长；用户同意后 `edit_storyboard` 应用。
4. `check_script` 确认没有超时镜头。

**「让第 2 场的节奏紧凑一点」**
1. `read_script` 看这一场 → `run_skill scene_doctor` 或按 `03` 自己诊断。
2. 先说诊断，再给改法；用 `update_block` / `remove_block` / `add_block` 小步改，别整场重写。
3. 面板会实时刷新，提醒用户看一眼；不满意 Ctrl+Z 或 `snapshot` 回退。

**「我导入的参考图够不够」**
1. `get_overview` 看素材清单和缺失项（哪些人物 / 镜头没有参考）。
2. 给出缺什么、建议什么角度和光线；用户把文件放进文件夹后用 `import_assets` 收进来（返回里有每个素材的 id），再挂到人物 / 镜头的 `refs`。

**「导出给我看」**
`export_project`，人类可读优先：`markdown` + `csv` + `xlsx`；要进生成流程再加 `pipeline`。文件在项目的 `exports/` 里，返回里有**完整路径**，原样告诉用户。

## 白模预演（预演台）

预演台是画布上的一张卡片（`previz:<n>`），由用户把某一场的**分镜表卡 / 场次卡连到它**来绑定场次。用户在卡片或预演台面板点「生成 / 重新生成」后，面板会创建预演任务并给你发指令（可能通过宿主直接发进对话，也可能是用户粘贴给你的）。处理流程：

1. `previz_requests` 读取排队 / 处理中的任务（带场次简介、每镜镜号、时长、景别、角度、运镜、画面描述、参考）。没有任务就不用做。
2. `update_previz_request {id, status: "active"}` 认领；处理某镜时用 `{id, shotId, status: "working", message: "正在渲染 2-1"}` 报进度；失败用 `{id, shotId, status: "failed", error: "原因"}`。
3. **同场共用一套白模空间**：综合场次 / 地点描述与全部镜头描述，在 Blender 里搭一次白模（体块、道具、地面），每个镜头只按自己的描述做该镜的机位运动与人物调度；白模只提供空间 / 运动参考，不做材质、表情和复杂物理。
4. 按 `blender` 技能的流程操作 Blender。输出写到工程目录（`project.json` 所在文件夹）的 `previz/<sceneId>/`：每镜首帧 / 尾帧 PNG（建议 1280×720）、预演视频 MP4（建议 960×540 / 24fps，时长取镜头 `duration`），以及建模脚本、`.blend`、清单 `previz.json`。不要删除旧文件之外的用户文件。
5. 每完成一镜就写清单并 `import_previz(manifestPath)` 写回（卡片逐镜点亮）；清单可以只含这次完成的镜头，会按 `shotId` 合并进 `scene.previz.shots`：

```json
{
  "schema": "storydesk.previz@1",
  "projectId": "p_…（当前工程 id，必须一致）",
  "sceneId": "sc_…",
  "episodeId": "ep_…（可选）",
  "fps": 24,
  "resolution": [960, 540],
  "keyframeResolution": [1280, 720],
  "blockout": { "kind": "procedural-white-model", "script": "build.py", "blend": "scene.blend", "scale": "meters", "upAxis": "Z" },
  "notes": "白模预演只提供空间与时序参考",
  "shots": [{
    "shotId": "sh_…",
    "firstFrame": "shot_x_first.png",
    "lastFrame": "shot_x_last.png",
    "video": "shot_x_previz.mp4",
    "lens": 28,
    "actors": [{ "characterId": "c_…（可选）", "name": "小满", "proxy": "ProxyXiaoman" }],
    "cameraKeys": [{ "frame": 1, "position": [1.0, -11.3, 8.7] }],
    "targetKeys": [{ "frame": 1, "position": [0, 0, 10.8] }]
  }]
}
```

- 文件路径写**相对清单目录**的文件名；`import_previz` 会把 png / mp4 复制进素材库（标签「预演」），把镜头条目合并进 `scene.previz`（同时记录当前镜头字段快照与源路径），并自动把对应任务的镜头标成完成。
- 未知 / 已删除的 shotId 会被跳过并在结果里告警；清单引用的文件缺失、类型不对、schema / 工程 / 场次不符会直接报错且不写入。
- **不要**替用户把首尾帧写回镜头（`update_shot` 的 `firstFrame` / `lastFrame`）：那是在预演台面板里由用户点「用首帧 / 用尾帧 / 首尾帧都用」并确认覆盖才做的。

## 别做的事

- 不要启动任何本地模型 / ComfyUI / Ollama 来「帮忙」——AI 接口由用户自己配置。
- 不要把 API Key 写进工程或对话；它只存在用户本机配置里。
- 不要整份覆盖工程；不要删除用户没让你删的场次、素材。
- 不要在没有读剧本的情况下凭空写台词。
- 用户要求修改当前这一镜时，不要跳过 `propose_shot_change` 直接用 `edit_storyboard` 改；也不要把原生对话的提案偷偷改成 `run_skill`（自配 API）。接受提案本身不会启动生成。
