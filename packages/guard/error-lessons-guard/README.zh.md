# @deepseek-ai/dsh-error-lessons-guard

[English](README.md) | 中文

针对「全局错题库 lessons 表（`~/.dsh/errors.db`，由 `errors.mjs` CLI 维护）已蒸馏过的坑」的**动作现场提醒**。stable 层的 `LESSONS.md` 在对话开始时展示规则；本守卫在工具调用即将重蹈覆辙的那一刻精准提醒，让教训落在最起作用的时间点。

第一批仅建议：守卫不出现在工具列表、不否决、不改写，每条规则每个 agent 最多提醒一次（新对话会重新获得提醒）。警告通过 post-execute 决策的 `additionalContexts` 传递（来源 `{kind: 'plugin', plugin: 'error-lessons-guard'}`），与 `repeat-tool-reminder` 同一投递机制。

## 配置

```yaml
- id: error-lessons-guard
  name: '@deepseek-ai/dsh-error-lessons-guard'
  # config:
  #   enabled: true        # master switch (default true)
  #   rules: []            # rule ids to enable; empty = every built-in rule
```

配置了不存在的规则 id 会在加载时抛错：拼写错误绝不能静默禁掉你以为开着的守卫。

## 内置规则（第一批）

| id | 工具 | 触发时机 | 教训 |
| --- | --- | --- | --- |
| `pwsh-tilde-path` | `pwsh` | 原生命令路径用了 `~/` | PowerShell 不展开 `~`；改用 `$env:USERPROFILE` |
| `pwsh-andand` | `pwsh` | 命令含 `&&` | Windows PowerShell 5.1 没有 `&&`；用 `;` 或拆两条 |
| `ps-write-bom` | `pwsh` | `Set-Content`/`Out-File -Encoding UTF8` | PS 5.1 会写 BOM；下游 .mjs/JSON 读取可能出错 |
| `ps1-non-ascii` | `write`、`edit` | 向 `.ps1` 写入非 ASCII 内容 | PS 5.1 把无 BOM UTF-8 当 GBK 读；.ps1 保持纯 ASCII |
| `inline-quoting` | `pwsh` | 内联 `node -e` / `python -c` 带引号 | 命令行引号转义易翻车；落盘临时脚本再跑 |
| `excel-write-lock` | `write` | 覆写 `.xlsx`/`.xlsm`/`.csv` | 先探测文件锁；被占用时覆写会 EBUSY |
