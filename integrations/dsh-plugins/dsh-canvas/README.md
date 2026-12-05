# dsh-canvas

为 DeepSeek Harness Web GUI 提供无限画布的插件：可视化构思、图片标注、AI 图片框、AI HTML 框与 AI Slides 演示。画布应用基于 [Cowart](https://github.com/zhongerxin/Cowart)（MIT License，作者 ZHONG XIN）适配：原项目通过 Codex MCP widget 工作，本插件把同一前端桥接到 DSH 的 Web 界面与 `/api/session.prompt` 消息通道。

## 功能

- 会话头「画布」页签：在当前会话的对话主区内联打开无限画布（tldraw），并按会话的工作目录持久化。
- 画布数据按项目持久化：`<项目目录>/canvas/pages/<page-id>/cowart-canvas.json` 与 `assets/`。
- 在画布中创建 `AI 图片` / `AI HTML` / `AI Slides` 框，输入 prompt（可附参考图）直接发给当前 DSH 会话。
- 对图片标注后点「按标注修改」，标注截图会作为图片附件连同 prompt 一起发给当前会话。
- 模型侧工具：`canvas_open`、`canvas_get_selection`、`canvas_insert_image`、`canvas_insert_html`、`canvas_insert_video`——agent 可以读取画布选区，并把生成的图片 / HTML / 视频直接插回画布（图片/HTML 默认替换选中的 AI 占位框；视频作为可播放的 tldraw 视频形状插入）。

## 安装

```powershell
pnpm dsh plugin --profile web add F:\DeepseekHarness\WorkingFile\dsh-canvas
```

该命令把包链接进 profile 并自动叠加本包自带的 `cordis.patch.yml`（插入 `canvas` 行）。安装后重启 `dsh web`。

> 提示：pnpm 对目录默认使用 `link:`。如果你移动了插件目录，重新执行上面的命令即可。

## 开发 / 调试

```powershell
# 在 profile 中建立链接（等价于 plugin add 的效果）
New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\web\node_modules\dsh-canvas" -Target "F:\DeepseekHarness\WorkingFile\dsh-canvas"

# 不修改 profile，直接用补丁启动验证
pnpm dsh web --port 3090 --patch F:\DeepseekHarness\WorkingFile\dsh-canvas\cordis.patch.yml
```

改动 `app/src`（画布前端）后需要重新构建：

```powershell
cd app
npm run build   # 输出 app/dist，并注入 dsh-bridge.js
```

## 结构

- `host/index.js` — 宿主插件：`/canvas` 静态路由、`/canvas/api/tool/<name>` 工具分发、模型工具注册。
- `host/canvas-storage.mjs` / `host/cowart-tools.mjs` — Cowart 画布存储与图片/HTML 插入逻辑（适配为纯 HTTP 调用）。
- `client/client.js` — 浏览器端 bundle（手写 `__ModuleLoader__` 工厂）：把画布注册为 `conversation.view` 会话页签，内联渲染到对话主区。
- `app/` — Cowart 前端的 vendored 副本（tldraw 画布），`app/dist` 为构建产物。
- `static/dsh-bridge.js` — 注入画布的桥：`window.cowartMcp` → `/canvas/api/tool/*`，`sendFollowUpMessage` → `/api/session.prompt`。

## 致谢

画布能力来自 [tldraw](https://github.com/tldraw/tldraw)；画布交互实现来自 [Cowart](https://github.com/zhongerxin/Cowart)（MIT）。
