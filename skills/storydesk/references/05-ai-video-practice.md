# AI 视频分镜实战（AI Video Practice）

> 用途：模型时长上限、拆镜规则、提示词模板、跨 clip 一致性、时长预算与成片审查。所有"生成镜头"类 skill 以本文件为操作规范；模型上限表存为可编辑配置，不硬编码。

## 1. 模型单 clip 时长上限表（2026-12 快照）
| 模型 | 单 clip 时长 | 分辨率/帧率/音频 | 来源 |
|---|---|---|---|
| Wan 2.2 TI2V-5B（开源） | 5 秒 | 720p@24（1280×704），无声；单卡 4090 约 9 分钟/条 | github.com/Wan-Video/Wan2.2 |
| Wan 2.2 A14B / S2V / Animate | 480p & 720p；S2V 音频驱动；Animate 人物动作替换 | 同仓库 | github.com/Wan-Video/Wan2.2 |
| Wan 2.5（API preview） | 5 或 10 秒 | 480/720/1080p，一步生成带声 | atlascloud.ai/models/alibaba/wan-2.5 |
| Wan 3.0 / HappyWan（API） | 2–30 秒 / 2–45 秒 | 最高 1080p / 4K | docs.dev.runwayml.com/guides/models |
| Kling 2.5 Turbo | **5 或 10 秒** | — | docs.dev.runwayml.com/guides/models |
| Kling 3.0 / 4.0 / 4.5 | 3–15 / 3–30 / 3–45 秒 | 最高 1080p；4.5 原生音频 | docs.dev.runwayml.com/guides/models |
| Veo 3 / 3.1 | 5–8 秒 | 720p/1080p（3.1 加 4K）@24fps，原生音频 | fal.ai/models/fal-ai/veo3/fast |
| Gemini Omni Flash（Veo 后继） | 3–15 秒 | 原生音频，多轮续生成 | ai.google.dev/gemini-api/docs/video |
| MiniMax H3 / H3 Max | 5–15 秒（部分渠道 2–15 秒） | 480p/768p/1080p，Max 2K；24fps 原生立体声；H3-MG 支持首尾帧；参考图 ≤9 张 | platform.minimax.io、fal.ai、fuser.studio |
| Sora 2 | 单 clip ≤20 秒；可续 6 次→最长 120 秒；Pro 网页 25 秒 | 1080p | developers.openai.com Sora 2 Prompting Guide |

规则：镜头块的"时长上限"取自项目所选模型 profile；换模型时自动重跑 R26 拆镜检查（见 03 号参考）。

## 2. 拆镜规则（script → clips）
1. 一个 clip = 一个动作。禁止一个 clip 内含 ≥2 个机位、景别或剪辑点。
2. 目标时长 3–8 秒/镜；对白量按 4 字/秒折算（见 §6）。
3. 一镜一种运镜；运镜写方向+速度（"缓慢推入"）。
4. 多事件段落拆成时间码子段（见 §3）或拆成多镜。
5. 每镜必须可挂：参考图（人物/场景/道具）+ 首帧；链条镜头另挂期望尾帧。
6. 全景定场 → 中景叙事 → 特写冲击；避免相邻镜同景别同角度。

## 3. 时间码多节拍提示词（单 clip 内多动作）
H3 等模型支持在一条提示词内写定时子段，格式：
`[0–2秒] 俯拍全景：少女奔跑穿过雨巷 [2–4秒] 缓慢推近到中景，她回头 [4–6秒] 特写：雨滴从发梢滑落`。
- 子段边界即 clip 内的"表演节拍"，不是剪辑点；总计仍 ≤ 模型时长上限。
- 每个子段单独描述画面与镜头变化；音频单独写（"远处闷雷，无对白"）。

## 4. 提示词模板（字段顺序固定）
字段顺序：**主体 → 服装/身份锁定 → 动作 → 环境 → 镜头 → 光线 → 风格 → 音频 → 负面词**。

T2V 模板：
```
[镜头] 中近景，缓慢推入，浅景深，85mm。
[主体] 25岁女主播，短黑发，红色毛衣（锁定：发型/毛衣/耳环形状不变），
       她猛地合上账本，抬眼怒视镜头。
[环境] 雨夜办公室，窗上水痕，霓虹反光。
[光线] 显示器冷光侧打，低调布光。
[风格] 电影感 35mm 胶片，颗粒，2.39:1。
[音频] 远处闷雷，无对白。
[负面] 无文字水印，无面部变形，无多余手指，无叠化。
```

