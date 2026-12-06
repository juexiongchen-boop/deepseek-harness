# AGENTS.md

DeepSeek Harness is a plugin-based agent harness on vendored Cordis: **everything is a plugin**. Read [docs/architecture.md](docs/architecture.md) before changing `packages/`; follow [docs/AGENTS.md](docs/AGENTS.md) for documentation.

## Pre-release stance: foundation over blast radius

**Remove this section at the first tagged release.** With no external consumers, prefer the correct foundation over compatibility shims: rename or repackage freely and update every reference together. Backends reject old on-disk formats. SQLite uses monotonic `SCHEMA_VERSION`; `dsh-session` keeps `SESSION_FORMAT_VERSION` at `0` with no compatibility promise.

## Repository layout

```
vendor/      Vendored Cordis; manifest and sync in vendor/README.md
packages/    @deepseek-ai/dsh-<pkg> workspaces at packages/<group>/<pkg>/
  core/        product spine: session, prompts, tools, agent loop
  api/         Remote BFF and Typert RPC gateway
  typert/      type graph, loader and runtime registry
  llm/         LLM Service Definition/Consumer and DeepSeek providers
  e2b/         E2B POC: sandbox and adapters
  shell/       shell capability, local/pwsh providers and Consumers
  subprocess/  subprocess capability and process-tree provider
  terminal/    persistent sessions
  fs/          filesystem and policy
  lsp/         language servers
  skill/       skill registry, catalog and loader
  web/         search/fetch and tool Consumer
  compaction/  compaction capability and provider
  context/     request-context plugins
  subagent/    subagent capability, providers and Consumers
  bundle/      installable profile patch layers
  workflow/    workflow capability, worker provider and Consumer
  todo/        todo_write
  plan/        plan-mode logged state
  preset/      session composition from preset cordis.yml
  guard/       loop hygiene and timeouts
  self-modification/  inspect and mount own plugins
  hooks/       Claude Code/Codex bridges and wire protocol
  session/     durable session data and telemetry
  identity/    anonymous identity
  settings/    settings capability and file provider
  credentials/ credential references and env/.env provider
  acp/         automation-only ACP server
  interaction/ approval, permission, commands and ask-user
  boot/        shared app-bin glue
  sdk/         JSON-RPC server and TypeScript client
  examples/    agent-spine CLI/ACP/JSON-RPC bins
  support/     development and test infrastructure
  util/        zero-dependency utilities
python/      Python SDK and bundled runtime
native/      node-addon-landlock-run source
examples/    runnable cordis.yml leaves (examples/AGENTS.md)
.agents/     agent workflows and notes
docs/        architecture, catalogs, postmortems and cookbook
scripts/     repository gates and generators
website/     VitePress projection of selected docs
```

Package groups: [packages/README.md](packages/README.md).

## Commands

```sh
pnpm install            # pnpm workspaces, node ^22.19 || >=24
pnpm run clean           # remove build outputs and safe residue from deleted packages
pnpm run test           # vitest unit tests
pnpm run test:coverage  # CI coverage gate: per-file 100% on packages/*/*/src
pnpm run test:e2e       # real-API tests; self-skip without DEEPSEEK_API_KEY
pnpm run test:snapshot  # keyless ACP/headless replay vs expected outputs; filter: -t <name>
pnpm run test:snapshot:record  # re-record expected outputs (needs key)
pnpm run typecheck
pnpm run lint
pnpm run duplication    # cross-file TypeScript clone detection
pnpm run build          # tsc emits lib/types, tsdown bundles runtime
pnpm run hygiene        # knip + publint + workspace constraints + NodeNext consumer check
pnpm run check:windows-wine  # ONLY when diagnosing a known Windows failure (needs wine); CI owns this signal
pnpm run doc-sync       # all documentation gates; leaf list in scripts/run-gates.ts
pnpm run website:build  # VitePress build (doubles as dead-link check)
pnpm dsh --profile headless "task"  # run one task from source (needs DEEPSEEK_API_KEY)
pnpm run demo:cordis    # the agent modifies its own runtime (needs key)
pnpm run demo:acp       # ACP automation server (needs DEEPSEEK_API_KEY)
```

### Host sandbox failures

If the agent sandbox blocks credentials, network, IPC, file watching, or nested `sandbox-exec` for `gh`, `pnpm`, builds, tests, or generators, retry unchanged with the narrowest host escalation. Require sandbox evidence; never bypass genuine failures or the product sandbox.

### Run relevant checks locally

- Local self-check or Web-startup-affecting source/config changes run `pnpm run doctor` before handoff; report failures/skips and never equate `--quick` with full validation. Use `doctor:watch` or `dsh:checked`; see [local self-check](integrations/dsh-plugins/dsh-self-check/README.md).

