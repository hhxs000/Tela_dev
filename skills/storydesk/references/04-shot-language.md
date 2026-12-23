# 镜头语言与分镜表规范（Shot Language）

> 用途：定义分镜类 skill 的镜头词汇（景别/角度/运镜，中英对照）、镜头语言组合规则、连续性规则、节奏基准与标准分镜表列结构。分镜表每行 = 一个 AI 生成的 clip。

## 1. 镜头三要素
一个可复现的镜头描述 = **景别 + 角度 + 运镜**（三者缺一不可，也是提示词的核心骨架）。

## 2. 景别 Shot Sizes
| 缩写 | 英文 | 中文 | 画面范围 | 主要用途 |
|---|---|---|---|---|
| ELS | Extreme Long Shot | 大远景/远景 | 主体极小，环境主导 | 定场、空间关系、氛围 |
| LS | Long Shot / Wide | 全景 | 人物全身 | 人物-环境关系、形体动作 |
| FS | Full Shot | 中全景 | 头到脚贴切 | 动作展示、舞蹈位 |
| MS | Medium Shot | 中景 | 膝/腰以上 | 对话主力景别 |
| MCU | Medium Close-Up | 中近景 | 胸以上 | 情绪+对话平衡 |
| CU | Close-Up | 近景/特写 | 面部 | 表情、张力 |
| ECU | Extreme Close-Up | 大特写 | 局部（眼/手/道具） | 细节、质感、伏笔 |

## 3. 角度 Angles
| 缩写 | 英文 | 中文 | 效果 |
|---|---|---|---|
| HA | High Angle | 俯拍 | 压弱主体 |
| LA | Low Angle | 仰拍 | 压强主体 |
| EL | Eye Level | 平拍 | 客观中性 |
| OTS | Over-the-Shoulder | 过肩 | 对话覆盖、带入感 |
| POV | Point of View | 主观镜头 | 代入角色视线 |
| BEV | Bird's-Eye View | 顶视/上帝视角 | 全局、宿命感 |
| DA | Dutch Angle | 倾斜/斜角 | 不安、失控 |

## 4. 运镜 Movements
| 英文 | 中文 | 说明 |
|---|---|---|
| Pan | 摇（左右） | 机位固定转左右 |
| Tilt | 俯仰摇 | 机位固定上下转 |
| Dolly In / Out | 推 / 拉 | 机位靠近/远离主体 |
| Truck / Track | 横移 | 平行移动 |
| Pedestal / Boom | 升 / 降 | 垂直移动 |
| Follow / Tracking | 跟拍 | 与主体同步（短剧最常用） |
| Handheld | 手持 | 呼吸感、纪实 |
| Steadicam | 稳定器 | 平滑跟随 |
| Crane / Jib | 摇臂 | 大幅度升降移动 |
| Zoom In / Out | 变焦推/拉 | 压缩空间，急推制造冲击 |
| Rack Focus | 变焦点/移焦 | 前后景焦点切换（引导注意） |
| Whip Pan | 甩镜 | 快速横摇，转场用 |
| Orbit / Arc | 环绕 | 围主体弧线移动 |
| Drone / Aerial | 航拍 | 大场面揭示 |
| Static / Locked | 固定机位 | 稳定叙事（AI 生成默认推荐） |

## 5. 焦段语言（写提示词用）
- 广角 24–35mm：环境量大、畸变张力、空间感（全景/动作）。
- 标准 35–50mm：中性、自然（对话、叙事默认）。
- 长焦 85mm+：空间压缩、背景虚化、心理距离（近景/特写； racks）。
- 微距：ECU 质感（道具、眼睛、文字特写）。
- 写法示例：`85mm 长焦近景，浅景深`；`24mm 广角全景，深景深`。

