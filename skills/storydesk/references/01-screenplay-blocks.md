# 剧本元素与积木块规范（Screenplay Blocks）

> 用途：定义剧本层 10 种积木块的字段、中文分场与美式剧本的书写规范、Fountain/FDX 映射、对白与场景写作硬规则。剧本类 skill 必须按本文件产出与校验。

## 1. 场次节点与积木块
- 场景节点（画布上的分组容器）承载场次元数据：`场号`、`内/外`（INT. / EXT. / 内 / 外 / I-E）、`地点`、`时间`（日/夜/晨/黄昏/雨夜…）、`出场人物`、`标签`（现实/闪回/梦境/回忆）。
- 场次内部是 10 种积木块（§2）。块是最小可编辑单元；分镜表（见 04/05 号参考）由块半自动推导。
- 每块有稳定 `id`；对白块的 `character` 引用人物库条目（姓名 + extension），不存裸字符串。

## 2. 积木块类型表
| 块 | 英文 | 必填字段 | 可选字段 | Fountain 映射 | FDX Type | 建议显示色 | →分镜 |
|---|---|---|---|---|---|---|---|
| 动作 | action | text | 居中对齐 | Action（`!` 强制） | Action | 白 | 可拆为多个 shot |
| 环境 | environment | text | 光线/天气/年代 tag | Action（`!` 强制） | Action | 青灰 | 生成场景参考图 |
| 对白 | dialogue | character, text | extension（V.O./O.S./画外音）， parenthetical, dual 标记 | Character + Dialogue (+ Parenthetical) | Character / Dialogue / Parenthetical | 黄 | 口型/配音镜头 |
| 转场 | transition | kind | 目标场景 | Transition（`>` 强制） | Transition | 橙 | 两 shot 的连接点 |
| 声音 | sound | text | 起止点 | Action | Action | 蓝 | 音效轨 |
| 音乐 | music | text | bpm / 起止点 | Action | Action | 紫 | 音乐轨 |
| 歌词 | lyric | text | song_ref | Lyric（`~` 前缀） | General | 粉 | 唱段镜头 |
| 字卡 | super | text, kind | duration | 居中 `>…<` 或 `.标题`（强制场景） | General | 深青 | 独立镜头或叠印 |
| 镜头 | shot | text（景别+角度+运镜+方向） | shot_no | `.…` 强制场景 或 Action | Shot | 棕 | 直接 = 1 个分镜 |
| 备注 | note | text | resolved 标记 | `[[…]]` | General | 灰框 | 不导出 |

枚举约束：
- `转场.kind` ∈ {硬切 CUT, 黑场 FADE IN/FADE OUT, 白闪 FLASH, 叠化 DISSOLVE, 闪切 SMASH CUT, 匹配剪辑 MATCH CUT}。
- `字卡.kind` ∈ {片名, 章节名, 地点字幕, 时间字幕, 花字, 台词字幕}。
- `对白.extension`：V.O. = 画外音（叙述/内心，不在场景声场内）；O.S. = 离场声源（在场景空间内但不在画面中）。
- 双人对白：第二个人物块标 `dual`（Fountain 用 `^`），渲染为左右分栏。

## 3. 中文分场剧本书写规范
场次标题行格式：`第X场 场号 内/外 地点 时间（日/夜）`，随后列 `人物：A、B、C`。
- 动作/画面行以 `△` 开头：`△林小满推门而入，浑身湿透。`
- 对白格式：`人物名（括注）：台词`；画外音标 `(V.O.)` 或 `（画外音）`。
- 音乐/配乐行以 `♪` 开头：`♪紧张弦乐起`。音效可直接写进 `△` 行或单独标注。
- 字卡用 `【字卡：…】`；备注用 `//` 或 `（备注：…）`。
- 短剧惯例（见 02 号参考）：单集 ≤3 个有台词人物；每集结尾停在钩子上，不写"第N集完"。
- 导出 Fountain 时：`△` 行 → Action；`♪` 行 → Action 或 Lyric；`【字卡】` → 强制场景或居中文本。

