# Round 02 在原分镜卡内直接选镜（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **02 在原分镜卡内直接选镜**。只做画布卡内选镜、单镜面板和示例排布；不接生成、不接 ZCode 选镜工具（03/04 再做）。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\ui\state\state.ts` | `S.selectedShotId` 记录当前选中的镜头（只在前端会话内，不写工程） |
| `E:\small model\plugins\storydesk\src\ui\state\boardPrefs.ts`（新） | 分镜卡的「镜头 / 表格」显示偏好，存本机 `localStorage['storydesk:board-mode:v1']`，默认「镜头」；不改工程格式、不改节点尺寸/坐标 |
| `E:\small model\plugins\storydesk\src\ui\state\shotSelection.ts`（新） | `selectedShot` 派生当前镜头（含所属场次、集、显示镜号如 `1-2`）；`selectShot`；`locateShot` 同场定位（定位到该镜所属场次的分镜卡，切到镜头或表格、滚动并闪一下对应行；不改世界坐标、不新建卡片） |
| `E:\small model\plugins\storydesk\src\ui\components\ShotList.tsx`（新） | 镜头模式：每行就是同一个 `Shot`，显示 104×59 首帧缩略图（竖图完整显示）、镜号、短描述（画面首行，两行截断）、秒数、状态；额外标出超时/缺首帧；点击选中；底部可加镜头；无横向滚动 |
| `E:\small model\plugins\storydesk\src\ui\components\ShotPanel.tsx`（新） | 选中镜头后出现「单镜制作」面板：标题（当前镜头 + 镜号 + 短描述）、首帧大图与首帧选择/更换（复用素材选择器，写回同一 `Shot.firstFrame`）、镜头信息、定位、在表格中编辑、画面/台词/提示词预览；宽屏右侧可关闭，窄屏（<800px）变成可返回的全宽详情 |
| `E:\small model\plugins\storydesk\src\ui\components\shotScroll.ts`（新） | 卡片内滚动行只改卡片的 `scrollTop`，不用 `scrollIntoView` 横滚画布，避免 `.canvas` 被带偏 |
| `E:\small model\plugins\storydesk\src\ui\components\ShotTable.tsx` | 表格行可点击选中同一 `Shot`、选中高亮；定位聚焦行时同步选中；导出 `STATUS_CUE` 供镜头行复用；完整编辑/拆镜/首帧/导出行为不变 |
| `E:\small model\plugins\storydesk\src\ui\nodes\BoardNode.tsx` | 分镜卡工具条增加「镜头 / 表格」切换；镜头模式渲染 `ShotList`，表格模式保留原 `ShotTable` |
| `E:\small model\plugins\storydesk\src\ui\canvas\CanvasView.tsx` | 挂载 `ShotPanel`；画布删除/切集时校验选中镜头；Esc 清除选中；面板区域不触发画布拖拽/滚轮；画布自身 `scrollLeft/scrollTop` 锁 0；不因选择而重建卡片 |
| `E:\small model\plugins\storydesk\src\ui\styles\nodes.css` | 新增 `seg-toggle`、`shot-list`、`shot-row`、`shot-status`、`shot-panel` 及窄屏媒体查询样式；面板在宽屏避开顶栏、dock 与宿主对话预留框，设备 800px 以下改为全宽详情 |
| `E:\small model\plugins\storydesk\src\core\sample.ts` | 新示例三场按 400px 同宽列排布，分镜卡在各场次正下方、同样 400px 宽、`y=620`（避开第 2 场展开后的 539px 高度；第 2 场卡底 579 < 620），人物/地点/创作台仍在 y=1000；**已有工程不会被自动改尺寸或坐标** |
| `E:\small model\plugins\storydesk\src\core\selectors.ts` | 新增 `shotSummary`（短描述） |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts`、`src\core\mime.ts` | 仅 `?mock=1` 示例注入一张「雨夜灯塔 · 示例首帧」SVG 素材并挂到 1-1，1-2 留空，方便在浏览器预览直接试「选已有首帧」；SVG 加入 MIME 表。真实工程/磁盘不写任何东西 |
| `E:\small model\plugins\storydesk\dev\e2e-shots.mjs`（新） | 本轮 19 项 e2e 检查（见下表） |
| `E:\small model\plugins\storydesk\dev\e2e-tidy.mjs` | 示例分镜卡改为 400px 后，列宽断言从 780 更新为 400 |

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,652,173 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,610,290 字节）
- 浏览器网站入口（已启动）：`http://127.0.0.1:17898/?mock=1`（本机 `node dev/serve.mjs 17898`，每次请求读最新 `panel.html`；数据只在内存，不写工程）。
- 本轮验证均为 mock 静态预览 + Edge 无头浏览器；**不等同于 ZCode 真机面板验证**。真机 0.1.6 仍是第 01 步状态，等需要真机/插件宿主验证的轮次再构建安装。