## 6. 连续性规则（连续性）
1. 180° 轴线：对话双方之间 imaginary 轴线，机位只在同一侧；越轴须用中转镜（中性视/推近/特写）。
2. 30° 规则：同主体相邻机位至少变化 30° 或换景别，避免跳切感。
3. 视线匹配：A 看向画外 → 下一镜 B 的视线方向与 A 相对；高低位差要体现在俯仰上。
4. 动作接动作：跨镜延续同一动作，切点在动作中段，两个机位各自完整拍到该动作段。
5. 屏幕方向：角色移动方向与视线方向跨镜保持一致（向右走出镜，下一镜仍向右）。
6. AI 附加约束：相邻 clip 的首帧/尾帧要衔接（见 05 号参考）；换景别时保持服装/道具/光线与参考图一致。

## 7. 覆盖模式 Coverage
- 基本对话覆盖：主镜 master（全景，收录整段）+ 过肩 singles（正反打）+ 关键反应/插入特写。
- 正反打 shot-reverse-shot：A/B 交替，视线相对，默认过肩或单人近景。
- 插入镜头 insert：道具/文字/动作细节特写，用于补节奏与信息。
- 动作场景：全景定空间 → 中景跟拍 → 特写冲击点，三者交替。

## 8. 节奏基准（ASL 平均镜头长度）
- 电影长片 ASL 约 5–10 秒；对话段落可快至 ~2 秒/镜；动作片更快。
- AI 视频基准：**3–8 秒/镜**（受模型时长上限约束，见 05 号参考）；短剧竖屏偏快（1–3 秒/镜的卡点段允许）。
- 节奏曲线：铺垫段长镜（5–8 秒），高潮段短镜（2–3 秒）， MV 副歌 2–3 秒/镜。

## 9. 标准分镜表列结构（每行 = 1 个 AI clip）
| 列 | 一行定义 |
|---|---|
| 镜号 | 全片唯一镜头编号（场次+序号，如 `03-07`），供剪辑与返修定位 |
| 时长 | 秒数，≤ 所选模型单 clip 上限，且 ≥ 台词秒数+0.5 |
| 景别 | §2 枚举之一（ELS/LS/FS/MS/MCU/CU/ECU 或 中文） |
| 角度 | §3 枚举之一（HA/LA/EL/OTS/POV/BEV/DA） |
| 运镜 | §4 枚举之一 + 方向/速度（如 `推入 快速`）；一个 clip 只允许一种运镜 |
| 画面 | 主体+动作+环境的一句话可视描述（只写可拍可见可听） |
| 台词/旁白 | 挂接的对白/歌词/旁白文本与人物名（中文 ≈4 字/秒） |
| 音效 | 环境音/动作音效（雨声、开门、脚步） |
| 音乐 | BGM 起止点或段落（副歌、卡点），可带 bpm |
| 转场 | 与下一镜的连接：硬切/叠化/白闪/甩切等（§枚举同 01 号参考） |
| 参考图 | 人物/场景/道具参考图 id 列表（一致性锚点） |
| 首帧/尾帧 | 首帧输入图与期望尾帧图（或描述），用于 clip 链接 |
| 提示词 | 由 shot-prompt skill 生成的最终提示词 id/文本（模板见 05 号参考） |
| 状态 | 待生成 / 生成中 / 待审 / 通过 / 返修 |
| 备注 | 返修原因、seed、版本、特殊要求 |

## 来源
- https://zhuanlan.zhihu.com/p/558557993
- https://wiki.ksvg.com.cn/09-camera-motion-cinematic-language/01-shot-types
- https://blog.csdn.net/qq_41176800/details/126434104
- https://www.jxxy.net/ai/articles/ai-video-camera-movement-dictionary
- https://ktools.top/categories
- https://arxiv.org/pdf/2509.26555
- https://imagesociale.fr/wp-content/uploads/Bordwell-_TheWayHollywoodTellsIt.pdf
- https://lup.lub.lu.se/luur/download?func=downloadFile&recordOId=1327791&fileOId=1327792
- https://gk.jyc.edu.cn/__local/D/0A/61/7C82F8028C650F646FA0E988F99_388ECD09_84C024.pdf
- http://word.baidu.com/view/d08c7d8255e79b89680203d8ce2f0066f4336447.html
- https://www.zhihu.com/question/27420277