## 4. 美式剧本格式（US Spec）
- 字体 Courier 12pt；页边距：左 1.5 英寸（装订）、右 1 英寸、上下约 1 英寸；1 页 ≈ 1 分钟片长。
- 行业通用缩进（自页面左缘）：对白约 2.5"、括注约 3.1"、人物名约 3.7"；转场右对齐。
- 场景标题：`INT. WAREHOUSE - NIGHT`（大写，INT/EXT + 地点 + 时间）；场景号以 `#1A#` 附在行尾（拍摄剧本才加）。
- 人物 cue 全大写独占一行；紧随其后的行是台词；括注 `(quietly)` 夹在人物与台词之间，克制使用。
- 转场大写以 `TO:` 结尾（`CUT TO:`）；现代规范默认硬切不标注，仅标注非硬切（SMASH CUT TO:、DISSOLVE TO:）。
- 蒙太奇/系列镜头：场景标题写 `MONTAGE` 或 `SERIES OF SHOTS`，内部用字母/短段落列举；平行剪辑用 `INTERCUT WITH:`。
- 闪回：场景标题 `INT. … - DAY (FLASHBACK)` 或 `BEGIN FLASHBACK:` / `END FLASHBACK:` 配对。

## 5. Fountain 语法要点（导出/导入共用）
- 场景标题：以 `INT/EXT/EST/INT./EXT/I/E` 开头（大小写不敏感）；任意行可用前导 `.` 强制（`.SNIPER POV`）。
- 动作：其余普通段落即 Action；大写段被误判人物时用 `!` 强制。
- 人物：全大写行 + 后随台词；小写/中文名用 `@` 强制（`@林小满`）。
- 括注：`(...)` 紧跟人物或台词后。
- 双对白：第二个人物行尾加 `^`。
- 歌词：`~` 前缀；转场：大写以 `TO:` 结尾，或 `>` 强制任意转场词。
- 居中：`> THE END <`；分页：单独一行 `===`。
- 注释：`[[备注]]`；弃稿区（boneyard）：`/* … */` 整段忽略。
- 结构（不打印进正文）：Section `#`/`##`/`###`（幕/序列/场）；大纲 `=` 单行。
- 强调：`*斜体*`、`**粗体**`、`_下划线_`。
- 容错规则：解析不了的文本一律按 Action 处理，不丢弃。

## 6. FDX 元素名（Final Draft XML）
`<Paragraph Type="…">` 的标准 Type 值：`Scene Heading`、`Action`、`Character`、`Parenthetical`、`Dialogue`、`Transition`，扩展类型 `Shot`、`General`（字卡/歌词/备注等归入 General）。导入 FDX 时按此映射回积木块；未知 Type 落为 Action 并加备注。

## 7. 对白与场景写作硬规则（供 AI 评审执行）
1. 潜台词：人物不直接说出真实目的与情感；台词与内心意图之间必须有落差（"我想让你走" vs "门没锁"）。
2. 禁 on-the-nose：不得把情绪+情节一次说破（"我现在很生气，因为你背叛了我"）。
3. 迟进早出：跳过寒暄/告别，从冲突已进行处进入，在反应最高点切出。
4. 场景三要素：目标 → 冲突 → 转折（价值正负翻转）；无转折的场景删掉或合并。
5. 只写可拍可见可听：不写内心活动、背景解释、评价性形容词（"愤怒地""美丽的"）；心理必须外化为动作/对白/表情。
6. 声音差异化：为每个主要人物建档（句长、词汇量、口头禅、语速）；连续问答超过 6 轮须插入节拍/动作。
7. 简洁：动作段 ≤4 行或 ≤120 字；一段动作 = 一个可拍事件。
8. 括注克制：只写必要的表演方式，不堆语气副词。
9. 对白时长预算：中文 ≈ 4 字/秒；单条对白（含气口）须适配目标镜头时长 3–8 秒（见 05 号参考）。
10. 环境信息按需给出：禁止开场堆设定；世界观细节在首次相关动作出现时才写入 environment 块。

## 来源
- https://fountain.io/syntax/
- https://www.plotmuse.com/blog/fdx-file-format
- https://dramatify.com/blog/american-screenwriting-standard.html
- https://www.finaldraft.com/downloads/manuals/fd13-user-guide-win-exported.pdf
- https://screenwriting.io/
- https://github.com/0xsline/short-drama
- https://jorahkai.com/wp-content/uploads/2016/12/robert-mckee-story.pdf
- https://www.rwwny.org/wp-content/uploads/2016/07/robert-mckee-story-part3.pdf
