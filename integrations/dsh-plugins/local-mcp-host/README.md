# local-mcp-host

让本机 MCP 上游进程（HTTP 桥接器、原生服务端）跟随 DSH 启停的通用托管插件。
（前身：dms-bridge-host，只托管 DMS 桥接一个进程；现已泛化为多进程。）

## 行为

对每个 `config.processes[]` 条目：

- **挂载时**：先按配置的探针探测——
  - 已有实例在跑（如用户手动启动）→ 收养，不重复拉起，卸载时也**不会**杀它；
  - 没有实例 → spawn（stdout/stderr 追加到 `<cwd>/<name>-hosted.log`），轮询探针直到就绪（上限 90s）。
- **卸载时**（dsh web 退出 / patch 热重载整树重组）：只杀本 fiber 拉起的子进程。
- 与 MCP 条目的启动顺序无关：条目 `failOnStartupError: false`，连不上会进重连循环，上游就绪后自动接通（首次可能需要在 MCP 管理台手动 reconnect 一次）。

## 配置（在 `~/.dsh/profiles/web/cordis.patch.yml`）

```yaml
- insert:
    - id: local-mcp-host
      name: 'local-mcp-host'
      config:
        processes:
          - name: dms-bridge
            command: node          # 字面量 node = 用 DSH 自己的 node 解释器
            args: ['D:/作业办公/水果图鉴/数据/dms-bridge/bridge.mjs']
            cwd: 'D:/作业办公/水果图鉴/数据/dms-bridge'
            healthUrl: 'http://127.0.0.1:8787/health'   # 2xx 视为存活
          - name: bilibili-mcp
            command: 'F:/DeepseekHarness/tools/bilibili-mcp/bin/bilibili-mcp.exe'
            cwd: 'F:/DeepseekHarness/tools/bilibili-mcp'
            tcpPort: 18666                              # TCP 能连上视为存活
          # OpenPencil 全家桶：MCP 自动化服务器（pencil stdio 桥的上游）+ Web 编辑器
          - name: openpencil-mcp-server
            command: node
            args: ['F:/ProgramData/AppData/Roaming/npm/node_modules/@open-pencil/mcp/dist/index.mjs']
            cwd: 'F:/DeepseekHarness/tools/open-pencil'
            env:
              PORT: '7600'
              OPENPENCIL_MCP_CORS_ORIGIN: 'http://127.0.0.1:1420'
              OPENPENCIL_MCP_ROOT: 'F:/DeepseekHarness/Design/Pencil'
              OPENPENCIL_MCP_AUTH_TOKEN: ''
            tcpPort: 7600
          - name: openpencil-editor
            command: node
            args: ['F:/DeepseekHarness/tools/open-pencil/node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '1420']
            cwd: 'F:/DeepseekHarness/tools/open-pencil'
            tcpPort: 1420
```

探针三选一：`healthUrl`（GET 需 2xx）/ `anyUrl`（GET 任意响应即存活）/ `tcpPort`（TCP 连通即存活）。

## 边界

本插件只托管**进程**。被托管程序的代码与配置（dms-bridge、bilibili-mcp 目录下的所有内容）归用户所有，Agent 禁止修改；要改动由用户手动进行。

## 安装

junction：`profiles/web/node_modules/local-mcp-host` → 本目录；patch 写入即热生效。
