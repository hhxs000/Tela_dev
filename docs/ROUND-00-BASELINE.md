# Round 00 基线记录（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **00 建立一份真实可验证的样例**。

## 1. 源码、分支与构建版本

| 项 | 值 |
|---|---|
| 源码目录 | `E:\small model\plugins\storydesk` |
| 远端仓库 | `Rafeal-Code/TelaCanvas` |
| 本轮起点（`storydesk` 分支） | `c18d8d1a342795633b388e8011262b7b541988d3`（UI 五步优化完成版） |
| 本轮开发分支 | `feat/tela-shot`（从 `storydesk` 拉出，本地提交；不合并 `main`、不推送） |
| 本轮构建版本 | `0.1.5`（`package.json` / `.zcode-plugin/plugin.json` / `marketplace.json`） |
| 测试构建产物 | `E:\small model\plugins\storydesk\dist\server.mjs`、`dist\ui\panel.html`（3,626,345 字节） |
| 发布暂存包 | `E:\small model\plugins\storydesk-release\`（由 `node build.mjs` 复制，不手改） |
| ZCode 加载位置 | `C:\Users\LEGION\.zcode\cli\plugins\cache\storydesk-dev\storydesk\<版本>\`（`plugins update storydesk` 后为 0.1.5；重启 ZCode 生效） |
| 插件数据目录 | `C:\Users\LEGION\.zcode\cli\plugins\data\storydesk@storydesk-dev\`（只存用户配置，不存工程） |

构建/检查命令：

```text
npm run check    # tsc --noEmit
npm test         # node build.mjs --tests-only + node --test .test-out/*.test.mjs
npm run build    # node build.mjs --no-bump --no-stage（不升版本、不暂存）
node build.mjs   # 发布构建：升补丁版本 + 刷新 ../storydesk-release
```

本轮由 `0.1.4` 升到 `0.1.5`：包含五步 UI 优化（`c18d8d1`）+ 00 的 mock 标记、测试与文档。

## 2. 传输模式（`src/ui/lib/transport.ts` 的 `detectMode()`）

| 模式 | 触发条件 | 数据来源 | 是否写工程 |
|---|---|---|---|
| `surface` | ZCode 右侧面板（`zcode-sandbox:`、`?surface=1` 或 iframe），经 MCP Apps 桥 + 隐藏工具 `storydesk_app` 调 `StoryDeskApp` | 真实 `project.json`，与对话代理的 MCP 工具同一服务进程 | 是（原子写入） |
| `http` | 整页 HTTP：MCP 模式下临时端口，或 `node dist/server.mjs --web[=端口]`；URL 片段 `#k=<token>` | 真实 `project.json`；`x-storydesk-key` 校验 | 是（原子写入） |
| `mock` | `?mock=1`（`dev/serve.mjs` 或任意静态服务器提供 `dist/ui/panel.html`） | `src/ui/dev/mock.ts` 的内存示例 | **否**；页面顶部常驻 `示例 · 不保存到工程` 标记 |

- `http://127.0.0.1:17898/?mock=1` 是本地开发/截图预览，不是插件入口，也不与插件任务共享数据。
- 插件任务入口：ZCode 拉起 `${ZCODE_PLUGIN_ROOT}/dist/server.mjs`（见 `.zcode-plugin/plugin.json`），`STORYDESK_WORKSPACE=${ZCODE_PROJECT_DIR}`，`STORYDESK_DATA=${ZCODE_PLUGIN_DATA}`；`projectsRoot` 缺省为 `<workspace>\storydesk`。

## 3. 工程标识

| 用途 | 路径 / 标识 |
|---|---|
| 真实插件任务副本（00 主工程） | `E:\small model\storydesk\storydesk-00-live\project.json` |
| 工程 id | `p_weg2qvsd`（给副本重新生成，避免与原示例混淆） |
| 标题 / 集 / 场 | `雨夜灯塔` / `第 1 集`（`ep_k0l3ymk6`）/ 3 场（码头、值班室、塔顶点灯）/ 6 镜 / 0 素材 |
| 副本 revision | `227` |
| 原示例（未改动） | `E:\small model\storydesk\storydesk-sample\project.json`（id `p_jtqku4tt`） |
| mock 视觉回归基线 | `?mock=1`（内存示例《雨夜灯塔》）；截图见第 5 节 |
| 隔离数据目录 | 自动化测试用 `mkdtemp` 创建的临时 `STORYDESK_WORKSPACE` / `STORYDESK_DATA`；真实插件任务沿用 `storydesk@storydesk-dev` 数据目录，只打开副本工程 |

> 打开方式：在 ZCode 插件面板的项目菜单里选《雨夜灯塔》副本，或在对话里让代理 `open_board({ path: "E:\\small model\\storydesk\\storydesk-00-live\\project.json" })`。禁止靠读取"最近一个 project.json"猜项目。

## 4. 准备好的测试素材（ffmpeg / Pillow 本机生成，未启动模型或 GPU）