## 3. 三步内试法

1. 打开 `http://127.0.0.1:17898/?mock=1`（画布 100%）：三场下面各有一张 400px 分镜卡，默认「镜头」模式，每场两行 `1-1`/`1-2`…；`1-1` 已有示例首帧缩略图，`1-2` 显示「缺首帧」。
2. 点 `1-2` 行 → 行出现蓝色选中环，右侧出现「当前镜头 1-2」制作面板；点面板里的「选择首帧」→ 选「雨夜灯塔 · 示例首帧」→ 行的缩略图和面板大图都更新；点该分镜卡工具条的「表格」→ 表格 1-2 行的首帧和刚才图片相同；再点「镜头」→ 选中仍在 1-2。
3. 点 `2-1` 换一镜 → 面板标题变 `2-1`；点左下 `−` 缩放、拖空白平移、点面板「定位」或「在表格中编辑」→ 回到 2-1 所属分镜卡附近；再切回 `1-2`、切「剧本页」再回「画布」→ 选中和面板都还在；把窗口拉窄到 800px 以下 → 面板变成全宽详情，点左上「返回画布」关闭详情并取消选中。

## 4. 正常与失败表现

- **正常**：镜头模式每行是同一个 `Shot`，缩略图/镜号/短描述/秒数/状态齐全，卡片内无横向滚动；选镜后行选中环与面板标题同时出现；首帧可在面板里选已有素材并即时同步到行、面板和表格；表格里手动改画面/首帧，切回镜头模式是同一镜头；切场、缩放、平移、切视图、定位后选择不丢；不产生新卡片、不改已有工程节点尺寸或坐标；宽屏面板避开顶栏、dock 和宿主 576×120 预留框；窄屏为可返回的全宽详情；亮/暗色、420/560/1200/1600 宽无横向溢出；键盘 Enter 选行、Space 切镜头/表格、Esc 取消选中。
- **失败/异常**：首帧素材文件缺失时缩略图显示「首帧不可用」占位，不崩溃；选择的首镜被删除、切集或切工程时面板自动关闭并清空选中；`localStorage` 不可用时分镜卡默认镜头模式、面板照常工作；表格仍可完整编辑和横向滚动，镜头模式不会横向滚动；保存失败沿用现有「未保存」状态与 toast，不会清空工程。

## 5. 截图与测试结果（本机实跑）

