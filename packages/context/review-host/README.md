# @deepseek-ai/dsh-review-host

English | [中文](README.zh.md)

Host-plane time-based background review: distills persisted sessions on a wall-clock schedule, with an optional one-shot mode for external triggers.

The reviewer core lives in `@deepseek-ai/dsh-shared-context` (registered per agent preset); this package mounts a second instance at the **host plane** so review keeps running even when no conversation is open. Both instances share one bookmark file (`<dshHome>/review-state.json`), one in-process mutex, and one cross-process lock, so a session is never double-distilled.

Requires `ctx.llm` (`inject: ['llm']`); `ctx.sessionQuery` and `ctx.appExit` are read optionally through `ctx.get`.

## Modes

- **Scheduled (default)**: a startup catch-up pass after `startupDelayMs` (default 5s — covers sessions produced while the harness was down), then one pass every `intervalMinutes` (default 360 = 6h).
- **One-shot**: with `once: true` or the environment variable `DSH_REVIEW_ONCE=1`, exactly one catch-up pass runs and the plugin then requests process exit via `ctx.appExit`. A system scheduled task (e.g. Windows Task Scheduler) boots a short-lived `dsh` process with that variable to trigger an unattended review round.

## Config

| Field | Default | Meaning |
| --- | --- | --- |
| `intervalMinutes` | `360` | Minutes between scheduled review passes |
| `startupDelayMs` | `5000` | Delay before the first startup catch-up pass |
| `maxSessions` | `50` | Maximum sessions inspected per pass, newest first |
| `minChars` | `400` | Minimum new conversation text to attempt a distillation |
| `maxTokens` | `2000` | Maximum output tokens of one distillation call |
| `provider` / `model` | empty | Routing override (empty folds the session's own request header) |
| `userProfileChars` | `1375` | USER profile character budget |
| `memoryNoteChars` | `2200` | MEMORY note character budget |
| `dirName` | `.dsh` | Directory name under the workspace root holding memory data |
| `dshHome` | `$DSH_HOME` or `~/.dsh` | Harness home for the bookmark file |
| `once` | `false` | One-shot external-trigger mode (env `DSH_REVIEW_ONCE=1` also enables it) |

## Mounting

Add one row to a host-plane bundle patch (e.g. `packages/bundle/web-app/cordis.patch.yml`):

```yaml
- insert:
    - id: review-host
      name: '@deepseek-ai/dsh-review-host'
```
