---
name: dsh-reverse-dataflow-debugging
description: Use when a UI surface in the deepseek-harness Web GUI renders but misbehaves — a chat/trajectory row that will not expand, missing input/output content, a wrong state dot, a card that never appears — especially when a sibling surface works correctly, to translate the symptom into the exact boolean condition that fails, trace the data lineage backwards to the contract break at the producer, fix it there following an existing in-repo paradigm, and verify the full chain including delivery semantics for already-recorded data. 中文触发：工具调用/卡片无法展开、不能点开或下拉查看、看不到（输入/输出/运行）内容、结果显示不出来、状态点/图标不对、某个行能展开另一个却不能、界面显示了但行为不对。
---

# Reverse-Dataflow Debugging

**UI is a function of data.** Any rendering or interaction defect is data that failed to satisfy a downstream contract at some layer. Do not patch the symptom; find the contract break. This skill is the diagnosis-and-fix sequence for that failure class, anchored to the tool-call rendering pipeline where it was proven (a settled `bash` row that would not expand while `str_replace_editor` rows did).

## Step 1 — Establish a control group

Before opening any file, name a sibling that works: same surface, same era, different behavior. "Bash rows don't expand" is a guess factory; "**Tool call rows expand, Bash rows don't**" is a diff target. Two like things taking different branches through the same screen means the divergence lives in a type-keyed dispatch, not in shared chrome. If no control group exists in the product, build one in a fixture or test.

## Step 2 — Translate the symptom into a boolean expression

Never stop at "it doesn't work." Read the component and restate the symptom as the exact condition that evaluates wrong:

```
row is not expandable
  ⇔ BashRow: expandable === false
  ⇔ terminal === null && genericError === false        (bash-sample.tsx)
  ⇔ terminalCardModel(block) returned null
  ⇔ block.resultView?.card !== 'terminal'              (terminal-card-model.ts)
```

Once the symptom is an expression, "why is it broken" becomes "who produces this expression's inputs." In this repo the usual suspects are the pure row-model derivations under `packages/client/ui-tool/src/client/tool/models/` — every expand/collapse/card decision is computed there, in one place, off the frozen call slice.

## Step 3 — Trace the data lineage backwards

Walk from consumer to producer, asking of each field exactly one question: **who writes this?** The direction matters — forward reading ("everything is registered") hides the break; backward reading stops at it. The tool-call rendering lineage in this repo:

```
Chat row: ToolCallTree → keyed slot 'tool.call.toolview' (entryKey = wire tool name)
          → BashRow / GenericToolCard → ToolRow           (ui-tool)
  ← row models: tool-call-model.ts, terminal-card-model.ts — pure derivations
    ← conversation snapshot: RunningToolCall / ToolResultNode carrying callView/resultView
      ← api-proxy viewFor(): calls the tool's presentCall/presentResult AT DELIVERY TIME
        (packages/host/apiproxy/src/api-proxy.ts — live events and history pages alike,
         history pairs a result to its call via backscanArgs)
      ← the tool definition: defineTool({ presentCall, presentResult })   ← the contract break
```

The break for the non-expanding bash row was at the last node: `tool-bash-persistent` declared `presentCall` but no `presentResult`, so settled calls never carried a terminal result view and the row's expand gate could never open. Presenter misses soft-fall by design (`viewFor` catches and ships the event viewless), so nothing logs an error — silence is the failure mode.

## Step 4 — Fix at the producer, and let the paradigm write the code

Fix the layer where the contract broke. Relaxing the consumer's condition (e.g. widening `expandable` in `BashRow`) creates a second source of truth and masks the next producer that forgets the contract.

Then do not invent the fix — **copy the closest in-repo paradigm**, including its imports, dependency declaration, and comment style. For tool presentation the paradigms are `packages/shell/tool-bash/src/index.ts` (`presentBashCall` / `presentBashResult`) and `tool-pwsh`; the view contract types live in `packages/core/tools/src/presentation.ts`; the exit-marker round-trip (`[exit code: N]` ⇄ card pill) is owned by `parseExitStatus` in `packages/shell/shell/src/render.ts` — reuse it rather than re-parsing. A copied-paradigm fix reads as obviously correct in review; a novel one invites scrutiny.

## Step 5 — Answer the boundary three questions, with tests

| Question | The bash-row case |
|---|---|
| Is the happy path right? | Successful command → terminal card, `exitCode: 0`, no pill |
| Does the error path degrade gracefully? | `isError` → generic fenced card, full error reachable via the IN/OUT fallback |
| Does empty/extreme input survive? | A failing command with no output renders a BARE `[exit code: 7]` marker — and `parseExitStatus` anchors on a preceding newline, so the pill would have been lost without anchoring it first |

The third question is where hidden preconditions of the reused helpers surface. Read the helper's doc comment for its stated contract ("requiring a leading newline…") before trusting it with your producer's output shape.

## Step 6 — Confirm the fix's effective semantics

Determine whether the fix reaches **already-recorded data** or only new data, and say so explicitly. Here the views are computed at event delivery from the currently registered tool definitions — not persisted in the session log — so reloading an old session renders it with the new cards. Had the views been persisted, the honest answer would have been "new sessions only."

## Step 7 — Verify the whole chain, then delivery

- Types: `npx tsc -b <pkg>/tsconfig.json` (new dependency ⇒ update `package.json` peer+dev deps, the tsconfig project `references`, and run `pnpm install --filter <pkg>` to relink).
- Tests: `npx vitest run <pkg> --config vitest.config.ts`.
- Lint: `npx tsx scripts/run-oxlint.ts <path>` (this repo lints with oxlint, not eslint).
- Build artifact: `pnpm build:lib`, then grep the built `lib/` output for the new symbol — a fix that never reaches the served artifact reads exactly like a fix that does not work. See [dsh-layered-text-drift](../dsh-layered-text-drift/SKILL.md) for the full delivery-verification discipline (positive controls, hard refresh, which build serves which surface).

## One-page checklist

```
□ Control group named? (which sibling behaves correctly?)
□ Symptom restated as a boolean expression in the component?
□ Data lineage traced to the producer? (not patched at the consumer)
□ Fix copied from the closest existing paradigm?
□ Boundary three questions answered with tests? (happy / error / empty)
□ Effective semantics confirmed? (does recorded data benefit?)
□ Full chain verified? (types → tests → lint → built artifact → live surface)
```

## Anti-patterns

- Debugging "doesn't work" without a working sibling to diff against.
- Widening a consumer's acceptance condition to accommodate a producer that broke the contract.
- Inventing a new fix pattern when the repo already ships the same solution in a sibling package.
- Trusting a reused helper with an input shape its documented contract excludes (the bare-marker case).
- Declaring victory at "tests pass" without confirming the built artifact carries the change.
- Assuming old data stays broken (or fixed) without checking whether the layer computes at write time or at delivery time.
