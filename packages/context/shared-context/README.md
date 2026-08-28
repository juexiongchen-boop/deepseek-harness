# shared-context

跨对话共享工作区上下文：每个工作区一个 SQLite 数据库，持久化该工作区内任何对话写入的上下文记录，并在每个新对话开始时自动注入最近的记录摘要。

## 功能

- **存储**：每个工作区一个 `node:sqlite` 数据库文件（默认 `<工作区>/.dsh/shared-context.db`），按工作区隔离。
- **写工具** `context_write`：写入/更新一条上下文记录（决策、结论、待办、事实、摘要）。
- **读工具** `context_read`：按时间倒序读取记录，支持 `kind` 过滤与标题/内容子串搜索。
- **删工具** `context_delete`：按记录 id 删除。
- **自动注入**：`ctx.systemPrompt.context` 注册 `shared-context` 段，每次组装提示词时同步读库，把工作区最近 N 条（默认 20 条）记录注入 runtime-context 快照。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `maxInjectRecords` | `20` | 每个 turn 自动注入的最大记录数 |
| `injectContentChars` | `320` | 每条注入记录正文的最大字符数 |
| `dbFileName` | `shared-context.db` | 工作区上下文目录下的 SQLite 文件名 |
| `dirName` | `.dsh` | 工作区根目录下存放数据库的目录名 |

## 挂载

在 agent preset 的 `agent.cordis.yml` 中加入一行：

```yaml
- id: shared-context
  name: '@deepseek-ai/dsh-shared-context'
```
