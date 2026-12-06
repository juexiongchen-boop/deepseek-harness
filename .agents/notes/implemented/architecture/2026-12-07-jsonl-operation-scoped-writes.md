# Agent Note: Operation-scoped JSONL writes

Status: implemented

English | [中文](2026-12-07-jsonl-operation-scoped-writes.zh.md)

## Problem

A JSONL writer sidecar reserved a session for an entire backend lifetime. An idle backend could prevent a second process from resuming a session, and a crash could leave a file whose ownership required a separate native process-identity protocol.

## Decision

Use a kernel lock on the transcript only while appending or repairing. POSIX uses `flock`. Windows uses `LockFileEx` on a byte beyond the supported transcript offsets, so the readers and mutation handles can access the transcript data. The mutation checks the durable file revision before writing or truncating. First publication continues to use the [atomic publication protocol](2026-07-05-windows-jsonl-durable-publish.md).

## Alternatives considered

Deleting sidecar files while keeping the legacy protocol permits simultaneous writes. Removing mutual exclusion entirely leaves a race between the revision check and a rollback or truncation.

## Consequences

An idle backend holds no claim on a transcript. Legacy sidecars are inert under this backend. Deployments sharing a root must stop sidecar-based writers before starting this backend because the two protocols do not coordinate. Independent-process regression tests cover idle handoff, active write contention, and release after forced process exit.
