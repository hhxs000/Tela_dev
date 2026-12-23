# Round 01 「整理」重叠、远景尺寸、左下缩放与宿主避让（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **01 修「整理」重叠和宿主遮挡**。只修现有画布布局，不做智能吸附，不改工程格式。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\layout.ts` | `tidyLayout` 按每列最宽的可见关联卡推进列宽（列内先放场次卡，再放分镜表 / 人物 / 地点 / 素材）；列高累计每张卡的实际展开高度；跨场共享的角色等关联卡只摆一次（放在首次出现的场次下）；未关联卡另起行，按列宽换行 |
| `E:\small model\plugins\storydesk\src\ui\state\canvasPrefs.ts`（新） | 本机显示偏好 `hostReserve`：默认 `{ enabled: true, width: 576, height: 120 }`，存 `localStorage['storydesk:canvas-prefs:v1']`，不写工程 |
| `E:\small model\plugins\storydesk\src\ui\canvas\viewport.ts` | `measured` 改为稳定的**展开尺寸**（不随远景摘要态收缩），新增 `rendered` 记录当前实际绘制尺寸供连线使用；新增 `expandedHeight` / `measureExpanded` / `fitFor`；`fitView`、`revealNode` 避开顶栏、底部 dock / 缩放条与右下角宿主对话预留框（预留关闭时不避让）；`zoomBy` 也保存视角 |
| `E:\small model\plugins\storydesk\src\ui\canvas\chrome.tsx` | 卡片 `ResizeObserver` 始终测量展开高度（同时观察卡片与 body），远景下也能拿到真实展开尺寸；连线尺寸另记到 `rendered` |
| `E:\small model\plugins\storydesk\src\ui\canvas\WireLayer.tsx`、`CanvasView.tsx` | 连线按实际绘制尺寸锚定；框选按当前绘制尺寸命中；`fitFor` / `measureExpanded` 对外导出 |
| `E:\small model\plugins\storydesk\src\ui\styles\nodes.css` | 远景（`is-far`）时卡片主体改为脱离文档流但保留布局（`position:absolute; visibility:hidden; pointer-events:none`），底栏操作按钮保留占位高度：卡片外观仍是紧凑摘要，但展开高度随时可测，缩放不再改写布局尺寸 |
| `E:\small model\plugins\storydesk\src\ui\chrome\Dock.tsx` | 「整理」读取最新展开尺寸后再排布；把整理前的当前视角写入撤销快照，新位置 + 适配视角在同一次提交里完成；点缩放后保存视角 |
| `E:\small model\plugins\storydesk\src\ui\state\viewportTimer.ts`、`undoCamera.ts`（新）、`queue.ts`、`state.ts` | 视角 `vp` 移到叶子 state 模块；整理给撤销快照标记专属视角（`WeakMap`），撤销这一步时同时恢复旧卡片位置和旧视角；普通文字/卡片编辑的撤销不动当前视角；撤销/整理会取消尚未触发的防抖视角保存 |
| `E:\small model\plugins\storydesk\src\ui\styles\chrome.css`、`canvas.css` | 缩放条从右下移到左下；761–1279px 中宽屏时叠到 dock 上方（不压住 dock）；窄屏（≤760px）叠在左侧 dock 上方；提示条在窄屏改为让出左侧缩放条位置 |
| `E:\small model\plugins\storydesk\src\ui\views\settings\canvas.tsx`（新）、`SettingsView.tsx` | 自定义中心新增「界面 → 画布」：避让宿主对话开关、预留宽度 / 高度（px）可调，说明只影响取景、不改卡片坐标、可关闭 |
| `E:\small model\plugins\storydesk\src\core\layout.test.ts` | 单元测试覆盖列宽取最宽卡、实测展开高度、共享角色只摆一次、按最宽列换行与未关联卡另起行 |
| `E:\small model\plugins\storydesk\dev\e2e-tidy.mjs`（新）、`dev\e2e-layout.mjs` | 新增本轮 16 项 e2e 检查；布局回归补上 761/1000/1280/1600 宽度的缩放条位置、可点击、不压 dock 检查，「画布」设置页纳入 420/560 亮暗色溢出巡检 |

