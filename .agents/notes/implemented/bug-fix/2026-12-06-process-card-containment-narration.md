# Agent Note: Process detail containment and open stage summaries

Status: implemented

English | [中文](2026-12-06-process-card-containment-narration.zh.md)

## Problem

The process-detail viewport was capped at 180px, but its inner scroll overflow was also counted in the chat root's `scrollHeight`, creating a large blank region below the conversation. Separately, every stage summary used a second disclosure row whose initial state was closed, so opening the parent process card still did not reveal the conclusion.

## Decision

Add `contain: layout` only to the process-detail viewport. This prevents nested overflow from propagating to ancestor scroll measurements without imposing a contained size or changing the 180px cap and internal scrolling.

Keep each narration step in its original process seat, render it as an independent visual block, and initialize its disclosure to open. Readers can collapse one summary without affecting sibling summaries or the parent process card. No message protocol, ordering, or scroll-follow logic changes.

An attribute-scoped component counter-rule preserves the block border and radius under pixterm's broad `!important` resets without modifying the skin plugin.

## Alternatives considered

- **Contain the whole process card.** This also stopped the leak but created a broader layout boundary than necessary.
- **Clip the chat root.** This masked the outer symptom while leaving the chat root's own abnormal `scrollHeight` and risking legitimate overlays and rails.

## Consequences

The inner list can continue growing and scrolling while the chat root's `scrollHeight` stays equal to its real layout height. Completed and running turns preserve their existing first/latest-item behavior. Stage conclusions are readable as soon as the parent card opens.

## Testing

- Nine focused and recovery-related files: 199/199 tests passed.
- Real sandbox running-turn checks: 20/20 passed, including simulated growth, independent collapse, and mobile overflow.
- History, completed-turn, tool-detail, and legacy empty-seat checks: 10/10 passed.
- Full host, client, and web builds passed; the generated bundle contains `contain: layout`, the narration block styles, and `useState(true)`.
- Actual 3080 pixterm checks: 20/20 passed, including computed 2px left border and 8px radius; the final chat-view file also passed 50/50 tests.