截图（`E:\small model\plugins\storydesk\dev\shots\`，已 gitignore，留在本机）：

- `round-02-shots-1600.png`（三场 + 400px 分镜卡默认镜头模式）
- `round-02-selected-1600.png`（选中 1-2，右侧面板）
- `round-02-picker-1600.png`（首帧选择器）
- `round-02-frame-set-1600.png`（选完首帧，行/面板同步）
- `round-02-table-1600.png`（切表格，首帧相同，选中行高亮）
- `round-02-located-1600.png`（定位 2-1 到所属分镜卡）
- `round-02-edit-table-1600.png`（在表格中编辑 2-2）
- `round-02-narrow-560.png`、`round-02-narrow-420-dark.png`（窄屏/暗色全宽详情）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 117 / 117 通过（`sample.test.ts` 布局断言更新为 400px 对齐与 y=620） |
| `npm run build` | 0.1.6 构建成功（`dist/ui/panel.html`、`dist/server.mjs`） |
| `node dev/e2e-shots.mjs`（新增） | 19 / 19 通过：示例 3 场 400px 分镜卡无重叠；镜头行字段齐全、无横向滚动、默认 1-1 有首帧/1-2 缺首帧；点 1-2 选中环+右侧面板（380×660，left=1204，bottom=764 < host top=780）；选首帧后行/面板/表格 img 同源；表格保留首帧列与完整表格且选中同一 Shot；表格手动改画面回镜头模式显示新描述；切视图/切场/缩放/平移/回到原镜选择不丢；定位能带回所属分镜卡并闪行；在表格中编辑切同一场表格并选中 2-2；窄屏 560/420 暗色全宽详情+返回；Enter/Space/Esc 键盘；节点始终 10 张；控制台无错误 |
| `node dev/e2e-tidy.mjs` | 16 / 16 通过（列宽断言改为 400px 后仍全部通过） |
| `node dev/e2e-layout.mjs` | 44 / 44 通过（复跑一次通过；首轮曾出现一次临时目录素材读取竞态的 `素材文件已丢失` 控制台报错，与本轮改动无关，未改测试断言） |
| `node dev/e2e-mock.mjs` | 5 / 5 通过 |
| `node dev/e2e-web.mjs` | 16 / 16 通过 |
| `node dev/e2e-surface.mjs` | 10 / 10 通过 |
| `node dev/e2e-settings.mjs` | 7 / 7 通过（exit 0） |
| `node dev/e2e-behavior.mjs`（配 `node dev/fake-ai.mjs 17896`） | 25 / 25 通过 |

日志位于 `E:\small model\plugins\storydesk\dev\shots\e2e-shots.log`、`e2e-tidy.log`、`e2e-layout.log` 等（已 gitignore）。

## 6. 未验证项

- 真实 ZCode 右侧面板/整页真机里本轮界面的观感与点击（本轮只在浏览器 mock 静态预览验证；插件仍为 0.1.6）。
- 真实工程里给 1-2 选首帧需要先在「素材」导入一张图（mock 的「示例首帧」只在 `?mock=1` 内存里存在）；已有工程的节点尺寸/坐标未动这一点由源码与测试覆盖，但未在用户的真实工程副本上手动点验。
- 多集切换、跨集旧工程把选中镜头切走后再切回的恢复行为未单独建 e2e（当前逻辑：切集时清空选中）。
- 「镜头」模式在 400px 以下卡片宽度（用户手动把卡片拖窄）下的三行换行未单独截图；单元/回归覆盖 400px 与 420px 整页无溢出。

## 7. 单独回退

- 代码：本轮是 `feat/tela-shot` 上独立提交（父提交 `65f54fc`），`git revert <本轮提交>` 即可撤回全部改动，无工程数据迁移；`main` 与远端均未动、未推送。
- 构建：回退后重跑 `npm run build`，刷新 `http://127.0.0.1:17898/?mock=1` 即可回到第 01 步界面。
- 本机偏好：删掉浏览器 `localStorage['storydesk:board-mode:v1']` 即恢复所有分镜卡默认镜头模式；选中镜头只在内存，刷新即清空。
- 工程文件：本轮未改工程格式；`selectShot` / 面板首帧选择只走现有 `update_shot` 操作，可 Ctrl+Z 撤回。

## 8. 下一步

**03 让右下角对话认出“这一镜”**（等试完 02 确认后再开始）。