Use [dsh-pre-push-checks](.agents/skills/dsh-pre-push-checks/SKILL.md) before pushes and after `gh stack sync`; report executed commands and never merge with failing checks.

- Match evidence: focused behavior tests, output snapshots, `doc-sync` for docs, build/hygiene and built smokes for published paths, and real-API e2e for providers.
- Do not repeat passing checks or default to full suites. CI owns exhaustive/platform coverage, except by explicit request, for CI diagnosis, or for genuinely repo-wide changes.
- `test:coverage`, not `test`, is the CI coverage gate ([why](docs/testing.md)).

## Local recovery versions for DSH changes

- Every approved batch changing core code, runtime configuration, or `integrations/dsh-plugins/`, including design and skin plugins, follows [dsh-git-versioned-change](.agents/skills/dsh-git-versioned-change/SKILL.md).
- Protect the exact target state before editing; a HEAD tag does not cover dirty files. After verification and user acceptance, create one independent local commit on the destination branch before reporting completion. A sandbox WIP or recovery commit is not a completed product version.
- Stage explicit paths, leave unrelated dirty work untouched, and report the baseline, final commit, evidence, recovery path, and remote state. Push requires separate confirmation; destructive recovery requires an impact review and explicit approval ([decision](.agents/notes/implemented/process/2026-12-06-local-recovery-commits.md)).

## Secrets / .env

