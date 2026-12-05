# shared-context

English | [中文](README.zh.md)

Cross-conversation shared workspace context: one SQLite database per workspace persists context records written by any conversation in that workspace and auto-injects the most recent record summaries into every new conversation.

The memory roles follow the Hermes four-piece model: `user-profile` (who the user is — preferences, habits, communication style), `memory-note` (declarative environment/project/tool facts), skills (procedures, owned by the tool-skill write loop), and SOUL (the user-authored agent identity file).

## Features

- **Storage**: one `node:sqlite` database file per workspace (default `<workspace>/.dsh/shared-context.db`), isolated per workspace; records carry a `createdBy` provenance (`user` / `agent` / `distiller` / `auto`).
- **Write tool** `context_write`: create or update one context record (decision, conclusion, todo, fact, summary, user profile, memory note). `user-profile` and `memory-note` have character budgets (default 1375 / 2200); an over-budget result tells the model to merge in the same pass — update overlapping records in place, delete stale ones, then add the new entry.
- **Read tool** `context_read`: read records newest-first, with `kind` filtering and title/content substring search.
- **Delete tool** `context_delete`: delete by record id.
- **Automatic injection**: registers the `shared-context` context on `ctx.systemPrompt.context`. Confirmed `user-profile` records (without the `staged` tag) and `memory-note` records inject as full-content blocks, snapshotted once per session (writes land immediately; injection refreshes next session); other kinds inject as index summaries (default: 20 most recent). Distiller-inferred preferences carry the `staged` tag, stay out of the injected block, and graduate when the user confirms and the tag is removed.
- **SOUL identity**: reads `<workspace>/.dsh/SOUL.md` and `<dshHome>/SOUL.md` (user-authored) into the stable system-prompt layer (order 50, mtime-cached for byte-stability within a session). SOUL answers "who am I" (the user defines the agent) — the opposite direction of USER (the agent observes the user).
- **Review distillation**: every N turns (default 10) and at agent disposal, one auxiliary LLM call distills the conversation increment into strict JSON routed to each store: skills → `<workspace>/.dsh/skills/<name>/SKILL.md` (existing skills are never overwritten), userProfile → `user-profile` (staged), memoryNotes → `memory-note`, knowledge → `note` (tag `domain-knowledge`). Subagent sessions are never distilled (recursion immunity).
- **Scheduled background review (time-based)**: `reviewStartupDelayMs` (default 5s) after process startup, a catch-up pass reviews **persisted sessions produced while the harness was down**; afterwards one pass runs every `reviewIntervalMinutes` (default 360). The reviewer reads the complete logical session corpus through `ctx.sessionQuery` (live + persisted), keeps per-session event bookmarks in `<dshHome>/review-state.json`, and distills only events newer than the bookmark. Model routing folds the session's own request header, falling back to `reviewProvider`/`reviewModel`. This leg is driven purely by wall-clock time — no live conversation required.
- **Auto-capture**: goal completion/blockage, user confirmation phrases, and explicitly stated user preferences (e.g. "以后都…", "我不喜欢…") are persisted automatically; preferences write straight to `user-profile` (createdBy `user`).
- **Platform/environment hints (reserved)**: when `platformHint` / `environmentHint` are configured, they inject as a stable section (order 45) for multi-platform deployments.

## Config

| Field | Default | Meaning |
| --- | --- | --- |
| `maxInjectRecords` | `20` | Maximum records auto-injected per turn |
| `injectContentChars` | `320` | Maximum characters of each injected record's summary |
| `dbFileName` | `shared-context.db` | SQLite file name under the workspace context directory |
| `dirName` | `.dsh` | Directory name under the workspace root holding the database |
| `userProfileChars` | `1375` | Character budget of the injected USER profile block |
| `memoryNoteChars` | `2200` | Character budget of the injected MEMORY note block |
| `soul` / `soulFileName` | `true` / `SOUL.md` | SOUL identity injection switch and file name |
| `dshHome` | `$DSH_HOME` or `~/.dsh` | Harness home override for the global SOUL file |
| `platformHint` / `environmentHint` | empty | Reserved stable platform/environment hints |
| `distill` | `true` | Background review distillation switch |
| `distillEveryTurns` | `10` | Turns between distillations |
| `distillOnDispose` | `true` | Distill the remaining conversation at agent disposal |
| `distillMinChars` | `400` | Minimum new conversation text to attempt a distillation |
| `distillMaxTokens` | `2000` | Maximum output tokens of one distillation call |
| `distillProvider` / `distillModel` | empty | Provider/model override for distillation (empty follows the session route) |
| `review` | `true` | Scheduled time-based background review switch (independent of conversation turns) |
| `reviewIntervalMinutes` | `360` | Minutes between background review passes (6 hours) |
| `reviewStartupDelayMs` | `5000` | Delay before the first startup catch-up pass, in milliseconds (reviews sessions from while the harness was down) |
| `reviewMaxSessions` | `50` | Maximum sessions inspected per review pass, newest first |
| `reviewProvider` / `reviewModel` | empty | Routing override for background review (empty folds the session's own request header) |
| `autoSummarize` / `autoCapture` | `true` | Disposal auto-summary / decisive-moment auto-capture |
| `summaryProvider` / `summaryModel` / `summaryMaxTokens` / `minSummaryChars` | — | Auto-summary model and thresholds |

## Mounting

Add one entry to the agent preset's `agent.cordis.yml`:

```yaml
- id: shared-context
  name: '@deepseek-ai/dsh-shared-context'
```
