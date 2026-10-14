# Agent Note: Local startup self-check

Status: implemented

English | [中文](2026-09-05-local-startup-self-check.zh.md)

## Problem

Source checks do not establish that a developer's layered Web configuration can boot. A missing inherited environment variable can reject an optional integration's configuration before any in-process diagnostic command is available.

## Decision

The [local extension](../../../../integrations/dsh-plugins/dsh-self-check/README.md) shares checks between an independent CLI and a Cordis human command. The CLI reuses the product environment loader and config-dump entry, builds configured artifacts, and checks a newly spawned loopback Web process. The plugin exposes quick checks only. A serialized watcher supplies automatic execution after source edits, and root instructions require full startup evidence before handoff.

## Alternatives considered

**An in-process plugin alone** cannot diagnose a plugin tree that fails before activation. The independent entry is required.

**Only Git hooks or agent instructions** miss uncommitted edits or skipped instructions. The watcher executes independently; instructions define acceptance without claiming enforcement over every editor.

**Silently disabling integrations with missing credentials** changes the user's composition and can hide required capabilities. Diagnostics preserve enabled rows and report missing configuration.

## Consequences

The extension remains outside official package bundles and requires the source checkout. Fresh startup exercises enabled integrations and builds local artifacts, so it can encounter fixed-port conflicts and external connectivity failures. Reports never include raw configuration or child logs. Static environment inspection covers direct mappings only; browser interactions, RPCs, real provider authentication and long-context behavior require separate tests.

## Verification

Focused Node tests cover missing mappings, conditional rows, private diagnostics, nonzero exits, timeout, cancellation and readiness. A keyless runnable Loader composition snapshots command metadata and argument rejection, then verifies removal on unload. The actual local quick run reports the missing Figma process variable. These checks do not establish browser or model correctness.
