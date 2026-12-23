# StoryDesk — agent notes

结构、数据流、加功能的食谱在 `docs/ARCHITECTURE.md`；本文件只记容易踩的坑和常用动作。

- 验证：`npm run check`（tsc 零输出）、`npm test`；构建后跑 `node tools/smoke-stdio.mjs` 冒烟 MCP 工具链。
- 构建与重载：`npm run build` 只产出 `dist/`（不升版本）。旧的服务进程还握着上一版代码，会用旧 `normalizeProject` 在下次同步时回写 `project.json`、抹掉它不认识的新字段——构建后跑 `npm run reload`（构建 + 停掉旧服务），再重开面板。`node tools/reload.mjs` 只列出进程，STALE 表示启动早于当前 `dist/server.mjs`。
- 大段写入：超过约 8KB 的 CSS / HTML / 脚本不要用 Bash heredoc（会被截断），用 Write 写临时文件再短脚本追加。
- 看界面：`node tools/ui-shot.mjs <url> <out.png> [--wait 选择器] [--click 选择器] [--eval 表达式]`，无头 Edge/Chrome 走 CDP，无额外依赖。
- 预演台：数据在 `scene.previz`（`storydesk.previz@1`），任务在 `<dataDir>/previz-tasks.json`；白模源文件与清单放工程内 `previz/<sceneId>/`，经 `import_previz` 写回；首尾帧采用只能由用户在面板点击。
