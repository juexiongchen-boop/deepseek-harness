# @deepseek-ai/dsh-error-lessons-guard

English | [中文](README.zh.md)

Point-of-action advisory reminders for pitfalls that were already distilled into the global error whiteboard's lessons table (`~/.dsh/errors.db`, maintained by the `errors.mjs` CLI). The stable-layer `LESSONS.md` export presents the rules at conversation start; this guard fires exactly when a tool call is about to repeat a known mistake, so the lesson lands at the moment it matters.

Batch one is advisory only: the guard never appears in the tool list, never vetoes, never rewrites, and warns at most once per rule per agent (a new conversation gets a fresh reminder). Warnings ride the post-execute decision's `additionalContexts` with source `{kind: 'plugin', plugin: 'error-lessons-guard'}`, the same delivery as `repeat-tool-reminder`.

## Configuration

```yaml
- id: error-lessons-guard
  name: '@deepseek-ai/dsh-error-lessons-guard'
  # config:
  #   enabled: true        # master switch (default true)
  #   rules: []            # rule ids to enable; empty = every built-in rule
```

Unknown rule ids throw at load time: a typo must not silently disable a guard the operator believes is active.

## Built-in rules (batch one)

| id | tools | fires when | lesson |
| --- | --- | --- | --- |
| `pwsh-tilde-path` | `pwsh` | a native-command path uses `~/` | PowerShell does not expand `~`; use `$env:USERPROFILE` |
| `pwsh-andand` | `pwsh` | the command contains `&&` | Windows PowerShell 5.1 has no `&&`; use `;` or two calls |
| `ps-write-bom` | `pwsh` | `Set-Content`/`Out-File -Encoding UTF8` | PS 5.1 writes a BOM; downstream .mjs/JSON reads may break |
| `ps1-non-ascii` | `write`, `edit` | a `.ps1` file gets non-ASCII content | PS 5.1 reads BOM-less UTF-8 as GBK; keep .ps1 pure ASCII |
| `inline-quoting` | `pwsh` | inline `node -e` / `python -c` with quotes | shell quoting is fragile; write a temp script file instead |
| `excel-write-lock` | `write` | overwriting `.xlsx`/`.xlsm`/`.csv` | probe the file lock first; a busy target fails EBUSY |