## 2. 构建与入口

- 版本：`0.1.6`（`package.json` / `.zcode-plugin/plugin.json` / `..\marketplace.json`）。
- 测试构建产物：`E:\small model\plugins\storydesk\dist\server.mjs`、`E:\small model\plugins\storydesk\dist\ui\panel.html`（3,632,016 字节）。
- 发布暂存包：`E:\small model\plugins\storydesk-release\`（由 `node build.mjs` 生成，未手改）。
- 已执行 `plugins update storydesk`（工作目录 `E:\small model\plugins`）：`0.1.5 → 0.1.6`，**重启 ZCode 后生效**。加载位置：`C:\Users\LEGION\.zcode\cli\plugins\cache\storydesk-dev\storydesk\0.1.6\`。
- 不用重启的 mock 预览：`http://127.0.0.1:17898/?mock=1`（本机 `node dev/serve.mjs 17898` 已启动，数据只在内存，不写工程）。

## 3. 三步内试法

1. 重启 ZCode，打开右侧「剧本分镜台」面板（工程副本 `E:\small model\storydesk\storydesk-00-live\project.json`）；或浏览器打开 `http://127.0.0.1:17898/?mock=1`。
2. 画布页点底部「整理」→ 看三场各自成列、分镜卡在各自场次下、人物只出现一次、右下角留空；再点左下缩放条里的「100%」→ 三张分镜表互不压住；点底部「撤销」（或 Ctrl+Z）→ 卡片和视角回到整理前。
3. 可选：在剧本页把一段对白拖长后回画布再点「整理」，三列仍然不重叠；到 设置（齿轮）→ 界面 → 画布，关闭「避让宿主对话」或改预留宽高，回画布点「适配画布」看取景变化。

## 4. 正常与失败表现

- **正常**：整理后按场次从左到右分列，列宽取该列最宽卡（分镜表 780）；每张卡的展开高度都算进列高；跨场角色只摆一次；整理后自动适配取景，内容不压 dock、不放右下角 576×120 预留框；回 100% 不重叠；一次撤销同时还原卡片位置和整理前视角；关闭避让后适配可把内容放进右下角；任意宽度（380–2034）缩放条在左下且可点，不压 dock、不压提示条。
- **失败/异常**：若整理后仍出现重叠或被挡，记录当前面板宽度/高度、浏览器缩放和「画布」设置里的避让开关/宽高，连同截图一起反馈；保存失败沿用现有 `未保存` 状态与 toast，不会清空工程；偏好只存在浏览器 `localStorage`，损坏或清掉会回到默认 576×120 开启避让。

## 5. 截图与测试结果（本机实跑）

截图（`dev/shots/` 被 gitignore，留在本机）：

- `E:\small model\plugins\storydesk\dev\shots\round-01-before-tidy-2034.png`（整理前）
- `E:\small model\plugins\storydesk\dev\shots\round-01-tidy-fit-2034.png`（整理后适配视图，含模拟 576×120 宿主输入框）
- `E:\small model\plugins\storydesk\dev\shots\round-01-tidy-100-2034.png`（整理后回 100%）
- `E:\small model\plugins\storydesk\dev\shots\round-01-undo-2034.png`（撤销后回到原布局与视角）
- `E:\small model\plugins\storydesk\dev\shots\round-01-long-dialogue-100-2034.png`（拖长对白并整理后的 100% 视图）
- `E:\small model\plugins\storydesk\dev\shots\round-01-far-tidy-100-2034.png`（远景下整理后回 100%）
- `E:\small model\plugins\storydesk\dev\shots\round-01-settings-canvas-1600.png`、`round-01-settings-canvas-420-dark.png`（画布设置页宽屏亮色 / 窄屏暗色）
- `E:\small model\plugins\storydesk\dev\shots\layout-canvas-420.png`、`layout-canvas-420-dark.png`、`layout-canvas-1200.png`（布局回归截的窄/中/宽画布）

