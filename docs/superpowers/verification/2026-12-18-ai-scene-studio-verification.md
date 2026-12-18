# AI 布景与受约束建模 — 实施与验证记录

**日期：** 2026-12-18
**范围：** 设计规格 P0–P3（Task 1–10）；P4 CC0 本地资产库按计划留到后续。
**基线：** `a8813a5`（方案文档提交）
**交付分支：** `integration/three-repos-20261216`

## 能力门禁（G0）

| 项目 | 实际结果 |
|---|---|
| Studio | 运行中 `/api/status` 版本 `0.4.15` |
| Tela | `bin/tela.exe --version` → `sfumato tela 0.5.20 (abi v5)` |
| G0.1 组合参考 | 真实 `/api/preview-cmd` 发送单镜 `shots`：1 条引导视频 + 首帧/尾帧 PNG + N 张 PNG 参考；N=0…10 全部 `readiness.ready=true`、`conflicts=[]`。N=10 时 `cmd_display` 只列出 9 个 `--ref` 图片（其余被截断），记录可用原始图片上限为 **9 张**。 |
| G0.2 视觉模型 | 通过真实 `/prod/ai` + `refs` 发送合成测试图，当前 `deepseek-flash` 返回了图中颜色与白色圆形的描述；视觉通道可用。 |
| 基线测试 | JS 336 pass / 0 fail；Python 272 tests OK, 1 skipped；初始全量 E2E 在既有 `dock.spec` 处报「一级入口 12 !== 11」失败（改动前已存在）。 |

## 实施提交

- `bcd2059` feat(scene): upgrade scene documents to v3 with v2 migration
- `1d8c711` feat(scene): add standards and parametric component catalog
- `ced6938` feat(scene): compile scene plans and edits through a constrained solver
- `2134774` feat(scene): add bounded AI scene planning and revision loop
- `b6ee301` feat(scene): run AI staging in candidates with safe revision
- `8381418` feat(scene): attach reference images to scene AI and documents
- `0d1e261` feat(scene): support image backplates and character billboards
- `6592b4c` feat(scene): animate character blocking with start and end poses
- `379a8e5` feat(scene): pass original character art through scene reference videos
- `c5fa36d` fix(scene): avoid untyped scene AI instruction input

## 最终验证

| 项目 | 结果 |
|---|---|
| `npm run build` | 通过（UI 16 modules transformed） |
| `npm run lint` | 通过（126 files） |
| `npm run typecheck` | 通过（44 files，存量 0，新增 0） |
| `npm run test:js` | **362 tests / 362 pass / 0 fail** |
| Python unittest（PATH 含 Blender/FFmpeg） | **283 tests OK，1 skipped**（含真实 Blender 构件、背景板/立牌、走位测试） |
| 定向 Canvas UI E2E | **69 cases / 592 assertions 全通过**（覆盖原场景回归 + 本次 AI 候选/修改/参考图/背景板/立牌/走位/接入） |
| 全量 `npm run test:e2e` | **未全绿**：修正两处既有断言（节点入口 11→12、`#toast` 定位歧义）后，运行到 `rendering.spec` 的「切换后不保留已脱离 DOM 的旧节点」断言失败（1 !== 0）；该套件单独运行同样失败。未触及本次场景相关代码路径，属既有基线问题；本次改动涉及的 Canvas UI 69 cases / 592 assertions 全通过。 |
| 真实 AI 场景计划 | `runSceneAi` 经真实 `/prod/ai`（`deepseek-flash`）一次成功（attempts=1），生成 8 个对象（含系统地面与 2 个路灯构件），通过求解/校验。 |
| 真实 Blender 全链 | 隔离 temp workspace：带场景图背景板、人物立牌、路灯构件、人物整体走位、推近相机；生成 first 97,710 bytes / last 97,709 bytes / guide 12,403 bytes；再交真实 Studio `/api/preview-cmd`（首尾帧 + guide + 原始人物图）→ **ready true、conflicts []、has_errors false**，命令末尾确认三个场景文件与人物图都在。 |
| 运行时数据 | `prompt-templates.json`、`library-links.json`、`libraries.json`、`.asset-lifecycle.json` 的 SHA-256 与实施前记录一致。 |
| CanvasHost | 重启后 `/canvas/identity` 17888 / 17891 同一构建 `73892a28e4319399c6dc9527f5b83ef8f055d262a5ac3a5d5ea3e37bfe684574`；`/js/scene-ai.js` 返回 200；Studio 17860 仍为 0.4.15。 |

## 已实现范围（对照计划）

- SceneDoc v3：v2/boxes 迁移；参考图、背景板、立牌、人物 `motion` 校验；Python 镜像校验与 v3 asset 引用约束。
- 规范与构件：米制尺寸、调色板、关系词表、5 个原型；10 个参数化构件并在 Blender 中确定性展开。
- ScenePlan / SceneEdit：严格校验、关系求解（ground/on/against/left_of/right_of/in_front_of/behind/near/between/row/aligned_*/same_depth/facing）、相机拟合、局部补丁、差异摘要、自动地面。
- AI 循环：上下文读取（`sourceStoryId` / 单创作卡回退）、参考图视觉通道、JSON 解析、最多 1 轮修复、失败不落盘；真实模型一次生成已实测。
- 场景卡：AI 候选、应用/放弃/撤销、候选未决禁编辑、局部修改、重新搭一版、参考图添加/上传/移除/配额、背景板/立牌开关、人物走位起止字段。
- Blender：构件、图像背景板（相机固定全幅板）、人物立牌（透明 PNG 混合）、人物整体走位逐帧烘焙；渲染首尾帧与静音 MP4。
- 目标视频桥接：`scene_ref` 接受原场景的 character/scene 送视频图片，按 guide → 原始图顺序放入 `ref_items`；其他/未标记/跨场景引用拒绝；接入时连上并保留 prompt/手工链接。

## 未纳入本次范围 / 已知边界

- P4 CC0 本地资产库未开始（按计划延后）。
- 不做真 3D 重建、写实高模、人物骨骼动作；背景板/立牌是 2.5D 预演。
- AI 的硬质检已覆盖 schema/关系/求解/镜头可见性；更精细的任意几何碰撞、复杂遮挡与美学判断仍依靠求解约束与人工候选应用把关。
- 全量 E2E 的两处旧断言（主菜单入口数 11→12、提示 toast 定位歧义）是实施前已有的测试/界面文案重复问题；仅修测试定位与过时计数，不改产品行为。
