# shared-context

[English](README.md) | 中文

跨对话共享工作区上下文：每个工作区一个 SQLite 数据库，持久化该工作区内任何对话写入的上下文记录，并在每个新对话开始时自动注入最近的记录摘要。

记忆角色对齐 Hermes 四件套：`user-profile`（用户是谁——偏好/习惯/沟通风格）、`memory-note`（环境/项目/工具的声明式事实）、skills（流程，由 tool-skill 的写回路承担）、SOUL（用户手写的 agent 身份文件）。

## 功能

- **存储**：每个工作区一个 `node:sqlite` 数据库文件（默认 `<工作区>/.dsh/shared-context.db`），按工作区隔离；记录带 `createdBy` provenance（`user` / `agent` / `distiller` / `auto`）。
- **写工具** `context_write`：写入/更新一条上下文记录（决策、结论、待办、事实、摘要、用户档案、环境笔记）。`user-profile` 与 `memory-note` 有字符预算（默认 1375 / 2200），超预算时工具结果会提示合并：就地更新重叠记录、删除过时记录，再写新条目。
- **读工具** `context_read`：按时间倒序读取记录，支持 `kind` 过滤与标题/内容子串搜索。
- **删工具** `context_delete`：按记录 id 删除。
- **自动注入**：`ctx.systemPrompt.context` 注册 `shared-context` 段。`user-profile`（去掉 `staged` 标签的确认条目）与 `memory-note` 以全文分块注入，每个会话冻结一次快照（写盘即时、注入下一会话刷新）；其余 kind 以索引摘要注入（默认最近 20 条）。distiller 推断的偏好带 `staged` 标签，不进注入块，用户确认后去标签转正。
- **SOUL 身份**：读取 `<工作区>/.dsh/SOUL.md` 与 `<dshHome>/SOUL.md`（用户手写），注入 stable 系统提示词层（order 50，mtime 缓存保持会话内字节稳定）。SOUL = 我是谁（用户定义 agent），与 USER（agent 观察用户）方向相反。
- **复盘蒸馏**：每 N 轮（默认 10）+ agent dispose 时，用一次辅助 LLM 调用把对话增量蒸馏为严格 JSON 并路由落盘：skills → `<工作区>/.dsh/skills/<name>/SKILL.md`（已存在则跳过）、userProfile → `user-profile`（staged）、memoryNotes → `memory-note`、knowledge → `note`（tag `domain-knowledge`）。子代理会话不复盘（递归免疫）。
- **定时后台复盘（时间触发）**：进程启动 `reviewStartupDelayMs`（默认 5s）后补跑一次——把 **DSH 停机期间产生、已持久化的会话**逐一复盘；之后每 `reviewIntervalMinutes`（默认 360 分钟）再跑一次。通过 `ctx.sessionQuery`（live + 持久化会话全集）读取完整事件日志，按 `<dshHome>/review-state.json` 里的每会话事件书签只蒸馏**新增事件**；模型路由优先折叠会话自己的 request header，缺省用 `reviewProvider`/`reviewModel`。与对话轮次无关——完全按时间驱动，没有进行中的对话也会触发。
- **自动捕获**：目标达成/受阻、用户拍板短语、用户明确表达的偏好（如「以后都…」「我不喜欢…」）自动落库，偏好直写 `user-profile`（createdBy `user`）。
- **平台/环境 hint（预留）**：配置 `platformHint` / `environmentHint` 后以 stable 段注入（order 45），供多平台部署使用。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `maxInjectRecords` | `20` | 每个 turn 自动注入的最大记录数 |
| `injectContentChars` | `320` | 每条注入记录正文的最大字符数 |
| `dbFileName` | `shared-context.db` | 工作区上下文目录下的 SQLite 文件名 |
| `dirName` | `.dsh` | 工作区根目录下存放数据库的目录名 |
| `userProfileChars` | `1375` | USER 档案注入块的字符预算 |
| `memoryNoteChars` | `2200` | MEMORY 笔记注入块的字符预算 |
| `soul` / `soulFileName` | `true` / `SOUL.md` | SOUL 身份文件注入开关与文件名 |
| `dshHome` | `$DSH_HOME` 或 `~/.dsh` | 全局 SOUL 的 harness home 覆盖 |
| `platformHint` / `environmentHint` | 空 | 预留的 stable 平台/环境提示 |
| `distill` | `true` | 后台复盘蒸馏开关 |
| `distillEveryTurns` | `10` | 每多少轮触发一次蒸馏 |
| `distillOnDispose` | `true` | agent dispose 时蒸馏剩余对话 |
| `distillMinChars` | `400` | 触发蒸馏的最小新增对话字符数 |
| `distillMaxTokens` | `2000` | 单次蒸馏调用的最大输出 token |
| `distillProvider` / `distillModel` | 空 | 蒸馏用的 provider/model 覆盖（空=跟随会话路由） |
| `review` | `true` | 定时后台复盘开关（时间触发，与对话轮次无关） |
| `reviewIntervalMinutes` | `360` | 两次后台复盘之间的分钟数（6 小时） |
| `reviewStartupDelayMs` | `5000` | 启动后首次补跑复盘的延迟毫秒数（复盘停机期间的会话） |
| `reviewMaxSessions` | `50` | 每次复盘最多检查的会话数（新→旧） |
| `reviewProvider` / `reviewModel` | 空 | 后台复盘的路由覆盖（空=折叠会话自己的 request header） |
| `autoSummarize` / `autoCapture` | `true` | dispose 自动摘要 / 决定性时刻自动捕获 |
| `summaryProvider` / `summaryModel` / `summaryMaxTokens` / `minSummaryChars` | — | 自动摘要的模型与阈值 |

## 挂载

在 agent preset 的 `agent.cordis.yml` 中加入一行：

```yaml
- id: shared-context
  name: '@deepseek-ai/dsh-shared-context'
```