| 命令 / 场景 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 117 / 117 通过（原 114 + 布局单元测试 3 组新增/改写） |
| `node build.mjs` | 0.1.6 构建成功，已暂存 `storydesk-release` |
| `node dev/e2e-tidy.mjs`（新增） | 16 / 16 通过：整理后 10 张卡无世界重叠；列宽 60/920/1780 按 780 分镜宽推进；两个角色各只一次；整理适配后所有卡片不压顶栏/dock/缩放条/模拟 576×120 宿主框（第二场分镜底 390 < dock 930 < 宿主框顶 874）；缩放条 left=16、可点；回 100% 卡片 DOM 高度与远景展开高度一致（495/495、539/539、429/429、276/276）且三张分镜不重叠；一次撤销后卡片与视角（60,40,zoom1）完全还原；对白加长后场次卡 495→543，整理后仍不重叠；远景（43%）卡片紧凑 124px 但整理按展开 495px 排、回 100% 不重叠；手动拖卡 60,40→190,130 后切页/适配仍保留，只有点整理才重排；画布设置默认 576×120 开启，键盘 Space 可关、宽高可调为 800×160，420 暗色无溢出；关闭避让后适配取景放大 0.573→0.616 且进入右下宿主框，开启时清空；控制台无错误 |
| `node dev/e2e-layout.mjs` | 44 / 44 通过（含新增 761/1000/1280/1600 缩放条检查，及「画布」设置页 420/560 亮暗色巡检） |
| `node dev/e2e-mock.mjs` | 5 / 5 通过 |
| `node dev/e2e-web.mjs` | 16 / 16 通过 |
| `node dev/e2e-surface.mjs` | 10 / 10 通过 |
| `node dev/e2e-settings.mjs` | 7 / 7 通过 |
| `node dev/e2e-behavior.mjs`（配 `node dev/fake-ai.mjs 17896`） | 25 / 25 通过 |

日志位于 `E:\small model\plugins\storydesk\dev\shots\e2e-tidy.log`、`e2e-layout.log` 等（gitignore）。

## 6. 未验证项

- 真实 ZCode 宿主里对话输入框的实际位置/大小是按截图估算的 576×120（右下角贴边）；重启后在真实面板里可能需要用 设置 → 画布 微调宽高，或暂时关闭避让。
- 0.1.6 安装后真实右侧面板里的手动回归（重启 ZCode 后由你试）；本轮的 16 项 e2e 都是本机 mock 静态预览 + Edge 无头浏览器跑的，不等同于真机宿主验证。
- 真机「第一场」多行对白拖长后在最窄面板（≤420）里的观感未单独截图，只做了宽度 380–2034 的缩放条/提示条/设置页巡检。

## 7. 单独回退

- 代码：本轮是 `feat/tela-shot` 上独立提交（父提交 `561e341`），`git revert <本轮提交>` 即可撤回全部改动，无工程数据迁移；`main` 与远端均未动、未推送。
- 已装 0.1.6：ZCode CLI 只能升版本不能降级；若要回退界面，切回 `561e341` / `storydesk` 分支后 `node build.mjs`（版本会升到 0.1.7）再 `plugins update storydesk` 并重启。
- 偏好：删掉浏览器 `localStorage['storydesk:canvas-prefs:v1']` 即恢复默认避让 576×120。
- 工程副本未改动（整理只写 `layout.nodes` / `viewport`，可一次 Ctrl+Z 撤回）。

## 8. 下一步

**02 在原分镜卡内直接选镜**（等试完 01 确认后再开始）。