| 文件 | 规格 | 大小 |
|---|---|---|
| `E:\small model\storydesk\storydesk-00-live\fixtures\storydesk_frame_1280x720.png` | 1280×720 横版 PNG（雨夜灯塔示意画面，RGB） | 131,567 字节 |
| `E:\small model\storydesk\storydesk-00-live\fixtures\storydesk_clip_1280x720.mp4` | 1280×720 30fps H.264 + AAC 立体声，12.0 秒，faststart | 11,824,003 字节 = 11.28 MiB（> 8 MiB） |

生成方式：PNG 用 Pillow 绘制；MP4 用 `ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i sine=... -c:v libx264 -b:v 8M -c:a aac -movflags +faststart`。两份都还没导入工程素材库，留作 02 / 10 / 13 轮测试用。

## 5. 基线截图（mock 视觉回归）

- `E:\small model\plugins\storydesk\dev\shots\round-00-mock-1600-light.png`（1600×900，亮色，画布）
- `E:\small model\plugins\storydesk\dev\shots\round-00-mock-420-light.png`（420×900，亮色，窄栏）
- `E:\small model\plugins\storydesk\dev\shots\round-00-mock-1600-dark.png`（1600×900，深色，画布）
- `E:\small model\plugins\storydesk\dev\shots\round-00-mock-badge-2x.png`（`示例 · 不保存到工程` 标记 2 倍特写）

`dev/shots/` 在 `.gitignore` 中，截图留在本机作为前后对比基线。

## 6. 本轮实际跑过的检查（2026-12-21）

| 命令 | 结果 |
|---|---|
| `npm run check` | 通过（0 错误） |
| `npm test` | 114 / 114 通过 |
| `node build.mjs` | 0.1.5 构建成功，已暂存到 `storydesk-release` |
| `node dev/e2e-mock.mjs`（新增） | 5 / 5 通过：1600 亮、420 亮、1600 暗下标记可见、在顶栏下方、不挡点击、不获键盘焦点、无横向溢出、切视图仍在；控制台无错误 |
| `node dev/e2e-web.mjs` | 16 / 16 通过（新增：http 模式不出现 mock 标记） |
| `node dev/e2e-surface.mjs` | 10 / 10 通过（新增：surface 模式不出现 mock 标记） |
| `node dev/e2e-layout.mjs` | 40 / 40 通过 |
| `node dev/e2e-behavior.mjs`（配 `node dev/fake-ai.mjs 17896`） | 25 / 25 通过 |
| `node dev/e2e-settings.mjs` | 7 / 7 通过 |
| 真实插件 MCP（`open_board` → `get_overview` / `read_script`） | 已用 `open_board({ path: "E:\\small model\\storydesk\\storydesk-00-live\\project.json", episodeIndex: 1 })` 打开副本，返回「已打开《雨夜灯塔》：1 集 / 3 场 / 6 镜，约 30 秒」；`read_script({ episodeIndex: 1, sceneNo: 1 })` 第 1 场标题为「码头」；插件配置 `lastProject` 已指向该副本。面板里的改标题→再问→重开交互留待重启后由用户验证 |

## 7. 真实插件任务验证步骤（待用户重启 ZCode 后做）

1. 重启 ZCode 让 0.1.5 插件生效（`plugins update storydesk` 已提示 0.1.4 → 0.1.5；面板应自动回到副本 `storydesk-00-live`，若没有就在项目菜单里切到它）。
2. 在 ZCode 对话里让代理只读复述第 1 场标题（应为「码头」）→ 在画布把第 1 场标题改掉 → 再问一次，回答应与新标题一致 → 重新打开工程，标题仍是新值。
3. 面板里不应出现 `示例 · 不保存到工程` 标记（它只在 `?mock=1` 出现）；`http://127.0.0.1:17898/?mock=1` 里应显示该标记。

## 8. 未验证 / 说明

- 用户重启 ZCode 后在真实右侧面板里的主观观感、3.6 MB 单文件 `panel.html` 首次打开速度，尚未在宿主实测。
- 本轮的"真实插件任务打开副本"的界面交互验证（改标题→再问→重开）要等用户重启后完成（第 7 节）；工具链读副本本身已实测通过。
- 00 只做基线，不涉及选镜、提案、Tela Studio 安装/下载/生成。

## 9. 回退方法

- 代码：本轮是 `feat/tela-shot` 上的单独提交，`git revert <本轮提交>`（或切回 `storydesk` 分支 `c18d8d1`）即可完全撤回 mock 标记、测试与文档改动；不涉及工程数据迁移。
- 插件：若已安装 0.1.5 想退回旧界面，切回 `storydesk` 分支重新 `node build.mjs`（补丁号再 +1）再 `plugins update storydesk` 并重启 ZCode（ZCode CLI 只能升版本，不能降级到 0.1.4）。
- 样例副本与素材：`E:\small model\storydesk\storydesk-00-live\` 是独立副本，删除该目录即可；原 `storydesk-sample` 未改动。
- 下一步编号：**01 修「整理」重叠和宿主遮挡**（等用户试完 00 再开始）。