Real-API tests/demos read `DEEPSEEK_API_KEY`, optional `DEEPSEEK_BASE_URL`, and root `.env`. cordis.yml permits `!!js` (never `!js`) only for plugin `config` and entry `disabled`; use overlays for conditional composition ([primer](docs/cordis-primer.md#loader-configuration)). Never commit credentials; keyless CI e2e skips ([policy](docs/testing.md)).

## Conventions

- Packages are `@deepseek-ai/dsh-<name>`; vendored packages are rescoped and `private: true` ([mapping](docs/rescope.md)). `@deepseek-ai/cordis` is a peer and dev dependency.
- ESM only (`"type": "module"`). Use package names across packages and `.ts` in relative imports. Config subprocesses run built `lib/` under plain Node; source regressions use declared launchers. CLI source launch uses `node --import tsx/esm`; reached modules stay ESM because native TypeScript cannot cover supported engines ([details](.agents/notes/implemented/architecture/2026-07-29-dsh-source-launch-tsx-esm.md)). Raw/Web `cordis.yml` bare plugins must be resolver-manifest dependencies (`verify-cordis-config`).
- **Registrations are effects**: use `ctx.effect()` / `ctx.on()`; registry `register()` returns a disposer.
- **Runtime invariants assert owned relationships.** Use authoritative events or mutable state, not service presence, metadata, effects, or fixed examples; explain valid empty companions ([rules](packages/AGENTS.md)).
- **Typed events use declaration merging** and extensible maps. Event JSDoc includes `@mode` and payload `@param`; unsupported scoped keys use `@dshScopeScan unsupported`. Document public service inputs and non-void outputs. `SessionEventMap` members are required-on-read by default; opaque events set `ignorable: true`. Only structural changes bump `SESSION_FORMAT_VERSION` ([mechanism](.agents/notes/implemented/architecture/2026-08-10-session-log-version-mechanism.md)).
- **Switch on discriminant tags.** Closed unions end in `assertNever`; extensible unions have a documented default.
- **Waterfall listeners MUST call `next()`** to delegate ([semantics](docs/cordis-primer.md#cordis-waterfall-semantics)).
- **Model-visible ⟺ logged**: every model input must be reconstructable from session events.
- **Plugins, not loop changes**: use documented extension points; `agent-loop` changes also update `docs/architecture.md`.
- **A capability seam comprises Service Definition, Provider, and Consumer.** Split only when roles evolve independently ([glossary](docs/glossary.md#capability-seam)).
- **Prefer maintained dependencies** when they genuinely delete owned code and tests ([policy](.agents/notes/implemented/process/2026-07-26-dependencies-over-hand-rolling.md)).
- **Explicit boundaries**: defaults use the owner's `resolve(request): Spec`, never hidden `?? default` inside `run()` (`dsh-shell` template).
- **No hardcoded tunables**: deployment-varying plugin values are validated `Config` fields, not `DEFAULT_*` constants or test hooks; protocol and security constants stay fixed.
- **Misconfiguration fails loud** at load or earliest resolution; never silently skip a missing referent.
- **Opaque cross-boundary ids are branded** (`Branded<B>`), never `string`.
- **Trust TypeScript in-process.** Validate parser/config, queued, model/tool JSON, durable/file, worker, process, and wire boundaries, not statically guaranteed values.
- **Keep source and artifacts separate.** Gates/tests resolve `src` through tsconfig paths; `lib/` consumers declare build dependencies ([layout](docs/development.md#typescript-project-layout)).
- **Keep compiler faces explicit.** Each package has one aggregate except `api/remotes`; repo programs seed a face config ([layout](docs/development.md#typescript-project-layout)).
- **An empty `catch` names what it swallows** and why nothing else can reach it; `try` contains one statement.
- Do not comment on facts obvious from code.
- **Prefer symmetry for parallel values**; explain asymmetry.
- **Tests describe behavior.** Update obsolete behavior and tests together; explain changes in the PR.
- **Non-trivial changes include an Agent Note in the same PR;** only mechanical/local edits are exempt ([scope](.agents/notes/README.md#when-to-write-one)). Archived notes are frozen and non-authoritative ([policy](.agents/notes/README.md#archiving-and-deletion)).
- **Testing policy** — [docs/testing.md](docs/testing.md). Model/product-visible behavior changes add keyless snapshots through real runnable examples; package, e2e-only, and mock-only tests do not replace assembled transcripts. Fixtures replay on macOS/Linux; fix fixtures, not normalizers.
- **Decide tool UI render intent up front** (`generic`/`terminal`/`diff`, `locations`); presentation methods are pure over `args` ([cookbook](docs/cookbook/adding-a-tool.md)).
- **Plan unit, e2e, and snapshot coverage** for seams, lifecycle paths, and transcript output; add missing snapshot-harness support in the same change.
- **Choose PR history deliberately.** Split independent changes; fix introducing PRs before propagation. Reviewed standalone/stacked PRs may merge-forward or rebase. Rewrites use `--force-with-lease`, never raw `--force`; preserve in-progress checkpoints ([rationale](.agents/notes/implemented/process/2026-08-02-native-github-stacks-and-optional-rebases.md)).
- **Labels:** one PR `kind/*`, all material `area/*`, and native Issue Type ([taxonomy](.agents/notes/implemented/process/2026-08-08-unified-github-label-taxonomy.md)).
- TODO markers: `FIXME`/`TODO`/`XXX` by urgency ([semantics](docs/development.md)).
- Files end with exactly one trailing newline; `git diff --cached --check` gates it.

## Defensive patterns

Read [docs/defensive-patterns.md](docs/defensive-patterns.md) before lifecycle, concurrency, subprocess, or teardown work.

## Type safety and documentation

Everything compiles under `strict: true` with `noImplicitAny`; every remaining `any` explains why narrowing is infeasible. Every module and export has concise JSDoc for its non-obvious contract; function-like exports include `@param`/`@returns`, as enforced by `verify-export-jsdoc`. Heritage-declared members, plugin-protocol slots, and constructors keep their docs at the declaring Service Definition, protocol, or class.

Comments and docs state complete contracts and context, not reasoning transcripts. Use direct, concrete terms. Do not use metaphors. Before writing `contract`, `boundary`, or `shape`, ask whether a more exact term names the subject: write `response fields`, `JSON validation`, or `ESM exports` instead of `response shape`, `validation boundary`, or `module shape`. Keep `contract` for preconditions, postconditions, invariants, compatibility promises, and other obligations that callers, callees, implementers, providers, producers, or consumers rely on. Keep a literal process, wire, security, transaction, or lifecycle boundary. Do not narrate control flow or tests, preserve review history, or restate code. Keep behavior, failure, timing, ownership, and safe-use facts; link the rationale. Use [dsh-prose-standard](.agents/skills/dsh-prose-standard/SKILL.md) for decisions. Wire mechanically checkable invariants into an executed top-level gate and prove each changed acceptance path rejects an invalid case. Use narrow, justified exceptions instead of disabling a rule globally.

Docs accompany every code change: update affected README and JSDoc contracts together. Routine bilingual work follows [docs/AGENTS.md](docs/AGENTS.md); only explicit user invocation may run `dsh-translate-docs`. Current-state prose, one physical line per paragraph, one home per fact, and word budgets live there.

## Editing these instructions

`CLAUDE.md` symlinks `AGENTS.md` at root, `packages/`, and `examples/`; edit the real file. Keep each rule self-contained while linking high-level docs. Condense when clarity survives; raise a `verify-doc-budgets` ceiling when the required content genuinely needs more space.

## Vendoring policy

`vendor/` packages are pinned source copies (manifest with upstream SHAs in [vendor/README.md](vendor/README.md)). Update via the sync procedure there; re-apply or retire the logged local modifications; rerun `pnpm run test && pnpm run build`.
