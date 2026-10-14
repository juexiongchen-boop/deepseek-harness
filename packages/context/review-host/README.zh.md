# @deepseek-ai/dsh-review-host

[English](README.md) | 中文

主机层面的定时后台复盘：按挂钟时间蒸馏已持久化的会话，并提供一次性模式供外部触发器使用。

复盘核心在 `@deepseek-ai/dsh-shared-context`（按 agent preset 注册）；本包在**主机层面**再挂一个实例，让没有对话打开时复盘也持续运行。两个实例共享同一个书签文件（`<dshHome>/review-state.json`）、同一个进程内互斥与跨进程锁，因此同一个会话绝不会被重复蒸馏。

需要 `ctx.llm`（`inject: ['llm']`）；`ctx.sessionQuery` 与 `ctx.appExit` 通过 `ctx.get` 可选读取。

## 模式

- **定时（默认）**：启动后延迟 `startupDelayMs`（默认 5s）先补跑一次（覆盖 DSH 停机期间产生的会话），之后每 `intervalMinutes`（默认 360 = 6 小时）跑一轮。
- **一次性**：`once: true` 或环境变量 `DSH_REVIEW_ONCE=1` 时，只跑一次补跑，完成后经 `ctx.appExit` 请求进程退出。系统计划任务（如 Windows 任务计划）带该变量启动一个短命的 `dsh` 进程，即可触发一轮无人值守复盘。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `intervalMinutes` | `360` | 两次定时复盘之间的分钟数 |
| `startupDelayMs` | `5000` | 首次启动补跑前的延迟毫秒数 |
| `maxSessions` | `50` | 每轮最多检查的会话数（新→旧） |
| `minChars` | `400` | 触发蒸馏的最小新增对话字符数 |
| `maxTokens` | `2000` | 单次蒸馏调用的最大输出 token |
| `provider` / `model` | 空 | 路由覆盖（空=折叠会话自己的 request header） |
| `userProfileChars` | `1375` | USER 档案字符预算 |
| `memoryNoteChars` | `2200` | MEMORY 笔记字符预算 |
| `dirName` | `.dsh` | 工作区根目录下存放记忆数据的目录名 |
| `dshHome` | `$DSH_HOME` 或 `~/.dsh` | 书签文件所在的 harness home |
| `once` | `false` | 一次性外部触发模式（环境变量 `DSH_REVIEW_ONCE=1` 同样启用） |

## 挂载

在主机面 bundle patch（例如 `packages/bundle/web-app/cordis.patch.yml`）中加一行：

```yaml
- insert:
    - id: review-host
      name: '@deepseek-ai/dsh-review-host'
```
