# Local startup self-check

English | [中文](README.zh.md)

This source-checkout extension checks the local Web profile without a model request. It is separate from official bundles and uses the existing CLI composition, environment loader and Cordis command registry. Configuration lives in [self-check.config.json](self-check.config.json); implementation rationale lives in the [Agent Note](../../../.agents/notes/implemented/process/2026-09-05-local-startup-self-check.md).

## Usage

```sh
pnpm run doctor --quick
pnpm run doctor
pnpm run doctor:watch
pnpm run dsh:checked
pnpm run test:self-check
```

`--quick` checks source prerequisites, frontend presence, profile composition and direct environment mappings. The full command additionally runs configured checks in order, rebuilds Host and Client artifacts, builds the Web entry and starts a fresh Web process on an OS-assigned loopback port. It waits for the CLI's settled-tree URL and HTTP 200 containing the boot document marker, then stops its child. Full checks stop at the first failed stage. Neither mode sends a model prompt.

`doctor:watch` runs a full check initially and after source changes settle. Runs are serialized; changes during a run request one subsequent run. Build outputs are excluded. Existing local profile patch and environment files are watched; restart the watcher after creating new configuration files or changing inherited environment variables. Keep this command running to receive automatic checks; Git commits are not required.

`dsh:checked` runs quick preflight and then launches Web with a temporary overlay that mounts `/doctor`. The command runs quick checks in the active process environment and does not start another Web server. The original `pnpm dsh web` remains the upstream entry and does not automatically mount this extension. Use `pnpm run doctor`, because `pnpm doctor` names pnpm's own command.

## Architecture and ownership

| Component | Responsibility |
|---|---|
| Independent CLI | Runs before Harness boot, loads the CLI's environment layers, watches changes, writes reports and supplies the plugin overlay |
| Shared checks | Composes the actual profile through the CLI, diagnoses direct environment mappings, runs configured builds and verifies fresh startup |
| Process owner | Bounds duration and captured output, handles cancellation and waits for owned child termination |
| Cordis plugin | Registers the human `/doctor` command through a reversible effect; command outcomes use the existing command log |

The independent runner remains available when the plugin tree cannot boot. It does not require changes to the agent loop. The source code, invocation rules, mutable deployment configuration and decision rationale each have their own owner instead of duplicating the implementation in prompts.

## Configuration and report

The JSON file supplies `profile`, ordered CLI `patches`, explicit `requiredEnv`, check argv and timeouts, output retention, HTTP timeout, shutdown allowance, watch roots and debounce interval. Check commands execute Node with literal arguments, not a shell. The built-in startup probe requires a Web-compatible profile. Environment precedence is inherited process, project `.env`, then Harness-home `.env`, as implemented by the CLI; Windows user-registry values are not silently copied into the process.

The latest report is written to `.artifacts/self-check/latest.json`. Each result has an identifier, `PASS`, `WARN` or `FAIL`, and a correction. A failure returns exit code 1; invalid CLI arguments return 2. A quick success never proves a fresh boot. Raw child output and configuration dumps are retained only in bounded process memory and never copied into reports; public diagnostics omit secret values. The checked live launch uses ordinary Harness console output.

## Acceptance rules

- Run the full check after a completed code/configuration change affecting Web startup; quick checks do not replace it.
- Run behavior-specific tests for the changed feature as well; startup checks do not establish chat or UI correctness.
- Report the failed check and all unexecuted stages. Do not remove a plugin, inject a dummy credential, change a test threshold or suppress a failure to obtain a pass.
- Re-run after repairs. Retain user modifications; self-check does not reset Git, upgrade dependencies, edit credentials or rewrite user patches.

## Known limitations and deferred work

Full checks build artifacts and boot the actual local plugin composition. Enabled MCP integrations may connect externally or start their own services; secondary fixed ports can conflict with an already-running instance. Stop that instance before a full startup test. The CLI may initialize its normal profile root and module fallback; this is not a read-only simulation. Windows smoke cleanup terminates the owned process tree forcibly; Unix first requests graceful shutdown.

Direct `config.env` references are checked without evaluating arbitrary JavaScript. Conditional plugin rows yield warnings for missing values; a real boot decides their validity. Other required fields and missing modules are detected by builds or actual startup. The HTTP probe does not render a browser or validate application RPCs, credentials against provider APIs, or long-context execution. Browser and provider tests remain separate. Checks cannot guarantee future network availability. Concurrent doctor invocations from different terminals are not coordinated; use one watcher.

## Model Experience

The extension does not add model tools or prompt text and makes no LLM request. Human command results are recorded by the existing command runtime. It does not alter token accounting or KV-cache behavior.