I2V 模板（输入图=首帧，只描述运动与保持项）：
```
保持图中女子身份、办公室布局、服装完全不变。
运动：她向左转头，雨水沿玻璃滑落。
镜头：固定机位，轻微手持呼吸感。
音频：雨声环境音。
负面：除轻微手持外无运镜，无面部变形。
```
规则：提示词 ≤ 模型上限（H3 接受至 7000 字符，但应精炼）；每张参考图写明用途（"图1=场景与质感，图2=人物"）；风格化提示词必须带负面词防风格漂移；改局部时"改动+约束"成对出现。

## 5. 跨 clip 一致性技法
1. 身份锁定枚举：把发型/服装/饰物/ age 特征写进每条提示词。
2. 参考图清单 character/scene sheet：每个主要人物与场景固定 3–9 张多角度参考图（H3 ref-to-video 上限 9 图），每图标注用途。
3. 首尾帧链接：clip N 的尾帧 = clip N+1 的首帧（H3-MG / Kling 尾帧参数原生支持）；StoryDesk 默认按此组链。
4. Seed 锁定：同场景重roll 保留 seed；通过后登记 seed + 提示词 + 参考图版本号，保证可复现。
5. 服装/场景/道具圣经 bible：文字档案（颜色、材质、左右手习惯、伤疤位置）+ 参考图；分镜表的"参考图"列必须引用 bible 条目。
6. 风格锚：全片统一风格后缀（胶片/画幅/色调）作为模板字段，不逐镜手写。

## 6. 时长预算（Time Budgeting）
- 中文口播基准：**4 字/秒**（配音安全语速 220–240 字/分；正常 200–220 字/分）；有声书实测中位约 3.85 字/秒，慢节奏段落按 3.5 字/秒预估。
- 对白秒数 = ceil(字数 ÷ 4) + 0.5（前后气口）；旁白/歌词同理。
- 镜头时长 ≥ 对白秒数 + 0.5 秒反应垫。
- 单集时长 = Σ(镜头时长)；1 分钟短剧 ≈ 12–20 镜；卡点段允许 1–3 秒/镜。
- 全片时长 = Σ集时长；与节拍板（02 号参考）对照，偏差 >10% 触发重排。

## 7. 常见失败模式
1. 身份漂移（脸/发型/服装中途变化）
2. 手部崩坏（多指/断指）
3. 画面内乱码文字/意外水印
4. 硬切被"融化"成变形过渡
5. 物理错误（悬浮、穿模、比例失衡）
6. 口型与音频不匹配（原生音频模型）
7. 首尾帧与相邻 clip 接不上
8. 风格漂移（ genre 混入）
9. 黑帧/撕裂/闪烁
10. 运镜与分镜表不符（该固定却大幅移动）

## 8. 单条 clip 审查清单（通过/返修）
1. 身份与参考图一致（脸/发型/服装/道具）
2. 只含一个动作，无内部剪辑点
3. 时长 ≤ 模型上限 且 ≥ 对白秒数+0.5
4. 无计划外文字/水印/logo
5. 无手部/物理硬伤
6. 音画同步（如有原生音频）
7. 首帧与上一镜尾帧衔接；尾帧可用于下链
8. 运镜与分镜表一致
9. 风格后缀与全片 bible 一致
10. 通过后登记：seed / 提示词 / 参考图版本 / 模型版本

## 来源
- https://github.com/Wan-Video/Wan2.2
- https://www.atlascloud.ai/models/alibaba/wan-2.5/text-to-video
- https://docs.dev.runwayml.com/guides/models
- https://fal.ai/models/fal-ai/veo3/fast
- https://fal.ai/models/fal-ai/veo3.1
- https://ai.google.dev/gemini-api/docs/video
- https://platform.minimax.io/docs/api-reference/api-overview
- https://platform.minimax.io/docs/faq/models
- https://fal.ai/learn/devs/minimax-h3-prompting-guide
- https://fuser.studio/articles/minimax-h3-prompt-guide
- https://developers.openai.com/cookbook/examples/sora/sora2_prompting_guide
- https://yueyin3602.zhipianbang.com/news/detail-39965.html
- https://github.com/wixette/huashuo/blob/main/docs/design-and-research.md
- https://github.com/seesee75-commits/ComfyUI-MiniMaxH3-Director
- https://github.com/HVision-NKU/StoryDiffusion
