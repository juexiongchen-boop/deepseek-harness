# Agent Note: Child processes exclude pnpm's package-manager control

Status: implemented

English | [中文](2026-09-02-strip-pnpm-control-env-from-children.zh.md)

## Problem

pnpm adds `npm_config_manage_package_manager_versions` to the environment of commands it runs. A nested npm CLI does not own that pnpm setting, reports it as an unknown environment configuration, and warns that a future npm major release will reject it. MCP stdio transports expose the problem when a configured server uses `npx`, but every child built from the shared ambient environment can inherit the setting.

The variable controls how the parent pnpm invocation selects package-manager versions. It is not registry, proxy, authentication, or child-process input.

## Decision

`scrubbedParentEnv()` removes `npm_config_manage_package_manager_versions` case-insensitively with the credential-shaped and `DSH_*` parent values. Explicit child `env` entries still merge after the scrub and can deliberately restore it.

The rule stays in the shared subprocess package because ordinary spawns, terminal spawns, and SDK-owned transports use that function as their common ambient-environment policy.

## Alternatives considered

- **Wrap each `npx` MCP command.** A shell wrapper could unset the variable before one server starts, but every profile and future npm-based child would need the same workaround.
- **Remove every `npm_config_*` variable.** This would also discard registry, proxy, certificate, and cache configuration that nested package-manager commands legitimately consume.
- **Ignore the warning.** npm states that unknown environment configuration will stop working in its next major version, so leaving it makes a currently successful MCP launch depend on deprecated behavior.

## Consequences

Nested npm commands no longer receive pnpm's version-management switch from their parent. Other npm configuration remains available, and callers retain an explicit opt-in through the child `env` map.

## Testing

The subprocess service test places the lowercase warning-producing variable in the ambient environment and verifies that `scrubbedParentEnv()` removes it while retaining a plain variable and `PATH`.
